import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { YURA_SYSTEM_PROMPT, answerYuraQuestion, yuraSystemPrompt, type YuraAnswerDeps, type YuraAnswerEvent, type YuraModelStep } from "@/lib/ai-yura/chat/chat-answer";
import type { YuraMessage } from "@/lib/ai-yura/chat/chat-model";
import { YURA_TOOL_DEFINITIONS } from "@/lib/ai-yura/chat/chat-tools";
import type { YuraBundleLevelRead } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraBundle, YuraBundleLevel, YuraTool, YuraToolLoaders } from "@/lib/ai-yura/tools/types";

/** 유라 묶음 싣기(Y5-0) — 답 만들기 흐름 안에서. 문서 51c §2-3 · §2-5 · §6-2. 시험용 묶음을 등록부 자리에 넣어 본다. */

const ORG = "00000000-0000-4000-8000-00000000000a";
const USER = "10000000-0000-4000-8000-000000000001";
const CID = "20000000-0000-4000-8000-000000000001";
const RUN = "40000000-0000-4000-8000-000000000001";
const usage = { costMicroUsd: 1000, inputTokens: 100, model: "m", outputTokens: 10 };
const text = (value: string): YuraModelStep => ({ content: [{ text: value, type: "text" }], ok: true, stop: "end", text: value, usage });
const calls = (list: Array<{ name: string; input?: unknown }>, said = ""): YuraModelStep => ({
  content: [{ thinking: "…", type: "thinking" }, ...list.map((c, i) => ({ id: `tu-${i}`, input: c.input ?? {}, name: c.name, type: "tool_use" }))],
  ok: true,
  stop: "tools",
  text: said,
  toolCalls: list.map((c, i) => ({ id: `tu-${i}`, input: c.input ?? {}, name: c.name })),
  usage,
});
const load = (key: unknown) => calls([{ input: { key }, name: "load_bundle" }]);
const message = (seq: number, role: "user" | "assistant", content: string): YuraMessage => ({ content, context: null, createdAt: "2026-12-22T00:00:00.000Z", evidence: [], id: `m-${seq}`, role, seq });

const ran: string[] = [];
const tool = (name: string, risk: YuraTool["risk"] = "read"): YuraTool => ({
  action: `src/lib/demo.ts#${name}`,
  capability: "member",
  description: `${name}.`,
  guard: "in-lib",
  input_schema: { additionalProperties: false, properties: {}, type: "object" },
  name,
  outside: "none",
  permissionSource: "session",
  risk,
  run: async () => {
    ran.push(name);
    return { data: { name }, evidence: [{ href: `/admin/${name}`, kind: "page", label: name }], ok: true };
  },
  secretOutput: false,
});
const bundle = (key: string, ko: string, over: Partial<YuraBundle> = {}): YuraBundle => ({
  anyCapability: [],
  defaultLevel: "read",
  key,
  keywords: { en: [key], ja: [], ko: [ko] },
  summary: `About ${key}.`,
  surfaces: ["admin", "mobile"],
  tools: [tool(`${key}_read`), tool(`${key}_write`, "medium")],
  ...over,
});
const PAYROLL = bundle("payroll", "급여", { anyCapability: ["ops_admin.access"] });
const LEAVE = bundle("leave", "연차");
const NOTICE = bundle("notice", "공지");
const SHIFT = bundle("shift", "근무표");
const BUNDLES = [YURA_BUNDLES[0], PAYROLL, LEAVE, NOTICE, SHIFT];
const CORE_NAMES = YURA_TOOL_DEFINITIONS.map((t) => t.name);

