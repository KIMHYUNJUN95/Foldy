// 3순위 알림 — 개인 설정의 「바로 / 따라갈 때만 / 받지 않기」 줄 · 앱 안 알림만(일반 공지)은 급해요/푸시를 고를 수 없다.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { catalogEntry, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { tierCan } from "@/config/capabilities";
import { dictionaries, type Locale } from "@/lib/i18n";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import {
  companyTriggerOnly,
  companyEventEntries,
  companyEventView,
  isKnownSettingsEvent,
  orgFieldsForUrgency,
  personalDefaultMode,
  personalFollowDefault,
  personalDigestAllowed,
  personalEventEntries,
  personalModeOf,
  storedModeFor,
} from "@/lib/notifications/settings-model";

vi.mock("server-only", () => ({}));

const entry = (key: string) => catalogEntry(key) as NotificationCatalogEntry;
const FLAGS_ALL = { features: ["tasks", "work_report", "suggestions", "recruit"] as const, selfCheckin: true, guestAi: true };
const WIRED_P3 = ["cleaning.started", "cleaning.completed", "announcement.published", "board.new_post"];

describe("개인 목록에 3순위 — 단계가 볼 수 있는 것만", () => {
  it("어드민은 연결된 3순위 넷이 모두 보인다", () => {
    const admin = personalEventEntries("admin", FLAGS_ALL).map((e) => e.key);
    for (const k of WIRED_P3) expect(admin).toContain(k);
  });

  it("청소 기록 보기 권한이 없는 단계는 청소 시작 · 끝을 못 본다 · 공지 · 게시판은 누구나", () => {
    for (const tier of ["admin", "manager", "staff"] as const) {
      const keys = personalEventEntries(tier, FLAGS_ALL).map((e) => e.key);
      expect(keys.includes("cleaning.started")).toBe(tierCan(tier, "cleaning.read_all"));
      expect(keys).toContain("announcement.published");
      expect(keys).toContain("board.new_post");
    }
  });

  it("보내는 곳이 없는 3순위는 안 보인다(켜도 안 오니까) — 묶음 4-b 로 늦음 · 체크아웃도 이어졌다", () => {
    const admin = personalEventEntries("admin", FLAGS_ALL).map((e) => e.key);
    for (const k of ["attendance.late", "checkout.completed"]) {
      expect(admin).toContain(k);
    }
    // 연결 묶음 3-c 로 연결된 사건은 보인다 — 단계 바뀜 · 수리 완료는 당사자 사건이라 스태프도.
    for (const k of ["maintenance.resolved", "lost_item.registered", "lost_item.returned", "member.tier_changed"]) {
      expect(admin).toContain(k);
    }
    // 3-d — 출근 · 퇴근은 attendance.manage(지금 어드민)만.
    for (const k of ["attendance.clock_in", "attendance.clock_out"]) expect(admin).toContain(k);
    const staff = personalEventEntries("staff", FLAGS_ALL).map((e) => e.key);
    const manager = personalEventEntries("manager", FLAGS_ALL).map((e) => e.key);
    for (const k of ["attendance.clock_in", "attendance.clock_out"]) {
      expect(staff).not.toContain(k);
      expect(manager).not.toContain(k);
    }
    expect(staff).toContain("member.tier_changed");
    expect(staff).toContain("maintenance.resolved");
  });

  it("회사 표는 1 · 2순위 + 「알리기 시작」만 고르는 3순위(출근 늦음)", () => {
    const p3 = companyEventEntries(FLAGS_ALL).filter((e) => e.priority === 3);
    expect(p3.map((e) => e.key)).toEqual(["attendance.late"]);
    expect(p3.every(companyTriggerOnly)).toBe(true);
    expect(isKnownSettingsEvent("board.new_post")).toBe(false);
    expect(isKnownSettingsEvent("board.new_post", "personal")).toBe(true);
    expect(isKnownSettingsEvent("summary.morning", "personal")).toBe(false);
  });
});

