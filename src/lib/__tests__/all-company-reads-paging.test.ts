// 모든 회사를 한 번에 읽는 정기 작업 — PostgREST 는 1,000행에서 오류 없이 자른다(`read-all-pages.ts`).
// 근태 알림 크론(`runAttendanceReminders`)과 요금 안전망 순서(`listNetCandidates`)가 끝까지 나눠 읽고, 읽기 실패를 「0건」으로 바꾸지 않는지.
import { beforeEach, describe, expect, it, vi } from "vitest";

import { zonedToday } from "@/lib/zoned-date";
import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  reminders: [] as string[],
  admin: [] as string[],
  self: [] as string[],
  tz: new Map<string, string>(),
  throwForOrg: new Set<string>(),
  throwForSession: new Set<string>(),
}));

vi.mock("@/lib/notifications/create", () => ({
  createAttendanceOpenSessionReminder: async (_s: unknown, p: { sessionId: string }) => {
    state.reminders.push(p.sessionId);
    return { created: true, failed: false };
  },
  notifyAttendanceAdmins: async (_s: unknown, p: { organizationId: string; sourceId: string }) => {
    if (state.throwForOrg.has(p.organizationId) || state.throwForSession.has(p.sourceId)) throw new Error("boom");
    state.admin.push(p.sourceId);
    return { created: 1, failed: false, delivered: true };
  },
  createAttendanceStaleSessionSelfNotice: async (_s: unknown, p: { sessionId: string }) => {
    state.self.push(p.sessionId);
    return { created: true, failed: false, delivered: true };
  },
}));
vi.mock("@/lib/attendance-review", () => ({ getMemberIdsWithCapability: async () => ["admin-1"] }));
vi.mock("@/lib/org-locale", () => ({
  readOrgLocale: async (_db: unknown, orgId: string) => ({ timezone: state.tz.get(orgId) ?? "Asia/Tokyo" }),
}));
// 기준 시각 0시 — 어느 시각이든 「퇴근 미등록 안내」 대상.
vi.mock("@/lib/notifications/engine-server", () => ({ loadEventReferenceMinutes: async () => 0 }));
// 근태 운영일이 회사 시간대로 옮겨진 뒤에도 읽는 범위가 모자라지 않는지 보려고 회사 시간대 날짜로 바꿔 둔다(도쿄 회사는 지금과 같다).
vi.mock("@/lib/attendance-operating-date", () => ({
  attendanceOperatingDate: async (orgId: string, now: Date) => zonedToday(state.tz.get(orgId) ?? "Asia/Tokyo", now),
}));

import { runAttendanceReminders } from "@/lib/notifications/attendance-reminders";
import { listNetCandidates } from "@/lib/beds24/property-rates-state";

type Row = Record<string, unknown>;
type Builder = { range: (from: number, to: number) => Builder; then: (...args: never[]) => unknown } & Record<string, unknown>;

/** `table` 의 `failPage` 번째 쪽(0 = 첫 쪽, range 없이 읽어도 첫 쪽) 읽기만 오류로 돌려주는 클라이언트. */
function failingPage(client: { from: (t: string) => unknown }, table: string, failPage: number) {
  return {
    ...client,
    from: (name: string) => {
      const real = client.from(name) as Builder;
      if (name !== table) return real;
      let page = 0;
      const proxy: Builder = new Proxy(real, {
        get(target, prop) {
          if (prop === "range") {
            return (from: number, to: number) => {
              page = Math.floor(from / 1000);
              target.range(from, to);
              return proxy;
            };
          }
          if (prop === "then") {
            if (page !== failPage) return target.then.bind(target);
            return (resolve: (v: unknown) => unknown) =>
              Promise.resolve(resolve({ data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } }));
          }
          const value = target[prop as string];
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            (value as (...a: unknown[]) => unknown).apply(target, args);
            return proxy;
          };
        },
      });
      return proxy;
    },
  };
}

/**
 * 정렬 키(`keyColumn`)를 걸지 않고 읽으면 쪽마다 순서가 달라지는 클라이언트 — DB 는 정렬 없는 읽기의 순서를 보장하지 않는다.
 * (홀수 쪽은 거꾸로 돌려줘 앞쪽과 겹치고 뒤쪽이 빠진다.) 정렬 키를 걸면 그대로.
 */