type ModelRequest = Parameters<YuraAnswerDeps["model"]>[0];
function harness(steps: YuraModelStep[], options: { over?: Partial<YuraAnswerDeps>; history?: YuraMessage[]; rows?: Record<string, YuraBundleLevel>; session?: Record<string, unknown> } = {}) {
  const requests: ModelRequest[] = [];
  const events: YuraAnswerEvent[] = [];
  const saved: Array<Record<string, unknown>> = [];
  const settled: Array<{ reasons?: string[] }> = [];
  let levelReads = 0;
  const deps: YuraAnswerDeps = {
    bundles: BUNDLES,
    gate: async () => ({ memory: false, ok: true }),
    loadBundleLevels: async (): Promise<YuraBundleLevelRead> => {
      levelReads += 1;
      return { levels: new Map(Object.entries(options.rows ?? {})), ok: true };
    },
    loadHistory: async () => ({ data: options.history ?? [], ok: true }),
    loaders: { todayCounts: async () => ({ checkIns: 3, checkOuts: 5, date: "2026-12-22" }) } as unknown as YuraToolLoaders,
    model: async (req) => {
      requests.push(structuredClone({ ...req, onText: undefined, signal: undefined }) as never);
      const step = steps.shift();
      if (!step) throw new Error("no scripted step");
      if (step.ok && step.text) req.onText(step.text);
      return step;
    },
    now: () => 1_000,
    reserve: async () => ({ ok: true, runId: RUN }),
    saveTurn: async (input) => {
      saved.push(input as never);
      return { data: { assistant: { ...message(4, "assistant", String(input.answer)), evidence: input.evidence as never }, conversationId: CID, created: true, user: message(3, "user", String(input.question)) }, ok: true };
    },
    session: { capabilities: ["ops_admin.access"], enabledFeatures: [], organization: { id: ORG }, supportMode: null, user: { id: USER }, ...options.session } as never,
    settle: async (_runId, _usage, extra) => {
      settled.push(extra);
    },
    today: "2026-12-22",
    ...options.over,
  };
  const run = (question = "오늘 체크인 몇 건이야?", input: Record<string, unknown> = {}) => answerYuraQuestion(deps, { question, surface: "admin", ...input }, (event) => events.push(event));
  const names = (index: number) => requests[index].tools.map((t) => t.name);
  return { events, levelReads: () => levelReads, names, requests, run, saved, settled };
}

