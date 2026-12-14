/**
 * 떠 있는 유라 — 순수 규칙(DOM · 시각 · 저장소 없음). 화면은 `yura-float.tsx`, 시험은 `__tests__/yura-float-model.test.ts`.
 * docs/product/16-mobile-navigation.md 「떠 있는 유라」 · 51a §5.
 */

import { YURA_MOTION } from "@/components/ai/yura-motion";

export type YuraFreq = "often" | "important" | "never";
export type YuraSide = "left" | "right";
export type YuraSurface = "mobile" | "admin";

export type YuraStoredPrefs = {
  side: YuraSide;
  /** 아래 안전선에서 띄운 높이(px) — 사용자가 놓아 둔 「집」. */
  lift: number;
  freq: YuraFreq;
  /** 「오늘은 숨기기」 끝 시각(이 기기 자정, ms). 0 = 숨기지 않음. */
  hiddenUntil: number;
};

/** 말 걸기 기본 = 「중요할 때만」(2026-12-14 확정). */
export const YURA_DEFAULT_PREFS: YuraStoredPrefs = Object.freeze({ side: "right", lift: 0, freq: "important", hiddenUntil: 0 });

/** 사람 · 화면 종류마다 따로 — 같은 기기에서 계정이 바뀌어도 자리 · 설정이 섞이지 않게. */
export function yuraPrefsKey(userId: string, surface: YuraSurface): string {
  return `foldy.yura.float.v1.${surface}.${userId}`;
}

export function parseYuraPrefs(raw: string | null): YuraStoredPrefs {
  let stored: Partial<Record<keyof YuraStoredPrefs, unknown>> = {};
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === "object") stored = parsed as typeof stored;
  } catch {
    stored = {};
  }
  return {
    side: stored.side === "left" ? "left" : "right",
    lift: typeof stored.lift === "number" && Number.isFinite(stored.lift) ? Math.max(0, Math.round(stored.lift)) : 0,
    freq: stored.freq === "often" || stored.freq === "never" ? stored.freq : "important",
    hiddenUntil: typeof stored.hiddenUntil === "number" && Number.isFinite(stored.hiddenUntil) ? stored.hiddenUntil : 0,
  };
}

// ── 서버가 주는 한 장(GET `/api/yura/snapshot` · `readYuraSnapshot`) ─────────────────────────────

export type YuraSnapshot = {
  /** 서버 판정 — `guest_messages.view` 단계 AND 회사 AI 켜짐. false 면 유라를 그리지 않는다. */
  visible: boolean;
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
  if (!res.ok || !(res.headers.get("content-type") ?? "").includes("application/json")) return YURA_HIDDEN_SNAPSHOT;
  try {
    const body: unknown = await res.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) return YURA_HIDDEN_SNAPSHOT;
    const part = body as Partial<YuraSnapshot>;
    return part.visible === true ? { ...YURA_HIDDEN_SNAPSHOT, ...part } : YURA_HIDDEN_SNAPSHOT;
  } catch {
    return YURA_HIDDEN_SNAPSHOT;
  }
}
