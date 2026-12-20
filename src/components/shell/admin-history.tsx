"use client";

import { ArrowLeft, ArrowRight } from "lucide-react";
import { useEffect, useSyncExternalStore } from "react";

type HistoryNavigation = EventTarget & { canGoBack: boolean; canGoForward: boolean };
const navigation = () => (window as Window & { navigation?: HistoryNavigation }).navigation;
const standalone = () => window.matchMedia("(display-mode: standalone)");
const desktop = () => window.matchMedia("(any-pointer: fine)");

function subscribe(update: () => void) {
  const app = standalone();
  const pointer = desktop();
  const nav = navigation();
  app.addEventListener("change", update);
  pointer.addEventListener("change", update);
  nav?.addEventListener("currententrychange", update);
  window.addEventListener("pageshow", update);
  window.addEventListener("popstate", update);
  return () => {
    app.removeEventListener("change", update);
    pointer.removeEventListener("change", update);
    nav?.removeEventListener("currententrychange", update);
    window.removeEventListener("pageshow", update);
    window.removeEventListener("popstate", update);
  };
}

// 방향별 기록을 알 수 없는 구형 브라우저는 이동 가능 여부를 브라우저에 맡긴다.
function snapshot() {
  if (!standalone().matches || !desktop().matches) return "hidden";
  const nav = navigation();
  if (!nav) return "both";
  if (nav.canGoBack && nav.canGoForward) return "both";
  if (nav.canGoBack) return "back";
  return nav.canGoForward ? "forward" : "none";
}

export function AdminHistory({ back, forward }: { back: string; forward: string }) {
  const state = useSyncExternalStore(subscribe, snapshot, () => "hidden");
  const visible = state !== "hidden";
  useEffect(() => {
    if (!visible) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.shiftKey || event.ctrlKey) return;
      if (
        event.target instanceof Element &&
        event.target.closest("input, textarea, select, [contenteditable], [role=textbox]")
      )
        return;
      const command = event.metaKey && !event.altKey;
      const alt = event.altKey && !event.metaKey;
      const goBack = (command && event.code === "BracketLeft") || (alt && event.key === "ArrowLeft");
      const goForward = (command && event.code === "BracketRight") || (alt && event.key === "ArrowRight");
      if (!goBack && !goForward) return;
      event.preventDefault();
      const nav = navigation();
      if (nav && !(goBack ? nav.canGoBack : nav.canGoForward)) return;
      if (goBack) window.history.back();
      else window.history.forward();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visible]);
  if (!visible) return null;
  return (
    <div className="asb-history">
      <button
        type="button"
        aria-label={back}
        title={back}
        disabled={state !== "both" && state !== "back"}
        onClick={() => window.history.back()}
      >
        <ArrowLeft aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={forward}
        title={forward}
        disabled={state !== "both" && state !== "forward"}
        onClick={() => window.history.forward()}
      >
        <ArrowRight aria-hidden="true" />
      </button>
    </div>
  );
}
