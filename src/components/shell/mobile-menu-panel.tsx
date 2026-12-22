"use client";

import Link from "next/link";
import { useRef, useState, type ComponentType, type ReactNode } from "react";
import {
  ChevronRight,
  ChevronsUpDown,
  Search,
  X,
  BedDouble,
  MessagesSquare,
  BriefcaseBusiness,
  Users,
  Settings,
  ChartNoAxesCombined,
} from "lucide-react";
import {
  OrgSwitchRow,
  type MobileOrgSwitchData,
} from "@/components/shell/org-switch-sheet";
import {
  getNavigationLabel,
  mobileNavBugs,
  mobileNavComplaints,
  mobileSidebarNavigation,
  presentMobileNavItems,
  mobileSectionTabLabels,
  type NavigationItem,
} from "@/config/navigation";
import { localizedNavigationLabels, getDictionary, getLocalizedText, type Locale } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import "@/components/shell/mobile-menu.css";

import { sidebarLabels } from "@/lib/sidebar-i18n";
import { FoldyMark } from "@/components/brand/foldy-mark";
import { signOut } from "@/app/auth/actions";
import { clearSwipeSnapshots } from "@/lib/swipe-back/snapshot-store";

const TOP = ["home", "handoffs"];

// 서랍만 메시지와 피드백을 분리한다. 하단 탭은 기존 병합 ID를 유지한다.
export function mobileDrawerItems(session: Parameters<typeof presentMobileNavItems>[1]) {
  return presentMobileNavItems(mobileSidebarNavigation, session).flatMap((item) => {
    if (item.id !== "messages") return [item];
    return item.href === mobileNavComplaints.href ? [mobileNavComplaints] : [item, mobileNavComplaints];
  });
}
// Only visible destinations participate. The shell already merged tab badges.
export function groupBadgeSummary(
  items: readonly NavigationItem[],
  badges: Partial<Record<string, number>>,
  locale: Locale,
) {
  return items
    .filter((item) => (badges[item.id] ?? 0) > 0)
    .map((item) => `${getNavigationLabel(item, locale)} ${badges[item.id]}`)
    .join(", ");
}

export function menuGroups(
  menu: NavigationItem[],
  ops: NavigationItem[],
  locale: Locale,
  opsTitle: string,
) {
  const l = sidebarLabels[locale];
  const definitions = [
    {
      id: "rooms",
      label: l.rooms,
      icon: BedDouble,
      ids: ["calendar", "cleaning", "my-rooms", "requests"],
    },
    {
      id: "guests",
      label: l.guests,
      icon: MessagesSquare,
      ids: ["messages", "complaints"],
    },
    {
      id: "work",
      label: l.work,
      icon: BriefcaseBusiness,
      ids: [
        "tasks",
        "announcements",
        "suggestions",
        "directory",
      ],
    },
    {
      id: "people",
      label: l.people,
      icon: Users,
      ids: ["shift", "attendance", "payroll"],
    },
    {
      id: "settings",
      label: l.settings,
      icon: Settings,
      ids: ["users", "notification-settings", "integrations", "ai-settings"],
    },
  ];
  const groups = definitions.map(({ ids, ...group }) => ({
    ...group,
    items: orderBy(
      menu.filter((i) => ids.includes(i.id)),
      ids,
    ),
  }));
  // Future authorized destinations stay discoverable.
  groups[0].items.push(
    ...menu.filter(
      (i) =>
        !TOP.includes(i.id) && !definitions.some((d) => d.ids.includes(i.id)),
    ),
  );
  return {
    top: orderBy(
      menu.filter((i) => TOP.includes(i.id)),
      TOP,
    ),
    groups: [
      ...groups.filter((g) => g.id !== "settings"),
      { id: "ops", label: opsTitle, icon: ChartNoAxesCombined,
        items: orderBy(ops, ["ops-calendar", "ops-occupancy", "ops-revenue", "ops-countries", "ops-automation", "ops-room-links"]) },
      ...groups.filter((g) => g.id === "settings"),
    ].filter((g) => g.items.length),
  };
}
const LOCALES: readonly Locale[] = ["ko", "ja", "en"];

function orderBy(items: NavigationItem[], order: readonly string[]) {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? order.length : i;
  };
  return [...items].sort((a, b) => rank(a.id) - rank(b.id));
}

const legacyKeys: Record<string, string> = {
  announcements: "announcementsBoard", "activity-log": "activityLog",
  "my-rooms": "myRooms", "notification-settings": "notificationSettings",
  "ops-room-links": "roomLinks",
};

