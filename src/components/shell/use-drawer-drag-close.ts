"use client";

import { useEffect, type RefObject } from "react";
import { haptic } from "@/lib/haptics";

const SLOP = 8;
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
  useEffect(() => {
    const drawer = drawerRef.current;
    const frame = revealRef.current;
    if (!drawer || !frame) return;
    let phase: "idle" | "pending" | "dragging" = "idle";
    let startX = 0, startY = 0, width = 0, offset = 0;
    let lastX = 0, lastT = 0, velocity = 0;
    let raf = 0;

    const render = () => {
      raf = 0;
      const progress = Math.min(1, Math.max(0, Number(open) + offset / width));
      frame.style.setProperty("--menu-progress", String(progress));
    };
    const finish = (released: boolean) => {
      const dragging = phase === "dragging";
      phase = "idle";
      if (!dragging) return;
      cancelAnimationFrame(raf);
      raf = 0;
      document.documentElement.removeAttribute("data-gesture");
      frame.removeAttribute("data-dragging-menu");
      frame.style.removeProperty("--menu-progress");
      const direction = open ? -1 : 1;
      if (released && (offset * direction >= width * .3 || velocity * direction >= FLICK)) {
        haptic("light");
        if (open) onClose();
        else onOpen();
      }
    };
    const cancel = () => finish(false);
    const start = (event: TouchEvent) => {
      cancel();
      if (event.touches.length !== 1) return;
      const target = event.target instanceof Element ? event.target : null;
      if (!open && !target?.closest("[data-reveal-handle]")) return;
      if (open && target?.closest('input, textarea, select, [contenteditable="true"], [data-swipe-back="off"]')) return;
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
        width = drawer.getBoundingClientRect().width;
        if (!width) return cancel();
        phase = "dragging";
        startX = x;
        frame.setAttribute("data-dragging-menu", "");
        document.documentElement.setAttribute("data-gesture", "");
      }
      if (event.cancelable) event.preventDefault();
      if (event.timeStamp > lastT) velocity = (x - lastX) / (event.timeStamp - lastT);
      lastX = x;
      lastT = event.timeStamp;
      offset = x - startX;
      if (!raf) raf = requestAnimationFrame(render);
    };
    const end = (event: TouchEvent) => {
      if (event.timeStamp - lastT > 100) velocity = 0;
      finish(event.touches.length === 0);
    };
    const visibility = () => { if (document.hidden) cancel(); };
    frame.addEventListener("touchstart", start, { passive: true });
    frame.addEventListener("touchmove", move, { passive: false });
    frame.addEventListener("touchend", end);
    frame.addEventListener("touchcancel", cancel);
    window.addEventListener("pagehide", cancel);
    document.addEventListener("visibilitychange", visibility);
    return () => {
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
