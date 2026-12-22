import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

/** 「유라에게 묻기」 Y2 — POST /api/ai-yura/chat. 회사 · 사람은 세션에서만, 남의 대화는 없는 것으로, 답은 한 줄씩(NDJSON). */

const mocks = vi.hoisted(() => ({
  access: vi.fn(),
  after: vi.fn(),
  gate: vi.fn(),
  locale: vi.fn(),
  model: vi.fn(),
  reserve: vi.fn(),
  settle: vi.fn(),
}));
vi.mock("@/lib/ai-yura/chat/chat-server", () => ({ resolveYuraChatAccess: mocks.access }));
vi.mock("@/lib/ai-yura/chat/chat-gate", () => ({ checkYuraChatGate: mocks.gate }));
vi.mock("@/lib/ai/run-budget", () => ({ reserveYuraRun: mocks.reserve, settleAiRun: mocks.settle }));
vi.mock("@/lib/ai-yura/chat/chat-llm", () => ({ callYuraModel: mocks.model }));
vi.mock("@/lib/ai-yura/chat/chat-tool-loaders", () => ({ yuraToolLoaders: {} }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: mocks.locale }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: mocks.after }));

import { POST } from "@/app/api/ai-yura/chat/route";

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const BEN_CID = "20000000-0000-4000-8000-000000000002";
const NEW_CID = "20000000-0000-4000-8000-000000000009";
const RUN = "40000000-0000-4000-8000-000000000001";
const usage = { costMicroUsd: 1500, inputTokens: 100, model: "m", outputTokens: 20 };

type Row = Record<string, unknown>;
function signIn(conversations: Row[] = [], capabilities: string[] = []) {
  const fake = createFakeSupabase({ yura_conversations: conversations, yura_messages: [] });
  const real = fake.client as unknown as { from: (t: string) => { insert: (payload: Row) => unknown } };
  const service = {
    from: (table: string) => {
      const query = real.from(table);
      if (table !== "yura_conversations") return query;
      const insert = query.insert.bind(query);
      query.insert = (payload: Row) => insert({ ...payload, id: NEW_CID });
      return query;
    },
  };
  mocks.access.mockResolvedValue({
    access: { capabilities, db: { read: fake.client, service }, owner: { organizationId: ORG_A, userId: ANNA } },
    session: { capabilities, organization: { id: ORG_A }, user: { id: ANNA } },
    status: "ok",
  });
  return fake;
}
const post = (body: unknown) =>
  POST(new Request("http://localhost/api/ai-yura/chat", { body: typeof body === "string" ? body : JSON.stringify(body), method: "POST" }) as never);
