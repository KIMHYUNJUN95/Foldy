import type { AppSession } from "@/lib/session";

/**
 * 손님 메시지 · 넘긴 일 읽기(Y5-4a)의 로더 모양 — 문서 51c 「Y5-4a」.
 *
 * **로더가 돌려주는 글은 모두 이미 가린 글이다**(회사에 등록된 출입 번호 · 와이파이, 전화 · 이메일, 번호가 적힌 문장).
 * 가리기에 필요한 읽기가 실패하면 로더가 던진다 — 원문을 내보내는 길이 없다.
 * 사진 주소 · 저장 경로 · 메시지 id · 내부 예약 번호 · 손님 이메일은 이 모양에 칸이 없다.
 */
type Refusal<E extends string> = { ok: false; error: E };

export type YuraConversationStatus = "awaiting" | "snoozed" | "done" | "all";
export type YuraConversationChannel = "all" | "airbnb" | "booking" | "direct" | "other";

export type YuraConversationRow = {
  conversationId: string;
  guest: string;
  channel: string | null;
  state: string;
  snoozedUntil: string | null;
  property: string | null;
  room: string | null;
  checkIn: string | null;
  checkOut: string | null;
  bookingStatus: string | null;
  lastMessageAt: string | null;
  lastLine: { from: string; text: string } | null;
  /** 우리가 쓴 최근 답이 아직 손님에게 가지 않았다 — 화면 목록의 「보내지 못함 · 나갔는지 모름 · 보낼 차례 기다림」과 같은 판정. */
  unsentReply: "failed" | "uncertain" | "queued" | null;
};

export type YuraConversationMessage = {
  from: string;
  at: string;
  by: string | null;
  text: string;
  translated: string | null;
  attachments: number;
  delivery: string | null;
  /** 우리 글이 나간 길: reply = 직원 답장 · auto = 자동 안내 · ai = AI 자동 답. */
  via: string | null;
};

export type YuraConversationThread = {
  row: YuraConversationRow;
  reservation: {
    property: string | null;
    room: string | null;
    checkIn: string | null;
    checkOut: string | null;
    nights: number | null;
    adults: number | null;
    children: number | null;
    totalGuests: number | null;
    bookingStatus: string | null;
    guestLanguage: string | null;
    guestCountry: string | null;
    /** 채널의 예약 번호(화면에 보이는 번호). 내부 번호는 넘기지 않는다. */
    reservationNumber: string | null;
  } | null;
  /** 본체가 읽은 메시지 수(본체 상한 안). */
  total: number;
  /** 최근 `max` 개 — 시간순. */
  messages: YuraConversationMessage[];
};

export type YuraHandoffRow = {
  handoffId: string;
  group: string;
  status: string;
  reason: string;
  severity: string;
  count: number;
  guest: string | null;
  channel: string | null;
  property: string | null;
  room: string | null;
  checkIn: string | null;
  checkOut: string | null;
  dueAt: string | null;
  overdue: boolean;
  assignee: string | null;
  assignedToMe: boolean;
  newGuestMessage: boolean;
  lastGuestMessageAt: string | null;
  createdAt: string;
  closeReason: string | null;
  resolvedAt: string | null;
  resolvedBy: string | null;
  conversationId: string | null;
  note: string | null;
};

export type YuraAutoRule = {
  name: string;
  enabled: boolean;
  trigger: string;
  offsetDays: number;
  sendTime: string | null;
  properties: string[];
  channels: string[];
  statuses: string[];
  nextSendAt: string | null;
  scheduledCount: number;
  blockedCount: number;
  bodies: Record<string, string>;
};

export type YuraAutoRun = {
  rule: string;
  guest: string | null;
  property: string | null;
  room: string | null;
  checkIn: string | null;
  checkOut: string | null;
  channel: string | null;
  scheduledAt: string;
  state: string;
  skipReason: string | null;
  missing: string[];
  paused: boolean;
  conversationId: string | null;
};

export type YuraGuestMessageLoaders = {
  /**
   * 손님 메시지 목록 — 화면이 읽는 본체. `max` 줄만 가려서 돌려주고 수는 읽은 것 전체로 센다(`loaded` · `byState` —
   * 처리 끝이 더 있으면(`moreDoneExist`) 전체 수가 아니라 읽은 수다). 실패는 던진다.
   * `resolveBuilding` = 건물로 좁힐 때: 회사의 건물 이름들에서 하나를 고른다(null = 못 찾음 → `propertyNotFound`).
   */
  guestConversations(
    session: AppSession,
    args: { status: YuraConversationStatus; resolveBuilding: ((names: string[]) => string | null) | null; channel: YuraConversationChannel; max: number },
  ): Promise<
    | { propertyNotFound: true; properties: string[] }
    | { propertyNotFound?: false; awaitingCount: number; properties: string[]; property: string | null; moreDoneExist: boolean; loaded: number; byState: Record<string, number>; rows: YuraConversationRow[] }
  >;
  /** 화면의 검색 본체. 가린 뒤 검색어가 남지 않은 「본문」 맞춤과 전화 · 이메일 맞춤은 뺀다. 실패는 던진다. */
  findGuestConversations(
    session: AppSession,
    args: { query: string; channel: YuraConversationChannel; max: number },
  ): Promise<{ total: number; truncated: boolean; bodyRecentOnly: boolean; results: Array<YuraConversationRow & { matchedBy: string[]; snippet: { from: string; text: string } | null }> }>;
  /** 대화 한 건 — null = 없는 대화. 실패는 던진다. */
  guestConversation(session: AppSession, args: { conversationId: string; max: number }): Promise<YuraConversationThread | null>;
  /** 예약 → 그 예약의 대화 id(대화가 없으면 null). 화면(예약 상세의 메시지)의 액션이 권한을 다시 본다. */
  conversationOfReservation(reservationId: string): Promise<{ ok: true; conversationId: string | null } | Refusal<"forbidden" | "not_found" | "failed">>;
  /** 정해 둔 문구 — 순서대로. 실패는 던진다. */
  savedReplies(session: AppSession): Promise<Array<{ title: string; bodies: Record<string, string> }>>;
  autoMessageRules(session: AppSession): Promise<{ ok: true; rules: YuraAutoRule[] } | Refusal<"forbidden" | "failed">>;
  autoMessageUpcoming(session: AppSession): Promise<{ ok: true; runs: YuraAutoRun[] } | Refusal<"forbidden" | "failed">>;
  handoffList(
    session: AppSession,
  ): Promise<{ ok: true; counts: { unclaimed: number; mine: number; others: number; done: number; overdue: number }; groups: Record<"unclaimed" | "mine" | "others" | "done", YuraHandoffRow[]> } | Refusal<"forbidden" | "failed">>;
  handoffDetail(session: AppSession, handoffId: string): Promise<{ ok: true; item: YuraHandoffRow } | Refusal<"forbidden" | "not_found" | "failed">>;
};