describe("3순위 줄 — 바로(on) · 따라갈 때만(비움, 기본) · 받지 않기(off)", () => {
  it("3순위만 기본이 「따라갈 때만」", () => {
    expect(personalFollowDefault(entry("board.new_post"))).toBe(true);
    expect(personalFollowDefault(entry("leave.decided"))).toBe(false);
    expect(personalDefaultMode(true)).toBe("follow");
    expect(personalDefaultMode(false)).toBe("instant");
  });

  it("저장 칸 → 화면", () => {
    expect(personalModeOf(undefined, true)).toBe("follow");
    expect(personalModeOf(null, true)).toBe("follow");
    expect(personalModeOf("on", true)).toBe("instant");
    expect(personalModeOf("off", true)).toBe("off");
    // 1 · 2순위는 그대로
    expect(personalModeOf(undefined)).toBe("instant");
    expect(personalModeOf("off")).toBe("off");
  });

  it("세 값이 저장 ↔ 화면으로 그대로 오간다", () => {
    for (const mode of ["instant", "follow", "off"] as const) {
      expect(personalModeOf(storedModeFor(mode, true), true)).toBe(mode);
    }
    expect(storedModeFor("instant", true)).toBe("on");
    expect(storedModeFor("follow", true)).toBeNull();
    expect(storedModeFor("off", true)).toBe("off");
    expect(storedModeFor("instant")).toBeNull();
    expect(storedModeFor("off")).toBe("off");
  });

  it("3순위는 아침 요약을 고를 수 없다", () => {
    expect(personalDigestAllowed(entry("board.new_post"), false)).toBe(false);
    expect(personalDigestAllowed(entry("leave.decided"), false)).toBe(true);
  });
});

describe("엔진이 화면 뜻과 같다 — 3순위", () => {
  const MEMBERS: RecipientMember[] = [
    { userId: "a", tier: "admin" },
    { userId: "m", tier: "manager" },
  ];
  const ctx = (prefs: Record<string, "on" | "off">): RecipientContext => ({
    members: MEMBERS,
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes: 12 * 60,
    eventPrefs: new Map(Object.entries(prefs).map(([k, mode]) => [k, { mode }])),
  });
  const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();
  const ev = (followers: string[]) => ({ entry: entry("board.new_post"), followerUserIds: followers });

  it("비움 + 따라감 = 받음 · 비움 + 안 따라감 = 안 받음", () => {
    expect(ids(planRecipients(ev(["a"]), ctx({})))).toEqual(["a"]);
  });
  it("on = 안 따라가도 받음", () => {
    expect(ids(planRecipients(ev([]), ctx({ m: "on" })))).toEqual(["m"]);
  });
  it("off = 따라가도 막힘", () => {
    expect(ids(planRecipients(ev(["a", "m"]), ctx({ a: "off" })))).toEqual(["m"]);
  });
});

describe("이름 — 개인 목록의 모든 사건이 세 언어에 이름이 있다", () => {
  it.each(["ko", "ja", "en"] as Locale[])("%s", (locale) => {
    const names = {
      ...(dictionaries[locale].notificationBundle4b.events as Record<string, string>),
      ...(dictionaries[locale].notificationSettings.events as Record<string, string>),
    };
    for (const tier of ["admin", "manager", "staff"] as const) {
      for (const e of personalEventEntries(tier, FLAGS_ALL)) {
        expect(names[e.key], `${locale} ${e.key}`).toBeTruthy();
      }
    }
    for (const mode of ["instant", "follow", "followShort", "off"] as const) {
      expect(dictionaries[locale].notificationSettings.modes[mode]).toBeTruthy();
    }
  });
});

describe("앱 안 알림만(일반 공지) — 급해요 · 푸시 없음", () => {
  it("회사 화면: 급해요를 고를 수 없다 · 저장 칸도 만들지 않는다", () => {
    const e = entry("announcement.published");
    expect(companyEventView(e, undefined, []).urgentAllowed).toBe(false);
    expect(orgFieldsForUrgency(e, "urgent", false)).toBeNull();
    expect(companyEventView(entry("leave.requested"), undefined, []).urgentAllowed).toBe(true);
  });
});

