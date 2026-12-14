/**
 * 「넘긴 일」 대기함(AI 손님 메시지 묶음 C) — 서버 ↔ 화면 계약. docs/product/51a §3-2 · §4-3 · §9.
 * 순수 타입 · 상수만(서버 · 클라이언트 둘 다 가져다 쓴다).
 */

export type HandoffStatus = "open" | "claimed" | "resolved" | "dismissed";
export type HandoffSeverity = "urgent" | "normal";

/** 사람이 고르는 닫기 이유(결정 1 — 넷 + 기타, 기타는 메모 필수). */
export const HANDOFF_CLOSE_REASONS = ["already_replied", "no_reply_needed", "spam", "handled_elsewhere", "other"] as const;
export type HandoffUserCloseReason = (typeof HANDOFF_CLOSE_REASONS)[number];
/** `inbox_reply` = 메시지함에서 답해 저절로 닫힘(실무 규칙 — 「메시지함에서 답함」). 사람이 고르지 않는다. */
export type HandoffCloseReason = HandoffUserCloseReason | "inbox_reply";

/** 목록 묶음: 아무도 안 맡음 · 내가 맡음 · 다른 사람 · 끝난 일(7일). */
export type HandoffGroup = "unclaimed" | "mine" | "others" | "done";

/** AI 가 근거를 못 찾아 넘긴 일 — 「다음부터 AI가 답하게」를 미리 켜 둔다(결정). */
export const HANDOFF_NO_EVIDENCE_REASON = "no_evidence";

export const HANDOFF_NOTE_MAX = 1000;
export const HANDOFF_DONE_DAYS = 7;
/** 「되돌리기」가 되는 시간(닫은 뒤). */
export const HANDOFF_UNDO_WINDOW_MS = 10 * 60 * 1000;

export type HandoffItem = {
  id: string;
  group: HandoffGroup;
  status: HandoffStatus;
  sourceProduct: "guest_message" | "pricing" | "checkin";
  sourceType: string;
  sourceId: string;
  /** 넘긴 이유 코드(`no_evidence` · `low_confidence` · `forbidden_topic` · `strong_emotion` · `repeat_question` · `send_failed` …). 글자는 화면 사전. */
  reasonCode: string;
  severity: HandoffSeverity;
  /** 같은 대화에 넘긴 횟수(묶임) — 2 이상이면 「N번」. */
  count: number;

  conversationId: string | null;
  guestName: string | null;
  /** `airbnb` · `booking` · … (메시지함 `channel` 그대로). */
  channel: string | null;
  guestLanguage: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  roomLabel: string | null;
  reservationId: string | null;
  /** 건물 — 이름은 그리는 곳에서 `useBuildingName(buildingKey)` 로 바꾼다(정본 이름을 그대로 그리지 않음). */
  buildingId: string | null;
  buildingKey: string | null;
  buildingCanonicalName: string | null;

  /** 처리 기한(회사 설정 급함 15분 · 보통 2시간 기본). 맡은 뒤에도 바뀌지 않는다. */
  dueAt: string | null;
  /** 기한 지남(열림 · 맡음만). 지난 줄은 묶음 안 맨 위 · 빨강, 다시 울리지 않는다. */
  overdue: boolean;
  /** 안 맡은 줄만 — 알림이 다음 사람에게 넘어가는 시각(「N분 뒤 다음 사람에게」). 더 넘길 사람이 없으면 null. */
  nextEscalationAt: string | null;

  assignedTo: string | null;
  assignedToName: string | null;
  assignedToMe: boolean;
  claimedAt: string | null;

  /** 넘긴 뒤 손님이 또 보냄 — 새 메시지 점. 맡은 사람이 대화를 열면(`markHandoffSeen`) 꺼진다. */
  hasNewGuestMessage: boolean;
  lastGuestMessageAt: string | null;

  note: string | null;
  closeReason: HandoffCloseReason | null;
  resolvedAt: string | null;
  resolvedByName: string | null;
  /** 지금 「되돌리기」가 되는가(끝난 일 · 닫은 지 10분 안). */
  undoable: boolean;

  /** 「다음부터 AI가 답하게」 미리 켬(근거 없음으로 넘긴 일만). */
  suggestSaveAsKb: boolean;

  createdAt: string;
  updatedAt: string;
};

