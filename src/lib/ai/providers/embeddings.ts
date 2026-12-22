/**
 * 임베딩 어댑터(51 §5 `Embeddings`) — 첫 구현 Voyage. `ai-assist-server.ts` 의 `embedTexts` 를 그대로 옮겼다(51a 묶음 A).
 * 입력은 `MaskedText` 만(가리지 않은 글이면 던진다). 키 · 응답 본문은 로그에 남기지 않는다(상태 코드만).
 */

import "server-only";

import { assertMasked, type MaskedText } from "@/lib/ai/mask";
import { fakeEmbedding } from "@/lib/guest-messages/ai-assist-model";
import { GUEST_AI_CONFIG, isGuestAiFake } from "@/lib/guest-messages/ai-config";

const VOYAGE_URL = "https://api.voyageai.com/v1/embeddings";

export function parseVector(raw: unknown): number[] | null {
  if (Array.isArray(raw)) return raw.every((value) => typeof value === "number") ? (raw as number[]) : null;
  if (typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) && parsed.every((value) => typeof value === "number") ? (parsed as number[]) : null;
  } catch {
    return null;
  }
}

function clip(text: string, max: number): string {
  const chars = Array.from(text);
  return chars.length > max ? `${chars.slice(0, max).join("")}…` : text;
}

const VOYAGE_TIMEOUT_MS = 20_000;

/**
 * 글 묶음 → 뜻 숫자(입력 순서). 키 없음 · 실패 · 모양 틀림이면 null.
 * `options.signal` 을 주면 자체 시간 한도(20초)에 더해 그 신호로도 멈춘다(멈추면 null — 부른 쪽의 마감 · 끊김을 따른다).
 */
export async function embedTexts(
  texts: readonly MaskedText[],
  inputType: "query" | "document",
  options: { signal?: AbortSignal } = {},
): Promise<number[][] | null> {
  texts.forEach((text) => assertMasked(text, "embedTexts"));
  if (texts.length === 0) return [];
  const input = texts.map((text) => clip(text.text, GUEST_AI_CONFIG.embedMaxChars) || " ");
  if (isGuestAiFake()) return input.map((text) => fakeEmbedding(text, GUEST_AI_CONFIG.embedDim));
  const key = process.env.VOYAGE_API_KEY?.trim();
  if (!key) return null;
  try {
    const response = await fetch(VOYAGE_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        input,
        model: GUEST_AI_CONFIG.embedModel,
        input_type: inputType,
        output_dimension: GUEST_AI_CONFIG.embedDim,
      }),
      signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(VOYAGE_TIMEOUT_MS)]) : AbortSignal.timeout(VOYAGE_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[guest-ai] voyage error ${response.status}`);
      return null;
    }
    const json = (await response.json()) as { data?: Array<{ embedding?: unknown; index?: number }> };
    const rows = [...(json.data ?? [])].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    if (rows.length !== input.length) return null;
    const out: number[][] = [];
    for (const row of rows) {
      const vector = parseVector(row.embedding);
      if (!vector || vector.length !== GUEST_AI_CONFIG.embedDim) return null;
      out.push(vector);
    }
    return out;
  } catch {
    console.error("[guest-ai] voyage request failed");
    return null;
  }
}
