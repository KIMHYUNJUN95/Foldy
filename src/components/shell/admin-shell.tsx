"use client";

import { displayRoleOf, displaySwitchableOrganizations } from "@/lib/support-mode";
import { useRef, useState, type ReactNode } from "react";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BedDouble,
  BriefcaseBusiness,
  ChartColumn,
  ChevronRight,
  Eye,
  MessageCircle,
  PanelLeftOpen,
  Pin,
  PinOff,
  MessagesSquare,
  Search,
  Settings,
  Users,
  X,
} from "lucide-react";
import { AdminHistory } from "./admin-history";
import { AdminAccountMenu } from "@/components/shell/admin-account-menu";
import { AdminGuestSearch } from "@/components/shell/admin-guest-search";
import "@/components/admin/admin-console.css";
import "@/components/admin/shared/adm-dropdown.css";
import { useAdminNavBadges } from "@/components/admin/admin-nav-badges";
import { Beds24CreditGauge } from "@/components/admin/beds24-credit-gauge";
import { NotificationBell } from "@/components/admin/notification-bell";
import { AdminTabBadge } from "@/components/admin/admin-tab-badge";
import { WorldClockChip } from "@/components/admin/world-clock-chip";
import { useSession } from "@/components/providers/session-provider";
import { useYuraChatEntry } from "@/components/ai/yura-chat-entry";
import { YuraFloat } from "@/components/ai/yura-float";
import { useYuraRestore } from "@/components/ai/yura-restore";
import {
  navigationPageTitle,
  adminNavigation,
  adminNavSections,
  canSeeNavItem,
  canSeeFeatureNavItem,
  mobileNavBugs,
  canSeeAdminNavItem,
  getNavigationLabel,
  presentAdminNavItem,
  type NavigationItem,
} from "@/config/navigation";
import { navTerms } from "@/lib/navigation-terms";
import { getDictionary, localizedNavigationLabels as legacy } from "@/lib/i18n";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import { OPS_HOME_PATH } from "@/components/ops/paths";
import { useAdminSidebar } from "./use-admin-sidebar";
import { sidebarLabels, sidebarPin } from "@/lib/sidebar-i18n";
import "./admin-sidebar.css";

const sections = [
  ["rooms", BedDouble, ["calendar", "checkin", "cleaning", "cleaning-assign", "maintenance", "lost-found", "orders"]],
  ["guests", MessagesSquare, ["messages", "ai-replies", "complaints"]],
  ["work", BriefcaseBusiness, ["recurring-work", "announcements"]],
  ["people", Users, ["attendance", "recruit"]],
  ["ops", ChartColumn, ["ops-calendar", "ops-occupancy", "ops-revenue", "ops-countries", "ops-ledger", "ops-automation"]],
  ["settings", Settings, ["users", "settings"]],
] as const;

const oldNames: Record<string, keyof typeof legacy.admin> = {
  "activity-log": "activityLog", "recurring-work": "recurringWork", "cleaning-assign": "cleaningAssign",
  "lost-found": "lostFound", "ai-replies": "aiRepliesTab", "ops-calendar": "opsCalendar",
  "ops-occupancy": "opsOccupancy", "ops-revenue": "opsRevenue", "ops-countries": "opsCountries",
  "ops-ledger": "opsLedger", "ops-automation": "opsAutomation",
};

export function adminSidebarItems(session: Parameters<typeof canSeeAdminNavItem>[1]): NavigationItem[] {
  return adminNavigation.filter(item => canSeeAdminNavItem(item, session)).flatMap<NavigationItem>(item => {
    if (item.id !== "messages") return [presentAdminNavItem(item, session)];
    // 기존 화면의 탭은 유지하되, 사이드바에서는 볼 수 있는 화면만 각각 연결한다.
    return adminNavSections.messages
      .filter(tab => canSeeNavItem(tab, session?.capabilities) && canSeeFeatureNavItem(tab, session))
      .map(tab => ({
        ...item, id: tab.id, href: tab.href,
        label: tab.id === "ai-replies" ? navTerms.admin.aiRepliesTab
          : tab.id === "complaints" ? navTerms.admin.complaints : navTerms.admin.messages,
      }));
  });
}

