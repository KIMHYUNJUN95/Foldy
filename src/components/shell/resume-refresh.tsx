"use client";

import { useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { isConnected, subscribeConnectivity } from "@/lib/mobile-connectivity";
import { beginResume, createResumeLiveScheduler } from "@/lib/resume-live-refresh";
import { hasOpenOverlay } from "@/lib/swipe-back/controller";

/** 이만큼 넘게 나가 있다 돌아오면 새로 고친다. */
const STALE_MS = 5 * 60_000;

/** 지금 무언가 입력 · 작성 중인가 — 그때 통째로 다시 불러오면 쓴 글이 날아간다. */
function isEditing() {
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.closest('input, textarea, select, [contenteditable="true"]')) return true;
  if (hasOpenOverlay() || document.querySelector('[data-photo-draft="true"]')) return true;
  if (document.querySelector('[data-unsaved-draft="true"]')) return true;
  // 포커스는 없어도 글이 든 칸이 있으면(작성 화면을 두고 나갔다 온 경우) 다시 불러오지 않는다 — 다음 복귀 때 다시 본다.
  // React 의 제어 입력칸은 value 속성까지 맞춰 써서 「바뀐 칸」을 가려낼 수 없어, 빈 칸이 아니면 다 쓰는 중으로 본다.
  const typed = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="number"], input[type="tel"], input[type="email"], input[type="url"]';
  for (const field of document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(typed)) {
    if (field.value.trim()) return true;
  }
  for (const editor of document.querySelectorAll<HTMLElement>('[contenteditable="true"], [contenteditable=""], [contenteditable="plaintext-only"]')) {
    if (editor.textContent?.trim()) return true;
  }
  return false;
}

async function deployChanged(signal: AbortSignal) {
  const current = process.env.FOLDY_DEPLOY_ID;
  if (!current || current === "dev") return false;
  try {
    const res = await fetch("/api/build", { cache: "no-store", signal });
    if (!res.ok) return false;
    const body = (await res.json()) as { build?: unknown };
    return typeof body.build === "string" && body.build !== current;
  } catch {
    return false;
  }
}

/**
 * 앱으로 돌아오면 새로 고치기 (2026-10-22 네이티브 점검) — 모바일 레이아웃에 한 번만 둔다. 앱 · 홈 화면 PWA · 브라우저 모두.
 *
 * 전엔 백그라운드에서 돌아와도 화면이 그대로였다 — 아침에 앱을 열면 어젯밤 화면이 보였고 직접 당겨 새로 고쳐야 했다.
 * 이제 5분 넘게 나가 있다 돌아오면(`visibilitychange` — 앱 WebView 도 백그라운드에서 hidden 이 된다):
 * - 그사이 **새 배포**가 나갔고 입력 · 시트 중이 아니면 통째로 다시 불러온다 — 앱은 배포된 웹을 띄우므로 이게 곧 앱 업데이트다.
 * - 아니면 `router.refresh()` — 화면 · 스크롤 · 입력은 그대로 두고 서버 내용만 새로 받는다.
 * 오프라인이면 연결이 돌아올 때까지 기다린다(오프라인 알약이 알린다). 상세 docs/product/16-mobile-navigation.md 「앱으로 돌아오면 새로 고침」.
 */
export function ResumeRefresh() {
  const router = useRouter();

  const pathname = usePathname();
  useEffect(() => {
    let hiddenAt = document.visibilityState === "hidden" ? Date.now() : null;
    let resume: ReturnType<typeof beginResume> | undefined;
    let pending: AbortController | undefined;
    // 확인을 마치기 전에 다시 숨기면 같은 화면으로 복귀할 때만 재시도한다.
    let unfinishedHref: string | undefined;

    let reconnect = createResumeLiveScheduler(router);
    let offline = !isConnected();
    let deferred = false;

    function recover() {
      deferred = false;
      // 재연결은 배포가 바뀌어도 문서 전체를 교체하지 않는다. 실시간 구독과 같은 프레임에 합친다.
      if (navigator.onLine) reconnect.onReconnect();
      else {
        // WebView가 OS 연결 복구보다 늦을 때 일반 스케줄러는 조회하지 않는다.
        resume = beginResume(router);
        resume.refresh();
      }
    }

    const unsubscribe = subscribeConnectivity(() => {
      if (!isConnected()) {
        offline = true;
        reconnect.dispose();
        reconnect = createResumeLiveScheduler(router);
        cancel();
        return;
      }
      if (!offline) return;
      offline = false;
      if (hiddenAt !== null || document.visibilityState !== "visible") deferred = true;
      else recover();
    });

    function cancel() {
      pending?.abort();
      pending = undefined;
    }

    function onHide() {
      resume?.dispose();
      cancel();
      hiddenAt ??= Date.now();
    }

    async function onVisibility() {
      if (document.visibilityState === "hidden") {
        onHide();
        return;
      }
      if (hiddenAt === null || document.visibilityState !== "visible") return;
      const away = Date.now() - hiddenAt;
      hiddenAt = null;
      const href = window.location.href;
      const retry = unfinishedHref === href;
      unfinishedHref = undefined;
      if (!isConnected()) {
        offline = true;
        return;
      }
      reconnect.onVisible();
      if (deferred) {
        recover();
        return;
      }
      if (!retry && away < STALE_MS) return;
      const cycle = beginResume(router);
      resume = cycle;
      if (isEditing()) {
        cycle.refresh();
        return;
      }

      unfinishedHref = href;
      const controller = new AbortController();
      pending = controller;
      const { signal } = controller;
      // 입력 뒤 포커스를 옮기거나 칸을 비워도 이번 복귀에서는 초안을 보호한다.
      let edited = false;
      const protect = () => { edited = true; };
      document.addEventListener("input", protect, { capture: true, signal });
      document.addEventListener("change", protect, { capture: true, signal });

      function finish(changed: boolean) {
        if (signal.aborted) return;
        unfinishedHref = undefined;
        cancel();
        if (document.visibilityState !== "visible" || !isConnected() || window.location.href !== href) return;
        if (changed && !edited && !isEditing()) window.location.reload();
        else cycle.refresh();
      }

      const timer = setTimeout(() => finish(false), 5_000);
      signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
      finish(await deployChanged(signal));
    }

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onHide);
    // 뒤로 가기 캐시에서 visibilitychange 없이 돌아와도 hiddenAt을 한 번만 소비한다.
    window.addEventListener("pageshow", onVisibility);
    return () => {
      resume?.dispose();
      cancel();
      unsubscribe();
      reconnect.dispose();
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onVisibility);
    };
  }, [router, pathname]);

  return null;
}
