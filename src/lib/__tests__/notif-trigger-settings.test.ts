// 알림 4a(2026-12-16) — 회사 「언제부터 알릴까요」(notification_org_settings.trigger_minutes) 저장 · 보기,
// 번역 예산 달 = 회사 시간대(플랫폼 공용 바닥은 플랫폼 달). 문서 24 · 24a · 14.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

type Call = { table: string; op: string; payload?: unknown; filters: Array<[string, string, unknown]>; rpcArgs?: unknown };
const state: { calls: Call[]; timezone: string | null } = { calls: [], timezone: "America/New_York" };

function builder(table: string) {
  const call: Call = { table, op: "select", filters: [] };
  state.calls.push(call);
  const self: Record<string, unknown> = new Proxy(
    {},
    {
      get(_t, prop: string) {
        if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: table === "notification_org_settings" ? [] : null, error: null });
        return (...args: unknown[]) => {
          if (["insert", "upsert", "update", "delete"].includes(prop)) {
            call.op = prop;
            call.payload = args[0];
          } else if (["eq", "in", "is", "gte"].includes(prop)) {
            call.filters.push([prop, String(args[0]), args[1]]);
          }
          return self;
        };
      },
    },
  );
  return self;
}

vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: (t: string) => builder(t),
    rpc: async (name: string, args: unknown) => {
      state.calls.push({ table: `rpc:${name}`, op: "rpc", filters: [], rpcArgs: args });
      return { data: 0, error: null };
    },
  }),
}));
vi.mock("@/lib/org-locale", () => ({
  readOrgLocale: vi.fn(async () => {
    if (!state.timezone) throw new Error("org_locale_not_found");
    return { timezone: state.timezone, currencyCode: "USD", countryCode: "US", defaultLocale: "en" };
  }),
}));
vi.mock("@/lib/notifications/sources/integrations", () => ({ scheduleTranslationQuotaNotification: vi.fn() }));

import type { AppSession } from "@/lib/session";
import { saveNotificationCompanySettingsForSession } from "@/lib/notifications/settings-core";
import {
  MAX_TRIGGER_MINUTES,
  TRIGGER_MINUTE_EVENTS,
  companyEventView,
  orgRowChanged,
  storedTriggerMinutes,
  triggerPatch,
} from "@/lib/notifications/settings-model";
import { NOTIFICATION_CATALOG } from "@/lib/notifications/catalog";
import { isValidTimezone, orgMonthBounds, platformMonthBounds } from "@/lib/notifications/org-month";
import { createTranslationBudget } from "@/lib/review-translate";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const STALLED = "guest_message.stalled";
const INVENTORY = "integration.inventory_webhook_missing";

function session(tier: "admin" | "manager" | "staff", capabilities: string[] = ["automation.manage"]): AppSession {
  return { organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: tier }, capabilities, supportMode: null } as unknown as AppSession;
}
const upserts = () => state.calls.filter((c) => c.op === "upsert");

beforeEach(() => {
  state.calls = [];
  state.timezone = "America/New_York";
});

describe("trigger_minutes 저장 — 서버 검사", () => {
  it("automation.manage 가 없으면 forbidden · DB 안 건드림", async () => {
    expect(await saveNotificationCompanySettingsForSession(session("manager", []), { events: [{ eventKey: STALLED, triggerMinutes: 15 }] })).toEqual({
      ok: false,
      errorKey: "forbidden",
    });
    expect(await saveNotificationCompanySettingsForSession(null, { events: [{ eventKey: STALLED, triggerMinutes: 15 }] })).toEqual({ ok: false, errorKey: "forbidden" });
    expect(state.calls).toEqual([]);
  });

  it("기준 분을 못 바꾸는 사건 키는 invalid(DB 체크가 허용하는 두 키만)", async () => {
    expect(await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: "cleaning.overdue", triggerMinutes: 30 }] })).toEqual({
      ok: false,
      errorKey: "invalid",
    });
    expect(await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: "cleaning.overdue", triggerMinutes: null }] })).toEqual({
      ok: false,
      errorKey: "invalid",
    });
    expect(upserts()).toEqual([]);
  });

  it("범위 밖 · 정수 아님은 invalid(1~10080)", async () => {
    for (const bad of [0, -5, MAX_TRIGGER_MINUTES + 1, 7.5, Number.NaN, "10" as unknown as number]) {
      expect(await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: STALLED, triggerMinutes: bad }] })).toEqual({
        ok: false,
        errorKey: "invalid",
      });
    }
    expect(upserts()).toEqual([]);
  });

  it("회사 줄에 분을 쓴다 — 매니저도(잠금이 아님), 세션 회사로만", async () => {
    expect(await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: STALLED, triggerMinutes: 30 }] })).toEqual({ ok: true });
    expect(upserts()).toHaveLength(1);
    expect(upserts()[0].payload).toMatchObject({ organization_id: ORG, event_key: STALLED, trigger_minutes: 30 });
    state.calls = [];
    expect(await saveNotificationCompanySettingsForSession(session("admin"), { events: [{ eventKey: INVENTORY, triggerMinutes: MAX_TRIGGER_MINUTES }] })).toEqual({ ok: true });
    expect(upserts()[0].payload).toMatchObject({ event_key: INVENTORY, trigger_minutes: MAX_TRIGGER_MINUTES });
  });

  it("되돌리기 = null 저장, 기본과 같은 값도 null", async () => {
    await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: STALLED, triggerMinutes: null }] });
    expect(upserts()[0].payload).toMatchObject({ trigger_minutes: null });
    state.calls = [];
    await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: INVENTORY, triggerMinutes: 720 }] });
    expect(upserts()[0].payload).toMatchObject({ trigger_minutes: null });
  });

  it("다른 칸만 바꾸면 trigger_minutes 칸을 보내지 않는다(저장된 값 유지)", async () => {
    await saveNotificationCompanySettingsForSession(session("manager"), { events: [{ eventKey: STALLED, urgency: "normal" }] });
    expect(upserts()[0].payload).not.toHaveProperty("trigger_minutes");
  });
});

