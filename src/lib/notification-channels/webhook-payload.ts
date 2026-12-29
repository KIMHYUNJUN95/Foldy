/**
 * 웹훅 본문(0-I D · 56b §3) — **순수하다**(화면 미리보기도 같은 함수를 쓸 수 있게).
 *
 * 본문 = `{ type, timestamp, data }`. `data` 는 사건마다 아래 **허용 칸 목록**(`WEBHOOK_EVENT_FIELDS`)으로만 만든다 —
 * 알림 payload 를 그대로 내보내지 않는다. 그래서 전화번호 · 손님 글 · 직원 이름 · 오류 원문 · 안쪽 id 는 목록에 없으면 나가지 않는다.
 * `data.timezone` · `data.currency` = 회사 시간대 · 통화 코드(날짜 · 금액을 읽는 기준).
 *
 * 손님 이름 · 금액 · 인원 · 예약번호는 `data.booking` 한 칸에만 둔다 — 「예약 정보 포함」이 꺼져 있으면 그 칸을 통째로 뺀다.
 * 넣을 때 한 번, **보내기 직전에 그때의 설정으로 한 번 더**(`stripBookingDetails`) — 끈 뒤의 재시도 · 재발송에 남지 않게.
 *
 * 한 번 공개한 칸은 이름을 바꾸거나 빼지 않는다 — 더하기만.
 */

export const WEBHOOK_PROVIDER = "webhook";
export const WEBHOOK_TEST_EVENT = "webhook.test";
/** DB 제약(`notification_webhook_deliveries.payload` ≤ 20480 바이트)과 같은 값. */
export const WEBHOOK_MAX_BODY_BYTES = 20 * 1024;
const MAX_TEXT = 200;

type FieldKind = "text" | "date" | "number" | "boolean";
type Fields = Readonly<Record<string, FieldKind>>;

const PLACE: Fields = { buildingName: "text", roomLabel: "text" };

/**
 * 내보내는 이름 — 알림 payload 의 안쪽 이름을 그대로 내보내지 않는 칸. 아래 표의 키는 payload 에서 **꺼내는** 이름이고,
 * 여기 있으면 이 이름으로 나간다(없으면 같은 이름).
 */
export const WEBHOOK_FIELD_OUTPUT_NAMES: Readonly<Record<string, string>> = {
  dayKey: "date",
  operatingDate: "date",
  timeLabel: "time",
  monthKey: "month",
};

/** 사건별 허용 칸(payload 에서 꺼내는 이름) — 여기 없는 칸은 payload 에 있어도 나가지 않는다. 사건이 표에 없으면 `data` 는 회사 값만. */
export const WEBHOOK_EVENT_FIELDS: Readonly<Record<string, Fields>> = {
  "reservation.new": { ...PLACE, checkInDate: "date" },
  "reservation.cancelled": { ...PLACE, checkInDate: "date" },
  "reservation.same_day_new": { ...PLACE, checkInDate: "date" },
  "reservation.same_day_cancel": { ...PLACE, checkInDate: "date" },
  "reservation.checkin_date_changed": { ...PLACE, fromDate: "date", toDate: "date" },
  "checkin.completed": { ...PLACE, roomCount: "number", checkInDate: "date" },
  "checkout.completed": { ...PLACE, roomCount: "number", checkOutDate: "date" },
  "checkin.device_offline": { buildingName: "text", lastSeenAt: "text" },
  "cleaning.assignment_changed": { ...PLACE, kind: "text", workDate: "date", lastWorkDate: "date", roomCount: "number" },
  "cleaning.overdue": { ...PLACE, dayKey: "date", roomCount: "number" },
  "cleaning.started": { ...PLACE, cleaningDate: "date" },
  "cleaning.completed": { ...PLACE, cleaningDate: "date" },
  "maintenance.urgent": { ...PLACE, isBuildingOnly: "boolean" },
  "maintenance.resolved": { ...PLACE, isBuildingOnly: "boolean" },
  "lost_item.registered": PLACE,
  "lost_item.returned": PLACE,
  "lost_item.dispose_soon": { ...PLACE, dueDate: "date", daysLeft: "number" },
  "lost_item.disposed": { ...PLACE, auto: "boolean" },
  "order.requested": { buildingName: "text", itemCount: "number", urgent: "boolean" },
  "leave.requested": { leaveType: "text", startDate: "date", endDate: "date", daysCount: "number" },
  "attendance.late": { dayKey: "date", startTime: "text" },
  "attendance.clock_in": { operatingDate: "date", timeLabel: "text" },
  "attendance.clock_out": { operatingDate: "date", timeLabel: "text" },
  "guest_message.stalled": { minutes: "number" },
  "guest_message.ai_handoff": { reasonCode: "text" },
  "board.reported": { targetType: "text" },
  "guest_ai.auto_send_stopped": { dayKey: "date", topicKey: "text", reason: "text", count: "number" },
  "guest_ai.kb_gap": { topicKey: "text", count: "number", days: "number", topics: "number" },
  "integration.disconnected": { provider: "text" },
  "integration.inventory_webhook_missing": { dayKey: "date", hours: "number" },
  "integration.translation_quota": { monthKey: "text", limit: "text" },
  "integration.review_sync_failed": { dayKey: "date", ageDays: "number" },
  "integration.price_key_error": { partial: "boolean", failed: "number", total: "number" },
  "system.automation_failed": { kind: "text" },
  "system.health_alert": { kind: "text" },
  "daily_report.slack_result": { reportDate: "date", reason: "text" },
};

