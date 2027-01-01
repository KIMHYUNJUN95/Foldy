import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

/** 「유라에게 묻기」 Y2 — Claude 스트리밍 어댑터. 실제 호출 없이 SDK 를 가짜로 바꿔 요청 모양 · 결과 풀이만 본다. */

const sdk = vi.hoisted(() => {
  class APIError extends Error {
    status = 500;
  }
  class AuthenticationError extends APIError {}
  class PermissionDeniedError extends APIError {}
  class APIUserAbortError extends APIError {}
  const state: { calls: Array<{ body: Record<string, unknown>; options: Record<string, unknown> }>; next: (() => unknown) | null; snapshot: unknown; texts: string[] } = {
    calls: [],
    next: null,
    snapshot: undefined,
    texts: [],
  };
  class Anthropic {
    static APIError = APIError;
    static AuthenticationError = AuthenticationError;
    static PermissionDeniedError = PermissionDeniedError;
    static APIUserAbortError = APIUserAbortError;
    messages = {
      stream: (body: Record<string, unknown>, options: Record<string, unknown>) => {
        state.calls.push({ body, options });
        let onText: ((delta: string) => void) | null = null;
        return {
          // 흐름이 끊기기 전까지 받은 글(message_start · message_delta 의 사용량 포함).
          get currentMessage() {
            return state.snapshot;
          },
          finalMessage: async () => {
            for (const text of state.texts) onText?.(text);
            return state.next!();
          },
          on(event: string, cb: (delta: string) => void) {
            if (event === "text") onText = cb;
            return this;
          },
        };
      },
    };
  }
  return { Anthropic, APIError, APIUserAbortError, AuthenticationError, state };
});
vi.mock("@anthropic-ai/sdk", () => ({ default: sdk.Anthropic }));

import { GUEST_AI_CONFIG } from "@/lib/guest-messages/ai-config";
import { YURA_TOOL_DEFINITIONS } from "@/lib/ai-yura/chat/chat-tools";
import { callYuraModel } from "@/lib/ai-yura/chat/chat-llm";

const usage = { cache_creation_input_tokens: 0, cache_read_input_tokens: 100, input_tokens: 1000, output_tokens: 200 };
const request = (signal = new AbortController().signal, onText: (t: string) => void = () => {}) => ({
  messages: [{ content: "hi", role: "user" as const }],
  onText,
  signal,
  system: "SYSTEM",
  tools: YURA_TOOL_DEFINITIONS,
});

