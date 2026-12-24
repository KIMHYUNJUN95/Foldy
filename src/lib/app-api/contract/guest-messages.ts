// R2-3 — 손님 메시지 읽기(`/api/app/v1/guest-messages/…`)의 주소 · 요청 · 응답 · 실시간 약속. 서버 모듈 없음(규칙은 `errors.ts` 머리).
//
// 응답 모양은 웹 화면이 서버 액션에서 받는 것과 같다 — 서버 쪽 `src/lib/app-api/guest-messages.ts` 가 서버 타입과 이 파일의 타입이
// 글자 하나까지 같은지 컴파일 때 확인한다(한쪽만 바뀌면 `tsc` 가 멈춘다).
//
// 옛 앱이 남는다 — 그래서:
//  - 서버는 필드를 **더하기만** 한다. 앱은 모르는 필드를 무시한다.
//  - 값 목록(채널 · 상태 · 건너뛴 까닭 …)에 새 값이 생길 수 있다. 앱은 모르는 값을 「그 밖」으로 그리고 멈추지 않는다.
//  - 주소는 아래 함수로만 만든다. 실시간 토픽 · 이벤트 이름은 응답의 `live` 로만 받는다(앱이 조립하지 않는다).
import type { AppApiError } from "./errors";

// ── 한도 ─────────────────────────────────────────────────────────────────────────────────────────

export const GUEST_MESSAGES_LIMITS = {
  /** 건물 필터 글자 수. */
  buildingMaxLength: 120,
  /** 처리 끝 커서 글자 수. */
  cursorMaxLength: 80,
  /** 검색어 — 공백을 뺀 글자 수가 이만큼은 돼야 한다. */
  searchQueryMinLength: 2,
  /** 검색어 글자 수(공백을 하나로 줄인 뒤). */
  searchQueryMaxLength: 60,
  /** 줄 다시 읽기 한 번의 대화 수. */
  rowsMaxIds: 50,
  /** 실시간 신호가 한꺼번에 이보다 많은 대화를 건드리면 줄 다시 읽기 대신 목록 전체를 다시 읽는다. */
  liveMaxKeys: 40,
  /** 처리 끝 한 쪽의 줄 수. */
  donePageSize: 200,
  /** 대화 한 건에 실리는 메시지 수(최근 것부터). */
  threadMessageLimit: 300,
  /** 저장된 사진(`stored: true`) 서명 주소의 수명(초) — 지나면 대화를 다시 읽는다. 응답의 `mediaExpiresAt` 이 그 시각이다. */
  mediaUrlTtlSeconds: 1800,
} as const;

// ── 값 목록 ───────────────────────────────────────────────────────────────────────────────────────

export const GUEST_STATUS_FILTERS = ["awaiting", "snoozed", "done", "all"] as const;
export type AppGuestStatusFilter = (typeof GUEST_STATUS_FILTERS)[number];

export const GUEST_CHANNEL_FILTERS = ["all", "airbnb", "booking", "direct", "other"] as const;
export type AppGuestChannelFilter = (typeof GUEST_CHANNEL_FILTERS)[number];

export type AppGuestChannelKey = "airbnb" | "booking" | "expedia" | "agoda" | "vrbo" | "direct" | "other";

// ── 응답 모양 ─────────────────────────────────────────────────────────────────────────────────────

/** 목록 줄 하나. */
export type AppGuestConversationRow = {
  id: string;
  guestName: string | null;
  channel: AppGuestChannelKey | null;
  /** 저장된 상태. */
  state: "awaiting" | "snoozed" | "done";
  snoozeUntil: string | null;
  /** 건물 이름 — 회사가 넣은 기준 이름 그대로(데이터). */
  propertyName: string | null;
  roomLabel: string | null;
  bookingStatus: string | null;
  /** `YYYY-MM-DD`. */
  checkInDate: string | null;
  checkOutDate: string | null;
  guestLanguage: string | null;
  lastMessageAt: string | null;
  lastGuestAt: string | null;
  lastLine: { direction: "guest" | "host" | "internal" | "system"; body: string } | null;
  /** 화면에 그리는 상태(나중에 보기가 끝났으면 `awaiting`). */
  status: "awaiting" | "done" | "snoozed";
  lastReplyAt: string | null;
  /** 보내기 큐 알림 — 실패 · 결과 모름 · 대기. */
  outboxAlert: "failed" | "uncertain" | "queued" | null;
  /** 답장을 보낼 수 없는 까닭. */
  replyBlock: "direct_booking" | "unknown_channel" | null;
};

