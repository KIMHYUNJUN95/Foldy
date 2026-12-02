/**
 * 답장 칸 사진 붙이기 — **순수 모듈**(화면 · 시험). docs/product/47-guest-messaging.md §4-1 「사진 답장」 · §5 「사진 붙이기」
 * 한도 · 형식은 서버(`reply-photos.ts` · `sendGuestReply`)가 다시 본다 — 여기는 화면이 미리 막는 것뿐.
 */

import { REPLY_PHOTO_LIMITS, type ReplyPhotoMime } from "@/lib/guest-messages/reply-photos";
import type { InboxMessage } from "@/lib/guest-messages/inbox-model";

/**
 * `gif_choice` = Airbnb 대화에 3MB 넘는 GIF — 올리지 않고 「멈춘 사진으로 보낼까요?」를 기다린다(말없이 바꾸지 않는다).
 * 고르면 `converted` 로 첫 장면 JPEG 가 되어 올라가고, 싫으면 빼면 된다.
 */
export type AttachStatus = "uploading" | "ready" | "failed" | "gif_choice";

/** `still` = GIF 를 첫 장면 JPEG 로 바꿔 보낸다(Booking.com 등 GIF 안 받는 채널 · 큰 GIF 를 바꾸기로 고름). */
export type AttachNote = "still" | null;

export type AttachItem = {
  id: string;
  previewUrl: string;
  /** 줄인 사진(다시 올리기용). */
  blob: Blob;
  mime: ReplyPhotoMime;
  status: AttachStatus;
  /** 0~1 — 실제로 올라간 바이트 비율. */
  progress: number;
  /** 올리기가 끝난 저장 경로(`ready` 일 때만). */
  path: string | null;
  note: AttachNote;
};

export type AttachAction =
  | { type: "add"; items: AttachItem[] }
  | { type: "progress"; id: string; progress: number }
  | { type: "uploaded"; id: string; path: string }
  | { type: "failed"; id: string }
  | { type: "retry"; id: string }
  /** 큰 GIF → 첫 장면 JPEG(`gif_choice` 일 때만). 미리 보기도 바꾼 사진으로. */
  | { type: "converted"; id: string; blob: Blob; mime: ReplyPhotoMime; previewUrl: string }
  | { type: "remove"; id: string }
  | { type: "removeMany"; ids: readonly string[] }
  | { type: "clear" };

export function attachReducer(state: AttachItem[], action: AttachAction): AttachItem[] {
  switch (action.type) {
    case "add": {
      const room = Math.max(0, REPLY_PHOTO_LIMITS.maxCount - state.length);
      return room === 0 ? state : [...state, ...action.items.slice(0, room)];
    }
    case "progress":
      return state.map((item) =>
        item.id === action.id && item.status === "uploading"
          ? { ...item, progress: Math.min(1, Math.max(item.progress, action.progress)) }
          : item,
      );
    case "uploaded":
      return state.map((item) => (item.id === action.id ? { ...item, status: "ready", progress: 1, path: action.path } : item));
    case "failed":
      return state.map((item) => (item.id === action.id ? { ...item, status: "failed", path: null } : item));
    case "retry":
      return state.map((item) =>
        item.id === action.id && item.status === "failed" ? { ...item, status: "uploading", progress: 0, path: null } : item,
      );
    case "converted":
      return state.map((item) =>
        item.id === action.id && item.status === "gif_choice"
          ? { ...item, blob: action.blob, mime: action.mime, previewUrl: action.previewUrl, status: "uploading", progress: 0, path: null, note: "still" }
          : item,
      );
    case "remove":
      return state.filter((item) => item.id !== action.id);
    case "removeMany": {
      const gone = new Set(action.ids);
      return state.filter((item) => !gone.has(item.id));
    }
    case "clear":
      return [];
  }
}

/** 더 넣을 수 있는 장 수. */
export function remainingSlots(items: readonly AttachItem[]): number {
  return Math.max(0, REPLY_PHOTO_LIMITS.maxCount - items.length);
}

export type PhotoBlockReason = "note" | "cancelled" | "channel" | null;

/**
 * 사진을 지금 쓸 수 있는가 — 내부 메모 · 취소된 예약 · 사진 안 되는 채널이면 막는다.
 * 막혀도 넣어 둔 사진은 지우지 않는다(내부 메모에서 답장으로 돌아오면 다시 보인다 — 사용자 결정 7).
 */
