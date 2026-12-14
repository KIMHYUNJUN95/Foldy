/**
 * 유라 움직임 · 시간 값 — **한 곳**. CSS 는 이 값을 떠 있는 층의 CSS 변수(`yuraMotionVars`)로 받아 쓴다.
 * 값을 바꿀 때는 여기만 고친다.
 */

import type { CSSProperties } from "react";

export const YURA_MOTION = {
  /** 폰 · 태블릿에서 끌기 시작 꾹 누르기. */
  longPressMs: 250,
  /** 꾹 누르기 전 손 떨림 허용(px). */
  pressSlopPx: 10,
  /** PC 마우스 — 이만큼 움직이면 끌기. */
  mouseDragPx: 4,
  /** 말풍선이 떠 있는 시간. */
  bubbleMs: 6000,
  /** 말풍선 사이 최소 간격. */
  bubbleGapMs: 90_000,
  /** 「오늘은 숨기기」 되돌리기 토스트. */
  undoToastMs: 5000,
  /** 상태가 바뀐 뒤 둥실 떠 있는 시간 — 가만히 있을 땐 멈춘다(다듬기 ①). */
  awakeMs: 4000,
  /** 「놀람」 표정을 잡은 직후 보여 주는 시간. */
  grabFaceMs: 320,
  /** 아래로 스크롤 멈춘 뒤 돌아오는 시간(모바일만). */
  scrollReturnMs: 800,
  /** 움직임 줄이기 — 사라졌다 나타나기. */
  fadeMs: 160,
  /** 화면 크기 · DOM 변화 묶음. */
  layoutDebounceMs: 120,
  /** 서버 한 장을 다시 읽는 간격 · 다시 쓰는 기간. */
  pollMs: 60_000,
  staleMs: 30_000,
  /** 집 · 다녀오기 · 놓은 뒤 칸 안으로 들어오기 시간(ms)과 곡선. */
  homeMs: 420,
  tripMs: 380,
  settleMs: 200,
  /** 말풍선 등장(투명도 + 0.95→1). */
  bubbleInMs: 180,
  easeOut: "cubic-bezier(0.23, 1, 0.32, 1)",
  easeSpring: "cubic-bezier(0.3, 1.35, 0.5, 1)",
  easeJelly: "cubic-bezier(0.3, 1.5, 0.5, 1)",
} as const;

/** 떠 있는 층에 거는 CSS 변수 — CSS 는 숫자를 따로 적지 않는다. */
export function yuraMotionVars(): CSSProperties {
  const m = YURA_MOTION;
  return {
    "--yf-home": `${m.homeMs}ms`,
    "--yf-trip": `${m.tripMs}ms`,
    "--yf-settle": `${m.settleMs}ms`,
    "--yf-bubble-in": `${m.bubbleInMs}ms`,
    "--yf-fade": `${m.fadeMs}ms`,
    "--yf-ease": m.easeOut,
    "--yf-spring": m.easeSpring,
    "--yf-jelly": m.easeJelly,
  } as CSSProperties;
}
