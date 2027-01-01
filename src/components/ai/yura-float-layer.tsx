"use client";

/**
 * 떠 있는 유라 본체 — 진입(`yura-float.tsx`)이 서버 한 장이 보이라고 할 때만 불러온다. docs/product/16-mobile-navigation.md 「떠 있는 유라」 · 51a §8.
 *
 * - 자리: 들어올 때마다(새로 고침 · 새 탭 · 앱 다시 열기 · 다시 로그인) 오른쪽 아래 구석 — 폰은 하단 탭 바 위. 사용자가 놓은 자리가
 *   「집」(가까운 가로 · 세로 끝에서의 거리, `yura-home.ts` — 문서 · 로그인 세션 하나 동안, 저장 안 함). 칸 = 머리 아래 · 레일/사이드바 옆 ·
 *   안전 영역 · 탭 바 위. 칸이 바뀌면(창 크기 · 방향 · 키보드 · 사이드바 접기/펼치기) 다시 맞춘다.
 * - 숨기: 시트 · 대화상자 · 메뉴(열림 ~ 닫히는 움직임), 일반 입력칸에 쓰는 중, 모바일은 셸 머리가 숨을 때(대시보드는 스크롤해도 그대로).
 *   답장 칸에 쓰는 중이면 작게 아래 구석으로 비켜 선다. 처음 자리(구석)에서만 밑에 글자 · 배지가 있으면 살짝 위로 비켜 선다.
 * - 말풍선: 규칙은 `shouldShowBubble`, 숨어 있는 동안 생긴 사건은 기록하지 않고 미뤘다가 보이게 되면(`yuraMustDefer`). 6초 뒤 사라짐.
 *   자리는 `placeNearYura` — 아래쪽 절반이면 위 · 위쪽이면 아래, 더 넓은 쪽(가운데 근처면 가운데), 화면 안 · 꼬리가 유라를 가리킴. PC 판도 같은 규칙.
 * - 스스로 움직이기: 사건이 생기면 그 대화 줄 높이까지 위아래로만 다녀오고 집으로. 가만히 있을 땐 둥실도 멈춘다.
 * - 끌기: 폰 · 태블릿 꾹(0.25초) · PC 누르고 조금 움직이기. 끄는 동안은 상태 대신 rAF 로 transform 만. 놓은 자리에 그대로
 *   (칸 밖으로 걸쳤으면 0.2초 안으로, 던지기 없음). 스스로 움직인 뒤(다녀오기 · 답장 비켜 서기 · 비켜 앉기 · 숨기)는 그 집으로 돌아온다.
 *   「오늘은 숨기기」는 누른 점이 표적 원 안일 때만. 끌기 대신(WCAG 2.5.7): 초점 + 화살표 키(16px · Shift 64px), 판의 「왼쪽 아래로」 · 「처음 자리로」.
 * - 움직임 줄이기: 날지 않고 사라졌다 나타나기.
 */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link from "next/link";
import { Yura, type YuraState } from "@/components/ai/yura";
import {
  endOfLocalDay,
  initYuraFloatPrefs,
  setYuraFloatPrefs,
  showYuraAgain,
  useYuraFloatPrefs,
} from "@/components/ai/yura-float-store";
import { setYuraHome, useYuraHome } from "@/components/ai/yura-home";
import {
  YURA_HOME_BOTTOM_LEFT,
  YURA_OBSTACLES,
  YURA_SIZE_WIDE,
  createYuraDeferQueue,
  inYuraHideZone,
  isSameYuraSpot,
  placeNearYura,
  placeYuraPanel,
  shouldShowBubble,
  stepYuraHome,
  yuraHomeFromPoint,
  yuraPointFromHome,
  yuraRestSpot,
  yuraEventsBetween,
  yuraFloatSize,
  yuraHideZoneR,
  yuraMustDefer,
  type YuraEvent,
  type YuraFreq,
  type YuraSide,
  type YuraSnapshot,
  type YuraArea,
  type YuraSurface,
  yuraChatEntryVisible,
  yuraChatRefocusTarget,
} from "@/components/ai/yura-float-model";
import { YURA_MOTION, yuraMotionVars } from "@/components/ai/yura-motion";
import { useYuraConversation } from "@/components/ai/yura-conversation";
import { focusYuraChatEntry } from "@/components/ai/yura-chat-entry";
import { selectYuraOpenFor, useYuraChatSession, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import type { Dictionary } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import { yuraChatDictionary, yuraChatLocale } from "@/lib/yura-chat-i18n";
import { waitingText } from "@/components/guest-messages/gm-format";
import "@/components/ai/yura-float.css";

// 「유라에게 묻기」 화면 — 열 때만 불러온다(평소 화면 묶음에 넣지 않는다).
const YuraChatHost = dynamic(() => import("@/components/ai/yura-chat/yura-chat-host"), { ssr: false });

type GmCopy = Dictionary["guestMessages"];
type YuraCopy = GmCopy["assist"]["yura"];

const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (_m, key: string) => String(values[key] ?? ""));

// ── 바깥 값 읽기(렌더에서 DOM · 시각을 읽지 않게 모두 구독으로) ─────────────────────

function subscribeReduced(fn: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", fn);
  return () => mq.removeEventListener("change", fn);
}
const useReducedMotion = () =>
  useSyncExternalStore(subscribeReduced, () => window.matchMedia("(prefers-reduced-motion: reduce)").matches, () => false);

type Layout = {
  vw: number;
  vh: number;
  size: number;
  phone: boolean;
  zoneY: number;
  /** 안전한 칸 — 머리 아래 · 레일/사이드바 오른쪽 · 옆 안전 영역 안, 바닥은 탭 바 / 답장 칸 / 알림 위(가로 자리마다). */
  area: YuraArea;
};

/** 떠 있는 알림 — 흐름 안의 status(화면 읽기용 등)까지 매번 재지 않게, 고정 위치(offsetParent 없음)만 본다. */
const FLOATING_NOTES = "[role='alert'], [role='status']";

function visible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden" && el.getClientRects().length > 0;
}

/** 화면 안에 실제로 걸쳐 있는지 — 화면 밖으로 밀어 둔 패널(늘 붙어 있는 role="dialog")은 열린 게 아니다. */
function onScreen(el: Element | null): el is HTMLElement {
  if (!visible(el)) return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
}

/** 안전 영역(노치 · 홈 막대 · 가로 화면 옆) — env() 를 직접 못 읽어 숨은 막대 하나로 잰다. */
let safeProbe: HTMLElement | null = null;
function safeInsets(): { bottom: number; left: number; right: number } {
  if (!safeProbe || !safeProbe.isConnected) {
    safeProbe = document.createElement("div");
    safeProbe.setAttribute("aria-hidden", "true");
    safeProbe.dataset.yuraOwn = "";
    safeProbe.style.cssText =
      "position:fixed;left:0;top:0;width:0;height:0;visibility:hidden;pointer-events:none;" +
      "padding:0 env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px)";
    document.body.appendChild(safeProbe);
  }
  const cs = window.getComputedStyle(safeProbe);
  return { bottom: parseFloat(cs.paddingBottom) || 0, left: parseFloat(cs.paddingLeft) || 0, right: parseFloat(cs.paddingRight) || 0 };
}

/**
 * 좌표는 모두 레이아웃 뷰포트(고정 위치 · getBoundingClientRect 와 같은 기준). 키보드가 올라오면 보이는 칸의 아래(viewBottom)를 바닥으로,
 * 키보드 뒤로 간 것(탭 바 등)은 장애물에서 뺀다.
 */