export function photoBlockReason(input: { mode: "reply" | "note"; cancelled: boolean; channelOk: boolean }): PhotoBlockReason {
  if (input.mode === "note") return "note";
  if (!input.channelOk) return "channel";
  if (input.cancelled) return "cancelled";
  return null;
}

/**
 * 끌어 놓기(PC) — 끌려 오는 것이 「파일」인가. 글 · 링크 끌기(`text/plain` · `text/uri-list`)는 무시한다.
 * `dragenter` · `dragover` 에서는 파일 내용을 읽을 수 없고 `types` 만 보인다.
 */
export function dragCarriesFiles(types: ArrayLike<string> | null | undefined): boolean {
  if (!types) return false;
  return Array.from(types).includes("Files");
}

// ── 고른 파일의 형식 판정(47 §4-1 「사진 답장」 — 형식 표) ─────────────────────

type FileLike = { type: string; name: string };

const HEIC_MIMES = new Set(["image/heic", "image/heif", "image/heic-sequence", "image/heif-sequence"]);
const HEIC_EXT_RE = /\.(heic|heif)$/i;

/**
 * HEIC/HEIF(아이폰 사진)인가 — 형식 표시가 HEIC 이거나, 형식 표시가 없을 때(빈 문자열 · `application/octet-stream`, PC 크롬이 자주
 * 이렇게 준다) 이름 끝이 .heic/.heif. 형식 표시가 다른 사진(JPEG 등)이면 이름만으로 HEIC 로 보지 않는다.
 */
export function isHeicFile(file: FileLike): boolean {
  const type = (file.type || "").toLowerCase();
  if (HEIC_MIMES.has(type)) return true;
  return (type === "" || type === "application/octet-stream") && HEIC_EXT_RE.test(file.name || "");
}

/** 사진으로 받아 볼 파일인가(고르기 · 붙여넣기 · 끌어 놓기 공통) — `image/*`, 형식 표시가 없는 파일, HEIC. 열 수 없으면 「열 수 없는 사진」. */
export function isPhotoCandidate(file: FileLike): boolean {
  return !file.type || file.type.startsWith("image/") || isHeicFile(file);
}

/** 앱이 줄이는 긴 변(공용 압축 기본값과 같다) — 이보다 큰 PNG 는 JPEG 로 줄인다. */
export const REPLY_PHOTO_MAX_DIM = 1600;

/**
 * PNG 를 PNG 그대로 보낼지 — 채널이 PNG 를 받고(Airbnb · Booking.com 모두), 3MB 이하이며, 긴 변이 줄이기 기준(1600px) 이하일 때만.
 * 아니면 지금처럼 JPEG 로 줄인다(투명한 곳은 흰 바탕).
 */
export function keepPngAsIs(input: { mime: string; bytes: number; width: number; height: number; acceptsPng: boolean }): boolean {
  if (input.mime !== "image/png" || !input.acceptsPng) return false;
  if (!(input.bytes > 0) || input.bytes > REPLY_PHOTO_LIMITS.maxBytes) return false;
  if (!(input.width > 0) || !(input.height > 0)) return false;
  return Math.max(input.width, input.height) <= REPLY_PHOTO_MAX_DIM;
}

export type PhotoComposerState = {
  /** 사진 줄을 보일지(막혔으면 숨김 — 상태는 그대로). */
  visible: boolean;
  canAdd: boolean;
  full: boolean;
  uploading: boolean;
  failed: boolean;
  /** 큰 GIF 가 「멈춘 사진으로 보낼까요?」를 기다린다 — 고르거나 뺄 때까지 보내지 않는다. */
  choosing: boolean;
  /** 멈춘 사진(JPEG)으로 바꿔 보내는 GIF 가 있다. */
  still: boolean;
  /** 고른 사진을 아직 줄이는 중(줄에 들어오기 전) — 이때 보내면 글만 나간다. */
  compressing: boolean;
  /** 보낼 경로(고른 순서). 막혔으면 빈 목록 — 글만 나간다. */
  readyPaths: string[];
  count: number;
};

export function photoComposerState(
  items: readonly AttachItem[],
  block: PhotoBlockReason,
  compressing = 0,
): PhotoComposerState {
  const active = block === null;
  const full = items.length >= REPLY_PHOTO_LIMITS.maxCount;
  return {
    visible: active && items.length > 0,
    canAdd: active && !full,
    full,
    uploading: active && items.some((item) => item.status === "uploading"),
    failed: active && items.some((item) => item.status === "failed"),
    choosing: active && items.some((item) => item.status === "gif_choice"),
    still: active && items.some((item) => item.note === "still"),
    compressing: active && compressing > 0,
    readyPaths: active ? items.filter((item) => item.status === "ready" && item.path).map((item) => item.path as string) : [],
    count: items.length,
  };
}