type AdminShellProps = {
  activeItem?: (typeof adminNavigation)[number]["id"];
  children: React.ReactNode;
  title: ReactNode;
};

export function AdminShell({ activeItem, children, title: suppliedTitle }: AdminShellProps) {
  const { session, orgClock } = useSession();
  // 훅은 조기 반환보다 앞에 와야 한다(세션이 없으면 아래에서 null 을 돌려준다).
  const pathname = usePathname();
  const navBadges = useAdminNavBadges();
  const scope = session ? JSON.stringify([session.user.id, session.organization.id]) : "";
  const { rail, pinned, togglePin, query, setQuery, aside, handlers, reveal } = useAdminSidebar(scope);
  const [expanded, setExpanded] = useState<string | null>(null);
  const searchRef = useRef<HTMLButtonElement>(null);
  if (!session) {
    return null;
  }

  const locale = session.user.preferredLanguage;
  const title = navigationPageTitle(pathname, locale) ?? suppliedTitle;
  const dictionary = getDictionary(locale);
  const c = dictionary.admin.console;
  const orgName = session.organization.name;
  const userName = session.user.name ?? "";
  const switchable = displaySwitchableOrganizations(session);
  const isOperator = session.user.platformOperator;
  const labels = sidebarLabels[locale];
  const pinLabel = pinned ? sidebarPin[locale].unpin : sidebarPin[locale].pin;
  const items = adminSidebarItems(session);
  const currentId = activeItem === "messages"
    ? adminNavSections.messages.find(tab => pathname === tab.href || pathname?.startsWith(tab.href + "/"))?.id ?? activeItem
    : activeItem;
  const top = ["dashboard", "handoffs"].flatMap(id => items.filter(item => item.id === id));
  const footerItems = [...items.filter(({ id }) => id === "activity-log"), mobileNavBugs];
  const groups = sections.map(([key, Icon, ids]) => ({
    key, Icon, label: labels[key],
    links: ids.flatMap(id => items.filter(item => item.id === id)),
  })).filter(({ links }) => links.length);
  const term = query?.trim().toLowerCase();
  const results = term
    ? [...items, mobileNavBugs].filter(item => {
        const previous = item.id === "bugs" ? legacy.mobile.bugs
          : legacy.admin[oldNames[item.id] ?? (item.id as keyof typeof legacy.admin)];
        return [getNavigationLabel(item, locale), previous?.[locale]].some(label => label?.toLowerCase().includes(term));
      })
    : [];
  const link = (item: NavigationItem) => {
    const label = getNavigationLabel(item, locale);
    const count = navBadges[item.id] ?? 0;
    const Icon = item.icon;
    return (
      <Link
        key={item.id}
        className="asb-row"
        href={item.href}
        aria-current={currentId === item.id ? "page" : undefined}
        aria-label={count ? `${label} (${count})` : label}
        title={rail ? label : undefined}
        onClick={() => setQuery(null)}
      >
        <Icon className="asb-rail-icon" aria-hidden />
        <span className="asb-label">{label}</span>
        {count > 0 && <b aria-hidden>{rail ? null : count > 99 ? "99+" : count}</b>}
      </Link>
    );
  };
  const closeSearch = () => {
    setQuery(null);
    searchRef.current?.focus();
  };

  return (
    <main className="adm">
      <AdminTabBadge />
      <div className="app asb-layout" data-rail={rail}>
        <aside className="side asb" ref={aside} {...handlers}>
          <div className="asb-brand">
            <Link href="/admin" aria-label="Foldy">
              <span className="side__mark" aria-hidden />
              {!rail && "Foldy"}
            </Link>
            {!rail && (
              <div className="asb-tools">
                <button type="button" aria-label={pinLabel} title={pinLabel} aria-pressed={pinned} onClick={togglePin}>
                  {pinned ? <PinOff aria-hidden /> : <Pin aria-hidden />}
                </button>
                <button
                  ref={searchRef}
                  type="button"
                  aria-expanded={query !== null}
                  aria-label={query === null ? dictionary.common.menuSearch : dictionary.common.close}
                  onClick={() => (query === null ? setQuery("") : closeSearch())}
                >
                  {query === null ? <Search /> : <X />}
                </button>
              </div>
            )}
          </div>
          {query !== null && (
            <input
              autoFocus
              type="search"
              aria-label={dictionary.common.menuSearch}
              placeholder={dictionary.common.menuSearch}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  closeSearch();
                }
              }}
            />
          )}
          <nav aria-label={c.brandRole}>
            {term ? (
              results.length ? (
                results.map(link)
              ) : (
                <p role="status">{dictionary.common.menuSearchEmpty}</p>
              )
            ) : (
              <>
                {top.map(link)}
                <div className="asb-space" />
                {groups.map(({ Icon, key, label, links }) => {
                  const open = !rail && expanded === key;
                  const here = !open && links.some((item) => item.id === currentId);
                  const pending = open ? "" : links.flatMap(item => {
                    const count = navBadges[item.id] ?? 0;
                    return count > 0 ? [`${getNavigationLabel(item, locale)} (${count})`] : [];
                  }).join(", ");
                  return (
                    <div key={key}>
                      <button
                        type="button"
                        className="asb-row asb-group"
                        aria-label={pending ? `${label}, ${pending}` : label}
                        title={rail ? label : undefined}
                        aria-expanded={open}
                        data-current={here}
                        onClick={() => {
                          reveal();
                          setExpanded(open ? null : key);
                        }}
                      >
                        <Icon className="asb-rail-icon" aria-hidden />
                        <span className="asb-label">{label}</span>
                        {!rail && <ChevronRight aria-hidden />}
                        {pending && <b aria-hidden />}
                      </button>
                      {!rail && (
                        <div className="asb-stack" inert={!open} data-open={open}>
                          <div>{links.map(link)}</div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {/* 「유라에게 묻기」 — 손님 메시지 권한과 상관없이 회사 AI 가 켜져 있으면(서버 한 장의 chat), 설정 묶음 바로 아래. */}
            <AdminYuraChatEntry
              userId={session.user.id}
              organizationId={session.organization.id}
              label={dictionary.guestMessages.assist.yura.float.askYura}
            />
            {/* 「유라 다시 보이기」 — 오늘 숨겼을 때만, 그 아래. */}
            <AdminYuraRestore
              userId={session.user.id}
              organizationId={session.organization.id}
              canView={session.capabilities.includes("guest_messages.view")}
              label={dictionary.guestMessages.assist.yura.float.showAgain}
            />
          </nav>
          {!term && <div className="asb-pinned">{footerItems.map(link)}</div>}
          <AdminAccountMenu
            avatarLabel={c.account}
            copy={{
              back: dictionary.orgSwitch.back,
              accountSettings: dictionary.common.accountSettings,
              chooseCompany: dictionary.orgSwitch.chooseCompany,
              failed: dictionary.orgSwitch.failed,
              logout: dictionary.common.logout,
              menuLabel: dictionary.orgSwitch.menuLabel,
              moreCount: dictionary.orgSwitch.moreCount,
              myProfile: labels.profile,
              opsConsole: dictionary.opsConsole.menuLink,
              switchCompany: dictionary.orgSwitch.switchCompany,
              switching: dictionary.orgSwitch.switching,
              unavailable: dictionary.orgSwitch.unavailable,
            }}
            currentOrganizationId={session.organization.id}
            opsConsoleHref={isOperator ? OPS_HOME_PATH : null}
            orgName={orgName}
            organizations={switchable}
            role={displayRoleOf(session)}
            roleLabels={dictionary.roles}
            userName={userName}
          />
        </aside>

        {/* ── 메인 ── */}
        <section className="main">
          <header className="top">
            <button
              type="button"
              className="asb-toggle"
              aria-expanded={!rail}
              aria-label={dictionary.common.expandMenu}
              onClick={reveal}
            >
              <PanelLeftOpen aria-hidden />
            </button>
            <AdminHistory back={dictionary.common.historyBack} forward={dictionary.common.historyForward} />
            <div className="top__title">
              <div className="top__crumb">
                {orgName} · {c.crumbOps}
              </div>
              <div className="top__h">{title}</div>
            </div>
            {/* 세계 시각 — 회사 시간대 칩, 누르면 손님이 많은 12곳(회사 기준 시차). 검색칸 왼쪽에 서서 오른쪽 묶음을 민다(world-clock.css).
                회사 시간대를 못 읽었으면 그리지 않는다(도쿄로 떨어지지 않음). */}
            {orgClock ? <WorldClockChip copy={dictionary.worldClock} orgClock={orgClock} /> : null}
            {canViewOpsCalendar(session) ? (
              <AdminGuestSearch
                copy={{
                  placeholder: c.searchGuestPlaceholder,
                  submit: c.searchSubmit,
                  clear: c.searchClear,
                  searching: c.searchSearching,
                  empty: c.searchEmpty,
                  error: c.searchError,
                  cancelled: c.searchCancelled,
                  nights: c.searchNights,
                  resultCount: c.searchResultCount,
                }}
              />
            ) : null}
            {/* Beds24 크레딧 — 레이아웃이 `ops_admin.access` 가진 사람에게만 첫 값을 준다(없으면 그리지 않는다). */}
            <Beds24CreditGauge copy={dictionary.beds24Credit} />
            <div className="top__actions">
              {/* N2.5(2026-12-11) — 대시보드와 모바일은 완전히 나눈다: 예전 「모바일 보기」(아이폰 틀 미리보기) 버튼은 뺐다. */}
              <NotificationBell
                labels={{
                  title: c.notifications,
                  markAll: c.notifMarkAll,
                  viewAll: c.notifViewAll,
                  empty: c.notifEmpty,
                }}
              />
            </div>
          </header>

          <div className="content">
            <div className="cwrap">{children}</div>
          </div>
        </section>
      </div>
      {/* 떠 있는 유라 — 보이기는 서버(손님 메시지 보기 단계 AND 회사 AI 켜짐), 셸마다 한 번. 16 「떠 있는 유라」. */}
      <YuraFloat
        surface="admin"
        userId={session.user.id}
        organizationId={session.organization.id}
        copy={dictionary.guestMessages}
        canView={session.capabilities.includes("guest_messages.view")}
      />
    </main>
  );
}

function AdminYuraChatEntry({ userId, organizationId, label }: { userId: string; organizationId: string; label: string }) {
  const { visible, open } = useYuraChatEntry(userId, organizationId);
  if (!visible) return null;
  return (
    <div>
      {/* 접힌 레일에선 글자가 투명 — 이름은 aria-label 로. data-yura-chat-entry = 패널을 닫은 뒤 초점이 돌아올 자리. */}
      <button type="button" className="asb-row asb-restore" onClick={open} aria-label={label} data-yura-chat-entry="">
        <span className="ic">
          <MessageCircle aria-hidden="true" />
        </span>
        <span className="asb-restore-label">{label}</span>
      </button>
    </div>
  );
}

function AdminYuraRestore({
  userId,
  organizationId,
  canView,
  label,
}: {
  userId: string;
  organizationId: string;
  canView: boolean;
  label: string;
}) {
  const { visible, restore } = useYuraRestore("admin", userId, organizationId, canView);
  if (!visible) return null;
  return (
    <div>
      {/* 접힌 레일에선 글자가 투명 — 이름은 aria-label 로. */}
      <button type="button" className="asb-row asb-restore" onClick={restore} aria-label={label}>
        <span className="ic">
          <Eye aria-hidden="true" />
        </span>
        <span className="asb-restore-label">{label}</span>
      </button>
    </div>
  );
}
