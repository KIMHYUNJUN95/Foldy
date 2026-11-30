/**
 * 사진 답장 — 서버 쪽(service_role). docs/product/47-guest-messaging.md §4-1 「사진 답장」
 *
 * - 예약이 취소됐나: 예약 줄(`reservations.status` · Beds24 원래 상태)이 기준, 예약 줄이 없으면 대화의 `booking_status`.
 * - 올린 사진 확인: 저장소에 실제로 있고 크기 · 형식이 맞는가(화면이 보낸 값은 믿지 않는다).
 * - 보낼 때 사진 읽기: 저장소에서 받아 메모리에서만 base64. 경로 · 바이트는 로그에 남기지 않는다(줄 번호만).
 */

import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { autoBookingStatus } from "@/lib/guest-messages/auto-model";
import type { AttachmentLoad } from "@/lib/guest-messages/outbox";
import { GUEST_MEDIA_BUCKET } from "@/lib/guest-messages/message-media";
import type { GuestChannelKey } from "@/lib/guest-messages/types";
import {
  REPLY_PHOTO_LIMITS,
  isOrgOutgoingMediaPath,
  isPhotoSendableChannel,
  isReplyPhotoMimeForChannel,
  outboxPhotoOf,
  replyPhotoSendName,
  type ParsedReplyPhotoPath,
  type ReplyPhotoMime,
} from "@/lib/guest-messages/reply-photos";

type Client = SupabaseClient<Database>;

type ConversationBooking = { id: string; reservation_id: string | null; booking_status: string | null };

/**
 * 취소된 예약의 대화 id. `strict` 가 아니면 예약을 못 읽어도 막지 않는다(발송 작업 — Beds24 가 마지막으로 거절한다).
 * `strict` 면 읽기 실패를 던진다(답장 넣기 — 화면에 다시 시도로).
 */
export async function cancelledConversationIds(
  supabase: Client,
  organizationId: string,
  conversations: readonly ConversationBooking[],
  options: { strict?: boolean } = {},
): Promise<Set<string>> {
  const cancelled = new Set<string>();
  const reservationIds = [...new Set(conversations.map((row) => row.reservation_id).filter((id): id is string => !!id))];
  const byReservation = new Map<string, boolean>();
  if (reservationIds.length > 0) {
    const reservations = await supabase
      .from("reservations")
      .select("id, status, raw_status:raw_payload->>status")
      .eq("organization_id", organizationId)
      .in("id", reservationIds);
    if (reservations.error) {
      if (options.strict) throw new Error(`reservation read failed: ${reservations.error.message}`);
      console.error("[guest-messages/reply-photos] reservation read failed", reservations.error.code ?? "unknown");
    } else {
      for (const row of (reservations.data ?? []) as unknown as Array<{ id: string; status: string | null; raw_status: string | null }>) {
        byReservation.set(row.id, autoBookingStatus(row.status, row.raw_status) === "cancelled");
      }
    }
  }
  for (const conversation of conversations) {
    const fromReservation = conversation.reservation_id ? byReservation.get(conversation.reservation_id) : undefined;
    const isCancelled = fromReservation ?? autoBookingStatus(null, conversation.booking_status) === "cancelled";
    if (isCancelled) cancelled.add(conversation.id);
  }
  return cancelled;
}

export type VerifiedReplyPhoto = { path: string; mime: ReplyPhotoMime; bytes: number; name: string };

/**
 * 올린 사진이 저장소에 있는지 — 같은 올림 폴더를 한 번씩 나열해 이름 · 크기 · 형식을 보고, 파일을 읽어 앞 바이트도 본다.
 * 없음 → `photo_missing`, 3MB 넘음 → `photo_too_large`, 저장된 형식이 없거나 경로와 다름 · 앞 바이트가 그 형식이 아님 → `photo_type`.
 * (앞 바이트를 넣을 때 보니, 보낼 때 형식 때문에 실패하는 일은 넣은 뒤 파일이 바뀐 경우뿐이다.)
 */
