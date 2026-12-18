import "server-only";

import {
  capReplyText,
  isReplyActivityRow,
  REPLY_CHANNELS,
  replySendStatus,
  reservationIdOfRow,
  type ActivityDetailExtras,
  type ActivityDetailExtrasResult,
  type ActivityReplyChannel,
  type ActivityReplyExtras,
  type ActivityReservationExtras,
} from "@/lib/activity-log-detail-model";
import { ORG_TIERS, type OrgTier } from "@/config/capabilities";
import { getActivityLog } from "@/lib/activity-log-query";
import { normalizeReservationSource } from "@/lib/beds24/source-normalization";
import { getDictionary } from "@/lib/i18n";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { getCalendarReservationNumbers } from "@/lib/reservation-display-id";
import { getReservationGuests } from "@/lib/reservation-guests";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 로그 자세히를 열 때 덧붙여 읽는 것 — 예약 묶음(채널 번호 · 지금 상태 · 손님 · 객실 · 숙박 · 금액)과 기록한 직원의 지금 역할.
 *
 * - 줄은 `getActivityLog` 로 다시 읽는다 — `activity_log.view` · 민감 키(required_capability) · 회사 거르기를 목록과 같은 규칙으로
 *   한 번 더 건다. 못 읽으면 `not_found`(있는지 여부도 알리지 않는다).
 * - 예약 · 멤버십 조회는 늘 `organization_id = session.organization.id` 로 좁힌다.
 * - 권한 없는 칸은 **서버에서 뺀다**: 손님 이름 · 인원 = `ops_admin.access`(판매 캘린더 예약 상세에서 손님을 보는 사람) 또는
 *   `guest_messages.view`(손님 메시지를 보는 사람), 금액 = `ops_admin.access`(판매 · 매출을 보는 사람).
 * - 답장 줄(`guest_message.reply`, 성공)은 보낸 글을 **볼 때 읽는다**(활동 로그에는 글을 남기지 않는다) — `guest_messages.view` 가
 *   있을 때만, 발송 큐 행이 이 회사 · 이 대화(`target_id`)의 것일 때만. 글 · 번역 원문 · 사진 수 · 상태 · 시각만 보낸다.
 * 설계: docs/product/57-activity-log.md §5 「자세히」 · §9.
 */

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const RESERVATION_DETAIL_SELECT =
  "id, status, source, guest_name, check_in_date, check_out_date, property_name, room_label, last_known_amount, source_reservation_id, raw_payload";

export type ReservationDetailSource = {
  id: string;
  status: string;
  source: string | null;
  guest_name: string | null;
  check_in_date: string;
  check_out_date: string;
  property_name: string;
  room_label: string;
  last_known_amount: number | null;
  source_reservation_id: string;
  raw_payload: unknown;
};

export function canSeeActivityGuest(session: Pick<AppSession, "capabilities">): boolean {
  return session.capabilities.includes("ops_admin.access") || session.capabilities.includes("guest_messages.view");
}

export function canSeeActivityAmount(session: AppSession): boolean {
  return canAccessOpsAdmin(session);
}

