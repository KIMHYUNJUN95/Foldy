"use client";

import { useEffect } from "react";
import { keyboardViewport, observeIOSKeyboard, SHEET_KEYBOARD_RESIZE } from "@/lib/keyboard-viewport";
import { hasNativePlugin, nativePlatform } from "@/lib/native-app";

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
    const host = parentView ? window.parent : window;
    let nativeHeight = 0;
    let moving = false;
    let visibleTop = 0;
    let visibleBottom = window.innerHeight;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let padded: HTMLElement | null = null;
    function clearSpace() {
      padded?.style.removeProperty("padding-bottom");
      padded = null;
    }

    const textField = "textarea, input:not([type]), input:is([type=text],[type=search],[type=password],[type=email],[type=tel],[type=url],[type=number]), [contenteditable=true]";
    const reveal = () => {
      const field = document.activeElement;
      if (
        !field?.matches(textField) ||
        field.closest("[data-sheet], .idc__cta, .att .submitbar")
      ) {
        clearSpace();
        return;
      }
      const shell = field.closest<HTMLElement>("[data-shell-scroll]");
      const foot = field.closest<HTMLElement>(".gm-mfoot .gm-composer--phone");
      const column = field.closest<HTMLElement>("[data-shell-column]");
      if (padded && (padded !== column || foot)) clearSpace();
      if (!shell && field.closest(".authw, .obw-main")) {
        // 로그인·가입·초기 설정은 모바일 셸 없이 문서 전체가 스크롤된다.
        const nested = field.closest<HTMLElement>(".obw-main .overflow-y-auto");
        if (nested && nested.scrollHeight > nested.clientHeight) {
          const area = nested.getBoundingClientRect();
          const input = field.getBoundingClientRect();
          nested.scrollTop += Math.max(0, input.bottom - Math.min(area.bottom, visibleBottom) + 8)
            || Math.min(0, input.top - Math.max(area.top, visibleTop) - 8);
        }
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
      const actionBar = field.closest(".gm-cand-m")?.querySelector(".gm-cand-mbar");
      const bottom = Math.min(bounds.bottom, visibleBottom, actionBar?.getBoundingClientRect().top ?? Infinity) - 8;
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

    // iPhone 대화창은 키보드가 움직이는 동안 전체 목록을 다시 배치하지 않는다.
    let reply: HTMLElement | null = null;
    let slide: { foot: HTMLElement; body: HTMLElement | null; contentEdge: number | null; scroll: HTMLElement } | null = null;
    // UIKit 전환 시작 신호가 있는 앱만 WebKit 합성기에 이동 전체를 맡긴다.
    let motion: { start: number; height: number; duration: number; timestamp: number } | null = null;
    let effects: Animation[] = [];
    let edgeObserver: ResizeObserver | undefined;
    let timeline: {
      start: number; end: number; duration: number; elapsed: number;
      edge: number; tabbar?: string; positions: number[];
      lastBottom: number; reverseBottom?: number; driftSign: number; rate: number;
    } | null = null;
    // iOS 시뮬레이터에서 측정한 진행률. 오차가 이어질 때만 재생 속도를 조금씩 바꾼다.
    const curve = [0, .052, .18, .32, .46, .58, .68, .76, .82, .866, .902,
      .93, .95, .963, .974, .982, .988, .992, .995, .998, 1];
    const cancelEffects = () => {
      edgeObserver?.disconnect();
      edgeObserver = undefined;
      for (const effect of effects) effect.cancel();
      effects = [];
      timeline = null;
    };
    // 첫 위치가 오기 전에는 UIKit의 시작 신호만으로 답장창을 움직인다.
    let firstFrame: ReturnType<typeof setTimeout> | undefined;
    const clearFirstFrame = () => {
      clearTimeout(firstFrame);
      firstFrame = undefined;
    };
    const abortPendingSlide = () => {
      if (firstFrame === undefined) return;
      clearFirstFrame();
      motion = null;
      // 닫기 준비로 풀어 둔 뷰포트 높이와 대화 하단 위치도 복원한다.
      if (nativeHeight) update();
      else stopSlide();
    };
    const onMotion = (event: Event) => {
      const info = (event as CustomEvent).detail;
      if (!info || !Number.isFinite(info.height) || info.height < 0 || info.height > innerHeight ||
          !Number.isFinite(info.duration) || info.duration < 100 || info.duration > 1000 ||
          !Number.isFinite(info.timestamp) || Math.abs(Date.now() - info.timestamp) >= 120 ||
          window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
      if (timeline && timeline.end === innerHeight - info.height &&
          (!info.height || timeline.start > timeline.end)) return;
      abortPendingSlide();
      const field = document.activeElement;
      motion = { ...info, start: innerHeight - nativeHeight };
      if (slide && moving) update();
      else if (!moving && innerWidth < 600 && !document.hidden && !vv.offsetTop) {
        // blur 이후에도 마지막 답장창을 유지해 닫기 첫 프레임을 기다리지 않는다.
        const closing = nativeHeight > 0 && info.height === 0 && reply?.isConnected;
        const opening = !nativeHeight && info.height > 0 && field?.matches(textField) &&
          !field.matches(":disabled,[readonly],[inputmode=none]") &&
          field.closest("[data-shell-scroll] .gm-mthread .gm-mfoot");
        if (!opening && !closing) return;
        // 전환이 취소돼 위치 신호가 아예 오지 않아도 입력창을 원래 자리에 돌려놓는다.
        firstFrame = setTimeout(abortPendingSlide, 140);
        update();
      }
    };
    const stopSlide = () => {
      cancelEffects();
      slide?.foot.style.removeProperty("transform");
      slide?.foot.style.removeProperty("box-shadow");
      slide?.body?.style.removeProperty("transform");
      slide = null;
    };

    const update = (event?: Event) => {
      if (!nativeHeight && event?.type === "focusout") abortPendingSlide();
      const viewport = parentView ?? vv;
      const hostHeight = host.innerHeight;
      const origin = parentView && frame ? frame.getBoundingClientRect().top : 0;
      const bounds = keyboardViewport(hostHeight, viewport, nativeHeight, origin, window.innerHeight);
      visibleTop = bounds.top;
      visibleBottom = bounds.bottom;
      const keyboardOpen = visibleTop > 0 || visibleBottom < window.innerHeight - 1;
      const inset = Math.round(window.innerHeight - visibleBottom);
      const focused = document.activeElement;
      const footer = focused?.closest<HTMLElement>(".gm-mthread .gm-mfoot");
      if (footer) reply = footer;
      else if (focused && focused !== document.body && focused.matches("input,textarea,select,[contenteditable]")) reply = null;
      if ((moving || firstFrame !== undefined) && reply?.isConnected && !frame && window.innerWidth < 600 && !visibleTop) {
        if (slide?.foot !== reply) {
          stopSlide();
          const scroll = reply.closest<HTMLElement>("[data-shell-scroll]");
          if (scroll) {
            const follow = scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop <= 80;
            // 닫을 때도 처음부터 전체 폭과 높이를 확보해 sticky 영역이 잘리지 않게 한다.
            const room = window.innerHeight + "px";
            const resize = root.style.getPropertyValue("--keyboard-viewport-height") !== room;
            const reset = root.style.getPropertyValue("--keyboard-inset") !== "0px";
            if (reset) root.style.setProperty("--keyboard-inset", "0px");
            if (resize) root.style.setProperty("--keyboard-viewport-height", room);
            if (follow && (reset || resize || scroll.scrollHeight - scroll.clientHeight - scroll.scrollTop > 1)) {
              scroll.scrollTop = scroll.scrollHeight;
            }
            const body = follow
              ? reply.parentElement?.querySelector<HTMLElement>(":scope > .gm-mthread__body") ?? null : null;
            // 짧은 대화는 마지막 말 아래 빈 공간을 먼저 소진한다.
            const end = body?.lastElementChild;
            const contentEdge = body && end && scroll.scrollHeight <= scroll.clientHeight
              ? end.getBoundingClientRect().bottom + parseFloat(getComputedStyle(body).paddingBottom)
                + reply.getBoundingClientRect().height : null;
            slide = { foot: reply, body, scroll, contentEdge };
            clearTimeout(timer);
          }
        }
        if (slide) {
          // 평소에는 저장한 경계를 사용한다. 탭 전환·화면 이동·크기 변경 시만 다시 측정한다.
          const tabbar = slide.scroll.dataset.tabbar;
          const edge = edgeObserver && timeline && !motion && !event && timeline.tabbar === tabbar
            ? timeline.edge : slide.scroll.getBoundingClientRect().bottom;
          const plan = motion;
          motion = null;
          if (plan && typeof slide.foot.animate === "function" && Date.now() - plan.timestamp < 120) {
            const reversing = effects.length > 0;
            const start = reversing ? slide.foot.getBoundingClientRect().bottom : plan.start;
            const end = innerHeight - plan.height;
            cancelEffects();
            if (typeof ResizeObserver !== "undefined") {
              const target = slide.scroll;
              edgeObserver = new ResizeObserver((_, observer) => {
                if (edgeObserver !== observer || !moving || !target.isConnected) return;
                if (target.getBoundingClientRect().bottom !== edge) {
                  cancelEffects();
                  update();
                }
              });
              edgeObserver.observe(target, { box: "border-box" });
            }
            // 전환 중 입력창이 몇 px 앞서도 뒤쪽 말풍선이 비치지 않도록 아래를 덮는다.
            slide.foot.style.boxShadow = "0 56px 0 #fff";
            const elapsed = reversing ? 0 : Math.min(24, Math.max(0, Date.now() - plan.timestamp));
            const positions = curve.map(progress => Math.min(edge, start + (end - start) * progress));
            timeline = {
              start, end, duration: plan.duration, elapsed, positions, edge, tabbar,
              lastBottom: start, driftSign: 0, rate: 1,
            };
            const animate = (element: HTMLElement, limit: number) => {
              const frames = positions.map(bottom => {
                return { transform: `translate3d(0,${Math.min(0, bottom - limit)}px,0)` };
              });
              effects.push(element.animate(frames, {
                duration: plan.duration, delay: -elapsed, fill: "both",
              }));
            };
            animate(slide.foot, edge);
            if (slide.body) animate(slide.body, slide.contentEdge ?? edge);
          }
          if (timeline && edge === timeline.edge) {
            const { start, end, duration, elapsed, positions } = timeline;
            const direction = Math.sign(end - start);
            const bottom = visibleBottom;
            const distance = (bottom - timeline.lastBottom) * direction;
            if (distance < 0) {
              // 시작 신호가 빠진 반전도 복구한다. 한 번 늦은 값이나 중복 값은 무시한다.
              const previous = timeline.reverseBottom;
              timeline.reverseBottom = bottom;
              if (previous === undefined || (bottom - previous) * direction >= 0 || distance > -12) return;
              // 두 번 연속 반대로 움직인 경우 아래에서 실제 위치를 직접 따른다.
            } else {
              timeline.reverseBottom = undefined;
              if (distance === 0) return;
              timeline.lastBottom = bottom;
              const clock = effects[0].currentTime;
              if (typeof clock !== "number") return;
              const step = Math.max(0, Math.min(1, (clock + elapsed) / duration)) * (curve.length - 1);
              const i = Math.min(Math.floor(step), curve.length - 2);
              const expected = positions[i] + (positions[i + 1] - positions[i]) * (step - i);
              const drift = (Math.min(edge, bottom) - expected) * direction;
              const sign = Math.abs(drift) >= 24 ? Math.sign(drift) : 0;
              // 단발성 지연은 무시한다. 같은 쪽으로 두 번 이상 벌어질 때만 속도를 조절한다.
              const target = sign && sign === timeline.driftSign ? 1 + sign * 0.12 : 1;
              timeline.driftSign = sign;
              const rate = timeline.rate + Math.max(-0.04, Math.min(0.04, target - timeline.rate));
              if (rate !== timeline.rate && typeof effects[0].updatePlaybackRate === "function") {
                timeline.rate = rate;
                for (const effect of effects) effect.updatePlaybackRate(rate);
              }
              return;
            }
          }
          if (effects.length) cancelEffects();
          const offset = visibleBottom - edge;
          slide.foot.style.transform = `translate3d(0,${Math.min(0, offset)}px,0)`;
          if (slide.body) {
            const shift = Math.min(visibleBottom, edge) - (slide.contentEdge ?? edge);
            slide.body.style.transform = `translate3d(0,${Math.min(0, shift)}px,0)`;
          }
          return;
        }
      }
      if (!moving && !event) motion = null;
      const pinned = slide?.body ? slide.scroll : null;
      stopSlide();
      if (!keyboardOpen && !moving) reply = null;
      const previousInset = root.style.getPropertyValue("--keyboard-inset");
      // useThreadFollow와 같은 하단 80px 기준. 여백이 늘기 전 맨 아래였을 때만 마지막 말을 따라간다.
      const thread = pinned ?? (keyboardOpen && inset > (parseFloat(previousInset) || 0)
        ? document.activeElement?.closest(".gm-mthread")?.closest<HTMLElement>("[data-shell-scroll]")
        : null);
      const following = thread && thread.scrollHeight - thread.clientHeight - thread.scrollTop <= 80;
      // 높이가 같아도 포커스가 옮겨졌을 수 있으므로 입력칸 노출 검사는 계속한다.
      if (previousInset !== inset + "px") root.style.setProperty("--keyboard-inset", inset + "px");
      const room = visibleBottom - visibleTop + "px";
      if (root.style.getPropertyValue("--keyboard-viewport-height") !== room) {
        root.style.setProperty("--keyboard-viewport-height", room);
      }
      if (thread && following) thread.scrollTop = thread.scrollHeight;
      // 중간 프레임마다 입력칸이나 시트의 스크롤을 다시 예약하지 않는다.
      if (moving) {
        clearTimeout(timer);
        return;
      }
      // 사용자가 직접 스크롤할 때는 기존 포커스 확인만 유지한다.
      if (keyboardOpen && event?.type === "scroll") return;
      clearTimeout(timer);
      // 시트의 포커스·크기 변경은 맨 위 BottomSheet의 타이머 하나로 합친다.
      const sheet = nativeHeight && keyboardOpen ? document.activeElement?.closest("[data-sheet]") : null;
      if (sheet) {
        clearSpace();
        sheet.dispatchEvent(new Event(SHEET_KEYBOARD_RESIZE));
        return;
      }
      if (keyboardOpen) timer = setTimeout(reveal, 120);
      else clearSpace();
    };
    // 부모 창에서만 브리지를 구독한다. 나중에 열린 상세 창도 현 높이를 읽는다.
    // 프레임마다 루트의 상속 CSS 변수를 읽기 전에 다시 쓰면 레이아웃을 두 번 계산한다.
    // 같은 출처의 상세 창과는 창의 숫자 상태만 공유한다.
    const shared = host as Window & { foldyKeyboardFrame?: { height: number; moving: boolean } };
    const signal = "foldy:ios-keyboard";
    const readHeight = () => {
      clearFirstFrame();
      moving = shared.foldyKeyboardFrame?.moving ?? false;
      nativeHeight = shared.foldyKeyboardFrame?.height ?? 0;
      update();
    };
    const stop = !frame && nativePlatform() === "ios" && hasNativePlugin("Keyboard")
      ? observeIOSKeyboard(window, (height, animating) => {
          shared.foldyKeyboardFrame = { height, moving: animating };
          window.dispatchEvent(new Event(signal));
        })
      : undefined;
    if (stop) {
      window.addEventListener("foldy:keyboard-motion", onMotion);
      document.addEventListener("visibilitychange", abortPendingSlide);
    }
    host.addEventListener(signal, readHeight);
    readHeight();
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
      stopSlide();
      clearFirstFrame();
      document.removeEventListener("visibilitychange", abortPendingSlide);
      window.removeEventListener("foldy:keyboard-motion", onMotion);
      stop?.();
      host.removeEventListener(signal, readHeight);
      if (!frame) delete shared.foldyKeyboardFrame;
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
