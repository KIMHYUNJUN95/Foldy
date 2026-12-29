// 알림 연결 묶음 3-d(24a §3-3 3순위) — 출근 · 퇴근(attendance.clock_in · clock_out). 새 enum 없이 `attendance_activity` + payload.eventKey.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));

import { enqueueNotification } from "@/lib/notifications/enqueue";
import { catalogEntry, eventKeyFromLegacy, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { isAttendanceNotificationPayload, isN3NotificationPayload } from "@/lib/notifications/types";
import { eventSource } from "@/lib/notifications/settings-model";
import { notifyAttendancePunch } from "@/lib/notifications/sources/attendance-punch";
import { getDictionary, type Locale } from "@/lib/i18n";
import { tierCan } from "@/config/capabilities";

const ORG = "11111111-2222-4333-8444-555555555555";
const SESSION = "22222222-3333-4444-8555-666666666666";
const WORKER = "33333333-4444-4555-8666-777777777777";
const SITE = "44444444-5555-4666-8777-888888888888";
const BUILDING = "55555555-6666-4777-8888-999999999999";
const enqueue = vi.mocked(enqueueNotification);

type Response = { data?: unknown; error?: { code?: string; message?: string } | null };
function fakeService(tables: Record<string, Response[]>) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const res = () => {
      const queue = tables[table] ?? [];
      const next = queue.length > 1 ? queue.shift()! : (queue[0] ?? {});
      return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "not", "order", "limit", "is", "in", "gte"]) {
      builder[op] = (...args: unknown[]) => {
        filters.push({ table, op, args });
        return builder;
      };
    }
    builder.maybeSingle = () => res();
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => res().then(resolve, reject);
    return builder;
  };
  return { service: { from } as never, filters };
}
const orgFiltered = (filters: Array<{ table: string; op: string; args: unknown[] }>, table: string) =>
  filters.some((f) => f.table === table && f.op === "eq" && f.args[0] === "organization_id" && f.args[1] === ORG);
const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0 } as never);
});

describe("카탈로그 · 저장 종류", () => {
  it("출근 · 퇴근은 근태 종류에 eventKey 로 — 옛 근태 줄은 그대로", () => {
    for (const key of ["attendance.clock_in", "attendance.clock_out"]) {
      expect(catalogEntry(key)?.legacyType).toBe("attendance_activity");
      expect(eventKeyFromLegacy("attendance_activity", { eventKey: key })).toBe(key);
      expect(eventSource(key)).toBeNull();
    }
    expect(eventKeyFromLegacy("attendance_activity", { event: "correction_created" })).toBe("attendance.correction_requested");
    expect(eventKeyFromLegacy("attendance_activity", { event: "abnormal_session" })).toBe("attendance.abnormal_session");
    // 묶음 4-b 에서 이어졌다.
    expect(eventSource("attendance.late")).toBeNull();
    expect(eventSource("checkout.completed")).toBe("self_checkin"); // 셀프 체크인을 켠 회사만
  });
});

