/**
 * 로그 자세히 — 순수 도우미(클라이언트 · 서버 · 테스트 공용, 서버 import 없음).
 * 보관 기한 · 묶인 기록 줄 · 숙박 박 수 · 자세히 덧붙임(예약 묶음 · 역할)의 모양. 설계: docs/product/57-activity-log.md §5.
 */

/** 보관 등급 → 햇수. DB 트리거(202612070101 · 0501 · 0701)와 같은 값 — money 7 · staff 2 · 그 밖(system) 1. */
export function activityRetentionYears(retentionClass: string | null | undefined): number {
  if (retentionClass === "money") return 7;
  if (retentionClass === "staff") return 2;
  return 1;
}

/**
 * 이 기록이 지워지는 순간(ISO). DB 칸 `audit_logs.expires_at` 이 있으면 그 값을 믿고, 없으면(옛 응답 · 테스트) 만든 시각 +
 * 보관 햇수로 계산한다(DB 의 `created_at + interval 'N years'` 와 같게 UTC 달력 기준). 시각이 이상하면 null.
 */
export function activityExpiresAt(row: { created_at: string; retention_class: string | null; expires_at?: string | null }): string | null {
  if (row.expires_at && Number.isFinite(Date.parse(row.expires_at))) return row.expires_at;
  const ms = Date.parse(row.created_at);
  if (!Number.isFinite(ms)) return null;
  const date = new Date(ms);
  const years = activityRetentionYears(row.retention_class);
  const month = date.getUTCMonth();
  date.setUTCFullYear(date.getUTCFullYear() + years);
  // 2월 29일 + N년이 3월 1일로 넘어가면 Postgres 처럼 2월 28일로 둔다.
  if (date.getUTCMonth() !== month) date.setUTCDate(0);
  return date.toISOString();
}

/** 묶음의 처음 · 마지막 시각(ISO). 줄이 하나면 둘이 같다. */
export function activityTimeSpan(rows: ReadonlyArray<{ created_at: string }>): { first: string; last: string } | null {
  let first: string | null = null;
  let last: string | null = null;
  let firstMs = Infinity;
  let lastMs = -Infinity;
  for (const row of rows) {
    const ms = Date.parse(row.created_at);
    if (!Number.isFinite(ms)) continue;
    if (ms < firstMs) {
      firstMs = ms;
      first = row.created_at;
    }
    if (ms > lastMs) {
      lastMs = ms;
      last = row.created_at;
    }
  }
  return first && last ? { first, last } : null;
}

export const GROUPED_RECORDS_VISIBLE = 5;

/** 「묶인 기록」 목록 — 시각 오름차순, 처음 `limit` 줄과 남은 수. */
export function groupedRecordLines<T extends { id: string; created_at: string }>(
  rows: readonly T[],
  expanded: boolean,
  limit = GROUPED_RECORDS_VISIBLE,
): { visible: T[]; rest: number } {
  const sorted = [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at) || a.id.localeCompare(b.id));
  if (expanded || sorted.length <= limit) return { visible: sorted, rest: 0 };
  return { visible: sorted.slice(0, limit), rest: sorted.length - limit };
}

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** 체크인 → 체크아웃 박 수(날짜 키끼리 — 시간대와 상관없다). 모르면 null. */
export function stayNights(checkIn: string | null | undefined, checkOut: string | null | undefined): number | null {
  if (!checkIn || !checkOut || !DATE_KEY.test(checkIn) || !DATE_KEY.test(checkOut)) return null;
  const nights = Math.round((Date.parse(`${checkOut}T00:00:00Z`) - Date.parse(`${checkIn}T00:00:00Z`)) / 86_400_000);
  return Number.isFinite(nights) && nights > 0 ? nights : null;
}