function measure(surface: YuraSurface): Layout {
  const vw = window.innerWidth;
  const layoutH = window.innerHeight;
  const vv = window.visualViewport;
  const viewTop = vv ? Math.max(0, vv.offsetTop) : 0;
  const viewBottom = vv ? Math.min(layoutH, vv.offsetTop + vv.height) : layoutH;
  const keyboard = layoutH - viewBottom > 80;
  const vh = Math.round(viewBottom);
  const safe = safeInsets();
  const phone = surface === "mobile" && vw < 600;
  const size = yuraFloatSize(surface, vw, layoutH);
  // 젤리 가장자리가 화면 끝에서 12(폰) · 24(넓은 화면) — 상자는 여백 15% 만큼 바깥으로 나가도 된다.
  const margin = (phone ? 12 : 24) - Math.round(size * 0.15);
  let top = 0;
  let left = 0;
  let right = vw;
  if (surface === "mobile") {
    const scroll = document.querySelector("[data-shell-scroll]");
    if (scroll) {
      const r = scroll.getBoundingClientRect();
      left = r.left;
      right = r.right;
      top = r.top;
    }
    const head = document.querySelector("[data-shell-top]");
    if (visible(head)) top = Math.max(top, head.offsetTop + head.offsetHeight);
  } else {
    const side = document.querySelector(".adm .side");
    if (visible(side)) {
      // 마우스를 올리면 펼쳐진 폭은 본문 위로 넘칠 뿐 — 칸은 레일 폭(격자 칸)으로.
      const r = side.getBoundingClientRect();
      const rail = parseFloat(window.getComputedStyle(side).getPropertyValue("--adm-side-w"));
      left = rail > 0 ? r.left + rail : r.right;
    }
    const head = document.querySelector(".adm header.top");
    if (visible(head)) top = head.getBoundingClientRect().bottom;
  }
  left = Math.max(left, safe.left);
  right = Math.min(right, vw - safe.right);
  const leftX = left + margin;
  const rightX = right - margin - size;
  // 키보드가 열려 있으면 그 위가 바닥(안전 영역은 키보드 뒤), 아니면 아래 안전 영역 위.
  const floor = keyboard ? viewBottom : layoutH - safe.bottom;
  const gap = phone ? 6 : 16;
  const obstacles: { left: number; right: number; top: number }[] = [];
  // 숨기기 표적 높이는 탭 바 기준 — 솟은 편집 버튼으로 더 올라가지 않게 따로 든다.
  let lowestBar = Math.round(floor - gap);
  const consider = (node: Element) => {
    if (!visible(node) || node.closest("[data-yura-own]")) return;
    // 탭 바는 스크롤 때 미끄러져 내려가도 자리는 그대로 — 변형 전 높이(레이아웃 바닥 기준)로 본다. 탭 바 안 편집 버튼도 같은 만큼 되돌린다.
    const r = node.getBoundingClientRect();
    const bar = node.closest(".tabbar");
    const barShift = bar instanceof HTMLElement ? bar.getBoundingClientRect().top - (layoutH - bar.offsetHeight) : 0;
    const topEdge = node === bar ? layoutH - (bar as HTMLElement).offsetHeight : r.top - barShift;
    // 키보드 뒤 · 보이는 칸 위쪽 절반 남짓(머리 쪽 알림)은 바닥으로 치지 않는다.
    if (r.height === 0 || topEdge > viewBottom || topEdge < viewTop + (viewBottom - viewTop) * 0.45) return;
    if (r.right <= leftX || r.left >= rightX + size) return;
    const top = Math.round(topEdge - gap);
    obstacles.push({ left: Math.round(r.left), right: Math.round(r.right), top });
    if (!(bar && node !== bar)) lowestBar = Math.min(lowestBar, top);
  };
  document.querySelectorAll(YURA_OBSTACLES).forEach(consider);
  document.querySelectorAll<HTMLElement>(FLOATING_NOTES).forEach((node) => {
    if (node.offsetParent === null) consider(node);
  });
  obstacles.sort((a, b) => a.left - b.left || a.top - b.top);
  return {
    vw,
    vh,
    size,
    phone,
    zoneY: phone ? lowestBar - 96 + gap : vh - 96,
    area: {
      minX: Math.round(leftX),
      maxX: Math.round(Math.max(leftX, rightX)),
      minY: Math.round(top + 8),
      floor: Math.round(floor - gap),
      obstacles,
      size,
    },
  };
}

/** 자리 · 장애물이 바뀔 때만 새 값(같으면 같은 객체) — 화면 크기 · 키보드 · DOM 변화를 묶어 한 번. */
function useLayout(surface: YuraSurface, enabled: boolean): Layout | null {
  const cache = useRef<{ key: string; value: Layout } | null>(null);
  const read = useCallback((): Layout | null => {
    if (typeof window === "undefined") return null;
    const value = measure(surface);
    const key = JSON.stringify(value);
    if (cache.current?.key === key) return cache.current.value;
    cache.current = { key, value };
    return value;
  }, [surface]);
  const snapshot = useRef<Layout | null>(null);
  const subscribe = useCallback(
    (fn: () => void) => {
      if (!enabled) return () => {};
      let timer: number | null = null;
      const kick = () => {
        if (timer !== null) window.clearTimeout(timer);
        timer = window.setTimeout(() => {
          timer = null;
          const next = read();
          if (next !== snapshot.current) {
            snapshot.current = next;
            fn();
          }
        }, YURA_MOTION.layoutDebounceMs);
      };
      window.addEventListener("resize", kick);
      window.visualViewport?.addEventListener("resize", kick);
      const observer = new MutationObserver((records) => {
        // 유라 자기 층의 변화(말풍선 · 표정)로는 다시 재지 않는다.
        if (records.every((r) => r.target instanceof Element && r.target.closest("[data-yura-own]"))) return;
        kick();
      });
      observer.observe(document.body, { childList: true, subtree: true });
      // 태블릿 사이드바 접기/펼치기 · 레일 — 창 크기는 그대로고 본문 칸 폭만 바뀐다.
      const columns = new ResizeObserver(kick);
      document.querySelectorAll("[data-shell-scroll]").forEach((el) => columns.observe(el));
      kick();
      return () => {
        if (timer !== null) window.clearTimeout(timer);
        window.removeEventListener("resize", kick);
        window.visualViewport?.removeEventListener("resize", kick);
        observer.disconnect();
        columns.disconnect();
      };
    },
    [read, enabled],
  );
  return useSyncExternalStore(
    subscribe,
    () => {
      if (!enabled) return null;
      if (snapshot.current === null) snapshot.current = read();
      return snapshot.current;
    },
    () => null,
  );
}

// ── 말풍선 기록(문서 하나에 하나 — 화면 전환으로 다시 그려져도 같은 말을 반복하지 않게) ──────

const ledger = { shown: new Set<string>(), lastAt: 0 };
/** 숨어 있는 동안 생긴 사건(하나) · 지난 서버 한 장 · 떠 있는 말풍선 — 셸이 화면마다 다시 그려져도 이어지게 모듈에. */
const deferQueue = createYuraDeferQueue();
let prevSnapshot: { owner: string; value: YuraSnapshot } | null = null;
let activeBubble: { event: YuraEvent; until: number } | null = null;
let floatAttrToken = 0;

