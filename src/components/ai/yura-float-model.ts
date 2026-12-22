/**
 * 떠 있는 유라 — 순수 규칙(DOM · 시각 · 저장소 없음). 화면은 `yura-float.tsx`, 시험은 `__tests__/yura-float-model.test.ts`.
 * docs/product/16-mobile-navigation.md 「떠 있는 유라」 · 51a §5.
 */

import { YURA_MOTION } from "@/components/ai/yura-motion";

export type YuraFreq = "often" | "important" | "never";
export type YuraSide = "left" | "right";
export type YuraSurface = "mobile" | "admin";

/**
 * 이 기기에 남기는 개인 설정 — 말 거는 횟수 · 오늘 숨김만. **자리는 남기지 않는다**(2026-12-14 사용자 결정):
 * 새로 들어올 때마다(새로 고침 · 새 탭 · 앱 다시 열기 · 다시 로그인) 오른쪽 아래 구석에서 시작하고, 그 뒤로는 사용자 마음대로.
 */
export type YuraStoredPrefs = {
  freq: YuraFreq;
  /** 「오늘은 숨기기」 끝 시각(이 기기 자정, ms). 0 = 숨기지 않음. */
  hiddenUntil: number;
};

/** 말 걸기 기본 = 「중요할 때만」(2026-12-14 확정). */
export const YURA_DEFAULT_PREFS: YuraStoredPrefs = Object.freeze({ freq: "important", hiddenUntil: 0 });

/**
 * 떠 있는 유라 상자 한 변 — 젤리 실제 크기는 가로 70% · 세로 67%. 폰 72(젤리 약 50px) · 넓은 화면 88(약 62px).
 * 2026-12-15 「너무 작다, PC 는 더」로 64/68 에서 키움. 누를 칸 = 상자 전체(44 이상).
 * 모바일 표면은 폭 · 높이 모두 600 이상(폴드 · 태블릿)일 때만 88 — 가로로 눕힌 폰(844×390)은 72. 대시보드는 늘 88.
 */
export const YURA_SIZE_PHONE = 72;
export const YURA_SIZE_WIDE = 88;

/** `vh` = 레이아웃 높이(키보드로 줄지 않는 값) — 키보드가 올라올 때 크기가 바뀌지 않게. */
export function yuraFloatSize(surface: YuraSurface, vw: number, vh: number): number {
  if (surface === "admin") return YURA_SIZE_WIDE;
  return vw >= 600 && vh >= 600 ? YURA_SIZE_WIDE : YURA_SIZE_PHONE;
}

/** 바닥을 올리는 것 — 탭 바 · 중앙 편집 버튼(탭 바 위로 26px 솟은 원 — 아래 가운데에 놓아도 가리지 않게) · 답장 칸 · 표시한 요소. */
export const YURA_OBSTACLES = ".tabbar, .tabbar__fab .circle, .gm-composer, [data-yura-avoid]";

/**
 * 「유라 다시 보이기」 줄(모바일 메뉴 · 대시보드 사이드바)이 보이나 — 유라 자체가 보일 자격(셸이 세션으로 먼저 거른 `canView` +
 * 서버 한 장의 `visible` = 매니저 · 어드민 단계 · 회사 AI 켜짐)이 있고, 오늘 숨겨 둔 동안만. 자정에 숨김이 풀리면 줄도 사라진다.
 */
export function yuraRestoreVisible(canView: boolean, snapshot: { visible: boolean } | null, hidden: boolean): boolean {
  return canView && Boolean(snapshot?.visible) && hidden;
}

/** 사람 · 화면 종류마다 따로 — 같은 기기에서 계정이 바뀌어도 설정이 섞이지 않게. */
export function yuraPrefsKey(userId: string, surface: YuraSurface): string {
  return `foldy.yura.float.v1.${surface}.${userId}`;
}

