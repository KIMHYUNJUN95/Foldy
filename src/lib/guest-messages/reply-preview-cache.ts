/**
 * 답장 번역 미리보기 짧은 캐시 — 같은 글을 같은 언어로 다시 미리보면 DeepL 을 다시 부르지 않는다(사용량 · 비용, 2026-12-03 점검 수정).
 * 키에 **회사 id** 가 들어간다(회사끼리 섞이지 않게). 글은 해시로만 들고, 서버 프로세스 메모리에만 10분 · 최대 200개.
 */

import "server-only";

import { createHash } from "node:crypto";

export const REPLY_PREVIEW_TTL_MS = 10 * 60_000;
export const REPLY_PREVIEW_MAX_ENTRIES = 200;

type Entry = { text: string; expiresAt: number };

const entries = new Map<string, Entry>();

export function replyPreviewKey(args: { organizationId: string; text: string; sourceLang: string; targetLang: string }): string {
  const digest = createHash("sha256").update(args.text).digest("hex");
  return `${args.organizationId}|${args.sourceLang}|${args.targetLang}|${digest}`;
}

export function readReplyPreview(key: string, nowMs: number = Date.now()): string | null {
  const hit = entries.get(key);
  if (!hit) return null;
  if (hit.expiresAt <= nowMs) {
    entries.delete(key);
    return null;
  }
  return hit.text;
}

export function writeReplyPreview(key: string, text: string, nowMs: number = Date.now()): void {
  entries.delete(key);
  entries.set(key, { text, expiresAt: nowMs + REPLY_PREVIEW_TTL_MS });
  while (entries.size > REPLY_PREVIEW_MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
}

export function clearReplyPreviewCache(): void {
  entries.clear();
}
