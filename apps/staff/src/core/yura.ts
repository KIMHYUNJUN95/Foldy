// 네이티브 화면 위에 떠 있는 유라(AI 비서)의 판정 — docs/planning/23a-rn-r2-design.md §7-29.
// 보일지는 서버 한 장(`/api/yura/snapshot`)이 정하고, 동반 웹 화면이 그 결과만 알려 준다(`yura` 신호 — 손님 정보 없음).
// 크기 · 여백 · 자리 계산은 웹 모델(src/components/ai/yura-float-model.ts)과 같다 — 시험이 두 쪽을 나란히 돌려 본다.
import { STAFF_APP_YURA_OPEN_EVENT, STAFF_APP_YURA_SHOW_EVENT } from './contract.ts';

export type YuraSignal = { visible: boolean; hidden: boolean; alert: boolean };
/** 신호를 받기 전 · 볼 수 없는 사람 · 회사 AI 꺼짐 · 옛 웹(신호 없음). */
export const NO_YURA: YuraSignal = Object.freeze({ visible: false, hidden: false, alert: false });

/** 동반 화면의 `yura` 신호를 받는다. 같으면 같은 객체(다시 그리지 않게), 안 보이면 나머지 값을 남기지 않는다. */
export function yuraSignal(current: YuraSignal, message: { visible: boolean; hidden: boolean; alert?: boolean }): YuraSignal {
  if (!message.visible) return NO_YURA;
  const next = { visible: true, hidden: message.hidden, alert: message.alert === true };
  return current.visible === next.visible && current.hidden === next.hidden && current.alert === next.alert ? current : next;
}

export const YURA_SIZE_PHONE = 72;
export const YURA_SIZE_WIDE = 88;
/** 꾹 눌러 옮기기까지(ms) · 「오늘은 숨기기」 되돌리기 알림이 떠 있는 시간(ms) — 웹과 같다. */
export const YURA_HOLD_MS = 250;
export const YURA_UNDO_MS = 5000;

/** 폭 · 높이가 모두 600 이상이면 88, 아니면 72. */
export function yuraSize(width: number, height: number): number {
  return width >= 600 && height >= 600 ? YURA_SIZE_WIDE : YURA_SIZE_PHONE;
}

/** 사용자가 놓아 둔 자리 — 가까운 가로 끝 · 세로 끝에서 떨어진 거리. null = 처음 자리(오른쪽 아래). 앱을 켜 둔 동안만 기억한다. */
export type YuraHome = { side: 'left' | 'right'; inset: number; anchor: 'top' | 'bottom'; lift: number };
/** 유라 창의 「왼쪽 아래로」. */
export const YURA_HOME_LEFT: YuraHome = { side: 'left', inset: 0, anchor: 'bottom', lift: 0 };

/** 유라 상자(왼쪽 위 점)가 놓일 수 있는 칸. */
export type YuraBox = { minX: number; maxX: number; minY: number; maxY: number; size: number };

type Insets = { top: number; bottom: number; left: number; right: number };

/**
 * 지금 화면의 칸. `navWidth` = 앱 레일 · 사이드바 폭(없으면 0), `tabBar` = 하단 탭 바 높이(안전 영역 포함, 없으면 0).
 * `taken` = 화면 아래에 붙은 단추 줄의 높이(당일 배정 객실의 「청소 시작」 줄) — 유라가 그 위로 비킨다.
 * 젤리 가장자리가 화면 끝에서 12(폰) · 24(넓은 화면) — 그림 상자는 여백 15% 만큼 바깥으로 나가도 된다. 탭 바 위 6, 넓은 화면은 안전 영역 위 16.
 */
export function yuraBox(input: { width: number; height: number; insets: Insets; navWidth: number; tabBar: number; taken?: number }): YuraBox {
  const { width, height, insets, navWidth, tabBar } = input;
  const phone = width < 600;
  const size = yuraSize(width, height);
  const margin = (phone ? 12 : 24) - Math.round(size * 0.15);
  const gap = phone ? 6 : 16;
  const minX = Math.round(insets.left + navWidth + margin);
  const minY = Math.round(insets.top + 8);
  const floor = height - (tabBar > 0 ? tabBar : insets.bottom) - gap - Math.max(0, input.taken ?? 0);
  return { minX, maxX: Math.round(Math.max(minX, width - insets.right - margin - size)), minY, maxY: Math.round(Math.max(minY, floor - size)), size };
}

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** 놓아 둔 자리 → 지금 칸에서의 점(늘 칸 안). */
export function yuraPoint(box: YuraBox, home: YuraHome | null): { x: number; y: number } {
  const h = home ?? { side: 'right', inset: 0, anchor: 'bottom', lift: 0 };
  return {
    x: clamp(h.side === 'left' ? box.minX + h.inset : box.maxX - h.inset, box.minX, box.maxX),
    y: clamp(h.anchor === 'top' ? box.minY + h.lift : box.maxY - h.lift, box.minY, box.maxY),
  };
}