function rawText(raw: Record<string, unknown>, key: string): string | null {
  const value = raw[key];
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** 「건물 객실」 — 객실 이름에 이미 건물 이름이 들어 있으면(정규화된 이름) 그대로. */
export function roomPlaceOf(propertyName: string | null, roomLabel: string | null): string {
  const property = (propertyName ?? "").trim();
  const room = (roomLabel ?? "").trim();
  if (!property) return room;
  if (!room) return property;
  return room.startsWith(property) ? room : `${property} ${room}`;
}

/** 순수 — 예약 행 → 묶음. 권한 없는 칸은 키째 뺀다. 원본(raw_payload)은 밖으로 내보내지 않는다. */
export function buildActivityReservationExtras(
  row: ReservationDetailSource,
  access: { guest: boolean; amount: boolean },
): ActivityReservationExtras {
  const raw = row.raw_payload && typeof row.raw_payload === "object" && !Array.isArray(row.raw_payload) ? (row.raw_payload as Record<string, unknown>) : {};
  const numbers = getCalendarReservationNumbers({ raw_payload: raw, source_reservation_id: row.source_reservation_id });
  const normalized = normalizeReservationSource(rawText(raw, "referer") ?? rawText(raw, "channel") ?? row.source);
  const channelKey = normalized === "Airbnb" ? "airbnb" : normalized === "Booking.com" ? "booking" : "manual";
  // 「beds24」 = 출처가 비어 있던 것, 「Direct」 = 직접 예약 — 둘 다 화면이 사전 말로 그린다.
  const channelName = normalized === "beds24" || normalized === "Direct" ? null : normalized;
  const out: ActivityReservationExtras = {
    state: "found",
    channelName,
    channelKey,
    number: numbers.primary,
    beds24Id: numbers.beds24Id,
    status: row.status,
    roomLabel: roomPlaceOf(row.property_name, row.room_label),
    checkIn: row.check_in_date,
    checkOut: row.check_out_date,
  };
  if (access.guest) {
    const guests = getReservationGuests(raw);
    out.guestName = (row.guest_name ?? "").trim();
    out.adults = guests.adults;
    out.children = guests.children;
  }
  if (access.amount) out.amount = typeof row.last_known_amount === "number" && Number.isFinite(row.last_known_amount) ? row.last_known_amount : null;
  return out;
}

type Deps = {
  getLog: typeof getActivityLog;
  // 테스트가 가짜 클라이언트를 넣는다(supabase-js 빌더의 아주 작은 부분만 쓴다).
  client: () => { from: (table: string) => unknown };
};

const defaultDeps: Deps = { getLog: getActivityLog, client: () => getSupabaseServiceClient() };

type EqBuilder = {
  eq: (column: string, value: string | boolean) => EqBuilder;
  maybeSingle: () => PromiseLike<{ data: unknown; error: unknown }>;
  limit: (count: number) => PromiseLike<{ data: unknown; error: unknown }>;
};
type SelectBuilder = { select: (columns: string) => EqBuilder };

async function readReservation(deps: Deps, organizationId: string, id: string): Promise<ReservationDetailSource | null | "error"> {
  const query = (deps.client().from("reservations") as SelectBuilder)
    .select(RESERVATION_DETAIL_SELECT)
    .eq("organization_id", organizationId)
    .eq("id", id);
  const { data, error } = await query.maybeSingle();
  if (error) return "error";
  return (data as ReservationDetailSource | null) ?? null;
}

/** 한 사람의 표시 단계 — 「developer」(활성 플랫폼 운영자) · 멤버십 단계 · 없음(null). 0-J J6c: 옛 역할 칸은 읽지 않는다. */
async function readActorTier(deps: Deps, organizationId: string, userId: string): Promise<OrgTier | "developer" | null> {
  const query = (deps.client().from("memberships") as SelectBuilder)
    .select("tier")
    .eq("organization_id", organizationId)
    .eq("user_id", userId);
  const { data, error } = await query.maybeSingle();
  if (error) return null;
  const tier = data ? (data as { tier?: unknown }).tier : null;
  // 0-J J-D7 — 활성 플랫폼 운영자는 단계 대신 「개발자」로만 보인다(표시만, **지금 기준** — 기록 당시가 아니라 여는 때의 운영자 여부).
  // 이 회사 멤버십 줄이 없어도(지원 접근으로 한 일 등) 운영자면 「개발자」. 로그 줄 자체가 이 회사 범위로 읽힌 것이라 범위는 그대로다.
  // 운영자 여부를 못 읽으면 멤버십 단계 그대로(닫힘), 멤버십도 없으면 줄을 숨긴다(null).
  if (await isActiveOperator(deps, userId)) return "developer";
  return (ORG_TIERS as readonly unknown[]).includes(tier) ? (tier as OrgTier) : null;
}

async function isActiveOperator(deps: Deps, userId: string): Promise<boolean> {
  try {
    const query = (deps.client().from("platform_admins") as SelectBuilder).select("user_id").eq("user_id", userId).eq("is_active", true);
    const { data, error } = await query.limit(1);
    return !error && Array.isArray(data) && data.length > 0;
  } catch {
    return false;
  }
}

/** 발송 큐에서 읽는 칸 — 밖으로는 `buildActivityReplyExtras` 가 고른 것만 나간다. */
export const REPLY_OUTBOX_SELECT = "id, conversation_id, status, sent_at, created_at, body, attachments, reply_group_id";

export type ReplyOutboxSource = {
  id: string;
  conversation_id: string;
  status: string;
  sent_at: string | null;
  created_at: string;
  body: string | null;
  attachments: unknown;
  reply_group_id: string | null;
};

function hasAttachment(row: ReplyOutboxSource): boolean {
  return Array.isArray(row.attachments) && row.attachments.length > 0;
}

function replyChannelOf(value: unknown): ActivityReplyChannel {
  return typeof value === "string" && (REPLY_CHANNELS as readonly string[]).includes(value) ? (value as ActivityReplyChannel) : "other";
}

/**
 * 순수 — 발송 큐 묶음(글 줄 + 사진 줄) → 보낸 답장. 첫 줄(`head`)이 글이면 그 글, 사진만이면 "".
 * `original` 은 번역해 보냈을 때 직원이 쓴 원래 글(메시지 줄의 `body_translated`). 둘 다 상한으로 자른다.
 */
export function buildActivityReplyExtras(
  head: ReplyOutboxSource,
  group: readonly ReplyOutboxSource[],
  original: string | null,
  channel: unknown,
): ActivityReplyExtras {
  const rows = group.some((row) => row.id === head.id) ? group : [head, ...group];
  const text = hasAttachment(head) ? "" : (head.body ?? "").trim();
  const cappedText = capReplyText(text);
  const originalText = (original ?? "").trim();
  const cappedOriginal = originalText && originalText !== text ? capReplyText(originalText) : null;
  const status = replySendStatus(rows.map((row) => row.status));
  const sentTimes = rows.map((row) => row.sent_at).filter((at): at is string => typeof at === "string" && Number.isFinite(Date.parse(at)));
  const lastSent = sentTimes.sort((a, b) => Date.parse(b) - Date.parse(a))[0] ?? null;
  return {
    state: "found",
    text: cappedText.text,
    original: cappedOriginal ? cappedOriginal.text : null,
    truncated: cappedText.truncated || Boolean(cappedOriginal?.truncated),
    photos: rows.filter(hasAttachment).length,
    status,
    at: status === "sent" && lastSent ? lastSent : head.created_at,
    channel: replyChannelOf(channel),
    conversationId: head.conversation_id,
  };
}

async function readReply(
  deps: Deps,
  organizationId: string,
  conversationId: string | null,
  metadata: Record<string, unknown>,
): Promise<ActivityReplyExtras | "error"> {
  const outboxId = typeof metadata.outbox_id === "string" ? metadata.outbox_id.trim() : "";
  if (!conversationId || !UUID_RE.test(conversationId) || !UUID_RE.test(outboxId)) return { state: "missing" };
  const headQuery = (deps.client().from("guest_message_outbox") as SelectBuilder)
    .select(REPLY_OUTBOX_SELECT)
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .eq("id", outboxId);
  const headResult = await headQuery.maybeSingle();
  if (headResult.error) return "error";
  const head = headResult.data as ReplyOutboxSource | null;
  if (!head) return { state: "missing" };
  const groupId = head.reply_group_id ?? null;
  const translated = metadata.translated === true && !hasAttachment(head);
  const [groupResult, originalResult] = await Promise.all([
    groupId
      ? (deps.client().from("guest_message_outbox") as SelectBuilder)
          .select(REPLY_OUTBOX_SELECT)
          .eq("organization_id", organizationId)
          .eq("conversation_id", conversationId)
          .eq("reply_group_id", groupId)
          .limit(30)
      : Promise.resolve({ data: [], error: null }),
    translated
      ? (deps.client().from("guest_messages") as SelectBuilder)
          .select("body_translated")
          .eq("organization_id", organizationId)
          .eq("conversation_id", conversationId)
          .eq("outbox_id", head.id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (groupResult.error) return "error";
  const group = Array.isArray(groupResult.data) ? (groupResult.data as ReplyOutboxSource[]) : [];
  const originalRow = originalResult.error ? null : (originalResult.data as { body_translated?: unknown } | null);
  const original = typeof originalRow?.body_translated === "string" ? originalRow.body_translated : null;
  return buildActivityReplyExtras(head, group, original, metadata.channel);
}

export async function loadActivityDetailExtras(session: AppSession, logId: string, deps: Deps = defaultDeps): Promise<ActivityDetailExtrasResult> {
  if (!session.organization?.id || !session.capabilities.includes("activity_log.view")) return { ok: false, reason: "forbidden" };
  if (typeof logId !== "string" || !UUID_RE.test(logId)) return { ok: false, reason: "not_found" };
  const row = await deps.getLog(session, logId, { reservationLinks: "always" });
  if (!row) return { ok: false, reason: "not_found" };
  const organizationId = session.organization.id;
  const isReservation = row.feature === "reservations";
  const reservationId = isReservation ? reservationIdOfRow(row) : null;
  // 보낸 답장 — 손님 메시지를 볼 수 없는 사람에게는 키째 없다(읽지도 않는다).
  const wantsReply = isReplyActivityRow(row) && session.capabilities.includes("guest_messages.view");
  const [reservation, role, reply] = await Promise.all([
    reservationId ? readReservation(deps, organizationId, reservationId) : Promise.resolve(null),
    row.actor_kind === "user" && row.actor_user_id ? readActorTier(deps, organizationId, row.actor_user_id) : Promise.resolve(null),
    wantsReply ? readReply(deps, organizationId, row.target_id, row.metadata ?? {}) : Promise.resolve(null),
  ]);
  if (reservation === "error" || reply === "error") return { ok: false, reason: "error" };
  const tierCopy = getDictionary(session.user.preferredLanguage).admin.users.console;
  const tierLabel: Record<OrgTier | "developer", string> = {
    admin: tierCopy.wTierAdmin,
    manager: tierCopy.wTierManager,
    staff: tierCopy.wTierStaff,
    developer: tierCopy.wTierDeveloper,
  };
  const extras: ActivityDetailExtras = {
    actorRole: role ? tierLabel[role] : null,
    reservation: !isReservation
      ? null
      : reservation
        ? buildActivityReservationExtras(reservation, { guest: canSeeActivityGuest(session), amount: canSeeActivityAmount(session) })
        : { state: "missing" },
  };
  if (reply) extras.reply = reply;
  return { ok: true, extras };
}
