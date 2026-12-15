// 알림 설정 공용 액션(src/actions/notification-settings.ts) — 권한 · 회사 범위 · 따라가기 등록 판정 · 급한 알림 확인.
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
  getSupabaseServiceClient: () => ({
    from: (t: string) => builder(t),
    rpc: async (fn: string, args: unknown) => {
      state.rpcCalls.push({ fn, args });
      return state.results[`rpc:${fn}`] ?? { data: true, error: null };
    },
  }),
}));

import {
  acknowledgeNotificationIncident,
  followNotificationTarget,
  saveNotificationCompanySettings,
  saveNotificationOrgWideSettings,
  saveNotificationPreference,
  saveNotificationQuietHours,
  unfollowNotificationTarget,
} from "@/actions/notification-settings";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const BUILDING = "33333333-3333-4333-8333-333333333333";

function session(tier: "admin" | "manager" | "staff", capabilities: string[] = []) {
  return { organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: tier }, capabilities, supportMode: null };
}

beforeEach(() => {
  state.session = null;
  state.calls = [];
  state.rpcCalls = [];
  state.results = {};
});

describe("세션 없음 · 지원 보기 → forbidden (redirect 없음)", () => {
  it("모든 액션이 forbidden 을 돌려준다", async () => {
    expect(await saveNotificationPreference({ eventKey: "bug_report.created", mode: "off" })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await followNotificationTarget({ targetType: "building", targetId: BUILDING, eventKey: null })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await acknowledgeNotificationIncident("x:1")).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = { ...session("admin", ["automation.manage"]), supportMode: { organizationId: ORG } };
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", enabled: false }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });
});

describe("개인 설정", () => {
  it("모르는 사건 키는 invalid", async () => {
    state.session = session("staff");
    expect(await saveNotificationPreference({ eventKey: "nope.nope", mode: "off" })).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("잠금 사건은 개인이 끌 수 없다(locked)", async () => {
    state.session = session("admin");
    const lockedKey = (await import("@/lib/notifications/catalog")).LOCKED_EVENT_KEYS[0]!;
    expect(await saveNotificationPreference({ eventKey: lockedKey, mode: "off" })).toEqual({ ok: false, errorKey: "locked" });
  });

  it("저장은 세션의 회사 · 본인 줄로만", async () => {
    state.session = session("staff");
    expect(await saveNotificationPreference({ eventKey: "bug_report.created", mode: "digest", push: false })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.table).toBe("notification_preferences");
    expect(up.payload).toMatchObject({ organization_id: ORG, user_id: USER, event_key: "bug_report.created", mode: "digest", push: false });
  });

  it("조용한 시간은 HH:MM 이 아니면 invalid, 맞으면 '*' 줄", async () => {
    state.session = session("staff");
    expect(await saveNotificationQuietHours({ quietStart: "25:00", quietEnd: "07:00", pushOutsideDuty: null })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationQuietHours({ quietStart: "22:00", quietEnd: "22:00", pushOutsideDuty: null })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationQuietHours({ quietStart: "22:00", quietEnd: "07:00", pushOutsideDuty: true })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.payload).toMatchObject({ organization_id: ORG, user_id: USER, event_key: "*", quiet_start: "22:00", quiet_end: "07:00", push_outside_duty: true });
  });
});

describe("따라가기 — 등록할 때도 볼 권한(24a §3-3)", () => {
  it("스태프는 사람(출근)을 따라갈 수 없다", async () => {
    state.session = session("staff");
    expect(await followNotificationTarget({ targetType: "person", targetId: USER, eventKey: "attendance.clock_in" })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("대상이 이 회사 것이 아니면 not_found", async () => {
    state.session = session("admin");
    state.results["buildings:select"] = { data: null, error: null };
    expect(await followNotificationTarget({ targetType: "building", targetId: BUILDING, eventKey: null })).toEqual({ ok: false, errorKey: "not_found" });
    const read = state.calls.find((c) => c.table === "buildings")!;
    expect(read.filters).toContainEqual(["eq", "organization_id", ORG]);
  });

  it("맞으면 본인 줄로 넣고, 이미 있으면(23505) 그대로 ok", async () => {
    state.session = session("admin");
    state.results["buildings:select"] = { data: { id: BUILDING }, error: null };
    state.results["notification_follows:insert"] = { data: null, error: { code: "23505" } };
    expect(await followNotificationTarget({ targetType: "building", targetId: BUILDING, eventKey: null })).toEqual({ ok: true });
    const ins = state.calls.find((c) => c.op === "insert")!;
    expect(ins.payload).toMatchObject({ organization_id: ORG, user_id: USER, target_type: "building", target_id: BUILDING, event_key: null });
  });

  it("그만 따라가기는 본인 · 회사 줄만 지운다", async () => {
    state.session = session("staff");
    expect(await unfollowNotificationTarget("44444444-4444-4444-8444-444444444444")).toEqual({ ok: true });
    const del = state.calls.find((c) => c.op === "delete")!;
    expect(del.filters).toEqual(
      expect.arrayContaining([["eq", "organization_id", ORG], ["eq", "user_id", USER]]),
    );
  });
});

describe("회사 설정 — automation.manage 만", () => {
  it("권한 없으면 forbidden", async () => {
    state.session = session("staff");
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", enabled: false }] })).toEqual({ ok: false, errorKey: "forbidden" });
  });

  it("권한 있으면 회사 줄 upsert(updated_by = 본인)", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", enabled: false, urgency: "normal" }] })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.payload).toMatchObject({ organization_id: ORG, event_key: "bug_report.created", enabled: false, updated_by: USER });
  });

  it("모르는 급함 · 범위 밖 넘기는 분은 invalid", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", urgency: "fax" as never }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "guest_message.stalled", escalationMinutes: 0 }] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "guest_message.stalled", escalationMinutes: 1441 }] })).toEqual({ ok: false, errorKey: "invalid" });
  });
});

describe("M2 — 보낸 칸만 바꾼다(안 보낸 칸을 null 로 덮지 않음)", () => {
  it("개인 설정: push 만 보내면 mode 칸이 없다 · 명시한 null 은 지운다", async () => {
    state.session = session("staff");
    expect(await saveNotificationPreference({ eventKey: "bug_report.created", push: true })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!.payload as Record<string, unknown>;
    expect(up.push).toBe(true);
    expect("mode" in up).toBe(false);
    state.calls = [];
    expect(await saveNotificationPreference({ eventKey: "bug_report.created", mode: null })).toEqual({ ok: true });
    const up2 = state.calls.find((c) => c.op === "upsert")!.payload as Record<string, unknown>;
    expect(up2.mode).toBeNull();
    expect("push" in up2).toBe(false);
  });

  it("회사 설정: enabled 만 보내면 잠금 · 채널 · 넘기는 분 · 기준 시각 칸이 없다", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationCompanySettings({ events: [{ eventKey: "bug_report.created", enabled: false }] })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!.payload as Record<string, unknown>;
    expect(up.enabled).toBe(false);
    for (const k of ["locked", "channels", "escalation_minutes", "reference_time"]) expect(k in up).toBe(false);
  });
});

describe("M3 — 회사 전체('*') 설정: 근무 외 급한 알림 · 근무 시간 창", () => {
  it("automation.manage 없으면 forbidden", async () => {
    state.session = session("manager");
    expect(await saveNotificationOrgWideSettings({ offHoursUrgent: "push" })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("시각은 HH:MM · 둘 다 또는 둘 다 비움 · 서로 달라야", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationOrgWideSettings({ workDayStart: "08:00" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationOrgWideSettings({ workDayStart: "8:00", workDayEnd: "18:00" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationOrgWideSettings({ workDayStart: "09:00", workDayEnd: "09:00" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationOrgWideSettings({ workDayStart: "09:00", workDayEnd: null })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationOrgWideSettings({ offHoursUrgent: "loud" as never })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationOrgWideSettings({})).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls).toEqual([]);
  });

  it("맞으면 세션 회사의 '*' 줄에 보낸 칸만", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationOrgWideSettings({ workDayStart: "08:30", workDayEnd: "19:00" })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.table).toBe("notification_org_settings");
    const p = up.payload as Record<string, unknown>;
    expect(p).toMatchObject({ organization_id: ORG, event_key: "*", work_day_start: "08:30", work_day_end: "19:00", updated_by: USER });
    expect("off_hours_urgent" in p).toBe(false);
    state.calls = [];
    expect(await saveNotificationOrgWideSettings({ offHoursUrgent: null, workDayStart: null, workDayEnd: null })).toEqual({ ok: true });
    expect(state.calls.find((c) => c.op === "upsert")!.payload).toMatchObject({ off_hours_urgent: null, work_day_start: null, work_day_end: null });
  });
});

describe("급한 알림 확인 — 이 회사 사건 · 내가 받은 알림일 때만", () => {
  it("내가 받은 알림이 없으면 forbidden, RPC 안 부름", async () => {
    state.session = session("staff");
    state.results["notification_acks:select"] = { data: { id: "inc-1" }, error: null };
    state.results["notifications:select"] = { data: [], error: null };
    expect(await acknowledgeNotificationIncident("k:1")).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.rpcCalls).toEqual([]);
  });

  it("받은 알림이 있으면 notification_ack 을 본인 id 로", async () => {
    state.session = session("staff");
    state.results["notification_acks:select"] = { data: { id: "inc-1" }, error: null };
    state.results["notifications:select"] = { data: [{ id: "n1" }], error: null };
    expect(await acknowledgeNotificationIncident("k:1")).toEqual({ ok: true, acknowledged: true });
    expect(state.rpcCalls).toEqual([
      { fn: "notification_ack", args: { p_organization_id: ORG, p_incident_key: "k:1", p_user_id: USER } },
    ]);
    const acks = state.calls.find((c) => c.table === "notification_acks")!;
    expect(acks.filters).toContainEqual(["eq", "organization_id", ORG]);
    // M5 — 열린 사건(확인 전)만, 받은 알림은 그 사건 id 로.
    expect(acks.filters).toContainEqual(["is", "acked_at", null]);
    const received = state.calls.find((c) => c.table === "notifications")!;
    expect(received.filters).toContainEqual(["eq", "payload->>incidentId", "inc-1"]);
  });
});

describe("오류 문구 — ko · ja · en 모두", () => {
  it("errorKey 마다 세 언어 문구가 있고 서로 다르다", async () => {
    const { dictionaries } = await import("@/lib/i18n");
    for (const key of ["forbidden", "invalid", "locked", "not_found", "failed"] as const) {
      const texts = (["ko", "ja", "en"] as const).map((l) => dictionaries[l].mobile.notifications.settingsErrors[key]);
      expect(texts.every((t) => typeof t === "string" && t.length > 0)).toBe(true);
      expect(new Set(texts).size).toBe(3);
    }
  });
});