function bubbleText(event: YuraEvent, gm: GmCopy): string {
  const f = gm.assist.yura.float;
  switch (event.kind) {
    case "waiting":
      return fill(f.bubbleWaiting, { wait: waitingText(event.n, gm) });
    case "newWaiting":
      return fill(f.bubbleNewWaiting, { n: event.n });
    case "drafts":
      return fill(f.bubbleDrafts, { n: event.n });
    case "noEvidence":
      return f.bubbleNoEvidence;
    case "usage":
      return fill(f.bubbleUsage, { n: event.n });
  }
}

const EVENT_FACE: Record<YuraEvent["kind"], YuraState> = {
  waiting: "alert",
  newWaiting: "hello",
  drafts: "draft",
  noEvidence: "alert",
  usage: "tilt",
};

/** 잡는 순간 「놀람」 · 끄는 동안 「아주 신남」 — 확정 31개 표정 중 이 둘은 아트 파일(13개 상태)에 없어 가장 가까운 상태로. */
const GRAB_FACE: YuraState = "alert";
const DRAG_FACE: YuraState = "sent";

function isTextField(el: Element | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  if (el.isContentEditable || el instanceof HTMLTextAreaElement) return true;
  if (el instanceof HTMLInputElement) return !["button", "checkbox", "radio", "range", "submit", "reset", "file", "color"].includes(el.type);
  return false;
}

/** 젤리 밑에 글자 · 배지 · 누를 것이 있나 — 있으면 살짝 비켜 선다(다듬기 ③). */
function coversContent(box: { x: number; y: number; size: number }): boolean {
  const s = box.size;
  // 젤리 몸통(상자 여백 15% 안쪽) 위 다섯 점.
  const points: [number, number][] = [
    [box.x + s * 0.5, box.y + s * 0.5],
    [box.x + s * 0.25, box.y + s * 0.45],
    [box.x + s * 0.75, box.y + s * 0.45],
    [box.x + s * 0.35, box.y + s * 0.75],
    [box.x + s * 0.65, box.y + s * 0.75],
  ];
  for (const [px, py] of points) {
    if (px < 0 || py < 0 || px > window.innerWidth || py > window.innerHeight) continue;
    const under = document.elementsFromPoint(px, py).find((el) => !el.closest("[data-yura-own]"));
    if (!under || under === document.body || under === document.documentElement) continue;
    if (under.closest("a, button, input, select, textarea, label, [role='button'], [class*='badge']")) return true;
    if (Array.from(under.childNodes).some((node) => node.nodeType === Node.TEXT_NODE && node.textContent?.trim())) return true;
  }
  return false;
}

/** 말풍선이 자라나는 점 — 꼬리 쪽(유라 쪽). */
function bubbleOrigin(at: { vertical: "above" | "below" | "left" | "right"; tailX: number; tailY: number }): string {
  if (at.vertical === "left") return `100% ${at.tailY}px`;
  if (at.vertical === "right") return `0% ${at.tailY}px`;
  return `${at.tailX}px ${at.vertical === "above" ? "100%" : "0%"}`;
}

// ── 본체 ──────────────────────────────────────────────────────────────────

/** 상태로는 잡기 · 자석 바뀜 · 놓기 때만 — 끄는 동안 자리는 `live` ref 와 rAF 가 맡는다. */
type Drag = { x: number; y: number; ox: number; oy: number; magnet: boolean };
type DragLive = { x: number; y: number; sx: number; sy: number; rot: number; dx: number; magnet: boolean };

