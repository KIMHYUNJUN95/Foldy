// 알림 B1(문서 24b) — 휴대폰 알림 단계 · 낮추기만 · 잠깐 끄기 · 기기 거르기 · 미리보기 · 푸시 글(단계 · 버튼 · 숫자) · core 권한.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", () => ({ notificationBuildingsFor: async () => ({}) }));

type Call = { table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> };
const state: { calls: Call[]; results: Record<string, { data: unknown; error: unknown }> } = { calls: [], results: {} };

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  state.calls.push(call);
  const self: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") {
          const r = state.results[`${table}:${call.op}`] ?? { data: null, error: null };
          return (resolve: (v: unknown) => void) => resolve(r);
        }
        return (...args: unknown[]) => {
          if (["insert", "upsert", "update", "delete"].includes(prop)) {
            call.op = prop;
            call.payload = args[0];
          } else if (["eq", "in", "is"].includes(prop)) {
            call.filters.push([String(args[0]), args[1]]);
          }
          return self;
        };
      },
    },
  );
  return self;
}

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => {
    throw new Error("core must not read the cookie session");
  },
}));
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({ from: (t: string) => builder(t) }),
}));
vi.mock("@/lib/org-locale", () => ({
  readOrgLocale: async () => ({ timezone: "America/New_York", currencyCode: "USD", countryCode: "US", defaultLocale: "en" }),
}));

import type { AppSession } from "@/lib/session";
import { actionsForLevel, catalogEntry, effectiveOsLevel, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { deviceAcceptsLevel, planRecipients, type RecipientContext } from "@/lib/notifications/recipients";
import { effectivePreviewLevel, muteUntilFor } from "@/lib/notifications/native-settings";
import { buildPushMessage, pushLevelFor } from "@/lib/notifications/web-push-sender";
import { saveNotificationCompanySettingsForSession } from "@/lib/notifications/settings-core";
import {
  readNativeNotificationSettingsForSession,
  saveNotificationAlertStyleForSession,
  saveNotificationMuteForSession,
} from "@/lib/notifications/native-settings-core";
import { removePushDeviceByIdForSession, updatePushDeviceForSession } from "@/lib/notifications/push-devices-core";
import { companyEventView } from "@/lib/notifications/settings-model";

const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(`no catalog entry ${key}`);
  return e;
};

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const DEVICE = "33333333-3333-4333-8333-333333333333";

function session(tier: "admin" | "manager" | "staff", capabilities: string[] = [], extra: Partial<AppSession> = {}): AppSession {
  return {
    organization: { id: ORG, name: "x" },
    user: { id: USER, orgTier: tier },
    capabilities,
    supportMode: null,
    ...extra,
  } as unknown as AppSession;
}
const support = () => session("admin", ["automation.manage"], { supportMode: { organizationId: ORG } as AppSession["supportMode"] });

beforeEach(() => {
  state.calls = [];
  state.results = {};
});

describe("휴대폰 알림 단계(osLevel)", () => {
  it("카탈로그 — ★ 급함 = urgent · 그 밖 1순위 = immediate · 2순위 = normal · 3순위 = quiet", () => {
    expect(entry("maintenance.urgent").osLevel).toBe("urgent");
    expect(entry("checkin.device_offline").osLevel).toBe("immediate");
    expect(entry("bug_report.created").osLevel).toBe("normal");
    expect(entry("attendance.clock_in").osLevel).toBe("quiet");
  });

  it("회사 값은 낮추기만 — 같거나 높은 값 · 모르는 값은 무시", () => {
    const urgent = entry("maintenance.urgent");
    expect(effectiveOsLevel(urgent, "normal")).toBe("normal");
    expect(effectiveOsLevel(entry("bug_report.created"), "immediate")).toBe("normal");
    expect(effectiveOsLevel(urgent, "loud")).toBe("urgent");
    expect(effectiveOsLevel(urgent, null)).toBe("urgent");
  });

  it("버튼 — 급함 = 확인만(결정 ①, 열기는 알림 누르기), 보통 = 읽음, 손님 메시지 = 열기, 낮춘 급함은 그 단계 기본", () => {
    expect(actionsForLevel(entry("maintenance.urgent"), "urgent")).toEqual(["ack"]);
    expect(actionsForLevel(entry("maintenance.urgent"), "normal")).toEqual(["read"]);
    expect(actionsForLevel(entry("bug_report.created"), "normal")).toEqual(["read"]);
    expect(actionsForLevel(entry("guest_message.new"), "immediate")).toEqual(["open"]);
    expect(actionsForLevel(entry("attendance.clock_in"), "quiet")).toEqual([]);
  });

  it("엔진 계획에 회사가 낮춘 단계가 실린다", () => {
    const plan = planRecipients(
      { entry: entry("bug_report.created") },
      { members: [{ userId: "a", tier: "admin" }], duty: { clockedIn: new Set(), scheduled: new Set() }, nowMinutes: 720, orgEvent: { osLevel: "quiet" } },
    );
    expect(plan.osLevel).toBe("quiet");
  });

  it("기기 「급한 것만」은 urgent 만 받는다", () => {
    expect(deviceAcceptsLevel("urgent_only", "urgent")).toBe(true);
    expect(deviceAcceptsLevel("urgent_only", "immediate")).toBe(false);
    expect(deviceAcceptsLevel(null, "quiet")).toBe(true);
    expect(deviceAcceptsLevel("all", "normal")).toBe(true);
  });
});

