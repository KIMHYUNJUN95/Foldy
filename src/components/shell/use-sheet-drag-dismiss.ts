"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/**
 * iOS 방식의 앱 하단 시트 드래그로 닫기 — 드래그 전용 기본 요소.
 *
 * 드래그 동작은 한 곳이 맡아 모든 시트가 똑같이 느껴지게 하고, 각 시트는 자기
 * 열기/닫기 수명주기를 그대로 가진다 (이미 있는 `shown ? translate-y-0 : translate-y-full` + `opacity` 슬라이드).
 * 이 훅은 마운트/표시 여부를 소유하지 않고 다음만 한다:
 *   - 그랩 핸들 / 헤더를 드래그하는 동안 손가락을 아래로 따라간다 (0 에서 clamp)
 *   - `sheetRef` 가 있으면: 시트 콘텐츠에서도 iOS 방식으로 (2026-10-21) — 손가락 아래 콘텐츠가 맨 위까지 스크롤된 상태에서 시작한 아래 방향 당김은
 *     목록을 고무줄처럼 늘이는 대신 시트를 끈다.
 *     시트 안 텍스트 필드에 포커스가 있거나, 가로 제스처이거나,
 *     `[data-sheet-drag="off"]` / 슬라이더 / `touch-action: none` 요소(자체 제스처)에서는 하지 않는다.
 *   - 놓을 때: 충분히 멀리/빠르게 당겼으면 시트 자체의 닫기(`onDismiss`)를 호출하고, 아니면 원위치로 복귀
 *   - 드래그 거리에 비례해 스크림을 투명하게 만든다
 *
 * 드래그 중이 아닐 때는 훅이 transform/opacity 를 시트의 className 에 맡기므로
 * 기존 슬라이드 인 / 슬라이드 아웃 / 스크림 페이드(그리고 `motion-reduce` 해제)가 모두 그대로이고,
 * 훅은 실시간 드래그 동안에만 인라인 transform/opacity 를 설정한다 (transition 은 끈다).
 *
 * 드래그 동작은 `reorderable-section-list.tsx` 와 같다: window pointermove/up 리스너를
 * 한 번만 붙이고 실시간 값은 ref 에 비춰 두어 effect 가 다시 바인딩되지 않고 렌더가 깔끔하다
 * (react-hooks/refs + set-state-in-effect 만족).
 *
 * 사용법:
 *   const drag = useSheetDragDismiss({ shown, onDismiss: close });
 *   // scrim:  <div className="... transition-opacity ..." style={drag.scrimStyle} onClick={close}>
 *   // sheet:  <div data-sheet className="... shown ? translate-y-0 : translate-y-full" style={drag.sheetStyle}>
 *   // handle: <div {...drag.handleProps} /> and/or the header block
 */

// 닫기 임계값 (확정된 기본값).
const DISTANCE_RATIO = 0.25; // 시트 높이의 비율
const DISTANCE_FLOOR = 80; // px — 의도한 최소 당김
const VELOCITY_CLOSE = 0.5; // px/ms 아래 방향 플릭
const SCRIM_DIM = 0.5; // 스크림이 전체 높이 드래그에서 (1 - 이 값)까지 옅어진다

type Options = {
  /** 시트가 화면에 놓여 있는 동안 true. 시트는 자기 슬라이드 인/아웃을 계속 소유한다. */
  shown: boolean;
  /** 시트의 기존 close() 를 실행 — 드래그가 닫기 임계값을 넘으면 호출된다. */
  onDismiss: () => void;
  /** 시트 요소 — 콘텐츠에서 드래그하는 것을 가능하게 한다 (위 참고). */
  sheetRef?: RefObject<HTMLElement | null>;
};

/** 콘텐츠 터치가 스크롤인지 시트 드래그인지 판정하기 전의 이동량. */
const CONTENT_SLOP = 6;
const FLICK_MIN_DISTANCE = 16;
const CONTENT_BLOCKED = '[data-sheet-drag="off"], [role="slider"], input[type="range"], [data-swipe-back="off"]';

// offsetTop은 변환 전 자리다. 열리는 중의 translate와 복귀 중의 transform을 함께 반영한다.
function displayedPosition(sheet: HTMLElement | null) {
  const scrim = sheet?.parentElement;
  if (!sheet || !scrim) return { offset: 0, alpha: 1 };
  const offset = sheet.getBoundingClientRect().top - scrim.getBoundingClientRect().top - sheet.offsetTop;
  return { offset: offset > 0.5 ? offset : 0, alpha: Number(getComputedStyle(scrim).opacity) };
}

