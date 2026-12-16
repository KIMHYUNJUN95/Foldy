// 근무 외 직원 호출 받는 사람(2026-12-16) — 판정(순수 함수) · 저장 액션 권한 · i18n 키 · 마이그레이션 모양.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state: {
  session: unknown;
  rpcCalls: Array<{ fn: string; args: Record<string, unknown> }>;
  rpcResults: Record<string, { data: unknown; error: unknown }>;
} = { session: null, rpcCalls: [], rpcResults: {} };

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id.length > 0,
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    rpc: async (fn: string, args: Record<string, unknown>) => {
      state.rpcCalls.push({ fn, args });
      return state.rpcResults[fn] ?? { data: null, error: null };
    },
    from: () => {
      throw new Error("table access not expected");
    },
  }),
}));

import { saveNotificationOffHoursRecipients } from "@/actions/notification-settings";
import { tierCan } from "@/config/capabilities";
import { dictionaries } from "@/lib/i18n";
import { catalogEntry, NOTIFICATION_CATALOG, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";

const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(`no catalog entry ${key}`);
  return e;
};

// checkin.call 은 어드민 · 매니저 단계 키 — 스태프는 못 받는다(엔진은 단계만 본다).
const ADMIN1: RecipientMember = { userId: "admin1", tier: "admin" };
const ADMIN2: RecipientMember = { userId: "admin2", tier: "admin" };
const MGR: RecipientMember = { userId: "mgr", tier: "manager" };
const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
const MEMBERS = [ADMIN1, ADMIN2, MGR, STAFF];
const NOON = 12 * 60;
const NIGHT = 23 * 60;
const CALL = { entry: entry("checkin.staff_call") };

function ctx(over: Partial<RecipientContext> = {}): RecipientContext {
  return { members: MEMBERS, duty: { clockedIn: new Set(), scheduled: new Set() }, nowMinutes: NIGHT, ...over };
}
const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

describe("카탈로그", () => {
  it("근무 외 당번은 직원 호출 하나뿐 — 직원 확인(staff_check)은 아님", () => {
    expect(NOTIFICATION_CATALOG.filter((e) => e.offHoursOnCall).map((e) => e.key)).toEqual(["checkin.staff_call"]);
    expect(tierCan("admin", "checkin.call")).toBe(true);
    expect(tierCan("manager", "checkin.call")).toBe(true);
    expect(tierCan("staff", "checkin.call")).toBe(false);
  });
});

