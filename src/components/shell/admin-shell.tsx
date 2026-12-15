"use client";

import { displayRoleOf, displaySwitchableOrganizations } from "@/lib/support-mode";
import type { ReactNode } from "react";

import Link from "next/link";
import { Eye, Search } from "lucide-react";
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
  adminNavGroupOrder,
  canSeeAdminNavItem,
  getNavigationLabel,
  presentAdminNavItem,
  type AdminNavGroupKey,
} from "@/config/navigation";
import { getDictionary } from "@/lib/i18n";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import { OPS_HOME_PATH } from "@/components/ops/paths";
import { shouldShowOrgSwitch } from "@/lib/org-switch-view";

type AdminShellProps = {
  activeItem?: (typeof adminNavigation)[number]["id"];
  children: React.ReactNode;
  title: ReactNode;
};

export function AdminShell({ activeItem, children, title }: AdminShellProps) {
  const { session, orgClock } = useSession();
  // 훅은 조기 반환보다 앞에 와야 한다(세션이 없으면 아래에서 null 을 돌려준다).
  const navBadges = useAdminNavBadges();
  if (!session) {
    return null;
  }

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const c = dictionary.admin.console;
  const orgName = session.organization.name;
  const userName = session.user.name ?? "";
  // 내 메뉴 — 회사 2곳 이상(PMS 0-B UI)이거나 Foldy 운영자(G5 결정 6 — 회사 하나뿐이어도 콘솔 줄)일 때. 아니면 /account 링크.
  const switchable = displaySwitchableOrganizations(session);
  const isOperator = session.user.platformOperator;
  const showAccountMenu = shouldShowOrgSwitch(switchable) || isOperator;

  const groupLabel: Record<AdminNavGroupKey, string> = {
    top: "",
    operations: c.navGroupOps,
    people: c.navGroupPeople,
    info: c.navGroupInfo,
    ops: c.navGroupOpsAdmin,
  };

  return (
    <main className="adm">
      {/* B1 탭 제목 「(3) Foldy」 · 앱 배지 · 열린 탭 소리(결정 ③) — 그리는 것 없음. */}
      <AdminTabBadge />
      <div className="app">
        {/*
         * ── 사이드바 (따뜻한 에스프레소 레일) ──
         *
         * 평소에는 **아이콘만** 보이고 커서를 올리면 펼쳐진다. 조작 수단은 커서뿐이라
         * 접기/펴기 버튼도, 저장할 상태도 없다 — 규칙이 전부 CSS 안에서 끝난다
         * (admin-console.css 「사이드바 — 기본은 아이콘 레일」).
         */}
        <aside className="side">
          <Link className="side__brand" href="/admin">
            <span className="side__mark" aria-hidden="true" />
            <span style={{ minWidth: 0 }}>
              <span className="side__wm">Foldy</span>
              <span className="side__role" style={{ display: "block" }}>{c.brandRole}</span>
            </span>
          </Link>

          {/* 회사 설정으로 가는 링크(바꾸기 아님 — 회사 바꾸기는 오른쪽 위 내 메뉴, PMS 0-B). 그래서 펼침 화살표가 없다. */}
          <div className="orgsw">
            <Link
              aria-label={`${orgName} · ${c.orgSettings}`}
              className="orgsw__btn"
              href="/admin/settings"
              title={c.orgSettings}
            >
              <span className="orgsw__logo">{orgName.slice(0, 1)}</span>
              <span style={{ minWidth: 0 }}>
                <span className="orgsw__nm">{orgName}</span>
                <span className="orgsw__mt">{dictionary.roles[displayRoleOf(session)]}</span>
              </span>
            </Link>
          </div>

          <div className="side__scroll">
            {adminNavGroupOrder.map((groupKey) => {
              // 권한 키 · 회사별 기능 스위치(D11) · 합친 메뉴(0-H — 탭 하나라도 보이면)로 거르고, 첫 탭을 못 보는 합친 줄은
              // 그 사람이 들어갈 수 있는 탭 화면 이름 · 주소로(손님 메시지 → 게스트 피드백). 판정은 서버가 실은
              // `session.capabilities` · `enabledFeatures` 를 볼 뿐 — 이건 UX 다. 실제 차단은 페이지 · 서버 액션 · RLS.
              const items = adminNavigation
                .filter((item) => (adminNavGroupOf[item.id] ?? "operations") === groupKey && canSeeAdminNavItem(item, session))
                .map((item) => presentAdminNavItem(item, session));
              if (items.length === 0) return null;
              return (
                <div className="navgrp" key={groupKey}>
                  {groupLabel[groupKey] ? <div className="navgrp__t">{groupLabel[groupKey]}</div> : null}
                  {items.map((item) => {
                    const Icon = item.icon;
                    const count = navBadges[item.id] ?? 0;
                    return (
                      <Link
                        className={`navi${item.id === activeItem ? " on" : ""}`}
                        href={item.href}
                        key={item.id}
                      >
                        <span className="ic">
                          <Icon />
                          {count > 0 ? <i className="navi__dot" aria-hidden="true" /> : null}
                        </span>
                        <span className="navi__t">{getNavigationLabel(item, locale)}</span>
                        {count > 0 ? <span className="navi__badge amber">{count > 99 ? "99+" : count}</span> : null}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
            {/* 「유라 다시 보이기」 — 오늘 숨겼을 때만, 설정 묶음 바로 아래. */}
            <AdminYuraRestore
              userId={session.user.id}
              organizationId={session.organization.id}
              canView={session.capabilities.includes("guest_messages.view")}
              label={dictionary.guestMessages.assist.yura.float.showAgain}
            />
          </div>
        </aside>

        {/* ── 메인 ── */}
        <section className="main">
          <header className="top">
            <div className="top__title">
              <div className="top__crumb">{orgName} · {c.crumbOps}</div>
              <div className="top__h">{title}</div>
            </div>
            {/* 세계 시각 — 회사 시간대 칩, 누르면 손님이 많은 12곳(회사 기준 시차). 검색칸 왼쪽에 서서 오른쪽 묶음을 민다(world-clock.css).
                회사 시간대를 못 읽었으면 그리지 않는다(도쿄로 떨어지지 않음). */}
            {orgClock ? <WorldClockChip copy={dictionary.worldClock} orgClock={orgClock} /> : null}
            {/* 판매 캘린더 권한이 있으면 예약 검색(고객명 · 예약번호 · 전화번호 → 예약 상세 패널).
                없으면 예전 자리 표시 입력 그대로 — 그 사람에게 열어 줄 패널이 없다. */}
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
            ) : (
              <div className="search">
                <span className="ic"><Search /></span>
                <input placeholder={c.searchPlaceholder} type="search" />
              </div>
            )}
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
              {showAccountMenu ? (
                <AdminAccountMenu
                  avatarLabel={c.account}
                  copy={{
                    back: dictionary.orgSwitch.back,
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
              ) : (
                <Link className="top__av" href="/account?mode=admin" aria-label={c.account}>
                  {userName.slice(0, 1) || "·"}
                </Link>
              )}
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
    <div className="navgrp">
      {/* 접힌 레일에선 글자가 투명 — 이름은 aria-label 로. */}
      <button type="button" className="navi navi--action" onClick={restore} aria-label={label}>
        <span className="ic">
          <Eye aria-hidden="true" />
        </span>
        <span className="navi__t">{label}</span>
      </button>
    </div>
  );
}