export type HandoffQueue = {
  unclaimed: HandoffItem[];
  mine: HandoffItem[];
  others: HandoffItem[];
  /** 끝난 일 — 최근 7일, 닫은 시각 최신순. */
  done: HandoffItem[];
  counts: { unclaimed: number; mine: number; others: number; done: number; overdue: number };
  /** 서버 시각 — 화면의 「N분 뒤」 · 기한 계산 기준. */
  serverNow: string;
};

export type HandoffErrorKey =
  | "forbidden"
  | "invalid"
  | "not_found"
  /** 동시 맡기에서 졌다 — 「방금 ○○님이 맡았어요」(오류 창 없이). `claimedByName` 이 같이 온다. */
  | "already_claimed"
  /** 이미 끝난 일. */
  | "already_closed"
  /** 기타 이유인데 메모가 없음. */
  | "note_required"
  /** 되돌리기 시간이 지남 · 이미 다시 열림. */
  | "undo_expired"
  /** 되돌리려는데 같은 대화에 새 넘긴 일이 이미 열려 있음. */
  | "superseded"
  /** 손님에게 보내기 실패 — 일은 그대로 열려 있고 화면은 쓴 글을 지킨다. `sendErrorKey` 에 메시지함 오류 키. */
  | "send_failed"
  | "failed";

export type HandoffFailure = { ok: false; error: HandoffErrorKey };

export type ListHandoffsResult = ({ ok: true } & HandoffQueue) | HandoffFailure;
export type GetHandoffResult = { ok: true; item: HandoffItem; serverNow: string } | HandoffFailure;
export type ClaimHandoffResult =
  | { ok: true; item: HandoffItem }
  | { ok: false; error: "already_claimed"; claimedByName: string | null }
  | HandoffFailure;
export type TakeOverHandoffResult = { ok: true; item: HandoffItem } | HandoffFailure;
export type CloseHandoffResult = { ok: true; item: HandoffItem } | HandoffFailure;
export type UndoCloseHandoffResult = { ok: true; item: HandoffItem } | HandoffFailure;
/**
 * 보내고 닫기 결과. 답장이 나갔으면 늘 `ok: true, sent: true`.
 * - `closed: true` — 내가 닫음(「닫았어요 · 되돌리기」).
 * - `closed: false` — 답장은 나갔지만 그 사이 남이 가져갔거나(`taken_over`) 남이 이미 닫아서(`closed_elsewhere`) 닫지 않음.
 *   `item` 은 지금 줄(남이 맡은 · 남이 닫은 상태) — 되돌리기를 띄우지 않는다.
 */
export type SendAndCloseHandoffResult =
  | {
      ok: true;
      sent: true;
      closed: true;
      item: HandoffItem;
      /** 이 답장으로 닫힌 넘긴 일 전부 — 이 일이 맨 앞, 같은 대화의 다른 열린 일도 같이(메시지함과 같음). 되돌리기는 전부에. */
      closedHandoffIds: string[];
      outboxId: string;
      sendEnabled: boolean;
      kbCandidateId: string | null;
    }
  | {
      ok: true;
      sent: true;
      closed: false;
      reason: "taken_over" | "closed_elsewhere";
      item: HandoffItem;
      outboxId: string;
      sendEnabled: boolean;
      kbCandidateId: null;
    }
  | { ok: false; error: "send_failed"; sendErrorKey: string }
  | HandoffFailure;
/** `cleared` = 점을 실제로 껐는가(남이 맡은 일 · 본 뒤 온 손님 말이면 false). */
export type MarkHandoffSeenResult = { ok: true; cleared: boolean } | HandoffFailure;