beforeEach(() => {
  ran.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("핵심 묶음만 있을 때 — 지금과 같다", () => {
  it("등록부에 핵심뿐이면 도구 · 지시문이 그대로고, 회사 스위치도 읽지 않는다", async () => {
    const h = harness([text("3건이에요.")], { over: { bundles: [YURA_BUNDLES[0]] } });
    await h.run();
    expect(h.requests[0].tools).toEqual(YURA_TOOL_DEFINITIONS);
    expect(h.requests[0].system).toBe(YURA_SYSTEM_PROMPT);
    expect(h.levelReads()).toBe(0);
  });
  it("실을 묶음이 없는 사람(지원 보기)에게는 load_bundle 도 묶음 목록도 없다", async () => {
    const h = harness([text("3건이에요.")], { session: { supportMode: { organizationId: ORG } } });
    await h.run("급여 알려줘");
    expect(h.names(0)).toEqual(CORE_NAMES);
    expect(h.requests[0].system).toBe(YURA_SYSTEM_PROMPT);
  });
});

describe("실제 등록부(Y5-2) — 판매 묶음 2개", () => {
  const REAL = { bundles: undefined };
  const SALES = ["ops_admin.access", "ops_calendar.view", "admin_web.access"];
  const ASK = "지난달 매출 작년이랑 비교해줘";
  it("회사 스위치 줄이 없어도(새 회사) 읽기 도구는 기본값으로 실린다", async () => {
    const h = harness([text("네.")], { over: REAL, session: { capabilities: SALES } });
    await h.run(ASK);
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "revenue_report", "revenue_compare", "bookings_by_country"]);
    expect(h.requests[0].system).toContain("- sales_calendar: ");
    expect(h.levelReads()).toBe(1);
  });
  it("회사 스위치를 읽지 못해도(표 없음 · 읽기 실패) 읽기 도구는 기본값으로 실린다", async () => {
    const h = harness([text("네.")], { over: { ...REAL, loadBundleLevels: async () => ({ ok: false }) }, session: { capabilities: SALES } });
    await h.run(ASK);
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "revenue_report", "revenue_compare", "bookings_by_country"]);
  });
  it("회사가 꺼 둔 묶음은 도구도 이름도 나가지 않는다", async () => {
    const h = harness([text("네.")], { over: REAL, rows: { sales_reports: "off" }, session: { capabilities: SALES } });
    await h.run(ASK);
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
    expect(h.requests[0].system).not.toContain("sales_reports");
    expect(h.requests[0].system).toContain("- sales_calendar: ");
    const off = harness([text("네.")], { over: REAL, rows: { linen: "off", sales_calendar: "off", sales_reports: "off", maintenance: "off", lost_found: "off", orders: "off", complaints: "off", my_work: "off", news: "off", attendance_roster: "off", my_pay: "off", automation: "off", building_guide: "off" }, session: { capabilities: SALES } });
    await off.run(ASK);
    expect(off.names(0)).toEqual(CORE_NAMES);
    expect(off.requests[0].system).toBe(YURA_SYSTEM_PROMPT);
  });
  it("매출 권한이 없는 사람에게는 매출 묶음이 없다 — 판매 캘린더 묶음만", async () => {
    const h = harness([text("네.")], { over: REAL, session: { capabilities: ["ops_calendar.view", "admin_web.access"] } });
    await h.run(ASK);
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
    expect(h.requests[0].system).not.toContain("sales_reports");
    // 권한이 하나도 없는 사람에게 남는 것은 회사 사람이면 누구나 보는 리넨(Y5-3) · 수리 · 분실물 · 주문 · 불만(Y5-5) · 내 근무(Y5-6a) 묶음뿐이다 — 그것도 끄면 핵심 도구만.
    const none = harness([text("네.")], { over: REAL, session: { capabilities: [] } });
    await none.run(ASK);
    expect(none.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
    expect(none.requests[0].system).not.toContain("sales_");
    expect(none.requests[0].system).toContain("- linen: ");
    const bare = harness([text("네.")], { over: REAL, rows: { linen: "off", maintenance: "off", lost_found: "off", orders: "off", complaints: "off", my_work: "off", news: "off", my_pay: "off" }, session: { capabilities: [] } });
    await bare.run(ASK);
    expect(bare.names(0)).toEqual(CORE_NAMES);
    expect(bare.requests[0].system).toBe(YURA_SYSTEM_PROMPT);
  });
});

describe("내 하루(Y5-6b-3) — 회사가 끈 묶음의 자료가 모으는 도구로 새지 않는다", () => {
  const ASK = "오늘 나 뭐 해야 해?";
  const readers = () => ({
    myAttendanceToday: vi.fn(async () => ({ missedClockOut: [], missedClockOutMore: 0, open: null, operatingDate: "2026-12-22", state: "idle", today: { breakTotalSec: 0, date: "2026-12-22", hasOpenSession: false, sessionCount: 0, workedSec: 0 } })),
    myShift: vi.fn(async () => ({ days: [], details: [], summary: { applied: 0, assigned: 0 }, today: "2026-12-22", upcoming: [] })),
    newsAnnouncements: vi.fn(async () => ({ matched: 0, readCapped: false, rows: [], unread: 0, visible: 0 })),
    newsNotifications: vi.fn(async () => ({ groupRows: 0, moreOlder: false, rows: [], unreadTotal: 0 })),
    tasksMine: vi.fn(async () => ({ counts: {}, matched: 0, readCapped: false, resolvedOccurrences: {}, rows: [], today: "2026-12-22" })),
  });
  const session = { capabilities: ["cleaning.work"], enabledFeatures: ["tasks"] };
  const called = (loaders: ReturnType<typeof readers>) => Object.entries(loaders).filter(([, fn]) => fn.mock.calls.length > 0).map(([name]) => name);

  it("한 번의 도구 호출로 다섯 조각을 읽는다", async () => {
    const loaders = readers();
    const h = harness([calls([{ name: "my_day" }]), text("오늘은 일정이 없어요.")], { over: { bundles: undefined, loaders: loaders as unknown as YuraToolLoaders }, session });
    expect((await h.run(ASK, { surface: "mobile" })).ok).toBe(true);
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "my_day"]);
    expect(called(loaders)).toEqual(Object.keys(loaders));
  });
  it("업무 관리 · 내 소식을 끈 회사 — 그 읽기는 불리지 않고 결과에 해당 없음으로 남는다", async () => {
    const loaders = readers();
    const h = harness([calls([{ name: "my_day" }]), text("네.")], { over: { bundles: undefined, loaders: loaders as unknown as YuraToolLoaders }, rows: { news: "off", tasks: "off" }, session });
    await h.run(ASK, { surface: "mobile" });
    expect(called(loaders)).toEqual(["myAttendanceToday", "myShift"]);
    expect(JSON.stringify(h.requests[1].messages)).toContain('sectionsNotIncluded\\":[\\"tasks\\",\\"announcements\\",\\"notifications\\"]');
  });
  it("회사 스위치를 읽지 못했으면 도구가 실리지 않고, 이름을 알아도 부를 수 없다", async () => {
    const loaders = readers();
    const h = harness([calls([{ name: "my_day" }]), text("네.")], { over: { bundles: undefined, loadBundleLevels: async () => ({ ok: false }), loaders: loaders as unknown as YuraToolLoaders }, session });
    await h.run(ASK, { surface: "mobile" });
    expect(h.names(0)).not.toContain("my_day");
    expect(called(loaders)).toEqual([]);
  });
});

