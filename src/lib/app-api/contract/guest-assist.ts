// R2-4 2차 — 손님 메시지 대화 화면의 도움 기능(`/api/app/v1/guest-messages/…`) 주소 · 요청 · 응답 약속. 서버 모듈 없음(규칙은 `errors.ts` 머리).
//
// 모바일 웹 대화 화면에 있는 것만이다: AI 도움(추천 · 초안 · 평가) · 정해 둔 문구/건물 정보 넣기 · 출입 번호 보기 · 이 대화의 AI 상태 ·
// 대화에서 업무 만들기 · 「받는 통로 멈춤」 경고와 「지금 확인하기」. 과거 답장 후보(피드백) · 설정은 웹에 남는다.
// 권한 · 부작용은 서버가 웹 액션과 같은 본체로 처리하고, 성공 응답 모양도 웹 반환값과 같다(`src/lib/app-api/guest-assist.ts` 가 컴파일 때 확인).
//
// 앱이 지킬 것
//  - 회사 id 는 보내지 않는다. 주소의 id(대화 · 초안 · 근거 항목)는 세션 회사 안에서 다시 확인된다 — 다른 회사 것 · 없는 것은 같은 404.
//  - **단계**: 쓰기(초안 · 평가 · AI 멈추기/켜기 · 업무 만들기 · 지금 확인하기)와 **출입 번호가 실리는 응답**(출입 번호 보기 · 넣기 목록)과
//    AI 추천(바깥 서비스를 부를 수 있다) · **근거 글**(회사 지식 원문)은 `strict` — 403 `disabled` · `locked` 는 로그아웃, 503 `unavailable`
//    (까닭 없음)은 「잠깐 뒤 다시」. AI 상태 보기 · 업무 양식 · 멈춤 경고는 `read`.
//  - **자동 재시도 금지**: 초안 만들기(`assist/draft` — 부를 때마다 회사의 이번 달 AI 사용량이 든다) · 평가(`feedback`) · 지금 확인하기
//    (`check-now` — Beds24 조회 한도를 쓴다, 1분에 한 번). 응답을 못 받았으면 사용자가 다시 누르게 한다.
//  - **업무 만들기**는 양식을 열 때 `submissionId`(uuid)를 하나 만들고 그 양식이 끝날 때까지 같은 값을 쓴다. **네 종류 모두**(수리 · 분실물 ·
//    할 일 · 컴플레인) 같은 사람이 같은 `submissionId` 로 다시 보내면 **한 건**이다(10분 안, 로컬 실제 DB 로 확인 2026-12-24) — 응답을 못
//    받았으면 같은 값으로 다시 보내도 된다(같은 `targetId` 가 온다). 10분이 지났으면 자동으로 다시 보내지 않는다.
//      · 같은 값을 **다른 대화**로 보내면 새 업무는 안 생기고 200 + `linkFailed: true`(연결은 처음 대화에만 남는다) — 양식마다 새 값을 쓴다.
//      · **다른 사람**이 같은 값을 보내면 아무것도 안 생긴다: 컴플레인은 409 `task_conflict`, 수리 · 분실물 · 할 일은 500 `failed`(까닭 없음).
//  - AI 멈추기/켜기 · 읽기 주소는 다시 불러도 된다.
//  - **출입 번호는 화면에만**: 응답의 `code` · `staffCodes` 를 기기에 저장 · 기록하지 않는다. 주소 · 쿼리에 넣지 않는다(그래서 `POST` 다).
//  - 오류는 `{ok:false, errorKey, reason?}` — `reason` 이 있으면 그 까닭이 우선이고, 모르는 `reason` 은 `errorKey` 의 기본 문구로 그린다.
import type { AppApiError, AppApiErrorKey } from "./errors";
import { parseGuestConversationId } from "./guest-messages";

// ── 오류의 까닭 ───────────────────────────────────────────────────────────────────────────────────