function unstableWithoutOrder(client: { from: (t: string) => unknown }, table: string, keyColumn: string) {
  return {
    ...client,
    from: (name: string) => {
      const real = client.from(name) as Builder;
      if (name !== table) return real;
      let page = 0;
      let ordered = false;
      const proxy: Builder = new Proxy(real, {
        get(target, prop) {
          if (prop === "then") {
            if (!ordered && page % 2 === 1) (target.order as (c: string, o: { ascending: boolean }) => unknown)(keyColumn, { ascending: false });
            return target.then.bind(target);
          }
          const value = target[prop as string];
          if (typeof value !== "function") return value;
          return (...args: unknown[]) => {
            if (prop === "range") page = Math.floor((args[0] as number) / 1000);
            if (prop === "order" && args[0] === keyColumn) ordered = true;
            (value as (...a: unknown[]) => unknown).apply(target, args);
            return proxy;
          };
        },
      });
      return proxy;
    },
  };
}

const pad = (n: number) => String(n).padStart(5, "0");
const open = (id: string, org: string, date: string): Row => ({ id, organization_id: org, user_id: `u-${id}`, operating_date: date, status: "open" });
const service = (sessions: Row[]) =>
  createFakeSupabase({ attendance_sessions: sessions, profiles: [], notification_sent_marks: [] }).client;

// 2026-12-17 03:00Z = 도쿄 12:00(12-17)
const NOW = new Date("2026-12-17T03:00:00Z");
const TODAY = "2026-12-17";

beforeEach(() => {
  state.reminders = [];
  state.admin = [];
  state.self = [];
  state.tz = new Map();
  state.throwForOrg = new Set();
  state.throwForSession = new Set();
});

