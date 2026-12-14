"use client";

import "@/components/admin/admin-console.css";
import "@/components/admin/shared/adm-dropdown.css";
import "@/app/ops/service-pause/service-pause-console.css";
import "@/components/ops/ops-console.css";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  BellRing,
  Building2,
  Bug,
  Clock3,
  KeyRound,
  LogOut,
  PauseCircle,
  ToggleRight,
  UsersRound,
  type LucideIcon,
} from "lucide-react";
import { signOut } from "@/app/auth/actions";
import {
  OPS_ACCESS_PATH,
  OPS_BUGS_PATH,
  OPS_FEATURES_PATH,
  OPS_HEALTH_PATH,
  OPS_HOME_PATH,
  OPS_LOCALE_PATH,
  OPS_NOTICES_PATH,
  OPS_OPERATORS_PATH,
} from "@/components/ops/paths";
import { SERVICE_PAUSE_OPS_PATH } from "@/components/service-pause/format";
import type { Dictionary } from "@/lib/i18n";

export type OpsConsoleCopy = Dictionary["opsConsole"];

type NavItem = { href: string; label: string; icon: LucideIcon };

/**
 * G5 운영자 콘솔 틀 — 관리자 웹 콘솔과 같은 왼쪽 레일 · 위 줄(admin-console.css), 회사 세션은 없다(운영자는 회사 멤버가 아닐 수 있음).
 * 메뉴: 회사(목록 · 기능 스위치 · 시간대 · 통화 · 연결 · 작업) · 지원(버그 신고 · 비상 접근 · Foldy 안내) · 플랫폼(서비스 점검 · 운영자 관리).
 * 대시보드(회사 화면)로 돌아가는 링크는 두지 않는다 — 회사 화면은 관리자 웹 내 메뉴에서 들어온다(결정 6).
 */
export function OpsShell({ copy, title, userName, children }: { copy: OpsConsoleCopy; title: string; userName: string; children: ReactNode }) {
  const pathname = usePathname();
  const groups: { title: string; items: NavItem[] }[] = [
    {
      title: copy.navGroupCompanies,
      items: [
        { href: OPS_HOME_PATH, label: copy.navCompanies, icon: Building2 },
        { href: OPS_FEATURES_PATH, label: copy.navFeatures, icon: ToggleRight },
        { href: OPS_LOCALE_PATH, label: copy.navLocale, icon: Clock3 },
        { href: OPS_HEALTH_PATH, label: copy.navHealth, icon: Activity },
      ],
    },
    {
      title: copy.navGroupSupport,
      items: [
        { href: OPS_BUGS_PATH, label: copy.navBugs, icon: Bug },
        { href: OPS_ACCESS_PATH, label: copy.navAccess, icon: KeyRound },
        { href: OPS_NOTICES_PATH, label: copy.navNotices, icon: BellRing },
      ],
    },
    {
      title: copy.navGroupPlatform,
      items: [
        { href: SERVICE_PAUSE_OPS_PATH, label: copy.navServicePause, icon: PauseCircle },
        { href: OPS_OPERATORS_PATH, label: copy.navOperators, icon: UsersRound },
      ],
    },
  ];
  const isActive = (href: string) => (href === OPS_HOME_PATH ? pathname === href : pathname === href || pathname.startsWith(`${href}/`));
  const initial = Array.from(userName.trim())[0] ?? "·";

  return (
    <main className="adm">
      <div className="app">
        <aside className="side">
          <Link className="side__brand" href={OPS_HOME_PATH}>
            <span className="side__mark" aria-hidden="true" />
            <span style={{ minWidth: 0 }}>
              <span className="side__wm">Foldy</span>
              <span className="side__role" style={{ display: "block" }}>
                {copy.brandRole}
              </span>
            </span>
          </Link>
          <nav className="side__scroll" aria-label={copy.crumb}>
            {groups.map((group) => (
              <div className="navgrp" key={group.title}>
                <div className="navgrp__t">{group.title}</div>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  const on = isActive(item.href);
                  return (
                    <Link aria-current={on ? "page" : undefined} className={`navi${on ? " on" : ""}`} href={item.href} key={item.href}>
                      <span className="ic">
                        <Icon />
                      </span>
                      <span className="navi__t">{item.label}</span>
                    </Link>
                  );
                })}
              </div>
            ))}
          </nav>
        </aside>

        <section className="main">
          <header className="top">
            <div className="top__title">
              <div className="top__crumb">{copy.crumb}</div>
              <h1 className="top__h">{title}</h1>
            </div>
            <div className="top__actions">
              <span aria-hidden="true" className="top__av">
                {initial}
              </span>
              <form action={signOut}>
                <input name="next" type="hidden" value={`/auth/login?next=${OPS_HOME_PATH}`} />
                <button className="btn btn--ghost" type="submit">
                  <LogOut aria-hidden="true" className="ic" />
                  {copy.logout}
                </button>
              </form>
            </div>
          </header>
          <div className="content">
            <div className="cwrap">{children}</div>
          </div>
        </section>
      </div>
    </main>
  );
}