/** 까닭(`reason`) → 함께 오는 `errorKey`. 웹 화면이 구분하는 것과 같다. */
export const GUEST_ASSIST_REASON_ERROR = {
  /** 이번 달 AI 초안 한도를 다 썼다(추천 문구는 계속 쓸 수 있다). */
  cap: "rate_limited",
  /** AI 를 쓸 수 없다 — 회사가 AI 를 켜지 않았거나(동의 · 멈춤) 바깥 서비스가 답하지 않는다. 계정 확인 실패(까닭 없는 503)와 다르다. */
  assist_unavailable: "unavailable",
  /** 회사의 해외 AI 처리 동의가 살아 있지 않다 — 다시 눌러도 풀리지 않으니 다시 시도 없이 까닭만 보여 준다. */
  consent_required: "unavailable",
  /** 「지금 확인하기」를 방금 누군가 눌렀다(회사마다 1분에 한 번). `retryAfterSeconds` 가 같이 온다. */
  too_soon: "rate_limited",
  /** 업무 제목이 비었다. */
  missing_title: "invalid_request",
  /** 수리 · 분실물 — 건물을 고르지 않았다. */
  missing_building: "invalid_request",
  /** 그 건물에 없는 방. */
  invalid_room: "invalid_request",
  /**
   * 같은 `submissionId` 의 업무를 이 사람이 방금(10분 안) 만든 것으로 볼 수 없다 — 양식을 새로 연다(새 `submissionId`).
   * 지금은 **컴플레인**에서만 온다(수리 · 분실물 · 할 일의 같은 경우는 500 `failed`).
   */
  task_conflict: "conflict",
} as const satisfies Record<string, AppApiErrorKey>;

export type AppGuestAssistReason = keyof typeof GUEST_ASSIST_REASON_ERROR;
export type AppGuestAssistError = AppApiError & { reason?: AppGuestAssistReason | (string & {}) };

export const GUEST_ASSIST_LIMITS = {
  /** 업무에 붙일 손님 말 수. */
  taskMaxMessages: 20,
  /** 업무 만들기 요청 몸통의 크기(JSON 전체, **UTF-8 바이트** — 이름은 그대로 두었다). 넘으면 400. */
  taskBodyMaxChars: 64 * 1024,
  /** 「지금 확인하기」 간격(초). */
  checkNowIntervalSeconds: 60,
} as const;

type AppGuestLang = "ko" | "ja" | "en";

// ── AI 도움 ───────────────────────────────────────────────────────────────────────────────────────

export type AppGuestAssistSuggestion = { savedReplyId: string; title: string; /** 0~1 — 화면은 순서만 쓴다. */ score: number };
export type AppGuestAssistSimilar = {
  conversationId: string;
  /** 정본 건물 이름 — `/me` 의 `buildingNames` 로 바꿔 그린다. */
  propertyName: string | null;
  askedAt: string;
  question: string;
  reply: string | null;
};
/** `none` = 답이 필요 없는 마지막 말 · `unavailable` = 권한 없음 · 꺼짐 · 실패 — 둘 다 도우미 줄을 숨긴다(오류로 그리지 않는다). */
export type AppGuestAssistOverview =
  | { kind: "none" }
  | { kind: "unavailable" }
  | {
      kind: "ready";
      /** 이 묶음이 가리키는 손님 말 — 바뀌면 다시 부른다. */
      messageId: string;
      suggestions: AppGuestAssistSuggestion[];
      similar: AppGuestAssistSimilar[];
      /** 이번 달 한도에 닿음 — 「초안 만들기」 대신 한도 안내. */
      capReached: boolean;
    };
/** `GET …/conversations/:id/assist` */
export type AppGuestAssistOverviewSuccess = { ok: true; overview: AppGuestAssistOverview };

export type AppGuestAssistCheck = { text: string; why: string };
/** `POST …/conversations/:id/assist/draft`(몸통 없음) — `draft` = 초안, `direct` = 「직접 확인이 필요해요」(초안 없음). */
export type AppGuestAssistDraftSuccess =
  | {
      ok: true;
      kind: "draft";
      /** 이 초안으로 답장을 보낼 때 `assistDraftId` 로 싣는다. */
      draftId: string;
      text: string;
      lang: AppGuestLang;
      checks: AppGuestAssistCheck[];
      needsHuman: boolean;
      reason: string | null;
      /** 남은 빈칸(「[출입 비밀번호]」 등) — 남은 채 보내면 답장이 400 `assist_placeholder`. */
      placeholders: string[];
    }
  | { ok: true; kind: "direct"; draftId: string; reason: string | null };