export function matches(
  item: NavigationItem,
  q: string,
  session: Parameters<typeof mobileSectionTabLabels>[1],
) {
  const key = legacyKeys[item.id] ?? item.id.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase());
  const legacy = localizedNavigationLabels.mobile;
  const alias = Object.hasOwn(legacy, key) ? legacy[key as keyof typeof legacy] : undefined;
  return LOCALES.some((l) => {
    const label = getLocalizedText(item.label, l).toLowerCase();
    const short = item.shortLabel
      ? getLocalizedText(item.shortLabel, l).toLowerCase()
      : "";
    // 합친 메뉴 줄(0-H)은 보이는 탭 이름(「게시판」 · 「피드백」)으로도 찾는다.
    const tabs = item.id === "messages" ? [] : mobileSectionTabLabels(item.id, session).map((tab) =>
      getLocalizedText(tab, l).toLowerCase(),
    );
    return (
      label.includes(q) ||
      (alias && getLocalizedText(alias, l).toLowerCase().includes(q)) ||
      short.includes(q) ||
      tabs.some((tab) => tab.includes(q))
    );
  });
}

function revealGroup(group: HTMLElement | null) {
  const list = group?.parentElement;
  if (!group?.isConnected || !list || !group.querySelector(".mm__group[aria-expanded=true]")) return;
  const top = group.getBoundingClientRect().top - list.getBoundingClientRect().top;
  const delta = Math.min(top, Math.max(0, top + group.offsetHeight - list.clientHeight));
  if (delta) list.scrollTop += delta;
}