/** 예전에 저장된 자리(side · lift)는 읽지 않는다 — `hadPosition` 이면 저장소에서 지우도록 다시 쓴다. */
export function parseYuraPrefs(raw: string | null): YuraStoredPrefs & { hadPosition: boolean } {
  let stored: Record<string, unknown> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored = parsed as Record<string, unknown>;
  } catch {
    stored = {};
  }
  return {
    freq: stored.freq === "often" || stored.freq === "never" ? stored.freq : "important",
    hiddenUntil: typeof stored.hiddenUntil === "number" && Number.isFinite(stored.hiddenUntil) ? stored.hiddenUntil : 0,
    hadPosition: "side" in stored || "lift" in stored || "home" in stored,
  };
}

// ── 자리(문서 하나 동안만 — 저장하지 않음) ─────────────────────────────────────

/**
 * 사용자가 놓아 둔 「집」 — 가까운 가로 끝 · 세로 끝에서 떨어진 거리(px). 화면 크기가 바뀌어도 같은 구석 기준으로 다시 맞춘다.
 * null = 처음 자리(오른쪽 아래 구석).
 */
export type YuraHome = { side: YuraSide; inset: number; anchor: "top" | "bottom"; lift: number };

/** 유라 상자(왼쪽 위 점)가 놓일 수 있는 칸 — 머리 아래 · 레일/사이드바 옆 · 안전 영역 안. 아래 끝은 가로 자리마다 다르다(탭 바 · 답장 칸). */
export type YuraArea = {
  minX: number;
  maxX: number;
  minY: number;
  /** 상자 아래 끝이 닿을 수 있는 가장 낮은 선(장애물 없을 때). */
  floor: number;
  /** 바닥을 올리는 장애물 — 가로 범위와 윗변. */
  obstacles: readonly { left: number; right: number; top: number }[];
  size: number;
};

/** 상자 x 에서의 가장 낮은 y(상자 왼쪽 위 기준). */
export function yuraMaxYAt(area: YuraArea, x: number): number {
  let floor = area.floor;
  for (const o of area.obstacles) if (o.left < x + area.size && o.right > x) floor = Math.min(floor, o.top);
  return Math.max(area.minY, floor - area.size);
}

const clampNum = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));

/** 칸 안으로 — 가로 먼저, 그 가로의 바닥으로 세로. */
export function clampYuraPoint(area: YuraArea, p: { x: number; y: number }): { x: number; y: number } {
  const x = clampNum(p.x, area.minX, area.maxX);
  return { x, y: clampNum(p.y, area.minY, yuraMaxYAt(area, x)) };
}

/** 놓은 자리 → 집(가까운 끝 기준 거리). 칸 밖에 놓였으면 먼저 칸 안으로. */
export function yuraHomeFromPoint(area: YuraArea, p: { x: number; y: number }): YuraHome {
  const c = clampYuraPoint(area, p);
  const maxY = yuraMaxYAt(area, c.x);
  const fromLeft = c.x - area.minX;
  const fromRight = area.maxX - c.x;
  const fromTop = c.y - area.minY;
  const fromBottom = maxY - c.y;
  return {
    side: fromLeft < fromRight ? "left" : "right",
    inset: Math.round(Math.max(0, Math.min(fromLeft, fromRight))),
    anchor: fromTop < fromBottom ? "top" : "bottom",
    lift: Math.round(Math.max(0, Math.min(fromTop, fromBottom))),
  };
}

/** 집 → 지금 칸에서의 자리(늘 칸 안). null 이면 오른쪽 아래 구석. */
export function yuraPointFromHome(area: YuraArea, home: YuraHome | null): { x: number; y: number } {
  const h = home ?? { side: "right", inset: 0, anchor: "bottom", lift: 0 };
  const x = clampNum(h.side === "left" ? area.minX + h.inset : area.maxX - h.inset, area.minX, area.maxX);
  const y = h.anchor === "top" ? area.minY + h.lift : yuraMaxYAt(area, x) - h.lift;
  return clampYuraPoint(area, { x, y });
}

