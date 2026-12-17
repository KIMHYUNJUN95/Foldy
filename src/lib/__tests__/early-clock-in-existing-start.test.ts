// 이른 출근 막기 — 출근 늦음 알림의 기준 시각은 판정을 모으기 전과 같고, 내 일정 · 출근 막기는 알림과 같은 값(2026-12-17 결정).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/notifications/sources/activity-feed", () => ({ loadTargetFollowers: vi.fn(async () => []) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn(() => null) }));

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { loadDayStart } from "@/lib/attendance-first-start-server";
import { loadMyShift, loadTodayRooms } from "@/lib/cleaning-assign/data";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { runAttendanceLateCheck } from "@/lib/notifications/sources/attendance-late";

const ORG = "org-1";
const enqueue = vi.mocked(enqueueNotification);

const assign = (user_id: string, work_date: string, created_by: string | null, created_at = "2026-12-01T00:00:00Z") => ({
  id: `${user_id}-${work_date}-${created_at}`, organization_id: ORG, user_id, work_date, created_by, created_at,
  room_key: `r-${user_id}`, property_name: "P", room_label: "101", role: "main", source: "manual",
});
const apply = (user_id: string, work_date: string, start_time: string | null, cancelled_at: string | null = null) => ({
  id: `a-${user_id}-${work_date}`, organization_id: ORG, user_id, work_date, start_time, cancelled_at, cancel_requested_at: null, created_at: "2026-12-01T00:00:00Z",
});

function tables(day: string) {
  return {
    attendance_sessions: [{ id: "old", organization_id: ORG, user_id: "zz", operating_date: "2026-12-10", clock_in_at: "2026-12-10T00:00:00Z", invalidated_at: null }],
    cleaning_assignments: [
      assign("applied", day, "boss"),
      assign("person", day, "boss"),
      // 첫 줄 담당이 정한다 — 나중 줄(other)의 값은 쓰지 않는다.
      assign("person", day, "other", "2026-12-02T00:00:00Z"),
      assign("site", day, "boss"),
      assign("company", day, null),
      assign("none", day, "boss"),
    ],
    cleaning_shift_applications: [apply("applied", day, "07:30"), apply("person", day, null)],
    cleaning_staff_profiles: [
      { organization_id: ORG, owner_id: "boss", user_id: "applied", default_start_time: "10:00" },
      { organization_id: ORG, owner_id: "boss", user_id: "person", default_start_time: "08:15" },
      { organization_id: ORG, owner_id: "other", user_id: "person", default_start_time: "06:00" },
    ],
    memberships: [
      { organization_id: ORG, user_id: "applied", team_id: "t", home_site_id: "s1" },
      { organization_id: ORG, user_id: "person", team_id: "t", home_site_id: "s1" },
      { organization_id: ORG, user_id: "site", team_id: "t", home_site_id: "s1" },
      { organization_id: ORG, user_id: "company", team_id: "t", home_site_id: null },
      { organization_id: ORG, user_id: "none", team_id: null, home_site_id: "s1" },
    ],
    notification_org_settings: [],
    profiles: [],
    teams: [{ id: "t", organization_id: ORG, kind: "field" }],
    work_conditions: [
      { organization_id: ORG, site_id: null, team_kind: "field", first_start_time: "08:45" },
      { organization_id: ORG, site_id: "s1", team_kind: "field", first_start_time: "08:30" },
    ],
  };
}

const EXPECTED = { applied: "07:30", company: "08:45", none: "09:00", person: "08:15", site: "08:30" };

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued" } as never);
});

describe("시작 시각 판정 고정", () => {
  it("출근 늦음 알림 — 신청 · 담당 · 지점 · 회사 · 09:00", async () => {
    const fake = createFakeSupabase(tables("2026-12-17"));
    await runAttendanceLateCheck(fake.client as never, { organizationId: ORG, now: new Date("2026-12-17T01:00:00Z") });
    const got = Object.fromEntries(enqueue.mock.calls.map(([, input]) => [(input as unknown as { subjectUserIds: string[] }).subjectUserIds[0], (input as unknown as { payload: { startTime: string } }).payload.startTime]));
    expect(got).toEqual(EXPECTED);
  });

  it("내 일정 — 같은 순서, 취소한 신청의 시각은 쓰지 않고 다음 단계(담당 값)로", async () => {
    const seed = tables("2026-12-10");
    seed.cleaning_assignments.push(assign("person", "2026-12-11", "boss"));
    seed.cleaning_shift_applications.push(apply("person", "2026-12-11", "07:00", "2026-12-09T00:00:00Z"));
    for (const [userId, label] of Object.entries(EXPECTED)) {
      const fake = createFakeSupabase(seed);
      const shift = await loadMyShift(fake.client as never, ORG, userId, "2026-12", "2026-12-17");
      const [h, m] = label.split(":").map(Number);
      expect([userId, shift.details.find((d) => d.date === "2026-12-10")?.startMinutes]).toEqual([userId, h! * 60 + m!]);
      if (userId === "person") expect(shift.details.find((d) => d.date === "2026-12-11")).toMatchObject({ cancelled: true, startMinutes: 495 });
    }
  });
});

