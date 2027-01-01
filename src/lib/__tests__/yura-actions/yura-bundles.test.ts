import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { planYuraLevelSave, resolveYuraBundleLevels, yuraLevelAllows } from "@/lib/ai-yura/tools/bundle-levels";
import { YURA_LOAD_BUNDLE_DEFINITION, initialYuraBundles, loadableYuraBundles, pickYuraBundles, yuraBundleListLines, yuraLoadedTools } from "@/lib/ai-yura/tools/bundle-select";
import { loadYuraBundleSettings } from "@/lib/ai-yura/tools/bundle-settings";
import { YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import type { YuraBundle, YuraBundleLevel, YuraTool } from "@/lib/ai-yura/tools/types";

/** 묶음 고르기 · 회사 스위치(Y5-0) — 문서 51c §2-3 · §6-2. 규칙은 시험용 묶음으로 보고, 지금 등록부는 「지금 등록부」 줄에서 본다. */

const ORG = "00000000-0000-4000-8000-00000000000a";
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
  run: async () => ({ data: {}, evidence: [], ok: true }),
  secretOutput: false,
});
const bundle = (key: string, over: Partial<YuraBundle> = {}): YuraBundle => ({
  anyCapability: [],
  defaultLevel: "read",
  key,
  keywords: { en: [key], ja: [`${key}ジャ`], ko: [`${key}케이`] },
  summary: `About ${key}.`,
  surfaces: ["admin", "mobile"],
  tools: [tool(`${key}_read`), tool(`${key}_write`, "medium"), tool(`${key}_send`, "high")],
  ...over,
});
const CORE = YURA_BUNDLES[0];
const PAYROLL = bundle("payroll", { anyCapability: ["ops_admin.access"], keywords: { en: ["payroll", "salary"], ja: ["給与"], ko: ["급여", "월급"] } });
const TASKS = bundle("tasks", { featureKey: "tasks", keywords: { en: ["task", "todo"], ja: ["タスク"], ko: ["할 일"] }, screens: ["task", "/admin/tasks"] });
const LEAVE = bundle("leave", { keywords: { en: ["leave", "day off"], ja: ["休暇"], ko: ["연차", "휴가"] }, surfaces: ["mobile"] });
const NOTICE = bundle("notice", { keywords: { en: ["notice", "rate"], ja: ["お知らせ"], ko: ["공지"] } });
const ALL = [CORE, PAYROLL, TASKS, LEAVE, NOTICE];
const session = (over: Record<string, unknown> = {}) => ({ capabilities: ["ops_admin.access"], enabledFeatures: ["tasks"], organization: { id: ORG }, supportMode: null, ...over }) as never;
const levelsOf = (rows: Record<string, YuraBundleLevel> = {}) => resolveYuraBundleLevels(ALL, { levels: new Map(Object.entries(rows)), ok: true });
const keys = (list: readonly YuraBundle[]) => list.map((item) => item.key);

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("회사 스위치 — 값의 규칙", () => {
  it("줄이 없으면 등록부 기본값(읽기) — 빈 회사도 바로 동작한다", () => {
    expect([...levelsOf()]).toEqual([["core", "read"], ["payroll", "read"], ["tasks", "read"], ["leave", "read"], ["notice", "read"]]);
  });
  it("줄이 있으면 그 값", () => {
    const levels = levelsOf({ leave: "high", payroll: "off", tasks: "write" });
    expect([levels.get("payroll"), levels.get("tasks"), levels.get("leave")]).toEqual(["off", "write", "high"]);
  });
  it("읽지 못하면 읽기는 기본값, 쓰기는 닫힌다", () => {
    const levels = resolveYuraBundleLevels([CORE, PAYROLL, bundle("closed", { defaultLevel: "off" })], { ok: false });
    expect([...levels]).toEqual([["core", "read"], ["payroll", "read"], ["closed", "off"]]);
    expect(yuraLoadedTools(new Set(["payroll"]), levels, ALL).map((t) => t.name)).toEqual([...CORE.tools.map((t) => t.name), "payroll_read"]);
  });
  it("핵심 묶음은 끌 수 없다", () => {
    expect(levelsOf({ core: "off" }).get("core")).toBe("read");
  });
  it("값마다 열리는 위험: 읽기 → read · 낮음 · 중간 → write · 높음 → high", () => {
    const table = (["off", "read", "write", "high"] as const).map((level) => (["read", "low", "medium", "high"] as const).map((risk) => yuraLevelAllows(level, risk)));
    expect(table).toEqual([
      [false, false, false, false],
      [true, false, false, false],
      [true, true, true, false],
      [true, true, true, true],
    ]);
  });
});