/** 판의 「왼쪽 아래로」 — 키보드 · 끌기 없이 갈 수 있는 두 번째 구석(WCAG 2.5.7). */
export const YURA_HOME_BOTTOM_LEFT: YuraHome = { side: "left", inset: 0, anchor: "bottom", lift: 0 };

/** 같은 자리인가 — 집 값이 달라도 지금 칸에서 같은 점이면 같다(좁은 칸에선 왼쪽 0 = 오른쪽 0). */
export function isSameYuraSpot(area: YuraArea, a: YuraHome | null, b: YuraHome | null): boolean {
  const p = yuraPointFromHome(area, a);
  const q = yuraPointFromHome(area, b);
  return Math.round(p.x) === Math.round(q.x) && Math.round(p.y) === Math.round(q.y);
}

/** 화살표 키 한 번 — 지금 자리에서 dx · dy 만큼, 칸 안으로. */
export function stepYuraHome(area: YuraArea, home: YuraHome | null, dx: number, dy: number): YuraHome {
  const p = yuraPointFromHome(area, home);
  return yuraHomeFromPoint(area, { x: p.x + dx, y: p.y + dy });
}

/**
 * 끌기 밖에서 유라가 있을 자리 — 답장 칸 비켜 서기 > 대화 줄 다녀오기 > 집(처음 자리면 비켜 앉기만큼 위).
 * 사용자가 끌어 놓거나 키 · 판 버튼으로 옮기면 화면이 다녀오기(`tripY`)를 지운다 — 그래야 놓은 자리가 바로 이긴다.
 */
export function yuraRestSpot(
  area: YuraArea,
  home: YuraHome | null,
  opts: { nudge: number; tripY: number | null; retreat: boolean },
): { x: number; y: number; scale: number } {
  const p = yuraPointFromHome(area, home);
  const s = area.size;
  if (opts.retreat) {
    const left = (home?.side ?? "right") === "left";
    const edgeX = left ? area.minX : area.maxX;
    return { x: left ? edgeX - s * 0.15 : edgeX + s * 0.15, y: yuraMaxYAt(area, edgeX), scale: 0.75 };
  }
  if (opts.tripY !== null) return { x: p.x, y: clampNum(opts.tripY - s / 2, area.minY, yuraMaxYAt(area, p.x)), scale: 1 };
  return { x: p.x, y: Math.max(area.minY, p.y - opts.nudge), scale: 1 };
}

/** 「오늘은 숨기기」 표적 원의 반지름 — 유라 크기에 비례(처음 확정 64 → 28 과 같은 7/16): 폰 72 → 32 · 넓은 화면 88 → 39. */
export function yuraHideZoneR(size: number): number {
  return Math.round((size * 7) / 16);
}

/**
 * 손가락 · 커서가 표적 원 안인가 — 유라 몸이 아니라 누른 점으로 본다(아래 가운데도 평범한 자리로 놓을 수 있게).
 * 이미 켜졌으면 커진 원(×1.18)만큼 봐준다 — 경계에서 깜빡이지 않게.
 */
export function inYuraHideZone(pointer: { x: number; y: number }, zone: { x: number; y: number }, on: boolean, size: number): boolean {
  const r = yuraHideZoneR(size);
  return Math.hypot(pointer.x - zone.x, pointer.y - zone.y) <= (on ? Math.round(r * 1.18) : r);
}

// ── 말풍선 · 판 자리 ─────────────────────────────────────────────────────────

export type YuraPopPlacement = {
  /** 화면 기준 왼쪽 위. */
  left: number;
  top: number;
  /** 유라 위 · 아래 — 위아래 어디에도 다 안 들어가면 옆(left = 상자가 유라 왼쪽). */
  vertical: "above" | "below" | "left" | "right";
  align: "start" | "center" | "end";
  /** 꼬리(화살표) 가로 자리 — 상자 왼쪽에서. 유라 가운데를 가리킨다. */
  tailX: number;
  /** 옆에 둘 때 꼬리 세로 자리 — 상자 위에서. 위 · 아래면 0. */
  tailY: number;
  /** 고른 쪽(위/아래)에 쓸 수 있는 높이 — 판의 최대 높이. */
  room: number;
  width: number;
};