export const GUEST_ASSIST_WRONG_REASONS = ["fact", "tone", "missing", "other"] as const;
export type AppGuestAssistWrongReason = (typeof GUEST_ASSIST_WRONG_REASONS)[number];
/** `POST …/assist-drafts/:id/feedback` — `wrong` = 「틀렸어요」(까닭 필수) · `discarded` = 초안 버림. */
export type AppGuestAssistFeedbackRequest = { kind: "wrong"; reason: AppGuestAssistWrongReason } | { kind: "discarded" };
export type AppGuestAssistOk = { ok: true };

// ── 넣기 목록 · 출입 번호 ─────────────────────────────────────────────────────────────────────────

export const GUEST_INSERT_KEYS = ["wifi", "checkIn", "checkOut", "luggage", "parking", "trash", "directions", "freeText"] as const;
export type AppGuestInsertKey = (typeof GUEST_INSERT_KEYS)[number];
export type AppGuestInsertItem = { key: AppGuestInsertKey; /** 빈 칸이면 null(흐리게). */ text: string | null; lang: AppGuestLang | null };
export const GUEST_SAVED_REPLY_VARIABLES = ["guest_name", "checkin_date", "checkout_date", "nights", "building", "room"] as const;
export type AppGuestSavedReplyVariable = (typeof GUEST_SAVED_REPLY_VARIABLES)[number];

export type AppGuestComposerInserts = {
  building: {
    canonicalName: string;
    inserts: Record<AppGuestLang, AppGuestInsertItem[]>;
    /** 직원용 출입 번호 — 볼 권한이 없으면 빈 목록. 기기에 남기지 않는다. */
    staffCodes: Array<{ label: string; code: string }>;
  } | null;
  replies: Array<{
    id: string;
    title: string;
    /** 채우지 못한 변수가 `missing` 에 남는다. 그 언어 글이 없으면 null. */
    byLang: Record<AppGuestLang, { text: string; lang: AppGuestLang; missing: AppGuestSavedReplyVariable[] } | null>;
  }>;
  canEditBuilding: boolean;
};
/** `GET …/conversations/:id/inserts` */
export type AppGuestInsertsSuccess = { ok: true; data: AppGuestComposerInserts };

export type AppGuestAccessCode = { kind: "shared" | "room"; label: string; code: string };
/** `POST …/conversations/:id/access-codes`(몸통 없음) — 「번호 보기」를 누를 때만 부른다. */
export type AppGuestAccessCodesSuccess = { ok: true; codes: AppGuestAccessCode[] };

// ── 이 대화의 AI 상태 ─────────────────────────────────────────────────────────────────────────────

export type AppGuestEvidenceChip = {
  kind: "kb" | "reference";
  id: string;
  name: string;
  topicKey: string;
  sourceId: string | null;
  page: number | null;
  scope: "org" | "building" | "room";
  buildingId: string | null;
  roomId: string | null;
  deleted: boolean;
};
export type AppGuestMessageProvenance = {
  messageId: string;
  source: "auto_rule" | "staff" | "ai_draft" | "ai_auto" | null;
  runId: string | null;
  decision: "draft" | "auto" | "handoff" | null;
  evidence: AppGuestEvidenceChip[];
  referenceConflict: boolean;
};
export type AppGuestConversationAiView = {
  paused: boolean;
  pausedByName: string | null;
  /** 멈추기/켜기를 할 수 있나 — 서버 판정과 같은 값. */
  canToggle: boolean;
  /** 앱에서는 늘 false(지원 보기는 웹에만 있다). */
  supportView: boolean;
  kbEmpty: boolean;
  humanActive: { name: string | null } | null;
  handoff: { id: string; reasonCode: string } | null;
  provenance: AppGuestMessageProvenance[];
};
/** `GET …/conversations/:id/ai` */
export type AppGuestAiViewSuccess = { ok: true; view: AppGuestConversationAiView };
/** `PUT …/conversations/:id/ai` — `paused: true` = 이 대화만 AI 끔(다시 켤 때까지) · `false` = 다시 켬. */
export type AppGuestAiToggleRequest = { paused: boolean };
export type AppGuestAiToggleSuccess = { ok: true; pausedUntil: string | null };

export type AppGuestEvidenceText = { id: string; topicKey: string; scope: "org" | "building" | "room"; inUse: boolean; lang: string | null; body: string | null };
/** `GET …/kb-evidence/:id` — 근거 칩(`kind: "kb"`)을 눌렀을 때의 글. `strict`. */
export type AppGuestEvidenceTextSuccess = { ok: true; item: AppGuestEvidenceText };

