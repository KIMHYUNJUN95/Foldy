"use client";

import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import type { ComponentType, ReactNode } from "react";
import { Bell, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import {
  MobileMenuPanel,
  menuGroups,
  groupBadgeSummary,
} from "./mobile-menu-panel";
import {
  getNavigationLabel,
  mobileSectionTabLabels,
  mobileNavBugs,
  type NavigationItem,
} from "@/config/navigation";
import { getDictionary, type Locale } from "@/lib/i18n";

import { NAV_GLYPHS } from "@/components/shell/nav-glyphs";
import { cn } from "@/lib/utils";

import { type MobileOrgSwitchData } from "@/components/shell/org-switch-sheet";

/**
 * 넓은 화면 메뉴 — 태블릿 · 펼친 폴드(2026-10-05, Claude Design 시안 `6a 태블릿 · 폴드 적응형 v1` 의 6b · 6c).
 *
 * 도메인 계약: docs/product/16-mobile-navigation.md 「넓은 화면 — 레일 · 사이드바」
 *
 * - **레일**(`fold:` ≥ 600px): 78px 세로 줄. 햄버거(전체 메뉴 서랍) · 편집 버튼(하단 탭 편집 시트 — 하단 바 가운데 버튼과
 *   같다) · **하단 탭에서 고른 탭** · 알림 · 내 정보. 하단 탭 바와 같은 항목이라 폰 ↔ 태블릿을 오가도 손에 익은 그대로다.
 * - **사이드바**(`tablet:` ≥ 1000px 이면서 높이 ≥ 600px — 2026-10-06 840 에서 올림): 248px. 전체 메뉴 + 운영 관리자 구역 + 갯수 + 계정 · 버그 · 로그아웃.
 *   (전체 메뉴가 다 보이므로 하단 탭 편집 버튼은 두지 않는다 — 레일로 접으면 다시 보인다.)
 *   위쪽 버튼으로 레일로 접는다 — 선택한 상태는 새로고침 전까지만 유지한다. 키 낮은 가로 폰은 사이드바가 아니라 레일.
 *
 * 둘 다 **CSS 로만** 보이고 숨는다(처음 그릴 때 화면 폭을 몰라도 깜빡이지 않게). 폰 폭에서는 둘 다 숨고 하단 탭 바가 그대로다.
 */

type NavItem = NavigationItem;

let sessionCollapsed = true;
const listeners = new Set<() => void>();

function readCollapsed(): boolean {
  return sessionCollapsed;
}

function setCollapsed(next: boolean) {
  if (next === sessionCollapsed) return;
  sessionCollapsed = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** 사이드바를 레일로 접었는가. 서버와 새 페이지는 항상 아이콘으로 시작한다. */
export function useNavCollapsed(): [boolean, (next: boolean) => void] {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => true);
  return [collapsed, setCollapsed];
}

const badgeText = (count: number) => (count > 99 ? "99+" : String(count));

export function MobileSideNav({
  actionItems = [],
  activeItem,
  badges,
  editIcon,
  labels,
  locale,
  menuItems,
  onEdit,
  onMenu,
  opsItems,
  opsTitle,
  orgSwitch,
  pinnedItems = [],
  tabItems,
  tabActiveItem = activeItem,
  tabBadges = badges,
  userName,
  userRole,
  session = null,
}: {
  /**
   * 링크가 아닌 한 번 누르기 줄(「유라에게 묻기」 · 「유라 다시 보이기」) — 사이드바 고정 줄 묶음 안, 태블릿 접힌 레일은 아래 묶음의 아이콘 버튼.
   * 폴드 레일은 햄버거 서랍(`MobileMenuPanel`)이 같은 줄을 보여 준다.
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
  activeItem?: string;
  badges: Partial<Record<string, number>>;
  editIcon: ReactNode;
  labels: {
    menu: string;
    edit: string;
    editBottomBar: string;
    notifications: string;
    account: string;
    logout: string;
    collapse: string;
    expand: string;
  };
  locale: Locale;
  /** 사이드바의 전체 메뉴(권한으로 거른 것). */
  menuItems: NavItem[];
  onEdit: () => void;
  onMenu: () => void;
  /** 운영 관리자 구역(권한 없으면 빈 목록). */
  opsItems: NavItem[];
  opsTitle: string;
  /** 회사 바꾸기(PMS 0-B UI) — 2곳 이상일 때만 사이드바 아래 「다른 회사로 이동」 줄. 시트는 셸이 하나만 그린다. */
  orgSwitch?: MobileOrgSwitchData & { onOpen: () => void };
  /** 로그(2026-12-07) — 운영 묶음 뒤, 구분선 아래 고정 줄(권한 없으면 빈 목록). */
  pinnedItems?: NavItem[];
  /** 레일 — 하단 탭에서 고른 탭(권한으로 거른 것). */
  tabItems: NavItem[];
  tabActiveItem?: string;
  tabBadges?: Partial<Record<string, number>>;
  userName: string;
  userRole: string;
  session?:
    | (Parameters<typeof mobileSectionTabLabels>[1] & {
        organization?: { name: string } | null;
      })
    | null;
}) {
  const [collapsed, setNavCollapsed] = useNavCollapsed();
  const [chosen, setChosen] = useState<string>();
  const { top, groups } = menuGroups(menuItems, opsItems, locale, opsTitle);
  const common = getDictionary(locale).common;
  const notifications = badges.notifications ?? 0;

  const countedLabel = (label: string, count: number) => count > 0 ? `${label} (${count})` : label;

  const railLink = (item: NavItem, tab = false) => {
    const Icon = item.icon;
    const active = item.id === (tab ? tabActiveItem : activeItem);
    const count = (tab ? tabBadges : badges)[item.id] ?? 0;
    return (
      <Link
        aria-current={active ? "page" : undefined}
        className={cn(
          "relative flex size-11 justify-center shrink-0 flex-col items-center gap-1 rounded-[12px] py-2 text-[11px]",
          active
            ? "bg-[#f2edff] font-semibold text-[#5a30cf] shadow-[0_1px_2px_rgba(22,20,31,0.08)]"
            : "text-[#6b6878]",
        )}
        title={getNavigationLabel(item, locale)}
        aria-label={countedLabel(getNavigationLabel(item, locale), count)}
        href={item.href}
        key={item.id}
      >
        <span
          className={cn(
            "flex h-6 items-center justify-center transition-colors",
            active ? "text-[#5a30cf]" : "text-[#6b6878]",
          )}
        >
          {/* 하단 탭과 같은 그림(고르면 채운 모양) — 없으면 메뉴 아이콘 그대로. */}
          {NAV_GLYPHS[item.glyph ?? item.id] ? (
            <span className="flex [&>svg]:size-[22px]">
              {NAV_GLYPHS[item.glyph ?? item.id]}
            </span>
          ) : (
            <Icon aria-hidden="true" className="size-[21px]" />
          )}
        </span>

        {count > 0 && (
          <span className="absolute left-[37px] top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e5484d] px-1 text-[9.5px] font-semibold text-white ring-2 ring-[#f7f7f9]">
            {badgeText(count)}
          </span>
        )}
      </Link>
    );
  };

  return (
    <>
      {/* ── 레일: 펼친 폴드 · 태블릿 세로 · 가로 폰. 사이드바를 접었으면 태블릿 가로에서도 레일. ── */}
      <nav
        aria-label={labels.menu}
        data-shell-sidenav=""
        className={cn(
          "relative z-[2] hidden w-[78px] shrink-0 flex-col items-center gap-1 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0 bg-white border-r border-black/5 pb-[max(14px,env(safe-area-inset-bottom))] pl-[env(safe-area-inset-left)] pt-[max(14px,env(safe-area-inset-top))] fold:flex",
          collapsed ? "tablet:flex" : "tablet:hidden",
        )}
        style={{ boxSizing: "content-box" }}
      >
        {collapsed && (
          <button
            aria-label={labels.expand}
            className="hidden size-11 items-center justify-center rounded-[10px] text-muted-foreground transition-colors hover:bg-muted tablet:flex"
            onClick={() => setNavCollapsed(false)}
            type="button"
          >
            <PanelLeftOpen aria-hidden="true" className="size-[18px]" />
          </button>
        )}
        <button
          aria-label={labels.menu}
          className="flex h-11 w-12 items-center justify-center rounded-[12px] text-foreground transition-colors hover:bg-black/[0.04] tablet:hidden"
          data-reveal-handle=""
          onClick={onMenu}
          type="button"
        >
          <svg
            aria-hidden="true"
            fill="none"
            height="19"
            viewBox="0 0 24 24"
            width="19"
          >
            <path
              d="M3 6h18M3 12h12M3 18h18"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="2"
            />
          </svg>
        </button>
        <button
          aria-label={labels.editBottomBar}
          className="mb-3 mt-0.5 flex size-10 items-center justify-center rounded-[12px] bg-white text-[#5a30cf] shadow-[inset_0_0_0_1px_#e0e0e6]"
          onClick={onEdit}
          type="button"
        >
          {editIcon}
        </button>
        <div className="flex flex-col gap-1 tablet:hidden">
          {tabItems.map((item) => railLink(item, true))}
        </div>
        <div className="hidden flex-col gap-1 tablet:flex">
          {top.map((item) => railLink(item))}
          {groups.map((g) => {
            const summary = groupBadgeSummary(g.items, badges, locale);
            return (
              <button
                type="button"
                key={g.id}
                title={g.label}
                aria-label={summary ? `${g.label}, ${summary}` : g.label}
                className={cn(
                  "relative grid size-11 place-items-center rounded-xl",
                  g.items.some((i) => i.id === activeItem)
                    ? "bg-[#f2edff] text-[#6432cf]"
                    : "text-[#6b6878]",
                )}
                onClick={() => {
                  setChosen(g.id);
                  setNavCollapsed(false);
                }}
              >
                <g.icon size={21} aria-hidden="true" />
                {summary && (
                  <span aria-hidden="true" className="mm__dot mm__dot--rail" />
                )}
              </button>
            );
          })}
        </div>
        <span className="min-h-2 flex-1" />
        <div className="hidden flex-col tablet:flex">
          {pinnedItems.map((item) => railLink(item))}
          {/* 한 번 누르기 줄(「유라에게 묻기」 · 「유라 다시 보이기」) — 접힌 레일에서도 펼치지 않고 누른다. 순서는 펼친 사이드바와 같다(고정한 메뉴 → 유라 → 버그 신고). */}
          {actionItems.map((item) => (
            <button
              type="button"
              key={item.id}
              data-rail-action={item.id}
              title={item.label}
              aria-label={item.label}
              className="relative grid size-11 place-items-center rounded-xl text-[#6b6878]"
              onClick={item.onSelect}
            >
              <item.icon className="size-[21px]" aria-hidden="true" />
            </button>
          ))}
          {railLink(mobileNavBugs)}
        </div>
        <Link
          aria-current={activeItem === "notifications" ? "page" : undefined}
          aria-label={countedLabel(labels.notifications, notifications)}
          className="relative flex size-11 items-center justify-center text-[#3a3746]"
          href="/mobile/notifications"
        >
          <span className="flex items-center justify-center">
            <Bell aria-hidden="true" className="size-[21px]" />
          </span>
          {notifications > 0 && (
            <span className="absolute right-0.5 top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#e5484d] px-1 text-[9.5px] font-semibold text-white">
              {badgeText(notifications)}
            </span>
          )}
        </Link>
        <Link
          aria-label={labels.account}
          className="mt-1 flex size-[34px] items-center justify-center rounded-full bg-[#ede7fc] text-[13px] font-semibold text-[#5a30cf]"
          href="/account?mode=mobile"
        >
          {userName.slice(0, 1)}
        </Link>
      </nav>

      {/* ── 사이드바: 태블릿 가로. 접으면 위 레일로. ── */}
      <nav
        aria-label={labels.menu}
        data-shell-sidenav=""
        className={cn(
          "relative z-[2] hidden w-[248px] shrink-0 flex-col gap-0.5 bg-white px-3 pb-[max(14px,env(safe-area-inset-bottom))] pt-[max(12px,env(safe-area-inset-top))]",
          collapsed ? "tablet:hidden" : "tablet:flex",
        )}
      >
        <MobileMenuPanel
          key={chosen ?? "current"}
          initialGroup={chosen ?? ""}
          activeItem={activeItem}
          actionItems={actionItems}
          badges={badges}
          session={session}
          locale={locale}
          menuItems={menuItems}
          opsItems={opsItems}
          opsTitle={opsTitle}
          pinnedItems={pinnedItems}
          orgSwitch={orgSwitch}
          onClose={() => {}}
          open={!collapsed}
          userName={userName}
          userSub={session?.organization?.name || userRole}
          labels={{
            accountSettings: common.accountSettings,
            clear: common.clear,
            close: labels.menu,
            comms: common.menuGroupComms,
            frequent: common.menuFrequent,
            search: common.menuSearch,
            searchEmpty: common.menuSearchEmpty,
            work: common.menuGroupWork,
          }}
          controls={
            <>
              <Link
                aria-label={countedLabel(labels.notifications, notifications)}
                className="relative"
                href="/mobile/notifications"
              >
                <Bell />
                {notifications > 0 && (
                  <span className="absolute right-0 top-0 rounded-full bg-rose-600 px-1 text-[10px] text-white">
                    {badgeText(notifications)}
                  </span>
                )}
              </Link>
              <button
                aria-label={labels.collapse}
                onClick={() => {
                  setChosen(undefined);
                  setNavCollapsed(true);
                }}
                type="button"
              >
                <PanelLeftClose />
              </button>
            </>
          }
        />
      </nav>
    </>
  );
}
