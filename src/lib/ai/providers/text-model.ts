/**
 * 글 모델 어댑터(51 §5 `TextModel`) — 첫 구현 Claude. `ai-assist-server.ts` 의 `callGuestJsonModel` 을 그대로 옮겼다(51a 묶음 A).
 * 지시문 · 사용자 글은 `MaskedText` 만(가리지 않은 글이면 던진다). 키 · 응답 본문은 로그에 남기지 않는다.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import { assertMasked, type MaskedText } from "@/lib/ai/mask";
import { costMicroUsd } from "@/lib/guest-messages/ai-assist-model";
import { GUEST_AI_CONFIG } from "@/lib/guest-messages/ai-config";

export type ModelUsage = { model: string; inputTokens: number; outputTokens: number; costMicroUsd: number };

export const NO_USAGE: ModelUsage = { model: GUEST_AI_CONFIG.draftModel, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };

/** JSON 출력 호출 하나 — 실패해도 쓴 토큰 · 비용은 돌려준다. 키 없음 · 키 거절은 `unavailable`, 그 밖은 `failed`. */
export type GuestJsonCall = ({ ok: true; parsed: unknown } | { ok: false; reason: "unavailable" | "failed" }) & ModelUsage;

export async function callGuestJsonModel(request: {
  system: MaskedText;
  user: MaskedText;
  schema: Record<string, unknown>;
  maxTokens: number;
  timeoutMs: number;
  logTag: string;
  /** SDK 다시 하기 횟수(기본 1) — 마감이 있는 일은 0(다시 하면 시간이 두 배). */
  maxRetries?: number;
}): Promise<GuestJsonCall> {
  assertMasked(request.system, "callGuestJsonModel.system");
  assertMasked(request.user, "callGuestJsonModel.user");
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return { ok: false, reason: "unavailable", ...NO_USAGE };
  const client = new Anthropic();
  let response: Anthropic.Message;
  try {
    response = await client.messages.create(
      {
        model: GUEST_AI_CONFIG.draftModel,
        max_tokens: request.maxTokens,
        thinking: { type: "adaptive" },
        output_config: { effort: "low", format: { type: "json_schema", schema: request.schema } },
        system: request.system.text,
        messages: [{ role: "user", content: request.user.text }],
      },
      { timeout: request.timeoutMs, maxRetries: request.maxRetries ?? 1 },
    );
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error(`${request.logTag} Claude API key rejected`);
      return { ok: false, reason: "unavailable", ...NO_USAGE };
    }
    console.error(error instanceof Anthropic.APIError ? `${request.logTag} Claude API error ${error.status}` : `${request.logTag} Claude request failed`);
    return { ok: false, reason: "failed", ...NO_USAGE };
  }
  const usage = {
    input_tokens: response.usage.input_tokens,
    output_tokens: response.usage.output_tokens,
    cache_creation_input_tokens: response.usage.cache_creation_input_tokens,
    cache_read_input_tokens: response.usage.cache_read_input_tokens,
  };
  const base: ModelUsage = {
    model: GUEST_AI_CONFIG.draftModel,
    inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0),
    outputTokens: usage.output_tokens,
    costMicroUsd: costMicroUsd(usage, GUEST_AI_CONFIG.draftPricePerMTok),
  };
  if (response.stop_reason === "refusal" || response.stop_reason === "max_tokens") return { ok: false, reason: "failed", ...base };
  const text = response.content.find((block): block is Anthropic.TextBlock => block.type === "text")?.text;
  try {
    return { ok: true, parsed: text ? JSON.parse(text) : null, ...base };
  } catch {
    return { ok: false, reason: "failed", ...base };
  }
}
