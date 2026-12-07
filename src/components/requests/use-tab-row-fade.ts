"use client";

import { useEffect, type RefObject } from "react";

/**
 * 가로로 넘치는 탭 줄의 오른쪽 끝 흐림 — 넘치고 아직 끝까지 밀지 않았을 때만 `data-fade-end` 를 단다(모양은 requests-list.css).
 * 움직임이 아니라 정적인 가림이라 「동작 줄이기」 설정에서도 그대로 맞다.
 */
export function useTabRowFade(ref: RefObject<HTMLElement | null>) {
  useEffect(() => {
    const row = ref.current;
    if (!row) return;
    const update = () => {
      const more = row.scrollWidth - row.clientWidth - row.scrollLeft > 1;
      if (more) row.setAttribute("data-fade-end", "");
      else row.removeAttribute("data-fade-end");
    };
    update();
    row.addEventListener("scroll", update, { passive: true });
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(row);
    return () => {
      row.removeEventListener("scroll", update);
      observer?.disconnect();
    };
  }, [ref]);
}
