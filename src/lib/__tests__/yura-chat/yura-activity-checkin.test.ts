/**
 * 유라 건물 이용 안내 · 활동 로그 · 셀프 체크인 보기(Y5-9b) — 도구 쪽: 권한 표 · 입력 · 결과 모양 · 근거 · 묶음 고르기. 문서 51c 「Y5-9b 에서 정한 세부」.
 * 화면 본체까지 돌리는 시험은 `yura-activity-checkin-real.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCapabilities } from "@/lib/capabilities-server";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { activityFieldShown, isPayRow } from "@/lib/ai-yura/tools/activity-log-values";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { YURA_CHAT_EVIDENCE_KINDS, YURA_CHAT_TOOL_NAMES } from "@/lib/yura-chat-i18n";

const ORG = "00000000-0000-4000-8000-00000000000a";
const ID = "10000000-0000-4000-8000-000000000001";
const NEW_KEYS = ["building_guide", "activity_log", "checkin", "checkin_calls"];
const BUNDLES = YURA_BUNDLES.filter((bundle) => NEW_KEYS.includes(bundle.key));
const TOOLS = BUNDLES.flatMap((bundle) => bundle.tools);
const LEVELS = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true });
const NAMES = ["building_guest_guide", "activity_log", "checkin_arrivals", "checkin_stay", "checkin_devices", "checkin_settings", "ringing_staff_calls"];
const INPUT: Record<string, Record<string, unknown>> = { checkin_stay: { stayId: ID } };

type Tier = "admin" | "manager" | "staff";
type Surface = "admin" | "mobile";
const session = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: ["tasks", "work_report", "suggestions", "recruit"], organization: { id: ORG }, supportMode: null, user: { id: "me", orgTier: tier }, ...over });
const ctx = (tier: Tier = "admin", surface: Surface = "admin", over: Record<string, unknown> = {}) => ({ context: null, session: session(tier, over), surface, today: "2026-12-28" });

const entry = (over: Record<string, unknown> = {}) => ({ action: "가격 바꿈", at: "2026-12-27T10:00-08:00", changes: [], changesOmitted: 0, count: 1, feature: "sales_calendar", importedOldRecord: false, otherFields: 0, result: "succeeded", targets: ["101"], who: "민수", whoKind: "staff", ...over });
const log = (over: Record<string, unknown> = {}) => ({ actions: [{ action: "가격 바꿈", count: 1 }], entries: [entry()], entriesOmitted: 0, from: "2026-12-22", moreExist: false, ok: true, personFromOldName: false, personPartial: null, reservationUnclear: 0, screen: {}, state: "found", timeZone: "America/Los_Angeles", to: "2026-12-28", total: 1, ...over });
const arrival = (over: Record<string, unknown> = {}) => ({ channel: "airbnb", checkInDate: "2026-12-28", checkOutDate: "2026-12-30", checkedInAt: null, checkedOutAt: null, expectedGuests: 2, group: "not_yet", leadGuest: "KIM", partyMismatch: false, partySize: 2, preRegistered: false, property: "하우스", reservationNumber: "HM1", rooms: "101", roomsOmitted: 0, rosterCount: 0, rosterFilled: 0, staffCheckCount: 0, startedAt: null, status: "pending", stayId: ID, verified: false, ...over });
const SUMMARY = { arrivals: 1, checkedIn: 0, expired: 0, inProgress: 0, needsAttention: 0, notArrived: 1, notYet: 1, preRegistered: 0, verified: 0 };
const arrivals = (over: Record<string, unknown> = {}) => ({ arrivals: [arrival()], arrivalsOmitted: 0, date: "2026-12-28", neverUsed: false, ok: true, property: null, state: "found", summary: SUMMARY, timeZone: "UTC", ...over });
const BASE: Record<string, unknown> = {
  activityLog: log(),
  buildingGuestGuide: { archived: false, codeCounts: { room: 3, shared: 1 }, empty: ["trash"], ok: true, property: "하우스", saved: { staffNote: true, wifiName: true, wifiPassword: true }, sections: [{ cut: false, field: "directions", language: "ko", otherLanguages: [], partlyHidden: true, text: "역에서 5분 […]" }], timeZone: "UTC", updatedAt: null },
  checkinArrivals: arrivals(),
  checkinDevices: { devices: [{ batteryPercent: 80, connection: "connected", lastSeenAt: "2026-12-28T00:00+00:00", name: "1층", property: "하우스" }], devicesOmitted: 0, ok: true, state: "found", summary: { connected: 1, disconnected: 0, never: 0, total: 1 }, timeZone: "UTC" },
  checkinSettings: { ok: true, properties: [], propertiesOmitted: 0, state: "found", timeZone: "UTC" },
  checkinStay: { arrival: arrival(), guests: [{ child: false, missing: ["address"], needsStaffCheck: true, representative: true }], ok: true, state: "found", timeZone: "UTC" },
  ringingStaffCalls: { calls: [{ device: "1층", guestLanguage: "ja", property: "하우스", ringsUntil: "2026-12-28T00:00+00:00", startedAt: "2026-12-28T00:00+00:00", step: "passport" }], ok: true, state: "found", timeZone: "UTC" },
};
const LOADER: Record<string, string> = { activity_log: "activityLog", building_guest_guide: "buildingGuestGuide", checkin_arrivals: "checkinArrivals", checkin_devices: "checkinDevices", checkin_settings: "checkinSettings", checkin_stay: "checkinStay", ringing_staff_calls: "ringingStaffCalls" };

let calls: [string, ...unknown[]][] = [];
beforeEach(() => void (calls = []));
afterEach(() => vi.restoreAllMocks());
type Out = { data: Record<string, unknown>; error?: string; evidence: { href: string; kind: string; label: string; params?: Record<string, string> }[]; ok: boolean };
const run = async (name: string, input: Record<string, unknown> = INPUT[name] ?? {}, context: unknown = ctx(), over: Record<string, unknown> = {}) => {
  const loaders = Object.fromEntries(Object.entries({ ...BASE, ...over }).map(([key, value]) => [key, async (...args: unknown[]) => (calls.push([key, ...args]), value)]));
  return (await runYuraTool(name, input, context as never, loaders as never, TOOLS)) as unknown as Out;
};

describe("도구 × 역할 — 읽기 전에 판정한다", () => {
  const D = "admin";
  const M = "mobile";
  const CALL = ["ringing_staff_calls"];
  const rows: [string, unknown, string[]][] = [
    ["어드민 · 대시보드", ctx("admin", D), NAMES],
    ["어드민 · 모바일", ctx("admin", M), ["activity_log", ...CALL]],
    ["매니저 · 대시보드", ctx("manager", D), ["building_guest_guide", "checkin_arrivals", "checkin_stay", ...CALL]],
    ["매니저 · 모바일", ctx("manager", M), CALL],
    ["스태프 · 대시보드", ctx("staff", D), []],
    ["스태프 · 모바일", ctx("staff", M), []],
    ["지원 보기", ctx("admin", D, { supportMode: { organizationId: ORG } }), []],
    ["회사 없음", ctx("admin", D, { organization: { id: "" } }), []],
    ["관리자 웹 접근이 빠진 어드민 · 대시보드", ctx("admin", D, { capabilities: computeCapabilities("admin").filter((key) => key !== "admin_web.access") }), CALL],
    ["관리자 웹 접근이 빠진 어드민 · 모바일", ctx("admin", M, { capabilities: computeCapabilities("admin").filter((key) => key !== "admin_web.access") }), ["activity_log", ...CALL]],
  ];
  it("도구 일곱", () => expect(TOOLS.map((tool) => tool.name)).toEqual(NAMES));
  for (const [label, context, allowed] of rows) {
    it(label, async () => {
      for (const name of NAMES) {
        calls = [];
        const result = await run(name, undefined, context);
        expect(result.ok ? "ok" : result.error, name).toBe(allowed.includes(name) ? "ok" : "no_permission");
        expect(calls.length, name).toBe(allowed.includes(name) ? 1 : 0);
      }
    });
  }
  it("로더가 DB 에서 막으면 그대로 막힌다", async () => {
    for (const name of NAMES) expect(await run(name, undefined, ctx(), { [LOADER[name]!]: { error: "no_permission", ok: false } }), name).toEqual({ error: "no_permission", ok: false });
  });
});

describe("입력", () => {
  it("모르는 열쇠를 조용히 무시하지 않는다", async () => {
    for (const name of NAMES) expect((await run(name, { ...INPUT[name], organizationId: ORG })).error, name).toBe("invalid_input");
    expect(calls).toEqual([]);
  });
  it("활동 로그 — 잘못된 값은 읽기 전에 거절", async () => {
    const bad = [{ feature: "secret" }, { result: "ok" }, { who: "all" }, { from: "2026-02-30" }, { reservationId: "HM1" }, { feature: "orders", reservationId: ID }, { person: "" }, { search: "가".repeat(81) }, { person: "민수", who: "system" }, { search: 3 }];
    for (const input of bad) expect((await run("activity_log", input)).error, JSON.stringify(input)).toBe("invalid_input");
    expect(calls).toEqual([]);
    await run("activity_log", { feature: "sales_calendar", from: "2026-12-01", person: " 민수 ", search: "101", to: "2026-12-28" });
    expect(calls[0]!.slice(2)).toEqual(["admin", { feature: "sales_calendar", from: "2026-12-01", person: "민수", search: "101", to: "2026-12-28" }]);
  });
  it("체크인 — 날짜 · 번호", async () => {
    expect((await run("checkin_arrivals", { date: "2026-13-01" })).error).toBe("invalid_input");
    expect((await run("checkin_stay", { stayId: "1" })).error).toBe("invalid_input");
    expect((await run("checkin_stay", {})).error).toBe("invalid_input");
    expect((await run("checkin_arrivals", { date: "2027-03-01" })).ok).toBe(true);
  });
});

describe("결과 · 근거", () => {
  it("근거는 물은 쪽 화면으로만 — 모바일에 화면이 없으면 링크가 없다", async () => {
    const link = async (name: string, context: unknown = ctx()) => (await run(name, undefined, context)).evidence.map((item) => item.href);
    expect(await link("activity_log")).toEqual(["/admin/activity-log"]);
    expect(await link("activity_log", ctx("admin", "mobile"))).toEqual(["/mobile/activity-log"]);
    expect(await link("building_guest_guide")).toEqual(["/admin/calendar"]);
    expect(await link("checkin_devices")).toEqual(["/admin/checkin/devices"]);
    expect(await link("checkin_settings")).toEqual(["/admin/checkin/settings"]);
    expect(await link("ringing_staff_calls")).toEqual(["/admin/checkin"]);
    expect(await link("ringing_staff_calls", ctx("admin", "mobile"))).toEqual([]);
    for (const name of NAMES) {
      const { evidence } = await run(name);
      expect(normalizeYuraEvidence(evidence as never)?.length ?? 0, name).toBe(evidence.length);
      for (const item of evidence) expect(YURA_CHAT_EVIDENCE_KINDS).toContain(item.kind);
      expect(YURA_CHAT_TOOL_NAMES).toContain(name);
    }
  });
  it("활동 로그 — 잘림 · 옛 이름 · 가린 값 · 없음을 알린다", async () => {
    const note = async (over: Record<string, unknown>, input = {}) => String((await run("activity_log", input, ctx(), { activityLog: log(over) })).data.note ?? "");
    expect(await note({})).toBe("");
    expect(await note({ moreExist: true })).toContain("at least");
    expect(await note({ personFromOldName: true })).toContain("No current staff member");
    expect(await note({ entries: [] })).toContain("does not prove nobody did it");
    expect(await note({ entries: [entry({ changes: [{ field: "금액", valueHidden: true }] })] })).toContain("never guess");
    expect((await run("activity_log", {}, ctx(), { activityLog: { ok: true, people: ["김민수", "박민수"], state: "person_unclear" } })).data).toMatchObject({ people: ["김민수", "박민수"], personUnclear: true });
    expect((await run("activity_log", { reservationId: ID }, ctx(), { activityLog: { ok: true, state: "reservation_not_found" } })).error).toBe("not_found");
  });
  it("체크인 — 준비 전 · 안 쓰는 회사는 실패도 0건도 아니다", async () => {
    for (const name of NAMES.slice(2)) {
      const result = await run(name, undefined, ctx(), { [LOADER[name]!]: { ok: true, state: "not_ready" } });
      expect(result, name).toMatchObject({ data: { notReady: true }, evidence: [], ok: true });
    }
    const unused = await run("checkin_arrivals", {}, ctx(), { checkinArrivals: arrivals({ arrivals: [], neverUsed: true }) });
    expect(unused.data).toMatchObject({ notUsed: true });
    expect(unused.data).not.toHaveProperty("summary");
  });
  it("건물 안내 — 가린 칸이 있으면 화면에서 보라고 알리고, 건물을 안 고르면 목록", async () => {
    const { data } = await run("building_guest_guide");
    expect(data.hiddenNote).toContain("Never guess");
    expect(data.material).toEqual([{ language: "ko", partlyHidden: true, section: "directions", text: "역에서 5분 […]" }]);
    const list = await run("building_guest_guide", {}, ctx(), { buildingGuestGuide: { notFound: false, ok: true, properties: ["가", "나"], propertiesOmitted: 0, property: null } });
    expect(list).toMatchObject({ data: { chooseProperty: true, properties: ["가", "나"] }, evidence: [] });
  });
});

describe("바뀐 값 — 허용 목록", () => {
  const may = { guest: true, money: true };
  const row = (feature: string, action = "x.y") => ({ action, feature }) as never;
  it("금액 · 연락처 · 글 · 모르는 칸은 값을 주지 않는다", () => {
    for (const field of ["amount", "bank_account", "guest_email", "guest_phone", "notes", "phone_number", "password", "link", "directive", "destinations", "automation_settings", "brand_new_field", "birth_date", "gender"])
      expect(activityFieldShown(field, row("reservations"), may), field).toBe(false);
  });
  it("가격은 판매 기능의 줄에서 볼 수 있는 사람에게만, 손님 이름은 손님 권한", () => {
    expect(activityFieldShown("price", row("sales_calendar"), may)).toBe(true);
    expect(activityFieldShown("price", row("orders"), may)).toBe(false);
    expect(activityFieldShown("price", row("reservations"), { ...may, money: false })).toBe(false);
    expect(activityFieldShown("guest_name", row("reservations"), { ...may, guest: false })).toBe(false);
  });
  it("급여 · 시급 · 수당 · 교통비 줄은 어떤 칸도 값을 주지 않는다", () => {
    for (const [feature, action] of [["wages", "x.y"], ["payroll", "x.y"], ["wages", "hourly_rate_update"], ["payroll", "payroll_member_setting_update"], ["attendance", "attendance_allowance_created"], ["attendance", "attendance_transport_item_update"], ["other", "org_payroll_settings_update"], ["other", "employment_type_change"]] as const) {
      expect(isPayRow(row(feature, action)), `${feature} ${action}`).toBe(true);
      for (const field of ["price", "status", "name", "title", "enabled"]) expect(activityFieldShown(field, row(feature, action), may), `${action} ${field}`).toBe(false);
    }
    expect(activityFieldShown("clock_in", row("attendance", "attendance_review"), may)).toBe(true);
  });
});

describe("묶음 고르기", () => {
  const pick = (question: string, surface: Surface = "admin", tier: Tier = "admin") => pickYuraBundles({ context: null, question }, loadableYuraBundles({ levels: LEVELS, session: ctx(tier, surface).session, surface } as never), new Set());
  const questions: [string, string][] = [
    ["누가 이 예약 가격 바꿨어?", "activity_log"], ["어제 민수가 뭐 했어?", "activity_log"], ["자동화 설정 누가 바꿨어?", "activity_log"], ["활동 로그 보여줘", "activity_log"], ["이 예약 누가 취소했어?", "activity_log"],
    ["Who changed the price of this booking?", "activity_log"], ["What did Minsu do yesterday?", "activity_log"], ["Who turned off the automation?", "activity_log"],
    ["この予約の料金は誰が変更した？", "activity_log"], ["自動化の設定を誰が変えた？", "activity_log"], ["昨日ミンスさんは何をした？", "activity_log"],
    ["이 건물 오시는 길 알려줘", "building_guide"], ["주차 안내 뭐라고 돼 있어?", "building_guide"], ["How to get to the building?", "building_guide"], ["駐車場の案内はどうなってる？", "building_guide"],
    ["셀프 체크인 현황 알려줘", "checkin"], ["체크인 태블릿 연결 끊겼어?", "checkin"], ["키오스크 연결 끊겼어", "checkin"], ["Is the check-in tablet connected?", "checkin"], ["セルフチェックインの状況は？", "checkin"],
    ["지금 직원 호출 있어?", "checkin_calls"], ["Is any staff call ringing?", "checkin_calls"], ["スタッフ呼び出しは来てる？", "checkin_calls"],
    // 화면 이름 · 사이에 말이 끼는 물음(독립 검사)
    ...["활동 이력 보여줘", "누가 이 예약 가격을 바꿨어?", "누가 방 막았어?", "누가 예약 옮겼어?", "누가 메모 지웠어?", "누가 건물 정보 고쳤어?", "누가 최소 숙박 바꿨어?", "고객 예약 바꾼 사람 누구야?", "어제 누가 로그인했어?", "최근 로그인 기록 보여줘", "이 예약 변경 이력 보여줘", "操作履歴を見せて", "誰が料金を変えた？", "料金を変更したのは誰", "昨日誰がログインした？", "Show the activity log", "Who logged in yesterday?", "who moved this booking?", "who blocked room 101?", "Who deleted the task?"].map((question): [string, string] => [question, "activity_log"]),
    ...["태블릿 배터리 얼마야?", "태블릿 연결됐어?", "여권 안 낸 손님 있어?", "직원 확인 필요한 손님 있어?", "아직 체크인 안 한 팀 있어?", "タブレットの接続は？", "パスポート未提出のゲスト", "tablet battery", "Any guests without passport photos?"].map((question): [string, string] => [question, "checkin"]),
    ...["신주쿠 건물 가는 방법", "쓰레기 어떻게 버려?", "ゴミの出し方", "How do I get to the house?"].map((question): [string, string] => [question, "building_guide"]),
    ["スタッフコール来てる？", "checkin_calls"],
  ];
  it.each(questions)("%s → %s", (question, key) => expect(pick(question)).toContain(key));
  it("모바일에서도 활동 로그와 호출은 고르고, 화면이 없는 것은 고르지 않는다", () => {
    expect(pick("누가 가격 바꿨어?", "mobile")).toContain("activity_log");
    expect(pick("지금 직원 호출 있어?", "mobile")).toContain("checkin_calls");
    expect(pick("셀프 체크인 현황 알려줘", "mobile")).not.toContain("checkin");
    expect(pick("누가 가격 바꿨어?", "admin", "manager")).not.toContain("activity_log");
  });
  it("남의 묶음 물음을 뺏지 않는다", () => {
    const others: [string, string][] = [
      ["오늘 체크인 몇 건이야?", ""], ["How many check-ins today?", ""], ["今日のチェックインは何件？", ""], ["내일 체크아웃 명단", ""],
      ["가격 바꾼 기록 보여줘", "sales_calendar"], ["오늘 청소 명단", "cleaning"], ["내일 누가 출근해?", ""], ["누가 청소해?", ""], ["오늘 뭐 해?", ""],
      ["손님이 뭐 했어?", ""], ["공지 누가 읽었어?", "announcement_reads"], ["짐 두고 간 손님 있어?", "lost_found"], ["손님한테 주차 안내 메시지 보냈어?", "guest_messages"],
      ["블로그 링크", ""], ["로그인이 안 돼", ""], ["자동 응답 켜져 있어?", "auto_reply"], ["웹훅 실패했어?", "integrations"], ["쓰레기봉투 주문했어?", "orders"], ["AI 이번 달 얼마나 썼어?", "ai_settings"],
      ["What did we earn last month?", ""], ["What did the guest ask?", ""], ["今日何をしたらいい？", "my_day"], ["쓰레기 안 치웠다는 신고 있어?", ""], ["ゴミ袋注文した？", "orders"], ["Trash pickup order", ""], ["누가 지각했어?", "attendance_roster"], ["누가 연차 승인했어?", "leave_transport_admin"], ["누가 이 메시지 보냈어?", "guest_messages"], ["誰が掃除した？", "cleaning"], ["Who cleaned room 101?", "cleaning"], ["기기 연결 끊겼어?", "integrations"],
    ];
    for (const [question, expected] of others) {
      const picked = pick(question);
      expect(picked.filter((key) => NEW_KEYS.includes(key)), question).toEqual([]);
      if (expected) expect(picked, question).toContain(expected);
    }
  });
  it("먼저 있던 묶음을 밀어내지 않는다 — 새 묶음이 없을 때 고르던 것은 그대로 고른다", () => {
    const loadable = loadableYuraBundles({ levels: LEVELS, session: ctx().session, surface: "admin" } as never);
    const before = loadable.filter((bundle) => !NEW_KEYS.includes(bundle.key));
    const mixed = ["누가 청소 배정 바꿨어?", "누가 최소 숙박 바꿨어?", "누가 자동 응답 껐어?", "분실물 누가 등록했어?", "누가 출근 기록 고쳤어?", "誰が予約を移動した？", "who assigned the cleaning?", "주차 문의한 손님 있어?", "키오스크 고장 신고 있어?", "荷物の忘れ物ある？", "parking available?", "Any parking complaints?", "변경 이력에서 가격만 보여줘", "손님한테 누가 답장했어?"];
    for (const question of mixed) expect(pickYuraBundles({ context: null, question }, loadable, new Set()), question).toEqual(expect.arrayContaining(pickYuraBundles({ context: null, question }, before, new Set()).slice(0, 1)));
  });
  it("바꾼 사람을 묻는 꼴이 분명하면 자리 두 개가 먼저 차도 둘째 자리에 싣고, 첫째 자리는 그대로다", () => {
    const loadable = loadableYuraBundles({ levels: LEVELS, session: ctx().session, surface: "admin" } as never);
    const before = loadable.filter((bundle) => !NEW_KEYS.includes(bundle.key));
    for (const question of ["누가 청소 배정 바꿨어?", "방 막은 사람 누구야?", "누가 급여 확정했어?", "自動返信を誰がオフにした？", "근무표 고친 사람이 누구예요?"]) {
      const [first] = pickYuraBundles({ context: null, question }, before, new Set());
      const now = pick(question);
      expect(now, question).toContain("activity_log");
      if (first) expect(now.length === 2 && now.includes(first), question).toBe(true);
    }
    expect(pick("누가 청소 배정 바꿨어?")[0]).toMatch(/cleaning/);
  });
  it("「어떻게 가」 는 길을 물을 때만", () => {
    for (const question of ["여기 어떻게 가?", "신주쿠점 어떻게 가요", "그 건물 어떻게 가야 해?", "숙소까지 어떻게 가면 돼?", "거기 어떻게 가지?", "어떻게 갑니까"]) expect(pick(question), question).toContain("building_guide");
    for (const question of ["앱 어떻게 가입해?", "그게 어떻게 가능해?", "예약은 어떻게 가져와?", "가격 어떻게 가지고 와?", "전구 어떻게 갈아?"]) expect(pick(question), question).not.toContain("building_guide");
  });
  it("설명 상한 · 한 언어 안의 낱말이 겹치지 않는다", () => {
    for (const bundle of BUNDLES) {
      expect(JSON.stringify(bundle.tools.map((tool) => [tool.name, tool.description, tool.input_schema])).length, bundle.key).toBeLessThan(4000);
      for (const words of Object.values(bundle.keywords)) for (const a of words) for (const b of words) if (a !== b) expect(a.includes(b), `${a} ⊃ ${b}`).toBe(false);
    }
  });
});
