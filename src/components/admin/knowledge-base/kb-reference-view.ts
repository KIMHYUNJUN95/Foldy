/**
 * 참고 자료 보기(묶음 E2 화면) 순수 규칙 — 상태 말 · 실패 날수 · 고르기 전 검사 · 가린 값 나누기 · 이유 키 묶기. docs/product/51a §10-15.
 *
 * 서버 규칙 파일(`@/lib/ai/reference-model`)은 `node:crypto` 를 불러 화면 번들에 넣을 수 없다 — 형식 목록 · 「7일」 · 링크 상한은
 * 여기 같은 값을 두고, 테스트(`kb-reference-view.test.ts`)가 서버 값과 같은지 본다. 서버가 언제나 다시 검사한다.
 */

import type { ReferenceLimits, ReferenceUsage } from "@/lib/ai/reference-model";
import type { ReferenceSource } from "@/lib/ai/reference-types";

export const REF_FILE_MIMES = [
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
  "image/jpeg",
  "image/png",
] as const;
export type RefFileMime = (typeof REF_FILE_MIMES)[number];

/** 실패가 이 날수를 넘으면 근거에서 빠진다(서버 `REFERENCE_RULES.staleDays`). 「내용 바뀜」 표시도 같은 7일. */
export const REF_STALE_DAYS = 7;
export const REF_CHANGED_DAYS = 7;
/** 「가리기가 잘못됐어요」 메모 상한(서버 `NOTE_MAX`). */
export const REF_NOTE_MAX = 1000;

const DAY_MS = 86_400_000;

const EXT_MIME: Readonly<Record<string, RefFileMime>> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
};

/** 브라우저가 형식을 비워 주는 경우(.docx · .txt 가 흔함)에는 확장자로 고른다. 모르는 형식은 null. */
export function refMimeOf(file: { type: string; name: string }): RefFileMime | null {
  if ((REF_FILE_MIMES as readonly string[]).includes(file.type)) return file.type as RefFileMime;
  if (file.type && file.type !== "application/octet-stream") return null;
  const ext = /\.([a-z0-9]+)$/i.exec(file.name)?.[1]?.toLowerCase();
  return ext ? (EXT_MIME[ext] ?? null) : null;
}

export type RefFileError = "unsupported_type" | "file_too_large" | "files_full" | "bytes_full";

/** 파일 고르기 직후 — 서버 `checkFileUpload` 와 같은 순서(형식 → 파일 크기 → 회사 파일 수 → 회사 용량). 쪽 수는 읽은 뒤 서버가 본다. */
export function refCheckFile(input: {
  mime: RefFileMime | null;
  bytes: number;
  usage: ReferenceUsage;
  limits: ReferenceLimits;
}): RefFileError | null {
  if (!input.mime) return "unsupported_type";
  if (input.bytes > input.limits.fileMaxBytes) return "file_too_large";
  if (input.usage.files + 1 > input.limits.maxFiles) return "files_full";
  if (input.usage.bytes + input.bytes > input.limits.maxBytes) return "bytes_full";
  return null;
}

export type RefLinkError = "url_required" | "invalid_url" | "not_https" | "links_full";

/** 링크 넣기 전 — 주소 꼴 · https · 회사 링크 수(서버 `checkLinkAdd`). 막힌 주소(사내망 등)는 서버만 안다. */
export function refCheckLink(raw: string, usage: ReferenceUsage, limits: Pick<ReferenceLimits, "maxLinks">): RefLinkError | null {
  const value = raw.trim();
  if (!value) return "url_required";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "invalid_url";
  }
  if (url.protocol !== "https:") return url.protocol === "http:" ? "not_https" : "invalid_url";
  if (!url.hostname) return "invalid_url";
  if (usage.links + 1 > limits.maxLinks) return "links_full";
  return null;
}

/**
 * 올릴 몸통 — 브라우저가 형식을 모를 때(빈 값 · octet-stream) storage 는 File 의 type 을 쓰고 contentType 옵션은 무시하므로,
 * 우리가 정한 형식으로 다시 감싼다(안 그러면 마무리에서 unsupported_type).
 */
export function refUploadBody(body: Blob, mime: string, name?: string): File {
  const fileName = name ?? (body instanceof File ? body.name : "upload");
  if (body instanceof File && body.type === mime && body.name === fileName) return body;
  return new File([body], fileName, { type: mime });
}

/** 마무리 응답 → 다음 할 일. 한 번만 다시, busy(이미 읽기 시작)는 두고, 나머지 실패는 지워 「읽는 중」 유령 · 한도를 돌려준다. */
export function refFinalizeNext(res: { ok: true } | { ok: false; error: string } | null, attempt: number): "done" | "retry" | "delete" | "keep" {
  if (res?.ok) return "done";
  const error = res && !res.ok ? res.error : "failed";
  if (error === "busy") return "keep";
  if ((error === "failed" || error === "not_uploaded") && attempt < 1) return "retry";
  return "delete";
}