// ── 서버 저장 — 개인 3순위 켜기 · 앱 안 알림만 푸시 거절 ───────────────────────────
type Call = { table: string; op: string; payload?: unknown };
const state: { session: unknown; calls: Call[] } = { session: null, calls: [] };
function builder(table: string) {
  const call: Call = { table, op: "select" };
  state.calls.push(call);
  const self: Record<string, unknown> = new Proxy({}, {
    get(_t, prop: string) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
      return (...args: unknown[]) => {
        if (["insert", "upsert", "update", "delete"].includes(prop)) {
          call.op = prop;
          call.payload = args[0];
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
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({ from: (t: string) => builder(t) }) }));

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";

describe("개인 저장 — 서버", () => {
  beforeEach(() => {
    state.session = { organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: "staff" }, capabilities: [], supportMode: null };
    state.calls = [];
  });

  it("3순위 바로(on) · 따라갈 때만(null) · 받지 않기(off)는 저장된다", async () => {
    const { saveNotificationPreference } = await import("@/actions/notification-settings");
    expect(await saveNotificationPreference({ eventKey: "board.new_post", mode: "on" })).toEqual({ ok: true });
    expect(await saveNotificationPreference({ eventKey: "board.new_post", mode: null })).toEqual({ ok: true });
    expect(await saveNotificationPreference({ eventKey: "board.new_post", mode: "off" })).toEqual({ ok: true });
    const ups = state.calls.filter((c) => c.op === "upsert");
    expect(ups[0]!.payload).toMatchObject({ organization_id: ORG, user_id: USER, event_key: "board.new_post", mode: "on" });
    expect(ups[1]!.payload).toMatchObject({ mode: null });
    expect(ups[2]!.payload).toMatchObject({ mode: "off" });
  });

  it("내 단계 목록에 없는 사건은 거절 — 볼 권한 없음 · 연결 안 된 3순위 · 꺼진 기능", async () => {
    const { saveNotificationPreference } = await import("@/actions/notification-settings");
    // 스태프 단계는 cleaning.read_all · leave 승인 권한이 없다.
    if (!tierCan("staff", "cleaning.read_all")) {
      expect(await saveNotificationPreference({ eventKey: "cleaning.started", mode: "on" })).toEqual({ ok: false, errorKey: "invalid" });
    }
    expect(await saveNotificationPreference({ eventKey: "leave.requested", mode: "off" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationPreference({ eventKey: "checkout.completed", mode: "on" })).toEqual({ ok: false, errorKey: "invalid" });
    // 할 일 기능이 꺼진 회사(enabledFeatures 없음)
    expect(await saveNotificationPreference({ eventKey: "task.assigned", mode: "off" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls.filter((c) => c.op === "upsert")).toEqual([]);
  });

  it("어드민 단계 · 기능 켜짐이면 같은 사건이 저장된다", async () => {
    state.session = {
      organization: { id: ORG, name: "x" },
      user: { id: USER, orgTier: "admin" },
      capabilities: [],
      enabledFeatures: ["tasks"],
      supportMode: null,
    };
    const { saveNotificationPreference } = await import("@/actions/notification-settings");
    expect(await saveNotificationPreference({ eventKey: "cleaning.started", mode: "on" })).toEqual({ ok: true });
    expect(await saveNotificationPreference({ eventKey: "leave.requested", mode: "off" })).toEqual({ ok: true });
    expect(await saveNotificationPreference({ eventKey: "task.assigned", mode: "off" })).toEqual({ ok: true });
  });

  it("3순위 아침 요약 · 앱 안 알림만 푸시 · 목록 밖 사건은 거절", async () => {
    const { saveNotificationPreference } = await import("@/actions/notification-settings");
    expect(await saveNotificationPreference({ eventKey: "board.new_post", mode: "digest" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationPreference({ eventKey: "announcement.published", push: true })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationPreference({ eventKey: "summary.morning", mode: "off" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls.filter((c) => c.op === "upsert")).toEqual([]);
  });
});
