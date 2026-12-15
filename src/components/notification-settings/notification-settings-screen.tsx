"use client";

import { BellRing, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { useIsTablet } from "@/components/shell/split-list";
import { haptic } from "@/lib/haptics";
import type { NativeNotificationSettings } from "@/lib/notifications/native-settings-core";
import type { NotificationSettingsView } from "@/lib/notifications/settings-model";

import { CompanySettings } from "./company-settings";
import { DevicesPane, MoreGroup, MuteControl, PreviewPane, SoundPane, StatusCard, isNsSub, useNativeSettings, type NsLocale, type NsSub } from "./native-panes";
import { NsToast, useNsToast, type NsCopy } from "./ns-shared";
import { PersonalSettings } from "./personal-settings";
import { useWebPush } from "./use-web-push";

/**
 * 알림 설정 한 화면(N4 + B1, 문서 24a · 24b) — 모바일(설정 › 알림)과 대시보드(설정 › 알림)가 같은 조각을 다르게 놓는다.
 * - 모바일: 상태 카드 · 잠깐 끄기 → 내 알림 → 「자세히」(소리 · 미리보기 · 내 기기) → 회사 알림 줄(맨 아래 · 관리자만).
 *   폰 · 폴드 = 줄을 누르면 다음 화면(`?sub=`, pushState — 스와이프 뒤로), 태블릿 = 오른쪽 칸(replaceState). 결정 ④ ⑤.
 * - 대시보드 1280: 왼쪽 목차 · 오른쪽 내용(모바일과 같은 항목). 회사 알림은 목차의 마지막 줄 → `?view=company`.
 * 회사 칸은 서버가 `automation.manage` 일 때만 데이터를 준다(`view.company`). 모바일로 가는 링크는 대시보드에 두지 않는다.
 */
export function NotificationSettingsScreen({
  copy,
  view,
  native,
  locale,
  variant,
}: {
  copy: NsCopy;
  view: NotificationSettingsView;
  native: NativeNotificationSettings;
  locale: NsLocale;
  variant: "mobile" | "admin";
}) {
  const { toast, show, hide } = useNsToast();
  const push = useWebPush();
  const api = useNativeSettings(native, copy, locale, show);
  const params = useSearchParams();
  const toastNode = <NsToast onDismiss={hide} toast={toast} undoLabel={copy.undo} />;

  if (variant === "admin") {
    const companyView = params.get("view") === "company" && view.company ? view.company : null;
    return (
      <div className="ns ns-admin-toast">
        <AdminLayout
          company={companyView ? <CompanySettings copy={copy} showToast={show} variant="admin" view={companyView} /> : null}
          copy={copy}
          hasCompany={Boolean(view.company)}
        >
          <PersonalSettings
            copy={copy}
            followHref={null}
            showToast={show}
            top={
              <>
                <StatusCard api={api} copy={copy} push={push} showToast={show} />
                <MuteControl api={api} copy={copy} push={push} variant="admin" />
              </>
            }
            variant="admin"
            view={view.personal}
          />
          <section aria-labelledby="ns-sound-h" className="ns-sec">
            <header>
              <h2 id="ns-sound-h">{copy.b1.soundTitle}</h2>
            </header>
            <SoundPane api={api} copy={copy} variant="admin" />
          </section>
          <section aria-labelledby="ns-preview-h" className="ns-sec">
            <header>
              <h2 id="ns-preview-h">{copy.b1.previewTitle}</h2>
            </header>
            <PreviewPane api={api} copy={copy} />
          </section>
          <section aria-labelledby="ns-devices-h" className="ns-sec">
            <header>
              <h2 id="ns-devices-h">{copy.b1.devicesTitle}</h2>
            </header>
            <DevicesPane copy={copy} locale={locale} push={push} showToast={show} timeZone={api.native.timeZone} />
          </section>
        </AdminLayout>
        {toastNode}
      </div>
    );
  }

  return <MobileLayout api={api} copy={copy} params={params} push={push} show={show} toastNode={toastNode} view={view} locale={locale} />;
}

/* ── 모바일 ── */

function MobileLayout({
  copy,
  view,
  api,
  push,
  show,
  params,
  toastNode,
  locale,
}: {
  copy: NsCopy;
  view: NotificationSettingsView;
  api: ReturnType<typeof useNativeSettings>;
  push: ReturnType<typeof useWebPush>;
  show: ReturnType<typeof useNsToast>["show"];
  params: ReturnType<typeof useSearchParams>;
  toastNode: React.ReactNode;
  locale: NsLocale;
}) {
  const isTablet = useIsTablet();
  const raw = params.get("sub");
  const sub: NsSub | null = isNsSub(raw) && (raw !== "company" || view.company) ? raw : null;

  // 초점 옮기기(문서 24b §8) — 폰 · 폴드에서 다음 화면이 열리면 그 화면 제목으로, 돌아오면 눌렀던 줄로.
  const paneRef = useRef<HTMLDivElement>(null);
  const pressedRow = useRef<HTMLElement | null>(null);
  const prevSub = useRef<NsSub | null>(sub);
  useEffect(() => {
    const was = prevSub.current;
    prevSub.current = sub;
    if (was === sub) return;
    if (sub) {
      if (isTablet) return; // 태블릿은 줄과 칸이 나란히 — 초점은 누른 줄에 둔다
      const title = paneRef.current?.querySelector<HTMLElement>(".ns-pane-title, #ns-company-title");
      if (title) {
        if (!title.hasAttribute("tabindex")) title.tabIndex = -1;
        title.focus({ preventScroll: true });
      }
      return;
    }
    const row = pressedRow.current;
    pressedRow.current = null;
    if (row?.isConnected) row.focus({ preventScroll: true });
  }, [sub, isTablet]);

  const open = (next: NsSub) => {
    haptic("light");
    const active = document.activeElement;
    if (active instanceof HTMLElement && active !== document.body) pressedRow.current = active;
    const url = `${window.location.pathname}?sub=${next}`;
    if (isTablet) {
      window.history.replaceState(null, "", url);
      return;
    }
    window.history.pushState(null, "", url);
    window.scrollTo({ top: 0 });
  };

  const paneTitle: Record<NsSub, string> = {
    sound: copy.b1.soundTitle,
    preview: copy.b1.previewTitle,
    devices: copy.b1.devicesTitle,
    company: copy.companyTitle,
  };

  const pane =
    sub === "sound" ? (
      <SoundPane api={api} copy={copy} variant="mobile" />
    ) : sub === "preview" ? (
      <PreviewPane api={api} copy={copy} />
    ) : sub === "devices" ? (
      <DevicesPane copy={copy} locale={locale} push={push} showToast={show} timeZone={api.native.timeZone} />
    ) : sub === "company" && view.company ? (
      <CompanySettings copy={copy} showToast={show} variant="mobile" view={view.company} />
    ) : null;

  return (
    <div className="ns ns-m" data-sub={sub ?? undefined}>
      <h1 data-large-title="">{copy.title}</h1>
      <div className="ns-split">
        <div className="ns-split__list">
          <PersonalSettings
            copy={copy}
            followHref="/mobile/notifications"
            more={<MoreGroup active={sub} api={api} copy={copy} onOpen={open} />}
            showToast={show}
            top={
              <>
                <StatusCard api={api} copy={copy} push={push} showToast={show} />
                <MuteControl api={api} copy={copy} push={push} variant="mobile" />
              </>
            }
            variant="mobile"
            view={view.personal}
          />
          {view.company ? (
            <div className="ns-block ns-company-row">
              <div className="ns-rows">
                <button className={sub === "company" ? "ns-row is-on" : "ns-row"} onClick={() => open("company")} type="button">
                  <span className="ns-row__t">
                    <b>{copy.companyTitle}</b>
                    <span>{copy.b1.companyRowHint}</span>
                  </span>
                  <span className="ns-row__v">
                    <ChevronRight aria-hidden="true" />
                  </span>
                </button>
              </div>
            </div>
          ) : null}
        </div>
        <div className="ns-split__pane">
          {pane ? (
            <div className="ns-pane-wrap" key={sub} ref={paneRef}>
              {sub !== "company" ? <h2 className="ns-pane-title" tabIndex={-1}>{sub ? paneTitle[sub] : null}</h2> : null}
              {pane}
            </div>
          ) : (
            <div className="ns-pane-empty">
              <span aria-hidden="true" className="ns-pane-empty__icon">
                <BellRing />
              </span>
              <b>{copy.b1.emptyPaneTitle}</b>
              <p>{copy.b1.emptyPane}</p>
            </div>
          )}
        </div>
      </div>
      {toastNode}
    </div>
  );
}

/* ── 대시보드: 왼쪽 목차 · 오른쪽 내용 ── */

const TOC_IDS = ["ns-sec-status", "ns-sec-mute", "ns-personal", "ns-sec-sound", "ns-sec-preview", "ns-sec-devices"] as const;

function AdminLayout({ copy, hasCompany, company, children }: { copy: NsCopy; hasCompany: boolean; company: React.ReactNode; children: React.ReactNode }) {
  const [current, setCurrent] = useState<string>(TOC_IDS[0]);
  const labels: Record<(typeof TOC_IDS)[number], string> = {
    "ns-sec-status": copy.deviceTitle,
    "ns-sec-mute": copy.b1.muteTitle,
    "ns-personal": copy.personalTitle,
    "ns-sec-sound": copy.b1.soundTitle,
    "ns-sec-preview": copy.b1.previewTitle,
    "ns-sec-devices": copy.b1.devicesTitle,
  };

  // 지금 보이는 묶음을 목차에 옅은 보라 바탕으로 — 스크롤 위치를 따라간다(회사 화면에서는 끈다).
  useEffect(() => {
    if (company) return;
    const nodes = TOC_IDS.map((id) => document.getElementById(id)).filter((n): n is HTMLElement => Boolean(n));
    // 목차 표시 — 위에서 120px 선을 지난 마지막 묶음(문서 순서). 아무것도 안 지났으면 첫 묶음.
    const pick = () => {
      let id = nodes[0]?.id;
      for (const n of nodes) if (n.getBoundingClientRect().top <= 120) id = n.id;
      if (id) setCurrent(id);
    };
    pick();
    window.addEventListener("scroll", pick, { passive: true, capture: true });
    // 회사 화면에서 목차의 내 알림 줄을 눌러 돌아왔으면 그 묶음으로 내려간다.
    const hashed = window.location.hash.slice(1);
    if (hashed && (TOC_IDS as readonly string[]).includes(hashed)) document.getElementById(hashed)?.scrollIntoView({ block: "start" });
    return () => window.removeEventListener("scroll", pick, { capture: true });
  }, [company]);

  return (
    <div className="ns-pc">
      <nav aria-label={copy.b1.tocLabel} className="ns-toc">
        {TOC_IDS.map((id) => (
          <a
            aria-current={!company && current === id ? "true" : undefined}
            className={!company && current === id ? "is-on" : undefined}
            href={`#${id}`}
            key={id}
            onClick={(e) => {
              if (company) {
                e.preventDefault();
                window.history.pushState(null, "", `${window.location.pathname}#${id}`);
                setCurrent(id);
                return;
              }
              e.preventDefault();
              document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
              setCurrent(id);
            }}
          >
            {labels[id]}
          </a>
        ))}
        {hasCompany ? (
          <a
            aria-current={company ? "page" : undefined}
            className={company ? "is-on ns-toc__company" : "ns-toc__company"}
            href="?view=company"
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState(null, "", `${window.location.pathname}?view=company`);
              window.scrollTo({ top: 0 });
            }}
          >
            {copy.companyTitle}
          </a>
        ) : null}
      </nav>
      <div className="ns-pc__body">{company ?? <div className="ns-pc__personal">{children}</div>}</div>
    </div>
  );
}