describe("근무 외 직원 호출 — 판정", () => {
  it("고른 사람만 푸시 받는다(offHoursUrgent 기본 digest 여도), ② 부터 · 요약 아님", () => {
    const plan = planRecipients(CALL, ctx({ offHoursRecipients: ["admin2"] }));
    expect(plan.inWorkHours).toBe(false);
    expect(ids(plan)).toEqual(["admin2"]);
    expect(plan.recipients[0]).toMatchObject({ channels: ["in_app", "push"], digest: false });
    expect(plan.urgent).toMatchObject({ step: 2, nextStep: 3 });
  });

  it("빈 목록이면 checkin.call 권한이 있는 어드민 단계 전원", () => {
    for (const list of [undefined, [] as string[]]) {
      const plan = planRecipients(CALL, ctx({ offHoursRecipients: list }));
      expect(ids(plan)).toEqual(["admin1", "admin2"]);
      for (const r of plan.recipients) expect(r.channels).toEqual(["in_app", "push"]);
    }
  });

  it("권한을 잃은 사람 · 회사를 떠난 사람은 조용히 빠진다, 아무도 안 남으면 어드민 단계", () => {
    // staff = 권한 없음(단계가 내려감), ghost = 멤버 아님(회사를 떠남)
    expect(ids(planRecipients(CALL, ctx({ offHoursRecipients: ["staff", "ghost", "mgr"] })))).toEqual(["mgr"]);
    expect(ids(planRecipients(CALL, ctx({ offHoursRecipients: ["staff", "ghost"] })))).toEqual(["admin1", "admin2"]);
    // 정지 · 운영자(제외 목록)도 빠진다
    expect(
      ids(planRecipients(CALL, ctx({ offHoursRecipients: ["admin2"], excludedUserIds: new Set(["admin2"]) }))),
    ).toEqual(["admin1"]);
  });

  it("고른 사람에게 푸시가 닿지 않으면 ③ — 기존 규칙대로 어드민 단계를 더한다", () => {
    const plan = planRecipients(CALL, ctx({ offHoursRecipients: ["admin2"], pushReachable: new Set() }));
    expect(plan.urgent?.step).toBe(3);
    expect(ids(plan)).toEqual(["admin1", "admin2"]);
  });

  it("근무 외 당번은 조용한 시간 · 잠깐 끄기를 뚫는다(잠금 알림)", () => {
    const prefs = new Map([["admin2", { quietStartMinutes: 22 * 60, quietEndMinutes: 7 * 60, mutedUntilMs: Date.now() + 3_600_000 }]]);
    const plan = planRecipients(CALL, ctx({ offHoursRecipients: ["admin2"], globalPrefs: prefs }));
    expect(plan.recipients[0]?.channels).toEqual(["in_app", "push"]);
  });

  it("근무 시간 안에서는 목록을 보지 않는다(그대로)", () => {
    const withList = planRecipients(CALL, ctx({ nowMinutes: NOON, offHoursRecipients: ["admin2"] }));
    const without = planRecipients(CALL, ctx({ nowMinutes: NOON }));
    expect(withList).toEqual(without);
    expect(withList.inWorkHours).toBe(true);
    // 출근자가 있으면 창 밖이어도 근무 시간 — 목록 무시
    const duty = { clockedIn: new Set(["admin1"]), scheduled: new Set<string>() };
    expect(planRecipients(CALL, ctx({ duty, offHoursRecipients: ["admin2"] }))).toEqual(planRecipients(CALL, ctx({ duty })));
  });

  it("다른 급한 알림(staff_check · maintenance.urgent)은 그대로 — 근무 외 기본은 요약", () => {
    for (const key of ["checkin.staff_check", "maintenance.urgent"]) {
      const e = { entry: entry(key) };
      const withList = planRecipients(e, ctx({ offHoursRecipients: ["admin2"] }));
      expect(withList).toEqual(planRecipients(e, ctx()));
      for (const r of withList.recipients) expect(r.channels).toEqual(["in_app"]);
    }
  });
});

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const PICK = "33333333-3333-4333-8333-333333333333";
const OTHER = "44444444-4444-4444-8444-444444444444";
function session(tier: "admin" | "manager" | "staff", capabilities: string[] = []) {
  return { organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: tier }, capabilities, supportMode: null };
}