/**
 * 유라 옆에 띄울 상자(말풍선 · PC 판) 자리 — 유라를 가리지 않고 화면 안에.
 * - 세로: 유라가 아래쪽 절반이면 위, 위쪽 절반이면 아래. 그쪽에 안 들어가고 반대쪽엔 들어가면 반대로.
 * - 가로: 화면 가운데 근처면 유라 위 가운데, 아니면 더 넓은 쪽으로 펼친다. 그리고 화면 안으로.
 * - 위아래 어디에도 다 안 들어가면(낮은 창) 몸통을 덮지 않게 더 넓은 옆으로(`beside: false` 면 끈다 — PC 판은 따로 옆을 고른다).
 * 젤리 몸통은 상자 안쪽(가로 15% · 세로 12% 여백)이라 그 테두리를 기준으로 붙인다.
 */
export function placeNearYura(
  yura: { x: number; y: number; size: number },
  box: { w: number; h: number },
  view: { vw: number; vh: number; margin?: number; gap?: number; beside?: boolean },
): YuraPopPlacement {
  const margin = view.margin ?? 8;
  const gap = view.gap ?? 6;
  const s = yura.size;
  const bodyTop = yura.y + s * 0.12;
  const bodyBottom = yura.y + s * 0.88;
  const bodyLeft = yura.x + s * 0.15;
  const bodyRight = yura.x + s * 0.85;
  const cx = yura.x + s / 2;
  const cy = yura.y + s / 2;
  const width = Math.max(0, Math.min(box.w, view.vw - margin * 2));

  const roomAbove = Math.max(0, bodyTop - gap - margin);
  const roomBelow = Math.max(0, view.vh - margin - (bodyBottom + gap));
  let vertical: "above" | "below" = cy > view.vh / 2 ? "above" : "below";
  if (vertical === "above" && roomAbove < box.h && roomBelow >= box.h) vertical = "below";
  else if (vertical === "below" && roomBelow < box.h && roomAbove >= box.h) vertical = "above";
  if (view.beside !== false && roomAbove < box.h && roomBelow < box.h) {
    const roomRight = view.vw - margin - (bodyRight + gap);
    const roomLeft = bodyLeft - gap - margin;
    if (Math.max(roomRight, roomLeft) >= width) {
      const toRight = roomRight >= roomLeft;
      const sideTop = clampNum(cy - box.h / 2, margin, Math.max(margin, view.vh - margin - box.h));
      return {
        left: Math.round(toRight ? bodyRight + gap : bodyLeft - gap - width),
        top: Math.round(sideTop),
        vertical: toRight ? "right" : "left",
        align: toRight ? "start" : "end",
        tailX: 0,
        tailY: Math.round(clampNum(cy - sideTop, 14, Math.max(14, box.h - 14))),
        room: Math.round(Math.max(0, view.vh - margin * 2)),
        width,
      };
    }
  }
  const room = vertical === "above" ? roomAbove : roomBelow;
  const rawTop = vertical === "above" ? bodyTop - gap - Math.min(box.h, room) : bodyBottom + gap;
  const top = clampNum(rawTop, margin, view.vh - margin - box.h);

  let align: YuraPopPlacement["align"];
  let rawLeft: number;
  if (Math.abs(cx - view.vw / 2) <= view.vw * 0.15) {
    align = "center";
    rawLeft = cx - width / 2;
  } else if (view.vw - cx >= cx) {
    align = "start";
    rawLeft = bodyLeft;
  } else {
    align = "end";
    rawLeft = bodyRight - width;
  }
  const left = clampNum(rawLeft, margin, view.vw - margin - width);
  const tailX = clampNum(cx - left, 16, width - 16);
  return { left: Math.round(left), top: Math.round(top), vertical, align, tailX: Math.round(tailX), tailY: 0, room: Math.round(room), width };
}

