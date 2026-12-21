"use client";

import { useEffect, useRef, type RefObject } from "react";
import { requestSwipeRate } from "@/lib/swipe-back/refresh-rate";
import { panelMotion } from "@/lib/panel-motion";
import { TABLET_QUERY } from "@/lib/split-pane";
import { haptic } from "@/lib/haptics";

const SLOP = 8;
const FLICK_MIN_DISTANCE = 16;
const FLICK = 0.4; // px/ms

// 열기는 메뉴 손잡이만 사용한다. 본문 가로 손짓은 화면 뒤로가기와 각 화면에 맡긴다.
export function useDrawerDragClose({
  drawerRef, revealRef, open, onClose, onOpen,
}: {
  drawerRef: RefObject<HTMLElement | null>;
  revealRef: RefObject<HTMLElement | null>;
  open: boolean;
  onClose: () => void;
  onOpen: () => void;
}) {
  // 같은 프레임에서 다시 잡아도 앞선 정리가 새 전환을 덮어쓰지 않게 한다.
  const clearMotion = useRef<(() => void) | null>(null);
  // 버튼으로 전환하거나 당기기를 취소한 뒤 돌아올 때도 실제 전환 구간만 요청한다.
  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    let release: (() => void) | undefined;
    const stop = () => {
      release?.();
      release = undefined;
    };
    const handle = (event: TransitionEvent) => {
      if (event.target !== drawer || event.propertyName !== "transform") return;
      if (event.type === "transitionrun") release ??= requestSwipeRate(window);
      else stop();
    };
    drawer.addEventListener("transitionrun", handle);
    drawer.addEventListener("transitionend", handle);
    drawer.addEventListener("transitioncancel", handle);
    window.addEventListener("pagehide", stop);
    return () => {
      clearMotion.current?.();
      drawer.removeEventListener("transitionrun", handle);
      drawer.removeEventListener("transitionend", handle);
      drawer.removeEventListener("transitioncancel", handle);
      window.removeEventListener("pagehide", stop);
      stop();
    };
  }, [drawerRef]);

  useEffect(() => {
    const drawer = drawerRef.current;
    const frame = revealRef.current;
    if (!drawer || !frame) return;
    let phase: "idle" | "pending" | "dragging" = "idle";
    let startX = 0, startY = 0, width = 0, offset = 0;
    const direction = open ? -1 : 1;
    const page = frame.querySelector<HTMLElement>(":scope > .reveal-page");
    let origin = 0, peak = 0, frozen = false;
    let lastX = 0, lastT = 0, velocity = 0;
    let release: (() => void) | undefined;
    const panels = frame.querySelectorAll<HTMLElement>(":scope > :is(.reveal-menu, .reveal-shade, .reveal-page)");

    const render = () => {
      const progress = Math.min(1, Math.max(0, (origin + offset) / width));
      for (const panel of panels) panel.style.setProperty("--menu-progress", String(progress));
    };
    const finish = (released: boolean) => {
      const dragging = phase === "dragging";
      phase = "idle";
      if (frozen || dragging) {
        frozen = false;
        frame.removeAttribute("data-dragging-menu");
        for (const panel of panels) panel.style.removeProperty("--menu-progress");
      }
      if (!dragging) return;
      release?.();
      release = undefined;
      document.documentElement.removeAttribute("data-gesture");
      const travel = offset * direction;
      const reversed = peak - travel >= FLICK_MIN_DISTANCE && velocity * direction <= -FLICK;
      const remaining = open ? origin : width - origin;
      const reachedEdge = travel >= FLICK_MIN_DISTANCE && travel >= remaining - 1;
      const flick = travel >= FLICK_MIN_DISTANCE && velocity * direction >= FLICK;
      const commit = released && !reversed && (travel >= width * .3 || reachedEdge || flick);
      if (released) {
        const opening = commit ? !open : open;
        const x = Math.min(width, Math.max(0, origin + offset));
        const motion = panelMotion(opening ? width - x : x, opening ? velocity : -velocity, opening ? 420 : 400);
        // 이번 전환의 시작 시점에만 덮어쓴다. 다음 탭은 기본 곡선을 쓴다.
        clearMotion.current?.();
        frame.style.setProperty("--release-time", motion.duration + "ms");
        frame.style.setProperty("--release-ease", motion.easing);
        let raf = requestAnimationFrame(() => {
          raf = requestAnimationFrame(clear);
        });
        function clear() {
          cancelAnimationFrame(raf);
          clearMotion.current = null;
          frame?.style.removeProperty("--release-time");
          frame?.style.removeProperty("--release-ease");
        }
        clearMotion.current = clear;
      }
      if (commit) {
        haptic("light");
        if (open) onClose();
        else onOpen();
      }
    };
    const cancel = () => finish(false);
    const tablet = window.matchMedia(TABLET_QUERY);
    const layoutWidth = () => document.documentElement.clientWidth;
    let startWidth = 0;
    const resized = () => {
      if (phase !== "idle" && layoutWidth() !== startWidth) cancel();
    };
    const syncTablet = () => {
      if (!tablet.matches) return;
      cancel();
      if (open) onClose();
    };
    const start = (event: TouchEvent) => {
      cancel();
      if (tablet.matches || event.touches.length !== 1) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!open && !target?.closest("[data-reveal-handle]")) return;
      if (open && target?.closest('input, textarea, select, [contenteditable="true"], [data-swipe-back="off"]')) return;
      // 전환 중 다시 잡으면 목표 위치가 아닌 현재 보이는 판의 왼쪽을 기준으로 삼는다.
      clearMotion.current?.();
      startWidth = layoutWidth();
      width = drawer.getBoundingClientRect().width;
      if (!width || !page) return;
      origin = Math.max(0, Math.min(width, page.getBoundingClientRect().left - frame.getBoundingClientRect().left));
      peak = offset = 0;
      if (origin > 0 && origin < width) {
        frozen = true;
        frame.setAttribute("data-dragging-menu", "");
        render();
      }
      phase = "pending";
      startX = lastX = event.touches[0].clientX;
      startY = event.touches[0].clientY;
      lastT = event.timeStamp;
      offset = velocity = 0;
    };
    const move = (event: TouchEvent) => {
      if (phase === "idle") return;
      if (event.touches.length !== 1) return cancel();
      const { clientX: x, clientY: y } = event.touches[0];
      if (phase === "pending") {
        const dx = x - startX, dy = y - startY;
        if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return;
        if ((open ? dx >= 0 : dx <= 0) || Math.abs(dx) <= Math.abs(dy) * 1.2) return cancel();
        phase = "dragging";
        release = requestSwipeRate(window);
        frame.setAttribute("data-dragging-menu", "");
        document.documentElement.setAttribute("data-gesture", "");
      }
      if (event.cancelable) event.preventDefault();
      if (event.timeStamp > lastT) velocity = (x - lastX) / (event.timeStamp - lastT);
      lastX = x;
      lastT = event.timeStamp;
      offset = x - startX;
      peak = Math.max(peak, offset * direction);
      render();
    };
    const end = (event: TouchEvent) => {
      if (phase === "idle") return;
      if (event.timeStamp - lastT > 100) velocity = 0;
      finish(!tablet.matches && event.touches.length === 0 && layoutWidth() === startWidth);
    };
    const visibility = () => { if (document.hidden) cancel(); };
    syncTablet();
    tablet.addEventListener("change", syncTablet);
    window.addEventListener("resize", resized);
    frame.addEventListener("touchstart", start, { passive: true });
    frame.addEventListener("touchmove", move, { passive: false });
    frame.addEventListener("touchend", end);
    frame.addEventListener("touchcancel", cancel);
    window.addEventListener("pagehide", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      tablet.removeEventListener("change", syncTablet);
      window.removeEventListener("resize", resized);
      frame.removeEventListener("touchstart", start);
      frame.removeEventListener("touchmove", move);
      frame.removeEventListener("touchend", end);
      frame.removeEventListener("touchcancel", cancel);
      window.removeEventListener("pagehide", cancel);
      document.removeEventListener("visibilitychange", visibility);
      cancel();
    };
  }, [drawerRef, revealRef, open, onOpen, onClose]);
}
