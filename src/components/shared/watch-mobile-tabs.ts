"use client";

import "./mobile-tab-edges.css";

const selected = '[aria-selected="true"], [aria-pressed="true"], [aria-current="page"]';

/** 탭 줄만 가로 이동한다. 손으로 넘기는 동안에는 선택 위치로 되돌리지 않는다. */
export function watchMobileTabs(row: HTMLElement | null) {
  if (!row) return;
  const managesSwipe = !row.hasAttribute("data-swipe-back");
  const update = () => {
    const limit = row.scrollWidth - row.clientWidth;
    row.toggleAttribute("data-tab-start", limit > 2 && row.scrollLeft > 1);
    row.toggleAttribute("data-tab-end", limit > 2 && limit - row.scrollLeft > 1);
    if (managesSwipe) {
      if (limit > 2) row.dataset.swipeBack = "off";
      else delete row.dataset.swipeBack;
    }
  };
  const reveal = (tab: Element | null, animate = false) => {
    if (tab && row.scrollWidth > row.clientWidth) {
      const bounds = row.getBoundingClientRect();
      const item = tab.getBoundingClientRect();
      const inset = Math.max(0, Math.min(32, (bounds.width - item.width) / 2));
      const left = item.left - bounds.left - inset;
      const right = item.right - bounds.right + inset;
      const delta = left < 0 ? left : Math.max(0, right);
      if (Math.abs(delta) > 0.5) {
        const smooth = animate && !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        row.scrollTo({ left: row.scrollLeft + delta, behavior: smooth ? "smooth" : "instant" });
      }
    }
    update();
  };
  const refresh = () => reveal(row.querySelector(":focus-visible") ?? row.querySelector(selected));
  const focus = (event: FocusEvent) => {
    if (event.target instanceof HTMLElement && event.target.matches(":focus-visible")) reveal(event.target);
  };
  const resize = new ResizeObserver(refresh);
  resize.observe(row);
  const changes = new MutationObserver(() => reveal(row.querySelector(selected), true));
  changes.observe(row, {
    subtree: true, childList: true, characterData: true,
    attributeFilter: ["aria-selected", "aria-current", "aria-pressed"],
  });
  row.addEventListener("scroll", update, { passive: true });
  row.addEventListener("focusin", focus);
  refresh();
  return () => {
    changes.disconnect();
    resize.disconnect();
    row.removeEventListener("scroll", update);
    row.removeEventListener("focusin", focus);
    row.removeAttribute("data-tab-start");
    row.removeAttribute("data-tab-end");
    if (managesSwipe) delete row.dataset.swipeBack;
  };
}