describe("엔진 — attendance.manage 가진 사람만", () => {
  const entry = (key: string): NotificationCatalogEntry => catalogEntry(key)!;
  const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
  const ADMIN2: RecipientMember = { userId: "admin2", tier: "admin" };
  const MANAGER: RecipientMember = { userId: "manager", tier: "manager" };
  const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
  const ctx = (over: Partial<RecipientContext> = {}): RecipientContext => ({
    members: [ADMIN, ADMIN2, MANAGER, STAFF],
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes: 12 * 60,
    ...over,
  });
  const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

  it("전제 — 지금 attendance.manage 는 어드민만", () => {
    expect(tierCan("admin", "attendance.manage")).toBe(true);
    expect(tierCan("manager", "attendance.manage")).toBe(false);
    expect(tierCan("staff", "attendance.manage")).toBe(false);
  });

  for (const key of ["attendance.clock_in", "attendance.clock_out"]) {
    it(`${key} — 사람 따라가기한 어드민은 받고, 권한 없는 따라가기 · 찍은 본인은 빠진다`, () => {
      const plan = planRecipients(
        { entry: entry(key), followerUserIds: ["admin", "manager", "staff"], actorUserId: "staff" },
        ctx(),
      );
      expect(ids(plan)).toEqual(["admin"]);
    });

    it(`${key} — 개인 켬은 권한 있는 사람만, 찍은 사람이 어드민이면 본인은 빠진다`, () => {
      const prefs = new Map([
        ["admin2", { mode: "on" as const }],
        ["manager", { mode: "on" as const }],
        ["admin", { mode: "on" as const }],
      ]);
      expect(ids(planRecipients({ entry: entry(key), actorUserId: "admin" }, ctx({ eventPrefs: prefs })))).toEqual(["admin2"]);
    });

    it(`${key} — 따라가지도 켜지도 않았으면 아무도 안 받는다`, () => {
      expect(planRecipients({ entry: entry(key), actorUserId: "staff" }, ctx()).recipients).toEqual([]);
    });
  }

  it("건물이 있으면 건물 범위로 줄인 사람은 그 건물만", () => {
    const scopes = new Map([["admin", new Set(["b-other"])]]);
    const plan = planRecipients(
      { entry: entry("attendance.clock_in"), followerUserIds: ["admin", "admin2"], buildingId: "b-1", actorUserId: "staff" },
      ctx({ scopes }),
    );
    expect(ids(plan)).toEqual(["admin2"]);
    const noBuilding = planRecipients(
      { entry: entry("attendance.clock_in"), followerUserIds: ["admin", "admin2"], buildingId: null, actorUserId: "staff" },
      ctx({ scopes }),
    );
    expect(ids(noBuilding)).toEqual(["admin", "admin2"]);
  });
});