/** 「예약 정보 포함」을 켠 웹훅에서 `data.booking` 이 붙는 사건 — 예약 한 건을 가리키는 사건만. */
export function webhookEventCarriesBooking(eventKey: string): boolean {
  return eventKey.startsWith("reservation.");
}

export type WebhookBooking = {
  /** 채널 예약번호(Airbnb `HM…` · Booking 번호) → Beds24 번호. 안쪽 id 는 넣지 않는다. */
  reservationNumber: string | null;
  guestName: string | null;
  /** 회사 통화(`data.currency`)의 숫자. 모르면 null. */
  amount: number | null;
  adults: number | null;
  children: number | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  channel: string | null;
};

export type WebhookBody = {
  type: string;
  timestamp: string;
  data: { [key: string]: WebhookValue | WebhookBooking | undefined };
};
type WebhookValue = string | number | boolean | null;

const DATE = /^\d{4}-\d{2}-\d{2}$/;

function pick(kind: FieldKind, value: unknown): WebhookValue | undefined {
  if (value === null) return null;
  switch (kind) {
    case "text":
      return typeof value === "string" ? value.slice(0, MAX_TEXT) : undefined;
    case "date":
      return typeof value === "string" && DATE.test(value) ? value : undefined;
    case "number":
      return typeof value === "number" && Number.isFinite(value) ? value : undefined;
    case "boolean":
      return typeof value === "boolean" ? value : undefined;
  }
}

const textOrNull = (value: unknown): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, MAX_TEXT) : null);
const numberOrNull = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const dateOrNull = (value: unknown): string | null => (typeof value === "string" && DATE.test(value) ? value : null);

function cleanBooking(booking: WebhookBooking): WebhookBooking {
  return {
    reservationNumber: textOrNull(booking.reservationNumber),
    guestName: textOrNull(booking.guestName),
    amount: numberOrNull(booking.amount),
    adults: numberOrNull(booking.adults),
    children: numberOrNull(booking.children),
    checkInDate: dateOrNull(booking.checkInDate),
    checkOutDate: dateOrNull(booking.checkOutDate),
    channel: textOrNull(booking.channel),
  };
}

export type WebhookBodyInput = {
  eventKey: string;
  /** 알림 payload — 허용 칸만 꺼낸다. */
  payload: Readonly<Record<string, unknown>>;
  /** 사건이 일어난 시각. */
  occurredAt: Date;
  org: { timezone: string; currencyCode: string };
  includeBookingDetails: boolean;
  booking?: WebhookBooking | null;
};

/** 본문 만들기. 20KB 를 넘으면 null(허용 칸이 모두 짧아 실제로는 일어나지 않는다 — 넘으면 보내지 않는다). */
export function buildWebhookBody(input: WebhookBodyInput): WebhookBody | null {
  const data: WebhookBody["data"] = {};
  const fields = WEBHOOK_EVENT_FIELDS[input.eventKey] ?? {};
  for (const [key, kind] of Object.entries(fields)) {
    const value = pick(kind, input.payload[key]);
    if (value !== undefined) data[WEBHOOK_FIELD_OUTPUT_NAMES[key] ?? key] = value;
  }
  data.timezone = input.org.timezone;
  data.currency = input.org.currencyCode;
  if (input.includeBookingDetails && input.booking && webhookEventCarriesBooking(input.eventKey)) {
    data.booking = cleanBooking(input.booking);
  }
  const body: WebhookBody = { type: input.eventKey, timestamp: input.occurredAt.toISOString(), data };
  return webhookBodyBytes(body) <= WEBHOOK_MAX_BODY_BYTES ? body : null;
}

