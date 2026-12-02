/**
 * 손님 답장에 붙이는 사진 — **순수 모듈**(서버 · 화면 · 시험). docs/product/47-guest-messaging.md §4-1 「사진 답장」
 *
 * - 한 답장에 5장까지 · 한 장 3MB 까지(앱이 긴 변 1600px JPEG 로 줄여 올린다).
 * - 형식은 채널이 받는 것(Beds24 문서 2026-11-30): Airbnb JPEG · PNG · GIF, Booking.com JPEG · PNG — `replyPhotoMimesFor()` 하나가 기준
 *   (화면 · 서버 액션 · 발송 작업 · DB 함수 202611300002 가 같은 규칙). GIF 는 줄이지 않고 그대로(움직임 그대로) 보낸다.
 * - 사진은 Airbnb · Booking.com 예약에만(다른 OTA 는 Beds24 문서에 사진 지원이 없다). 취소된 예약은 Beds24 가 거절한다.
 * - 올리는 곳: guest-message-media 버킷 `<조직>/<대화>/out/<올림 번호 uuid>/<n>.jpg|png|gif` — 받은 사진 사본(`isOrgMediaPath`, 4칸)과
 *   다른 모양이고 따로 확인한다.
 */

import type { GuestChannelKey } from "@/lib/guest-messages/types";
import { parseMessageBody } from "@/lib/guest-messages/message-body";

export const REPLY_PHOTO_LIMITS = {
  maxCount: 5,
  maxBytes: 3 * 1024 * 1024,
} as const;

export type ReplyPhotoMime = "image/jpeg" | "image/png" | "image/gif";

/** 어느 채널이든 받을 수 있는 형식 전체(경로 · 저장 모양 확인용). 채널마다 되는 것은 `replyPhotoMimesFor()`. */
export const REPLY_PHOTO_MIMES: readonly ReplyPhotoMime[] = ["image/jpeg", "image/png", "image/gif"];