// ── 대화에서 업무 만들기 ──────────────────────────────────────────────────────────────────────────

export const GUEST_TASK_KINDS = ["maintenance", "lost_found", "task", "complaint"] as const;
export type AppGuestTaskKind = (typeof GUEST_TASK_KINDS)[number];
/** `GET …/conversations/:id/task-form` — `kinds` 가 비면 버튼을 숨긴다. 건물 이름은 정본(그릴 때 `buildingNames`). */
export type AppGuestTaskFormSuccess = {
  ok: true;
  kinds: AppGuestTaskKind[];
  places: Array<{ propertyName: string; rooms: string[] }>;
  place: { propertyName: string; roomLabel: string | null } | null;
  stayingNow: boolean;
};
/** `POST …/conversations/:id/tasks` */
export type AppGuestTaskCreateRequest = {
  kind: AppGuestTaskKind;
  /** 양식 하나에 uuid 하나. */
  submissionId: string;
  title: string;
  body?: string;
  /** 고른 손님 말(이 대화의 손님 말만, 최대 20). */
  messageIds?: string[];
  urgent?: boolean;
  category?: string;
  /** 정본 건물 이름 · 방 라벨(`task-form` 의 값 그대로). */
  propertyName?: string | null;
  roomLabel?: string | null;
  buildingOnly?: boolean;
};
export type AppGuestTaskCreateInput = {
  kind: AppGuestTaskKind;
  submissionId: string;
  title: string;
  body: string;
  messageIds: string[];
  urgent: boolean;
  category: string;
  propertyName: string | null;
  roomLabel: string | null;
  buildingOnly: boolean;
};
export type AppGuestTaskCreateSuccess = {
  ok: true;
  kind: AppGuestTaskKind;
  targetId: string;
  /** 웹 주소 — 앱은 `mobileHref` 를 앱 안 웹 화면으로 연다. */
  adminHref: string;
  mobileHref: string;
  /** 업무는 만들었지만 대화에 잇지 못했다(드묾) — 알린다. */
  linkFailed: boolean;
};

// ── 받는 통로 멈춤 ────────────────────────────────────────────────────────────────────────────────

export type AppGuestStallNotice = {
  /** true 일 때만 경고 줄을 그린다. */
  stalled: boolean;
  /** 한 번도 받은 적 없음. */
  never: boolean;
  hoursSince: number | null;
  lastWebhookAt: string | null;
  lastReconcileAt: string | null;
  stallHours: number;
};
/** `GET …/stall` — 관리 권한이 없으면 `stall: null`(줄 숨김). */
export type AppGuestStallSuccess = { ok: true; stall: AppGuestStallNotice | null };
/** `POST …/check-now`(몸통 없음) — 관리 권한만. `skipped` · `stoppedEarly` 는 까닭 키(모르는 값이면 일반 문구). */
export type AppGuestCheckNowSuccess = {
  ok: true;
  pages: number;
  fetched: number;
  added: number;
  skipped: "paused" | "cooldown" | "low_credit" | "missing_env" | "token" | null;
  stoppedEarly: "low_credit" | "rate_limited" | "http_error" | "request_error" | "max_pages" | "time_budget" | null;
};

// ── 요청 읽기 ─────────────────────────────────────────────────────────────────────────────────────

type Parsed<T> = { ok: true; value: T } | { ok: false };
const FAIL = { ok: false } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** 주소의 id(대화 · 초안 · 근거 항목) — uuid 가 아니면 null. */
export const parseGuestAssistId = parseGuestConversationId;

export function parseGuestAssistFeedbackRequest(body: unknown): Parsed<AppGuestAssistFeedbackRequest> {
  if (!isRecord(body)) return FAIL;
  if (body.kind === "discarded") return { ok: true, value: { kind: "discarded" } };
  if (body.kind !== "wrong") return FAIL;
  const reason = GUEST_ASSIST_WRONG_REASONS.find((item) => item === body.reason);
  return reason ? { ok: true, value: { kind: "wrong", reason } } : FAIL;
}

export function parseGuestAiToggleRequest(body: unknown): Parsed<AppGuestAiToggleRequest> {
  if (!isRecord(body) || typeof body.paused !== "boolean") return FAIL;
  return { ok: true, value: { paused: body.paused } };
}

