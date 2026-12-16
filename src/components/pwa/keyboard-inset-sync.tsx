"use client";

import { useEffect } from "react";

/**
 * 화면 키보드 높이를 <html> 의 `--keyboard-inset` CSS 변수로 내보낸다 (VisualViewport
 * API 사용). 하단 고정 바(예: 폼 제출 바)는 이제
 * `bottom: var(--keyboard-inset, 0px)` 에 놓아 키보드가 가리지 않게 할 수 있다 — iOS(키보드가 열려도
 * 레이아웃 뷰포트가 줄지 않음)에서 네이티브 느낌을 해치던 키보드 관련 가장 큰 격차다.
 * 아무것도 렌더하지 않으며, VisualViewport 가 없으면 아무 동작도 하지 않는다.
 */
export function KeyboardInsetSync() {
  useEffect(() => {
    const vv = typeof window !== "undefined" ? window.visualViewport : null;
    if (!vv) return;
    const root = document.documentElement;
    // SplitList 상세 iframe은 자신의 visualViewport가 줄지 않는다.
    // frameElement는 다른 출처에서는 null이므로 그때는 부모 창에 접근하지 않는다.
    const frame = root.hasAttribute("data-pane") ? window.frameElement : null;
    const parentView = frame ? window.parent.visualViewport : null;
    let visibleTop = 0;
    let visibleBottom = window.innerHeight;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let padded: HTMLElement | null = null;
    function clearSpace() {
      padded?.style.removeProperty("padding-bottom");
      padded = null;
    }

    const reveal = () => {
      const field = document.activeElement;
      if (
        !field?.matches(
          "textarea, input:not([type]), input:is([type=text],[type=search],[type=password],[type=email],[type=tel],[type=url],[type=number]), [contenteditable=true]",
        ) ||
        field.closest("[data-sheet], .idc__cta, .att .submitbar")
      ) {
        clearSpace();
        return;
      }
      const shell = field.closest<HTMLElement>("[data-shell-scroll]");
      const foot = field.closest<HTMLElement>(".gm-mfoot .gm-composer--phone");
      const column = field.closest<HTMLElement>("[data-shell-column]");
      if (padded && (padded !== column || foot)) clearSpace();
      if (!shell && field.closest(".authw")) {
        // 로그인·가입은 모바일 셸 없이 문서 전체가 스크롤된다.
        const rect = field.getBoundingClientRect();
        const delta = Math.max(0, rect.bottom - visibleBottom + 8) || Math.min(0, rect.top - visibleTop - 8);
        if (delta) window.scrollBy(0, delta);
        return;
      }
      if (!shell || !column || (!foot && field.closest(".gm-mthread"))) return;

      // 답장 영역은 자체 높이와 스크롤을 사용한다. 일반 폼은 셸의 기존 탭바 여백을 먼저 쓴다.
      const scroller = foot ?? shell;
      const bounds = scroller.getBoundingClientRect();
      const rect = field.getBoundingClientRect();
      const bottom = Math.min(bounds.bottom, visibleBottom) - 8;
      const top = Math.max(bounds.top, visibleTop) + 8;
      // 가로에서 입력칸이 보이는 높이보다 크면 아래쪽(커서·전송 버튼)을 기준으로 고정한다.
      const delta =
        rect.bottom > bottom || rect.bottom - rect.top > bottom - top
          ? rect.bottom - bottom
          : Math.min(0, rect.top - top);
      if (!foot && delta <= 0 && !padded) {
        if (delta) shell.scrollTop += delta;
        return;
      }
      if (!foot) {
        const added = parseFloat(column.style.getPropertyValue("padding-bottom")) || 0;
        // 짧은 폼은 scrollHeight가 clientHeight보다 작아지지 않아 빈 공간도 먼저 메워야 한다.
        const available =
          shell.scrollHeight > shell.clientHeight
            ? shell.scrollHeight - shell.clientHeight - shell.scrollTop
            : column.getBoundingClientRect().bottom -
              bounds.bottom +
              (parseFloat(getComputedStyle(shell).paddingBottom) || 0);
        const needed = Math.ceil(delta - available + (padded ? added : 0));
        if (needed > 0 && (padded || !added)) {
          column.style.setProperty("padding-bottom", needed + "px");
          padded = column;
        } else if (needed <= 0) clearSpace();
      }
      if (delta) scroller.scrollTop += delta;
    };

    const update = (event?: Event) => {
      const viewport = parentView ?? vv;
      const hostHeight = parentView ? window.parent.innerHeight : window.innerHeight;
      // 확대 자체로 줄어든 높이를 제외한다. iOS는 키보드가 열리며 화면 전체를
      // 위로 밀기도 하므로 아래가 가려지지 않아도 위쪽 가림을 확인한다.
      const height = viewport.height * Math.max(1, viewport.scale || 1);
      const keyboardOpen = hostHeight - height > 1;
      const bottom = height + viewport.offsetTop;
      visibleTop = 0;
      visibleBottom = window.innerHeight;
      if (keyboardOpen) {
        const origin = parentView && frame ? frame.getBoundingClientRect().top : 0;
        visibleBottom = Math.max(0, Math.min(window.innerHeight, bottom - origin));
        visibleTop = Math.max(0, Math.min(visibleBottom, viewport.offsetTop - origin));
      }
      const inset = window.innerHeight - visibleBottom;
      root.style.setProperty("--keyboard-inset", Math.round(inset) + "px");
      root.style.setProperty("--keyboard-viewport-height", visibleBottom - visibleTop + "px");
      // 사용자가 직접 스크롤할 때는 기존 포커스 확인만 유지한다.
      if (keyboardOpen && event?.type === "scroll") return;
      clearTimeout(timer);
      if (keyboardOpen) timer = setTimeout(reveal, 120);
      else clearSpace();
    };
    update();
    parentView?.addEventListener("resize", update);
    parentView?.addEventListener("scroll", update);
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    document.addEventListener("focusin", update);
    document.addEventListener("focusout", update);
    return () => {
      clearTimeout(timer);
      clearSpace();
      parentView?.removeEventListener("resize", update);
      parentView?.removeEventListener("scroll", update);
      vv.removeEventListener("resize", update);
      vv.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      document.removeEventListener("focusin", update);
      document.removeEventListener("focusout", update);
      root.style.removeProperty("--keyboard-inset");
      root.style.removeProperty("--keyboard-viewport-height");
    };
  }, []);

  return null;
}