export function MobileMenuPanel({
  activeItem,
  badges,
  controls,
  initialGroup,
  labels,
  locale,
  menuItems,
  onClose,
  open,
  opsItems,
  opsTitle,
  orgSwitch,
  session,
  pinnedItems = [],
  actionItems = [],
  userName,
  userSub,
}: {
  activeItem?: string;
  badges: Partial<Record<string, number>>;
  /** 자주 쓰는 기능 — 사용자가 고른 하단 탭(권한으로 거른 것). */
  frequentItems?: NavigationItem[];
  controls?: ReactNode;
  initialGroup?: string;
  labels: {
    accountSettings: string;
    clear: string;
    close: string;
    comms: string;
    frequent: string;
    search: string;
    searchEmpty: string;
    work: string;
  };
  locale: Locale;
  menuItems: NavigationItem[];
  onClose: () => void;
  open: boolean;
  opsItems: NavigationItem[];
  opsTitle: string;
  /**
   * 회사 바꾸기(PMS 0-B UI) — 서버가 실어 준 목록. 2곳 이상일 때만 내 정보 줄 아래 「다른 회사로 이동」 줄이 생긴다.
   * 누르면 서랍을 닫고 `onOpen` — 시트는 셸이 하나만 그린다(태블릿 사이드바 줄과 같은 시트).
   */
  orgSwitch?: MobileOrgSwitchData & { onOpen: () => void };
  /** 검색이 합친 메뉴의 **보이는 탭 이름만** 맞추게 — 셸이 이미 가진 세션을 넘긴다(패널은 문맥에 기대지 않음). */
  session: Parameters<typeof mobileSectionTabLabels>[1];
  /**
   * 맨 아래 고정 줄(로그, 2026-12-07) — 업무 · 소통 · 운영 묶음 밖, 「계정 설정 · 버그 신고」 바로 위에 구분선을 두고 그린다.
   * 셸이 권한으로 거른 목록. 찾기 결과에도 들어간다. docs/product/16-mobile-navigation.md.
   */
  pinnedItems?: NavigationItem[];
  /**
   * 주소 없이 바로 하는 줄(「유라 다시 보이기」 등, 2026-12-14) — 고정 줄과 같은 모양 · 자리. 누르면 서랍을 닫고 `onSelect`.
   */
  actionItems?: {
    id: string;
    label: string;
    icon: ComponentType<{
      className?: string;
      "aria-hidden"?: boolean | "true";
    }>;
    onSelect: () => void;
  }[];
  userName: string;
  userSub: string;
}) {
  const { top, groups } = menuGroups(menuItems, opsItems, locale, opsTitle);
  const [expanded, setExpanded] = useState(
    initialGroup ??
      groups.find((g) => g.items.some((i) => i.id === activeItem))?.id ??
      groups[0]?.id,
  );
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const [profile, setProfile] = useState(false);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setQuery("");
      setSearching(false);
      setProfile(false);
    }
  }
  const q = query.trim().toLowerCase();
  const results = q
    ? [...menuItems, ...opsItems, ...pinnedItems, mobileNavBugs].filter((i) =>
        matches(i, q, session),
      )
    : [];
  const dict = getDictionary(locale);
  function close() {
    setQuery("");
    setSearching(false);
    setProfile(false);
    onClose();
  }
  const row = (item: NavigationItem) => {
    const active = item.id === activeItem;
    const count = badges[item.id] ?? 0;
    return (
      <Link
        aria-current={active ? "page" : undefined}
        className={cn("mm__row", active && "is-active")}
        href={item.href}
        key={item.id}
        onClick={close}
      >
        <span className="mm__row-lbl">{getNavigationLabel(item, locale)}</span>
        {count > 0 ? (
          <span className="mm__row-count">{count > 99 ? "99+" : count}</span>
        ) : null}
      </Link>
    );
  };

  return (
    <div
      className="mm"
      onKeyDown={(e) => {
        if (e.key === "Escape" && (profile || searching)) {
          e.stopPropagation();
          if (profile) {
            setProfile(false);
            trigger.current?.focus();
          } else {
            setSearching(false);
            setQuery("");
            searchTrigger.current?.focus();
          }
        }
      }}
    >
      <div className="mm__top">
        <Link className="mm__brand" href="/mobile" onClick={close}>
          <FoldyMark size={29} />
          <span className="wordmark">Foldy</span>
        </Link>
        <button
          type="button"
          ref={searchTrigger}
          aria-label={searching ? labels.clear : labels.search}
          aria-expanded={searching}
          onClick={() => {
            setSearching(!searching);
            setQuery("");
            if (!searching) requestAnimationFrame(() => field.current?.focus());
          }}
        >
          {searching ? <X /> : <Search />}
        </button>
        {controls ?? (
          <button
            type="button"
            aria-label={labels.close}
            onClick={close}
            className="sr-only focus:not-sr-only"
          >
            <X />
          </button>
        )}
      </div>
      {searching && (
        <input
          ref={field}
          type="search"
          className="mm__search"
          placeholder={labels.search}
          aria-label={labels.search}
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <div className="mm__scroll">
        {q ? (
          results.length ? (
            results.map(row)
          ) : (
            <p className="mm__empty">{labels.searchEmpty}</p>
          )
        ) : (
          <>
            {top.map(row)}
            {groups.map((g) => {
              const visible = expanded === g.id;
              const summary = visible
                ? ""
                : groupBadgeSummary(g.items, badges, locale);
              const current = g.items.some((i) => i.id === activeItem);
              return (
                <div key={g.id}>
                  <button
                    className={cn(
                      "mm__row mm__group",
                      !visible && current && "is-active",
                    )}
                    type="button"
                    aria-label={summary ? `${g.label}, ${summary}` : undefined}
                    aria-expanded={visible}
                    onClick={(event) => {
                      setExpanded(visible ? "" : g.id);
                      if (!visible && window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
                        const group = event.currentTarget.parentElement;
                        requestAnimationFrame(() => revealGroup(group));
                      }
                    }}
                  >
                    {g.label}
                    {summary && <span aria-hidden="true" className="mm__dot" />}
                    <ChevronRight aria-hidden="true" />
                  </button>
                  <div
                    onTransitionEnd={(event) => {
                      if (
                        !visible ||
                        event.propertyName !== "grid-template-rows"
                      )
                        return;
                      revealGroup(event.currentTarget.parentElement);
                    }}
                    inert={!visible}
                    className={cn("mm__sub", visible && "is-open")}
                  >
                    <nav aria-label={g.label}>{g.items.map(row)}</nav>
                  </div>
                </div>
              );
            })}
          </>
        )}
      </div>
      {!q && (
        <div className="mm__pinned">
          {pinnedItems.map(row)}
          {actionItems.map((item) => (
            <button
              className="mm__row"
              key={item.id}
              type="button"
              onClick={() => {
                onClose();
                item.onSelect();
              }}
            >
              {item.label}
            </button>
          ))}
          {row(mobileNavBugs)}
        </div>
      )}
      <div
        className="mm__account"
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setProfile(false);
        }}
      >
        <button
          type="button"
          ref={trigger}
          className="mm__me"
          aria-expanded={profile}
          onClick={(e) => {
            e.currentTarget.focus();
            setProfile(!profile);
          }}
        >
          <span className="mm__avatar" aria-hidden="true">
            {Array.from(userName.trim() || "·")[0]}
          </span>
          <span className="min-w-0 flex-1">
            <b className="block truncate">{userName}</b>
            <span className="block truncate text-xs text-muted-foreground">
              {userSub}
            </span>
          </span>
          <ChevronsUpDown aria-hidden="true" className="size-4" />
        </button>
        <div
          className="mm__popup"
          hidden={!profile}
          onMouseDown={(e) => e.preventDefault()}
        >
          <Link
            className="mm__row"
            href="/account?mode=mobile&fill=identity"
            onClick={close}
          >
            {sidebarLabels[locale].profile}
          </Link>
          <Link className="mm__row" href="/account?mode=mobile" onClick={close}>
            {labels.accountSettings}
          </Link>
          {orgSwitch && (
            <OrgSwitchRow
              compact={!!controls}
              data={orgSwitch}
              onOpen={() => {
                close();
                orgSwitch.onOpen();
              }}
            />
          )}
          <form action={signOut} onSubmit={clearSwipeSnapshots}>
            <button type="submit" className="mm__row">
              {dict.common.logout}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