const TEXT_MAX = 20_000;
function optionalString(value: unknown, max: number): string | null | false {
  if (value === undefined || value === null) return null;
  return typeof value === "string" && value.length <= max ? value : false;
}
function optionalBoolean(value: unknown): boolean | null {
  if (value === undefined || value === null) return false;
  return typeof value === "boolean" ? value : null;
}

/** 아는 칸의 틀린 모양은 실패, 모르는 칸은 무시(회사 id · 대화 id 를 넣어도 쓰지 않는다). 제목이 빈 것은 서버가 `missing_title` 로 답한다. */
export function parseGuestTaskCreateRequest(body: unknown): Parsed<AppGuestTaskCreateInput> {
  if (!isRecord(body)) return FAIL;
  const kind = GUEST_TASK_KINDS.find((item) => item === body.kind);
  const submissionId = parseGuestConversationId(body.submissionId);
  if (!kind || !submissionId) return FAIL;
  const title = optionalString(body.title, TEXT_MAX);
  const text = optionalString(body.body, TEXT_MAX);
  const category = optionalString(body.category, 80);
  const propertyName = optionalString(body.propertyName, 200);
  const roomLabel = optionalString(body.roomLabel, 200);
  const urgent = optionalBoolean(body.urgent);
  const buildingOnly = optionalBoolean(body.buildingOnly);
  if (title === false || text === false || category === false || propertyName === false || roomLabel === false || urgent === null || buildingOnly === null) return FAIL;
  let messageIds: string[] = [];
  if (body.messageIds !== undefined && body.messageIds !== null) {
    if (!Array.isArray(body.messageIds) || body.messageIds.length > GUEST_ASSIST_LIMITS.taskMaxMessages) return FAIL;
    const ids = body.messageIds.map((id) => parseGuestConversationId(id));
    if (!ids.every((id): id is string => id !== null)) return FAIL;
    messageIds = ids;
  }
  return {
    ok: true,
    value: { kind, submissionId, title: title ?? "", body: text ?? "", messageIds, urgent, category: category ?? "", propertyName, roomLabel, buildingOnly },
  };
}

export function isGuestAssistReason(value: unknown): value is AppGuestAssistReason {
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(GUEST_ASSIST_REASON_ERROR, value);
}

// ── 주소 ─────────────────────────────────────────────────────────────────────────────────────────

const BASE = "/api/app/v1/guest-messages";
/** id 는 uuid 만 — 아니면 던진다(주소에 다른 글이 실릴 길을 막는다. 1차 계약과 같다). */
function safeId(id: string): string {
  const parsed = parseGuestConversationId(id);
  if (!parsed) throw new Error("guest assist path: id is not a uuid");
  return parsed;
}
const conversation = (id: string) => `${BASE}/conversations/${safeId(id)}`;

/** `GET` AI 추천(문구 · 비슷한 과거 대화 · 한도). */
export const guestAssistPath = (conversationId: string) => `${conversation(conversationId)}/assist`;
/** `POST` 초안 만들기. */
export const guestAssistDraftPath = (conversationId: string) => `${conversation(conversationId)}/assist/draft`;
/** `POST` 초안 평가. */
export const guestAssistFeedbackPath = (draftId: string) => `${BASE}/assist-drafts/${safeId(draftId)}/feedback`;
/** `GET` 넣기 목록(정해 둔 문구 · 건물 정보). */
export const guestInsertsPath = (conversationId: string) => `${conversation(conversationId)}/inserts`;
/** `POST` 출입 번호 보기. */
export const guestAccessCodesPath = (conversationId: string) => `${conversation(conversationId)}/access-codes`;
/** `GET` 이 대화의 AI 상태 · `PUT` 멈추기/켜기. */
export const guestConversationAiPath = (conversationId: string) => `${conversation(conversationId)}/ai`;
/** `GET` 근거 글. */
export const guestEvidenceTextPath = (itemId: string) => `${BASE}/kb-evidence/${safeId(itemId)}`;
/** `GET` 업무 양식 재료. */
export const guestTaskFormPath = (conversationId: string) => `${conversation(conversationId)}/task-form`;
/** `POST` 업무 만들기. */
export const guestTasksPath = (conversationId: string) => `${conversation(conversationId)}/tasks`;
/** `GET` 받는 통로 멈춤 경고. */
export const GUEST_STALL_PATH = `${BASE}/stall`;
/** `POST` 지금 확인하기. */
export const GUEST_CHECK_NOW_PATH = `${BASE}/check-now`;