const lines = async (response: Response) =>
  (await response.text())
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as Record<string, unknown>);

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.gate.mockResolvedValue({ memory: false, ok: true });
  mocks.reserve.mockResolvedValue({ ok: true, runId: RUN });
  mocks.settle.mockResolvedValue(undefined);
  mocks.locale.mockResolvedValue({ currencyCode: "USD", timezone: "America/New_York" });
  mocks.model.mockImplementation(async (request: { onText: (t: string) => void }) => {
    request.onText("안녕하세요");
    return { content: [], ok: true, stop: "end", text: "안녕하세요", usage };
  });
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("POST /api/ai-yura/chat — 들어오는 문", () => {
  it("로그인 안 함 → 401, 아무것도 부르지 않는다", async () => {
    mocks.access.mockResolvedValue({ status: "unauthenticated" });
    const response = await post({ question: "hi", surface: "admin" });
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthorized", ok: false });
    expect(mocks.gate).not.toHaveBeenCalled();
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("운영자 지원 보기 → 403", async () => {
    mocks.access.mockResolvedValue({ status: "forbidden" });
    const response = await post({ question: "hi", surface: "admin" });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden", ok: false });
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it.each([["깨진 JSON", "{"], ["질문 없음", { surface: "admin" }], ["모르는 화면 쪽", { question: "hi", surface: "ops" }]])("%s → 400", async (_name, body) => {
    signIn();
    const response = await post(body);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid", ok: false });
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("같은 회사 다른 사람의 대화 → 404, 예약 · 모델 없음", async () => {
    signIn([{ id: BEN_CID, organization_id: ORG_A, title: "", user_id: BEN }]);
    const response = await post({ conversationId: BEN_CID, question: "hi", surface: "admin" });
    expect(response.status).toBe(404);
    expect(mocks.reserve).not.toHaveBeenCalled();
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each([
    ["consent_required", 409],
    ["ai_off", 409],
    ["cap_zero", 409],
    ["cap_reached", 429],
    ["unavailable", 503],
    ["failed", 500],
  ])("문이 막음(%s) → %i JSON, 예약 없음", async (reason, status) => {
    signIn();
    mocks.gate.mockResolvedValue({ ok: false, reason });
    const response = await post({ question: "hi", surface: "admin" });
    expect(response.status).toBe(status);
    expect(await response.json()).toEqual({ error: reason, ok: false });
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it.each(["yura_guard_reached", "yura_daily_reached"])("예약 거절(%s) → 429", async (reason) => {
    signIn();
    mocks.reserve.mockResolvedValue({ ok: false, reason });
    const response = await post({ question: "hi", surface: "admin" });
    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: reason, ok: false });
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it("몸에 회사 · 사람을 실어 보내도 세션 값만 쓴다", async () => {
    const fake = signIn();
    const response = await post({ organizationId: "evil-org", question: "hi", surface: "admin", userId: BEN });
    await response.text();
    expect(mocks.gate.mock.calls[0][1]).toBe(ORG_A);
    expect(mocks.reserve.mock.calls[0][1]).toMatchObject({ kind: "yura_chat", organizationId: ORG_A, reserveMicroUsd: 80_000, userId: ANNA });
    expect(fake.tables.yura_messages.every((row) => row.organization_id === ORG_A)).toBe(true);
    expect(fake.tables.yura_conversations[0]).toMatchObject({ organization_id: ORG_A, user_id: ANNA });
  });
});

describe("POST /api/ai-yura/chat — 답", () => {
  it("한 줄씩 흘려보내고, 끝줄에 저장된 글 · 정산은 한 번", async () => {
    const fake = signIn();
    const response = await post({ context: { kind: "reservation", id: "r1" }, question: "안녕?", surface: "mobile" });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    const out = await lines(response);
    expect(out.map((line) => line.type)).toEqual(["start", "delta", "done"]);
    expect(out[1]).toEqual({ text: "안녕하세요", type: "delta" });
    expect(out[2]).toMatchObject({ conversationId: NEW_CID, created: true, grounded: true });
    expect((out[2].assistantMessage as Row).content).toBe("안녕하세요");
    expect(fake.tables.yura_messages.map((row) => [row.role, row.content, row.ai_run_id])).toEqual([
      ["user", "안녕?", null],
      ["assistant", "안녕하세요", RUN],
    ]);
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle.mock.calls[0].slice(1, 4)).toEqual([ORG_A, RUN, usage]);
  });

  it("오늘은 회사 시간대의 날짜로 모델에 간다", async () => {
    signIn();
    vi.useFakeTimers({ now: new Date("2026-12-22T03:00:00Z"), toFake: ["Date"] });
    try {
      await (await post({ question: "hi", surface: "admin" })).text();
    } finally {
      vi.useRealTimers();
    }
    // 뉴욕은 아직 12월 21일 밤이다.
    expect(JSON.stringify(mocks.model.mock.calls[0][0].messages)).toContain("today: 2026-12-21");
  });

  it("묻는 쪽(surface)은 화면이 보낸 값을 믿지 않는다 — 대시보드 권한이 없으면 mobile 로 고정", async () => {
    signIn();
    await (await post({ question: "hi", surface: "admin" })).text();
    expect(JSON.stringify(mocks.model.mock.calls[0][0].messages)).toContain("side: mobile");
    expect(JSON.stringify(mocks.model.mock.calls[0][0].messages)).not.toContain("side: admin");
  });

  it("대시보드 권한이 있으면 보낸 쪽 그대로(admin · mobile)", async () => {
    signIn([], ["admin_web.access"]);
    await (await post({ question: "hi", surface: "admin" })).text();
    await (await post({ question: "hi", surface: "mobile" })).text();
    expect(JSON.stringify(mocks.model.mock.calls[0][0].messages)).toContain("side: admin");
    expect(JSON.stringify(mocks.model.mock.calls[1][0].messages)).toContain("side: mobile");
  });

  it("마감은 요청이 시작된 때부터 45초 — 모델이 멈춰 있어도 timeout 줄과 정산이 나간다(60초 한도 안)", async () => {
    signIn();
    vi.useFakeTimers({ now: new Date("2026-12-22T03:00:00Z"), toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      // 회사 시간대를 읽는 데 5초가 걸려도 마감은 그만큼 밀리지 않는다.
      mocks.locale.mockImplementation(() => new Promise((resolve) => setTimeout(() => resolve({ currencyCode: "USD", timezone: "America/New_York" }), 5_000)));
      mocks.model.mockImplementation(
        (request: { signal: AbortSignal }) => new Promise((resolve) => request.signal.addEventListener("abort", () => resolve({ ok: false, reason: "aborted", usage: { ...usage, costMicroUsd: 0 } }))),
      );
      const posting = post({ question: "hi", surface: "admin" });
      await vi.advanceTimersByTimeAsync(5_000);
      const reading = lines(await posting);
      await vi.advanceTimersByTimeAsync(39_000);
      expect(mocks.settle).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1_000);
      expect(await reading).toEqual([{ type: "start" }, { error: "timeout", type: "error" }]);
      expect(mocks.settle).toHaveBeenCalledTimes(1);
      expect(mocks.settle.mock.calls[0][4]).toMatchObject({ reasons: ["timeout"] });
    } finally {
      vi.useRealTimers();
    }
  });

  it("응답이 끝난 뒤에도 정산이 돌도록 after() 에 맡긴다 — 화면이 읽기를 그만둬도 정산한다", async () => {
    signIn();
    mocks.model.mockImplementation(
      (request: { signal: AbortSignal }) => new Promise((resolve) => request.signal.addEventListener("abort", () => resolve({ ok: false, reason: "aborted", usage: { ...usage, costMicroUsd: 0 } }))),
    );
    const response = await post({ question: "hi", surface: "admin" });
    expect(mocks.after).toHaveBeenCalledTimes(1);
    const task = mocks.after.mock.calls[0][0] as () => Promise<unknown>;
    expect(mocks.settle).not.toHaveBeenCalled();
    await response.body!.cancel();
    await task();
    expect(mocks.settle).toHaveBeenCalledTimes(1);
    expect(mocks.settle.mock.calls[0][4]).toMatchObject({ reasons: ["aborted"] });
  });

  it("after() 를 못 쓰는 곳이어도 답은 그대로 간다", async () => {
    signIn();
    mocks.after.mockImplementation(() => {
      throw new Error("outside request scope");
    });
    const out = await lines(await post({ question: "hi", surface: "admin" }));
    expect(out.map((line) => line.type)).toEqual(["start", "delta", "done"]);
  });

  it("시작 전에 끝난 요청(거절)은 after() 를 걸지 않는다", async () => {
    signIn();
    mocks.gate.mockResolvedValue({ ok: false, reason: "ai_off" });
    await post({ question: "hi", surface: "admin" });
    expect(mocks.after).not.toHaveBeenCalled();
  });

  it("회사 시간대를 읽지 못하면 → 500, 예약 없음", async () => {
    signIn();
    mocks.locale.mockRejectedValue(new Error("org_locale_read_failed"));
    const response = await post({ question: "hi", surface: "admin" });
    expect(response.status).toBe(500);
    expect(mocks.reserve).not.toHaveBeenCalled();
  });

  it("시작한 뒤 모델이 실패하면 끝줄이 error — 글은 저장되지 않고 정산은 한다", async () => {
    const fake = signIn();
    mocks.model.mockResolvedValue({ ok: false, reason: "failed", usage });
    const out = await lines(await post({ question: "hi", surface: "admin" }));
    expect(out).toEqual([{ type: "start" }, { error: "failed", type: "error" }]);
    expect(fake.tables.yura_messages).toEqual([]);
    expect(fake.tables.yura_conversations).toEqual([]);
    expect(mocks.settle).toHaveBeenCalledTimes(1);
  });
});