export function YuraFloatLayer({
  surface,
  userId,
  owner,
  gm,
  snapshot,
}: {
  surface: YuraSurface;
  userId: string;
  /** 사람 · 회사 — 지난 한 장(사건 비교)을 이 값으로 묶는다. */
  owner: string;
  gm: GmCopy;
  snapshot: YuraSnapshot;
}) {
  const reduced = useReducedMotion();
  const layout = useLayout(surface, true);
  const prefs = useYuraFloatPrefs();
  const convo = useYuraConversation();
  const copy = gm.assist.yura;
  const f = copy.float;
  const messagesHref = surface === "mobile" ? "/mobile/messages" : "/admin/messages";
  const convHref = (id: string) => (surface === "mobile" ? `/mobile/messages/${id}` : `/admin/messages?c=${id}`);

  useEffect(() => {
    initYuraFloatPrefs(userId, surface);
  }, [userId, surface]);

  const [panelOpen, setPanelOpen] = useState(false);
  // 열림은 화면 밖 저장소에 — 대시보드는 페이지마다 셸(과 이 층)이 새로 붙어서, 여기 state 로 두면 페이지를 옮길 때 닫힌다.
  const chatOpen = useYuraChatSession(selectYuraOpenFor(owner));
  const chatRefocus = useRef(false);
  const [scrollHidden, setScrollHidden] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [typing, setTyping] = useState<"none" | "field" | "composer">("none");
  // 다른 화면에서 띄운 말풍선이 아직 살아 있으면 이어서 보인다(셸 재마운트).
  const [bubble, setBubble] = useState<YuraEvent | null>(() => (activeBubble && activeBubble.until > Date.now() ? activeBubble.event : null));
  const [tripY, setTripY] = useState<number | null>(null);
  const tripRef = useRef<number | null>(null);
  useEffect(() => {
    tripRef.current = tripY;
  }, [tripY]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [grabbing, setGrabbing] = useState(false);
  const [vanish, setVanish] = useState(false);
  const [fading, setFading] = useState(false);
  const [toast, setToast] = useState(false);
  const [awake, setAwake] = useState(false);
  const [nudge, setNudge] = useState(0);
  const [motion, setMotion] = useState<"home" | "trip" | "settle" | "none">("home");
  const [bubbleBox, setBubbleBox] = useState<{ key: string; w: number; h: number } | null>(null);
  const homeOwner = `${userId}:${surface}`;
  const home = useYuraHome(homeOwner);
  const bubbleRef = useRef<HTMLAnchorElement | null>(null);

  const press = useRef<{ id: number; x: number; y: number; touch: boolean; timer: number | null; moved: boolean } | null>(null);
  const live = useRef<DragLive | null>(null);
  const frame = useRef<number | null>(null);
  const yfRef = useRef<HTMLDivElement | null>(null);
  const bodyRef = useRef<HTMLSpanElement | null>(null);
  const samples = useRef<{ t: number; x: number; y: number }[]>([]);
  const suppressClick = useRef(false);
  const touching = useRef(false);
  // 모든 타이머는 여기로 — 끝나면 목록에서 빠지고, 내릴 때 한꺼번에 정리(꾹 누르기 · rAF 포함).
  const timers = useRef(new Set<number>());
  const later = useCallback((fn: () => void, ms: number) => {
    const id = window.setTimeout(() => {
      timers.current.delete(id);
      fn();
    }, ms);
    timers.current.add(id);
    return id;
  }, []);
  useEffect(() => {
    const list = timers.current;
    return () => {
      list.forEach((t) => window.clearTimeout(t));
      list.clear();
      if (press.current?.timer != null) window.clearTimeout(press.current.timer);
      if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    };
  }, []);

  const hideToast = useCallback(() => setToast(false), []);
  const toastRef = useToastMotion<HTMLDivElement>(hideToast);

  // 움직임 줄이기 — 날지 않고 사라졌다 그 자리에 나타난다.
  const moveTo = useCallback(
    (apply: () => void) => {
      if (!reduced) {
        apply();
        return;
      }
      setFading(true);
      later(() => {
        setMotion("none");
        apply();
        later(() => setFading(false), 32); // 두 프레임 뒤 — 새 자리에서 나타나게
      }, YURA_MOTION.fadeMs);
    },
    [reduced, later],
  );

  // 모바일만 — 셸 머리가 숨으면(아래로 스크롤) 같이 숨고, 나오면 같이 나온다. 대시보드는 스크롤해도 그대로(다듬기 ⑥).
  // 시트 · 대화상자 · 돌아가기 덮개 · 메뉴(열림 ~ 닫히는 움직임 끝 — 셸이 html 속성으로 알림)면 숨는다(우리 판은 빼고).
  useEffect(() => {
    const root = document.documentElement;
    let raf: number | null = null;
    const check = () => {
      raf = null;
      if (surface === "mobile") setScrollHidden(root.dataset.shellChrome === "hidden");
      const menu = root.dataset.shellMenu !== undefined;
      // 메뉴가 열리면 되돌리기 토스트는 닫는다 — 메뉴의 「유라 다시 보이기」 줄이 대신하고, 토스트가 그 줄을 가린다.
      if (menu) setToast(false);
      const open =
        menu ||
        Array.from(document.querySelectorAll("[aria-modal='true'], [role='dialog'], [data-native-back-overlay]")).some(
          (el) => !el.closest("[data-yura-own]") && onScreen(el),
        );
      setSheetOpen(open);
    };
    const kick = () => {
      if (raf === null) raf = window.requestAnimationFrame(check);
    };
    const bodyObserver = new MutationObserver((records) => {
      if (records.every((r) => r.target instanceof Element && r.target.closest("[data-yura-own]"))) return;
      kick();
    });
    bodyObserver.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-modal", "role", "data-native-back-overlay", "hidden", "aria-hidden", "open", "data-state", "data-open"],
    });
    // 늘 붙어 있다가 밀려 들어오는 패널 — 움직임이 끝난 뒤 화면 안인지 다시 본다.
    document.addEventListener("transitionend", kick, true);
    document.addEventListener("animationend", kick, true);
    const rootObserver = new MutationObserver(kick);
    rootObserver.observe(root, { attributes: true, attributeFilter: ["data-shell-chrome", "data-shell-menu"] });
    check();
    return () => {
      bodyObserver.disconnect();
      rootObserver.disconnect();
      document.removeEventListener("transitionend", kick, true);
      document.removeEventListener("animationend", kick, true);
      if (raf !== null) window.cancelAnimationFrame(raf);
    };
  }, [surface]);

  // 쓰는 중 — 답장 칸이면 비켜 서고, 다른 입력칸이면 숨는다.
  useEffect(() => {
    const check = () => {
      const el = document.activeElement;
      if (!isTextField(el)) setTyping("none");
      else setTyping(el?.closest(".gm-composer") ? "composer" : "field");
    };
    const out = () => later(check, 0);
    document.addEventListener("focusin", check);
    document.addEventListener("focusout", out);
    return () => {
      document.removeEventListener("focusin", check);
      document.removeEventListener("focusout", out);
    };
  }, [later]);

  // 말을 걸 수 없는 동안(숨음 · 시트 · 쓰는 중 · 누르는 중)은 기록 · 줄 강조 · 다녀오기 · 읽어 주기 모두 하지 않고 미룬다.
  const fireRef = useRef<(event: YuraEvent) => void>(() => {});
  const ownerRef = useRef(owner);
  const snapshotRef = useRef<YuraSnapshot | null>(snapshot);
  // 사람 · 회사 · 한 장이 바뀌면 미뤄 둔 사건이 아직 맞는지 바로 다시 본다.
  useEffect(() => {
    ownerRef.current = owner;
    snapshotRef.current = snapshot;
    deferQueue.prune(owner, snapshot);
  }, [owner, snapshot]);
  const freqRef = useRef(prefs.freq);
  const blockedNow = yuraMustDefer({
    hiddenToday: prefs.hidden,
    scrollHidden,
    overlayOpen: sheetOpen,
    panelOpen,
    typing: typing !== "none",
    pressing: false,
  });
  const blockedRef = useRef(blockedNow);
  useEffect(() => {
    freqRef.current = prefs.freq;
    blockedRef.current = blockedNow;
  }, [prefs.freq, blockedNow]);
  const flushLater = useCallback(() => {
    if (!deferQueue.peek()) return;
    later(() => {
      const next = deferQueue.take(ownerRef.current, snapshotRef.current);
      if (next) fireRef.current(next);
    }, 300);
  }, [later]);
  // 다시 보이게 되면 미뤄 둔 사건을 그때.
  useEffect(() => {
    if (!blockedNow) flushLater();
  }, [blockedNow, flushLater]);
  useEffect(() => {
    const down = () => {
      touching.current = true;
    };
    const up = () => {
      touching.current = false;
      flushLater();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("pointerup", up, true);
    document.addEventListener("pointercancel", up, true);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("pointerup", up, true);
      document.removeEventListener("pointercancel", up, true);
    };
  }, [flushLater]);

  const fire = useCallback(
    (event: YuraEvent) => {
      if (blockedRef.current || touching.current || isTextField(document.activeElement)) {
        deferQueue.hold(event, owner);
        return;
      }
      const now = Date.now();
      if (!shouldShowBubble(event, { freq: freqRef.current, now, ledger, manage: snapshot.manage })) return;
      ledger.shown.add(event.id);
      ledger.lastAt = now;
      activeBubble = { event, until: now + YURA_MOTION.bubbleMs };
      setBubble(event);
      // 그 대화 줄이 화면에 보이면 그 높이까지 위아래로만 다녀온다.
      const row = event.conversationId
        ? document.querySelector<HTMLElement>(`.gm-row[href*="${event.conversationId}"], .gm-row[data-conv="${event.conversationId}"]`)
        : null;
      const rect = row?.getBoundingClientRect();
      if (row && rect && rect.top > 0 && rect.bottom < window.innerHeight) {
        row.dataset.yuraHint = "";
        moveTo(() => {
          setMotion("trip");
          setTripY(rect.top + rect.height / 2);
        });
        later(() => {
          delete row.dataset.yuraHint;
        }, YURA_MOTION.bubbleMs);
      }
    },
    [snapshot.manage, owner, moveTo, later],
  );
  useEffect(() => {
    fireRef.current = fire;
  }, [fire]);

  // 말풍선 끝 — 살아 있는 동안만 타이머 하나(재마운트로 이어 받은 것도 남은 시간만).
  useEffect(() => {
    if (!bubble) return;
    const left = Math.max(0, (activeBubble?.until ?? 0) - Date.now());
    const id = later(() => {
      activeBubble = null;
      setBubble(null);
      // 다녀오지 않았으면(줄이 안 보였거나 사용자가 옮김) 돌아올 것도 없다.
      if (tripRef.current === null) return;
      moveTo(() => {
        setMotion("trip");
        setTripY(null);
      });
    }, left);
    const list = timers.current;
    return () => {
      window.clearTimeout(id);
      list.delete(id);
    };
  }, [bubble, later, moveTo]);

  // 서버 한 장이 바뀌면 사건을 만든다 — 통과하는 첫 사건 하나만. 지난 한 장은 모듈에(화면 전환에도 이어짐).
  const ready = layout !== null;
  useEffect(() => {
    if (!ready) return;
    const prev = prevSnapshot?.owner === owner ? prevSnapshot.value : null;
    if (prev === snapshot) return;
    prevSnapshot = { owner, value: snapshot };
    const events = yuraEventsBetween(prev, snapshot);
    const now = Date.now();
    const next = events.find((event) => shouldShowBubble(event, { freq: freqRef.current, now, ledger, manage: snapshot.manage }));
    if (next) fireRef.current(next);
  }, [snapshot, ready, owner]);

  // ── 자리 계산 ── 집 = 사용자가 놓은 자리(문서 하나 동안만, 저장 안 함) · 없으면 오른쪽 아래 구석.
  const S = layout?.size ?? YURA_SIZE_WIDE;
  const area = layout?.area ?? null;
  const homePt = area ? yuraPointFromHome(area, home) : { x: 0, y: 0 };
  const side: YuraSide = home?.side ?? "right";
  const homeX = homePt.x;
  const homeY = area ? Math.max(area.minY, homePt.y - nudge) : 0;
  const retreat = typing === "composer";
  const zone = area && layout ? { x: Math.round((area.minX + area.maxX + S) / 2), y: layout.zoneY } : { x: 0, y: 0 };

  // 답장 쓰는 중이면 가까운 쪽 아래 구석으로 작게, 다녀오기면 그 줄 높이, 아니면 집(`yuraRestSpot`).
  const rest = area ? yuraRestSpot(area, home, { nudge, tripY, retreat }) : { x: 0, y: 0, scale: 1 };
  let x = rest.x;
  let y = rest.y;
  let scale = rest.scale;
  if (drag) {
    // 잡기 · 자석 바뀜 때의 자리 — 그 사이 움직임은 rAF 가 style 에 직접 쓴다.
    x = drag.x;
    y = drag.y;
  }
  if (vanish) {
    x = zone.x - S / 2;
    y = zone.y - S / 2;
    scale = 0.2;
  }
  const yfTransform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0) scale(${scale})`;
  // 끄는 동안 직접 쓴 transform 이 React 값과 어긋난 채 남지 않게 — 끌기 밖에선 늘 React 값으로 맞춘다.
  useLayoutEffect(() => {
    const el = yfRef.current;
    if (el && !live.current && el.style.transform !== yfTransform) el.style.transform = yfTransform;
  });

  const hidden =
    prefs.hidden || (!drag && !panelOpen && (scrollHidden || sheetOpen || typing === "field"));

  // 대시보드 패널을 닫으면(Esc · 닫기 단추) 초점이 <body> 로 떨어진다 — 패널을 연 판은 이미 닫혔으니, 그 판을 연 유라로 돌려준다.
  // 유라는 패널(role="dialog")이 사라진 뒤에야 다시 나타나므로, 나타난 다음에 준다. 그 사이 다른 곳을 눌렀으면 건드리지 않는다.
  const closeChat = useCallback(() => {
    chatRefocus.current = surface === "admin";
    yuraChatStore.close();
  }, [surface]);
  // 연 곳으로 돌려준다(`yuraChatRefocusTarget`): 사이드바 줄로 열었으면 그 줄(접힌 레일은 펼치지 않는다), 유라 판으로 열었으면 유라 버튼.
  // 유라를 오늘 숨긴 상태에서도 같다 — 기다리지 않고 줄로 가며 표시는 내린다.
  useEffect(() => {
    if (chatOpen || !chatRefocus.current) return;
    const target = yuraChatRefocusTarget({ hiddenNow: hidden, hiddenToday: prefs.hidden, origin: yuraChatStore.origin() });
    if (target === "wait") return;
    chatRefocus.current = false;
    const focused = document.activeElement;
    if (focused && focused !== document.body) return;
    if (target === "entry") focusYuraChatEntry();
    else yfRef.current?.querySelector<HTMLElement>(".yf__btn")?.focus({ preventScroll: true });
  }, [chatOpen, hidden, prefs.hidden]);

  const face: YuraState = drag
    ? grabbing
      ? GRAB_FACE
      : DRAG_FACE
    : retreat
      ? "aside"
      : bubble
        ? EVENT_FACE[bubble.kind]
        : convo.active
          ? convo.status
          : "idle";

  // 상태가 바뀐 뒤 몇 초만 둥실 — 가만히 있을 땐 멈춘다(다듬기 ①).
  const lastFace = useRef(face);
  useEffect(() => {
    if (lastFace.current === face) return;
    lastFace.current = face;
    setAwake(true);
    const t = window.setTimeout(() => setAwake(false), YURA_MOTION.awakeMs);
    return () => window.clearTimeout(t);
  }, [face]);

  // 처음 자리(구석)에서만 — 밑에 글자 · 배지가 있으면 살짝 위로 비켜 선다(다듬기 ③). 사용자가 놓은 자리는 그대로 둔다.
  // 스크롤이 멈추거나 자리가 바뀐 뒤 한 번 본다.
  const atHome = !drag && !retreat && tripY === null && !vanish && !hidden && home === null;
  const homeKey = `${homePt.x}:${homePt.y}:${S}`;
  useEffect(() => {
    if (!atHome || !area) return;
    const t = window.setTimeout(() => {
      const baseY = homePt.y;
      // 반 칸씩 세 번까지 올려 보고 빈 곳이 있으면 거기, 없으면 집 그대로(멀리 떠나지 않는다).
      let next = 0;
      if (coversContent({ x: homeX, y: baseY, size: S })) {
        for (const k of [0.45, 0.9, 1.35]) {
          const step = Math.round(S * k);
          if (baseY - step < area.minY) break;
          if (!coversContent({ x: homeX, y: baseY - step, size: S })) {
            next = step;
            break;
          }
        }
      }
      setNudge((cur) => (cur === next ? cur : next));
    }, YURA_MOTION.layoutDebounceMs * 2);
    return () => window.clearTimeout(t);
    // homeKey 가 자리를, scrollHidden 이 스크롤 멈춤을 대신한다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atHome, homeKey, scrollHidden, layout]);

  // 홈 화면 빠른 실행 줄이 유라 자리만큼 비켜 두게 — 보이고 아래쪽에 있을 때만 html 에 쪽을 적는다.
  // 구석 가까이(가로 · 세로 모두 유라 한 칸 안)일 때만 — 다른 곳에 놓았으면 빈 칸을 두지 않는다.
  const nearCorner = home === null || (home.anchor === "bottom" && home.inset < S && home.lift < S);
  const floatSide = !prefs.hidden && nearCorner ? side : null;
  useEffect(() => {
    const root = document.documentElement;
    const token = ++floatAttrToken;
    if (floatSide) root.dataset.yuraFloat = floatSide;
    else delete root.dataset.yuraFloat;
    return () => {
      // 화면 전환(셸 재마운트) 사이에 빈 칸이 흔들리지 않게 — 새 셸이 다시 적지 않았을 때만 지운다.
      window.setTimeout(() => {
        if (floatAttrToken === token) delete root.dataset.yuraFloat;
      }, 400);
    };
  }, [floatSide]);

  // 말풍선 크기 — 그린 뒤 재서(칠하기 전) 유라 둘레 자리를 고른다. 재기 전 한 번은 안 보이게.
  const bubbleShown = Boolean(bubble && !hidden && !drag && !panelOpen && typing === "none");
  const bubbleKey = bubble ? `${bubble.id}:${layout?.vw ?? 0}` : "";
  useLayoutEffect(() => {
    const el = bubbleRef.current;
    if (!el) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    setBubbleBox((cur) => (cur && cur.key === bubbleKey && cur.w === w && cur.h === h ? cur : { key: bubbleKey, w, h }));
  }, [bubbleKey, bubbleShown]);

  if (!layout || !area) return null;

  // ── 끌기 ── 놓은 자리에 그대로(칸 밖으로 걸쳤으면 짧게 안으로). 던지기 · 옆 붙기 없음.
  const dropAt = (px: number, py: number) => {
    const next = yuraHomeFromPoint(area, { x: px, y: py });
    const to = yuraPointFromHome(area, next);
    // 칸 안에 놓았으면 움직일 게 없다 — transitionend 가 안 오니 바로 「집」.
    const still = Math.round(to.x) === Math.round(px) && Math.round(to.y) === Math.round(py);
    const apply = () => {
      // 놓은 자리가 이긴다 — 다녀오기 중이었어도 줄 높이로 다시 끌려가지 않게(말풍선은 새 자리 기준으로 다시 붙는다).
      setTripY(null);
      setNudge(0);
      setYuraHome(homeOwner, next);
    };
    if (reduced && !still) {
      // 움직임 줄이기 — 칸 안으로 날지 않고 사라졌다 나타나기.
      moveTo(() => {
        setMotion("home");
        apply();
      });
      return;
    }
    setMotion(reduced || still ? "home" : "settle");
    apply();
  };

  const goHome = (next: typeof home) => {
    setPanelOpen(false);
    moveTo(() => {
      setMotion("home");
      setTripY(null);
      setNudge(0);
      setYuraHome(homeOwner, next);
    });
  };

  // 화살표 키로 옮기기(끌기 대신) — 16px, Shift 면 64px. 칸 안으로.
  const onKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    // 끈 뒤 click 이 안 온 경우 — 다음 키 입력(Enter · Space)이 먹히지 않게.
    suppressClick.current = false;
    const unit = event.shiftKey ? 64 : 16;
    const step: Record<string, [number, number]> = {
      ArrowLeft: [-unit, 0],
      ArrowRight: [unit, 0],
      ArrowUp: [0, -unit],
      ArrowDown: [0, unit],
    };
    const d = step[event.key];
    if (!d || drag || event.altKey || event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    setPanelOpen(false);
    const next = stepYuraHome(area, yuraHomeFromPoint(area, { x: homeX, y: homeY }), d[0], d[1]);
    // 키 이동은 자주 누르는 조작이라 움직임 없이 바로(움직임 줄이기와 상관없이) — 다음 프레임에 「집」으로 되돌린다.
    setMotion("none");
    later(() => setMotion("home"), 32);
    setTripY(null);
    setNudge(0);
    setYuraHome(homeOwner, next);
  };

  // 끄는 동안 — 상태를 거치지 않고 한 프레임에 한 번 style 에 직접.
  const paintDrag = () => {
    frame.current = null;
    const d = live.current;
    const el = yfRef.current;
    if (!d || !el) return;
    el.style.transform = `translate3d(${Math.round(d.x)}px, ${Math.round(d.y)}px, 0) scale(1)`;
    const body = bodyRef.current;
    if (body) {
      body.style.transform = `rotate(${d.rot}deg) scale(${d.sx}, ${d.sy}) rotate(${-d.rot}deg)`;
      body.style.setProperty("--yf-dx", `${d.dx}px`);
    }
  };
  const resetBody = () => {
    if (frame.current !== null) window.cancelAnimationFrame(frame.current);
    frame.current = null;
    const body = bodyRef.current;
    if (body) {
      body.style.transform = "";
      body.style.removeProperty("--yf-dx");
    }
    // 끄는 동안 직접 쓴 자리를 지운다 — 바로 뒤 렌더의 layout effect 가 React 값으로 다시 쓴다.
    if (yfRef.current) yfRef.current.style.transform = "";
  };

  const grab = (clientX: number, clientY: number, at: number) => {
    haptic("light");
    setGrabbing(true);
    later(() => setGrabbing(false), YURA_MOTION.grabFaceMs);
    setPanelOpen(false);
    setDrag({ x, y, ox: clientX - x, oy: clientY - y, magnet: false });
    live.current = { x, y, sx: 1, sy: 1, rot: 0, dx: 0, magnet: false };
    samples.current = [{ t: at, x: clientX, y: clientY }];
  };

  const onPointerDown = (event: ReactPointerEvent<HTMLButtonElement>) => {
    // 두 번째 손가락 · 이미 누르는 중이면 무시 — 끄는 도중 다른 손가락이 끼어들지 않게.
    if (press.current || !event.isPrimary || event.button !== 0) return;
    // 끈 뒤 브라우저가 click 을 안 보내는 경우가 있어(마우스) — 막기 표시는 다음 누름에서 늘 푼다.
    suppressClick.current = false;
    const touch = event.pointerType !== "mouse";
    event.currentTarget.setPointerCapture(event.pointerId);
    const p = { id: event.pointerId, x: event.clientX, y: event.clientY, touch, timer: null as number | null, moved: false };
    const at = event.timeStamp;
    if (touch)
      p.timer = window.setTimeout(() => {
        p.timer = null;
        grab(p.x, p.y, at + YURA_MOTION.longPressMs);
      }, YURA_MOTION.longPressMs);
    press.current = p;
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const p = press.current;
    if (!p || p.id !== event.pointerId) return;
    const dist = Math.hypot(event.clientX - p.x, event.clientY - p.y);
    if (!drag) {
      if (p.touch) {
        // 꾹 누르기 전에 움직이면 끌기가 아니다(살짝 흔들림은 봐준다).
        if (dist > YURA_MOTION.pressSlopPx && p.timer !== null) {
          window.clearTimeout(p.timer);
          p.timer = null;
          p.moved = true;
        }
        return;
      }
      // 누른 점 기준으로 잡아야 커서와 유라 사이가 벌어지지 않는다.
      if (dist > YURA_MOTION.mouseDragPx) grab(p.x, p.y, event.timeStamp);
      return;
    }
    const now = event.timeStamp;
    samples.current.push({ t: now, x: event.clientX, y: event.clientY });
    samples.current = samples.current.filter((s) => now - s.t < 100);
    const first = samples.current[0];
    const dt = Math.max(16, now - first.t);
    const vx = (event.clientX - first.x) / dt;
    const vy = (event.clientY - first.y) / dt;
    // 움직임 줄이기 — 늘어나기 · 기울기 없이 자리만.
    const speed = reduced ? 0 : Math.min(Math.hypot(vx, vy), 2.5);
    const stretch = Math.min(speed * 0.08, 0.16);
    const nx = event.clientX - drag.ox;
    const ny = event.clientY - drag.oy;
    const wasMagnet = live.current?.magnet ?? false;
    const magnet = inYuraHideZone({ x: event.clientX, y: event.clientY }, zone, wasMagnet, S);
    live.current = {
      x: nx,
      y: ny,
      magnet,
      sx: 1 + stretch,
      sy: 1 - stretch * 0.7,
      rot: speed > 0.05 ? (Math.atan2(vy, vx) * 180) / Math.PI : 0,
      dx: reduced ? 0 : Math.max(-6, Math.min(6, -vx * 6)),
    };
    if (magnet !== wasMagnet) {
      if (magnet) haptic("light");
      // 자석 칸 표시만 상태로(드묾) — 그때의 자리를 같이 넣어 다시 그려도 튀지 않게.
      setDrag({ ...drag, x: nx, y: ny, magnet });
    }
    if (frame.current === null) frame.current = window.requestAnimationFrame(paintDrag);
  };

  const hideToday = () => {
    setYuraFloatPrefs({ hiddenUntil: endOfLocalDay() });
    setToast(true);
    later(() => setToast(false), YURA_MOTION.undoToastMs);
  };

  const endPress = (event: ReactPointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const p = press.current;
    if (!p || p.id !== event.pointerId) return;
    if (p.timer !== null) window.clearTimeout(p.timer);
    press.current = null;
    if (!drag) {
      if (p.moved) suppressClick.current = true;
      return;
    }
    suppressClick.current = true;
    const last = live.current ?? { x: drag.x, y: drag.y, magnet: drag.magnet };
    live.current = null;
    resetBody();
    if (last.magnet && !cancelled && reduced) {
      // 움직임 줄이기 — 작아지며 빨려 들지 않고 그 자리에서 옅게 사라진다.
      setDrag(null);
      hideToday();
      return;
    }
    if (last.magnet && !cancelled) {
      setVanish(true);
      setDrag(null);
      later(() => {
        setVanish(false);
        hideToday();
      }, 220);
      return;
    }
    setDrag(null);
    dropAt(last.x, last.y);
  };

  const onClick = () => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    haptic("light");
    setPanelOpen((open) => !open);
  };


  const awaiting = snapshot.awaiting;
  const sentence = yuraPanelSentence(copy, awaiting);
  const bubbleMeasured = bubbleBox !== null && bubbleBox.key === bubbleKey;
  const bubbleAt = bubbleMeasured
    ? placeNearYura({ x, y, size: S }, bubbleBox, { vw: layout.vw, vh: layout.vh })
    : null;

  const layer = (
    <div data-yura-own="" className="yf-layer" data-surface={surface} style={yuraMotionVars()}>
      {/* 끄는 동안만 — 아래 가운데 「숨기기」 동그라미 */}
      <div
        className="yf-zone"
        data-on={drag ? "" : undefined}
        data-magnet={drag?.magnet ? "" : undefined}
        style={{ left: zone.x, top: zone.y, "--yf-zone-r": `${yuraHideZoneR(S)}px` } as CSSProperties}
        aria-hidden="true"
      >
        <span className="yf-zone__dot">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3l18 18" />
            <path d="M10.6 5.1A9.8 9.8 0 0 1 12 5c5 0 9 4.5 10 7-.4 1-1.2 2.3-2.4 3.5M6.2 6.2C4.2 7.6 2.7 9.6 2 12c1 2.5 5 7 10 7 1.9 0 3.6-.6 5.1-1.5" />
          </svg>
        </span>
        <span className="yf-zone__lbl">{f.hideZone}</span>
      </div>

      <div
        ref={yfRef}
        className="yf"
        data-motion={drag ? "drag" : motion}
        data-hidden={hidden ? "" : undefined}
        data-fading={fading ? "" : undefined}
        data-drag={drag ? "" : undefined}
        data-awake={awake || drag ? "" : undefined}
        data-side={side}
        inert={hidden}
        style={{ transform: yfTransform, width: S, height: S, "--yf-s": `${S}px` } as CSSProperties}
        onTransitionEnd={(event) => {
          if (event.propertyName === "transform" && event.target === event.currentTarget) setMotion("home");
        }}
      >
        <button
          type="button"
          className="yf__btn"
          data-swipe-back="off"
          data-press="off"
          aria-label={`${f.open} · ${bubble ? bubbleText(bubble, gm) : sentence}`}
          aria-haspopup="dialog"
          aria-expanded={panelOpen}
          aria-describedby="yf-hint"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(e) => endPress(e, false)}
          onPointerCancel={(e) => endPress(e, true)}
          onLostPointerCapture={(e) => endPress(e, true)}
          onClick={onClick}
          onKeyDown={onKeyDown}
          onContextMenu={(e) => e.preventDefault()}
        >
          <span className="yf__float">
            <span ref={bodyRef} className="yf__body">
              <Yura state={face} size={S} />
            </span>
          </span>
        </button>
        <span id="yf-hint" className="yf-sr">
          {`${surface === "admin" ? f.dragHintMouse : f.dragHint} ${f.keyHint}`}
        </span>

        {bubble && bubbleShown ? (
          <Link
            ref={bubbleRef}
            href={bubble.conversationId ? convHref(bubble.conversationId) : messagesHref}
            className="yf-bubble"
            data-v={bubbleAt?.vertical ?? "above"}
            data-measuring={bubbleAt ? undefined : ""}
            style={
              bubbleAt
                ? ({
                    // .yf 안 좌표 — 유라가 다녀오기로 움직여도 같이 따라간다.
                    left: bubbleAt.left - x,
                    top: bubbleAt.top - y,
                    "--yf-tail": `${bubbleAt.tailX}px`,
                    "--yf-tail-y": `${bubbleAt.tailY}px`,
                    transformOrigin: bubbleOrigin(bubbleAt),
                  } as CSSProperties)
                : undefined
            }
            onClick={() => setBubble(null)}
          >
            {bubbleText(bubble, gm)}
          </Link>
        ) : null}
      </div>

      {/* 화면 읽기 — 말풍선 글을 한 번 읽어 준다(막지 않음). */}
      <div className="yf-sr" aria-live="polite" role="status">
        {bubble ? bubbleText(bubble, gm) : ""}
      </div>

      {toast ? (
        <div ref={toastRef} className="yf-toast" role="status">
          <span>{f.hiddenToast}</span>
          <button
            type="button"
            onClick={() => {
              showYuraAgain();
              setToast(false);
            }}
          >
            {f.undo}
          </button>
        </div>
      ) : null}
    </div>
  );

  const panelProps: FloatPanelBodyProps = {
    copy,
    awaiting,
    manage: snapshot.manage && surface === "admin",
    sentence,
    messagesHref,
    atCorner: home === null || isSameYuraSpot(area, home, null),
    atLeftCorner: isSameYuraSpot(area, home, YURA_HOME_BOTTOM_LEFT),
    onResetHome: () => goHome(null),
    onLeftCorner: () => goHome(YURA_HOME_BOTTOM_LEFT),
    onAsk: yuraChatEntryVisible(snapshot)
      ? () => {
          setPanelOpen(false);
          yuraChatStore.open(owner, "yura");
        }
      : undefined,
    onHideToday: () => {
      setPanelOpen(false);
      hideToday();
    },
  };

  return (
    <>
      {createPortal(layer, document.body)}
      {panelOpen ? (
        surface === "mobile" ? (
          <YuraFloatPanelSheet label={f.panelLabel} onClose={() => setPanelOpen(false)} {...panelProps} />
        ) : (
          <FloatPopover anchor={{ x, y, size: S }} label={f.panelLabel} onClose={() => setPanelOpen(false)}>
            <FloatPanelBody {...panelProps} />
          </FloatPopover>
        )
      ) : null}
      {chatOpen ? <YuraChatHost surface={surface} manage={snapshot.manage} onClose={closeChat} /> : null}
    </>
  );
}

// ── 판(대화 밖) ────────────────────────────────────────────────────────────

function FloatPopover({
  anchor,
  label,
  onClose,
  children,
}: {
  anchor: { x: number; y: number; size: number };
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const el = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    el?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeRef.current();
    };
    const onDown = (event: PointerEvent) => {
      const target = event.target as Element | null;
      if (!el || el.contains(target) || target?.closest(".yf__btn")) return;
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
      if (opener?.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);
  // 판 원래 높이 — 칠하기 전에 재서 자리를 고르고(위/아래에 다 안 들어가면 유라 옆으로), 내용이 바뀌면 다시 잰다.
  const [natural, setNatural] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const read = () => setNatural(el.scrollHeight);
    read();
    const ro = new ResizeObserver(read);
    ro.observe(el);
    Array.from(el.children).forEach((child) => ro.observe(child));
    const mo = new MutationObserver(read);
    mo.observe(el, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  const vw = window.innerWidth;
  // 판은 760 까지만 — 자리도 그 높이로 골라야 위쪽에 틈이 생기지 않는다.
  const at = placeYuraPanel(anchor, { w: 360, h: Math.min(natural, 760) }, { vw, vh: window.innerHeight, margin: 12, gap: 10 });
  const style: CSSProperties = {
    left: at.left,
    top: at.top,
    width: Math.min(360, vw - 24),
    maxHeight: Math.min(760, at.maxHeight),
    transformOrigin: at.origin,
    ...yuraMotionVars(),
  };
  return createPortal(
    <div ref={ref} data-yura-own="" className="yfp yfp--pop" role="dialog" aria-label={label} tabIndex={-1} style={style}>
      {children}
    </div>,
    document.body,
  );
}

function Seg<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <div
      className="yfp-seg"
      role="radiogroup"
      aria-label={label}
      onKeyDown={(event) => {
        // 라디오 묶음 키보드: 화살표로 옮기며 고름(WAI-ARIA), 탭 멈춤은 고른 것 하나.
        const step = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
        if (!step) return;
        event.preventDefault();
        const at = options.findIndex((option) => option.value === value);
        const next = options[(at + step + options.length) % options.length];
        onChange(next.value);
        const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>("[role='radio']");
        buttons[(at + step + options.length) % options.length]?.focus();
      }}
    >
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          tabIndex={value === option.value ? 0 : -1}
          className="yfp-seg__opt"
          onClick={() => {
            haptic("light");
            onChange(option.value);
          }}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * 유라 판 — 지금 있는 데이터 줄만: 답을 기다리는 손님 · (관리자) AI 설정 · 유라 설정.
 * 「유라가 넘긴 대화」(묶음 C `ai_handoffs`) · 「초안 준비됨」(자동 초안) · 「이번 달 사용량」(묶음 H)은 데이터가 생기면 이 자리에 더한다.
 */
type FloatPanelBodyProps = {
  copy: YuraCopy;
  awaiting: number | null;
  manage: boolean;
  sentence: string;
  messagesHref: string;
  /** 처음 자리(오른쪽 아래)에 있나 — 아닐 때만 「처음 자리로」. */
  atCorner: boolean;
  /** 이미 왼쪽 아래인가 — 아닐 때만 「왼쪽 아래로」. */
  atLeftCorner: boolean;
  onResetHome: () => void;
  onLeftCorner: () => void;
  /** 「유라에게 묻기」 화면을 연다(이 판은 닫힌다). 물을 수 없는 사람(운영자 지원 보기 — 서버 한 장 `chat:false`)은 없음 = 줄도 없다. */
  onAsk?: () => void;
  onHideToday: () => void;
};

/** 판 머리의 한 문장 — 기다리는 손님이 있으면 그 수, 없으면 조용하다는 말. */
export function yuraPanelSentence(copy: YuraCopy, awaiting: number | null): string {
  return awaiting && awaiting > 0 ? fill(copy.float.headBusy, { n: awaiting }) : copy.float.headQuiet;
}

/**
 * 모바일의 유라 판(공용 바텀 시트) — 떠 있는 유라(웹 화면)와 직원 앱 동반 화면(`yura-float-companion` — 네이티브 화면 위의 유라를
 * 눌렀을 때)이 같이 쓴다. 판 내용을 두 벌로 만들지 않는다.
 */
export function YuraFloatPanelSheet({
  label,
  onClose,
  sentence,
  ...body
}: { label: string; onClose: () => void; sentence?: string } & Omit<FloatPanelBodyProps, "sentence">) {
  return (
    <BottomSheet onClose={onClose} ariaLabel={label} className="yf-sheet">
      <div data-yura-own="" className="yfp yfp--sheet">
        <FloatPanelBody {...body} sentence={sentence ?? yuraPanelSentence(body.copy, body.awaiting)} />
      </div>
    </BottomSheet>
  );
}

function FloatPanelBody({
  copy,
  awaiting,
  manage,
  sentence,
  messagesHref,
  atCorner,
  atLeftCorner,
  onResetHome,
  onLeftCorner,
  onAsk,
  onHideToday,
}: FloatPanelBodyProps) {
  const f = copy.float;
  // 묻기 화면의 문구는 따로 둔 사전에 있다(yura-chat-i18n) — 화면 언어는 서버가 <html lang> 에 적어 둔다.
  const askLabel = yuraChatDictionary[yuraChatLocale(typeof document === "undefined" ? null : document.documentElement.lang)].entry;
  const prefs = useYuraFloatPrefs();
  const freqHint: Record<YuraFreq, string> = {
    often: f.freqOftenHint,
    important: f.freqImportantHint,
    never: f.freqNeverHint,
  };
  return (
    <>
      <div className="yfp-head">
        <Yura state={awaiting && awaiting > 0 ? "alert" : "idle"} size={56} />
        <div className="yfp-head__txt">
          <span className="yfp-name">{copy.name}</span>
          <b>{sentence}</b>
        </div>
      </div>

      {onAsk ? (
        <button type="button" className="yfp-ask" onClick={onAsk}>
          <span>{askLabel}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </button>
      ) : null}

      {awaiting !== null ? (
        awaiting > 0 ? (
          <Link href={messagesHref} className="yfp-await">
            <span>{fill(f.awaiting, { n: awaiting })}</span>
            <span className="yfp-go">
              {f.go}
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="m9 6 6 6-6 6" />
              </svg>
            </span>
          </Link>
        ) : (
          <p className="yfp-await" data-none="">
            {f.awaitingNone}
          </p>
        )
      ) : null}

      {manage ? (
        <Link className="yfp-link" href="/admin/messages?tab=settings">
          <span>{copy.settings}</span>
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m9 6 6 6-6 6" />
          </svg>
        </Link>
      ) : null}

      <section className="yfp-sec">
        <h3 className="yfp-h">{f.settingsTitle}</h3>
        <div className="yfp-set">
          <span className="yfp-set__lbl">{f.freqTitle}</span>
          <Seg
            label={f.freqTitle}
            value={prefs.freq}
            onChange={(freq) => setYuraFloatPrefs({ freq })}
            options={[
              { value: "often", label: f.freqOften },
              { value: "important", label: f.freqImportant },
              { value: "never", label: f.freqNever },
            ]}
          />
          <p className="yfp-hint">{freqHint[prefs.freq]}</p>
        </div>
        <div className="yfp-acts">
          {atCorner ? null : (
            <button type="button" className="yfp-hide" onClick={onResetHome}>
              {f.resetSpot}
            </button>
          )}
          {atLeftCorner ? null : (
            <button type="button" className="yfp-hide" onClick={onLeftCorner}>
              {f.toLeftCorner}
            </button>
          )}
          <button type="button" className="yfp-hide" onClick={onHideToday}>
            {f.hideToday}
          </button>
        </div>
      </section>
    </>
  );
}
