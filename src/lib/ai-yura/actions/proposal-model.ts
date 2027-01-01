// 유라 확인 카드 — 모양 · 상태 · 시계 판정(순수, 서버 · 화면 같이 씀). 설계: docs/product/51c-yura-actions-plan.md §3

/** SQL(202702160101)의 check 와 같은 목록 — 시험이 맞춘다. */
export const YURA_PROPOSAL_STATUSES = ["pending", "executing", "executed", "partial", "failed", "unknown", "expired", "cancelled", "undoing", "undone"] as const;
export type YuraProposalStatus = (typeof YURA_PROPOSAL_STATUSES)[number];

/**
 * 카드에 남는 까닭.
 * new_card = 새 카드가 나와 취소 · changed = 그 사이 값이 바뀜 · failed = 바뀐 것 없는 실패 · send_failed = 밖으로 보내지 못함 ·
 * company_changed = 누르는 사이 회사를 바꿔 하지 않음(executed · partial 과 같이 오면 되돌리기를 하지 않은 것) ·
 * no_permission 도 executed · partial 과 같이 오면 되돌리기를 하지 않은 것이다 ·
 * undo_failed = 되돌리지 못함(한 일은 그대로) · undo_unknown = 되돌렸는지 모름.
 */
export const YURA_FAIL_REASONS = ["new_card", "changed", "no_permission", "not_found", "failed", "send_failed", "company_changed", "undo_failed", "undo_unknown"] as const;
export type YuraFailReason = (typeof YURA_FAIL_REASONS)[number];

export type YuraProposalRisk = "low" | "medium" | "high";
/** 누를 수 있는 시간(분). */
export const YURA_PROPOSAL_MINUTES: Record<YuraProposalRisk, number> = { high: 5, low: 10, medium: 10 };
export const YURA_UNDO_MINUTES = 10;
/** 실행 중인 채로 이만큼 지나면 「됐는지 확인하지 못함」으로 읽는다 — 서버 함수의 가장 긴 실행 시간(5분)보다 길게. */
export const YURA_STUCK_MINUTES = 6;
/** 저장된 입력값이 남아 있는 시간 — 그 뒤에는 「다시 확인하기」가 없다(yura_proposal_purge). */
export const YURA_INPUT_HOURS = 24;

/** 카드의 값 — 언어별 글이 아니라 종류와 값. 화면이 사용자 언어 · 회사 시간대로 그린다. */
export type YuraCardValue =
  | { t: "text"; v: string }
  /** 화면 사전의 키. */
  | { t: "key"; v: string; params?: Record<string, string | number> }
  /** YYYY-MM-DD */
  | { t: "date"; v: string }
  /** 이어진 날짜(YYYY-MM-DD, 양 끝 포함) — 나열은 list. */
  | { t: "dates"; from: string; to: string }
  /** ISO 시각 */
  | { t: "time"; v: string }
  | { t: "number"; v: number }
  /** 건물 · 방은 원래 이름 — 화면이 번역한다. */
  | { t: "building"; v: string }
  | { t: "room"; building: string; room: string }
  | { t: "list"; v: YuraCardValue[] };

/** log = 활동 로그의 카드 요약에도 남길 칸(이름 · 글이 아닌 것만 고른다). */
export type YuraCardField = { label: string; value: YuraCardValue; changed?: true; log?: true };
/** 표의 한 줄. 두 칸 표면 after 는 null. id 는 같은 줄을 알아보는 값(값이 바뀌어 새 카드를 만들 때 「새로 바뀜」 표시에 쓴다). */
export type YuraCardChange = { id: string; label: YuraCardValue; before: YuraCardValue | null; after: YuraCardValue | null; changed?: true };
export type YuraCardNotify = { kind: "none" } | { kind: "everyone"; count: number } | { kind: "people"; count: number; names: string[] };
export type YuraCardLink = { href: string; params?: Record<string, string> };