describe("잠깐 끄기 — 엔진", () => {
  const NOW = Date.UTC(2026, 11, 15, 3, 0);
  const base = (over: Partial<RecipientContext>): RecipientContext => ({
    members: [
      { userId: "a", tier: "admin" },
      { userId: "m", tier: "manager" },
    ],
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes: 12 * 60,
    nowMs: NOW,
    ...over,
  });
  const pushOf = (plan: ReturnType<typeof planRecipients>, id: string) => plan.recipients.find((r) => r.userId === id)?.channels.includes("push");

  it("끈 동안은 푸시 없음(앱 안 알림은 남음), 끝나면 다시", () => {
    const e = entry("checkin.device_offline");
    const muted = planRecipients({ entry: e }, base({ globalPrefs: new Map([["a", { mutedUntilMs: NOW + 60_000 }]]) }));
    expect(pushOf(muted, "a")).toBe(false);
    expect(muted.recipients.find((r) => r.userId === "a")?.channels).toContain("in_app");
    const expired = planRecipients({ entry: e }, base({ globalPrefs: new Map([["a", { mutedUntilMs: NOW - 1 }]]) }));
    expect(pushOf(expired, "a")).toBe(true);
  });

  it("잠긴 알림은 근무 시간 안이면 끈 동안에도 푸시", () => {
    const e = entry("checkin.device_offline");
    const plan = planRecipients(
      { entry: e },
      base({ orgEvent: { locked: true }, globalPrefs: new Map([["a", { mutedUntilMs: NOW + 60_000 }]]) }),
    );
    expect(pushOf(plan, "a")).toBe(true);
  });
});

describe("미리보기 · 끝 시각(순수)", () => {
  it("회사 기본 safe · 잠금이면 회사 값 · 아니면 더 숨기는 쪽", () => {
    expect(effectivePreviewLevel(null, null, null)).toBe("safe");
    expect(effectivePreviewLevel("safe", false, "full")).toBe("safe");
    expect(effectivePreviewLevel("full", false, "title_only")).toBe("title_only");
    expect(effectivePreviewLevel("full", true, "title_only")).toBe("full");
    expect(effectivePreviewLevel("weird", false, "weird")).toBe("safe");
  });

  it("끝 시각 — 회사 시간대 벽시계(도쿄 고정 아님) · 근무 밖 「근무 끝까지」는 null", () => {
    // 뉴욕 2026-12-15 10:00(EST, UTC-5) = 15:00Z
    const now = Date.UTC(2026, 11, 15, 15, 0);
    const clock = { timeZone: "America/New_York", nowMs: now, workStartMinutes: 9 * 60, workEndMinutes: 18 * 60, morningMinutes: 8 * 60 };
    expect(muteUntilFor("1h", clock)).toBe(now + 3_600_000);
    expect(new Date(muteUntilFor("work_end", clock)!).toISOString()).toBe("2026-12-15T23:00:00.000Z");
    expect(new Date(muteUntilFor("tomorrow_morning", clock)!).toISOString()).toBe("2026-12-16T13:00:00.000Z");
    expect(muteUntilFor("work_end", { ...clock, nowMs: Date.UTC(2026, 11, 16, 2, 0) })).toBeNull();
  });
});

