"use client";

import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent } from "react";
import Link from "next/link";
import { ArrowLeftRight, ChevronLeft, ChevronRight, LogOut, Settings, ShieldCheck, UserRound } from "lucide-react";
import { signOut } from "@/app/auth/actions";
import { OrgSwitchList } from "@/components/shell/org-switch-list";
import type { DisplayRole } from "@/lib/support-mode";
import type { SwitchableOrganization } from "@/lib/active-organization";
import { otherOrganizationCount } from "@/lib/org-switch-view";
import "@/components/shell/org-switch.css";

/** PC 사이드바 하단 계정 메뉴. 회사 목록과 로그인한 운영자 콘솔은 기존 권한을 따른다. */
const CLOSE_MS = 260; // --dur-popup

type View = "menu" | "list";

export function AdminAccountMenu({
  avatarLabel,
  copy,
  currentOrganizationId,
  opsConsoleHref = null,
  orgName,
  organizations,
  role,
  roleLabels,
  userName,
}: {
  avatarLabel: string;
  copy: {
    accountSettings?: string;
    back: string;
    opsConsole: string;
    chooseCompany: string;
    failed: string;
    logout: string;
    menuLabel: string;
    moreCount: string;
    myProfile: string;
    switchCompany: string;
    switching: string;
    unavailable: string;
  };
  currentOrganizationId: string;
  /** Foldy 운영자 콘솔 주소 — 운영자일 때만 넘긴다(세션의 platformOperator 판정은 셸이, 콘솔 진입 판정은 /ops 서버가). */
  opsConsoleHref?: string | null;
  orgName: string;
  organizations: readonly SwitchableOrganization[];
  role: DisplayRole;
  roleLabels: Record<DisplayRole, string>;
  userName: string;
}) {
  const [phase, setPhase] = useState<"closed" | "open" | "closing">("closed");
  const [view, setView] = useState<View>("menu");
  const [dir, setDir] = useState<"in" | "back">("in");
  const [instant, setInstant] = useState(false);
  const [firstView, setFirstView] = useState(true);
  const [busy, setBusy] = useState(false);
  const anchorRef = useRef<HTMLDivElement | null>(null);
  const avatarRef = useRef<HTMLButtonElement | null>(null);
  const popRef = useRef<HTMLDivElement | null>(null);
  const focusAfterViewRef = useRef<"first" | "switch" | null>(null);

  const open = phase !== "closed";
  const others = otherOrganizationCount(organizations, currentOrganizationId);

  const close = (returnFocus: boolean) => {
    if (busy) return; // 이동 중에는 닫지 않는다 — 곧 전체 새로 불러오기.
    setPhase((p) => (p === "open" ? "closing" : p));
    if (returnFocus) avatarRef.current?.focus();
  };

  // 닫힘 애니메이션이 끝나면 내린다(키보드로 열었으면 바로).
  useEffect(() => {
    if (phase !== "closing") return;
    const timer = setTimeout(() => setPhase("closed"), instant ? 0 : CLOSE_MS);
    return () => clearTimeout(timer);
  }, [phase, instant]);

  // 바깥 클릭으로 닫기.
  useEffect(() => {
    if (phase !== "open") return;
    const onPointerDown = (event: PointerEvent) => {
      if (busy) return;
      if (anchorRef.current && !anchorRef.current.contains(event.target as Node)) {
        setPhase("closing");
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [phase, busy]);

  // 메뉴가 뜨거나 보기가 바뀐 뒤 초점 — 메뉴는 첫 항목, 목록에서 돌아오면 「다른 회사로 이동」.
  useEffect(() => {
    if (phase !== "open" || view !== "menu") return;
    const want = focusAfterViewRef.current;
    if (!want) return;
    focusAfterViewRef.current = null;
    const items = popRef.current?.querySelectorAll<HTMLElement>("[data-osw-item]");
    const target =
      want === "switch" ? popRef.current?.querySelector<HTMLElement>("[data-osw-switch]") : items?.[0];
    target?.focus();
  }, [phase, view]);

  const toggle = (event: MouseEvent<HTMLButtonElement>) => {
    if (phase === "open") {
      close(false);
      return;
    }
    // detail === 0 → 키보드(Enter · Space)로 누름. 키보드로 연 메뉴는 움직이지 않는다.
    setInstant(event.detail === 0);
    setView("menu");
    setDir("in");
    setFirstView(true);
    focusAfterViewRef.current = "first";
    setPhase("open");
  };

  const showList = () => {
    setDir("in");
    setFirstView(false);
    setView("list");
  };

  const showMenu = () => {
    setDir("back");
    setFirstView(false);
    focusAfterViewRef.current = "switch";
    setView("menu");
  };

  const onKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (busy) return;
      if (view === "list") showMenu();
      else close(true);
      return;
    }
    if (event.key === "Tab") {
      // 초점을 아바타로 먼저 옮기고 기본 Tab 을 그대로 둔다 → 아바타 다음(Shift+Tab 이면 앞) 요소로 간다.
      // 이동 중엔 닫히지 않으니 초점도 메뉴 안에 둔다.
      if (busy) {
        event.preventDefault();
        return;
      }
      close(true);
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp" && event.key !== "Home" && event.key !== "End") return;
    const items = Array.from(
      popRef.current?.querySelectorAll<HTMLElement>("[data-osw-item]:not(:disabled)") ?? [],
    );
    if (items.length === 0) return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    let next = 0;
    if (event.key === "End") next = items.length - 1;
    else if (event.key === "ArrowDown") next = index < 0 ? 0 : (index + 1) % items.length;
    else if (event.key === "ArrowUp") next = index < 0 ? items.length - 1 : (index - 1 + items.length) % items.length;
    items[next]?.focus();
  };

  const initial = Array.from(userName.trim())[0] ?? "·";

  return (
    <div className="osw-anchor" ref={anchorRef}>
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        aria-label={avatarLabel}
        className="asb-account osw-av"
        onClick={toggle}
        ref={avatarRef}
        type="button"
      >
        <span className="asb-avatar">{initial}</span>
        <span className="asb-name">{userName}<small>{orgName}</small></span>
        <ChevronRight aria-hidden />
      </button>

      {open ? (
        <div
          aria-label={copy.menuLabel}
          className="osw-pop"
          data-instant={instant ? "" : undefined}
          data-state={phase === "closing" ? "closing" : "open"}
          onKeyDown={onKeyDown}
          ref={popRef}
          role="menu"
        >
          {view === "menu" ? (
            <div className="osw-view" data-dir={dir} data-first={firstView ? "" : undefined} key="menu">
              <div className="osw-head" role="presentation">
                <span aria-hidden="true" className="osw-head__av">
                  {initial}
                </span>
                <span style={{ minWidth: 0 }}>
                  <span className="osw-head__nm">{userName}</span>
                  <span className="osw-head__sub">
                    {orgName} · {roleLabels[role]}
                  </span>
                </span>
              </div>
              <div className="osw-sep" role="separator" />
              <Link
                className="osw-item"
                data-osw-item=""
                href="/account?mode=admin#identity"
                onClick={() => close(false)}
                role="menuitem"
              >
                <UserRound aria-hidden="true" />
                <span className="osw-item__lbl">{copy.myProfile}</span>
              </Link>
              {copy.accountSettings && (
                <Link className="osw-item" data-osw-item="" href="/account?mode=admin"
                  onClick={() => close(false)} role="menuitem">
                  <Settings aria-hidden />
                  <span className="osw-item__lbl">{copy.accountSettings}</span>
                </Link>
              )}
              {others > 0 ? (
                <button
                  className="osw-item"
                  data-osw-item=""
                  data-osw-switch=""
                  onClick={showList}
                  role="menuitem"
                  type="button"
                >
                  <ArrowLeftRight aria-hidden="true" />
                  <span className="osw-item__lbl">{copy.switchCompany}</span>
                  <span className="osw-item__meta">{copy.moreCount.replace("{count}", String(others))}</span>
                  <ChevronRight aria-hidden="true" className="osw-item__chev" />
                </button>
              ) : null}
              {opsConsoleHref ? (
                <Link
                  className="osw-item"
                  data-osw-item=""
                  href={opsConsoleHref}
                  onClick={() => close(false)}
                  role="menuitem"
                >
                  <ShieldCheck aria-hidden="true" />
                  <span className="osw-item__lbl">{copy.opsConsole}</span>
                </Link>
              ) : null}
              <div className="osw-sep" role="separator" />
              <form action={signOut} className="osw-form" role="none">
                <button className="osw-item" data-osw-item="" role="menuitem" type="submit">
                  <LogOut aria-hidden="true" />
                  <span className="osw-item__lbl">{copy.logout}</span>
                </button>
              </form>
            </div>
          ) : (
            <div className="osw-view" data-dir={dir} key="list">
              <div className="osw-listhead" role="presentation">
                <button
                  aria-label={copy.back}
                  className="osw-back"
                  disabled={busy}
                  onClick={showMenu}
                  type="button"
                >
                  <ChevronLeft aria-hidden="true" />
                </button>
                <span className="osw-listhead__t">{copy.chooseCompany}</span>
              </div>
              <OrgSwitchList
                copy={{ switching: copy.switching, failed: copy.failed, unavailable: copy.unavailable }}
                currentId={currentOrganizationId}
                focusCurrentOnMount
                itemRole="menuitem"
                onBusyChange={setBusy}
                onClose={() => close(true)}
                organizations={organizations}
                roleLabels={roleLabels}
              />
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