export type AppGuestMessageImage = {
  sourceUrl: string;
  /** 작은 그림 주소(서명 주소면 30분 뒤 만료). */
  thumb: string;
  full: string;
  fallback: string | null;
  stored: boolean;
  unavailable: boolean;
  outgoing?: boolean;
};

export type AppGuestMessageOutbox = {
  id: string;
  kind: "reply" | "auto" | "ai";
  status: "queued" | "sending" | "sent" | "uncertain" | "failed" | "cancelled";
  errorCode: string | null;
  nextTryAt: string | null;
  retryable: boolean;
  locked: boolean;
  replyGroupId?: string | null;
};

export type AppGuestMessage = {
  id: string;
  direction: "guest" | "host" | "internal" | "system";
  body: string;
  bodyTranslated: string | null;
  translatedLang: string | null;
  bodyLang: string | null;
  sentAt: string;
  authorName: string | null;
  attachmentCount: number;
  images: AppGuestMessageImage[];
  outbox: AppGuestMessageOutbox | null;
};

export type AppGuestReservationSummary = {
  /** Foldy 예약 줄 id — 예약과 아직 이어지지 않은 대화는 null. */
  reservationId: string | null;
  propertyName: string | null;
  roomLabel: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  nights: number | null;
  adults: number | null;
  children: number | null;
  totalGuests: number | null;
  bookingStatus: string | null;
  channel: AppGuestChannelKey | null;
  guestLanguage: string | null;
  /** Beds24 예약 번호(항상 있다). 화면에는 `channelReference` 가 있으면 그쪽을 크게. */
  bookingNumber: string;
  channelReference: string | null;
  guestEmail: string | null;
  guestCountry: { code: string; source: "language" | "phone" | "channel" | "passport" } | null;
};

/** 자동 안내 실행 줄. */
export type AppGuestAutoRun = {
  id: string;
  ruleId: string;
  ruleName: string;
  providerBookingId: string;
  conversationId: string | null;
  guestName: string | null;
  propertyName: string | null;
  roomLabel: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  channel: string | null;
  scheduledAt: string;
  status: "scheduled" | "skipped" | "paused" | "queued" | "sent" | "failed" | "cancelled";
  skipReason:
    | "empty_variable"
    | "direct_booking"
    | "unknown_channel"
    | "cancelled"
    | "past_due"
    | "no_body"
    | "rule_disabled"
    | "not_target"
    | null;
  missingVariables: string[];
  paused: boolean;
  /** 큐에 넣은 뒤의 발송 상태. */
  outboxStatus: AppGuestMessageOutbox["status"] | null;
};

/** 대화에서 만든 업무(유지보수 · 분실물 · 할 일 · 컴플레인) 줄. */
export type AppGuestThreadLink = {
  id: string;
  targetType: "maintenance" | "lost_found" | "task" | "complaint";
  targetId: string;
  messageId: string | null;
  createdAt: string;
  title: string | null;
  state: { status: string; done: boolean; doneAt: string | null; deleted: boolean };
};

/** 업무가 끝났을 때 권하는 답장 초안. */
export type AppGuestResolvedDraft = {
  linkId: string;
  targetType: "maintenance" | "lost_found" | "task" | "complaint";
  texts: { ko: string; ja: string; en: string };
  fromSavedReply: boolean;
};

export type AppGuestThread = {
  conversation: AppGuestConversationRow;
  /** 오래된 것부터, 최대 `threadMessageLimit` 개. */
  messages: AppGuestMessage[];
  reservation: AppGuestReservationSummary;
  /** 이 회사에서 답장 보내기가 켜져 있는가. */
  sendEnabled: boolean;
  autoRuns: AppGuestAutoRun[];
  links: AppGuestThreadLink[];
  resolvedDraft: AppGuestResolvedDraft | null;
  /** 열려 있는 「넘긴 일」 — 답장 권한이 있는 사람에게만 실린다. */
  openHandoff?: { id: string; status: "open" | "claimed" } | null;
};