/** 보내기 단추를 켤지 — 사진만 보내도 된다. 줄이는 중 · 올리는 중 · 못 올린 사진이 있으면 끈다(빼거나 다시 올린 뒤). */
export function canSendWithPhotos(text: string, photos: PhotoComposerState, mode: "reply" | "note"): boolean {
  if (mode === "note") return Boolean(text.trim());
  if (photosBusy(photos)) return false;
  return Boolean(text.trim()) || photos.readyPaths.length > 0;
}

/** 줄이는 중 · 올리는 중 · 못 올린 사진 · 고르기를 기다리는 큰 GIF 가 있다 — 이때는 어느 단추로도 보내지 않는다(번역 확인 창 포함). */
export function photosBusy(photos: PhotoComposerState): boolean {
  return photos.compressing || photos.uploading || photos.failed || photos.choosing;
}

/**
 * 지금 보낼 사진(고른 순서)과 그 줄 id — 보낸 뒤 이 줄만 뺀다. 막혔으면(내부 메모 · 취소된 예약) 글만 나가므로 사진은 남긴다(사용자 결정 7).
 */
export function sentPhotoSelection(items: readonly AttachItem[], block: PhotoBlockReason): { ids: string[]; paths: string[] } {
  if (block !== null) return { ids: [], paths: [] };
  const ready = items.filter((item) => item.status === "ready" && item.path);
  return { ids: ready.map((item) => item.id), paths: ready.map((item) => item.path as string) };
}

export type PhotoHintKey = "wait" | "gif_choice" | "still" | "max" | "separate" | null;

/** 안내 줄 뒤에 붙일 사진 안내(못 올림은 따로 빨간 줄). 큰 GIF 고르기가 먼저(사람이 눌러야 끝난다). */
export function photoHintKey(photos: PhotoComposerState): PhotoHintKey {
  if (photos.compressing) return "wait";
  if (!photos.visible) return null;
  if (photos.choosing) return "gif_choice";
  if (photos.uploading) return "wait";
  if (photos.full) return "max"; // 5장 한도 안내가 멈춘 사진 안내보다 먼저
  if (photos.still) return "still";
  return "separate";
}

/**
 * 줄인 사진이 한도 안인가 — 처음(0)이 넘으면 한 번 더 줄이고(`shrink`), 두 번째(1)도 넘으면 막는다(사용자 결정 3).
 */
export function compressionStep(bytes: number, attempt: 0 | 1): "ok" | "shrink" | "too_large" {
  if (bytes > 0 && bytes <= REPLY_PHOTO_LIMITS.maxBytes) return "ok";
  return attempt === 0 ? "shrink" : "too_large";
}

/** 두 번째 줄이기 — 긴 변 · 품질을 낮춘다(첫 번째는 공용 압축 기본값 1600px · 0.75). */
export const REPLY_PHOTO_SHRINK = { maxDim: 1200, quality: 0.6 } as const;

// ── 대화에 보이는 우리가 보낸 사진 ─────────────────────────────────────────────

/** 사진 줄(글 없이 우리가 올린 사진만)인가. */
export function isOutgoingPhotoMessage(message: InboxMessage): boolean {
  return message.direction === "host" && !message.body.trim() && message.images.some((image) => image.outgoing);
}

function groupKeyOf(message: InboxMessage): string {
  return message.outbox ? (message.outbox.replyGroupId ?? message.outbox.id) : message.id;
}

export type ThreadItem<M extends InboxMessage = InboxMessage> =
  | { kind: "message"; message: M }
  | { kind: "photos"; key: string; messages: M[] };

/**
 * 같은 답장(`reply_group_id`)의 이어진 사진 줄을 한 말풍선으로 묶는다 — 받은 사진과 같은 `gm-photos` 칸.
 * 글 줄(group 0)은 따로 그대로. 다른 답장 · 다른 말이 끼면 끊는다.
 */
