"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { SHEET_KEYBOARD_RESIZE } from "@/lib/keyboard-viewport";
import { PANEL_EASE, panelMotion } from "@/lib/panel-motion";
import { cn } from "@/lib/utils";
import { requestSwipeRate } from "@/lib/swipe-back/refresh-rate";
import { sheetMotionForRequest, useSheetDragDismiss, type SheetCloseSource } from "@/components/shell/use-sheet-drag-dismiss";
import { decideSheetDismiss } from "@/lib/sheet-dismiss-gate";

/**
 * BottomSheet — 앱 전체에서 쓰는 유일한 표준 바텀 시트.
 *
 * 화면 하단에 붙어 올라오는(뒤에 어두운 스크림이 깔리는) 모든 시트는
 * 이것을 써서 모두 같은 모양과 느낌이 되게 해야 한다:
 *   - <body> 로 포털 (모바일 셸의 당겨서 새로고침 transform 에 갇히지 않게)
 *   - slate 스크림(`bg-slate-950/45`)이 시트를 아래로 끌수록 옅어짐
 *   - 그랩 핸들 / 헤더에서 iOS 식 드래그로 닫기 (공용 `useSheetDragDismiss`)
 *   - 위쪽이 둥근 크림색 면, 38px 그랩 핸들, 최대 너비 460px, 20px safe-area 패딩
 *   - 열려 있는 동안 본문 스크롤 잠금 + Esc 로 닫기
 *   - 임계값을 넘는 드래그, 스크림 탭, Esc 로 닫는다 — 오른쪽 위 X 버튼은 없음
 *
 * 마운트 기반(기존 모든 시트와 동일): 부모가 조건부로 시트를
 * 렌더하면 마운트 시 슬라이드 인을 재생하고, 닫을 때는 슬라이드 아웃을 재생한 뒤
 * `onClose` 를 호출한다 (부모는 퇴장 애니메이션이 끝난 뒤에야 언마운트).
 *
 *   {open && <BottomSheet onClose={() => setOpen(false)}>…</BottomSheet>}
 *
 * 안쪽에서 프로그래밍으로 닫기(취소 버튼, 제출 후): render-prop
 * `children={({ close }) => …}` 또는 `useBottomSheetClose()` 를 쓴다. 다른 요소도
 * `useBottomSheetDragHandle()` 로 드래그로 닫는 영역으로 만들 수 있다.
 */

type HandleProps = ReturnType<typeof useSheetDragDismiss>["handleProps"];

// 직접 끌지 않은 경우의 기본 시간. 손을 놓으면 남은 거리와 속도로 조정한다.
const SHEET_OPEN_MS = 480;
const SHEET_CLOSE_MS = 420;
const SHEET_GROW_MS = 420;

/*
 * ── 바탕 스크롤 잠금 — **참조 수로 센다**(2026-10-02) ──
 * 시트마다 「잠그기 전 값」을 따로 기억했더니, 시트가 겹치거나(하나가 닫히는 동안 다른 하나가 열림) 순서가 엇갈리면
 * 나중에 풀린 시트가 「잠긴 값」을 복원해 **바탕이 영영 안 넘어가는** 일이 생길 수 있었다(사용자 지적 「가격 수정 뒤
 * 캘린더 스크롤 안 됨」). 첫 시트가 잠글 때 한 번 기억하고, 마지막 시트가 풀 때 한 번 되돌린다.
 */
let scrollLockCount = 0;
let scrollLockSaved: {
  scrollY: number;
  bodyOverflow: string;
  bodyPosition: string;
  bodyTop: string;
  bodyWidth: string;
  bodyTouchAction: string;
  htmlOverflow: string;
  htmlOverscroll: string;
} | null = null;

function lockBodyScroll() {
  scrollLockCount += 1;
  if (scrollLockCount > 1) return;
  const body = document.body.style;
  const html = document.documentElement.style;
  scrollLockSaved = {
    bodyOverflow: body.overflow,
    bodyPosition: body.position,
    bodyTop: body.top,
    bodyTouchAction: body.touchAction,
    bodyWidth: body.width,
    htmlOverflow: html.overflow,
    htmlOverscroll: html.overscrollBehavior,
    scrollY: window.scrollY,
  };
  body.overflow = "hidden";
  body.position = "fixed";
  body.top = `-${scrollLockSaved.scrollY}px`;
  body.width = "100%";
  body.touchAction = "none";
  html.overflow = "hidden";
  html.overscrollBehavior = "none";
}