/** 실시간 구독에 쓸 값 — 서버가 지금 회사 것으로 채운다. 아래 「실시간」 참고. */
export type AppGuestLive = {
  /** private broadcast 토픽. 이 값 그대로 구독한다. */
  topic: string;
  /** broadcast 이벤트 이름. */
  event: string;
  /** 신호를 거를 회사 id — `parseGuestLiveSignal` 의 두 번째 값으로 넘긴다. */
  organizationId: string;
};

export type AppGuestConversationListSuccess = {
  ok: true;
  rows: AppGuestConversationRow[];
  /** 답 기다리는 대화 수(목록 머리). */
  awaitingCount: number;
  /** 건물 필터 후보(기준 이름). */
  buildings: string[];
  /** 처리 끝 다음 쪽 커서. */
  doneCursor: string | null;
  doneHasMore: boolean;
  /** 메뉴 배지 숫자 — 못 셌으면 없다(그때 앱은 지금 숫자를 그대로 둔다). */
  navAwaitingCount?: number;
  live: AppGuestLive;
};
export type AppGuestConversationListResponse = AppGuestConversationListSuccess | AppApiError;

export type AppGuestConversationMoreSuccess = {
  ok: true;
  rows: AppGuestConversationRow[];
  doneCursor: string | null;
  doneHasMore: boolean;
};
export type AppGuestConversationMoreResponse = AppGuestConversationMoreSuccess | AppApiError;

export type AppGuestRowsSuccess = {
  ok: true;
  /** 다시 읽은 줄 — `matches` 가 false 면 지금 필터에서 빠진 줄이다(목록에서 뺀다). */
  updates: { row: AppGuestConversationRow; matches: boolean }[];
  /** 없어졌거나 볼 수 없는 대화 id(목록에서 뺀다). */
  missing: string[];
  awaitingCount: number;
  navAwaitingCount?: number;
};
export type AppGuestRowsResponse = AppGuestRowsSuccess | AppApiError;

export type AppGuestSearchHit = "name" | "booking" | "place" | "phone" | "email" | "message";
export type AppGuestSearchSuccess = {
  ok: true;
  /** 서버가 다듬은 검색어. */
  query: string;
  results: {
    row: AppGuestConversationRow;
    match: { hits: AppGuestSearchHit[]; snippet: { direction: "guest" | "host" | "internal" | "system"; text: string } | null };
  }[];
  /** 결과가 더 있어 잘렸다. */
  truncated: boolean;
  /** 본문은 최근 것만 찾았다. */
  bodyRecentOnly: boolean;
};
export type AppGuestSearchResponse = AppGuestSearchSuccess | AppApiError;

export type AppGuestConversationSuccess = {
  ok: true;
  thread: AppGuestThread;
  navAwaitingCount?: number;
  /**
   * 이 응답의 서명 주소가 끝나는 시각(ISO). **`stored: true` 인 사진에만 맞는 값이다** — Foldy 저장소에 옮겨 둔 사진의 주소.
   * 나머지(`stored: false` — 채널이 준 주소 등)는 이보다 일찍 끝날 수 있고 서버가 그 시각을 모른다.
   * 그래서 앱은 ① 이 시각이 지났으면 대화를 다시 읽고 ② 그 전이라도 사진 읽기가 실패하면 대화를 한 번 다시 읽는다.
   */
  mediaExpiresAt: string;
  live: AppGuestLive;
};
export type AppGuestConversationResponse = AppGuestConversationSuccess | AppApiError;

// ── 요청 ─────────────────────────────────────────────────────────────────────────────────────────