describe("첫 고르기", () => {
  it("맞는 낱말이 없으면 핵심 + load_bundle 만, 지시문 뒤에 묶음 목록이 붙는다", async () => {
    const h = harness([text("3건이에요.")]);
    await h.run();
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
    expect(h.requests[0].system.startsWith(YURA_SYSTEM_PROMPT)).toBe(true);
    expect(h.requests[0].system).toContain("- payroll: About payroll.");
    expect(h.levelReads()).toBe(1);
  });
  it("낱말이 맞은 묶음의 읽기 도구가 실린다 — 쓰는 도구는 회사가 열기 전까지 없다", async () => {
    const h = harness([text("…")]);
    await h.run("이번 달 급여 얼마야?");
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "payroll_read"]);
    const opened = harness([text("…")], { rows: { payroll: "write" } });
    await opened.run("이번 달 급여 얼마야?");
    expect(opened.names(0)).toEqual([...CORE_NAMES, "load_bundle", "payroll_read", "payroll_write"]);
  });
  it("걸러진 묶음은 낱말이 맞아도 실리지 않고 이름도 나가지 않는다(회사 스위치 꺼짐 · 권한 없음)", async () => {
    for (const options of [{ rows: { payroll: "off" as const } }, { session: { capabilities: [] } }]) {
      const h = harness([text("…")], options);
      await h.run("이번 달 급여 얼마야?");
      expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
      expect(JSON.stringify([h.requests[0].system, h.requests[0].tools])).not.toContain("payroll");
    }
  });
  it("대화 안에서는 더하기만 — 지난 질문에 실은 묶음이 같은 순서로 남는다", async () => {
    const h = harness([text("…")], { history: [message(1, "user", "공지 보여줘"), message(2, "assistant", "…")] });
    await h.run("급여는?", { conversationId: CID });
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "payroll_read", "notice_read"]);
  });
  it("회사 스위치를 읽지 못하면 읽기는 그대로, 쓰기는 닫힌다", async () => {
    for (const loadBundleLevels of [async (): Promise<YuraBundleLevelRead> => ({ ok: false }), async (): Promise<YuraBundleLevelRead> => Promise.reject(new Error("db down"))]) {
      const h = harness([text("…")], { over: { loadBundleLevels } });
      expect(await h.run("이번 달 급여 얼마야?")).toMatchObject({ ok: true });
      expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle", "payroll_read"]);
    }
  });
});