describe("근무 외 받는 사람 저장 — 권한 · 검사", () => {
  beforeEach(() => {
    state.session = null;
    state.rpcCalls = [];
    state.rpcResults = {
      notification_member_candidates: {
        data: [
          { user_id: PICK, tier: "admin" },
          { user_id: OTHER, tier: "staff" },
        ],
        error: null,
      },
      notification_set_off_hours_recipients: { data: 1, error: null },
    };
  });

  it("세션 없음 · automation.manage 없음 · 지원 보기는 forbidden, 아무것도 쓰지 않음", async () => {
    expect(await saveNotificationOffHoursRecipients({ userIds: [PICK] })).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = session("manager", ["checkin.call"]);
    expect(await saveNotificationOffHoursRecipients({ userIds: [PICK] })).toEqual({ ok: false, errorKey: "forbidden" });
    state.session = { ...session("admin", ["automation.manage"]), supportMode: { readOnly: true } };
    expect((await saveNotificationOffHoursRecipients({ userIds: [PICK] })).ok).toBe(false);
    expect(state.rpcCalls).toEqual([]);
  });

  it("잘못된 입력 · 받을 수 없는 사람(권한 없음 · 다른 회사)은 invalid", async () => {
    state.session = session("admin", ["automation.manage"]);
    for (const userIds of [["not-a-uuid"], Array.from({ length: 51 }, () => PICK), [OTHER], ["55555555-5555-4555-8555-555555555555"]]) {
      expect(await saveNotificationOffHoursRecipients({ userIds })).toEqual({ ok: false, errorKey: "invalid" });
    }
    expect(await saveNotificationOffHoursRecipients({ userIds: null as unknown as string[] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.rpcCalls.some((c) => c.fn === "notification_set_off_hours_recipients")).toBe(false);
  });

  it("저장은 세션 회사 · 세션 사람으로, 중복은 한 번 · 빈 목록도 저장(= 어드민 전원)", async () => {
    state.session = session("admin", ["automation.manage"]);
    expect(await saveNotificationOffHoursRecipients({ userIds: [PICK, PICK.toUpperCase()] })).toEqual({ ok: true });
    expect(state.rpcCalls.at(-1)).toEqual({
      fn: "notification_set_off_hours_recipients",
      args: { p_organization_id: ORG, p_event_key: "checkin.staff_call", p_user_ids: [PICK], p_actor: USER },
    });
    state.rpcCalls = [];
    expect(await saveNotificationOffHoursRecipients({ userIds: [] })).toEqual({ ok: true });
    expect(state.rpcCalls.map((c) => c.fn)).toEqual(["notification_set_off_hours_recipients"]);
  });

  it("DB 오류는 failed", async () => {
    state.session = session("admin", ["automation.manage"]);
    state.rpcResults.notification_set_off_hours_recipients = { data: null, error: { code: "XX000", message: "x" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await saveNotificationOffHoursRecipients({ userIds: [PICK] })).toEqual({ ok: false, errorKey: "failed" });
    spy.mockRestore();
  });
});

describe("i18n — ko · ja · en 모두, 함수 값 없음", () => {
  it("onCall 키가 세 언어에 같은 모양으로 있다", () => {
    const shapes = (["ko", "ja", "en"] as const).map((l) => {
      const c = dictionaries[l].notificationSettings.onCall;
      for (const v of [c.title, c.hint, c.empty, c.aria, c.stale, c.tiers.admin, c.tiers.manager, c.tiers.staff]) {
        expect(typeof v).toBe("string");
        expect(v.length).toBeGreaterThan(0);
      }
      expect(c.stale).toContain("{n}");
      return Object.keys(c).sort().join(",");
    });
    expect(new Set(shapes).size).toBe(1);
  });
});

describe("마이그레이션 — 회사별 · 서비스 롤만", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/202701060101_notif_off_hours_call_recipients.sql"), "utf8");
  it("표는 RLS 켜고 클라이언트 롤 권한 없음, 회사 · 멤버 복합 외래키", () => {
    expect(sql).toMatch(/alter table public\.notification_off_hours_recipients enable row level security/i);
    expect(sql).toMatch(/revoke all on (table )?public\.notification_off_hours_recipients from public, anon, authenticated/i);
    expect(sql).toMatch(/references public\.memberships\s*\(organization_id, user_id\)/i);
  });
  it("함수는 security definer · search_path 비움 · service_role 만", () => {
    expect(sql).toMatch(/security definer/i);
    expect(sql).toMatch(/set search_path = ''/i);
    // 동시 저장 줄 세우기 — 지우기보다 먼저
    const lock = sql.search(/perform pg_advisory_xact_lock\(hashtextextended\(p_organization_id::text \|\| ':' \|\| p_event_key, 0\)\)/i);
    expect(lock).toBeGreaterThan(0);
    expect(lock).toBeLessThan(sql.search(/delete from public\.notification_off_hours_recipients/i));
    expect(sql).toMatch(/grant execute on function public\.notification_set_off_hours_recipients\([^)]*\) to service_role/i);
  });
});