describe("푸시 글 — 단계 · 버튼 · 미리보기 · 숫자", () => {
  const urgentRow = {
    id: "n-1",
    type: "maintenance_urgent" as const,
    payload: { eventKey: "maintenance.urgent", maintenanceId: "m1", buildingName: "B", roomLabel: "201", isBuildingOnly: false, incidentKey: "maintenance.urgent:m1" },
    href: "/mobile/requests/maintenance/m1",
  };

  it("급한 알림 — urgent · 「확인」 버튼 하나(받는 사람 언어) · 숫자", () => {
    const msg = buildPushMessage(urgentRow, "ko", undefined, { badge: 4 });
    expect(msg.level).toBe("urgent");
    expect(msg.actions).toEqual([{ action: "ack", title: "확인" }]);
    expect(msg.badge).toBe(4);
    expect(msg.incidentKey).toBe("maintenance.urgent:m1");
    expect(msg.notificationId).toBe("n-1");
  });

  it("사건 키가 없으면 「확인」 버튼을 뺀다", () => {
    const msg = buildPushMessage({ ...urgentRow, payload: { ...urgentRow.payload, incidentKey: "" } }, "en");
    expect(msg.actions).toEqual([]);
  });

  it("엔진이 실은 단계(회사가 낮춤)를 쓴다 · 정보가 없는 옛 줄은 「바로」", () => {
    expect(pushLevelFor({ payload: { eventKey: "maintenance.urgent", osLevel: "normal" } })).toBe("normal");
    expect(pushLevelFor({ payload: {} })).toBe("immediate");
  });

  it("제목만 → 본문 대신 「열어서 보기」, safe → 정해진 종류만 본문", () => {
    expect(buildPushMessage(urgentRow, "en", undefined, { previewLevel: "title_only" }).body).toBe("Open to view details.");
    expect(buildPushMessage(urgentRow, "en", undefined, { previewLevel: "safe" }).body).toContain("201");
  });

  it("full 이어도 급여 · 직원 서류 알림은 본문을 숨긴다", () => {
    const row = { id: "n-5", type: "payroll_activity" as const, payload: { amount: 123456 }, href: "/mobile/payroll" };
    expect(buildPushMessage(row as never, "en", undefined, { previewLevel: "full" }).body).toBe("Open to view details.");
  });
});

describe("회사 설정 core — 단계 낮추기 · 미리보기 잠금", () => {
  const manage = (tier: "admin" | "manager") => session(tier, ["automation.manage"]);

  it("카탈로그보다 높거나 같은 단계 · urgent 는 invalid(아무것도 안 씀)", async () => {
    for (const osLevel of ["normal", "immediate"] as const) {
      expect(
        await saveNotificationCompanySettingsForSession(manage("admin"), { events: [{ eventKey: "bug_report.created", osLevel }] }),
      ).toEqual({ ok: false, errorKey: "invalid" });
    }
    expect(
      await saveNotificationCompanySettingsForSession(manage("admin"), {
        events: [{ eventKey: "maintenance.urgent", osLevel: "urgent" as never }],
      }),
    ).toEqual({ ok: false, errorKey: "invalid" });
    expect(state.calls.some((c) => c.op === "upsert")).toBe(false);
  });

  it("낮추기는 저장 — os_level 칸만, 세션 회사로", async () => {
    expect(
      await saveNotificationCompanySettingsForSession(manage("manager"), { events: [{ eventKey: "bug_report.created", osLevel: "quiet" }] }),
    ).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.payload).toMatchObject({ os_level: "quiet", organization_id: ORG, event_key: "bug_report.created" });
  });

  it("미리보기 잠금은 어드민만 · 기본값(safe)은 null 로", async () => {
    expect(
      await saveNotificationCompanySettingsForSession(manage("manager"), { wide: { previewLocked: true } }),
    ).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationCompanySettingsForSession(manage("manager"), { wide: { previewLevel: "title_only" } })).toEqual({ ok: true });
    expect(state.calls.find((c) => c.op === "upsert")!.payload).toMatchObject({ preview_level: "title_only", event_key: "*" });
    state.calls = [];
    expect(await saveNotificationCompanySettingsForSession(manage("admin"), { wide: { previewLevel: "safe", previewLocked: true } })).toEqual({ ok: true });
    expect(state.calls.find((c) => c.op === "upsert")!.payload).toMatchObject({ preview_level: null, preview_locked: true });
    expect(await saveNotificationCompanySettingsForSession(manage("admin"), { wide: { previewLevel: "loud" as never } })).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("결정 7 — 미리보기가 잠겨 있으면 회사 값은 어드민만(매니저 거부 · 어드민 허용), 안 잠김이면 매니저도", async () => {
    state.results["notification_org_settings:select"] = { data: { preview_locked: true }, error: null };
    expect(await saveNotificationCompanySettingsForSession(manage("manager"), { wide: { previewLevel: "full" } })).toEqual({
      ok: false,
      errorKey: "forbidden",
    });
    expect(state.calls.some((c) => c.op === "upsert")).toBe(false);
    const lockRead = state.calls.find((c) => c.table === "notification_org_settings" && c.op === "select")!;
    expect(lockRead.filters).toEqual([["organization_id", ORG], ["event_key", "*"]]);
    expect(await saveNotificationCompanySettingsForSession(manage("admin"), { wide: { previewLevel: "full" } })).toEqual({ ok: true });
    state.results["notification_org_settings:select"] = { data: { preview_locked: null }, error: null };
    expect(await saveNotificationCompanySettingsForSession(manage("manager"), { wide: { previewLevel: "full" } })).toEqual({ ok: true });
    state.results["notification_org_settings:select"] = { data: null, error: { code: "57014", message: "timeout" } };
    expect(await saveNotificationCompanySettingsForSession(manage("manager"), { wide: { previewLevel: "full" } })).toEqual({
      ok: false,
      errorKey: "failed",
    });
  });

  it("화면 데이터 — 지금 단계 · 추천 · 고를 수 있는 낮은 단계", () => {
    const view = companyEventView(entry("maintenance.urgent"), { os_level: "normal" }, ["admin"]);
    expect(view.osLevel).toBe("normal");
    expect(view.recommendedOsLevel).toBe("urgent");
    expect(view.lowerOsLevels).toEqual(["immediate", "normal", "quiet"]);
    expect(view.changed).toBe(true);
    expect(companyEventView(entry("bug_report.created"), undefined, ["admin"]).lowerOsLevels).toEqual(["quiet"]);
  });
});