export type AppGuestConversationListQuery = {
  /** 없으면(null) 「전체」로 읽는다 — 「답 기다림」만 보려면 `awaiting` 을 분명히 보낸다. */
  status: AppGuestStatusFilter | null;
  building: string | null;
  channel: AppGuestChannelFilter | null;
  /** 지금까지 펼친 처리 끝의 마지막 커서 — 다시 읽을 때 같은 깊이까지 읽는다. */
  doneUntil: string | null;
};
export type AppGuestConversationMoreQuery = {
  status: AppGuestStatusFilter | null;
  building: string | null;
  channel: AppGuestChannelFilter | null;
  cursor: string;
};
/** 검색 몸통(`POST`) — 검색어는 손님 이름 · 전화번호일 수 있어 주소에 싣지 않는다. */
export type AppGuestSearchRequest = { q: string; building: string | null; channel: AppGuestChannelFilter | null };
/** 확인을 지난 검색 입력(서버가 쓰는 모양). */
export type AppGuestSearchQuery = { query: string; building: string | null; channel: AppGuestChannelFilter | null };
export type AppGuestRowsRequest = {
  ids: string[];
  status: AppGuestStatusFilter | null;
  building: string | null;
  channel: AppGuestChannelFilter | null;
  /** 지금 목록의 처리 끝 창 — 둘 다 목록 응답에서 받은 값. `doneHasMore` 가 null 이면 창 없이 판정한다. */
  doneCursor: string | null;
  doneHasMore: boolean | null;
};

type Parsed<T> = { ok: true; value: T } | { ok: false };
const FAIL = { ok: false } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 없음(undefined · null) → null, 목록에 있는 값 → 그 값, 그 밖 → false. */
function optionalOneOf<T extends string>(raw: unknown, allowed: readonly T[]): T | null | false {
  if (raw === undefined || raw === null) return null;
  return typeof raw === "string" && (allowed as readonly string[]).includes(raw) ? (raw as T) : false;
}

function optionalBuilding(raw: unknown): string | null | false {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") return false;
  const value = raw.trim();
  if (value.length > GUEST_MESSAGES_LIMITS.buildingMaxLength) return false;
  return value || null;
}

/** 커서 — 길이만 본다(모양은 서버가 판정해 틀리면 `invalid_request`). */
function optionalCursor(raw: unknown): string | null | false {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > GUEST_MESSAGES_LIMITS.cursorMaxLength) return false;
  return raw;
}

function parseFilter(input: Record<string, unknown>) {
  const status = optionalOneOf(input.status, GUEST_STATUS_FILTERS);
  const building = optionalBuilding(input.building);
  const channel = optionalOneOf(input.channel, GUEST_CHANNEL_FILTERS);
  if (status === false || building === false || channel === false) return null;
  return { status, building, channel };
}

/** 목록 요청(쿼리 값 묶음). */
export function parseGuestConversationListQuery(query: unknown): Parsed<AppGuestConversationListQuery> {
  if (!isRecord(query)) return FAIL;
  const filter = parseFilter(query);
  const doneUntil = optionalCursor(query.doneUntil);
  if (!filter || doneUntil === false) return FAIL;
  return { ok: true, value: { ...filter, doneUntil } };
}

/** 처리 끝 더 보기 — 커서가 꼭 있어야 한다. */
export function parseGuestConversationMoreQuery(query: unknown): Parsed<AppGuestConversationMoreQuery> {
  if (!isRecord(query)) return FAIL;
  const filter = parseFilter(query);
  const cursor = optionalCursor(query.cursor);
  if (!filter || !cursor) return FAIL;
  return { ok: true, value: { ...filter, cursor } };
}


/**
 * 검색(몸통) — 검색어는 공백을 하나로 줄이고 앞뒤를 자른다. 상태 필터는 없다(모든 상태에서 찾는다).
 * 모르는 칸은 **무시**한다(줄 다시 읽기와 같다 — 계약에 칸이 늘어도 옛 서버가 깨지지 않게). 아는 칸의 모양 · 길이는 엄격히 본다.
 */
export function parseGuestSearchRequest(query: unknown): Parsed<AppGuestSearchQuery> {
  if (!isRecord(query) || Array.isArray(query)) return FAIL;
  if (typeof query.q !== "string") return FAIL;
  const text = query.q.replace(/\s+/g, " ").trim();
  if (Array.from(text).length > GUEST_MESSAGES_LIMITS.searchQueryMaxLength) return FAIL;
  if (Array.from(text.replace(/\s/g, "")).length < GUEST_MESSAGES_LIMITS.searchQueryMinLength) return FAIL;
  const building = optionalBuilding(query.building);
  const channel = optionalOneOf(query.channel, GUEST_CHANNEL_FILTERS);
  if (building === false || channel === false) return FAIL;
  return { ok: true, value: { query: text, building, channel } };
}

