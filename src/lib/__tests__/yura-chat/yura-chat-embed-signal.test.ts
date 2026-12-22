import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/guest-messages/ai-config", async (original) => ({ ...(await original<typeof import("@/lib/guest-messages/ai-config")>()), isGuestAiFake: () => false }));

import { maskForModel } from "@/lib/ai/mask";
import { embedTexts } from "@/lib/ai/providers/embeddings";
import { GUEST_AI_CONFIG } from "@/lib/guest-messages/ai-config";

/**
 * 「유라에게 묻기」 Y3 — 임베딩 호출이 부른 쪽의 멈춤 신호를 따른다(문서 51b §10-1).
 * 기억 만들기는 함수 마감 안에, 기억 찾기는 질문의 멈춤 신호 안에 끝나야 한다.
 */

const masked = () => [maskForModel("청소 일정", { source: "guest" })];
const vector = Array.from({ length: GUEST_AI_CONFIG.embedDim }, () => 0.01);

describe("embedTexts — 멈춤 신호", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("신호를 주면 Voyage 요청이 그 신호로 멈춘다 — null 을 돌려주고 던지지 않는다", async () => {
    vi.stubEnv("VOYAGE_API_KEY", "test-key");
    const seen: AbortSignal[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: { signal: AbortSignal }) => {
        seen.push(init.signal);
        return new Promise((_resolve, reject) => init.signal.addEventListener("abort", () => reject(new Error("aborted"))));
      }),
    );
    const controller = new AbortController();
    const pending = embedTexts(masked(), "query", { signal: controller.signal });
    await Promise.resolve();
    expect(seen).toHaveLength(1);
    expect(seen[0].aborted).toBe(false);
    controller.abort();
    expect(await pending).toBeNull();
    expect(seen[0].aborted).toBe(true);
  });

  it("이미 멈춘 신호면 결과는 null", async () => {
    vi.stubEnv("VOYAGE_API_KEY", "test-key");
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: { signal: AbortSignal }) =>
        init.signal.aborted ? Promise.reject(new Error("aborted")) : Promise.resolve(new Response(JSON.stringify({ data: [{ embedding: vector, index: 0 }] }), { status: 200 })),
      ),
    );
    expect(await embedTexts(masked(), "document", { signal: AbortSignal.abort() })).toBeNull();
  });

  it("신호를 주지 않으면 예전처럼 동작한다(자체 시간 한도만)", async () => {
    vi.stubEnv("VOYAGE_API_KEY", "test-key");
    const fetchMock = vi.fn(async (_url: string, init: { signal: AbortSignal }) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      return new Response(JSON.stringify({ data: [{ embedding: vector, index: 0 }] }), { status: 200 });
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await embedTexts(masked(), "query")).toEqual([vector]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