export async function verifyReplyPhotoObjects(
  supabase: Client,
  photos: readonly (ParsedReplyPhotoPath & { path: string })[],
): Promise<{ ok: true; photos: VerifiedReplyPhoto[] } | { ok: false; errorKey: "photo_missing" | "photo_too_large" | "photo_type" | "failed" }> {
  const folders = new Map<string, Map<string, { size: number; mimetype: string | null }>>();
  for (const photo of photos) {
    const folder = photo.path.slice(0, photo.path.lastIndexOf("/"));
    if (folders.has(folder)) continue;
    const listed = await supabase.storage.from(GUEST_MEDIA_BUCKET).list(folder, { limit: 20 });
    if (listed.error) return { ok: false, errorKey: "failed" };
    const files = new Map<string, { size: number; mimetype: string | null }>();
    for (const item of listed.data ?? []) {
      const meta = (item.metadata ?? {}) as { size?: unknown; mimetype?: unknown };
      files.set(item.name, {
        size: typeof meta.size === "number" ? meta.size : Number.NaN,
        mimetype: typeof meta.mimetype === "string" ? meta.mimetype : null,
      });
    }
    folders.set(folder, files);
  }
  const out: VerifiedReplyPhoto[] = [];
  for (const photo of photos) {
    const folder = photo.path.slice(0, photo.path.lastIndexOf("/"));
    const file = folders.get(folder)?.get(photo.path.slice(photo.path.lastIndexOf("/") + 1));
    if (!file || !Number.isFinite(file.size) || file.size <= 0) return { ok: false, errorKey: "photo_missing" };
    if (file.size > REPLY_PHOTO_LIMITS.maxBytes) return { ok: false, errorKey: "photo_too_large" };
    if (!file.mimetype || file.mimetype !== photo.mime) return { ok: false, errorKey: "photo_type" };
    const downloaded = await supabase.storage.from(GUEST_MEDIA_BUCKET).download(photo.path);
    if (downloaded.error || !downloaded.data) return { ok: false, errorKey: "failed" };
    if (!hasImageSignature(new Uint8Array(await downloaded.data.arrayBuffer()), photo.mime)) return { ok: false, errorKey: "photo_type" };
    out.push({ path: photo.path, mime: photo.mime, bytes: file.size, name: replyPhotoSendName(photo.index, photo.mime) });
  }
  return { ok: true, photos: out };
}

/** 파일 앞 바이트가 그 형식인가(JPEG FF D8 FF · PNG 89 50 4E 47 · GIF 「GIF87a」/「GIF89a」) — 올린 쪽이 붙인 형식 이름만 믿지 않는다. */
export function hasImageSignature(bytes: Uint8Array, mime: ReplyPhotoMime): boolean {
  if (mime === "image/jpeg") return bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/gif")
    return (
      bytes.length > 6 &&
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38 &&
      (bytes[4] === 0x37 || bytes[4] === 0x39) && bytes[5] === 0x61
    );
  return bytes.length > 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
}

/** 발송 때 사진 한 장 내려받기 시간 제한 — `outboxDeadlineFrom()` 계산에 들어간다. */
export const OUTBOX_PHOTO_DOWNLOAD_TIMEOUT_MS = 8_000;

/**
 * 발송 큐 사진 줄 → Beds24 에 실을 사진(base64).
 * - 경로가 이 조직 · 이 대화 것이 아님 · 이 채널이 받지 않는 형식(Booking.com 의 GIF 등) · 비었음 · 3MB 넘음 · 앞 바이트가 그 형식이 아님
 *   → `permanent`(다시 해도 같다).
 * - 저장소에서 못 읽음 → 잠깐 실패(발송 큐가 몇 번 더 해 본다).
 */
export async function loadOutboxPhoto(
  supabase: Client,
  organizationId: string,
  row: { id: string; conversation_id: string; attachments: unknown },
  channel: GuestChannelKey | null,
): Promise<AttachmentLoad> {
  const photo = outboxPhotoOf(row.attachments);
  if (!photo || !isOrgOutgoingMediaPath(photo.path, organizationId, row.conversation_id)) {
    console.error("[guest-messages/reply-photos] outbox photo path refused", { outboxId: row.id });
    return { ok: false, permanent: true };
  }
  // 사진 안 되는 채널은 어댑터가 `photo_channel` 로 거절한다(예전 그대로). 사진 되는 채널인데 그 형식을 안 받으면(Booking.com 의 GIF) 여기서.
  if (isPhotoSendableChannel(channel) && !isReplyPhotoMimeForChannel(channel, photo.mime)) {
    console.error("[guest-messages/reply-photos] outbox photo type not accepted by channel", { outboxId: row.id });
    return { ok: false, permanent: true };
  }
  let bytes: Buffer;
  try {
    const downloaded = await supabase.storage
      .from(GUEST_MEDIA_BUCKET)
      .download(photo.path, undefined, { signal: AbortSignal.timeout(OUTBOX_PHOTO_DOWNLOAD_TIMEOUT_MS) });
    if (downloaded.error || !downloaded.data) throw new Error("download failed");
    bytes = Buffer.from(await downloaded.data.arrayBuffer());
  } catch {
    // 시간 제한(멈춘 저장소)도 잠깐 실패 — 바퀴가 60초를 넘기지 않게.
    console.error("[guest-messages/reply-photos] outbox photo download failed", { outboxId: row.id });
    return { ok: false, permanent: false };
  }
  if (bytes.length === 0 || bytes.length > REPLY_PHOTO_LIMITS.maxBytes || !hasImageSignature(bytes, photo.mime)) {
    console.error("[guest-messages/reply-photos] outbox photo refused", { outboxId: row.id });
    return { ok: false, permanent: true };
  }
  return { ok: true, attachment: { base64: bytes.toString("base64"), name: photo.name, mimeType: photo.mime } };
}