describe("trigger_minutes 보기 — 기본 · 회사 값", () => {
  const entry = (key: string) => NOTIFICATION_CATALOG.find((e) => e.key === key)!;

  it("기본(줄 없음) = 손님 10분 · 재고 12시간, 바꿀 수 없는 사건은 null", () => {
    expect(companyEventView(entry(STALLED), undefined, []).trigger).toMatchObject({ minutes: 10, defaultMinutes: 10, unit: "minutes" });
    expect(companyEventView(entry(INVENTORY), undefined, []).trigger).toMatchObject({ minutes: 720, defaultMinutes: 720, unit: "hours" });
    expect(companyEventView(entry("cleaning.overdue"), undefined, []).trigger).toBeNull();
  });

  it("회사 값이 있으면 그 값 · 고르기 칸에 늘 들어 있음 · 바뀜 표시", () => {
    const row = { enabled: null, locked: null, channels: null, digest: null, escalation_minutes: null, escalation_minutes_final: null, trigger_minutes: 45 };
    const view = companyEventView(entry(STALLED), row, []);
    expect(view.trigger?.minutes).toBe(45);
    expect(view.trigger?.options).toContain(45);
    expect(view.changed).toBe(true);
    expect(orgRowChanged(entry(STALLED), { ...row, trigger_minutes: 10 })).toBe(false);
    expect(orgRowChanged(entry(STALLED), { ...row, trigger_minutes: null })).toBe(false);
  });

  it("범위 밖 옛 값은 기본으로 보인다", () => {
    const row = { enabled: null, locked: null, channels: null, digest: null, escalation_minutes: null, escalation_minutes_final: null, trigger_minutes: 99999 };
    expect(companyEventView(entry(STALLED), row, []).trigger?.minutes).toBe(10);
  });

  it("두 사건 모두 카탈로그에 있고, 기본은 보내는 쪽과 같은 상수", () => {
    for (const key of Object.keys(TRIGGER_MINUTE_EVENTS)) expect(entry(key)).toBeTruthy();
    expect(storedTriggerMinutes(STALLED, 10)).toBeNull();
    expect(storedTriggerMinutes(STALLED, 15)).toBe(15);
  });

  it("화면 저장 묶음(eventPatch 의 triggerPatch): 추천으로 되돌리면 null · 지금 값과 같으면 안 보냄 · 다르면 그 분", () => {
    const stored = companyEventView(entry(STALLED), { enabled: null, locked: null, channels: null, digest: null, escalation_minutes: null, escalation_minutes_final: null, trigger_minutes: 30 }, []).trigger;
    expect(triggerPatch(stored, 10)).toBeNull(); // 추천(기본)으로 되돌림 → null 로 기본 따라가기
    expect(triggerPatch(stored, 30)).toBeUndefined(); // 저장된 값 그대로 → 안 보냄
    expect(triggerPatch(stored, 60)).toBe(60);
    expect(triggerPatch(stored, undefined)).toBeUndefined();
    expect(triggerPatch(stored, null)).toBeUndefined();
    const fresh = companyEventView(entry(STALLED), undefined, []).trigger;
    expect(triggerPatch(fresh, 10)).toBeUndefined(); // 기본 그대로 → 안 보냄
    expect(triggerPatch(null, 15)).toBeUndefined(); // 고르기 칸 없음(옛 DB · 다른 사건) → 안 보냄
  });

  it("손님 답 없음은 급한 알림 단계(5분 · 10분)가 그대로 — 단계는 사건이 열린 뒤부터 세므로 기준 분과 따로", () => {
    const view = companyEventView(entry(STALLED), { enabled: null, locked: null, channels: null, digest: null, escalation_minutes: null, escalation_minutes_final: null, trigger_minutes: 60 }, []);
    expect(view.escalation).toMatchObject({ first: 5, final: 10 });
  });
});