describe("회사 스위치 — 읽기", () => {
  const reader = (result: { data: unknown; error: { code?: string } | null } | Error) => {
    const seen: string[] = [];
    return {
      seen,
      service: {
        from: (table: string) => ({
          select: (columns: string) => ({
            eq: async (column: string, value: string) => {
              seen.push(`${table}|${columns}|${column}=${value}`);
              if (result instanceof Error) throw result;
              return result;
            },
          }),
        }),
      } as never,
    };
  };
  it("내 회사 줄만 읽는다(회사 칸을 직접 건다)", async () => {
    const r = reader({ data: [{ bundle_key: "payroll", level: "write" }, { bundle_key: "tasks", level: "off" }], error: null });
    const read = await loadYuraBundleSettings(r.service, ORG);
    expect(r.seen).toEqual([`yura_bundle_settings|bundle_key, level|organization_id=${ORG}`]);
    expect(read.ok && [...read.levels]).toEqual([["payroll", "write"], ["tasks", "off"]]);
  });
  it("줄이 없으면 빈 값(= 기본값으로 동작)", async () => {
    const read = await loadYuraBundleSettings(reader({ data: [], error: null }).service, ORG);
    expect(read.ok && read.levels.size).toBe(0);
  });
  it("모르는 값의 줄은 꺼짐으로 본다", async () => {
    const read = await loadYuraBundleSettings(reader({ data: [{ bundle_key: "payroll", level: "everything" }], error: null }).service, ORG);
    expect(read.ok && read.levels.get("payroll")).toBe("off");
  });
  it("오류 · 표 없음 · 던짐 → ok: false(던지지 않는다)", async () => {
    expect(await loadYuraBundleSettings(reader({ data: null, error: { code: "42P01" } }).service, ORG)).toEqual({ ok: false });
    expect(await loadYuraBundleSettings(reader({ data: null, error: {} }).service, ORG)).toEqual({ ok: false });
    expect(await loadYuraBundleSettings(reader(new Error("network")).service, ORG)).toEqual({ ok: false });
  });
});