export function sheetRelease(height: number, origin: number, dy: number, speed: number, idleMs: number, cancelled: boolean) {
  const velocity = cancelled || idleMs > 100 ? 0 : speed;
  const threshold = Math.max(DISTANCE_FLOOR, height * DISTANCE_RATIO);
  const flick = dy >= FLICK_MIN_DISTANCE && velocity >= VELOCITY_CLOSE;
  const dismiss = !cancelled && velocity > -VELOCITY_CLOSE && (dy >= threshold || flick);
  return { dismiss, velocity, offset: Math.max(0, origin + dy), height };
}

export type SheetCloseSource = "tap" | "drag";

export function sheetMotionForRequest(
  settle: ReturnType<typeof sheetRelease> | null,
  closing: SheetCloseSource | null,
) {
  // 닫기가 막혀 복귀한 손짓의 속도를 다음 버튼·배경·Esc 닫기에 쓰지 않는다.
  if (!settle || closing === "tap") return null;
  if (closing === "drag") return settle.dismiss ? settle : null;
  return settle.dismiss ? { ...settle, dismiss: false, velocity: 0 } : settle;
}

export function useSheetDragDismiss({ shown, onDismiss, sheetRef }: Options) {
  const [settle, setSettle] = useState<ReturnType<typeof sheetRelease> | null>(null);
  const [dragging, setDragging] = useState(false);

  // 실시간 값을 window 리스너용으로 비춰 둔다.
  const pointerRef = useRef<number | null>(null);
  const candidateRef = useRef(false);
  const draggingRef = useRef(false);
  const dragYRef = useRef(0);
  const originRef = useRef({ offset: 0, alpha: 1 });
  const startYRef = useRef(0);
  const lastYRef = useRef(0);
  const lastTRef = useRef(0);
  const velRef = useRef(0);
  const heightRef = useRef(0);
  const shownRef = useRef(shown);
  const onDismissRef = useRef(onDismiss);
  const activeSheet = useRef<HTMLElement | null>(null);
  /** 실시간 드래그를 구동하는 입력 — 핸들(pointer 이벤트) 또는 콘텐츠(touch 이벤트). */
  const sourceRef = useRef<"handle" | "content" | null>(null);

  useEffect(() => {
    shownRef.current = shown;
  }, [shown]);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  }, [onDismiss]);

  // 시트가 숨겨졌는데 오래된 드래그 오프셋이 남아 있으면 지워서 다음 열기가 깨끗하게 한다.
  useEffect(() => {
    if (shown) return;
    candidateRef.current = false;
    pointerRef.current = null;
    sourceRef.current = null;
    if (dragYRef.current === 0 && !draggingRef.current) return;
    if (draggingRef.current) document.documentElement.removeAttribute("data-gesture");
    draggingRef.current = false;
    dragYRef.current = 0;
    activeSheet.current = null;
    setDragging(false);
  }, [shown]);

  /** 실시간 드래그 단계 — 핸들(pointer)과 콘텐츠(touch) 경로가 공유한다. */
  function follow(y: number, t: number) {
    const dy = y - startYRef.current;
    const { offset, alpha } = originRef.current;
    const clamped = Math.max(0, offset + dy);
    const dt = t - lastTRef.current;
    if (dt > 0) velRef.current = (y - lastYRef.current) / dt;
    lastYRef.current = y;
    lastTRef.current = t;
    dragYRef.current = Math.max(0, dy); // 닫기 거리는 이번 손짓만 센다.
    // 이동마다 React 트리를 갱신하지 않고 판과 배경의 합성 속성만 바꾼다.
    const sheet = activeSheet.current;
    const height = heightRef.current;
    const change = dy < 0 && offset > 0
      ? (1 - alpha) * (clamped / offset - 1)
      : alpha * SCRIM_DIM * Math.min(1, Math.max(0, dy) / (height || 1));
    sheet?.style.setProperty("--foldy-sheet-y", clamped + "px");
    sheet?.parentElement?.style.setProperty("--foldy-sheet-alpha", String(alpha - change));
  }

  /** `y` 에서 실시간 드래그를 시작한다 — 스크림 흐림과 거리 임계값을 위해 시트 높이를 캡처한다. */
  function begin(sheet: HTMLElement | null, y: number, t: number, source: "handle" | "content") {
    const origin = displayedPosition(sheet);
    const h = sheet?.getBoundingClientRect().height ?? 0;
    heightRef.current = h;
    activeSheet.current = sheet;
    originRef.current = origin;
    sheet?.style.setProperty("--foldy-sheet-y", origin.offset + "px");
    sheet?.parentElement?.style.setProperty("--foldy-sheet-alpha", String(origin.alpha));
    startYRef.current = y;
    lastYRef.current = y;
    lastTRef.current = t;
    velRef.current = 0;
    dragYRef.current = 0;
    sourceRef.current = source;
    draggingRef.current = true;
    // 끄는 동안은 누름 반응(globals.css 「누름 반응」)을 끈다 — 손가락 아래 줄이 옅어진 채 내려가지 않게.
    document.documentElement.setAttribute("data-gesture", "");
    setSettle(null);
    setDragging(true);
  }

  function release(cancelled: boolean, time = 0) {
    pointerRef.current = null;
    draggingRef.current = false;
    document.documentElement.removeAttribute("data-gesture");
    sourceRef.current = null;
    setDragging(false);
    const motion = sheetRelease(
      heightRef.current, originRef.current.offset, lastYRef.current - startYRef.current,
      velRef.current, time - lastTRef.current, cancelled,
    );
    dragYRef.current = 0;
    activeSheet.current = null;
    setSettle(motion);
    if (motion.dismiss) onDismissRef.current();
  }

  useEffect(() => {
    function onMove(e: PointerEvent) {
      if (sourceRef.current !== "handle" || pointerRef.current !== e.pointerId) return;
      e.preventDefault();
      follow(e.clientY, e.timeStamp);
    }
    function onUp(e: PointerEvent) {
      if (sourceRef.current !== "handle" || pointerRef.current !== e.pointerId) return;
      release(e.type === "pointercancel", e.timeStamp);
    }
    // 시스템이 손짓을 중단하면 거리나 속도와 관계없이 제자리로 돌린다.
    function cancel() {
      candidateRef.current = false;
      if (draggingRef.current) release(true);
    }
    function onVisibility() {
      if (document.hidden) cancel();
    }
    function onMultiTouch(e: TouchEvent) {
      if (e.touches.length > 1) cancel();
    }
    window.addEventListener("pagehide", cancel);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("touchstart", onMultiTouch, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
    return () => {
      window.removeEventListener("pagehide", cancel);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("touchstart", onMultiTouch, true);
      if (draggingRef.current) document.documentElement.removeAttribute("data-gesture");
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
  }, []);

  // 콘텐츠 드래그 (iOS 시트): 시트 자체에 붙이는 touch 리스너 — 우리가 가져온
  // 당김이 목록 자체의 스크롤 / 고무줄을 멈출 수 있도록 `touchmove` 는 non-passive 여야 한다. 판정되지 않은 터치는 네이티브 스크롤로 남는다.
  useEffect(() => {
    const sheet = sheetRef?.current;
    if (!sheet) return;
    let startX = 0;
    let startY = 0;
    let startTime = 0;
    const held: Animation[] = [];
    function resume() {
      for (const animation of held.splice(0)) {
        if (animation.playState === "paused") animation.play();
      }
    }
    function onHidden() {
      if (document.hidden) resume();
    }
    let scroller: HTMLElement | null = null;

    function scrollerFor(target: Element | null): HTMLElement | null {
      for (let el = target; el && el !== sheet; el = el.parentElement) {
        if (!(el instanceof HTMLElement)) continue;
        const overflowY = getComputedStyle(el).overflowY;
        if ((overflowY === "auto" || overflowY === "scroll") && el.scrollHeight > el.clientHeight) return el;
      }
      return null;
    }

    function onTouchStart(e: TouchEvent) {
      resume();
      candidateRef.current = false;
      if (!shownRef.current || draggingRef.current || e.touches.length !== 1) return;
      // 시트 자체가 스크롤될 때 처음으로 돌아가는 동작을 닫기로 처리하지 않는다.
      if (sheet!.scrollTop > 0) return;
      const target = e.target instanceof Element ? e.target : null;
      if (!target || target.closest("[data-sheet-handle]") || target.closest(CONTENT_BLOCKED)) return;
      for (let el: Element | null = target; el && el !== sheet; el = el.parentElement) {
        if (getComputedStyle(el).touchAction === "none") return;
      }
      const active = document.activeElement;
      if (active && sheet!.contains(active) && active.matches("input, textarea, select, [contenteditable='true']")) return;
      candidateRef.current = true;
      startX = e.touches[0].clientX;
      startY = e.touches[0].clientY;
      startTime = e.timeStamp;
      scroller = scrollerFor(target);
      if (scroller && scroller.scrollTop > 0) {
        candidateRef.current = false;
        return;
      }
      // 방향을 정하기 전에도 손가락 아래에서 열림·복귀 전환이 계속 움직이지 않게 한다.
      for (const el of [sheet, sheet?.parentElement]) {
        for (const animation of el?.getAnimations?.() ?? []) {
          if (!("transitionProperty" in animation) || animation.playState !== "running") continue;
          if (!["translate", "transform", "opacity"].includes(String(animation.transitionProperty))) continue;
          const time = animation.currentTime;
          animation.pause();
          if (time !== null) animation.currentTime = time;
          held.push(animation);
        }
      }
    }

    function onTouchMove(e: TouchEvent) {
      const touch = e.touches[0];
      if (!touch) return;
      if (draggingRef.current && sourceRef.current === "content") {
        if (e.cancelable) e.preventDefault();
        follow(touch.clientY, e.timeStamp);
        return;
      }
      if (!candidateRef.current) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      if (Math.abs(dx) < CONTENT_SLOP && Math.abs(dy) < CONTENT_SLOP) return;
      candidateRef.current = false;
      resume();
      if (dy <= 0 || Math.abs(dy) <= Math.abs(dx)) return;
      if (sheet!.scrollTop > 0 || (scroller && scroller.scrollTop > 0)) return;
      if (e.cancelable) e.preventDefault();
      begin(sheet!, startY, startTime, "content");
      follow(touch.clientY, e.timeStamp);
    }

    function onTouchEnd(e: TouchEvent) {
      resume();
      candidateRef.current = false;
      if (draggingRef.current && sourceRef.current === "content") release(e.type === "touchcancel" || e.touches.length > 0, e.timeStamp);
    }

    window.addEventListener("pagehide", resume);
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("touchstart", resume, { capture: true, passive: true });
    sheet.addEventListener("touchstart", onTouchStart, { passive: true });
    sheet.addEventListener("touchmove", onTouchMove, { passive: false });
    sheet.addEventListener("touchend", onTouchEnd);
    sheet.addEventListener("touchcancel", onTouchEnd);
    return () => {
      resume();
      window.removeEventListener("pagehide", resume);
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("touchstart", resume, true);
      sheet.removeEventListener("touchstart", onTouchStart);
      sheet.removeEventListener("touchmove", onTouchMove);
      sheet.removeEventListener("touchend", onTouchEnd);
      sheet.removeEventListener("touchcancel", onTouchEnd);
    };
     
  }, [sheetRef]);

  const onPointerDown = useCallback((e: React.PointerEvent) => {
    if (!shownRef.current || !e.isPrimary || e.button !== 0) return;
    // 이전 손짓의 종료 신호가 누락돼도 다음 손짓은 새로 시작한다.
    if (draggingRef.current) release(true);
    pointerRef.current = e.pointerId;
    const handle = e.currentTarget as HTMLElement;
    begin(handle.closest("[data-sheet]") as HTMLElement | null, e.clientY, e.timeStamp, "handle");
     
  }, []);


  return {
    /** 손가락이 닿아 드래그하는 동안에만 true. */
    dragging,
    settle,
    /**
     * 시트 컨테이너의 인라인 스타일 (`data-sheet` 도 붙인다). 드래그 중에만 설정되고
     * 아니면 undefined 여서 시트 자체의 `translate-y-0 / translate-y-full` 클래스가 슬라이드를 구동한다.
     */
    sheetStyle: {
      transform: dragging ? "translate3d(0, var(--foldy-sheet-y, 0px), 0)" : undefined,
      transition: dragging ? "none" : undefined,
    } as React.CSSProperties,
    /** 스크림/백드롭의 인라인 스타일 — 드래그에 따라 흐려지고, 아니면 클래스가 구동한다. */
    scrimStyle: {
      opacity: dragging ? "var(--foldy-sheet-alpha, 1)" : undefined,
      transition: dragging ? "none" : undefined,
    } as React.CSSProperties,
    /** 그랩 핸들(선택적으로 헤더 블록)에 펼쳐 넣는다. */
    handleProps: {
      "data-sheet-handle": "",
      onPointerDown,
      // 시트는 <body> 로 포털되지만 React 합성 touch 이벤트는 여전히 React
      // 트리를 따라 버블링된다 — 즉 모바일 셸 콘텐츠 div 로 올라가 그곳의 당겨서 새로고침 / 스와이프 내비
      // 핸들러가 시트와 함께 배경 화면을 끌어내릴 수 있다. touch 이벤트는
      // 시작 대상에 묶여 있으므로 여기서 막으면 드래그 제스처 전체가 격리된다.
      onTouchStart: stopTouch,
      onTouchMove: stopTouch,
      onTouchEnd: stopTouch,
      style: { touchAction: "none" as const },
    },
  };
}

function stopTouch(e: React.TouchEvent) {
  e.stopPropagation();
}