/** 예약 묶음 — 권한 없는 칸(손님 · 인원 · 금액)은 서버가 아예 빼고 보낸다(키 자체가 없다). */
export type ActivityReservationExtras =
  | { state: "missing" }
  | {
      state: "found";
      /** 채널 이름(`Airbnb` · `Booking.com` …). 직접 · 모름이면 null(화면이 사전 말로). */
      channelName: string | null;
      /** 색 고르기용 — 판매 캘린더와 같은 구분(`opsChannelOf` 규칙). */
      channelKey: "airbnb" | "booking" | "manual";
      /** 크게 보이는 번호 — 채널 번호(apiReference), 없으면 Beds24 번호. */
      number: string;
      /** 채널 번호와 다를 때만 Beds24 번호. */
      beds24Id: string | null;
      status: string;
      /** 「건물 객실」 정규 이름 — 화면이 보는 사람 언어로 바꾼다. */
      roomLabel: string;
      checkIn: string;
      checkOut: string;
      guestName?: string;
      adults?: number | null;
      children?: number | null;
      amount?: number | null;
    };

/** 보낸 답장 채널 — 손님 메시지 대화의 채널 키(`GuestChannelKey` 와 같은 값). 모르는 값은 "other". */
export const REPLY_CHANNELS = ["airbnb", "booking", "expedia", "agoda", "vrbo", "direct", "other"] as const;
export type ActivityReplyChannel = (typeof REPLY_CHANNELS)[number];

export type ActivityReplyStatus = "sent" | "waiting" | "uncertain" | "failed";

/** 서버가 보내는 답장 글 길이 상한(글자 — 서로게이트 쌍을 한 글자로). 넘으면 자르고 `truncated`. */
export const REPLY_TEXT_MAX = 4000;

/**
 * 보낸 답장 — 활동 로그에는 글을 남기지 않고, 자세히를 열 때 메시지함(발송 큐 · 메시지 줄)에서 읽는다.
 * `guest_messages.view` 가 없으면 서버가 키째 뺀다. 원본 행 · raw 는 보내지 않는다.
 */
export type ActivityReplyExtras =
  | { state: "missing" }
  | {
      state: "found";
      /** 손님이 받은 글(번역했으면 번역된 글). 사진만 보냈으면 "". */
      text: string;
      /** 번역했을 때만 — 직원이 쓴 원래 글. */
      original: string | null;
      truncated: boolean;
      photos: number;
      /** sent = 보냄 · waiting = 보내는 중(대기 · 보내는 중) · uncertain = 확인 필요(채널 응답 불명) · failed = 보내기 실패(실패 · 취소). */
      status: ActivityReplyStatus;
      /** 보낸 시각(다 보냈을 때) — 아니면 넣은 시각. */
      at: string;
      channel: ActivityReplyChannel;
      conversationId: string;
    };

export type ActivityDetailExtras = {
  /** 기록한 직원의 지금 역할 이름(보는 사람 언어). 시스템 줄 · 회사를 떠난 사람이면 null. */
  actorRole: string | null;
  /** 예약 줄이 아니면 null. */
  reservation: ActivityReservationExtras | null;
  /** 답장 줄(`guest_message.reply`, 성공)이고 보는 사람이 `guest_messages.view` 를 가졌을 때만 키가 있다. */
  reply?: ActivityReplyExtras;
};

/** 답장 글을 읽어 올 줄인가 — 손님 메시지 · 답장 · 성공한 줄만(실패 줄은 보낸 글이 없다). */
export function isReplyActivityRow(row: { feature: string; action?: string; result?: string }): boolean {
  return row.feature === "guest_messages" && row.action === "guest_message.reply" && row.result !== "failed";
}

/** 글 상한 — 글자(코드 포인트) 기준으로 자른다. */
export function capReplyText(text: string, max: number = REPLY_TEXT_MAX): { text: string; truncated: boolean } {
  const chars = Array.from(text);
  return chars.length > max ? { text: chars.slice(0, max).join(""), truncated: true } : { text, truncated: false };
}

/**
 * 발송 큐 상태 → 화면 네 가지. 묶음(글 + 사진 줄)이면 하나라도 실패 · 취소면 실패, 그다음 하나라도 uncertain 이면 확인 필요
 * (메시지함과 같은 뜻 — 저절로 풀리지 않는다), 모두 보냈으면 보냄, 아니면 보내는 중.
 */