beforeEach(() => {
  sdk.state.calls = [];
  sdk.state.texts = [];
  sdk.state.next = null;
  sdk.state.snapshot = undefined;
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("GUEST_AI_FAKE", "");
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("callYuraModel — 요청", () => {
  it("손님 답장과 같은 모델 · 설정으로 부르고, 도구마다 eager_input_streaming 을 붙인다", async () => {
    sdk.state.next = () => ({ content: [{ text: "ok", type: "text" }], stop_reason: "end_turn", usage });
    const signal = new AbortController().signal;
    await callYuraModel(request(signal));
    const { body, options } = sdk.state.calls[0];
    expect(body.model).toBe(GUEST_AI_CONFIG.draftModel);
    expect(body.thinking).toEqual({ type: "adaptive" });
    expect(body.output_config).toEqual({ effort: "low" });
    expect(body.system).toBe("SYSTEM");
    expect(body.messages).toEqual([{ content: "hi", role: "user" }]);
    const tools = body.tools as Array<Record<string, unknown>>;
    expect(tools).toHaveLength(YURA_TOOL_DEFINITIONS.length);
    expect(tools.every((tool) => tool.eager_input_streaming === true)).toBe(true);
    expect(options.signal).toBe(signal);
    expect(options.maxRetries).toBe(1);
  });

  it("키가 없으면 부르지 않고 unavailable", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const out = await callYuraModel(request());
    expect(out).toMatchObject({ ok: false, reason: "unavailable" });
    expect(sdk.state.calls).toHaveLength(0);
  });
});

describe("callYuraModel — 프롬프트 캐싱(문서 51c §2-5)", () => {
  const POINT = { type: "ephemeral" };
  const send = async (over: Record<string, unknown>) => {
    sdk.state.next = () => ({ content: [{ text: "ok", type: "text" }], stop_reason: "end_turn", usage });
    await callYuraModel({ ...request(), ...over } as never);
    return sdk.state.calls[0].body as { messages: Array<{ content: unknown; role: string }>; system: unknown; tools: Array<Record<string, unknown>> };
  };
  const marks = (body: unknown) => JSON.stringify(body).split('"cache_control"').length - 1;
  const turns = [
    { content: "어제 질문", role: "user" as const },
    { content: "어제 답", role: "assistant" as const },
    { content: "오늘 질문", role: "user" as const },
  ];

  it("자리 값이 없으면 표시를 하나도 붙이지 않는다(요청이 그대로다)", async () => {
    const body = await send({ messages: turns });
    expect(marks(body)).toBe(0);
    expect(body.system).toBe("SYSTEM");
    expect(body.messages).toEqual(turns);
  });

  it("끊는 점 3개 — ① 마지막 도구 ② 지시문의 고정 부분 ③ 직전 차례", async () => {
    const body = await send({ cache: { priorMessages: 2, systemFixedChars: 5 }, messages: turns, system: "FIXED\n\nchanging part" });
    expect(marks(body)).toBe(3);
    expect(body.tools.map((tool) => tool.cache_control)).toEqual([...YURA_TOOL_DEFINITIONS.slice(1).map(() => undefined), POINT]);
    expect(body.tools.map((tool) => tool.name)).toEqual(YURA_TOOL_DEFINITIONS.map((tool) => tool.name));
    expect(body.system).toEqual([
      { cache_control: POINT, text: "FIXED", type: "text" },
      { text: "\n\nchanging part", type: "text" },
    ]);
    expect(body.messages).toEqual([turns[0], { content: [{ cache_control: POINT, text: "어제 답", type: "text" }], role: "assistant" }, turns[2]]);
  });

  it("바뀌는 부분이 없으면 지시문은 고정 덩어리 하나, 지난 차례가 없으면 ③ 은 없다", async () => {
    const body = await send({ cache: { priorMessages: 0, systemFixedChars: 6 } });
    expect(marks(body)).toBe(2);
    expect(body.system).toEqual([{ cache_control: POINT, text: "SYSTEM", type: "text" }]);
    expect(body.messages).toEqual([{ content: "hi", role: "user" }]);
  });

  it("도구 결과가 붙은 뒤에도 끊는 점은 같은 자리 — 이번 질문 · 도구 결과에는 붙지 않는다", async () => {
    const loop = [...turns, { content: [{ id: "tu-1", input: {}, name: "x", type: "tool_use" }], role: "assistant" as const }, { content: [{ content: "{}", tool_use_id: "tu-1", type: "tool_result" }], role: "user" as const }];
    const body = await send({ cache: { priorMessages: 2, systemFixedChars: 6 }, messages: loop });
    expect(marks(body)).toBe(3);
    expect(marks(body.messages.slice(2))).toBe(0);
  });

  it("끊는 점은 4개를 넘지 않는다 · 빈 글에는 붙이지 않는다", async () => {
    const body = await send({ cache: { priorMessages: 1, systemFixedChars: 0 }, messages: [{ content: "", role: "assistant" }, turns[2]] });
    expect(marks(body)).toBe(1);
    expect(body.system).toBe("SYSTEM");
  });
});

describe("callYuraModel — 결과", () => {
  it("end_turn → 글을 이어 붙여 end, 조각은 onText 로, 비용은 손님 답장 요금표로", async () => {
    sdk.state.texts = ["오늘 ", "3건"];
    sdk.state.next = () => ({
      content: [
        { thinking: "…", type: "thinking" },
        { text: "오늘 ", type: "text" },
        { text: "3건", type: "text" },
      ],
      stop_reason: "end_turn",
      usage,
    });
    const seen: string[] = [];
    const out = await callYuraModel(request(undefined, (t) => seen.push(t)));
    expect(out).toMatchObject({ ok: true, stop: "end", text: "오늘 3건" });
    expect(seen).toEqual(["오늘 ", "3건"]);
    expect(out.usage.model).toBe(GUEST_AI_CONFIG.draftModel);
    expect(out.usage.inputTokens).toBe(1100);
    expect(out.usage.outputTokens).toBe(200);
    // 입력 1000 × 2 + 캐시 읽기 100 × 0.1 + 출력 200 × 10 (USD / 100만 토큰) = 4,010 마이크로 달러
    expect(out.usage.costMicroUsd).toBe(4010);
  });

  it("tool_use → 도구 호출 목록 + 받은 content 를 그대로(생각 블록 포함) 돌려준다", async () => {
    const content = [
      { signature: "s", thinking: "…", type: "thinking" },
      { id: "tu_1", input: { month: "2026-12" }, name: "sales_summary", type: "tool_use" },
      { id: "tu_2", input: {}, name: "open_handoffs", type: "tool_use" },
    ];
    sdk.state.next = () => ({ content, stop_reason: "tool_use", usage });
    const out = await callYuraModel(request());
    expect(out).toMatchObject({
      ok: true,
      stop: "tools",
      toolCalls: [
        { id: "tu_1", input: { month: "2026-12" }, name: "sales_summary" },
        { id: "tu_2", input: {}, name: "open_handoffs" },
      ],
    });
    if (out.ok) expect(out.content).toBe(content);
  });

  it.each(["max_tokens", "refusal", "pause_turn"])("%s → failed, 쓴 비용은 돌려준다(도구를 돌리지 않는다)", async (stop) => {
    sdk.state.next = () => ({ content: [{ id: "tu_1", input: {}, name: "open_handoffs", type: "tool_use" }], stop_reason: stop, usage });
    const out = await callYuraModel(request());
    expect(out).toMatchObject({ ok: false, reason: "failed" });
    expect(out.usage.costMicroUsd).toBe(4010);
  });

  it("tool_use 인데 도구 블록이 없으면 failed", async () => {
    sdk.state.next = () => ({ content: [{ text: "x", type: "text" }], stop_reason: "tool_use", usage });
    expect(await callYuraModel(request())).toMatchObject({ ok: false, reason: "failed" });
  });
});

describe("callYuraModel — 오류", () => {
  it("키 거절 → unavailable", async () => {
    sdk.state.next = () => {
      throw new sdk.AuthenticationError("no");
    };
    expect(await callYuraModel(request())).toMatchObject({ ok: false, reason: "unavailable", usage: { costMicroUsd: 0 } });
  });

  it("끊김(사용자 abort) → aborted", async () => {
    sdk.state.next = () => {
      throw new sdk.APIUserAbortError("aborted");
    };
    expect(await callYuraModel(request())).toMatchObject({ ok: false, reason: "aborted" });
  });

  it("신호가 이미 끊겨 있으면 어떤 오류든 aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    sdk.state.next = () => {
      throw new Error("socket closed");
    };
    expect(await callYuraModel(request(controller.signal))).toMatchObject({ ok: false, reason: "aborted" });
  });

  it("그 밖의 오류 → failed, 본문을 로그에 남기지 않는다", async () => {
    sdk.state.next = () => {
      throw new sdk.APIError("secret body");
    };
    expect(await callYuraModel(request())).toMatchObject({ ok: false, reason: "failed" });
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("secret body");
  });
});