describe("실을 수 있는 묶음 — 거르기", () => {
  const loadable = (s: unknown, surface: "admin" | "mobile" = "admin", rows: Record<string, YuraBundleLevel> = {}) => keys(loadableYuraBundles({ levels: levelsOf(rows), session: s as never, surface }, ALL));
  it("핵심 묶음은 목록에 없다(늘 실린다), 나머지는 등록부 순서", () => {
    expect(loadable(session())).toEqual(["payroll", "tasks", "notice"]);
    expect(loadable(session(), "mobile")).toEqual(["payroll", "tasks", "leave", "notice"]);
  });
  it("회사 스위치가 꺼진 묶음은 없다", () => {
    expect(loadable(session(), "admin", { payroll: "off" })).toEqual(["tasks", "notice"]);
  });
  it("기능 스위치(D11)가 꺼진 회사에는 그 묶음이 없다", () => {
    expect(loadable(session({ enabledFeatures: [] }))).toEqual(["payroll", "notice"]);
  });
  it("anyCapability 가 하나도 없으면 없다 — 비어 있는 묶음(본인 것)은 누구에게나 있다", () => {
    expect(loadable(session({ capabilities: [] }))).toEqual(["tasks", "notice"]);
  });
  it("지원 보기 세션에는 묶음이 하나도 없다", () => {
    expect(loadable(session({ supportMode: { organizationId: ORG } }))).toEqual([]);
  });
  it("지금 등록부: 판매 권한이 있는 사람에게만 판매 묶음이 있다 — 매출 묶음은 매출 권한이 있어야 한다. 리넨 묶음(Y5-3)은 회사 사람이면 누구에게나 있다", () => {
    // 수리 · 분실물 · 주문 · 불만 묶음(Y5-5) · 내 근무 묶음(Y5-6a) · 내 소식(Y5-6b-1)도 회사 사람이면 누구에게나 있다. 업무 관리(Y5-6b-2)는 이 세션의 회사가 켰다 — 꺼진 회사는 아래에서.
    // 내 하루(Y5-6b-3)는 모으는 묶음이 하나라도 열려 있으면 있고, 회사 스위치를 못 읽으면(ok: false) 없다.
    const base = ["maintenance", "lost_found", "orders", "complaints", "my_work", "news", "tasks"];
    const open = [...base, "my_day"];
    const openOff = { maintenance: "off", lost_found: "off", orders: "off", complaints: "off", my_work: "off", news: "off", tasks: "off", my_pay: "off" } as const;
    const now = (capabilities: string[], rows: Record<string, YuraBundleLevel> = {}) =>
      keys(loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(Object.entries(rows)), ok: true }), session: session({ capabilities }), surface: "admin" }));
    expect(now(["ops_admin.access", "admin_web.access"])).toEqual(["sales_calendar", "sales_reports", "linen", ...open, "attendance_roster", "my_pay", "automation", "building_guide"]);
    expect(now(["ops_calendar.view", "admin_web.access"])).toEqual(["sales_calendar", "linen", ...open, "attendance_roster", "my_pay", "building_guide"]);
    // 출근자 명단(Y5-7a)은 관리자 웹 접근만 — 근태 · 연차 · 교통비 관리는 그 권한이 더 있어야 한다.
    expect(now(["admin_web.access"])).toEqual(["linen", ...open, "attendance_roster", "my_pay", "building_guide"]);
    expect(now(["admin_web.access", "attendance.manage"])).toEqual(["linen", ...open, "attendance_roster", "attendance_admin", "my_pay", "building_guide"]);
    expect(now(["admin_web.access", "transport.manage"])).toEqual(["linen", ...open, "attendance_roster", "leave_transport_admin", "my_pay", "building_guide"]);
    expect(now(["attendance.manage", "leave.approve", "transport.manage"])).toEqual(["linen", ...open, "my_pay"]);
    // 사람 · 서류 · 채용 · 공지 읽음(Y5-7b) — 이 세션의 회사는 채용을 켜지 않았다.
    expect(now(["admin_web.access", "user.manage"])).toEqual(["linen", ...open, "attendance_roster", "people", "my_pay", "building_guide"]);
    expect(now(["admin_web.access", "staff_documents.view"])).toEqual(["linen", ...open, "attendance_roster", "my_pay", "building_guide"]);
    expect(now(["admin_web.access", "user.manage", "staff_documents.view"])).toEqual(["linen", ...open, "attendance_roster", "people", "staff_documents", "my_pay", "building_guide"]);
    expect(now(["admin_web.access", "announcement.create", "job_application.read"])).toEqual(["linen", ...open, "attendance_roster", "announcement_reads", "my_pay", "building_guide"]);
    expect(now(["user.manage", "staff_documents.view", "announcement.manage", "job_application.read"])).toEqual(["linen", ...open, "my_pay"]);
    // 급여(Y5-8) — 내 급여는 회사 사람이면 누구나, 급여 묶음은 급여 키(결재만 있어도), 추가 수당은 관리자 웹 접근까지.
    expect(now(["admin_web.access", "payroll.approve"])).toEqual(["linen", ...open, "attendance_roster", "my_pay", "payroll", "building_guide"]);
    expect(now(["admin_web.access", "payroll.view"])).toEqual(["linen", ...open, "attendance_roster", "my_pay", "payroll", "pay_allowances", "building_guide"]);
    // 연결 · 자동화 · AI 설정(Y5-9a) — 저마다 화면의 권한. 관리자 웹 접근이 없으면 AI 설정만 남는다(모바일 화면이 그 권한만 본다).
    expect(now(["admin_web.access", "integrations.read"])).toEqual(["linen", ...open, "attendance_roster", "my_pay", "integrations", "building_guide"]);
    expect(now(["integrations.read"])).toEqual(["linen", ...open, "my_pay"]);
    expect(now(["admin_web.access", "guest_messages.view"]).slice(-3)).toEqual(["ai_settings", "auto_reply", "building_guide"]);
    expect(now(["guest_messages.view"]).at(-1)).toBe("ai_settings");
    // 건물 이용 안내 · 활동 로그 · 셀프 체크인(Y5-9b) — 안내는 관리자 웹 접근만, 활동 로그 · 호출은 그 권한만(모바일에도 있다), 체크인은 둘 다.
    expect(now(["admin_web.access", "activity_log.view"]).slice(-2)).toEqual(["building_guide", "activity_log"]);
    expect(now(["activity_log.view"]).at(-1)).toBe("activity_log");
    expect(now(["admin_web.access", "checkin.view", "checkin.call"]).slice(-3)).toEqual(["building_guide", "checkin", "checkin_calls"]);
    expect(now(["checkin.view", "checkin.manage"])).toEqual(["linen", ...open, "my_pay"]);
    expect(now(["checkin.call"]).at(-1)).toBe("checkin_calls");
    expect(now([])).toEqual(["linen", ...open, "my_pay"]);
    expect(now([], { linen: "off" })).toEqual([...open, "my_pay"]);
    // 기능 스위치가 꺼진 회사(새 회사 기본)에는 업무 관리 · 업무일지 · 업무 개선 제안 묶음이 없다.
    const fresh = keys(loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { ok: false }), session: session({ capabilities: [], enabledFeatures: undefined }), surface: "admin" }));
    expect(fresh).toEqual(["linen", ...base.filter((key) => key !== "tasks"), "my_pay"]);
    expect(now([], { linen: "off", ...openOff })).toEqual([]);
    expect(now(["ops_admin.access", "admin_web.access"], { sales_calendar: "off", sales_reports: "read" })).toEqual(["sales_reports", "linen", ...open, "attendance_roster", "my_pay", "automation", "building_guide"]);
    // 관리자 웹 접근이 없으면 화면에 못 들어간다 — 권한이 있어도 묶음 이름을 싣지 않는다(「모두 필요」 칸).
    expect(now(["ops_admin.access", "ops_calendar.view"])).toEqual(["linen", ...open, "my_pay"]);
    expect(yuraBundleListLines(loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { ok: false }), session: session({ capabilities: ["cleaning.work"] }), surface: "admin" })).filter((line) => line.startsWith("- "))).toEqual(["cleaning", "linen", ...base, "my_pay"].map((key) => `- ${key}: ${YURA_BUNDLES.find((bundle) => bundle.key === key)!.summary}`));
    expect(yuraBundleListLines(loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map<string, YuraBundleLevel>([["linen", "off"], ...Object.entries(openOff)]), ok: true }), session: session({ capabilities: [] }), surface: "admin" }))).toEqual([]);
  });
});