describe("원본 — notifyAttendancePunch", () => {
  const session = {
    id: SESSION,
    user_id: WORKER,
    operating_date: "2026-12-16",
    status: "completed",
    clock_in_at: "2026-12-16T00:05:00.000Z",
    clock_out_at: "2026-12-16T09:30:00.000Z",
    clock_in_site_id: SITE,
    clock_out_site_id: SITE,
  };
  const base = () => ({
    attendance_sessions: [{ data: session }],
    attendance_sites: [{ data: { properties: { building_id: BUILDING } } }],
    profiles: [{ data: { name: "Mina Park" } }],
    organizations: [{ data: { timezone: "America/New_York", currency_code: "USD", country_code: "US", default_locale: "en" } }],
    notification_follows: [{ data: [{ user_id: "u-f", event_key: null }, { user_id: "u-x", event_key: "attendance.clock_out" }] }],
  });

  it("출근 — 회사 시간대 시각 · 이름 · 운영일, 위치 없음, 키는 근무마다 하나", async () => {
    const { service, filters } = fakeService(base());
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "in" });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "attendance.clock_in",
      actorUserId: WORKER,
      followerUserIds: ["u-f"],
      buildingId: BUILDING,
      buildingUnknown: false,
      href: "/mobile/attendance/roster?date=2026-12-16",
      sourceType: "attendance_session",
      sourceId: SESSION,
      dedupeKey: `attendance_clock_in:${SESSION}`,
    });
    // 2026-12-16T00:05Z = 뉴욕 12/15 19:05 — 도쿄로 박지 않는다.
    expect(input.payload).toEqual({
      sessionId: SESSION,
      userId: WORKER,
      personName: "Mina Park",
      timeLabel: "19:05",
      operatingDate: "2026-12-16",
    });
    for (const table of ["attendance_sessions", "attendance_sites", "notification_follows"]) expect(orgFiltered(filters, table), table).toBe(true);
    expect(filters.some((f) => f.table === "notification_follows" && f.args[0] === "target_type" && f.args[1] === "person")).toBe(true);
  });

  it("퇴근 — 퇴근 시각 · 퇴근 사업장, 키는 출근과 따로", async () => {
    const { service } = fakeService(base());
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "out" });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({ eventKey: "attendance.clock_out", dedupeKey: `attendance_clock_out:${SESSION}` });
    expect((input.payload as { timeLabel: string }).timeLabel).toBe("04:30");
    expect([...(input.followerUserIds ?? [])].sort()).toEqual(["u-f", "u-x"]);
  });

  it("사업장에 건물이 없으면 건물 없음(범위 안 줄임) · 시간대를 못 읽으면 시각 없이", async () => {
    const tables = { ...base(), attendance_sites: [{ data: { properties: null } }], organizations: [{ error: { code: "XX", message: "boom" } }] };
    const { service } = fakeService(tables);
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "in" });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({ buildingId: null, buildingUnknown: false });
    expect((input.payload as { timeLabel: unknown }).timeLabel).toBeNull();
  });

  it("사업장을 못 읽으면 건물 모름(범위 줄인 사람에게 새지 않게)", async () => {
    const { service } = fakeService({ ...base(), attendance_sites: [{ error: { code: "XX", message: "boom" } }] });
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "in" });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ buildingId: null, buildingUnknown: true });
  });

  it("회사 시간대 값이 이상해도 보낸다 — 시각만 없이", async () => {
    const { service } = fakeService({
      ...base(),
      organizations: [{ data: { timezone: "Not/AZone", currency_code: "USD", country_code: "US", default_locale: "en" } }],
    });
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "out" });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect((enqueue.mock.calls[0]![1].payload as { timeLabel: unknown }).timeLabel).toBeNull();
  });

  it("이름이 없으면 빈 이름으로 보내고 화면이 일반 이름으로 바꾼다", async () => {
    const { service } = fakeService({ ...base(), profiles: [{ data: null }] });
    await notifyAttendancePunch(service, { organizationId: ORG, sessionId: SESSION, kind: "in" });
    const payload = enqueue.mock.calls[0]![1].payload as Record<string, unknown>;
    expect(payload.personName).toBe("");
    expect(isN3NotificationPayload({ eventKey: "attendance.clock_in", ...payload })).toBe(true);
  });

  it("근무가 없거나 퇴근이 기록되지 않았으면 안 넣는다", async () => {
    const missing = fakeService({ ...base(), attendance_sessions: [{ data: null }] });
    expect(await notifyAttendancePunch(missing.service, { organizationId: ORG, sessionId: SESSION, kind: "in" })).toBeNull();
    const open = fakeService({ ...base(), attendance_sessions: [{ data: { ...session, status: "open", clock_out_at: null } }] });
    expect(await notifyAttendancePunch(open.service, { organizationId: ORG, sessionId: SESSION, kind: "out" })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("부르는 곳 — 打刻 성공 뒤에만", () => {
  // 웹 액션과 앱 API 가 같이 부르는 본체.
  const src = read("src/lib/attendance/punch-core.ts");
  const scan = src.slice(src.indexOf("export async function punchAttendance("));

  it("출근 · 퇴근 성공 분기에서 로그 다음에 한 번씩, 그 밖(실패 · 휴게 · 정정)에서는 안 부른다", () => {
    expect(src.split("scheduleAttendancePunch(").length - 1).toBe(2);
    const callAt = (kind: string) => {
      const match = /scheduleAttendancePunch\(\{[^\n]*kind: "(in|out)"/g;
      for (const m of scan.matchAll(match)) if (m[1] === kind) return m.index!;
      return -1;
    };
    const inCall = callAt("in");
    const outCall = callAt("out");
    expect(inCall).toBeGreaterThan(-1);
    expect(outCall).toBeGreaterThan(-1);
    expect(inCall).toBeGreaterThan(scan.indexOf('await logPunch("attendance_clock_in"'));
    expect(outCall).toBeGreaterThan(scan.indexOf('await logPunch("attendance_clock_out"'));
    // 성공 로그(success: true) 다음이고, 그 뒤 첫 return 은 ok: true.
    for (const at of [inCall, outCall]) {
      expect(scan.lastIndexOf("success: true", at)).toBeGreaterThan(scan.lastIndexOf("success: false", at));
      expect(scan.slice(at, scan.indexOf("return", at) + 30)).toContain("ok: true");
    }
  });

  it("본체를 부르는 쪽(웹 액션 · 앱 API) · 휴게 · 퇴근 안내 답은 부르지 않는다 — 두 번 울리지 않게", () => {
    for (const path of ["src/app/mobile/attendance/actions.ts", "src/lib/app-api/attendance.ts", "src/lib/attendance/break-core.ts", "src/lib/attendance/reminder-core.ts"]) {
      expect(read(path), path).not.toContain("scheduleAttendancePunch");
    }
    expect(read("src/app/mobile/attendance/actions.ts")).toContain("await punchAttendance(");
    expect(read("src/lib/app-api/attendance.ts")).toContain("await punchAttendance(");
  });

  it("관리자 근태 수정 · 정정 승인은 부르지 않는다", () => {
    expect(read("src/app/admin/attendance/actions.ts")).not.toContain("scheduleAttendancePunch");
    expect(read("src/lib/attendance-corrections.ts")).not.toContain("scheduleAttendancePunch");
  });
});

describe("표시 · 주소", () => {
  const payloads = [
    { eventKey: "attendance.clock_in", sessionId: SESSION, userId: WORKER, personName: "Mina Park", timeLabel: "09:02", operatingDate: "2026-12-16" },
    { eventKey: "attendance.clock_out", sessionId: SESSION, userId: WORKER, personName: "Mina Park", timeLabel: "18:10", operatingDate: "2026-12-16" },
  ];

  it("세 언어 제목 · 이름 · 시각 · 설정 이름, 옛 근태 글로 읽히지 않음(잠금 화면 본문 없음)", () => {
    for (const payload of payloads) {
      expect(isN3NotificationPayload(payload), payload.eventKey).toBe(true);
      expect(isAttendanceNotificationPayload(payload)).toBe(false);
    }
    for (const locale of ["ko", "ja", "en"] as Locale[]) {
      for (const payload of payloads) {
        const text = eventNotificationText(payload, locale, {});
        expect(text?.title, `${locale} ${payload.eventKey}`).toBeTruthy();
        expect(text?.object).toContain("Mina Park");
        expect(text?.object).toContain(payload.timeLabel);
        const label = (getDictionary(locale).notificationSettings.events as Record<string, string>)[payload.eventKey];
        expect(label, `${locale} 설정 이름`).toBeTruthy();
      }
    }
    const noTime = eventNotificationText({ ...payloads[0], timeLabel: null }, "ko", {})!;
    expect(noTime.object).toBe("Mina Park");
    for (const locale of ["ko", "ja", "en"] as Locale[]) {
      const staff = getDictionary(locale).mobile.notifications.events.tierNames.staff;
      const blank = eventNotificationText({ ...payloads[0], personName: " " }, locale, {})!;
      expect(blank.object.startsWith(staff), locale).toBe(true);
      expect(eventNotificationText({ ...payloads[0], personName: "", timeLabel: null }, locale, {})!.object).toBe(staff);
    }
    const ko = getDictionary("ko").mobile.notifications.events as unknown as Record<string, string>;
    for (const k of ["clockInTitle", "clockOutTitle"]) expect(ko[k]).not.toMatch(/[一-鿿]/);
  });

  it("이름 · 시각이 이상하면 N3 로 보지 않는다", () => {
    expect(isN3NotificationPayload({ ...payloads[0], timeLabel: "9pm" })).toBe(false);
    expect(isN3NotificationPayload({ ...payloads[0], sessionId: 3 })).toBe(false);
  });

  it("대시보드 — 그 사람 근태(그 달), 모바일 근무표로 넘기지 않음", () => {
    const href = (payload: Record<string, unknown>) =>
      resolveAdminNotificationHref("/mobile/attendance/roster?date=2026-12-16", { payload } as never);
    expect(href(payloads[0])).toBe(`/admin/attendance/staff/${WORKER}?ym=2026-12`);
    expect(href(payloads[1])).toBe(`/admin/attendance/staff/${WORKER}?ym=2026-12`);
  });
});