describe("load_bundle — 모델이 묶음을 더 싣는다", () => {
  it("도구를 다섯 번 쓴 뒤에 실어도 새 도구 한 번 + 답 한 번은 남는다", async () => {
    const use = () => calls([{ name: "today_arrivals_departures" }]);
    const h = harness([use(), use(), use(), use(), use(), load("leave"), calls([{ name: "leave_read" }]), text("연차는 3일 남았어요.")]);
    const result = await h.run();
    expect(result.ok).toBe(true);
    expect(ran).toEqual(["leave_read"]);
  });
  it("묶음을 번갈아 실어도 호출은 정해진 수에서 끝난다", async () => {
    const use = () => calls([{ name: "today_arrivals_departures" }]);
    const h = harness([use(), use(), use(), use(), use(), load("leave"), use(), load("notice"), use(), load("shift"), use(), use(), use(), use(), use()]);
    const result = await h.run();
    expect(result.ok).toBe(false);
    expect(h.requests).toHaveLength(12);
  });
  it("한 번에 여러 묶음을 부르면 앞의 둘만 싣는다", async () => {
    const h = harness([calls(["leave", "notice", "shift"].map((key) => ({ input: { key }, name: "load_bundle" }))), text("…")]);
    await h.run();
    expect(h.names(1)).toEqual([...CORE_NAMES, "load_bundle", "leave_read", "notice_read"]);
  });
  it("실으면 질문부터 다시 보낸다 — 도구가 늘고, 생각 블록은 다시 싣지 않고, 지시문은 그대로", async () => {
    const h = harness([load("leave"), calls([{ name: "leave_read" }]), text("연차 3일 남았어요.")], { history: [message(1, "user", "안녕"), message(2, "assistant", "네")] });
    const result = await h.run("쉬는 날 며칠 남았어?", { conversationId: CID });
    expect(result).toMatchObject({ grounded: true, ok: true });
    expect(h.names(0)).toEqual([...CORE_NAMES, "load_bundle"]);
    expect(h.names(1)).toEqual([...CORE_NAMES, "load_bundle", "leave_read"]);
    expect(h.requests[1].messages).toEqual(h.requests[0].messages);
    expect(h.requests[1].system).toBe(h.requests[0].system);
    expect(JSON.stringify(h.requests[1].messages)).not.toContain("thinking");
    expect(ran).toEqual(["leave_read"]);
    expect(h.events.filter((e) => e.type === "tool").map((e) => (e as { name: string }).name)).toEqual(["load_bundle", "leave_read"]);
  });
  it("도구 호출 6번에 세지 않는다 — 묶음을 싣고도 도구를 6번 쓸 수 있다", async () => {
    const six = Array.from({ length: 6 }, () => calls([{ name: "leave_read" }]));
    const h = harness([load("leave"), ...six.slice(0, 5), text("끝")]);
    expect(await h.run("쉬는 날?")).toMatchObject({ ok: true });
    expect(h.requests).toHaveLength(7);

    const over = harness([load("leave"), ...six, text("오지 않는다")]);
    expect(await over.run("쉬는 날?")).toEqual({ error: "failed", ok: false });
    expect(over.requests).toHaveLength(7);
    expect(over.settled[0].reasons).toEqual(["step_limit"]);
  });
  it("싣기 전에 쓴 도구 호출은 그대로 센다(다시 보낸다고 0으로 돌아가지 않는다)", async () => {
    const h = harness([calls([{ name: "today_arrivals_departures" }]), load("leave"), ...Array.from({ length: 6 }, () => calls([{ name: "leave_read" }]))]);
    expect(await h.run("쉬는 날?")).toEqual({ error: "failed", ok: false });
    expect(h.requests).toHaveLength(7);
  });
  it("공짜로 싣는 것은 질문 하나에 3번까지 — 그다음부터는 싣지 않고 한 번으로 센다", async () => {
    const h = harness([load("payroll"), load("leave"), load("notice"), load("shift"), text("확인할 수 없어요.")]);
    expect(await h.run("이것저것")).toMatchObject({ ok: true });
    expect(h.names(3)).toEqual([...CORE_NAMES, "load_bundle", "payroll_read", "leave_read", "notice_read"]);
    expect(h.names(4)).toEqual(h.names(3));
    expect(JSON.stringify(h.requests[4].messages.at(-1))).toContain("not_found");
  });
  it("같이 부른 다른 도구는 돌리지 않는다 — 다시 보낸 요청에서 고른다", async () => {
    const h = harness([calls([{ input: { key: "leave" }, name: "load_bundle" }, { name: "today_arrivals_departures" }]), text("…")]);
    await h.run("쉬는 날?");
    expect(h.requests[1].messages).toEqual(h.requests[0].messages);
    expect(h.saved[0].evidence).toEqual([]);
  });
  it("이미 실린 묶음 → 실려 있다고 답하고 한 번으로 센다", async () => {
    const h = harness([load("payroll"), text("…")]);
    await h.run("이번 달 급여 얼마야?");
    expect(h.names(1)).toEqual(h.names(0));
    expect(JSON.stringify(h.requests[1].messages.at(-1))).toContain('\\"loaded\\":true');
  });
  it("없는 묶음 · 권한 밖 묶음 · 이상한 입력은 똑같이 not_found(있는지 알려 주지 않는다)", async () => {
    const outputs: string[] = [];
    for (const key of ["nope", "payroll", "core", 7, undefined]) {
      const h = harness([load(key), text("…")], { session: { capabilities: [] } });
      await h.run("이것저것");
      expect(h.names(1)).toEqual(h.names(0));
      outputs.push(JSON.stringify((h.requests[1].messages.at(-1)!.content as Array<Record<string, unknown>>)[0]).replace(/tu-\d/, ""));
    }
    expect(new Set(outputs).size).toBe(1);
    expect(outputs[0]).toContain("not_found");
  });
  it("실리지 않은 묶음의 도구를 부르면 실행되지 않는다", async () => {
    const h = harness([calls([{ name: "leave_read" }, { name: "payroll_write" }]), text("…")], { rows: { payroll: "read" } });
    await h.run("이번 달 급여 얼마야?");
    expect(ran).toEqual([]);
    expect(JSON.stringify(h.requests[1].messages.at(-1))).toContain("invalid_input");
  });
});