describe("개인 B1 core — 권한 · 잠금 · 보낸 칸만", () => {
  it("세션 없음 · 지원 보기는 forbidden · DB 안 건드림", async () => {
    expect(await readNativeNotificationSettingsForSession(null)).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationMuteForSession(support(), "1h")).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await saveNotificationAlertStyleForSession(support(), { vibrate: false })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await updatePushDeviceForSession(support(), { deviceId: DEVICE, enabled: false })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(await removePushDeviceByIdForSession(null, { deviceId: DEVICE })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("잠깐 끄기 — 본인 '*' 줄에 끝 시각, null = 다시 켜기", async () => {
    const now = Date.UTC(2026, 11, 15, 15, 0);
    const res = await saveNotificationMuteForSession(session("staff"), "1h", now);
    expect(res).toEqual({ ok: true, mutedUntil: new Date(now + 3_600_000).toISOString() });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(up.payload).toMatchObject({ organization_id: ORG, user_id: USER, event_key: "*" });
    expect(await saveNotificationMuteForSession(session("staff"), null, now)).toEqual({ ok: true, mutedUntil: null });
    expect(await saveNotificationMuteForSession(session("staff"), "forever" as never, now)).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("근무 밖 「근무 끝까지」는 invalid(회사 시간대 기준)", async () => {
    // 뉴욕 21:00 — 기본 근무 09~18 밖
    expect(await saveNotificationMuteForSession(session("staff"), "work_end", Date.UTC(2026, 11, 16, 2, 0))).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("회사가 미리보기를 잠갔으면 개인 미리보기는 locked, 다른 칸은 보낸 것만", async () => {
    state.results["notification_org_settings:select"] = { data: { preview_level: "safe", preview_locked: true }, error: null };
    expect(await saveNotificationAlertStyleForSession(session("staff"), { previewLevel: "title_only" })).toEqual({ ok: false, errorKey: "locked" });
    expect(state.calls.some((c) => c.op === "upsert")).toBe(false);
    expect(await saveNotificationAlertStyleForSession(session("staff"), { vibrate: false, badgeCount: "off" })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "upsert")!;
    expect(Object.keys(up.payload as object).sort()).toEqual(["badge_count", "event_key", "organization_id", "updated_at", "user_id", "vibrate"]);
    expect(await saveNotificationAlertStyleForSession(session("staff"), { soundUrgent: "siren" as never })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await saveNotificationAlertStyleForSession(session("staff"), {})).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("읽기 — 지난 잠깐 끄기는 null, 회사보다 더 보이게 고른 값은 실제 값에서 빠진다", async () => {
    state.results["notification_preferences:select"] = {
      data: { muted_until: "2026-12-15T00:00:00Z", preview_level: "full", badge_count: null, vibrate: null },
      error: null,
    };
    state.results["notification_org_settings:select"] = { data: null, error: null };
    const res = await readNativeNotificationSettingsForSession(session("staff"), Date.UTC(2026, 11, 15, 15, 0));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.settings.mutedUntil).toBeNull();
    expect(res.settings.previewLevel).toBe("full");
    expect(res.settings.effectivePreviewLevel).toBe("safe");
    expect(res.settings.badgeCount).toBe("unread");
    expect(res.settings.vibrate).toBe(true);
    expect(res.settings.workEndMuteAvailable).toBe(true);
  });

  it("기기 바꾸기 — 이름 60자 넘으면 invalid, 내 줄만(회사 · 사람 · id)", async () => {
    expect(await updatePushDeviceForSession(session("staff"), { deviceId: DEVICE, label: "x".repeat(61) })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await updatePushDeviceForSession(session("staff"), { deviceId: "nope", enabled: true })).toEqual({ ok: false, errorKey: "invalid" });
    state.results["push_subscriptions:update"] = { data: [{ id: DEVICE }], error: null };
    expect(await updatePushDeviceForSession(session("staff"), { deviceId: DEVICE, levelFilter: "urgent_only", label: "  내 폰 " })).toEqual({ ok: true });
    const up = state.calls.find((c) => c.op === "update")!;
    expect(up.payload).toEqual({ label: "내 폰", level_filter: "urgent_only" });
    expect(up.filters).toEqual([
      ["organization_id", ORG],
      ["user_id", USER],
      ["id", DEVICE],
    ]);
    state.results["push_subscriptions:update"] = { data: [], error: null };
    expect(await updatePushDeviceForSession(session("staff"), { deviceId: DEVICE, enabled: false })).toEqual({ ok: false, errorKey: "not_found" });
  });
});

describe("검사 뒤 고침 — 잠깐 끄기 · 내일 아침", () => {
  const NOW = Date.UTC(2026, 11, 15, 3, 0);
  const ctx = (nowMinutes: number): RecipientContext => ({
    members: [{ userId: "a", tier: "admin" }],
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes,
    nowMs: NOW,
    orgEvent: { locked: true },
    // 근무 밖에도 잠긴 알림을 푸시하는 회사 — 그래도 잠깐 끈 사람에게는 가지 않는다.
    orgWide: { offHoursUrgent: "push" },
    globalPrefs: new Map([["a", { mutedUntilMs: NOW + 60_000 }]]),
  });

  it("잠긴 알림이라도 근무 시간 밖이면 끈 동안 푸시 없음", () => {
    const plan = planRecipients({ entry: entry("checkin.device_offline") }, ctx(23 * 60));
    expect(plan.recipients.find((r) => r.userId === "a")?.channels.includes("push")).toBe(false);
    // 끄지 않았으면 같은 시각에 푸시가 간다(막은 것이 잠깐 끄기임을 확인).
    const unmuted = planRecipients({ entry: entry("checkin.device_offline") }, { ...ctx(23 * 60), globalPrefs: new Map() });
    expect(unmuted.recipients.find((r) => r.userId === "a")?.channels.includes("push")).toBe(true);
  });

  it("「내일 아침」 — 아침까지 1시간 안 남았으면 다음 날 아침", () => {
    // 뉴욕 07:30(EST) = 12:30Z, 아침 08:00 → 30분 뒤가 아니라 다음 날 08:00
    const clock = { timeZone: "America/New_York", nowMs: Date.UTC(2026, 11, 15, 12, 30), workStartMinutes: 540, workEndMinutes: 1080, morningMinutes: 480 };
    expect(new Date(muteUntilFor("tomorrow_morning", clock)!).toISOString()).toBe("2026-12-16T13:00:00.000Z");
    // 06:00 = 11:00Z → 2시간 뒤 같은 날 08:00
    expect(new Date(muteUntilFor("tomorrow_morning", { ...clock, nowMs: Date.UTC(2026, 11, 15, 11, 0) })!).toISOString()).toBe(
      "2026-12-15T13:00:00.000Z",
    );
  });
});