describe("근태 알림 크론 — 열린 근무를 끝까지 읽는다", () => {
  it("열린 근무가 1,000건을 넘어도 마지막 회사까지 알림을 받는다", async () => {
    const sessions = Array.from({ length: 1205 }, (_, i) => open(`s-${pad(i)}`, `org-${pad(i)}`, TODAY));
    const r = await runAttendanceReminders(service(sessions) as never, { now: NOW });
    expect(r.remindersCreated).toBe(1205);
    expect(new Set(state.reminders).size).toBe(1205);
    expect(state.reminders).toContain("s-01204");
  });

  it("알림 대상이 아닌 옛 열린 근무 수천 건이 있어도 최근 근무가 빠지지 않는다 — openSessions 는 읽은 범위(최근)만 센다", async () => {
    const old = Array.from({ length: 3200 }, (_, i) => open(`a-${pad(i)}`, "org-old", "2026-06-01"));
    const recent = [
      open("z-today", "org-new", TODAY),
      open("z-first", "org-new", "2026-12-15"),
      open("z-second", "org-new", "2026-12-11"),
      open("z-old7", "org-new", "2026-12-10"),
    ];
    const r = await runAttendanceReminders(service([...old, ...recent]) as never, { now: NOW });
    expect(state.reminders).toEqual(["z-today"]);
    expect(state.admin.sort()).toEqual(["z-first", "z-second"]);
    expect(state.self.sort()).toEqual(["z-first", "z-second"]);
    expect(r).toMatchObject({ remindersCreated: 1, abnormalAlerts: 2, selfAlerts: 2, openSessions: 4, skippedOrgs: 0 });
  });

  it.each([
    ["첫 쪽", 0],
    ["둘째 쪽", 1],
  ])("%s 읽기 실패 — 던지고 알림은 하나도 보내지 않는다(일부만 보내지 않음)", async (_label, failPage) => {
    const sessions = Array.from({ length: 1500 }, (_, i) => open(`s-${pad(i)}`, `org-${pad(i % 7)}`, TODAY));
    const client = failingPage(service(sessions), "attendance_sessions", failPage);
    await expect(runAttendanceReminders(client as never, { now: NOW })).rejects.toThrow("attendance_open_sessions_read_failed:57014");
    expect([state.reminders, state.admin, state.self]).toEqual([[], [], []]);
  });

  it("읽기 실패 오류 글에는 DB 오류 글(사람 · 줄 값이 섞일 수 있음)이 들어가지 않는다 — 코드만", async () => {
    const client = failingPage(service([open("s-1", "org-1", TODAY)]), "attendance_sessions", 0);
    const error = await runAttendanceReminders(client as never, { now: NOW }).catch((e: Error) => e);
    expect((error as Error).message).toBe("attendance_open_sessions_read_failed:57014");
  });

  it("한 회사에서 예외가 나도 다른 회사는 그대로 받는다 — 그 회사는 skippedOrgs 로 센다", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.throwForOrg.add("org-a");
    const sessions = [open("s-a", "org-a", "2026-12-16"), open("s-b", "org-b", "2026-12-16"), open("s-c", "org-c", TODAY)];
    const r = await runAttendanceReminders(service(sessions) as never, { now: NOW });
    expect(state.admin).toEqual(["s-b"]);
    expect(state.self).toEqual(["s-b"]);
    expect(state.reminders).toEqual(["s-c"]);
    expect(r).toMatchObject({ abnormalAlerts: 1, selfAlerts: 1, remindersCreated: 1, skippedOrgs: 1 });
    // 기록에는 회사 id 와 오류 글만 — 사람 id · 이름은 남기지 않는다.
    expect(JSON.stringify(errors.mock.calls)).not.toContain("u-s-a");
    errors.mockRestore();
  });

  // 회사 날짜는 UTC 날짜에서 하루까지 앞뒤로 벌어진다(UTC-12 ~ +14). 읽는 하한이 그만큼 넉넉해야 6일 전 근무(두 번째 단계)가 남는다.
  it.each([
    ["UTC-12", "Etc/GMT+12", "2026-12-17T05:00:00Z", "2026-12-16"],
    ["UTC+14", "Pacific/Kiritimati", "2026-12-17T12:00:00Z", "2026-12-18"],
    ["UTC-12 · UTC 자정 직후", "Etc/GMT+12", "2026-12-17T00:00:30Z", "2026-12-16"],
    ["UTC+14 · UTC 자정 직전", "Pacific/Kiritimati", "2026-12-17T23:59:30Z", "2026-12-18"],
  ])("시간대 끝(%s)에서도 6일 전 근무는 대상, 7일 전은 아님, 오늘 근무는 퇴근 안내", async (_label, tz, at, today) => {
    state.tz.set("org-edge", tz);
    const now = new Date(at);
    expect(zonedToday(tz, now)).toBe(today);
    const shift = (days: number) => new Date(Date.parse(`${today}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
    const sessions = [open("s-6", "org-edge", shift(-6)), open("s-7", "org-edge", shift(-7)), open("s-1", "org-edge", shift(-1)), open("s-0", "org-edge", today)];
    await runAttendanceReminders(service(sessions) as never, { now });
    expect(state.admin.sort()).toEqual(["s-1", "s-6"]);
    expect(state.self.sort()).toEqual(["s-1", "s-6"]);
    expect(state.reminders).toEqual(["s-0"]);
  });

  it("같은 회사 안에서 근무 한 건이 계속 던져도 그 회사의 다음 근무는 알림을 받는다 — 회사는 skippedOrgs 에 한 번만", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    state.throwForSession = new Set(["s-1", "s-3"]);
    const sessions = [1, 2, 3, 4].map((i) => open(`s-${i}`, "org-a", "2026-12-16"));
    for (let tick = 0; tick < 2; tick += 1) {
      state.admin = [];
      state.self = [];
      const r = await runAttendanceReminders(service(sessions) as never, { now: NOW });
      expect(state.admin).toEqual(["s-2", "s-4"]);
      expect(state.self).toEqual(["s-2", "s-4"]);
      expect(r).toMatchObject({ abnormalAlerts: 2, selfAlerts: 2, skippedOrgs: 1 });
    }
    // 기록에는 회사 id · 근무 id · 오류 글만.
    expect(errors.mock.calls[0]?.[1]).toEqual({ organizationId: "org-a", sessionId: "s-1", error: "boom" });
    errors.mockRestore();
  });

  it("시간 예산이 이미 지났으면 아무 회사도 시작하지 않는다 — 알림 0건 · deferredOrgs = 회사 수", async () => {
    const sessions = [open("s-a", "org-a", TODAY), open("s-b", "org-b", "2026-12-16"), open("s-c", "org-c", TODAY)];
    const r = await runAttendanceReminders(service(sessions) as never, { now: NOW, deadline: Date.now() - 1 });
    expect([state.reminders, state.admin, state.self]).toEqual([[], [], []]);
    expect(r).toMatchObject({ remindersCreated: 0, abnormalAlerts: 0, selfAlerts: 0, openSessions: 3, deferredOrgs: 3, skippedOrgs: 0 });
  });

  it("틱이 달라지면 처음 도는 회사가 달라진다 — 늘 같은 회사부터 돌지 않는다", async () => {
    const sessions = Array.from({ length: 5 }, (_, i) => open(`s-${i}`, `org-${i}`, TODAY));
    const firsts = new Set<string>();
    for (let tick = 0; tick < 24; tick += 1) {
      state.reminders = [];
      // 같은 도쿄 날짜(12-17 09:00~20:30) 안의 30분 틱들.
      await runAttendanceReminders(service(sessions) as never, { now: new Date(Date.parse("2026-12-17T00:00:00Z") + tick * 30 * 60_000) });
      expect([...state.reminders].sort()).toEqual(["s-0", "s-1", "s-2", "s-3", "s-4"]);
      firsts.add(state.reminders[0]);
    }
    expect(firsts.size).toBeGreaterThan(1);
  });

  it("열린 근무 읽기는 유일한 정렬 키(id)를 건다 — 정렬이 없으면 쪽 경계에서 빠지거나 겹친다", async () => {
    const sessions = Array.from({ length: 1500 }, (_, i) => open(`s-${pad(i)}`, `org-${pad(i % 9)}`, TODAY));
    const client = unstableWithoutOrder(service(sessions), "attendance_sessions", "id");
    const r = await runAttendanceReminders(client as never, { now: NOW });
    expect(r.openSessions).toBe(1500);
    expect(new Set(state.reminders).size).toBe(1500);
  });

  it("지난 근무가 많은 회사도 이름을 나눠 읽는다(주소 길이 한도) — 모두 알림이 간다", async () => {
    const sessions = Array.from({ length: 450 }, (_, i) => open(`s-${pad(i)}`, "org-big", "2026-12-16"));
    const fake = createFakeSupabase({ attendance_sessions: sessions, profiles: [], notification_sent_marks: [] });
    const sizes: number[] = [];
    const client = {
      from: (table: string) => {
        const real = fake.client.from(table);
        if (table !== "profiles") return real;
        const realIn = real.in.bind(real);
        real.in = (column: string, values: unknown[]) => {
          sizes.push(values.length);
          return realIn(column, values);
        };
        return real;
      },
    };
    await runAttendanceReminders(client as never, { now: NOW });
    expect(state.admin).toHaveLength(450);
    expect(Math.max(...sizes)).toBeLessThanOrEqual(100);
    expect(sizes.reduce((a, b) => a + b, 0)).toBe(450);
  });
});

describe("요금 안전망 순서 — 숙소 · 읽기 상태를 끝까지 읽는다", () => {
  const property = (i: number): Row => ({
    id: `p-${pad(i)}`,
    organization_id: `org-${pad(i % 40)}`,
    external_provider: "beds24",
    external_property_id: String(100000 + i),
  });
  const stateRow = (i: number, at: string): Row => ({
    external_property_id: String(100000 + i),
    organization_id: `org-${pad(i % 40)}`,
    last_full_read_at: at,
  });
  const at = (i: number) => new Date(Date.parse("2026-12-01T00:00:00Z") + i * 60_000).toISOString();

  it("숙소가 1,000개를 넘어도 모두 돌려주고, 1,000개 넘는 읽기 상태도 순서에 반영한다", async () => {
    // 숙소 1,500곳 · 그중 앞 1,300곳은 읽은 적 있음(번호가 클수록 최근) · 연결 안 된 숙소 하나.
    const properties = [...Array.from({ length: 1500 }, (_, i) => property(i)), { id: "p-none", organization_id: "org-00000", external_property_id: null }];
    const states = Array.from({ length: 1300 }, (_, i) => stateRow(i, at(i)));
    const fake = createFakeSupabase({ properties, beds24_property_rates_state: states });
    const candidates = await listNetCandidates(fake.client as never);

    expect(candidates).toHaveLength(1500);
    expect(new Set(candidates.map((c) => c.externalPropertyId)).size).toBe(1500);
    // 한 번도 안 읽힌 200곳이 먼저(번호 순), 그다음 오래된 순.
    expect(candidates.slice(0, 200).every((c) => c.lastFullReadAt === null)).toBe(true);
    expect(candidates[0].externalPropertyId).toBe("101300");
    expect(candidates[200]).toEqual({ externalPropertyId: "100000", organizationId: "org-00000", lastFullReadAt: at(0) });
    // 1,000번째 뒤의 상태 줄도 읽혔다 — 「안 읽힘」으로 앞에 서지 않는다.
    expect(candidates.at(-1)).toEqual({ externalPropertyId: "101299", organizationId: `org-${pad(1299 % 40)}`, lastFullReadAt: at(1299) });
  });

  it.each([
    ["properties", "id"],
    ["beds24_property_rates_state", "external_property_id"],
  ])("%s 읽기는 유일한 정렬 키(%s)를 건다 — 정렬이 없으면 쪽 경계에서 빠지거나 겹친다", async (table, key) => {
    const fake = createFakeSupabase({
      properties: Array.from({ length: 1500 }, (_, i) => property(i)),
      beds24_property_rates_state: Array.from({ length: 1500 }, (_, i) => stateRow(i, at(i))),
    });
    const candidates = await listNetCandidates(unstableWithoutOrder(fake.client, table, key) as never);
    expect(new Set(candidates.map((c) => c.externalPropertyId)).size).toBe(1500);
    expect(candidates.filter((c) => c.lastFullReadAt === null)).toEqual([]);
  });

  it.each([
    ["첫 쪽", 0],
    ["둘째 쪽", 1],
  ])("숙소 읽기 실패(%s)는 던진다 — 일부 숙소만으로 돌지 않는다", async (_label, failPage) => {
    const fake = createFakeSupabase({ properties: Array.from({ length: 1500 }, (_, i) => property(i)), beds24_property_rates_state: [] });
    await expect(listNetCandidates(failingPage(fake.client, "properties", failPage) as never)).rejects.toThrow();
  });

  it("읽기 상태 둘째 쪽이 실패하면 경고만 하고 숙소는 모두 돌려준다 — 읽힌 쪽의 시각은 쓰고, 못 읽은 쪽은 「안 읽힘」으로 앞에", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = createFakeSupabase({
      properties: Array.from({ length: 1500 }, (_, i) => property(i)),
      beds24_property_rates_state: Array.from({ length: 1500 }, (_, i) => stateRow(i, at(i))),
    });
    const candidates = await listNetCandidates(failingPage(fake.client, "beds24_property_rates_state", 1) as never);
    expect(candidates).toHaveLength(1500);
    expect(candidates.filter((c) => c.lastFullReadAt === null)).toHaveLength(500);
    expect(candidates[0].externalPropertyId).toBe("101000");
    expect(candidates[500].lastFullReadAt).toBe(at(0));
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });

  it("읽기 상태 첫 쪽이 실패하면 지금처럼 건물 번호 순으로 모두 돈다", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const fake = createFakeSupabase({
      properties: Array.from({ length: 1200 }, (_, i) => property(i)),
      beds24_property_rates_state: [stateRow(3, at(3))],
    });
    const candidates = await listNetCandidates(failingPage(fake.client, "beds24_property_rates_state", 0) as never);
    expect(candidates.map((c) => c.externalPropertyId)).toEqual(Array.from({ length: 1200 }, (_, i) => String(100000 + i)));
    errors.mockRestore();
  });
});