// ── 서버가 주는 한 장(GET `/api/yura/snapshot` · `readYuraSnapshot`) ─────────────────────────────

export type YuraSnapshot = {
  /** 서버 판정 — `guest_messages.view` 단계 AND 회사 AI 켜짐. false 면 유라를 그리지 않는다. */
  visible: boolean;
  /**
   * 「유라에게 묻기」를 열 수 있나 — 회사 AI 켜짐 AND 그 회사 사람. `visible` 과 따로다: 손님 메시지 권한이 없는 스태프는
   * `visible:false, chat:true` 로 온다(메뉴 줄로만 연다).
   */
  chat: boolean;
  /** `guest_messages.manage` — 유라 판의 「AI 설정」 줄. */
  manage: boolean;
  /** 답을 기다리는 손님(메뉴 숫자와 같은 세기). 못 셌으면 null. */
  awaiting: number | null;
  /** 가장 오래 기다린 대화 — 1시간 이상일 때만. */
  longWait: { conversationId: string; since: string; minutes: number } | null;
  /** 기다리는 대화 중 가장 최근 손님 말 시각 — 「새로 기다리는 손님」 사건 구분용. */
  latestWaitingAt: string | null;
};

export const YURA_HIDDEN_SNAPSHOT: YuraSnapshot = Object.freeze({
  visible: false,
  chat: false,
  manage: false,
  awaiting: null,
  longWait: null,
  latestWaitingAt: null,
});

// ── 사건 · 말풍선 ─────────────────────────────────────────────────────────────

/**
 * - waiting: 손님이 오래(1시간 이상) 기다림 — 중요
 * - newWaiting: 새로 답을 기다리는 손님 — 중요 아님(「자주」에서만)
 * - drafts: 초안 준비됨 — **중요 아님**(다듬기 ④). 데이터는 묶음 C 뒤.
 * - noEvidence: 근거 없어 확인 필요 — 중요. 데이터는 묶음 C 뒤.
 * - usage: 사용량 80% — 중요, 관리자만. 데이터는 묶음 H 뒤.
 */
export type YuraEventKind = "waiting" | "newWaiting" | "drafts" | "noEvidence" | "usage";

export type YuraEvent = {
  /** 같은 사건이면 같은 id — 한 번 말한 건 다시 말하지 않는다. */
  id: string;
  kind: YuraEventKind;
  n: number;
  conversationId: string | null;
  /** 이 사건이 이미 푸시로 나갔으면 말풍선은 띄우지 않는다(한 사건에 하나만). */
  pushed?: boolean;
};

const IMPORTANT: Readonly<Record<YuraEventKind, boolean>> = {
  waiting: true,
  newWaiting: false,
  drafts: false,
  noEvidence: true,
  usage: true,
};

export function isImportantYuraEvent(kind: YuraEventKind): boolean {
  return IMPORTANT[kind];
}

export type BubbleLedger = { shown: ReadonlySet<string>; lastAt: number };

/** 말풍선을 띄워도 되나 — 빈도 · 중요도 · 같은 말 반복 없음 · 90초 간격 · 푸시와 겹침 없음 · 사용량은 관리자만. */
export function shouldShowBubble(
  event: YuraEvent,
  ctx: { freq: YuraFreq; now: number; ledger: BubbleLedger; manage: boolean },
): boolean {
  if (ctx.freq === "never") return false;
  if (event.pushed) return false;
  if (event.kind === "usage" && !ctx.manage) return false;
  if (ctx.freq === "important" && !isImportantYuraEvent(event.kind)) return false;
  if (ctx.ledger.shown.has(event.id)) return false;
  if (ctx.ledger.lastAt > 0 && ctx.now - ctx.ledger.lastAt < YURA_MOTION.bubbleGapMs) return false;
  return true;
}

