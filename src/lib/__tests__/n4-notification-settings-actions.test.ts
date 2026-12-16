// N4 알림 설정 액션 — 큰 선택 저장 · 회사 표 한 번에 저장 · 잠금은 어드민만 · 회사 잠금이 개인 끄기를 막음.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; op: string; payload?: unknown; filters: Array<[string, string, unknown]> };
const state: {
  session: unknown;
  calls: Call[];
  rpcCalls: Array<{ fn: string; args: unknown }>;
  results: Record<string, { data: unknown; error: unknown }>;
} = { session: null, calls: [], rpcCalls: [], results: {} };

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  state.calls.push(call);
  const chain: Record<string, unknown> = {};
  const self = new Proxy(chain, {
    get(_t, prop: string) {
      if (prop === "then") {
        const r = state.results[`${table}:${call.op}`] ?? { data: null, error: null };
        return (resolve: (v: unknown) => void) => resolve(r);
      }
      return (...args: unknown[]) => {
        if (["insert", "upsert", "update", "delete"].includes(prop)) {
          call.op = prop;
          call.payload = args[0];
        } else if (["eq", "in", "is", "contains", "filter"].includes(prop)) {
          call.filters.push([prop, String(args[0]), args[1]]);
        }
        return self;
      };
    },
  });
  return self;
}

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id.length > 0,
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (t: string) => builder(t) }),
}));

import {
  saveNotificationCompanySettings,
  saveNotificationDeliveryStyle,
  saveNotificationPreference,
  saveNotificationQuietHours,
} from "@/actions/notification-settings";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

function session(tier: "admin" | "manager" | "staff", capabilities: string[] = []) {
  return { organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: tier }, capabilities, supportMode: null };
}
const upserts = () => state.calls.filter((c) => c.op === "upsert");

beforeEach(() => {
  state.session = null;
  state.calls = [];
  state.results = {};
});

describe("큰 선택 — 알림 받는 방식", () => {
  it("세션 없으면 forbidden, 모르는 값은 invalid", async () => {
    expect(await saveNotificationDeliveryStyle({ style: "all" })).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = session("staff");
    expect(await saveNotificationDeliveryStyle({ style: "loud" as never })).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls).toEqual([]);
  });

  it("본인 '*' 줄에 delivery_style 을 쓰고 예전 push_outside_duty 는 지운다(null = 단계 기본으로)", async () => {
    state.session = session("staff");
    expect(await saveNotificationDeliveryStyle({ style: "on_duty" })).toEqual({ ok: true });
    expect(await saveNotificationDeliveryStyle({ style: null })).toEqual({ ok: true });
    const [a, b] = upserts();
    expect(a!.payload).toMatchObject({ organization_id: ORG, user_id: USER, event_key: "*", delivery_style: "on_duty" });
    // 예전 push_outside_duty=true 가 남으면 「추천(null)」이 important 로 읽힌다 → 방식을 저장할 때 같이 지운다.
    expect(b!.payload).toMatchObject({ delivery_style: null, push_outside_duty: null });
    expect(a!.payload).toMatchObject({ push_outside_duty: null });
    expect(a!.payload).not.toHaveProperty("quiet_start");
  });

  it("조용한 시간: pushOutsideDuty 를 안 보내면 그 칸을 건드리지 않는다", async () => {
    state.session = session("staff");
    expect(await saveNotificationQuietHours({ quietStart: "22:00", quietEnd: "07:00" })).toEqual({ ok: true });
    expect(upserts()[0]!.payload).not.toHaveProperty("push_outside_duty");
  });
});