describe("캐시 끊는 점의 자리", () => {
  it("고정 지시문의 길이와 지난 차례의 수를 모델 연결부에 넘긴다", async () => {
    const h = harness([calls([{ name: "today_arrivals_departures" }]), text("…")], { history: [message(1, "user", "안녕"), message(2, "assistant", "네")] });
    await h.run("오늘 체크인?", { conversationId: CID });
    for (const request of h.requests) {
      expect(request.cache).toEqual({ priorMessages: 2, systemFixedChars: YURA_SYSTEM_PROMPT.length });
      expect(request.system.slice(0, request.cache!.systemFixedChars)).toBe(YURA_SYSTEM_PROMPT);
    }
    expect(h.requests[1].messages.slice(0, 2)).toEqual(h.requests[0].messages.slice(0, 2));
  });
  it("지시문은 고정 → 묶음 목록 → 메모 순서(바뀌는 것이 뒤)", () => {
    expect(yuraSystemPrompt([])).toBe(YURA_SYSTEM_PROMPT);
    expect(yuraSystemPrompt([], [])).toBe(YURA_SYSTEM_PROMPT);
    const full = yuraSystemPrompt(["지난 메모"], ["BUNDLE LINES"]);
    expect(full.startsWith(`${YURA_SYSTEM_PROMPT}\n\nBUNDLE LINES\n\n`)).toBe(true);
    expect(full.indexOf("지난 메모")).toBeGreaterThan(full.indexOf("BUNDLE LINES"));
    expect(yuraSystemPrompt(["지난 메모"]).replace("\n\nBUNDLE LINES", "")).toBe(yuraSystemPrompt(["지난 메모"]));
    expect(full.replace("\n\nBUNDLE LINES", "")).toBe(yuraSystemPrompt(["지난 메모"]));
  });
});