describe("첫 고르기 — 낱말 · 화면", () => {
  const mobile = loadableYuraBundles({ levels: levelsOf(), session: session(), surface: "mobile" }, ALL);
  const pick = (question: string, context: { kind: string; id?: string; path?: string } | null = null, already: string[] = []) => pickYuraBundles({ context, question }, mobile, new Set(already));
  it("세 언어 모두 고른다", () => {
    expect(pick("이번 달 급여 얼마야?")).toEqual(["payroll"]);
    expect(pick("今月の給与は？")).toEqual(["payroll"]);
    expect(pick("What is my Salary this month?")).toEqual(["payroll"]);
  });
  it("맞는 낱말이 없으면 아무것도 싣지 않는다", () => {
    expect(pick("오늘 체크인 몇 건이야?")).toEqual([]);
  });
  it("영어는 낱말의 앞에서만 맞춘다", () => {
    expect(pick("please separate these")).toEqual([]);
    expect(pick("what is the rate?")).toEqual(["notice"]);
  });
  it("최대 2개 — 많이 맞은 순, 같으면 등록부 순서", () => {
    expect(pick("급여 월급 그리고 연차 공지 할 일")).toEqual(["payroll", "tasks"]);
    expect(pick("연차 휴가 공지 할 일")).toEqual(["leave", "tasks"]);
  });
  it("보고 있는 화면의 묶음을 먼저 싣는다(화면 종류 · 주소)", () => {
    expect(pick("이거 언제까지야?", { id: "t1", kind: "task" })).toEqual(["tasks"]);
    expect(pick("이거 언제까지야?", { kind: "page", path: "/admin/tasks/today" })).toEqual(["tasks"]);
    expect(pick("급여 연차", { kind: "task" })).toEqual(["tasks", "payroll"]);
  });
  it("이미 실은 묶음은 세지 않는다", () => {
    expect(pick("급여 연차 공지", null, ["payroll"])).toEqual(["leave", "notice"]);
  });
  it("대화 안에서는 더하기만 — 지난 질문이 고른 묶음이 그대로 실려 있다", () => {
    const history = [
      { content: "급여 알려줘", context: null, role: "user" as const },
      { content: "급여는 … 할 일 연차 공지", context: null, role: "assistant" as const },
      { content: "연차는?", context: null, role: "user" as const },
    ];
    expect([...initialYuraBundles({ context: null, history, question: "고마워" }, mobile)]).toEqual(["payroll", "leave"]);
    expect([...initialYuraBundles({ context: null, history, question: "공지도 보여줘" }, mobile)]).toEqual(["payroll", "leave", "notice"]);
  });
});