function unlockBodyScroll() {
  scrollLockCount = Math.max(0, scrollLockCount - 1);
  if (scrollLockCount > 0 || !scrollLockSaved) return;
  const saved = scrollLockSaved;
  scrollLockSaved = null;
  const body = document.body.style;
  const html = document.documentElement.style;
  body.overflow = saved.bodyOverflow;
  body.position = saved.bodyPosition;
  body.top = saved.bodyTop;
  body.width = saved.bodyWidth;
  body.touchAction = saved.bodyTouchAction;
  html.overflow = saved.htmlOverflow;
  html.overscrollBehavior = saved.htmlOverscroll;
  window.scrollTo(0, saved.scrollY);
}

/*
 * ── 겹친 시트의 Esc — **맨 위 시트만** 닫는다(2026-10-20) ──
 * 시트 위에 시트가 한 장 더 뜨면(업무일지 → 보낼 시각) 둘 다 window 에서 Esc 를 들어 한 번에 둘 다 닫혔다. 열린 순서를 쌓아 두고
 * 맨 위 것만 반응한다.
 */
const openSheets: symbol[] = [];

/**
 * 열린 오버레이 쌓임(시트 · 사진 뷰어 `ImageLightbox`) — Esc 는 **맨 위 하나만** 닫는다(2026-10-26). 전엔 시트 안에서 연 사진
 * 뷰어에서 Esc 를 누르면 뷰어와 그 밑 시트가 함께 닫혔다. 돌려준 함수로 뺀다.
 */
export function pushOverlay(id: symbol): () => void {
  openSheets.push(id);
  return () => {
    const index = openSheets.indexOf(id);
    if (index >= 0) openSheets.splice(index, 1);
  };
}

export function isTopOverlay(id: symbol): boolean {
  return openSheets[openSheets.length - 1] === id;
}

const BottomSheetDragContext = createContext<HandleProps>({} as HandleProps);
const BottomSheetCloseContext = createContext<() => void>(() => {});

/** BottomSheet 안의 아무 요소에나 펼치면 드래그로 닫는 영역이 된다. */
export function useBottomSheetDragHandle() {
  return useContext(BottomSheetDragContext);
}
/** 둘러싼 BottomSheet 를 닫는 애니메이션을 재생한다 (슬라이드 아웃 후 부모의 onClose). */
export function useBottomSheetClose() {
  return useContext(BottomSheetCloseContext);
}

type BottomSheetProps = {
  /** 슬라이드 아웃이 끝난 뒤 호출됨 — 부모는 여기서 시트를 언마운트해야 한다. */
  onClose: () => void;
  children:
    | ReactNode
    | ((api: { close: () => void; dragHandleProps: HandleProps }) => ReactNode);
  /** 선택: 핸들 아래에 렌더되는 제목/헤더 행. 드래그 영역이 된다. */
  header?: ReactNode;
  /** 시트 컨테이너용 추가 클래스 (예: `max-h-[82dvh] flex flex-col`). */
  className?: string;
  /** 스크림/시트 z-index. 기본 `z-[80]`; 다른 시트 위에 쌓을 때 올린다. */
  zIndexClassName?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /**
   * 태블릿 가로(`tablet:`)에서의 모양. 기본은 가운데 카드(2026-10-05). `"bottom"` 이면 태블릿에서도 바닥에서
   * 올라오는 시트(폭 560) — 약관 보기 · 출근 QR 결과처럼 사용자가 정한 예외(2026-10-09, 16번 「BottomSheet — 넓은 화면」).
   */
  tabletLayout?: "card" | "bottom";
  /**
   * 닫기 막기(2026-11-24) — true 인 동안 스크림 탭 · Esc · 끌어내리기 · 안쪽 close 모두 닫지 않는다(끌던 시트는 제자리로).
   * 저장 중인 확인 시트에 쓴다. `onClose` 안에서 무시하지 말 것 — 시트가 안 보인 채 화면을 덮는다.
   */
  dismissDisabled?: boolean;
};

