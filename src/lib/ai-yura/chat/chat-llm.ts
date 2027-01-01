/**
 * 「유라에게 묻기」 글 모델 — Claude 스트리밍 + 읽기 도구(문서 51b §5).
 *
 * 손님 답장(`src/lib/ai/providers/text-model.ts`)과 **같은 모델 · 같은 요금표 · 같은 키**를 쓴다. 저쪽은 JSON 한 번에 받기 전용이라
 * 글을 흘려보내는 이 호출만 여기 둔다. 키 · 응답 본문 · 질문은 로그에 남기지 않는다.
 */

import "server-only";

import Anthropic from "@anthropic-ai/sdk";
import type { ModelUsage } from "@/lib/ai/providers/text-model";
import { costMicroUsd } from "@/lib/guest-messages/ai-assist-model";
import { FAKE_DRAFT_MODEL, GUEST_AI_CONFIG, isGuestAiFake } from "@/lib/guest-messages/ai-config";
import type { YuraModel, YuraModelStep, YuraToolCall } from "./chat-answer";
import type { YuraSummaryStep } from "./chat-memory";

const MAX_TOKENS = 4000;
/** 한 번의 모델 호출 한도. 질문 전체 한도(끊기)는 `answerYuraQuestion` 의 signal 이 맡는다. */
const CALL_TIMEOUT_MS = 45_000;
/** 기억 요약 한 번의 출력 한도(생각 포함) · 시간 한도. 답 흐름 밖(after)에서 돈다. */
const SUMMARY_MAX_TOKENS = 2000;
const SUMMARY_TIMEOUT_MS = 30_000;
const FAKE_SUMMARY = "[fake] The user asked Yura questions in local test mode.";
const FAKE_ANSWER = "[fake] Yura chat is running in local test mode.";

/**
 * 프롬프트 캐싱(문서 51c §2-5) — 이 파일에만 둔다(모델 회사마다 방식이 다르다). 앞에서부터 같은 부분까지만 다시 쓰이므로 잘 안 바뀌는 것이 앞이다:
 *   도구 설명 → 끊는 점 ① → 지시문의 고정 부분 → 끊는 점 ② → 지시문의 바뀌는 부분(묶음 목록 · 메모) → 지난 차례 → 끊는 점 ③ → 이번 질문 · 도구 결과.
 * 끊는 점은 요청 하나에 4개까지다. 앞부분이 모델의 최소 길이보다 짧으면 표시는 무시되고(오류 아님) 제값으로 계산된다.
 * 캐시에 쓰는 값 · 읽는 값은 `toUsage` 가 요금표대로 센다.
 */
const CACHE_POINT = { type: "ephemeral" } as const;
type CacheHint = NonNullable<Parameters<YuraModel>[0]["cache"]>;

function cachedTools(tools: Parameters<YuraModel>[0]["tools"], cache: CacheHint | undefined): Anthropic.ToolUnion[] {
  // 스트리밍 + 우리 도구 → 입력을 만들어지는 대로 받는다. 입력 검사는 `runYuraTool` 이 한다(틀리면 invalid_input).
  return tools.map((tool, index) => ({
    ...tool,
    eager_input_streaming: true,
    ...(cache && index === tools.length - 1 ? { cache_control: CACHE_POINT } : {}),
  })) as Anthropic.ToolUnion[];
}

function cachedSystem(system: string, cache: CacheHint | undefined): string | Anthropic.TextBlockParam[] {
  const fixed = cache ? system.slice(0, cache.systemFixedChars) : "";
  if (!cache || !fixed) return system;
  const rest = system.slice(cache.systemFixedChars);
  return [{ cache_control: CACHE_POINT, text: fixed, type: "text" }, ...(rest.trim() ? [{ text: rest, type: "text" as const }] : [])];
}

function cachedMessages(messages: Parameters<YuraModel>[0]["messages"], cache: CacheHint | undefined): Anthropic.MessageParam[] {
  const last = cache ? cache.priorMessages - 1 : -1;
  return messages.map((message, index) => {
    // 지난 차례는 글(string)로만 온다. 빈 글에는 표시를 붙일 수 없다.
    if (index !== last || typeof message.content !== "string" || !message.content) return message;
    return { content: [{ cache_control: CACHE_POINT, text: message.content, type: "text" }], role: message.role };
  }) as Anthropic.MessageParam[];
}