/** 도구가 만드는 부분. */
export type YuraCardContent = {
  /** 문구 묶음의 이름 — 화면이 `<copy>.title` · `.button` · `.done` · `.confirm` 처럼 찾는다. */
  copy: string;
  /** 그 문구에 넣을 값(건수 · 이름). */
  params?: Record<string, YuraCardValue>;
  subtitle?: YuraCardValue[];
  fields: YuraCardField[];
  /** `columns` = 표 머리의 문구 키 — 셋(대상 · 전 · 후) 또는 둘(대상 · 지금 값: 지우기처럼 「후」 가 없는 일). 화면은 처음 몇 줄만 펼친다. */
  table?: { columns: [string, string, string] | [string, string]; rows: YuraCardChange[] };
  /** 나갈 글(공지 · 답장). editable 이면 둘째 확인 전에 고칠 수 있다. */
  body?: { text: string; editable: boolean; maxLength: number; /** 사람이 고쳐 저장한 글(틀이 붙인다). */ edited?: true };
  notify: YuraCardNotify;
  /** 되돌리면 그 사람들에게 알림이 다시 간다. */
  undoNotifies?: boolean;
  /** 회사 밖으로 나가는 곳. channel 은 채널 이름(Airbnb · Booking.com …). */
  outside?: { channel: string; to: string };
  /** 화면에서 직접 확인할 곳. */
  link?: YuraCardLink;
};
/** 저장되는 카드 — 누르는 방식 · 되돌릴 수 있는지는 도구 정의에서 서버가 붙인다. */
export type YuraCard = YuraCardContent & {
  press: "tap" | "hold";
  undoable: boolean;
  /** 하루가 지나 이름 · 글을 비운 카드. 제목 키 · 건수(숫자 params · notify.count) · 누르는 방식 · 값 없이 열리는 link 만 남는다 — 제목 · 상태 · 시각만 그린다. */
  trimmed?: true;
};

export type YuraItemFailure = { label: YuraCardValue; reason: "no_permission" | "not_found" | "failed"; /** 도구만의 까닭 — 문구 키. */ why?: string };
/** `failed` 는 처음 200건까지만(비운 카드는 빈 목록). 전체 수는 `failedCount`. */
export type YuraCounts = { done: number; failed: YuraItemFailure[]; failedCount: number };
export type YuraCardResult = YuraCounts & {
  /** 끝난 뒤 문구에 넣을 값. */
  params?: Record<string, YuraCardValue>;
  /** 만들어진 것 · 바뀐 것을 여는 화면. */
  link?: YuraCardLink;
  /** 못 한 까닭을 도구가 더 말한 것 — 문구 키(연차 한도 초과 · 본인 신청 …). `reason` 의 말 대신 쓴다. */
  why?: string;
  /** 다시 해도 같다 — 「다시 확인하기」를 보이지 않는다. */
  final?: true;
  undo?: YuraCounts;
};

export type YuraCardView = {
  id: string;
  /** 이 카드가 붙는 답. 한 답 아래 여러 장이면 만든 순서대로. */
  messageId: string;
  tool: string;
  risk: YuraProposalRisk;
  /** 시계까지 본 지금 상태. */
  status: YuraProposalStatus;
  reason: YuraFailReason | null;
  card: YuraCard;
  createdAt: string;
  /** 이 답을 만든 때의 서버 시각 — 남은 시간은 기기 시계가 아니라 이 값과의 차이로 센다. */
  serverNow: string;
  expiresAt: string;
  finishedAt: string | null;
  /** 지금 되돌릴 수 있으면 그 마감. */
  undoUntil: string | null;
  result: YuraCardResult | null;
  canRecheck: boolean;
  replacedBy: string | null;
};

/** 화면에 주는 칸만 — 입력값 · 바꾸기 전 값 · 되돌릴 자료 · 지문은 들어 있지 않다. */
export type YuraCardRow = {
  id: string;
  message_id: string;
  tool_name: string;
  risk: YuraProposalRisk;
  card: YuraCard;
  status: YuraProposalStatus;
  reason: YuraFailReason | null;
  expires_at: string;
  claimed_at: string | null;
  finished_at: string | null;
  result: YuraCardResult | null;
  undo_until: string | null;
  replaced_by: string | null;
  created_at: string;
};