/** 놓은 점 → 자리(가까운 끝 기준). 칸 밖이면 먼저 칸 안으로. */
export function yuraHomeAt(box: YuraBox, point: { x: number; y: number }): YuraHome {
  const x = clamp(point.x, box.minX, box.maxX);
  const y = clamp(point.y, box.minY, box.maxY);
  const fromLeft = x - box.minX;
  const fromRight = box.maxX - x;
  const fromTop = y - box.minY;
  const fromBottom = box.maxY - y;
  return {
    side: fromLeft < fromRight ? 'left' : 'right',
    inset: Math.round(Math.max(0, Math.min(fromLeft, fromRight))),
    anchor: fromTop < fromBottom ? 'top' : 'bottom',
    lift: Math.round(Math.max(0, Math.min(fromTop, fromBottom))),
  };
}

/** 지금 칸에서 같은 점인가. */
export function sameYuraSpot(box: YuraBox, a: YuraHome | null, b: YuraHome | null): boolean {
  const p = yuraPoint(box, a);
  const q = yuraPoint(box, b);
  return Math.round(p.x) === Math.round(q.x) && Math.round(p.y) === Math.round(q.y);
}

/** 유라 창에 알려 줄 자리 — 「처음 자리로」 · 「왼쪽 아래로」 단추를 보일지. */
export function yuraSpotFlags(box: YuraBox, home: YuraHome | null): { moved: boolean; left: boolean } {
  return { moved: !sameYuraSpot(box, home, null), left: sameYuraSpot(box, home, YURA_HOME_LEFT) };
}

/**
 * 네이티브 유라를 그릴 때인가.
 * - `onNative`: 네이티브 화면을 보는 중 — 웹 화면에서는 웹의 유라가 나온다(둘이 겹치지 않게).
 * - `companion`: 셸이 동반 화면을 띄워 두었다 — 누르면 창을 열 곳이 있어야 한다(끊겨 다시 붙는 동안도 참 — `yuraLinkStep`).
 * - `covered`: 메뉴 · 시트 · 알림 · 통화 · 유라 창이 앞에 있다. `keyboard`: 자판. `detail`: 상세 · 대화가 탭 바를 덮었다(답장 칸 · 아래 단추).
 */
export function yuraShown(input: { signal: YuraSignal; onNative: boolean; companion: boolean; covered: boolean; keyboard: boolean; detail: boolean }): boolean {
  const { signal } = input;
  return signal.visible && !signal.hidden && input.onNative && input.companion && !input.covered && !input.keyboard && !input.detail;
}

/** 목록 끝에 더 둘 빈자리 — 유라가 떠 있을 사람에게만(오늘 숨겼으면 0). 마지막 줄의 단추를 유라 위로 올릴 수 있게 유라 크기만큼. */
export function yuraSpare(signal: YuraSignal, width: number, height: number): number {
  return signal.visible && !signal.hidden ? yuraSize(width, height) : 0;
}

/** 「유라를 오늘 숨겼어요 · 되돌리기」를 띄울 때 — 앞에 나온 유라 창에서 방금 숨겼다. 웹 화면에서 숨긴 것은 웹이 알린다. */
export function yuraHidUndo(prev: YuraSignal, next: YuraSignal, raised: boolean): boolean {
  return raised && prev.visible && !prev.hidden && next.visible && next.hidden;
}

/** 그릴 유라가 있는가 — 보여도 된다는 신호가 있을 때만. 오늘 숨긴 유라도 그려 두고 옅게 감춘다(되돌릴 때 부드럽게). */
export function yuraDrawn(signal: YuraSignal): boolean {
  return signal.visible;
}

/**
 * 들고 있는 신호를 계속 믿어도 되는가 — 사람 · 회사가 바뀌었거나(`sameSession` 아님) 셸이 동반 화면을 내렸으면(`companion` 아님) 지운다.
 * 동반 화면이 끊겨 다시 붙는 동안은 셸이 내린 것이 아니다 — 유라는 그대로 떠 있고, 누르면 `yuraLinkStep` 이 다시 붙여 연다.
 */