describe("실린 도구 · 지시문", () => {
  it("도구 순서는 받은 순서와 상관없이 핵심 → 등록부 순서", () => {
    const names = yuraLoadedTools(new Set(["notice", "payroll"]), levelsOf(), ALL).map((t) => t.name);
    expect(names).toEqual([...CORE.tools.map((t) => t.name), "payroll_read", "notice_read"]);
  });
  it("회사가 연 위험까지만 실린다", () => {
    const names = (level: YuraBundleLevel) => yuraLoadedTools(new Set(["payroll"]), levelsOf({ payroll: level }), ALL).map((t) => t.name).filter((n) => n.startsWith("payroll"));
    expect(names("read")).toEqual(["payroll_read"]);
    expect(names("write")).toEqual(["payroll_read", "payroll_write"]);
    expect(names("high")).toEqual(["payroll_read", "payroll_write", "payroll_send"]);
  });
  it("묶음 목록은 한 줄에 하나(이름 + 한 줄 설명) — 걸러진 묶음은 이름도 없다", () => {
    const admin = loadableYuraBundles({ levels: levelsOf({ payroll: "off" }), session: session(), surface: "admin" }, ALL);
    const lines = yuraBundleListLines(admin);
    expect(lines.slice(1)).toEqual(["<bundles>", "- tasks: About tasks.", "- notice: About notice.", "</bundles>"]);
    expect(lines.join("\n")).not.toMatch(/payroll|leave/);
  });
  it("load_bundle 설명에는 묶음 이름이 없다(사람마다 같은 글)", () => {
    expect(JSON.stringify(YURA_LOAD_BUNDLE_DEFINITION)).not.toMatch(/payroll|tasks|enum/);
    expect(YURA_LOAD_BUNDLE_DEFINITION.input_schema.required).toEqual(["key"]);
  });
});