/** 줄 다시 읽기(몸통). */
export function parseGuestRowsRequest(body: unknown): Parsed<AppGuestRowsRequest> {
  if (!isRecord(body)) return FAIL;
  const { ids, doneHasMore } = body;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > GUEST_MESSAGES_LIMITS.rowsMaxIds) return FAIL;
  const unique: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string" || !UUID_RE.test(id)) return FAIL;
    const lower = id.toLowerCase();
    if (!unique.includes(lower)) unique.push(lower);
  }
  const filter = parseFilter(body);
  const doneCursor = optionalCursor(body.doneCursor);
  if (!filter || doneCursor === false) return FAIL;
  if (doneHasMore !== undefined && doneHasMore !== null && typeof doneHasMore !== "boolean") return FAIL;
  return { ok: true, value: { ids: unique, ...filter, doneCursor, doneHasMore: doneHasMore ?? null } };
}

/** 주소의 대화 id — uuid 가 아니면 null. */
export function parseGuestConversationId(raw: unknown): string | null {
  return typeof raw === "string" && UUID_RE.test(raw) ? raw.toLowerCase() : null;
}

// ── 주소 ─────────────────────────────────────────────────────────────────────────────────────────

const BASE = "/api/app/v1/guest-messages";

function withQuery(path: string, entries: [string, string | null][]): string {
  const parts = entries.filter((entry): entry is [string, string] => entry[1] !== null && entry[1] !== "");
  return parts.length === 0 ? path : `${path}?${parts.map(([key, value]) => `${key}=${encodeURIComponent(value)}`).join("&")}`;
}

/** `GET` 목록. */
export function guestConversationListPath(query: AppGuestConversationListQuery): string {
  return withQuery(`${BASE}/conversations`, [
    ["status", query.status],
    ["building", query.building],
    ["channel", query.channel],
    ["doneUntil", query.doneUntil],
  ]);
}

/** `GET` 처리 끝 더 보기. */
export function guestConversationMorePath(query: AppGuestConversationMoreQuery): string {
  return withQuery(`${BASE}/conversations/more`, [
    ["status", query.status],
    ["building", query.building],
    ["channel", query.channel],
    ["cursor", query.cursor],
  ]);
}

/** `POST` 검색 — 몸통은 `AppGuestSearchRequest`. `GET` 은 없다(검색어가 접속 기록에 남지 않게). */
export const GUEST_SEARCH_PATH = `${BASE}/search`;

/** `POST` 줄 다시 읽기 — 몸통은 `AppGuestRowsRequest`. */
export const GUEST_ROWS_PATH = `${BASE}/rows`;

/** `GET` 대화 하나. */
export function guestConversationPath(conversationId: string): string {
  return `${BASE}/conversations/${encodeURIComponent(conversationId)}`;
}

// ── 실시간 ───────────────────────────────────────────────────────────────────────────────────────
//
// 앱은 Supabase realtime 에 **자기 접근 토큰**으로 붙어(`realtime.setAuth(accessToken)`) 응답의 `live.topic` 을
// `{ config: { private: true } }` 채널로 구독하고 `live.event` broadcast 를 듣는다. 구독 허가는 DB 정책이 한다.
//  - 신호에는 id 칸만 실린다(본문 · 이름 없음). 그릴 값은 언제나 이 API 를 다시 불러 받는다.
//  - **정책은 「고른 회사」가 아니라 소속 회사 전부를 연다.** 앱은 서버가 준 토픽 하나만 구독하고, 회사 바꾸기 · 로그아웃 · 401 때
//    먼저 구독을 끊는다. 신호는 `parseGuestLiveSignal(payload, live.organizationId)` 로 걸러 다른 회사 것을 버린다.
//  - 토큰을 갱신하면 `realtime.setAuth(새 토큰)` 을 다시 부른다.
//  - 삭제 신호는 없다. 다시 붙었을 때(`SUBSCRIBED` 가 두 번째로 올 때)는 그 사이 신호를 놓쳤으니 목록 · 열린 대화를 다시 읽는다.