const noUsage = (): ModelUsage => ({ costMicroUsd: 0, inputTokens: 0, model: GUEST_AI_CONFIG.draftModel, outputTokens: 0 });

function toUsage(raw: Pick<Anthropic.Usage, "cache_creation_input_tokens" | "cache_read_input_tokens" | "input_tokens" | "output_tokens">): ModelUsage {
  const counted = {
    cache_creation_input_tokens: raw.cache_creation_input_tokens,
    cache_read_input_tokens: raw.cache_read_input_tokens,
    input_tokens: raw.input_tokens,
    output_tokens: raw.output_tokens,
  };
  return {
    costMicroUsd: costMicroUsd(counted, GUEST_AI_CONFIG.draftPricePerMTok),
    inputTokens: counted.input_tokens + (counted.cache_creation_input_tokens ?? 0) + (counted.cache_read_input_tokens ?? 0),
    model: GUEST_AI_CONFIG.draftModel,
    outputTokens: counted.output_tokens,
  };
}

/**
 * 오류로 끝난 호출의 비용. 흐름이 시작됐으면 그때까지 받은 사용량(입력은 전부, 출력은 마지막으로 알려 준 만큼 — 실제보다 조금 적을 수 있다)을 쓴다.
 * HTTP 상태로 거절돼 시작도 못 했으면 0 이 확실하다. 둘 다 아니면(연결 오류 · 첫 응답 전 끊김) 모른다 — `costKnown` 을 붙이지 않는다.
 */
function failedStep(reason: "failed" | "aborted", partial: Anthropic.Message | undefined, error: unknown): YuraModelStep {
  if (partial?.usage) return { costKnown: true, ok: false, reason, usage: toUsage(partial.usage) };
  if (reason === "failed" && error instanceof Anthropic.APIError && typeof error.status === "number") return { costKnown: true, ok: false, reason, usage: noUsage() };
  return { ok: false, reason, usage: noUsage() };
}

export const callYuraModel: YuraModel = async (request): Promise<YuraModelStep> => {
  if (isGuestAiFake()) {
    request.onText(FAKE_ANSWER);
    return { content: [{ text: FAKE_ANSWER, type: "text" }], ok: true, stop: "end", text: FAKE_ANSWER, usage: { ...noUsage(), model: FAKE_DRAFT_MODEL } };
  }
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return { costKnown: true, ok: false, reason: "unavailable", usage: noUsage() };

  let response: Anthropic.Message;
  // 흐름이 끊기기 전까지 받은 글(사용량 포함)을 오류 때 읽는다.
  let seenSoFar: (() => Anthropic.Message | undefined) | undefined;
  try {
    const stream = new Anthropic().messages.stream(
      {
        max_tokens: MAX_TOKENS,
        messages: cachedMessages(request.messages, request.cache),
        model: GUEST_AI_CONFIG.draftModel,
        output_config: { effort: "low" },
        system: cachedSystem(request.system, request.cache),
        thinking: { type: "adaptive" },
        // 회사가 모든 업무를 끄면 도구가 없다 — 빈 목록 대신 칸을 뺀다(선택 칸이다).
        ...(request.tools.length > 0 ? { tools: cachedTools(request.tools, request.cache) } : {}),
      },
      { maxRetries: 1, signal: request.signal, timeout: CALL_TIMEOUT_MS },
    );
    seenSoFar = () => stream.currentMessage;
    stream.on("text", (delta) => request.onText(delta));
    response = await stream.finalMessage();
  } catch (error) {
    let partial: Anthropic.Message | undefined;
    try {
      partial = seenSoFar?.();
    } catch {
      partial = undefined;
    }
    if (request.signal.aborted || error instanceof Anthropic.APIUserAbortError) return failedStep("aborted", partial, error);
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error("[yura-chat] Claude API key rejected");
      return { costKnown: true, ok: false, reason: "unavailable", usage: noUsage() };
    }
    console.error(error instanceof Anthropic.APIError ? `[yura-chat] Claude API error ${error.status}` : "[yura-chat] Claude request failed");
    return failedStep("failed", partial, error);
  }

  const usage = toUsage(response.usage);
  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");

  if (response.stop_reason === "end_turn") return { content: response.content, ok: true, stop: "end", text, usage };
  if (response.stop_reason === "tool_use") {
    const toolCalls: YuraToolCall[] = response.content
      .filter((block): block is Anthropic.ToolUseBlock => block.type === "tool_use")
      .map((block) => ({ id: block.id, input: block.input, name: block.name }));
    // 생각 블록을 포함해 받은 content 를 그대로 돌려준다 — 다음 호출에 그대로 실어야 한다.
    if (toolCalls.length > 0) return { content: response.content, ok: true, stop: "tools", text, toolCalls, usage };
  }
  // max_tokens(잘린 답 · 잘린 도구 입력) · refusal · 그 밖 — 도구를 돌리지 않고, 반쪽 답을 저장하지 않는다.
  return { costKnown: true, ok: false, reason: "failed", usage };
};