export function groupOutgoingPhotos<M extends InboxMessage>(messages: readonly M[]): ThreadItem<M>[] {
  const out: ThreadItem<M>[] = [];
  for (const message of messages) {
    if (!isOutgoingPhotoMessage(message)) {
      out.push({ kind: "message", message });
      continue;
    }
    const key = groupKeyOf(message);
    const last = out[out.length - 1];
    if (last && last.kind === "photos" && last.key === key) last.messages.push(message);
    else out.push({ kind: "photos", key, messages: [message] });
  }
  return out;
}

export type PhotoGroupView = {
  /** 말풍선 전체 — 하나라도 보내는 중 · 차례 기다림이면 흐리게. */
  pending: boolean;
  failedCount: number;
  uncertainCount: number;
  /** 「다시 보내기」가 다시 넣을 줄(보내지 못함 · 다시 보낼 수 있음 · 잠기지 않음). 「모름」은 따로 확인. */
  retryIds: string[];
  uncertainIds: string[];
};

export function photoGroupView(messages: readonly InboxMessage[]): PhotoGroupView {
  let pending = false;
  let failedCount = 0;
  let uncertainCount = 0;
  const retryIds: string[] = [];
  const uncertainIds: string[] = [];
  for (const message of messages) {
    const outbox = message.outbox;
    if (!outbox) continue;
    if (outbox.status === "queued" || outbox.status === "sending") pending = true;
    if (outbox.status === "failed") {
      failedCount += 1;
      if (outbox.retryable && !outbox.locked) retryIds.push(outbox.id);
    }
    if (outbox.status === "uncertain") {
      uncertainCount += 1;
      if (outbox.retryable && !outbox.locked) uncertainIds.push(outbox.id);
    }
  }
  return { pending, failedCount, uncertainCount, retryIds, uncertainIds };
}

// ── 고른 사진 → 줄 칸 ─────────────────────────────────────────────────────────

/**
 * 고른 사진 한 장을 올릴 모양으로 — `reply-photo-upload.ts` `prepareReplyPhoto` 가 만든다.
 * `choice` = 큰 GIF(Airbnb): 원본을 미리 보기로 두고 사람이 고를 때까지 올리지 않는다.
 */
export type PreparedPhoto =
  | { ok: true; blob: Blob; mime: ReplyPhotoMime; note: AttachNote }
  | { ok: "choice"; blob: Blob }
  | { ok: false; reason: "unreadable" | "too_large" };

export type BuildAttachDeps = {
  /** 지금 남은 자리(줄이는 동안 바뀔 수 있어 매번 묻는다). */
  room: () => number;
  prepare: (file: File) => Promise<PreparedPhoto>;
  createUrl: (blob: Blob) => string;
  revoke: (url: string) => void;
  /** 대화를 떠났다(화면이 닫힘 · 다른 대화) — 만든 미리 보기를 놓고 멈춘다. */
  isDisposed: () => boolean;
  nextId: () => string;
  onNotice: (notice: "max" | "unreadable" | "too_large") => void;
};

/** 고른 파일을 줄여 「올리는 중」 칸으로(큰 GIF 는 「고르기 기다림」 칸). 떠났으면 빈 목록(만든 미리 보기 주소는 모두 놓는다). */
export async function buildAttachItems(files: readonly File[], deps: BuildAttachDeps): Promise<AttachItem[]> {
  const images = files.filter(isPhotoCandidate);
  if (images.length === 0) return [];
  const room = deps.room();
  if (room === 0 || images.length > room) deps.onNotice("max");
  const ready: AttachItem[] = [];
  const drop = (list: readonly AttachItem[]) => {
    for (const entry of list) deps.revoke(entry.previewUrl);
  };
  for (const file of images.slice(0, room)) {
    const result = await deps.prepare(file);
    if (deps.isDisposed()) {
      drop(ready);
      return [];
    }
    if (result.ok === false) {
      deps.onNotice(result.reason);
      continue;
    }
    if (result.ok === "choice") {
      ready.push({
        id: deps.nextId(),
        previewUrl: deps.createUrl(result.blob),
        blob: result.blob,
        mime: "image/gif",
        status: "gif_choice",
        progress: 0,
        path: null,
        note: null,
      });
      continue;
    }
    ready.push({
      id: deps.nextId(),
      previewUrl: deps.createUrl(result.blob),
      blob: result.blob,
      mime: result.mime,
      status: "uploading",
      progress: 0,
      path: null,
      note: result.note,
    });
  }
  // 줄이는 동안 다른 고르기가 자리를 채웠을 수 있다 — 넘친 것은 버린다.
  const fit = ready.slice(0, deps.room());
  drop(ready.slice(fit.length));
  return fit;
}