export const GUEST_LIVE_TABLES = ["guest_conversations", "guest_messages", "guest_message_outbox", "auto_message_runs"] as const;
export type AppGuestLiveTable = (typeof GUEST_LIVE_TABLES)[number];

export type AppGuestLiveSignal = {
  table: AppGuestLiveTable;
  eventType: "INSERT" | "UPDATE";
  /** 바뀐 줄의 id(표마다 다른 것 — 대화 · 메시지 · 큐 · 실행 줄). */
  id: string;
  conversationId: string | null;
  providerBookingId: string | null;
};

const BOOKING_ID_RE = /^[A-Za-z0-9:_-]{1,64}$/;

function lowerUuid(value: unknown): string | null {
  return typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : null;
}

/**
 * broadcast 로 받은 값 → 신호. 모르는 표 · 종류 · 다른 회사 것이면 null(버린다).
 * supabase-js 가 감싼 모양(`{ payload }`)과 속 값 둘 다 받는다. id 칸 말고는 읽지 않는다.
 */
export function parseGuestLiveSignal(message: unknown, organizationId: string): AppGuestLiveSignal | null {
  if (!isRecord(message)) return null;
  const payload = isRecord(message.payload) && typeof message.table !== "string" ? message.payload : message;
  const { table, eventType } = payload;
  if (typeof table !== "string" || !(GUEST_LIVE_TABLES as readonly string[]).includes(table)) return null;
  if (eventType !== "INSERT" && eventType !== "UPDATE") return null;
  const id = lowerUuid(payload.id);
  const organization = lowerUuid(payload.organization_id);
  if (!id || !organization || organization !== organizationId.toLowerCase()) return null;
  const booking = payload.provider_booking_id;
  return {
    table: table as AppGuestLiveTable,
    eventType,
    id,
    conversationId: lowerUuid(payload.conversation_id),
    providerBookingId: typeof booking === "string" && BOOKING_ID_RE.test(booking) ? booking : null,
  };
}

/** 신호 하나가 다시 읽게 하는 것. */
export type AppGuestLiveEffect = {
  /** 목록에서 이 대화 줄을 다시 읽는다(`POST rows`). */
  listConversationId: string | null;
  /** 이 대화가 열려 있으면 다시 읽는다. */
  threadConversationId: string | null;
  /** 자동 안내 실행 줄 id. */
  autoRunId: string | null;
  /** 열린 대화의 예약 번호와 같으면 그 대화를 다시 읽는다(대화가 생기기 전에 계획된 자동 안내 줄). */
  providerBookingId: string | null;
};

/**
 * 신호 → 다시 읽을 것. 웹 화면과 같은 규칙이다:
 *  - 대화 · 보내기 큐: 목록 줄 + 그 대화.
 *  - 메시지: 새 글(`INSERT`)이면 목록 줄 + 그 대화, 고침(`UPDATE` — 사진 사본 등)이면 그 대화만.
 *  - 자동 안내 실행 줄: 그 대화(있으면) · 그 예약 번호의 대화. 목록 줄은 바뀌지 않는다.
 */
export function guestLiveEffect(signal: AppGuestLiveSignal): AppGuestLiveEffect {
  const none: AppGuestLiveEffect = { listConversationId: null, threadConversationId: null, autoRunId: null, providerBookingId: null };
  switch (signal.table) {
    case "guest_conversations":
      return { ...none, listConversationId: signal.id, threadConversationId: signal.id };
    case "guest_messages":
      return {
        ...none,
        listConversationId: signal.eventType === "INSERT" ? signal.conversationId : null,
        threadConversationId: signal.conversationId,
      };
    case "guest_message_outbox":
      return { ...none, listConversationId: signal.conversationId, threadConversationId: signal.conversationId };
    case "auto_message_runs":
      return { ...none, threadConversationId: signal.conversationId, autoRunId: signal.id, providerBookingId: signal.providerBookingId };
    default:
      return none;
  }
}
