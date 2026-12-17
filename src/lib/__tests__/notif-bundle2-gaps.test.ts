// 알림 연결 묶음 2 — 남은 차이 두 개(2026-12-16).
// ① `cleaning.assignment_changed`: 일괄 배정(제안대로 넣기 · 달 적용 · 방 추가 + 사람) · 예약 취소로 사라진 배정 방 → 당사자.
// ② 근태 지난 날짜 열린 근무(`attendance.abnormal_session`) → 관리자에 더해 당사자 본인도(이름 없는 본인용 글).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn(async () => ({ timezone: "America/New_York" })) }));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: vi.fn(async () => ({
    lookup: (name: string) => (name === "Harbor A" ? { id: "b-1" } : null),
    byKey: new Map([["harbor-a", { canonicalName: "Harbor A" }]]),
  })),
}));
vi.mock("@/lib/cleaning-assign/rooms", () => ({ loadAssignDayRooms: vi.fn(async () => []) }));
vi.mock("@/lib/cleaning-assign/room-key", () => ({
  physicalKeyOf: (propertyName: string, roomLabel: string) => ({ roomKey: `${propertyName}|${roomLabel}`, propertyName, roomLabel }),
}));

import { enqueueNotification } from "@/lib/notifications/enqueue";
import { loadAssignDayRooms } from "@/lib/cleaning-assign/rooms";
import {
  assignedNotices,
  notifyCleaningAssignmentChanged,
  notifyCleaningRoomCancelled,
} from "@/lib/notifications/sources/cleaning";
import { createAttendanceStaleSessionSelfNotice } from "@/lib/notifications/create";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { getNotificationDisplay } from "@/lib/notifications/display";
import { buildNotificationViews } from "@/lib/notifications/brief";
import { buildPushMessage } from "@/lib/notifications/web-push-sender";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { isN3NotificationPayload } from "@/lib/notifications/types";
import type { Locale } from "@/lib/i18n";

const ORG = "11111111-2222-4333-8444-555555555555";
const RES = "33333333-4444-4555-8666-777777777777";
const enqueue = vi.mocked(enqueueNotification);
const dayRooms = vi.mocked(loadAssignDayRooms);
const read = (file: string) => readFileSync(join(process.cwd(), file), "utf8");

type Response = { data?: unknown; error?: { code?: string } | null };
function fakeService(tables: Record<string, Response[]>) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const res = () => {
      const queue = tables[table] ?? [];
      const next = queue.length > 1 ? queue.shift()! : (queue[0] ?? {});
      return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "in", "gte", "lte", "order", "limit"]) {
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

beforeEach(() => {
  enqueue.mockReset();
  dayRooms.mockReset();
  dayRooms.mockResolvedValue([]);
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0, plan: { recipients: [{ userId: "u-1" }] } } as never);
});