export function yuraKept(signal: YuraSignal, at: { sameSession: boolean; companion: boolean }): YuraSignal {
  return at.sameSession && at.companion ? signal : NO_YURA;
}

// ── 누르기 → 동반 화면 ────────────────────────────────────────────────────────────────────────────

export type YuraSpotFlags = { moved: boolean; left: boolean };
/** `ready` 동반 화면의 문서가 유라 신호를 보냈다(창을 열 준비가 됐다) · `ask` 끊긴 동안 눌러서 기다리는 열기 요청(하나만). */
export type YuraLink = { ready: boolean; ask: YuraSpotFlags | null };
export const YURA_LINK_START: YuraLink = Object.freeze({ ready: false, ask: null });
/** 눌렀는데 이만큼 안에 못 붙으면 요청을 버리고 알린다. */
export const YURA_ASK_MS = 8000;

export type YuraLinkEvent =
  /** 동반 화면이 유라 신호를 보냈다. `openable` = 보이고 오늘 숨기지 않았다. */
  | { type: 'signal'; openable: boolean }
  /** 동반 화면이 내려갔다 · 문서를 새로 읽는다. */
  | { type: 'down' }
  | { type: 'tap'; spot: YuraSpotFlags }
  /** 화면 이동 · 시트 · 자판 · 로그아웃 · 회사 바꾸기 · 백그라운드 — 기다리던 요청을 버린다. */
  | { type: 'drop' }
  | { type: 'timeout' };
export type YuraLinkAct = { type: 'open'; spot: YuraSpotFlags } | { type: 'reattach' } | { type: 'notice' } | null;

const READY_LINK: YuraLink = Object.freeze({ ready: true, ask: null });

/**
 * 유라를 눌렀을 때의 한 걸음. 붙어 있으면 바로 열고, 아니면 요청 하나를 기억한 채 바로 다시 붙인다(`reattach`) — 준비되면 열고,
 * `YURA_ASK_MS` 안에 못 붙으면 버리고 알린다(`notice`). 버린 요청은 나중에 붙어도 열리지 않는다.
 */
export function yuraLinkStep(link: YuraLink, event: YuraLinkEvent): { link: YuraLink; act: YuraLinkAct } {
  switch (event.type) {
    case 'tap':
      if (link.ready) return { link, act: { type: 'open', spot: event.spot } };
      if (link.ask) return { link, act: null };
      return { link: { ready: false, ask: event.spot }, act: { type: 'reattach' } };
    case 'signal':
      return { link: READY_LINK, act: link.ask && event.openable ? { type: 'open', spot: link.ask } : null };
    case 'down':
      return { link: link.ready ? { ready: false, ask: link.ask } : link, act: null };
    case 'drop':
      return { link: link.ask ? { ready: link.ready, ask: null } : link, act: null };
    case 'timeout':
      return link.ask ? { link: { ready: link.ready, ask: null }, act: { type: 'notice' } } : { link, act: null };
  }
}

/** 기다리던 열기 요청을 버릴 때를 가르는 열쇠 — 하나라도 달라지면 버린다. `locked` 로그아웃 · 회사 바꾸는 중, `front` 앱이 앞에 있다. */
export function yuraSceneKey(scene: { screen: string; covered: boolean; keyboard: boolean; locked: boolean; epoch: number; front: boolean }): string {
  return [scene.epoch, scene.screen, scene.covered, scene.keyboard, scene.locked, scene.front].join('|');
}

/** 연달아 온 열기를 하나로 — VoiceOver 의 두 번 탭은 손짓과 접근성 동작으로 함께 올 수 있다. */
export const YURA_OPEN_GAP_MS = 500;
export function yuraOpensAgain(lastAt: number | null, now: number): boolean {
  return lastAt === null || now - lastAt >= YURA_OPEN_GAP_MS;
}

const fire = (name: string, detail?: unknown) =>
  `(function(){try{window.dispatchEvent(new CustomEvent(${JSON.stringify(name)}${detail === undefined ? '' : `,{detail:${JSON.stringify(detail)}}`}));}catch(e){}})();true;`;

/** 동반 화면에서 유라 창을 연다. */
export function yuraOpenScript(spot: YuraSpotFlags): string {
  return fire(STAFF_APP_YURA_OPEN_EVENT, spot);
}

/** 오늘 숨긴 유라를 다시 보이게 한다(같은 저장 값을 쓰는 웹 화면도 같이 바뀐다). */
export function yuraShowScript(): string {
  return fire(STAFF_APP_YURA_SHOW_EVENT);
}
