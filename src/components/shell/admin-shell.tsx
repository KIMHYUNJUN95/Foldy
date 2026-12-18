"use client";

import { displayRoleOf, displaySwitchableOrganizations } from "@/lib/support-mode";
import { useRef, useState, type ReactNode } from "react";

import Link from "next/link";
import {
  BedDouble,
  ChartColumn,
  ChevronRight,
  Eye,
  Menu,
  MessagesSquare,
  Search,
  Settings,
  Users,
  X,
} from "lucide-react";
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
import { YuraFloat } from "@/components/ai/yura-float";
import { useYuraRestore } from "@/components/ai/yura-restore";
import {
  adminNavigation,
  adminNavGroupOf,
  mobileNavBugs,
  canSeeAdminNavItem,
  getNavigationLabel,
  presentAdminNavItem,
  type NavigationItem,
} from "@/config/navigation";
import { getDictionary } from "@/lib/i18n";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import { OPS_HOME_PATH } from "@/components/ops/paths";
import { sidebarLabels } from "@/lib/sidebar-i18n";
import "./admin-sidebar.css";

const sections = [
  ["rooms", BedDouble, ["calendar", "cleaning", "cleaning-assign", "maintenance", "lost-found", "orders", "checkin"]],
  ["work", MessagesSquare, ["messages", "announcements", "recurring-work"]],
  ["people", Users, ["recruit", "attendance", "users"]],
  ["settings", Settings, ["settings"]],
] as const;

function sectionFor(id: string) {
  if (adminNavGroupOf[id] === "ops") return "ops";
  return sections.find(([, , ids]) => ids.some((key) => key === id))?.[0] ?? "rooms";
}

type AdminShellProps = {
  activeItem?: (typeof adminNavigation)[number]["id"];
  children: React.ReactNode;
  title: ReactNode;
};

export function AdminShell({ activeItem, children, title }: AdminShellProps) {
  const { session, orgClock } = useSession();
  // 훅은 조기 반환보다 앞에 와야 한다(세션이 없으면 아래에서 null 을 돌려준다).
  const navBadges = useAdminNavBadges();
  const [rail, setRail] = useState(true);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [query, setQuery] = useState<string | null>(null);
  const searchRef = useRef<HTMLButtonElement>(null);
  if (!session) {
    return null;
  }

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const c = dictionary.admin.console;
  const orgName = session.organization.name;
  const userName = session.user.name ?? "";
  const switchable = displaySwitchableOrganizations(session);
  const isOperator = session.user.platformOperator;
  const labels = sidebarLabels[locale];
  // 합친 메뉴는 권한이 있는 첫 탭의 이름과 경로를 검색에도 그대로 쓴다.
  const items = adminNavigation
    .filter((item) => canSeeAdminNavItem(item, session))
    .map((item) => presentAdminNavItem(item, session));
  const top = items.filter(({ id }) => id === "handoffs" || id === "dashboard");
  const pinned = [...items.filter(({ id }) => id === "activity-log"), mobileNavBugs];
  const groups = [...sections, ["ops", ChartColumn, []] as const]
    .map(([key, Icon]) => ({
      key,
      Icon,
      label: key === "ops" ? c.navGroupOpsAdmin : labels[key],
      links: items.filter((item) => !top.includes(item) && item.id !== "activity-log" && sectionFor(item.id) === key),
    }))
    .filter(({ links }) => links.length);
  const term = query?.trim().toLowerCase();
  const results = term
    ? [...items, mobileNavBugs].filter((item) => getNavigationLabel(item, locale).toLowerCase().includes(term))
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
        aria-current={activeItem === item.id ? "page" : undefined}
        aria-label={count ? `${label} (${count})` : label}
        title={rail ? label : undefined}
        onClick={() => setQuery(null)}
      >
        {rail ? <Icon aria-hidden /> : <span>{label}</span>}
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
        <aside className="side asb">
          <div className="asb-brand">
            <Link href="/admin" aria-label="Foldy">
              <span className="side__mark" aria-hidden />
              {!rail && "Foldy"}
            </Link>
            {!rail && (
              <button
                ref={searchRef}
                type="button"
                aria-expanded={query !== null}
                aria-label={query === null ? dictionary.common.menuSearch : dictionary.common.close}
                onClick={() => (query === null ? setQuery("") : closeSearch())}
              >
                {query === null ? <Search /> : <X />}
              </button>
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
                if (e.key === "Escape") closeSearch();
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
                  const here = !open && links.some((item) => item.id === activeItem);
                  const pending = !open && links.some((item) => (navBadges[item.id] ?? 0) > 0);
                  return (
                    <div key={key}>
                      <button
                        type="button"
                        className="asb-row asb-group"
                        aria-label={label}
                        title={rail ? label : undefined}
                        aria-expanded={open}
                        data-current={here}
                        onClick={() => {
                          setRail(false);
                          setExpanded(open ? null : key);
                        }}
                      >
                        {rail ? (
                          <Icon aria-hidden />
                        ) : (
                          <>
                            <span>{label}</span>
                            <ChevronRight aria-hidden />
                          </>
                        )}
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
            {/* 「유라 다시 보이기」 — 오늘 숨겼을 때만, 설정 묶음 바로 아래. */}
            <AdminYuraRestore
              userId={session.user.id}
              organizationId={session.organization.id}
              canView={session.capabilities.includes("guest_messages.view")}
              label={dictionary.guestMessages.assist.yura.float.showAgain}
            />
          </nav>
          {!term && <div className="asb-pinned">{pinned.map(link)}</div>}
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
              myProfile: dictionary.orgSwitch.myProfile,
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
              aria-label={rail ? dictionary.common.expandMenu : dictionary.common.collapseMenu}
              onClick={() => {
                setQuery(null);
                setRail(!rail);
              }}
            >
              <Menu />
            </button>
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