describe("callYuraModel — 오류 때의 비용(0 으로 세지 않는다)", () => {
  const boom = (error: Error) => () => {
    throw error;
  };
  it("흐르다 끊긴 오류 — 그때까지 본 사용량을 돌려준다(costKnown)", async () => {
    sdk.state.snapshot = { content: [], usage };
    sdk.state.next = boom(new Error("stream reset"));
    const out = await callYuraModel(request());
    expect(out).toMatchObject({ costKnown: true, ok: false, reason: "failed", usage: { costMicroUsd: 4010, inputTokens: 1100, outputTokens: 200 } });
  });
  it("흐르다 사용자가 끊음 — 그때까지 본 사용량을 돌려준다(costKnown)", async () => {
    sdk.state.snapshot = { content: [], usage };
    sdk.state.next = boom(new sdk.APIUserAbortError("aborted"));
    const out = await callYuraModel(request());
    expect(out).toMatchObject({ costKnown: true, ok: false, reason: "aborted", usage: { costMicroUsd: 4010 } });
  });
  it("사용량을 하나도 못 받고 끊김 · 연결 오류 — 비용을 모른다고 알린다(답 만들기가 예약 금액을 잡는다)", async () => {
    sdk.state.next = boom(new sdk.APIUserAbortError("aborted"));
    const aborted = await callYuraModel(request());
    expect(aborted).toMatchObject({ ok: false, reason: "aborted" });
    expect("costKnown" in aborted && aborted.costKnown).toBeFalsy();
    sdk.state.next = boom(new Error("socket closed"));
    const failed = await callYuraModel(request());
    expect(failed).toMatchObject({ ok: false, reason: "failed" });
    expect("costKnown" in failed && failed.costKnown).toBeFalsy();
  });
  it("시작도 못 한 요청(HTTP 상태로 거절 · 키 거절 · 키 없음) — 비용 0 이 확실하다", async () => {
    sdk.state.next = boom(new sdk.APIError("overloaded"));
    expect(await callYuraModel(request())).toMatchObject({ costKnown: true, ok: false, reason: "failed", usage: { costMicroUsd: 0 } });
    sdk.state.next = boom(new sdk.AuthenticationError("no"));
    expect(await callYuraModel(request())).toMatchObject({ costKnown: true, ok: false, reason: "unavailable", usage: { costMicroUsd: 0 } });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    expect(await callYuraModel(request())).toMatchObject({ costKnown: true, ok: false, reason: "unavailable", usage: { costMicroUsd: 0 } });
  });
});