export function BottomSheet({
  onClose,
  children,
  header,
  className,
  zIndexClassName = "z-[80]",
  ariaLabel,
  ariaLabelledBy,
  tabletLayout = "card",
  dismissDisabled = false,
}: BottomSheetProps) {
  const tabletCard = tabletLayout === "card";
  const [shown, setShown] = useState(false);

  // `onClose` 는 보통 인라인 화살표라 렌더마다 새 함수다. 그걸 의존으로 두면 `close` 가 렌더마다 바뀌고, 아래
  // 잠금 효과가 **렌더마다 풀었다 다시 잠갔다**(body 고정 해제 → 재고정 · scrollTo — 버벅임, 2026-10-02). `close` 는
  // 상태만 바꾸는 고정 함수로 두고, 미끄러져 나간 뒤 부르는 onClose 는 효과에서 최신 값을 읽는다. 두 번 눌러도 한 번만
  // 닫히고, 닫히는 도중 부모가 이 시트를 내리면(다른 시트로 바꿈) 타이머가 함께 취소돼 새 시트를 닫지 않는다.
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);
  // 닫기 막기(`dismissDisabled`) — close 는 고정 함수로 남아야 해서 요청 경로만 기록하고, 막혔는지는 렌더에서 최신 prop 으로
  // 판정한다(ref 를 close 에서 읽으면 render-prop 으로 넘길 때 react-hooks/refs 에 걸린다). 타이머 쪽은 ref 로 읽는다.
  const dismissDisabledRef = useRef(dismissDisabled);
  useEffect(() => {
    dismissDisabledRef.current = dismissDisabled;
  }, [dismissDisabled]);
  const [closing, setClosing] = useState<SheetCloseSource | null>(null);
  const [closeRequest, setCloseRequest] = useState<SheetCloseSource | null>(null);
  const close = useCallback(() => setCloseRequest("tap"), []);
  const closeFromDrag = useCallback(() => setCloseRequest("drag"), []);
  if (closeRequest) {
    setCloseRequest(null);
    if (!closing && decideSheetDismiss("request", dismissDisabled) === "slideOut") {
      setClosing(closeRequest);
      setShown(false);
    }
  }
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const drag = useSheetDragDismiss({ shown, onDismiss: closeFromDrag, sheetRef });

  const settle = sheetMotionForRequest(drag.settle, closing);
  const dragClose = closing === "drag";
  const { duration, easing } = settle
    ? panelMotion(
        closing ? Math.max(0, settle.height - settle.offset) : settle.offset,
        closing ? settle.velocity : -settle.velocity,
        SHEET_CLOSE_MS,
      )
    : { duration: shown ? SHEET_OPEN_MS : SHEET_CLOSE_MS, easing: PANEL_EASE };

  useEffect(() => {
    if (!closing) return;
    const timer = setTimeout(() => {
      // 나가는 도중에 막혔으면(저장 시작) onClose 를 부르지 않고 다시 올린다.
      if (decideSheetDismiss("finish", dismissDisabledRef.current) === "reopen") {
        setClosing(null);
        setShown(true);
        return;
      }
      onCloseRef.current();
    }, window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : duration); // 슬라이드 아웃 전환 시간과 일치
    return () => clearTimeout(timer);
  }, [closing, duration]);

  // 끄는 중에는 계속 유지하고, 열림·취소 복귀·닫힘 때는 전환 시간만 요청한다.
  useEffect(() => {
    if (!shown && !closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const release = requestSwipeRate(window);
    if (drag.dragging) return release;
    const timer = window.setTimeout(release, duration);
    return () => {
      window.clearTimeout(timer);
      release();
    };
  }, [shown, closing, drag.dragging, duration]);

  // 스크림 탭으로 닫으려면 **포인터가 스크림 위에서 눌렸어야** 한다.
  //
  // 시트는 <body> 로 포털되어 화면 전체를 덮는다. 모바일에서 한 번의 탭은
  // pointerdown → pointerup → click 순으로 오는데, 그 사이에 시트가 마운트되면
  // 뒤따라오는 click 이 방금 생긴 스크림 위에 떨어진다. 시트를 연 그 탭이 곧바로
  // 시트를 닫아버려서 "잠깐 떴다 사라지는" 것처럼 보인다(2026-07-31, 근태 결과 시트).
  // 시트가 열리기 전에 눌린 탭에는 스크림 pointerdown 이 없으므로 이 가드로 걸러진다.
  const scrimArmedRef = useRef(false);

  /*
   * 내용이 커지면(불러오는 중 → 다 받음) 시트 위 끝이 한 번에 튀어 오른다. 커진 만큼 아래로 내린 자리에서 0 으로
   * 미끄러뜨린다(FLIP — `translate` 속성만 움직여 합성기에서 돈다. 끌기 · 열고 닫기의 `transform` 과 따로 논다).
   * 작아질 때는 그대로 둔다 — 같은 방법이면 시트가 바닥에서 떠서 아래로 스크림이 비친다.
   */
  useEffect(() => {
    const sheet = sheetRef.current;
    if (drag.dragging || !sheet || typeof ResizeObserver === "undefined" || typeof sheet.animate !== "function") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let last = sheet.offsetHeight;
    let grow: Animation | null = null;
    const observer = new ResizeObserver(() => {
      const next = sheet.offsetHeight;
      const delta = next - last;
      last = next;
      if (delta <= 2) return;
      // 미끄러지는 도중에 또 커지면 남은 거리에 더한다(멈칫하지 않게).
      let carry = 0;
      if (grow && grow.playState === "running") {
        carry = Number.parseFloat(getComputedStyle(sheet).translate.split(" ")[1] ?? "0") || 0;
        grow.cancel();
      }
      grow = sheet.animate([{ translate: `0 ${delta + carry}px` }, { translate: "0 0" }], {
        duration: SHEET_GROW_MS,
        easing: PANEL_EASE,
      });
    });
    observer.observe(sheet);
    return () => {
      observer.disconnect();
      grow?.cancel();
    };
  }, [drag.dragging]);

  // 마운트 시 슬라이드 인 (초기 translate-y-full 이 먼저 그려지도록 rAF 두 번).
  useEffect(() => {
    if (closing) return;
    let id = requestAnimationFrame(() => {
      id = requestAnimationFrame(() => setShown(true));
    });
    return () => cancelAnimationFrame(id);
  }, [closing]);

  const [id] = useState(() => Symbol("sheet"));

  // 키보드가 늦게 열리거나 높이가 바뀌면 여백 적용 뒤 맨 위 시트의 활성 입력칸만 다시 확인한다.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet || closing) return;
    const viewport = window.visualViewport;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => clearTimeout(timer);
    const schedule = (delay: number) => {
      cancel();
      const field = document.activeElement;
      if (!(field instanceof HTMLElement) || !sheet.contains(field) ||
          !field.matches("input, textarea, select, [contenteditable='true']")) return;
      timer = setTimeout(() => {
        if (!isTopOverlay(id) || document.activeElement !== field || !sheet.contains(field)) return;
        field.scrollIntoView({ block: "nearest", behavior: "smooth" });
      }, delay);
    };
    const onFocusIn = () => schedule(320);
    const onResize = () => schedule(120);
    sheet.addEventListener("focusin", onFocusIn);
    sheet.addEventListener("focusout", cancel);
    sheet.addEventListener(SHEET_KEYBOARD_RESIZE, onResize);
    viewport?.addEventListener("resize", onResize);
    if (sheet.contains(document.activeElement)) onFocusIn();
    return () => {
      cancel();
      sheet.removeEventListener("focusin", onFocusIn);
      sheet.removeEventListener("focusout", cancel);
      sheet.removeEventListener(SHEET_KEYBOARD_RESIZE, onResize);
      viewport?.removeEventListener("resize", onResize);
    };
  }, [closing, id]);

  // Body scroll lock + Esc-to-close while mounted (맨 위 시트만).
  useEffect(() => {
    openSheets.push(id);
    lockBodyScroll();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && openSheets[openSheets.length - 1] === id) close();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      openSheets.splice(openSheets.indexOf(id), 1);
      unlockBodyScroll();
      window.removeEventListener("keydown", onKey);
    };
  }, [close, id]);

  if (typeof document === "undefined") return null;

  return createPortal(
    <BottomSheetCloseContext.Provider value={close}>
      <BottomSheetDragContext.Provider value={drag.handleProps}>
        <div
          className={cn(
            "fixed inset-0 flex items-end justify-center bg-slate-950/45 motion-reduce:transition-none!",
            // 태블릿 가로(`tablet:`) — 바닥에 붙지 않고 **가운데 카드**(아이패드 양식 시트, 2026-10-05 시안 7c).
            tabletCard && "tablet:items-center tablet:p-6",
            zIndexClassName,
            shown ? "opacity-100" : "opacity-0",
          )}
          onClick={(e) => {
            if (e.target !== e.currentTarget) return;
            if (!scrimArmedRef.current) return;
            scrimArmedRef.current = false;
            close();
          }}
          onPointerDown={(e) => {
            scrimArmedRef.current = e.target === e.currentTarget;
            // 포털이어도 React 포인터 이벤트는 React 트리를 따라 셸까지 올라간다 — PC 「모바일 보기」의 마우스 당겨서 새로고침이
            // 시트를 끌어내리는 손짓을 새로고침으로도 읽던 것(2026-10-15 사용자 지적). 시트 안 손짓은 셸로 넘기지 않는다.
            // **누름(pointerdown)만** 막는다 — 셸은 누름에서만 끌기를 시작하니 이것으로 충분하다. move/up 까지 막으면 React 의
            // stopPropagation 이 실제 이벤트도 멈춰 window 에서 듣는 시트 끌어내리기(useSheetDragDismiss)가 죽는다(같은 날 확인).
            e.stopPropagation();
          }}
          style={{
            ...drag.scrimStyle,
            transition: drag.dragging
              ? "none"
              : `opacity ${duration}ms ${easing}`,
          }}
        >
          <div
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-modal="true"
            className={cn(
              "w-full max-w-[460px] rounded-t-[24px] bg-surface px-5 pb-[calc(max(20px,env(safe-area-inset-bottom))+var(--keyboard-inset,0px))] pt-0",
              "motion-reduce:transition-none!",
              // 내용이 화면보다 길면 마지막 버튼까지 시트 안에서 넘긴다. 본문만 스크롤하는
              // flex 시트는 기존 제목·하단 고정과 팝오버 배치를 유지한다.
              !className?.split(/\s+/).includes("flex") && "max-h-[94dvh] overflow-y-auto overscroll-y-contain",
              // 키 낮은 화면(가로 모드) — 더 넓고 더 높게. 폭 460px · 높이 88% 로는 가로에서 내용이 몇 줄밖에 안 보였다(2026-10-02).
              "[@media(max-height:560px)]:max-w-[600px] [@media(max-height:560px)]:max-h-[94dvh]",
              // 넓은 화면 — 폭 560 가운데(펼친 폴드 · 태블릿 세로는 바닥에서, 태블릿 가로는 가운데 카드로).
              "fold:max-w-[560px]",
              tabletCard && "tablet:max-h-[86dvh] tablet:rounded-[24px] tablet:shadow-[0_30px_80px_-30px_rgba(2,6,23,0.6)]",
              // 가운데 카드는 아래에서 조금만 올라오며 나타난다(바닥 시트처럼 화면 밖에서 오면 거리가 너무 길다).
              shown ? "translate-y-0" : tabletCard && !dragClose ? "translate-y-full tablet:translate-y-10" : "translate-y-full",
              className,
            )}
            data-sheet
            onClick={(e) => e.stopPropagation()}
            // 시트는 <body> 로 포털되지만 React 합성 터치 이벤트는 여전히 React 트리를 따라
            // 모바일 셸의 콘텐츠 div 까지 버블링되고, 그곳의 당겨서 새로고침 / 스와이프 이동
            // 핸들러가 시트의 핸들이 아닌 영역(여백, 패딩, 스크롤 영역 위의 틈)을 만질 때
            // 배경을 스크롤/드래그해 버릴 수 있다.
            // 여기서 touchmove 를 격리하면 시트가 열린 동안 배경이 고정된다. 시트 자체의
            // 스크롤 영역은 그대로 네이티브로 스크롤된다 (stopPropagation ≠ preventDefault).
            onTouchMove={(e) => e.stopPropagation()}
            ref={sheetRef}
            role="dialog"
            style={{
              ...drag.sheetStyle,
              // scrollIntoView가 키보드 뒤의 입력칸도 화면 안에 있다고 판단하지 않도록 한다.
              scrollPaddingBottom: "calc(var(--keyboard-inset, 0px) + 8px)",
              // **`translate` 도 함께 전환한다**(2026-10-05). 열고 닫는 `translate-y-full` / `translate-y-0` 은 Tailwind v4 에서
              // `transform` 이 아니라 **`translate` 속성**으로 나온다 — 전에는 `transform` 만 전환해서 시트가 미끄러지지 않고
              // 툭 나타났다 툭 사라졌다(스크림만 서서히). `transform` 은 끌기(`drag.sheetStyle`)가 쓴다.
              transition: drag.dragging
                ? "none"
                : `transform ${duration}ms ${easing}, translate ${duration}ms ${easing}`,
              willChange: "transform, translate",
            }}
          >
            <div
              className="-mx-5 flex min-h-[44px] cursor-grab items-start justify-center px-5 pt-[10px] active:cursor-grabbing"
              {...drag.handleProps}
            >
              <div className="h-1 w-[38px] rounded-full bg-slate-200" />
            </div>
            {header != null ? <div {...drag.handleProps}>{header}</div> : null}
            {typeof children === "function"
              ? children({ close, dragHandleProps: drag.handleProps })
              : children}
          </div>
        </div>
      </BottomSheetDragContext.Provider>
    </BottomSheetCloseContext.Provider>,
    document.body,
  );
}