describe("① 일괄 배정 → 사람마다 알림 하나", () => {
  it("제안대로 넣기(하루) — 사람마다 그날 방을 묶어 하나", () => {
    const notices = assignedNotices(ORG, "boss", [
      { work_date: "2026-12-20", user_id: "u-1", property_name: "Harbor A", room_label: "201" },
      { work_date: "2026-12-20", user_id: "u-2", property_name: "Harbor A", room_label: "202" },
      { work_date: "2026-12-20", user_id: "u-1", property_name: "Harbor A", room_label: "203" },
    ]);
    expect(notices).toEqual([
      { organizationId: ORG, actorUserId: "boss", userId: "u-1", kind: "assigned", workDate: "2026-12-20", rooms: [{ propertyName: "Harbor A", roomLabel: "201" }, { propertyName: "Harbor A", roomLabel: "203" }] },
      { organizationId: ORG, actorUserId: "boss", userId: "u-2", kind: "assigned", workDate: "2026-12-20", rooms: [{ propertyName: "Harbor A", roomLabel: "202" }] },
    ]);
  });

  it("달 적용 — 날마다가 아니라 사람마다 하나, 첫날 ~ 마지막 날 범위", () => {
    const notices = assignedNotices(ORG, "boss", [
      { work_date: "2026-12-28", user_id: "u-1", property_name: "Harbor A", room_label: "202" },
      { work_date: "2026-12-20", user_id: "u-1", property_name: "Harbor A", room_label: "201" },
      { work_date: "2026-12-24", user_id: "u-1", property_name: "Harbor A", room_label: "203" },
    ]);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ workDate: "2026-12-20", lastWorkDate: "2026-12-28" });
    expect(notices[0]!.rooms[0]).toEqual({ propertyName: "Harbor A", roomLabel: "201" });
    expect(notices[0]!.rooms).toHaveLength(3);
  });

  it("한 방을 여러 날 받으면 방 수는 서로 다른 방만 — 날짜는 범위로 따로(「외 19곳」이 되지 않게)", async () => {
    const rows = Array.from({ length: 20 }, (_, i) => ({
      work_date: `2026-12-${String(i + 1).padStart(2, "0")}`,
      user_id: "u-1",
      property_name: "Harbor A",
      room_label: "201",
    }));
    const [notice] = assignedNotices(ORG, "boss", [...rows, { work_date: "2026-12-05", user_id: "u-1", property_name: "Harbor A", room_label: "202" }]);
    expect(notice!.rooms).toEqual([{ propertyName: "Harbor A", roomLabel: "201" }, { propertyName: "Harbor A", roomLabel: "202" }]);
    expect(notice).toMatchObject({ workDate: "2026-12-01", lastWorkDate: "2026-12-20" });
    const { service } = fakeService({});
    await notifyCleaningAssignmentChanged(service, notice!, { now: new Date("2026-11-30T15:00:00Z") });
    expect(enqueue.mock.calls[0]![1].payload).toMatchObject({ roomCount: 2, workDate: "2026-12-01", lastWorkDate: "2026-12-20" });
  });

  it("범위 알림은 payload 에 마지막 날을 싣고, 글은 첫날 – 마지막 날", async () => {
    const { service } = fakeService({});
    const [notice] = assignedNotices(ORG, "boss", [
      { work_date: "2026-12-20", user_id: "u-1", property_name: "Harbor A", room_label: "201" },
      { work_date: "2026-12-28", user_id: "u-1", property_name: "Harbor A", room_label: "202" },
    ]);
    await notifyCleaningAssignmentChanged(service, notice!, { now: new Date("2026-12-16T15:00:00Z") });
    const payload = enqueue.mock.calls[0]![1].payload;
    expect(payload).toMatchObject({ kind: "assigned", workDate: "2026-12-20", lastWorkDate: "2026-12-28", roomCount: 2 });
    const full = { ...payload, eventKey: "cleaning.assignment_changed" };
    expect(isN3NotificationPayload(full)).toBe(true);
    expect(isN3NotificationPayload({ ...full, lastWorkDate: 3 })).toBe(false);
    const text = eventNotificationText(full, "en", {});
    expect(text?.body).toContain("Dec 20");
    expect(text?.body).toContain("Dec 28");
  });

  it("하루짜리는 payload 에 마지막 날이 없다(지금 모양 그대로)", async () => {
    const { service } = fakeService({});
    const [notice] = assignedNotices(ORG, "boss", [{ work_date: "2026-12-20", user_id: "u-1", property_name: "Harbor A", room_label: "201" }]);
    await notifyCleaningAssignmentChanged(service, notice!, { now: new Date("2026-12-16T15:00:00Z") });
    expect(enqueue.mock.calls[0]![1].payload).not.toHaveProperty("lastWorkDate");
  });

  it("제안대로 넣기 · 달 적용 · 방 추가(사람 함께)가 같은 묶기로 부른다", () => {
    const text = read("src/app/admin/cleaning-assign/actions.ts");
    const body = (name: string) => {
      const start = text.indexOf(`async function ${name}Body(`);
      return text.slice(start, text.indexOf("\nexport async function", start));
    };
    expect(body("applyDaySuggestions")).toMatch(/scheduleCleaningAssignmentChanged\(\s*assignedNotices\(/);
    expect(body("applyMonthSuggestions")).toMatch(/scheduleCleaningAssignmentChanged\(\s*assignedNotices\(/);
    expect(body("addRoomForDay")).toMatch(/scheduleCleaningAssignmentChanged\(\s*assignedNotices\(/);
  });
});

describe("① 예약 취소로 사라진 배정 방", () => {
  const cancelled = { status: "cancelled", property_name: "Harbor A", room_label: "201", check_out_date: "2026-12-16" };
  const now = new Date("2026-12-16T15:00:00Z"); // 뉴욕 12-16 10:00

  it("배정된 사람마다 room_cancelled — 받는 사람 = 당사자 + 배정 담당, 키는 예약마다 하나(담당은 한 번만)", async () => {
    const { service, filters } = fakeService({
      reservations: [{ data: cancelled }],
      cleaning_assignments: [{ data: [{ user_id: "u-1", property_name: "Harbor A", room_label: "201" }, { user_id: "u-2", property_name: "Harbor A", room_label: "201" }] }],
    });
    const out = await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: null }, { now });
    expect(out.notified).toBe(2);
    expect(enqueue).toHaveBeenCalledTimes(2);
    const [a, b] = enqueue.mock.calls.map((c) => c[1]);
    expect(a).toMatchObject({ subjectUserIds: ["u-1"], buildingId: "b-1", payload: { kind: "room_cancelled", workDate: "2026-12-16", roomLabel: "201" } });
    expect(b).toMatchObject({ subjectUserIds: ["u-2"] });
    expect(a!.dedupeKey).toBe(`cleaning_assignment_changed:room_cancelled:2026-12-16:Harbor A|201:${RES}`);
    expect(b!.dedupeKey).toBe(a!.dedupeKey);
    // 회사로 좁혀 읽는다(service-role).
    expect(filters.filter((f) => f.op === "eq" && f.args[0] === "organization_id").map((f) => f.table)).toEqual(["reservations", "cleaning_assignments"]);
    expect(filters).toContainEqual({ table: "cleaning_assignments", op: "eq", args: ["room_key", "Harbor A|201"] });
  });

  it("넘긴 now 를 끝까지 쓴다 — 실제 시계가 퇴실 날 뒤여도(어느 날 돌려도 같은 결과)", async () => {
    vi.useFakeTimers({ now: new Date("2027-03-01T00:00:00Z"), toFake: ["Date"] });
    try {
      const { service } = fakeService({
        reservations: [{ data: cancelled }],
        cleaning_assignments: [{ data: [{ user_id: "u-1", property_name: "Harbor A", room_label: "201" }] }],
      });
      const out = await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: null }, { now });
      expect(out).toEqual({ notified: 1, failed: 0 });
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue.mock.calls[0]![1].now).toEqual(now);
    } finally {
      vi.useRealTimers();
    }
  });

  it("같은 날 그 방이 다른 예약 · 수기 방으로 아직 목록에 있으면 알리지 않는다", async () => {
    dayRooms.mockResolvedValueOnce([{ roomKey: "Harbor A|201" }] as never);
    const { service } = fakeService({
      reservations: [{ data: cancelled }],
      cleaning_assignments: [{ data: [{ user_id: "u-1", property_name: "Harbor A", room_label: "201" }] }],
    });
    await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: null }, { now });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("배정이 없으면(빈 회사 포함) 방 목록도 읽지 않는다", async () => {
    const { service } = fakeService({ reservations: [{ data: cancelled }], cleaning_assignments: [{ data: [] }] });
    await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: null }, { now });
    expect(dayRooms).not.toHaveBeenCalled();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("취소가 아닌 예약 · 회사 시간대로 지난 퇴실 날 · 날짜 없는 예약은 알리지 않는다", async () => {
    for (const row of [{ ...cancelled, status: "confirmed" }, { ...cancelled, check_out_date: "2026-12-15" }, { ...cancelled, check_out_date: null }, null]) {
      const { service } = fakeService({ reservations: [{ data: row }], cleaning_assignments: [{ data: [{ user_id: "u-1", property_name: "Harbor A", room_label: "201" }] }] });
      await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: null }, { now });
    }
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("수기 취소한 사람이 그 방 담당이면 그 사람 몫은 빼고, 한 사람이 실패해도 나머지는 넣는다", async () => {
    const { service } = fakeService({
      reservations: [{ data: cancelled }],
      cleaning_assignments: [{ data: [{ user_id: "boss", property_name: "Harbor A", room_label: "201" }, { user_id: "u-1", property_name: "Harbor A", room_label: "201" }, { user_id: "u-2", property_name: "Harbor A", room_label: "201" }] }],
    });
    enqueue.mockRejectedValueOnce(new Error("db down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await notifyCleaningRoomCancelled(service, { organizationId: ORG, reservationId: RES, actorUserId: "boss" }, { now });
    expect(enqueue.mock.calls.map((c) => c[1].subjectUserIds)).toEqual([["u-1"], ["u-2"]]);
    expect(out).toMatchObject({ notified: 2, failed: 1 });
    errors.mockRestore();
  });

  it("웹훅 처리 한 곳 · 수기 취소가 부른다(폴링 없음)", () => {
    const webhook = read("src/lib/beds24/process-webhook-booking.ts");
    const fn = webhook.slice(webhook.indexOf("export async function processBeds24WebhookBooking"));
    expect(fn.slice(0, 900)).toMatch(/scheduleCleaningRoomCancelled\(/);
    const ops = read("src/actions/ops-calendar.ts");
    expect(ops).toMatch(/scheduleCleaningRoomCancelled\(\{[^}]*reservationId: row\.id/);
  });
});

describe("② 지난 날짜 열린 근무 — 당사자 본인 알림", () => {
  it("엔진으로 당사자 한 사람에게, 이름 없이 · 근무 · 단계마다 한 번", async () => {
    const { service } = fakeService({});
    const out = await createAttendanceStaleSessionSelfNotice(service, { organizationId: ORG, userId: "u-1", sessionId: "s-1", dedupeKey: "attendance_stale_self:s-1:first" });
    expect(out).toEqual({ created: true, failed: false, delivered: true });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      eventKey: "attendance.abnormal_session",
      recipientUserIds: ["u-1"],
      href: "/mobile/attendance",
      sourceType: "attendance",
      sourceId: "s-1",
      dedupeKey: "attendance_stale_self:s-1:first",
      payload: { event: "abnormal_session", audience: "self", sessionId: "s-1" },
    });
    expect(input.payload).not.toHaveProperty("subjectName");
  });

  it("실패해도 던지지 않고 실패로 센다", async () => {
    const { service } = fakeService({});
    enqueue.mockRejectedValueOnce(new Error("db down"));
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await createAttendanceStaleSessionSelfNotice(service, { organizationId: ORG, userId: "u-1", sessionId: "s-1", dedupeKey: "attendance_stale_self:s-1:first" })).toEqual({ created: false, failed: true, delivered: false });
    errors.mockRestore();
  });

  const self = { event: "abnormal_session", audience: "self", subjectUserId: "u-1", sessionId: "s-1", eventKey: "attendance.abnormal_session" };
  const admin = { event: "abnormal_session", subjectUserId: "u-1", subjectName: "Kim Staff", sessionId: "s-1", eventKey: "attendance.abnormal_session" };
  const locales: Locale[] = ["ko", "ja", "en"];

  it("본인용 글은 세 언어 모두 관리자 글과 다르고, 이름이 없다 · 관리자 글은 그대로", () => {
    for (const locale of locales) {
      const mine = getNotificationDisplay({ type: "attendance_activity", payload: self as never }, locale);
      const theirs = getNotificationDisplay({ type: "attendance_activity", payload: admin as never }, locale);
      expect(mine.title, locale).toBeTruthy();
      expect(mine.body, locale).toBeTruthy();
      expect(mine.title).not.toBe(theirs.title);
      expect(`${mine.title} ${mine.body}`).not.toContain("{name}");
      expect(theirs.body).toContain("Kim Staff");
      const [view] = buildNotificationViews(
        [{ id: "n-1", type: "attendance_activity", payload: self, href: "/mobile/attendance", read_at: null, created_at: "2026-12-16T00:00:00Z", actor_user_id: null } as never],
        { locale, timeZone: "Asia/Tokyo" },
      ).views;
      expect(view!.title).toBeTruthy();
      expect(view!.object).not.toContain("Kim Staff");
    }
  });

  it("잠금 화면(safe) — 본인용은 고정 문구 본문, 관리자용은 본문(이름)을 싣지 않는다", () => {
    const mine = buildPushMessage({ id: "n-1", type: "attendance_activity", payload: self as never, href: "/mobile/attendance" }, "ko");
    const theirs = buildPushMessage({ id: "n-2", type: "attendance_activity", payload: admin as never, href: "/mobile/attendance" }, "ko");
    expect(mine.body).toBe(getNotificationDisplay({ type: "attendance_activity", payload: self as never }, "ko").body);
    expect(theirs.body).not.toContain("Kim Staff");
  });

  it("대시보드에서 본인용 줄은 검토 대기열로 보내지 않는다(펼침)", () => {
    expect(resolveAdminNotificationHref("/mobile/attendance", { type: "attendance_activity", payload: self })).toBeNull();
    expect(resolveAdminNotificationHref("/mobile/attendance", { type: "attendance_activity", payload: admin })).toContain("/admin/attendance/queue?filter=review");
  });
});
