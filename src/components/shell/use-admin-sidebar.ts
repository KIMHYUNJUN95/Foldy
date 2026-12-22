"use client";

import { useCallback, useEffect, useRef, useState, type HTMLAttributes } from "react";

// 같은 탭에서 페이지를 이동할 때만 고정을 유지한다. 새로고침은 아이콘부터 시작한다.
let pinnedForNavigation: string | null = null;

export function useAdminSidebar(scope: string) {
  const [pinScope, setPinScope] = useState(() => pinnedForNavigation);
  const pinned = pinScope === scope;
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null);
  const aside = useRef<HTMLElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const inside = useRef(false);
  const rail = !open && !pinned;
  const cancel = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  }, []);
  const reveal = () => {
    cancel();
    setOpen(true);
  };
  const dismiss = useCallback(() => {
    cancel();
    setQuery(null);
    setOpen(false);
  }, [cancel]);

  useEffect(() => cancel, [cancel]);
  useEffect(() => {
    if (rail) return;
    const outside = (event: PointerEvent) => {
      if (!aside.current?.contains(event.target as Node)) dismiss();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || query !== null || pinned ||
          aside.current?.querySelector(".osw-pop")) return;
      if (aside.current?.contains(document.activeElement)) {
        aside.current.querySelector<HTMLElement>(".asb-brand a")?.focus({ preventScroll: true });
      }
      dismiss();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [rail, dismiss, pinned, query]);

  const handlers: HTMLAttributes<HTMLElement> = {
    onPointerEnter(event) {
      if (event.pointerType !== "mouse") return;
      inside.current = true;
      cancel();
      if (rail) timer.current = window.setTimeout(reveal, 150);
    },
    onPointerLeave(event) {
      if (event.pointerType !== "mouse") return;
      inside.current = false;
      cancel();
      if (rail || pinned) return;
      timer.current = window.setTimeout(() => {
        if (!aside.current?.querySelector(":focus-visible, .osw-pop, input:focus")) dismiss();
      }, 300);
    },
    onFocus(event) {
      // 「유라에게 묻기」를 닫고 줄로 돌려주는 초점(`focusYuraChatEntry`)은 접힌 레일을 펼치지 않는다.
      if (event.target.matches(":focus-visible") && !event.target.hasAttribute("data-quiet-focus")) reveal();
    },
    onBlur(event) {
      if (!inside.current && event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss();
    },
  };
  function togglePin() {
    reveal();
    pinnedForNavigation = pinned ? null : scope;
    setPinScope(pinnedForNavigation);
  }
  return { rail, pinned, togglePin, query, setQuery, aside, handlers, reveal };
}