/**
 * 기억 요약(문서 51b §10) — 도구 없이 글 하나만 받는다. 답과 같은 모델 · 요금표 · 키.
 * 요약 글 · 대화 글은 로그에 남기지 않는다.
 */
export async function callYuraSummarizer(request: { system: string; text: string; signal?: AbortSignal }): Promise<YuraSummaryStep> {
  if (isGuestAiFake()) return { ok: true, text: FAKE_SUMMARY, usage: { ...noUsage(), model: FAKE_DRAFT_MODEL } };
  if (!process.env.ANTHROPIC_API_KEY?.trim()) return { costKnown: true, ok: false, reason: "unavailable", usage: noUsage() };

  let response: Anthropic.Message;
  let seenSoFar: (() => Anthropic.Message | undefined) | undefined;
  try {
    const stream = new Anthropic().messages.stream(
      {
        max_tokens: SUMMARY_MAX_TOKENS,
        messages: [{ content: request.text, role: "user" }],
        model: GUEST_AI_CONFIG.draftModel,
        output_config: { effort: "low" },
        system: request.system,
        thinking: { type: "adaptive" },
      },
      { maxRetries: 1, signal: request.signal, timeout: SUMMARY_TIMEOUT_MS },
    );
    seenSoFar = () => stream.currentMessage;
    response = await stream.finalMessage();
  } catch (error) {
    let partial: Anthropic.Message | undefined;
    try {
      partial = seenSoFar?.();
    } catch {
      partial = undefined;
    }
    const usage = partial?.usage ? toUsage(partial.usage) : noUsage();
    if (request.signal?.aborted || error instanceof Anthropic.APIUserAbortError) return partial?.usage ? { costKnown: true, ok: false, reason: "aborted", usage } : { ok: false, reason: "aborted", usage };
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      console.error("[yura-memory] Claude API key rejected");
      return { costKnown: true, ok: false, reason: "unavailable", usage: noUsage() };
    }
    console.error(error instanceof Anthropic.APIError ? `[yura-memory] Claude API error ${error.status}` : "[yura-memory] Claude request failed");
    // 흐름이 시작됐으면 그때까지의 사용량, HTTP 상태로 거절됐으면 0 이 확실하다. 그 밖은 모른다.
    if (partial?.usage || (error instanceof Anthropic.APIError && typeof error.status === "number")) return { costKnown: true, ok: false, reason: "failed", usage };
    return { ok: false, reason: "failed", usage };
  }

  const usage = toUsage(response.usage);
  // 잘린 요약 · 거절은 저장하지 않는다(쓴 돈은 정산한다).
  if (response.stop_reason !== "end_turn") return { costKnown: true, ok: false, reason: "failed", usage };
  const text = response.content
    .filter((block): block is Anthropic.TextBlock => block.type === "text")
    .map((block) => block.text)
    .join("");
  return { ok: true, text, usage };
}