describe("callYuraModel — 가짜 모드(로컬 시험)", () => {
  it("GUEST_AI_FAKE=1 이면 밖으로 부르지 않고 고정 답, 비용 0", async () => {
    vi.stubEnv("GUEST_AI_FAKE", "1");
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    const seen: string[] = [];
    const out = await callYuraModel(request(undefined, (t) => seen.push(t)));
    expect(out).toMatchObject({ ok: true, stop: "end", usage: { costMicroUsd: 0 } });
    expect(seen.join("")).toBe(out.ok ? out.text : "");
    expect(sdk.state.calls).toHaveLength(0);
  });
});

describe("도구가 하나도 없을 때(회사가 모든 줄을 껐다)", () => {
  it("빈 목록을 보내지 않고 tools 를 뺀다 — 답은 정상으로 끝난다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("GUEST_AI_FAKE", "");
    sdk.state.calls.length = 0;
    sdk.state.next = () => ({ content: [{ text: "회사 설정에서 꺼져 있어요.", type: "text" }], stop_reason: "end_turn", usage });
    const step = await callYuraModel({ ...request(), cache: { priorMessages: 0, systemFixedChars: 3 }, tools: [] });
    expect(step).toMatchObject({ ok: true, stop: "end", text: "회사 설정에서 꺼져 있어요." });
    expect(sdk.state.calls).toHaveLength(1);
    expect(sdk.state.calls[0].body).not.toHaveProperty("tools");
    expect(sdk.state.calls[0].body).not.toHaveProperty("tool_choice");
  });
});
