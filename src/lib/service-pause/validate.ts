import type { ServicePauseMessages } from "./types";

/** 운영자 문구 한 칸의 최대 글자(DB CHECK 와 같다 — 202612240101). */
export const SERVICE_PAUSE_MESSAGE_MAX = 500;
/** 예상 끝 시각은 지금부터 이 안이어야 한다(잘못 적은 해 · 달 막기). */
export const SERVICE_PAUSE_MAX_AHEAD_MS = 30 * 24 * 60 * 60 * 1000;

export type ServicePauseInput = { messages: ServicePauseMessages; endsAt: string | null };
export type ServicePauseInvalid = "message_too_long" | "ends_at_invalid" | "ends_at_past" | "ends_at_too_far";
export type ServicePauseValues = {
  message_ko: string | null;
  message_ja: string | null;
  message_en: string | null;
  ends_at: string | null;
};

const EDGE_SPACE = /^[\s　​﻿]+|[\s　​﻿]+$/g;

function normalizeMessage(value: unknown): string | null | "too_long" {
  if (typeof value !== "string") return null;
  const trimmed = value.replace(EDGE_SPACE, "");
  if (trimmed.length === 0) return null;
  return [...trimmed].length > SERVICE_PAUSE_MESSAGE_MAX ? "too_long" : trimmed;
}

/** 비어 있는 언어는 null(화면이 기본 문구를 쓴다). 끝 시각은 null 이거나 지금보다 뒤 · 30일 안. */
export function validateServicePauseInput(
  input: ServicePauseInput,
  nowMs: number = Date.now(),
): { ok: true; values: ServicePauseValues } | { ok: false; error: ServicePauseInvalid } {
  const messages = (input?.messages ?? {}) as Partial<ServicePauseMessages>;
  const ko = normalizeMessage(messages.ko);
  const ja = normalizeMessage(messages.ja);
  const en = normalizeMessage(messages.en);
  if (ko === "too_long" || ja === "too_long" || en === "too_long") return { ok: false, error: "message_too_long" };

  let endsAt: string | null = null;
  const rawEnds = input?.endsAt;
  if (rawEnds !== null && rawEnds !== undefined && rawEnds !== "") {
    if (typeof rawEnds !== "string") return { ok: false, error: "ends_at_invalid" };
    const ms = Date.parse(rawEnds);
    if (!Number.isFinite(ms)) return { ok: false, error: "ends_at_invalid" };
    if (ms <= nowMs) return { ok: false, error: "ends_at_past" };
    if (ms - nowMs > SERVICE_PAUSE_MAX_AHEAD_MS) return { ok: false, error: "ends_at_too_far" };
    endsAt = new Date(ms).toISOString();
  }
  return { ok: true, values: { message_ko: ko, message_ja: ja, message_en: en, ends_at: endsAt } };
}