export function replySendStatus(statuses: readonly string[]): ActivityReplyStatus {
  if (statuses.length === 0) return "waiting";
  if (statuses.some((status) => status === "failed" || status === "cancelled")) return "failed";
  if (statuses.some((status) => status === "uncertain")) return "uncertain";
  if (statuses.every((status) => status === "sent")) return "sent";
  return "waiting";
}

export type ActivityDetailExtrasResult = { ok: true; extras: ActivityDetailExtras } | { ok: false; reason: "forbidden" | "not_found" | "error" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** 한 줄의 예약 행 id — target_id · link_target_id 중 uuid 인 것(옛 줄은 target_id 가 Beds24 번호라 link 로). */
export function reservationIdOfRow(row: { target_id: string | null; link_target_id?: string | null }): string | null {
  for (const candidate of [row.target_id, row.link_target_id]) {
    const id = (candidate ?? "").trim();
    if (UUID_RE.test(id)) return id;
  }
  return null;
}

/**
 * 묶음이 가리키는 예약 — 모든 줄이 같은 예약이면 그 id, 아무 줄도 예약을 모르면 null, **서로 다른 예약이 섞이면 "mixed"**
 * (그때는 예약 묶음 · 판매 캘린더 링크를 그리지 않는다 — 첫 줄 예약이 묶음 전체를 대표하는 것처럼 보이지 않게).
 */
export function groupReservationId(
  rows: ReadonlyArray<{ target_id: string | null; link_target_id?: string | null }>,
): string | null | "mixed" {
  let found: string | null = null;
  for (const row of rows) {
    const id = reservationIdOfRow(row);
    if (!id) continue;
    if (found && found !== id) return "mixed";
    found = id;
  }
  return found;
}

/** 자세히 덧붙임을 서버에 물을 필요가 있나 — 답장 줄(보낸 글) · 직원 줄(역할) · 섞이지 않은 예약 줄(예약 묶음). */
export function needsDetailExtras(
  row: { actor_kind: string; actor_user_id: string | null; feature: string; action?: string; result?: string },
  groupReservation: string | null | "mixed",
): boolean {
  if (isReplyActivityRow(row)) return true;
  if (row.actor_kind === "user" && row.actor_user_id) return true;
  return row.feature === "reservations" && groupReservation !== "mixed";
}

/** 숙박 날짜에 연도를 붙일까 — 체크인 · 체크아웃 해가 다르거나 올해(회사 날짜 `todayKey`)가 아니면. */
export function stayNeedsYear(checkIn: string, checkOut: string, todayKey: string): boolean {
  const year = todayKey.slice(0, 4);
  return checkIn.slice(0, 4) !== checkOut.slice(0, 4) || checkIn.slice(0, 4) !== year;
}

/** 줄 id 별 덧붙임 결과 — 크기 상한이 있는 캐시(가장 오래 쓰지 않은 것부터 버림). ↑↓ 로 오갈 때 다시 묻지 않는다. */
export class DetailExtrasCache<T> {
  private readonly map = new Map<string, T>();
  constructor(private readonly limit = 50) {}
  get(key: string): T | undefined {
    const value = this.map.get(key);
    if (value !== undefined) {
      this.map.delete(key);
      this.map.set(key, value);
    }
    return value;
  }
  set(key: string, value: T): void {
    this.map.delete(key);
    this.map.set(key, value);
    while (this.map.size > this.limit) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.map.delete(oldest);
    }
  }
  get size(): number {
    return this.map.size;
  }
}

export const DETAIL_EXTRAS_DEBOUNCE_MS = 200;

/**
 * 덧붙임을 기억해 둘까 — 답장이 아직 바뀔 수 있으면(보낸 상태가 아님 · 못 찾음) 기억하지 않는다. 다시 열면 새로 묻는다.
 * 예약 · 역할만 있는 덧붙임은 기억한다.
 */
export function shouldCacheDetailExtras(extras: ActivityDetailExtras): boolean {
  if (!extras.reply) return true;
  return extras.reply.state === "found" && extras.reply.status === "sent";
}