/** 서버 한 장이 바뀌었을 때 생긴 사건 — 중요한 것부터. 처음 받은 한 장(prev 없음)에서는 오래 기다림만 본다. */
export function yuraEventsBetween(prev: YuraSnapshot | null, next: YuraSnapshot): YuraEvent[] {
  if (!next.visible) return [];
  const events: YuraEvent[] = [];
  if (next.longWait) {
    events.push({
      id: `waiting:${next.longWait.conversationId}:${next.longWait.since}`,
      kind: "waiting",
      n: next.longWait.minutes,
      conversationId: next.longWait.conversationId,
    });
  }
  if (
    prev?.visible &&
    next.latestWaitingAt &&
    next.latestWaitingAt !== prev.latestWaitingAt &&
    (next.awaiting ?? 0) > (prev.awaiting ?? 0)
  ) {
    events.push({ id: `new:${next.latestWaitingAt}`, kind: "newWaiting", n: next.awaiting ?? 0, conversationId: null });
  }
  return events;
}

/**
 * 미뤄 둔 사건이 지금 한 장에서도 살아 있나. 오래 기다림은 지금 한 장이 같은 사건을 다시 만드는지(`yuraEventsBetween(null, 지금)`),
 * 새 대기는 둘 사이 차이로만 생겨 다시 만들 수 없으니 「가장 최근 대기 시각이 같고 아직 기다리는 손님이 있음」으로 본다.
 */
export function yuraEventStillLive(event: YuraEvent, snapshot: YuraSnapshot): boolean {
  if (!snapshot.visible) return false;
  if (event.kind === "waiting") return yuraEventsBetween(null, snapshot).some((e) => e.id === event.id);
  if (event.kind === "newWaiting") return event.id === `new:${snapshot.latestWaitingAt}` && (snapshot.awaiting ?? 0) > 0;
  return true;
}

/** 지금 말을 걸 수 있나 — 오늘 숨김 · 스크롤로 숨음 · 시트/판 열림 · 쓰는 중 · 누르는 중이면 미룬다(기록 · 다녀오기 · 읽어 주기 모두 하지 않음). */
export type YuraSpeakState = {
  hiddenToday: boolean;
  scrollHidden: boolean;
  overlayOpen: boolean;
  panelOpen: boolean;
  typing: boolean;
  pressing: boolean;
};

export function yuraMustDefer(state: YuraSpeakState): boolean {
  return state.hiddenToday || state.scrollHidden || state.overlayOpen || state.panelOpen || state.typing || state.pressing;
}

/**
 * 미뤄 둔 사건 하나 — 문서(창) 하나에 하나라 화면 전환으로 셸이 다시 그려져도 남는다.
 * 새 사건이 오면 갈아 끼우고(마지막 상태가 맞다), 보이게 되면 꺼내서 말풍선 규칙을 다시 거친다.
 */
export function createYuraDeferQueue() {
  let held: { event: YuraEvent; owner: string } | null = null;
  // 꺼낼 때 다시 본다 — 같은 사람 · 회사이고, 지금 한 장에서도 같은 사건이 아직 살아 있어야 한다(답이 끝난 대화는 버림).
  const stillValid = (owner: string, snapshot: YuraSnapshot | null) =>
    held !== null && held.owner === owner && snapshot !== null && yuraEventStillLive(held.event, snapshot);
  return {
    hold(event: YuraEvent, owner: string) {
      held = { event, owner };
    },
    take(owner: string, snapshot: YuraSnapshot | null): YuraEvent | null {
      const event = stillValid(owner, snapshot) ? (held?.event ?? null) : null;
      held = null;
      return event;
    },
    /** 한 장이 바뀌면 — 더는 맞지 않는 사건은 바로 버린다. */
    prune(owner: string, snapshot: YuraSnapshot | null) {
      if (held && !stillValid(owner, snapshot)) held = null;
    },
    peek(): YuraEvent | null {
      return held?.event ?? null;
    },
  };
}