describe("세 곳이 같은 값 — 출근 막기 · 내 일정 · 출근 늦음 알림", () => {
  const DAY = "2026-12-17";
  const minutes = (label: string) => Number(label.slice(0, 2)) * 60 + Number(label.slice(3));
  type Seed = ReturnType<typeof tables> & { cleaning_sessions: Record<string, unknown>[] };
  const seedOf = (over: Partial<Seed>): Seed => ({ ...tables(DAY), cleaning_assignments: [], cleaning_sessions: [], cleaning_shift_applications: [], ...over });
  /** 그 방에 본인 기록이 있으면 방 목록에 없어도 유령이 아니다(C14). */
  const record = (user: string, room_key: string) => ({ id: `c-${room_key}`, organization_id: ORG, cleaning_date: DAY, staff_user_id: user, room_key, room_label: "P 102", status: "completed", closed_without_cleaning: false });

  async function read(seed: Seed, userId = "person") {
    enqueue.mockClear();
    const client = () => createFakeSupabase(structuredClone(seed)).client as never;
    const shift = (await loadMyShift(client(), ORG, userId, "2026-12", DAY)).details.find((d) => d.date === DAY);
    const today = await loadTodayRooms(client(), ORG, userId, DAY);
    await runAttendanceLateCheck(client(), { organizationId: ORG, now: new Date("2026-12-17T06:00:00Z") });
    const sent = enqueue.mock.calls.map(([, input]) => input as unknown as { subjectUserIds: string[]; payload: { startTime: string } }).find((i) => i.subjectUserIds[0] === userId);
    return { gate: (await loadDayStart(client(), ORG, userId, DAY)).minutes, late: sent ? minutes(sent.payload.startTime) : null, shift, today };
  }

  it("첫 배정이 유령 — 시각은 그 담당 값, 유령 방은 내 일정에 안 보인다", async () => {
    const got = await read(seedOf({
      cleaning_assignments: [
        { ...assign("person", DAY, "boss"), room_key: "ghost" },
        { ...assign("person", DAY, "other", "2026-12-02T00:00:00Z"), room_key: "live", room_label: "102" },
      ],
      cleaning_sessions: [record("person", "live")],
    }));
    expect([got.gate, got.shift?.startMinutes, got.today.startMinutes, got.late]).toEqual([495, 495, 495, 495]);
    expect(got.shift?.rooms.map((room) => room.roomKey)).toEqual(["live"]);
  });

  it("남은 배정이 모두 유령이면 방 · 상태는 그대로 비고 시각만 같다", async () => {
    const got = await read(seedOf({ cleaning_assignments: [assign("person", DAY, "boss")], cleaning_shift_applications: [apply("person", DAY, null)] }));
    expect([got.gate, got.shift?.startMinutes, got.late]).toEqual([495, 495, 495]);
    expect(got.shift?.rooms).toEqual([]);
    expect(got.shift?.state).not.toBe("assigned");
  });

  it.each([[["b", "a"]], [["a", "b"]]])("만든 시각이 같으면 줄 순서(%s)와 상관없이 같은 담당", async (order) => {
    const rows = { a: { ...assign("person", DAY, "other"), id: "a" }, b: { ...assign("person", DAY, "boss"), id: "b" } };
    const got = await read(seedOf({ cleaning_assignments: order.map((id) => rows[id as "a" | "b"]), cleaning_shift_applications: [apply("person", DAY, null)] }));
    expect([got.gate, got.shift?.startMinutes, got.today.startMinutes, got.late]).toEqual([360, 360, 360, 360]);
  });

  it("취소한 신청 — 출근 막기와 내 일정이 같고, 알림은 지금처럼 보내지 않는다", async () => {
    const got = await read(seedOf({ cleaning_assignments: [assign("person", DAY, "boss")], cleaning_shift_applications: [apply("person", DAY, "07:00", "2026-12-16T00:00:00Z")] }));
    expect([got.gate, got.shift?.startMinutes, got.today.startMinutes, got.late]).toEqual([495, 495, 495, null]);
    expect(got.shift?.cancelled).toBe(true);
  });
});
