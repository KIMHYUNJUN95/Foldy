/**
 * 유라 급여 보기(Y5-8) — 도구 쪽: 권한 표 · 입력 · 달 · 근거 · 묶음 고르기. 문서 51c 「Y5-8 에서 정한 세부」.
 * 화면 본체까지 돌리는 시험은 `yura-payroll-real.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCapabilities } from "@/lib/capabilities-server";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { PAY_WITHHELD_REASONS } from "@/lib/ai-yura/tools/payroll-types";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { YURA_CHAT_EVIDENCE_KINDS, YURA_CHAT_TOOL_NAMES } from "@/lib/yura-chat-i18n";

const ORG = "00000000-0000-4000-8000-00000000000a";
const ME = "10000000-0000-4000-8000-000000000001";
const NEW_KEYS = ["my_pay", "payroll", "pay_allowances"];
const BUNDLES = YURA_BUNDLES.filter((bundle) => NEW_KEYS.includes(bundle.key));
const TOOLS = BUNDLES.flatMap((bundle) => bundle.tools);
const LEVELS = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true });
const NAMES = ["my_pay", "payroll_status", "payroll_carry_over_preview", "pay_allowance_summary"];

type Tier = "admin" | "manager" | "staff";
type Surface = "admin" | "mobile";
const session = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: ["tasks", "work_report", "suggestions", "recruit"], organization: { id: ORG }, supportMode: null, user: { id: ME, preferredLanguage: "ko" }, ...over }) as never;
const APPROVER = { capabilities: ["admin_web.access", "payroll.approve"] };
const ctx = (tier: Tier = "admin", surface: Surface = "admin", over: Record<string, unknown> = {}) => ({ context: null, session: session(tier, over), surface, today: "2026-12-25" });

const slot = { approvedAt: null, approvedBy: null, approver: "대표" };
const amount = (value: number) => ({ amount: value, currencyCode: "USD", withheld: null });
const round = { accountantSentAt: null, accountantSentBy: null, askerBlockedAsRequester: false, askersTurn: false, finalApproval: slot, finalApproverNotSet: false, firstApproval: null, paidAt: null, requestedAt: null, requestedBy: null, returned: null, status: "preparing", waitingFor: null };
const numbers = { attendanceClosed: 4, bankChangesToConfirm: 1, confirmedPaid: 0, needsCheck: 1, people: 5, reasonCounts: { payment_info: 1 }, total: { withheld: "not_locked_yet" }, uncalculated: 1 };
const prep = (over: Record<string, unknown> = {}) => ({ kind: "prep", month: "2026-11", numbers, ok: true, payday: { date: "2026-12-10", movedFrom: null }, round, toCheck: [{ name: "민수", reasons: ["payment_info"] }], ...over });
const allowances = { active: 3, byCategory: { regular: 2, special: 1 }, byType: { dailyFixed: 2, hourlyExtra: 1 }, cancelled: 1, forEveryone: 2, forOnePerson: 1, month: "2026-12", ok: true, total: { withheld: "given_to_one_person" } };
const myPay = { currencyCode: "USD", month: "2026-12", pay: { allowanceTotal: 1000, excludedRecords: 2, grossTotal: 90000, hasSalariedDays: false, paidMinutes: 3600, rates: [{ hourlyRate: 1500, paidMinutes: 3600 }], recordsWithoutRate: 0 }, state: "expected" };

const run = async (name: string, input: Record<string, unknown> = {}, c = ctx(), over: Record<string, unknown> = {}) => {
  const base: Record<string, unknown> = { myPay, payAllowances: allowances, payrollCarryOver: { fromMonth: "2026-10", ok: true, people: { memo: 1, overtimeWeekend: 0, special: 2, withholding: 0 }, state: "ready" }, payrollStatus: prep(), ...over };
  const calls: unknown[][] = [];
  const loaders = Object.fromEntries(Object.entries(base).map(([key, value]) => [key, async (...args: unknown[]) => (calls.push([key, ...args.slice(1)]), value)]));
  const result = (await runYuraTool(name, input, c as never, loaders as never, TOOLS)) as unknown as { ok: boolean; error?: string; data: Record<string, unknown>; evidence: Record<string, unknown>[] };
  return { ...result, calls };
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T05:00:00Z"));
});
afterEach(() => void vi.useRealTimers());

describe("도구 × 역할 — 읽기 전에 판정한다", () => {
  const table: [string, Tier, Surface, Record<string, unknown>, string[]][] = [
    ["어드민 · 대시보드", "admin", "admin", {}, NAMES],
    ["어드민 · 모바일", "admin", "mobile", {}, ["my_pay", "payroll_status", "payroll_carry_over_preview"]],
    ["매니저 · 대시보드", "manager", "admin", {}, ["my_pay"]],
    ["스태프 · 모바일", "staff", "mobile", {}, ["my_pay"]],
    ["결재만 · 대시보드", "manager", "admin", APPROVER, ["my_pay", "payroll_status"]],
    ["결재만 · 모바일(관리자 웹 접근은 화면처럼 보지 않는다)", "staff", "mobile", { capabilities: ["payroll.approve"] }, ["my_pay", "payroll_status"]],
    ["급여 권한은 있지만 관리자 웹이 없다", "staff", "admin", { capabilities: ["payroll.view", "payroll.manage"] }, ["my_pay"]],
    ["지원 보기 · 대시보드", "admin", "admin", { supportMode: { organizationId: ORG } }, []],
    ["지원 보기 · 모바일", "admin", "mobile", { supportMode: { organizationId: ORG } }, []],
  ];
  it("도구 넷", () => expect(TOOLS.map((tool) => tool.name)).toEqual(NAMES));
  for (const [label, tier, surface, over, allowed] of table) {
    it(label, async () => {
      for (const name of NAMES) {
        const result = await run(name, {}, ctx(tier, surface, over));
        expect(result.ok, name).toBe(allowed.includes(name));
        if (!result.ok) expect([result.error, result.calls], name).toEqual(["no_permission", []]);
      }
    });
  }
  it("회사가 없는 세션은 본인 것도 없다", async () => expect((await run("my_pay", {}, ctx("staff", "mobile", { organization: { id: "" } }))).error).toBe("no_permission"));
  it("로더가 DB 에서 막으면 그대로 막힌다", async () => {
    for (const [name, key] of [["payroll_status", "payrollStatus"], ["payroll_carry_over_preview", "payrollCarryOver"], ["pay_allowance_summary", "payAllowances"]] as const) {
      expect((await run(name, {}, ctx(), { [key]: { error: "no_permission", ok: false } })).error).toBe("no_permission");
    }
  });
  it("묶음 이름도 권한이 있어야 목록에 있다", () => {
    const keys = (c: ReturnType<typeof ctx>) => loadableYuraBundles({ levels: LEVELS, session: c.session, surface: c.surface }).map((bundle) => bundle.key).filter((key) => NEW_KEYS.includes(key));
    expect(keys(ctx())).toEqual(NEW_KEYS);
    expect(keys(ctx("admin", "mobile"))).toEqual(["my_pay", "payroll"]);
    expect(keys(ctx("manager"))).toEqual(["my_pay"]);
    expect(keys(ctx("staff", "mobile"))).toEqual(["my_pay"]);
    expect(keys(ctx("manager", "admin", APPROVER))).toEqual(["my_pay", "payroll"]);
    expect(keys(ctx("staff", "admin", { capabilities: ["payroll.view"] }))).toEqual(["my_pay", "payroll"]);
    expect(keys(ctx("admin", "admin", { supportMode: { organizationId: ORG } }))).toEqual([]);
  });
});

describe("입력", () => {
  it("달 말고는 받지 않는다 — 사람 · 팀 · 지급 방식으로 좁힐 수 없다", async () => {
    for (const name of NAMES) {
      for (const input of [{ staff: "민수" }, { userId: ME }, { team: "현장" }, { paymentMethod: "cash" }, { month: "2026-11", name: "민수" }]) expect([(await run(name, input)).error, (await run(name, input)).calls]).toEqual(["invalid_input", []]);
      expect(Object.keys((TOOLS.find((tool) => tool.name === name)!.input_schema as unknown as { properties: object }).properties)).toEqual(["month"]);
    }
  });
  it("없는 달 · 앞으로의 달은 거절", async () => {
    for (const name of NAMES) for (const month of ["2026-13", "2026-1", "", 202611, null, "2027-01"]) expect((await run(name, { month })).error, `${name} ${month}`).toBe("invalid_input");
  });
  it("기본 달 — 본인 급여와 수당은 이번 달, 급여 준비는 지난달(화면과 같다)", async () => {
    expect((await run("my_pay")).calls).toEqual([["myPay", "2026-12"]]);
    expect((await run("pay_allowance_summary")).calls).toEqual([["payAllowances", "2026-12"]]);
    expect((await run("payroll_status")).calls).toEqual([["payrollStatus", "2026-11", "admin"]]);
    expect((await run("payroll_carry_over_preview", {}, ctx("admin", "mobile"))).calls).toEqual([["payrollCarryOver", "2026-11", "mobile"]]);
  });
  it("지난달이 새 계산 시작 전이면 시작 달이 기본 — 달은 도쿄 기준", async () => {
    vi.setSystemTime(new Date("2026-09-30T15:30:00Z"));
    expect((await run("payroll_status")).calls).toEqual([["payrollStatus", "2026-10", "admin"]]);
    expect((await run("my_pay")).calls).toEqual([["myPay", "2026-10"]]);
  });
});

describe("결과", () => {
  it("본인 급여 — 예상 · 세전이라고 밝히고, 링크는 모바일에만", async () => {
    const result = await run("my_pay", {}, ctx("staff", "mobile"));
    expect(result.data).toMatchObject({ amountKind: "before_tax", currencyCode: "USD", grossTotal: 90000, month: "2026-12", state: "expected", whose: "self" });
    expect(String(result.data.note)).toMatch(/payslip/);
    expect(String(result.data.note)).toMatch(/expected = .*can still change/);
    expect(String(result.data.paydayNote)).toMatch(/do not know/);
    expect(result.data.excludedRecords).toBe(2);
    for (const key of ["recordsWithoutRate", "recordsWithoutRateNote", "hasSalariedDays", "salariedDaysNote"]) expect(result.data).not.toHaveProperty(key);
    expect(result.evidence).toEqual([{ href: "/mobile/attendance/pay", kind: "my_pay", label: "2026-12", params: { ym: "2026-12" } }]);
    expect((await run("my_pay")).evidence).toEqual([]);
  });
  it("시급이 없는 근무 · 월급제와 섞인 달은 금액이 덜 잡혔다고 알린다", async () => {
    const { data } = await run("my_pay", {}, ctx(), { myPay: { ...myPay, pay: { ...myPay.pay, grossTotal: 0, hasSalariedDays: true, recordsWithoutRate: 3 } } });
    expect(data).toMatchObject({ hasSalariedDays: true, recordsWithoutRate: 3 });
    expect(String(data.recordsWithoutRateNote)).toMatch(/too low.*never say the pay is 0/);
    expect(String(data.salariedDaysNote)).toMatch(/monthly salary/);
  });
  it("월급제 · 기록 없음에는 금액 칸이 없다", async () => {
    for (const state of ["salaried", "no_records"]) {
      const { data } = await run("my_pay", {}, ctx(), { myPay: { ...myPay, pay: null, state } });
      expect(data.state).toBe(state);
      for (const key of ["grossTotal", "paidMinutes", "rates", "currencyCode"]) expect(data).not.toHaveProperty(key);
    }
  });
  it("급여 준비 — 달 · 지급일 · 사람 수 · 일부 합계 표시", async () => {
    const { data, evidence } = await run("payroll_status");
    expect(data).toMatchObject({ month: "2026-11", needsCheck: 1, payday: { date: "2026-12-10" }, bankChangesToConfirm: 1, people: 5, toCheck: [{ name: "민수", reasons: ["payment_info"] }], totalsWithheld: "not_locked_yet", uncalculated: 1 });
    expect(data).not.toHaveProperty("total");
    expect(evidence).toEqual([{ href: "/admin/attendance/payroll", kind: "payroll", label: "2026-11", params: { ym: "2026-11" } }]);
    expect((await run("payroll_status", {}, ctx("admin", "mobile"))).evidence).toEqual([{ href: "/mobile/payroll", kind: "payroll", label: "2026-11", params: { ym: "2026-11" } }]);
  });
  it("합계 — 굳힌 달의 금액, 숨긴 까닭 그대로, 대상이 없으면 아무 표시도 없다", async () => {
    const shown = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ numbers: { ...numbers, total: amount(500000) } }) });
    expect(shown.data.total).toEqual({ amount: 500000, currencyCode: "USD", kind: "take_home" });
    expect(shown.data).not.toHaveProperty("totalsWithheld");
    for (const withheld of PAY_WITHHELD_REASONS) {
      const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ numbers: { ...numbers, total: { withheld } } }) });
      expect([data.totalsWithheld, data.total]).toEqual([withheld, undefined]);
    }
    const none = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ numbers: { ...numbers, people: 0, total: null }, toCheck: [] }) });
    for (const key of ["total", "totalsWithheld"]) expect(none.data).not.toHaveProperty(key);
  });
  it("숨긴 까닭마다 도구 설명에 뜻이 있다", () => {
    const text = (name: string) => TOOLS.find((tool) => tool.name === name)!.description;
    for (const reason of PAY_WITHHELD_REASONS) expect(text("pay_allowance_summary") + text("payroll_status"), reason).toContain(reason);
    expect(text("payroll_status")).toMatch(/hourly staff only/);
    expect(text("my_pay")).toMatch(/recordsWithoutRate/);
  });
  it("설명 — 합계는 인건비 전체가 아니다 · 결재를 요청해도 나온다고 약속하지 않는다 · 회사 지급일로 답한다", async () => {
    const status = TOOLS.find((tool) => tool.name === "payroll_status")!.description;
    expect(status).toMatch(/hourly staff only.*not the whole labor cost/);
    expect(status).toMatch(/may come after approval is requested/);
    expect(status).not.toMatch(/total comes after/);
    expect(String((await run("my_pay")).data.paydayNote)).toMatch(/payroll_status.*payday/);
  });
  it("계좌 확인 대기 수는 볼 수 있는 사람에게만", async () => {
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ numbers: { ...numbers, bankChangesToConfirm: null } }) });
    expect(data).not.toHaveProperty("bankChangesToConfirm");
  });
  it("최종 승인자가 없으면 요청할 수 없다고 알리고 빈 칸은 뺀다", async () => {
    const empty = { approvedAt: null, approvedBy: null, approver: null };
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ round: { ...round, finalApproval: empty, finalApproverNotSet: true, firstApproval: empty } }) });
    expect(data.approval).toEqual({ finalApproverNotSet: true });
  });
  it("본인이 요청해 찍을 수 없는 승인자 · 앞당긴 지급일", async () => {
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ payday: { date: "2026-12-11", movedFrom: "2026-12-12" }, round: { ...round, askerBlockedAsRequester: true } }) });
    expect(data).toMatchObject({ approval: { askerBlockedAsRequester: true }, payday: { date: "2026-12-11", movedFrom: "2026-12-12" } });
  });
  it("다 읽지 못하면 수도 합계도 없다", async () => {
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ numbers: null }) });
    expect(data.readCapped).toBe(true);
    for (const key of ["people", "needsCheck", "total", "totalsWithheld", "toCheck", "uncalculated"]) expect(data).not.toHaveProperty(key);
  });
  it("돌려보낸 까닭은 material 에만, 길면 자른다", async () => {
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ round: { ...round, returned: { at: "2026-12-03T10:00+09:00", by: "대표", reason: "가".repeat(900) } } }) });
    const returned = (data.approval as { returned: { material: { reason: string; reasonCut: boolean } } }).returned;
    expect(returned.material.reasonCut).toBe(true);
    expect(returned.material.reason.length).toBeLessThanOrEqual(301);
    expect(data.materialNote).toBeTruthy();
  });
  it("확인할 사람이 많으면 나머지 수를 적는다", async () => {
    const toCheck = Array.from({ length: 45 }, (_, n) => ({ name: `직원${n}`, reasons: ["payment_info"] }));
    const { data } = await run("payroll_status", {}, ctx(), { payrollStatus: prep({ toCheck }) });
    expect([(data.toCheck as unknown[]).length, data.toCheckOmitted]).toEqual([40, 5]);
  });
  it("새 계산 시작 전 달 — 모바일은 시작 달만 알리고 링크는 시작 달로", async () => {
    const mobile = await run("payroll_status", { month: "2026-08" }, ctx("admin", "mobile"), { payrollStatus: { kind: "before_start", month: "2026-08", ok: true, startMonth: "2026-10" } });
    expect(mobile.data).toMatchObject({ month: "2026-08", newPayrollStartsFrom: "2026-10", state: "before_new_payroll" });
    expect(mobile.evidence).toEqual([]);
    const pc = await run("payroll_status", { month: "2026-08" }, ctx(), { payrollStatus: { kind: "old_format", month: "2026-08", numbers: { attendanceClosed: 2, excludedRecords: 1, hourlyPeople: 5, total: amount(9) }, ok: true, startMonth: "2026-10" } });
    expect(pc.data).toMatchObject({ attendanceClosed: 2, hourlyPeople: 5, state: "before_new_payroll", total: { amount: 9, kind: "before_tax" } });
  });
  it("수당 — 건수와 상태, 합계는 숨김 표시", async () => {
    const { data, evidence } = await run("pay_allowance_summary");
    expect(data).toMatchObject({ active: 3, cancelled: 1, forOnePerson: 1, totalsWithheld: "given_to_one_person" });
    expect(evidence).toEqual([{ href: "/admin/attendance/wages", kind: "payroll", label: "2026-12", params: { ym: "2026-12" } }]);
  });
  it("수당 · 옛 달 · 이어받기 — 다 읽지 못하면 readCapped", async () => {
    expect((await run("pay_allowance_summary", {}, ctx(), { payAllowances: { ...allowances, readCapped: true, total: null } })).data).toMatchObject({ active: 3, readCapped: true });
    expect((await run("pay_allowance_summary", {}, ctx(), { payAllowances: { ...allowances, active: 0, total: null } })).data).not.toHaveProperty("readCapped");
    expect((await run("payroll_status", { month: "2026-08" }, ctx(), { payrollStatus: { kind: "old_format", month: "2026-08", numbers: null, ok: true, startMonth: "2026-10" } })).data.readCapped).toBe(true);
    const carry = await run("payroll_carry_over_preview", {}, ctx(), { payrollCarryOver: { fromMonth: "2026-10", ok: true, people: null, state: "ready" } });
    expect(carry.data).toMatchObject({ readCapped: true });
    expect(carry.data).not.toHaveProperty("peopleToFill");
  });
  it("이어받기 — 채워질 사람 수만, 잠긴 달은 상태로", async () => {
    expect((await run("payroll_carry_over_preview")).data).toMatchObject({ applied: false, fromMonth: "2026-10", month: "2026-11", peopleToFill: { memo: 1, overtimeWeekend: 0, special: 2, withholding: 0 }, state: "ready" });
    expect((await run("payroll_carry_over_preview", {}, ctx(), { payrollCarryOver: { ok: true, state: "locked" } })).data.state).toBe("locked");
    const before = await run("payroll_carry_over_preview", { month: "2026-09" });
    expect([before.data.state, before.calls]).toEqual(["before_new_payroll", []]);
  });
  it("근거 종류 · 도구 이름의 화면 문구가 있고 링크는 저장 규칙을 지난다", async () => {
    for (const name of NAMES) {
      expect(YURA_CHAT_TOOL_NAMES).toContain(name);
      for (const surface of ["admin", "mobile"] as const) {
        const { evidence = [] } = await run(name, {}, ctx("admin", surface));
        for (const ref of evidence) {
          expect(YURA_CHAT_EVIDENCE_KINDS).toContain(ref.kind);
          expect(String(ref.href).startsWith(`/${surface}/`)).toBe(true);
        }
        expect(normalizeYuraEvidence(evidence)).toEqual(evidence);
      }
    }
  });
  it("묶음 설명은 4,000자 안, 낱말끼리 서로를 품지 않는다", () => {
    for (const bundle of BUNDLES) {
      expect(JSON.stringify(bundle.tools.map((tool) => [tool.name, tool.description, tool.input_schema])).length, bundle.key).toBeLessThan(4000);
      for (const lang of ["ko", "ja", "en"] as const) {
        const words = [...bundle.keywords[lang], ...(bundle.keywordsWhenNotSelf?.[lang] ?? [])];
        for (const word of words) expect(words.filter((other) => other !== word && other.includes(word)), word).toEqual([]);
      }
    }
  });
});

describe("묶음 고르기", () => {
  const pick = (question: string, tier: Tier = "admin", surface: Surface = "admin") => {
    const c = ctx(tier, surface);
    return pickYuraBundles({ context: null, question }, loadableYuraBundles({ levels: LEVELS, session: c.session, surface }));
  };
  it.each(["내 급여 얼마야", "나 이번 달 얼마 벌었어?", "내 시급 얼마야?", "제 월급 알려 주세요", "私の給料はいくら?", "自分の時給は?", "What is my salary this month?", "How much did I earn in November?", "내 수당 얼마야?", "나 이번 달 얼마 받아?", "내 실수령 얼마야?", "私のバイト代は?", "How much did I make last month?"])("본인: %s", (question) => {
    expect(pick(question)[0]).toBe("my_pay");
    expect(pick(question, "staff", "mobile")[0]).toBe("my_pay");
    expect(pick(question)).not.toContain("payroll");
  });
  it.each(["이번 달 급여 준비 됐어?", "급여 결재 어디까지 갔어?", "결재 어디까지 갔어?", "급여 합계 얼마야?", "월급날 언제야?", "給与の承認はどこまで?", "給与の準備できた?", "payroll status", "Has payroll been approved?", "지난달 급여 값 이어받으면 몇 명 채워져?", "급여 왜 반려됐어?", "급여 돌려보낸 이유 뭐야?", "급여 다 줬어?", "급여 계산 다 됐어?", "給料の支払いは終わった?", "내가 급여 결재해야 해?"])("관리자: %s", (question) => {
    expect(pick(question)[0]).toBe("payroll");
    expect(pick(question, "staff", "mobile")).not.toContain("payroll");
  });
  it("「내가 결재할 급여」 는 본인 급여가 아니다", () => {
    expect(pick("내가 결재할 급여 있어?")).toContain("payroll");
    expect(pick("내가 결재할 급여 있어?")).not.toContain("my_pay");
  });
  it.each(["이번 달 추가 수당 몇 건이야?", "특별수당 합계", "今月の追加手当は何件?", "How many pay allowances this month?", "취소된 수당 있어?", "今月の手当は?"])("수당: %s", (question) => expect(pick(question)[0]).toBe("pay_allowances"));
  it.each([
    ["내 연차 며칠 남았어?", "my_work"], ["교통비 신청 승인 대기 있어?", "leave_transport_admin"], ["지금 누가 출근했어?", "attendance_roster"], ["민수 이번 달 근태", "my_work"], ["승인할 연차 있어?", "leave_transport_admin"],
  ])("다른 묶음의 질문을 뺏지 않는다: %s", (question, key) => {
    expect(pick(question)[0]).toBe(key);
    for (const mine of NEW_KEYS) expect(pick(question)).not.toContain(mine);
  });
  it.each(["급여 결재할 때 교통비도 들어가?", "급여에 교통비도 들어가?", "交通費は給料に入る?", "給与に有給も入る?", "급여 계산에 연차도 들어가?", "人件費はいくら?", "내 월급날 언제야?", "내가 급여 결재해야 해?"])("급여 권한자에게 급여 묶음이 실린다: %s", (question) => {
    expect(pick(question)).toContain("payroll");
    expect(pick(question, "admin", "mobile")).toContain("payroll");
    expect(pick(question, "staff", "mobile")).not.toContain("payroll");
  });
  it.each(["예약 많은 날 추가 수당 몇 건이야?", "손님 많은 날 특별수당", "이번 달 수당 얼마 나갔어?"])("추가 수당 묶음이 실린다: %s", (question) => {
    expect(pick(question)).toContain("pay_allowances");
  });
  it("급여를 말하면 교통비 같은 낱말이 있어도 급여 묶음이 함께 실린다", () => {
    expect(pick("내 급여에 교통비 포함돼?", "staff", "mobile")).toContain("my_pay");
    expect(pick("급여 결재 전에 볼게, 급여 합계에 교통비도 들어가?")).toContain("payroll");
  });
  it.each(["급여 언제 들어와?", "월급 언제 나와?", "실수령 얼마야?", "バイト代はいくら?"])("본인을 가리키는 말이 없어도 — 급여 권한이 없는 사람에게는 본인 것: %s", (question) => {
    expect(pick(question, "staff", "mobile")[0]).toBe("my_pay");
    if (question.includes("언제")) expect(pick(question)).toContain("payroll");
  });
  it.each([
    "주문 결재 어디까지 갔어?", "이번 달 매출 얼마야?", "How much revenue did we earn in November?", "손님이 결제했어?", "Has the guest paid?", "연차 결재 어디까지 갔어?",
    "비품 결재 어디까지 갔어?", "오더 결재 상태 알려줘", "린넨 결재 끝났어?", "시프트 결재 상태", "근무 신청 결재 어디까지 갔어?", "オーダーの決裁はどこまで?",
    "주차 요금 얼마 받아?", "청소비 얼마 받지?", "레이트 체크아웃 얼마 받아?", "내 객실 요금 얼마 받아?", "우리 얼마 받아?",
    "Do I get paid leave?", "Did I earn any reviews?", "Will I get paid for transport?", "Are there allowances for early check-in?",
    "Did I make the bed in 201?", "Did I make a leave request?", "제안 결재해야 해?", "연차 결재해야 해?", "내 교통비 얼마야?", "내 연차 며칠 남았어?", "교통비 결재 어디까지 갔어?", "私の有給はあと何日?", "交通費はいくら?",
  ])("급여가 아니다: %s", (question) => {
    for (const [tier, surface] of [["admin", "admin"], ["staff", "mobile"]] as const) for (const mine of NEW_KEYS) expect(pick(question, tier, surface)).not.toContain(mine);
  });
});