/**
 * 조회 응답 읽기 — 200 + JSON 객체가 아니면(점검 중 503 · 로그인 HTML 등) 조용히 숨김 한 장.
 * 오류 표시 · 재시도 없음(다음 조회는 원래 주기대로).
 */
export async function readYuraSnapshotResponse(res: Response): Promise<YuraSnapshot> {
  return (await readYuraSnapshotOutcome(res)).value;
}

/**
 * 한 장과 함께 「서버가 제대로 답했나」(`answered`)를 준다: 200 JSON 이고 `visible` 이 참 · 거짓으로 왔을 때만 답한 것이다.
 * 비-200(점검 503) · HTML(로그인 화면) · 깨진 JSON 은 못 읽은 것 — 값은 똑같이 숨김 한 장이지만 뜻이 다르다(아래).
 */
export async function readYuraSnapshotOutcome(res: Response): Promise<{ answered: boolean; value: YuraSnapshot }> {
  const unread = { answered: false, value: YURA_HIDDEN_SNAPSHOT };
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return unread;
  try {
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return unread;
    const part = body as Partial<YuraSnapshot>;
    if (typeof part.visible !== "boolean") return unread;
    const chat = part.chat === true;
    if (part.visible) return { answered: true, value: { ...YURA_HIDDEN_SNAPSHOT, ...part, chat } };
    // 유라가 안 보이는 사람 — 물을 수 있는지만 받는다(다른 칸은 서버가 보냈더라도 쓰지 않는다).
    return { answered: true, value: chat ? { ...YURA_HIDDEN_SNAPSHOT, chat } : YURA_HIDDEN_SNAPSHOT };
  } catch {
    return unread;
  }
}

/**
 * 조회 결과를 들고 있던 한 장에 반영한다. 조회가 **실패**(`answered` 거짓 — 점검 503 · 로그인 HTML · 깨진 응답)해서 온 숨김 한 장은
 * 마지막으로 제대로 받은 한 장을 덮지 않는다 — 조회 한 번이 실패했다고 떠 있는 유라 · 「유라에게 묻기」 줄 · 쓰던 채팅이 사라지지 않게.
 * 처음 읽기부터 실패면 숨김 한 장이다. 어느 쪽이든 `retry` 가 참 — 다음 주기에 다시 읽는다(`yuraSnapshotPolls`).
 * 서버가 제대로 답한 숨김(200 + `visible:false` — AI 를 껐다 · 권한이 회수됐다)은 그대로 따른다.
 */
export function settleYuraSnapshotRead(
  previous: YuraSnapshot | null,
  outcome: { answered: boolean; value: YuraSnapshot },
): { retry: boolean; value: YuraSnapshot } {
  if (outcome.answered) return { retry: false, value: outcome.value };
  return { retry: true, value: previous ?? outcome.value };
}

/** 「유라에게 묻기」 메뉴 줄(모바일 메뉴 · 대시보드 사이드바)이 보이나 — 서버 한 장이 물을 수 있다고 할 때만. 권한으로 거르지 않는다. */
export function yuraChatEntryVisible(snapshot: YuraSnapshot | null): boolean {
  return Boolean(snapshot?.chat);
}

/** 「유라에게 묻기」를 어디서 열었나 — 메뉴 줄(모바일 메뉴 · 대시보드 사이드바) / 떠 있는 유라의 판. */
export type YuraChatOrigin = "entry" | "yura";

/**
 * PC 패널을 닫은 뒤 초점을 어디로 돌려줄까(문서 05 · 51b §12-1) — 연 곳으로: 사이드바 줄로 열었으면 그 줄(`entry`), 유라 판으로 열었으면
 * 유라 버튼(`yura`). 유라가 잠깐 숨어 있으면(패널이 사라진 직후 등) 다시 나타날 때까지 기다리고(`wait`), 오늘 숨겼으면 기다리지 않고 줄로 간다.
 */