/** 시험 사건 — 보기 값뿐(회사 데이터 없음). 「예약 정보 포함」을 켠 웹훅에는 보기 예약 칸도 붙는다(받는 쪽이 모양을 볼 수 있게). */
export function buildWebhookTestBody(input: { occurredAt: Date; org: { timezone: string; currencyCode: string }; includeBookingDetails: boolean }): WebhookBody {
  const data: WebhookBody["data"] = {
    message: "This is a test event from Foldy.",
    buildingName: "Sample Building",
    roomLabel: "101",
    checkInDate: "2030-01-15",
    timezone: input.org.timezone,
    currency: input.org.currencyCode,
  };
  if (input.includeBookingDetails) {
    data.booking = {
      reservationNumber: "SAMPLE-0001",
      guestName: "Sample Guest",
      amount: 12000,
      adults: 2,
      children: 0,
      checkInDate: "2030-01-15",
      checkOutDate: "2030-01-17",
      channel: "Sample",
    };
  }
  return { type: WEBHOOK_TEST_EVENT, timestamp: input.occurredAt.toISOString(), data };
}

export function webhookBodyBytes(body: unknown): number {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength;
}

/**
 * 보내기 직전 — 대기열에 있던 본문을 **지금의** 「예약 정보 포함」 설정에 맞춘다. 꺼져 있으면 `data.booking` 을 뺀다.
 * 모양이 본문이 아니면 null(보내지 않는다).
 */
export function stripBookingDetails(stored: unknown, includeBookingDetails: boolean): WebhookBody | null {
  if (!stored || typeof stored !== "object" || Array.isArray(stored)) return null;
  const record = stored as Record<string, unknown>;
  const data = record.data;
  if (typeof record.type !== "string" || typeof record.timestamp !== "string") return null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const next = { ...(data as WebhookBody["data"]) };
  if (!includeBookingDetails) delete next.booking;
  return { type: record.type, timestamp: record.timestamp, data: next };
}

// ── 주소에서 화면에 보일 것 ───────────────────────────────────────────────

export type WebhookService = "zapier" | "make";

/**
 * 받는 서비스 — 호스트가 **정확히** 맞을 때만(비슷한 이름 · 하위 도메인은 아님).
 * Make 의 받기 주소 — 공식 문서의 보기는 `hook.make.com/<id>`(API 문서 hooks) · `hook.we.make.com/<id>`(도움말 webhooks) 두 꼴이다.
 * 그래서 `hook.make.com` 과 `hook.<구역 한 칸>.make.com` 만 받는다(구역 이름 목록은 문서에 없어 박지 않는다 — make.com 아래라 남이 만들 수 없다).
 */
const MAKE_HOOK_HOST = /^hook\.(?:[a-z0-9]{2,8}\.)?make\.com$/;

export function webhookServiceOf(host: string): WebhookService | null {
  const name = host.trim().toLowerCase().replace(/\.$/, "");
  if (name === "hooks.zapier.com") return "zapier";
  if (MAKE_HOOK_HOST.test(name)) return "make";
  return null;
}

/** 화면 · 표에 두는 것은 호스트와 주소 끝 4자리뿐 — 주소 자체는 Vault 에만. */
export function webhookUrlParts(url: URL): { host: string; last4: string; service: WebhookService | null } {
  const host = url.hostname.toLowerCase().replace(/\.$/, "");
  return { host, last4: url.href.slice(-4), service: webhookServiceOf(host) };
}

/** 웹훅은 하루에 접지 않는다 — 사건마다 한 줄(받는 사람 id 만 떼어 같은 사건이 사람 수만큼 가지 않게). */
export function webhookDedupeKey(input: {
  eventKey: string;
  sourceId: string;
  dedupeKey: string;
  dedupeKeyExact?: boolean;
  recipientUserIds?: readonly string[];
}): string {
  let key = input.dedupeKey.trim();
  if (input.dedupeKeyExact) {
    for (const userId of input.recipientUserIds ?? []) {
      if (userId) key = key.split(`:${userId}`).join("");
    }
  }
  if (!key) key = `${input.eventKey}:${input.sourceId}`;
  return key.slice(0, 200);
}