describe("끈 줄은 꺼진 채로 있다", () => {
  const real = (rows: Record<string, YuraBundleLevel>) => resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(Object.entries(rows)), ok: true });
  it("같은 줄에 저장된 묶음이 모두 off 면 저장값이 없는 묶음도 off — 다른 줄은 그대로다", () => {
    const levels = real({ tasks: "off" });
    expect([levels.get("tasks"), levels.get("work_report"), levels.get("suggestions"), levels.get("news")]).toEqual(["off", "off", "off", "read"]);
  });
  it("저장된 것 가운데 하나라도 열려 있으면 저장값이 없는 묶음은 기본값이다", () => {
    expect(real({ suggestions: "read", tasks: "off" }).get("work_report")).toBe("read");
  });
  it("저장값이 하나도 없는 회사는 등록부 기본값 그대로다", () => {
    for (const item of YURA_BUNDLES) expect(real({}).get(item.key), item.key).toBe(item.defaultLevel);
  });
  it("근태를 꺼도 「내 하루」는 남고 근무 조각의 묶음만 닫힌다 — 모을 묶음이 모두 닫히면 없다", () => {
    const open = (rows: Record<string, YuraBundleLevel>) => keys(loadableYuraBundles({ levels: real(rows), session: session({ capabilities: [], enabledFeatures: ["tasks"] }), surface: "mobile" }));
    const noAttendance = open({ my_work: "off" });
    expect(noAttendance).toContain("my_day");
    expect(noAttendance).not.toContain("my_work");
    expect(open({ cleaning: "off", my_work: "off", news: "off", tasks: "off" })).not.toContain("my_day");
  });

  const bundlesOf = (...names: string[]) => YURA_BUNDLES.filter((item) => names.includes(item.key));
  const plan = (stored: Record<string, YuraBundleLevel>, visible: string[], level: YuraBundleLevel) =>
    planYuraLevelSave({ bundles: YURA_BUNDLES, chosen: bundlesOf(...visible), level, stored: new Map(Object.entries(stored)), visible: bundlesOf(...visible) });
  it("저장 — 화면에 없는(기능이 꺼진) 묶음의 예전 값도 같이 끈다. 저장값이 없으면 줄의 판정이 맡는다", () => {
    expect(plan({ suggestions: "read", tasks: "read" }, ["tasks"], "off")).toEqual({
      changes: [{ after: "off", before: "read", key: "tasks" }, { after: "off", before: "read", key: "suggestions" }],
      saves: [{ key: "tasks", level: "off" }, { key: "suggestions", level: "off" }],
    });
    expect(plan({}, ["tasks"], "off").saves).toEqual([{ key: "tasks", level: "off" }]);
  });
  it("저장 — 줄을 다시 켜면 화면에 없는 묶음에 남은 off 도 푼다. 나중에 그 기능을 켜도 그것만 꺼져 있지 않다", () => {
    const reopened = plan({ suggestions: "off", tasks: "off" }, ["tasks"], "read");
    expect(reopened.saves).toEqual([{ key: "tasks", level: "read" }, { key: "suggestions", level: "read" }]);
    expect(reopened.changes).toEqual([{ after: "read", before: "off", key: "tasks" }, { after: "read", before: "off", key: "suggestions" }]);
    // 이미 켜진 줄에 남아 있던 것도 다음 저장에서 풀린다. 다른 줄과 off 가 아닌 값은 건드리지 않는다.
    expect(plan({ news: "off", suggestions: "off", tasks: "read", work_report: "write" }, ["tasks"], "read").saves).toEqual([{ key: "suggestions", level: "read" }]);
  });
  it("저장 — 화면에 없는 묶음은 고른 단계가 높아도 등록부 기본값까지만 연다. 줄의 일부만 켜면 그대로 둔다", () => {
    const [tasks, report, hidden] = [bundle("tasks"), bundle("work_report"), bundle("suggestions")];
    const save = (chosen: YuraBundle[]) =>
      planYuraLevelSave({ bundles: [tasks, report, hidden], chosen, level: "high", stored: new Map([tasks, report, hidden].map((item) => [item.key, "off" as const])), visible: [tasks, report] }).saves;
    expect(save([tasks, report])).toEqual([{ key: "tasks", level: "high" }, { key: "work_report", level: "high" }, { key: "suggestions", level: "read" }]);
    expect(save([tasks])).toEqual([{ key: "tasks", level: "high" }]);
  });
  it("저장 — 이미 꺼져 보이는 묶음은 표시만 적고 활동 이력에는 남기지 않는다. 같은 값이면 아무것도 안 쓴다", () => {
    expect(plan({ tasks: "off" }, ["tasks", "suggestions"], "off")).toEqual({ changes: [], saves: [{ key: "suggestions", level: "off" }] });
    expect(plan({ tasks: "read" }, ["tasks"], "read")).toEqual({ changes: [], saves: [] });
  });
});