function clockStatus(row: YuraCardRow, now: number): Pick<YuraCardView, "status" | "reason"> {
  if (row.status === "pending" && Date.parse(row.expires_at) <= now) return { reason: null, status: "expired" };
  if ((row.status === "executing" || row.status === "undoing") && Date.parse(row.claimed_at ?? row.created_at) + YURA_STUCK_MINUTES * 60_000 <= now) {
    return { reason: row.status === "undoing" ? "undo_unknown" : null, status: "unknown" };
  }
  return { reason: row.reason, status: row.status };
}

export function toYuraCardView(row: YuraCardRow, now: Date): YuraCardView {
  const at = now.getTime();
  const { reason, status } = clockStatus(row, at);
  const undoable = (status === "executed" || status === "partial") && row.undo_until !== null && Date.parse(row.undo_until) > at;
  const nothingChanged = status === "expired" || (status === "failed" && (reason === "failed" || reason === "send_failed" || reason === "company_changed") && !row.result?.final);
  return {
    canRecheck: nothingChanged && row.replaced_by === null && Date.parse(row.created_at) + YURA_INPUT_HOURS * 3_600_000 > at,
    card: row.card,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    finishedAt: row.finished_at,
    id: row.id,
    messageId: row.message_id,
    reason,
    replacedBy: row.replaced_by,
    result: row.result,
    risk: row.risk,
    serverNow: now.toISOString(),
    status,
    tool: row.tool_name,
    undoUntil: undoable ? row.undo_until : null,
  };
}

/** 키 순서와 상관없는 글 — 지문 · 값 비교용(jsonb 는 키 순서를 바꾼다). */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((item) => canonicalJson(item ?? null)).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).filter(([, item]) => item !== undefined);
    return `{${entries.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

/** 값이 바뀌어 새로 만든 카드에 「새로 바뀜」 을 단다 — 앞 카드의 같은 줄 · 같은 칸과 다른 것. */
export function markChanged(card: YuraCard, previous: YuraCard): YuraCard {
  const rows = new Map(previous.table?.rows.map((row) => [row.id, canonicalJson(row.before)]));
  const fields = new Map(previous.fields.map((field) => [field.label, canonicalJson(field.value)]));
  return {
    ...card,
    fields: card.fields.map((field) => (fields.get(field.label) === canonicalJson(field.value) ? field : { ...field, changed: true })),
    ...(card.table ? { table: { ...card.table, rows: card.table.rows.map((row) => (rows.get(row.id) === canonicalJson(row.before) ? row : { ...row, changed: true as const })) } } : {}),
  };
}

const OUTCOME: Record<YuraProposalStatus, string> = {
  cancelled: "the person closed it, nothing was done",
  executed: "the person confirmed it and it was done",
  executing: "the person confirmed it and it is still running",
  expired: "it expired before the person confirmed it, nothing was done",
  failed: "the person confirmed it but it did not go through, nothing was changed",
  partial: "the person confirmed it and only part of it was done",
  pending: "it is waiting for the person to confirm",
  undoing: "it was done and is being undone now",
  undone: "it was done and then the person undid it",
  unknown: "the person confirmed it but it is not known whether it went through",
};

/** 다음 질문 때 모델이 아는 사실 한 줄 — 도구 이름 · 상태 · 까닭 코드 · 건수뿐이다(이름 · 글 같은 바깥 값은 싣지 않는다). */
export function yuraCardFact(view: Pick<YuraCardView, "tool" | "status" | "reason" | "result">): string {
  const outcome = view.reason === "new_card" ? "a newer card replaced it, nothing was done" : view.reason === "undo_unknown" ? "it was done, and it is not known whether undoing it worked" : OUTCOME[view.status];
  const undo = view.status === "undone" ? view.result?.undo : undefined;
  if (undo && undo.failedCount > 0) return `${view.tool}: it was done and then the person undid only part of it (${undo.done} undone, ${undo.failedCount} not undone)`;
  const counts = view.result && view.status === "partial" ? ` (${view.result.done} done, ${view.result.failedCount} not done)` : "";
  const code = view.reason && view.reason !== "new_card" && view.reason !== "undo_unknown" ? ` [${view.reason}]` : "";
  return `${view.tool}: ${outcome}${counts}${code}`;
}