export function yuraChatRefocusTarget(input: { hiddenNow: boolean; hiddenToday: boolean; origin: YuraChatOrigin }): "entry" | "wait" | "yura" {
  if (input.origin === "entry" || input.hiddenToday) return "entry";
  return input.hiddenNow ? "wait" : "yura";
}

/**
 * 1분마다 다시 읽을까 — 주기로 읽는 것은 떠 있는 유라의 기다리는 손님 숫자 때문이다. 유라가 안 보이는 사람(스태프 — 채팅 줄만 필요 ·
 * 회사 AI 꺼짐)은 첫 읽기와 창으로 돌아올 때(`visibilitychange` · `focus`)만 읽는다. 아직 한 장이 없거나 마지막 조회가 실패했으면
 * (`retry` — `settleYuraSnapshotRead`) 제대로 받을 때까지 계속 읽는다.
 */
export function yuraSnapshotPolls(snapshot: YuraSnapshot | null, retry = false): boolean {
  return snapshot === null || retry || snapshot.visible;
}

/**
 * 열려 있는 채팅을 닫아야 하나 — 서버가 제대로 답했고(`answered`) 유라도 안 보이고 물을 수도 없을 때만(AI 를 껐다 · 회사에서 빠졌다).
 * 유라만 안 보이게 된 사람(단계가 내려갔지만 회사 AI 는 켜짐)은 메뉴 줄로 계속 물을 수 있으니 닫지 않는다.
 */
export function yuraChatShouldEnd(answered: boolean, value: { visible: boolean; chat: boolean }): boolean {
  return answered && !value.visible && !value.chat;
}

/**
 * PC 판 자리 — 말풍선과 같은 규칙(위/아래 · 넓은 쪽 · 화면 안). 판이 위 · 아래 어느 쪽에도 다 안 들어가면
 * 옆이 넓을 때 유라 옆에 세로 가운데로(넓은 화면에서 가운데쯤 놓았을 때), 그것도 안 되면 고른 쪽에서 스크롤.
 * 유라 몸통은 늘 가리지 않는다.
 */
export function placeYuraPanel(
  yura: { x: number; y: number; size: number },
  panel: { w: number; h: number },
  view: { vw: number; vh: number; margin: number; gap: number },
): { left: number; top: number; maxHeight: number; origin: string; mode: "above" | "below" | "beside" } {
  const s = yura.size;
  const v = placeNearYura(yura, panel, { ...view, beside: false });
  const bodyTop = yura.y + s * 0.12;
  const bodyBottom = yura.y + s * 0.88;
  const bodyLeft = yura.x + s * 0.15;
  const bodyRight = yura.x + s * 0.85;
  const cy = yura.y + s / 2;
  const vertical = () => {
    const h = Math.min(panel.h, v.room);
    const top = v.vertical === "above" ? bodyTop - view.gap - h : bodyBottom + view.gap;
    return {
      left: v.left,
      top: Math.round(top),
      maxHeight: v.room,
      origin: `${v.tailX}px ${v.vertical === "above" ? "100%" : "0%"}`,
      mode: v.vertical === "above" ? ("above" as const) : ("below" as const),
    };
  };
  if (v.room >= panel.h) return vertical();
  const roomRight = view.vw - view.margin - (bodyRight + view.gap);
  const roomLeft = bodyLeft - view.gap - view.margin;
  if (Math.max(roomRight, roomLeft) < v.width) return vertical();
  const toRight = roomRight >= roomLeft;
  const maxHeight = Math.max(0, view.vh - view.margin * 2);
  const h = Math.min(panel.h, maxHeight);
  const top = clampNum(cy - h / 2, view.margin, view.vh - view.margin - h);
  return {
    left: Math.round(toRight ? bodyRight + view.gap : bodyLeft - view.gap - v.width),
    top: Math.round(top),
    maxHeight: Math.round(maxHeight),
    origin: `${toRight ? "0%" : "100%"} ${Math.round(cy - top)}px`,
    mode: "beside",
  };
}