describe("개인 사건별 — 회사 잠금이 카탈로그보다 먼저", () => {
  it("회사가 잠근 사건은 끌 수 없다(locked)", async () => {
    state.session = session("admin");
    state.results["notification_org_settings:select"] = { data: { locked: true }, error: null };
    expect(await saveNotificationPreference({ eventKey: "bug_report.created", mode: "off" })).toEqual({ ok: false, errorKey: "locked" });
    expect(upserts()).toEqual([]);
  });

  it("회사가 잠금을 푼 사건은 끌 수 있다", async () => {
    state.session = session("admin");
    state.results["notification_org_settings:select"] = { data: { locked: false }, error: null };
    expect(await saveNotificationPreference({ eventKey: "payroll.approval_overdue", mode: "off" })).toEqual({ ok: true });
  });

  it("손님 알림 · ★ 급한 알림은 개인 「아침에 한 번에」 불가", async () => {
    state.session = session("admin");
    expect(await saveNotificationPreference({ eventKey: "guest_message.new", mode: "digest" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationPreference({ eventKey: "guest_message.stalled", mode: "digest" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationPreference({ eventKey: "guest_message.new", mode: "off" })).toEqual({ ok: true });
  });
});

describe("회사 저장 — 넘기는 분 두 칸 · 요약 · 잠금은 어드민만", () => {
  it("잠금 바꾸기는 어드민 단계만(자동화 관리가 있어도)", async () => {
    state.session = session("manager", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", locked: true }] })).toEqual({ ok: false, errorKey: "forbidden" });
  });

  it("넘기는 분은 ★ 급함만 · 요약은 ★ 급함 · 잠금이 아닐 때만", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", escalationMinutesFinal: 10 }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "guest_message.stalled", urgency: "digest" }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "guest_message.stalled", escalationMinutes: 3, escalationMinutesFinal: 8 }] })).toEqual({ ok: true });
    expect(upserts()[0]!.payload).toMatchObject({ escalation_minutes: 3, escalation_minutes_final: 8 });
  });
});

describe("회사 표 한 번에 저장", () => {
  it("자동화 관리가 없으면 forbidden · 아무것도 안 씀", async () => {
    state.session = session("manager");
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", urgency: "urgent" }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("빈 요청 · 모르는 키 · 3순위 · 겹친 키는 invalid", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({})).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "nope.nope" }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "attendance.clock_in" }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(
      await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", urgency: "normal" }], reset: ["bug_report.created"] }),
    ).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls).toEqual([]);
  });

  it("「얼마나 급한가요」 → channels · digest, 추천과 같으면 null", async () => {
    state.session = session("admin", ["automation.manage"]);
    const res = await saveNotificationCompanySettings({
      events: [
        { eventKey: "bug_report.created", urgency: "urgent" },
        { eventKey: "leave.requested", urgency: "digest" },
        { eventKey: "guest_message.new", urgency: "urgent" },
      ],
    });
    expect(res).toEqual({ ok: true });
    const rows = upserts().map((c) => c.payload as Record<string, unknown>);
    expect(rows[0]).toMatchObject({ organization_id: ORG, event_key: "bug_report.created", channels: ["in_app", "push"], digest: null, updated_by: USER });
    expect(rows[1]).toMatchObject({ event_key: "leave.requested", channels: null, digest: true });
    expect(rows[2]).toMatchObject({ event_key: "guest_message.new", channels: null, digest: null });
  });

  it("★ 급한 알림 · 잠긴 알림은 「아침에 한 번에」 불가 → 아무것도 안 씀", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(
      await saveNotificationCompanySettings({
        events: [
          { eventKey: "bug_report.created", urgency: "urgent" },
          { eventKey: "maintenance.urgent", urgency: "digest" },
        ],
      }),
    ).toEqual({ ok: false, errorKey: "invalid" });
    expect(upserts()).toEqual([]);
    state.results["notification_org_settings:select"] = { data: [{ event_key: "bug_report.created", locked: true }], error: null };
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", urgency: "digest" }] })).toEqual({
      ok: false,
      errorKey: "invalid",
    });
  });

  it("잠금 · 잠긴 알림 끄기 · 잠금 알림 되돌리기는 어드민만", async () => {
    state.session = session("manager", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", locked: true }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "maintenance.urgent", enabled: false }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationCompanySettings({ reset: ["maintenance.urgent"] })).toEqual({ ok: false, errorKey: "forbidden" });
    // 회사가 잠근 알림(카탈로그는 안 잠김)을 되돌리는 일도 어드민만 — 회사 줄 잠금을 읽어 판정.
    state.results["notification_org_settings:select"] = { data: [{ event_key: "bug_report.created", locked: true }], error: null };
    expect(await saveNotificationCompanySettings({ reset: ["bug_report.created"] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls.some((c) => c.op === "delete")).toBe(false);
    // 회사가 잠금을 푼 카탈로그 잠금 알림은 매니저도 되돌릴 수 있다.
    state.results["notification_org_settings:select"] = { data: [{ event_key: "maintenance.urgent", locked: false }], error: null };
    expect(await saveNotificationCompanySettings({ reset: ["maintenance.urgent"] })).toEqual({ ok: true });
    state.calls = [];
    state.results["notification_org_settings:select"] = { data: [], error: null };
    expect(upserts()).toEqual([]);
    // 잠기지 않은 알림 끄기는 자동화 관리면 된다.
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", enabled: false }] })).toEqual({ ok: true });
  });

  it("어드민 잠금: 카탈로그 기본과 같으면 null, 다르면 값", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(
      await saveNotificationCompanySettings({
        events: [
          { eventKey: "maintenance.urgent", locked: true },
          { eventKey: "payroll.approval_overdue", locked: false },
          { eventKey: "bug_report.created", locked: true, enabled: true },
        ],
      }),
    ).toEqual({ ok: true });
    const rows = upserts().map((c) => c.payload as Record<string, unknown>);
    expect(rows[0]).toMatchObject({ locked: null });
    expect(rows[1]).toMatchObject({ locked: false });
    expect(rows[2]).toMatchObject({ locked: true, enabled: null });
    expect(rows[0]).not.toHaveProperty("channels");
  });

  it("추천으로 되돌리기 = 세션 회사의 그 줄 지우기", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ reset: ["bug_report.created", "leave.requested"] })).toEqual({ ok: true });
    const del = state.calls.find((c) => c.op === "delete")!;
    expect(del.table).toBe("notification_org_settings");
    expect(del.filters).toContainEqual(["eq", "organization_id", ORG]);
    expect(del.filters).toContainEqual(["in", "event_key", ["bug_report.created", "leave.requested"]]);
  });

  it("공통 설정: 근무 시간 둘 다 · 아침 요약 시각은 summary.morning 줄", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ wide: { workDayStart: "09:00" } })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ wide: { morningSummaryTime: "7:00" } })).toEqual({ ok: false, errorKey: "invalid" });
    expect(
      await saveNotificationCompanySettings({ wide: { offHoursUrgent: "push", workDayStart: "08:30", workDayEnd: "17:30", morningSummaryTime: "07:30" } }),
    ).toEqual({ ok: true });
    const rows = upserts().map((c) => c.payload as Record<string, unknown>);
    expect(rows).toContainEqual(expect.objectContaining({ event_key: "*", off_hours_urgent: "push", work_day_start: "08:30", work_day_end: "17:30" }));
    expect(rows).toContainEqual(expect.objectContaining({ event_key: "summary.morning", reference_time: "07:30" }));
  });

  it("넘기는 분은 1~1440 · ★ 급함만, 기준 시각은 HH:MM", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "guest_message.stalled", escalationMinutes: 0 }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "leave.requested", escalationMinutes: 5 }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "attendance.missing_clock_out", referenceTime: "18:3" }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "attendance.missing_clock_out", referenceTime: "19:00" }] })).toEqual({ ok: true });
  });
});
