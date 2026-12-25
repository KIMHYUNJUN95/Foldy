// 메뉴 · 시트의 여닫기 판정과 치수 — 웹(src/components/shell/reveal.css · use-drawer-drag-close.ts · use-sheet-drag-dismiss.ts ·
// src/lib/panel-motion.ts)과 같은 값. 순수 함수만 둔다(그리기는 shell/Reveal.tsx · shell/Sheet.tsx).

export type Bezier = readonly [number, number, number, number];
export type Motion = { duration: number; bezier: Bezier };

/** 웹 `--ease-panel`. */
export const EASE_PANEL: Bezier = [0.25, 0.48, 0.3, 1];
export const MENU_OPEN_MS = 420;
export const MENU_CLOSE_MS = 400;
export const SHEET_OPEN_MS = 480;
export const SHEET_CLOSE_MS = 420;

/** 끌기로 보기 시작하는 거리 · 튕김으로 보는 거리와 속도(px/ms). */
const SLOP = 8;
const FLICK_MIN_DISTANCE = 16;
const FLICK = 0.4;
/** 손을 멈춘 채 놓으면 속도는 없다. */
export const STILL_MS = 100;

export type RevealShape = { width: number; scale: number; shade: number };

/** 메뉴 폭 · 본문이 줄어드는 정도 · 막의 진하기. */
export function revealShape(windowWidth: number): RevealShape {
  if (windowWidth >= 600) return { width: 306, scale: 0.04, shade: 0.23 };
  return { width: Math.min(windowWidth * 0.79, 306), scale: 0.07, shade: 0.3 };
}

/** 가로 끌기인가 — 아직 모름 · 잡는다 · 세로거나 반대쪽이라 놓아준다. */
export function dragIntent(open: boolean, dx: number, dy: number): 'wait' | 'drag' | 'cancel' {
  if (Math.abs(dx) < SLOP && Math.abs(dy) < SLOP) return 'wait';
  if ((open ? dx >= 0 : dx <= 0) || Math.abs(dx) <= Math.abs(dy) * 1.2) return 'cancel';
  return 'drag';
}

/** 놓는 자리에서 목적지까지 — 손의 속도를 이어받아 끝난다(`panelMotion`). */
export function panelMotion(distance: number, velocity: number, duration: number): Motion {
  const remaining = Math.max(1, distance);
  const speed = Math.max(0, velocity);
  const time = Math.round(
    Math.min(duration, Math.max(150, Math.min(175 + remaining * 0.85, speed > 0 ? (2.4 * remaining) / speed : duration))),
  );
  const slope = Math.min(3, (speed * time) / remaining);
  return { duration: time, bezier: [0.28, 0.28 * slope, 0.38, 1] };
}

export type Release = {
  /** 끌기 시작할 때 열려 있었나. */
  open: boolean;
  width: number;
  /** 끌기 시작할 때 본문의 왼쪽(움직이던 중에 잡으면 0 과 폭 사이). */
  origin: number;
  /** 손가락이 움직인 거리(오른쪽이 +) · 가던 쪽으로 가장 멀리 간 거리. */
  offset: number;
  peak: number;
  /** px/ms, 오른쪽이 +. */
  velocity: number;
};

/** 메뉴를 놓았다 — 바꿀지, 어디로 얼마 동안 갈지. */
export function menuRelease({ open, width, origin, offset, peak, velocity }: Release): { commit: boolean; open: boolean; motion: Motion } {
  const direction = open ? -1 : 1;
  const travel = offset * direction;
  const reversed = peak - travel >= FLICK_MIN_DISTANCE && velocity * direction <= -FLICK;
  const remaining = open ? origin : width - origin;
  const reachedEdge = travel >= FLICK_MIN_DISTANCE && travel >= remaining - 1;
  const flick = travel >= FLICK_MIN_DISTANCE && velocity * direction >= FLICK;
  const commit = !reversed && (travel >= width * 0.3 || reachedEdge || flick);
  const next = commit ? !open : open;
  const x = Math.min(width, Math.max(0, origin + offset));
  return {
    commit,
    open: next,
    motion: panelMotion(next ? width - x : x, next ? velocity : -velocity, next ? MENU_OPEN_MS : MENU_CLOSE_MS),
  };
}

/** 시트를 끌어내리다 놓았다 — 닫을지, 얼마 동안 움직일지. 거리 · 속도는 아래쪽이 +. */
export function sheetRelease(offset: number, velocity: number, height: number): { dismiss: boolean; motion: Motion } {
  const far = offset >= Math.max(80, height * 0.25) || (offset >= FLICK_MIN_DISTANCE && velocity >= 0.5);
  const dismiss = far && velocity > -0.5;
  return { dismiss, motion: panelMotion(dismiss ? height - offset : offset, dismiss ? velocity : -velocity, SHEET_CLOSE_MS) };
}

export type HandleArea = { left: number; right: number; top: number; bottom: number };

/**
 * 끌어서 여는 손잡이(햄버거)의 자리. 폰의 웹 화면은 햄버거를 웹이 그리므로 앱이 그 자리의 손짓만 지켜본다(누르기는 웹으로 그대로 간다).
 * 화면 왼쪽 끝은 비운다 — iOS 웹 화면의 뒤로 손짓 · Android 의 뒤로 손짓 자리다.
 */
export function handleArea(kind: 'web' | 'native' | 'rail', topInset: number, leftInset = 0): HandleArea {
  if (kind === 'rail') {
    const top = Math.max(14, topInset);
    return { left: leftInset + 15, right: leftInset + 63, top, bottom: top + 44 };
  }
  const left = kind === 'native' ? 6 : 24;
  return { left: leftInset + left, right: leftInset + (kind === 'native' ? 54 : 64), top: topInset, bottom: topInset + 64 };
}

export function inArea(area: HandleArea, x: number, y: number): boolean {
  return x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
}