const EXT: Record<ReplyPhotoMime, "jpg" | "png" | "gif"> = { "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };
const MIME_OF_EXT: Record<string, ReplyPhotoMime> = { jpg: "image/jpeg", png: "image/png", gif: "image/gif" };

/** 채널 → 보낼 수 있는 사진 형식(Beds24 문서: Airbnb jpeg/png/gif · Booking.com jpeg/png). 사진이 안 되는 채널은 빈 목록. */
const CHANNEL_PHOTO_MIMES: Partial<Record<GuestChannelKey, readonly ReplyPhotoMime[]>> = {
  airbnb: ["image/jpeg", "image/png", "image/gif"],
  booking: ["image/jpeg", "image/png"],
};

export function replyPhotoMimesFor(channel: GuestChannelKey | null | undefined): readonly ReplyPhotoMime[] {
  return (channel && CHANNEL_PHOTO_MIMES[channel]) || [];
}

/** 이 채널 대화에 이 형식을 보낼 수 있나 — 화면 · 서버 액션 · 발송 작업이 함께 쓰는 하나뿐인 규칙. */
export function isReplyPhotoMimeForChannel(channel: GuestChannelKey | null | undefined, mime: unknown): mime is ReplyPhotoMime {
  return typeof mime === "string" && (replyPhotoMimesFor(channel) as readonly string[]).includes(mime);
}

/** GIF 를 그대로(움직임 그대로) 보낼 수 있는 채널인가. 아니면 화면이 첫 장면을 JPEG 로 바꿔 보낸다. */
export function channelAcceptsGif(channel: GuestChannelKey | null | undefined): boolean {
  return isReplyPhotoMimeForChannel(channel, "image/gif");
}

export function isPhotoSendableChannel(channel: GuestChannelKey | null | undefined): boolean {
  return replyPhotoMimesFor(channel).length > 0;
}

export function isReplyPhotoMime(value: unknown): value is ReplyPhotoMime {
  return typeof value === "string" && (REPLY_PHOTO_MIMES as readonly string[]).includes(value);
}

export function replyPhotoPath(args: {
  organizationId: string;
  conversationId: string;
  uploadId: string;
  index: number;
  mime: ReplyPhotoMime;
}): string {
  return `${args.organizationId}/${args.conversationId}/out/${args.uploadId}/${args.index}.${EXT[args.mime]}`;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const OUT_PATH_RE = new RegExp(`^(${UUID})/(${UUID})/out/(${UUID})/([1-5])\\.(jpg|png|gif)$`);

export type ParsedReplyPhotoPath = {
  organizationId: string;
  conversationId: string;
  uploadId: string;
  index: number;
  mime: ReplyPhotoMime;
};

export function parseReplyPhotoPath(path: unknown): ParsedReplyPhotoPath | null {
  if (typeof path !== "string" || path.length > 200) return null;
  const match = OUT_PATH_RE.exec(path);
  if (!match) return null;
  return {
    organizationId: match[1],
    conversationId: match[2],
    uploadId: match[3],
    index: Number(match[4]),
    mime: MIME_OF_EXT[match[5]],
  };
}

/** 이 조직 · 이 대화가 올린 답장 사진 경로인가(다른 조직 · 다른 대화 · `..` · 모양이 다르면 false). */
export function isOrgOutgoingMediaPath(path: unknown, organizationId: string, conversationId: string): boolean {
  const parsed = parseReplyPhotoPath(path);
  return !!parsed && parsed.organizationId === organizationId && parsed.conversationId === conversationId;
}

export type ReplyPhotoPathError = "too_many_photos" | "photo_missing";

/** 답장에 실린 사진 경로들 — 모양 · 조직 · 대화 · 개수 · 중복. 저장소에 실제로 있는지는 서버가 따로 본다. */
export function validateReplyPhotoPaths(
  paths: unknown,
  organizationId: string,
  conversationId: string,
): { ok: true; photos: ParsedReplyPhotoPath[]; paths: string[] } | { ok: false; errorKey: ReplyPhotoPathError } {
  if (paths === undefined || paths === null) return { ok: true, photos: [], paths: [] };
  if (!Array.isArray(paths)) return { ok: false, errorKey: "photo_missing" };
  if (paths.length > REPLY_PHOTO_LIMITS.maxCount) return { ok: false, errorKey: "too_many_photos" };
  if (new Set(paths).size !== paths.length) return { ok: false, errorKey: "photo_missing" };
  const photos: ParsedReplyPhotoPath[] = [];
  for (const path of paths) {
    if (!isOrgOutgoingMediaPath(path, organizationId, conversationId)) return { ok: false, errorKey: "photo_missing" };
    photos.push(parseReplyPhotoPath(path)!);
  }
  return { ok: true, photos, paths: paths as string[] };
}

/** 발송 큐 · 대기 메시지 줄에 담는 사진 정보(base64 없음). */
export type OutgoingPhotoAttachment = {
  kind: "outgoing_photo";
  path: string;
  mime: ReplyPhotoMime;
  bytes: number;
  name: string;
};

export function isOutgoingPhoto(value: unknown): value is OutgoingPhotoAttachment {
  if (!value || typeof value !== "object") return false;
  const item = value as Record<string, unknown>;
  return item.kind === "outgoing_photo" && typeof item.path === "string" && isReplyPhotoMime(item.mime);
}

export function outgoingPhotosOf(attachments: unknown): OutgoingPhotoAttachment[] {
  return Array.isArray(attachments) ? attachments.filter(isOutgoingPhoto) : [];
}

/** 발송 큐 줄의 사진 하나(`guest_message_outbox.attachments[0]`). 사진 줄이 아니면 null. */
export function outboxPhotoOf(attachments: unknown): { path: string; mime: ReplyPhotoMime; name: string } | null {
  if (!Array.isArray(attachments) || attachments.length === 0) return null;
  const item = attachments[0] as Record<string, unknown> | null;
  if (!item || typeof item.path !== "string" || !isReplyPhotoMime(item.mime)) return null;
  return { path: item.path, mime: item.mime, name: typeof item.name === "string" && item.name ? item.name : "photo" };
}

export function isPhotoOutboxRow(row: { attachments?: unknown }): boolean {
  return Array.isArray(row.attachments) && row.attachments.length > 0;
}

/** Beds24 에 보낼 파일 이름 — 화면에서 온 이름은 쓰지 않는다(손님에게 보이는 이름 · 경로 문자 막기). */
export function replyPhotoSendName(index: number, mime: ReplyPhotoMime): string {
  return `photo-${index}.${EXT[mime]}`;
}

const IMG_TAG_RE = /<img\b[^>]*>/gi;

/**
 * Booking.com 사진 줄에 붙이는 글 — 「(n/N)」. Booking.com 은 글 없는 사진을 거절한다(Beds24 「message could not be sent」, 47 §4-1).
 * 손님에게 그대로 보이는 번호라 번역 문구가 아니다(모든 언어 같은 모양). n = 이 답장의 몇 번째 사진, N = 이 답장의 사진 수.
 */
export function bookingPhotoCaption(index: number, total: number): string {
  const n = Math.max(1, Math.floor(index));
  return `(${n}/${Math.max(n, Math.floor(total))})`;
}

const PHOTO_CAPTION_RE = /^\(\s*\d{1,2}\s*\/\s*\d{1,2}\s*\)$/;

/** 글이 `bookingPhotoCaption` 모양뿐인가(되돌아옴 맞추기에서 사진 줄로 보려고). */
export function isPhotoCaption(text: string): boolean {
  return PHOTO_CAPTION_RE.test(text.trim());
}

/**
 * 본문에서 사진(앵커 · `<img>`)을 뺀 글과, 사진이 있었는지 — 글 + 첫 사진을 한 번에 보낸 Booking.com 되돌아옴을 글 줄에 맞출 때.
 * 주소는 정리된 주소로 남긴다 — 비교하는 두 쪽(되돌아옴 · 큐 줄 글)을 같은 함수로 돌려 맞춘다.
 */
export function splitEchoImages(body: string): { text: string; hadImages: boolean } {
  const source = body ?? "";
  const stripped = source.replace(IMG_TAG_RE, " ");
  let hadImages = stripped !== source;
  const parts: string[] = [];
  for (const segment of parseMessageBody(stripped)) {
    if (segment.type === "image") hadImages = true;
    else if (segment.type === "text") parts.push(segment.text);
    else parts.push(` ${segment.href} `);
  }
  return { text: parts.join("").replace(/\s+/g, " ").trim(), hadImages };
}

/**
 * 되돌아온 host 메시지가 「사진만」인가 — 우리가 사진 줄로 보낸 것의 되돌아옴. 본문이 사진 앵커 · `<img>` 태그 · 공백뿐이거나,
 * 본문이 비었고 첨부가 있을 때. 글이 한 글자라도 있으면 아니다(글 줄은 글로 맞춘다). 단 Booking.com 사진 줄의 번호 글
 * 「(n/N)」(`bookingPhotoCaption`)만 있으면 글로 치지 않는다 — 사진이 같이 있을 때만.
 */
export function isImagesOnlyEcho(message: { body: string; attachments?: readonly unknown[] }): boolean {
  const body = message.body ?? "";
  const stripped = body.replace(IMG_TAG_RE, " ");
  const hadImgTag = stripped !== body;
  const segments = parseMessageBody(stripped).filter((segment) => segment.type !== "text" || segment.text.trim());
  const texts = segments.filter((segment) => segment.type === "text").map((segment) => (segment as { text: string }).text).join("");
  const rest = isPhotoCaption(texts) ? segments.filter((segment) => segment.type !== "text") : segments;
  if (rest.some((segment) => segment.type !== "image")) return false;
  if (rest.length > 0 || hadImgTag) return true;
  return (message.attachments?.length ?? 0) > 0;
}