/** 붙여 넣은 글 → .txt 파일(같은 서명 올림 흐름). 이름은 제목에서, 없으면 기본 이름. */
export function refTextFileName(title: string, fallback: string): string {
  const base = (title.trim() || fallback).replace(/[\\/:*?"<>|\n\r\t]+/g, " ").trim().slice(0, 80) || "reference";
  return `${base}.txt`;
}

/** 화면 상태 말 다섯 — 읽음 · 내용 바뀜 · 읽기 실패 · 읽는 중 · 근거에서 빠짐. */
export type RefDisplayStatus = "read" | "changed" | "failed" | "reading" | "dropped";

/**
 * 서버 상태(이미 7일 넘은 실패는 stale) → 화면 말. 실패가 바뀜보다 먼저(지금 문제가 먼저 보이게).
 * 「내용 바뀜」은 다시 읽기가 다른 내용을 만든 뒤 7일 동안만.
 */
export function refDisplayStatus(source: Pick<ReferenceSource, "status" | "contentChangedAt">, now: Date): RefDisplayStatus {
  switch (source.status) {
    case "processing":
      return "reading";
    case "stale":
      return "dropped";
    case "failed":
    case "warning":
      return "failed";
    default: {
      const changed = source.contentChangedAt ? Date.parse(source.contentChangedAt) : Number.NaN;
      return !Number.isNaN(changed) && now.getTime() - changed <= REF_CHANGED_DAYS * DAY_MS ? "changed" : "read";
    }
  }
}

/** 실패 며칠째(첫 실패가 오늘이면 1일째). 실패 중이 아니면 null. */
export function refFailingDays(failSince: string | null, now: Date): number | null {
  const since = failSince ? Date.parse(failSince) : Number.NaN;
  if (Number.isNaN(since)) return null;
  return Math.max(1, Math.floor((now.getTime() - since) / DAY_MS) + 1);
}

/** 근거에서 빠지기까지 남은 날(올림, 0 이상). 실패 중이 아니면 null. */
export function refDaysUntilDropped(failSince: string | null, now: Date): number | null {
  const since = failSince ? Date.parse(failSince) : Number.NaN;
  if (Number.isNaN(since)) return null;
  return Math.max(0, Math.ceil((since + REF_STALE_DAYS * DAY_MS - now.getTime()) / DAY_MS));
}

/** 저장된 대목은 이미 가린 글 — 가림 표시(`[…]` · `{wifi}` · `{entry_code_room}`)는 화면에서 ••••. */
const MASK_RE = /\[…\]|\{wifi\}|\{entry_code_room\}/g;

export type RefMaskPart = { kind: "text"; text: string } | { kind: "mask" };

export function refMaskParts(body: string): RefMaskPart[] {
  const parts: RefMaskPart[] = [];
  let cursor = 0;
  for (const match of body.matchAll(MASK_RE)) {
    const at = match.index ?? 0;
    if (at > cursor) parts.push({ kind: "text", text: body.slice(cursor, at) });
    parts.push({ kind: "mask" });
    cursor = at + match[0].length;
  }
  if (cursor < body.length) parts.push({ kind: "text", text: body.slice(cursor) });
  return parts;
}

export function refHasMask(body: string): boolean {
  return refMaskParts(body).some((part) => part.kind === "mask");
}

/** 읽기 실패 · 기록 이유 키(서버 여러 갈래) → 화면 말 하나. 모르는 키는 「잠시 뒤 다시」. */
export type RefReason =
  | "login"
  | "address"
  | "unreachable"
  | "tooBig"
  | "tooManyPages"
  | "type"
  | "unreadable"
  | "empty"
  | "full"
  | "deferred"
  | "unchanged"
  | "budget"
  | "consent"
  | "linksFull"
  | "interrupted"
  | "waiting"
  | "retryLater";

const REASONS: Readonly<Record<string, RefReason>> = {
  login_required: "login",
  invalid_url: "address",
  not_https: "address",
  blocked_address: "address",
  too_many_redirects: "unreachable",
  timeout: "unreachable",
  http_error: "unreachable",
  too_large: "tooBig",
  file_too_large: "tooBig",
  reader_too_large: "tooBig",
  too_many_pages: "tooManyPages",
  file_too_many_pages: "tooManyPages",
  too_much_text: "tooManyPages",
  unsupported_type: "type",
  type_mismatch: "type",
  unreadable: "unreadable",
  reader_failed: "unreadable",
  empty: "empty",
  files_full: "full",
  bytes_full: "full",
  pages_full: "full",
  // 링크는 개수 한도 — 같은 「가득 참」 갈래지만 무엇이 찼는지 보이게.
  links_full: "linksFull",
  read_interrupted: "interrupted",
  reader_deferred: "waiting",
  deferred: "deferred",
  unchanged: "unchanged",
  // 회사 달 AI 예산을 다 씀 — 서버가 다시 하지 않는다.
  budget_exhausted: "budget",
  // 해외 처리 동의를 거둔 회사(51a §12-4).
  consent_required: "consent",
};

export function refReason(key: string | null): RefReason | null {
  if (!key) return null;
  return Object.prototype.hasOwnProperty.call(REASONS, key) ? REASONS[key] : "retryLater";
}

/** 사용량 막대 — 0~100 정수(넘쳐도 100). */
export function refMeterPercent(used: number, max: number): number {
  if (!(max > 0)) return 0;
  return Math.min(100, Math.max(0, Math.round((used / max) * 100)));
}

/** 바이트 → MB(소수 한 자리, 10MB 넘으면 정수). */
export function refMb(bytes: number): string {
  const mb = bytes / 1_048_576;
  return mb >= 10 ? String(Math.round(mb)) : String(Math.round(mb * 10) / 10);
}

/** 링크 줄 아래 작은 글 — 주소의 호스트만. */
export function refHost(url: string | null): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** 파일 종류 짧은 말 고르기 키. */
export type RefFileKind = "pdf" | "word" | "text" | "image";
export function refFileKind(mime: string | null): RefFileKind {
  if (mime === "application/pdf") return "pdf";
  if (mime === "image/jpeg" || mime === "image/png") return "image";
  if (mime === "text/plain") return "text";
  return "word";
}