describe("회사 시간대 달 — orgMonthBounds", () => {
  // UTC 2026-11-30 16:00 = 도쿄 12월 1일 01:00 · 뉴욕 11월 30일 11:00
  const edge = new Date("2026-11-30T16:00:00Z");

  it("달 경계에서 도쿄와 뉴욕이 다른 달", () => {
    const tokyo = orgMonthBounds("Asia/Tokyo", edge);
    const ny = orgMonthBounds("America/New_York", edge);
    expect(tokyo.monthKey).toBe("2026-12");
    expect(new Date(tokyo.start).toISOString()).toBe("2026-11-30T15:00:00.000Z");
    expect(new Date(tokyo.endExclusive).toISOString()).toBe("2026-12-31T15:00:00.000Z");
    expect(ny.monthKey).toBe("2026-11");
    expect(new Date(ny.start).toISOString()).toBe("2026-11-01T04:00:00.000Z"); // 11월 1일 0시는 아직 서머타임(-4)
    expect(new Date(ny.endExclusive).toISOString()).toBe("2026-12-01T05:00:00.000Z"); // 12월 1일 0시는 -5
  });

  it("오클랜드(도쿄보다 먼저 달이 바뀜, 여름 시간 +13)", () => {
    const a = orgMonthBounds("Pacific/Auckland", edge); // 오클랜드 12월 1일 05:00
    expect(a.monthKey).toBe("2026-12");
    expect(new Date(a.start).toISOString()).toBe("2026-11-30T11:00:00.000Z");
    expect(new Date(a.endExclusive).toISOString()).toBe("2026-12-31T11:00:00.000Z");
    // 도쿄는 아직 11월인데 오클랜드는 이미 12월인 몇 시간
    const before = new Date("2026-11-30T12:00:00Z");
    expect(orgMonthBounds("Pacific/Auckland", before).monthKey).toBe("2026-12");
    expect(platformMonthBounds(before).monthKey).toBe("2026-11");
    // 바뀌기 1분 전은 아직 11월
    expect(orgMonthBounds("Pacific/Auckland", new Date("2026-11-30T10:59:00Z")).monthKey).toBe("2026-11");
  });

  it("12월 → 다음 해 1월", () => {
    const b = orgMonthBounds("America/New_York", new Date("2026-12-31T12:00:00Z"));
    expect(b.monthKey).toBe("2026-12");
    expect(new Date(b.endExclusive).toISOString()).toBe("2027-01-01T05:00:00.000Z");
  });

  it("시간대가 없거나 이상하면 플랫폼 달(도쿄)", () => {
    for (const tz of [null, undefined, "", "Mars/Olympus", 42 as unknown as string]) {
      expect(orgMonthBounds(tz, edge)).toEqual(platformMonthBounds(edge));
    }
    expect(platformMonthBounds(edge).timezone).toBe("Asia/Tokyo");
    expect(isValidTimezone("Mars/Olympus")).toBe(false);
    expect(isValidTimezone("Europe/London")).toBe(true);
  });
});

describe("번역 예산 — 회사 한도는 회사 달, 공용 바닥은 플랫폼 달", () => {
  const sinceOf = (name: string) => (state.calls.find((c) => c.table === `rpc:${name}`)?.rpcArgs as { p_since: string } | undefined)?.p_since;

  it("뉴욕 회사: 회사 합은 뉴욕 11월 1일부터, 전체 합은 도쿄 12월 1일부터", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T16:00:00Z"));
    try {
      await createTranslationBudget({ organizationId: ORG }).reserve(1);
    } finally {
      vi.useRealTimers();
    }
    expect(new Date(sinceOf("translation_usage_since")!).toISOString()).toBe("2026-11-30T15:00:00.000Z");
    expect(new Date(sinceOf("translation_usage_since_org")!).toISOString()).toBe("2026-11-01T04:00:00.000Z");
  });

  it("회사 시간대를 못 읽으면 회사 합도 플랫폼 달(예전과 같음) — 번역을 막지 않는다", async () => {
    state.timezone = null;
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T16:00:00Z"));
    try {
      expect(await createTranslationBudget({ organizationId: ORG }).reserve(1)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
    expect(new Date(sinceOf("translation_usage_since_org")!).toISOString()).toBe("2026-11-30T15:00:00.000Z");
  });
});
