// 안 닫힌 근무 알림 — 알림함에서 지워도(하드 삭제 = dedupe 키도 사라짐) 같은 단계가 다시 가지 않는다(2026-12-17, 보냄 표시).
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "./fake-supabase";

vi.mock("server-only", () => ({}));

type Input = { organizationId: string; recipientUserIds?: string[]; subjectUserIds?: string[]; dedupeKey: string };
const state = vi.hoisted(() => ({
  rows: new Set<string>(),
  failFor: new Set<string>(),
  sent: [] as string[],
  adminsFail: new Set<string>(),
  suppressed: false,
}));

// 엔진 흉내 — 알림 줄은 `${dedupeKey}:${userId}` 하나, 이미 있으면 새로 넣지 않는다(23505 = 실패 아님).
vi.mock("@/lib/notifications/enqueue", () => ({
  closeNotificationIncident: vi.fn(),
  enqueueNotification: vi.fn(async (_s: unknown, input: Input) => {
    const recipients = state.suppressed ? [] : (input.recipientUserIds ?? input.subjectUserIds ?? []);
    if (recipients.length === 0) return { status: "skipped", reason: "suppressed" };
    let created = 0;
    let failed = 0;
    for (const userId of recipients) {
      const key = `${input.dedupeKey}:${userId}`;
      if (state.failFor.has(userId)) failed += 1;
      else if (!state.rows.has(key)) {
        state.rows.add(key);
        state.sent.push(key);
        created += 1;
      }
    }
    if (failed === recipients.length) return { status: "failed", reason: "insert_failed", failed };
    return { status: "queued", created, failed, pushQueued: 0, pushFailed: 0, plan: { recipients: recipients.map((userId) => ({ userId })) } };
  }),
}));
vi.mock("@/lib/attendance-review", () => ({
  getMemberIdsWithCapability: async (_s: unknown, orgId: string) => {
    if (state.adminsFail.has(orgId)) throw new Error("admins unreadable");
    return ["admin-1", "admin-2"];
  },
}));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: async () => ({ timezone: "Asia/Tokyo" }) }));
vi.mock("@/lib/notifications/engine-server", () => ({ loadEventReferenceMinutes: async () => 0 }));

import { runAttendanceReminders } from "@/lib/notifications/attendance-reminders";

const NOW = new Date("2026-12-11T03:00:00Z");
const session = (id: string, org = "org-1", date = "2026-12-10") => ({
  id, organization_id: org, user_id: `u-${id}`, operating_date: date, status: "open",
});
const ADMIN = ["attendance_stale:s1:first:admin-1", "attendance_stale:s1:first:admin-2"];
const SELF = "attendance_stale_self:s1:first:u-s1";

function setup(sessions = [session("s1")]) {
  const fake = createFakeSupabase({ attendance_sessions: sessions, profiles: [], notification_sent_marks: [] });
  const marks = () => fake.tables.notification_sent_marks.map((m) => `${m.organization_id}|${m.mark_key}`).sort();
  return { client: fake.client as never, marks };
}

/** 보냄 표시 표만 읽기 · 쓰기 오류로(표 없음 · 잠깐 끊김). `org` 를 주면 그 회사만. */
function withMarkError(client: { from: (t: string) => unknown }, code: string, org?: string) {
  return {
    from: (table: string) => {
      if (table !== "notification_sent_marks") return client.from(table);
      const error = { code };
      const real = client.from(table) as { select: (c: string) => { eq: (c: string, v: string) => unknown }; insert: (r: unknown) => unknown };
      return {
        select: (columns: string) => ({
          eq: (column: string, value: string) =>
            org && value !== org ? real.select(columns).eq(column, value) : { in: async () => ({ data: null, error }) },
        }),
        insert: async (row: { organization_id: string }) => (org && row.organization_id !== org ? real.insert(row) : { error }),
      };
    },
  } as never;
}

beforeEach(() => {
  state.rows.clear();
  state.failFor.clear();
  state.adminsFail.clear();
  state.sent = [];
  state.suppressed = false;
});

describe("안 닫힌 근무 — 단계마다 한 번(보냄 표시)", () => {
  it("보낸 뒤 알림 줄을 모두 지워도 다음 틱에 다시 가지 않는다", async () => {
    const { client, marks } = setup();
    expect(await runAttendanceReminders(client, { now: NOW })).toMatchObject({ abnormalAlerts: 1, selfAlerts: 1 });
    expect(state.sent).toEqual([...ADMIN, SELF]);
    expect(marks()).toEqual(["org-1|attendance_stale:s1:first", "org-1|attendance_stale_self:s1:first"]);

    state.rows.clear();
    state.sent = [];
    expect(await runAttendanceReminders(client, { now: NOW })).toMatchObject({ abnormalAlerts: 0, selfAlerts: 0 });
    expect(state.sent).toEqual([]);
  });

  it("두 번째 단계는 첫 단계 표시와 상관없이 간다", async () => {
    const { client } = setup();
    await runAttendanceReminders(client, { now: NOW });
    state.sent = [];
    await runAttendanceReminders(client, { now: new Date("2026-12-14T03:00:00Z") });
    expect(state.sent).toEqual(["attendance_stale:s1:second:admin-1", "attendance_stale:s1:second:admin-2", "attendance_stale_self:s1:second:u-s1"]);
  });

  it("관리자 한 명이라도 실패하면 관리자 표시는 안 남기고 다음 틱에 다시 — 본인 표시는 따로", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client, marks } = setup();
    state.failFor.add("admin-2");
    await runAttendanceReminders(client, { now: NOW });
    expect(marks()).toEqual(["org-1|attendance_stale_self:s1:first"]);

    state.failFor.clear();
    state.sent = [];
    await runAttendanceReminders(client, { now: NOW });
    expect(state.sent).toEqual([ADMIN[1]]);
    expect(marks()).toHaveLength(2);
    errors.mockRestore();
  });

  it("본인 알림이 실패하면 본인만 다시", async () => {
    const { client, marks } = setup();
    state.failFor.add("u-s1");
    await runAttendanceReminders(client, { now: NOW });
    expect(marks()).toEqual(["org-1|attendance_stale:s1:first"]);
    state.failFor.clear();
    state.sent = [];
    await runAttendanceReminders(client, { now: NOW });
    expect(state.sent).toEqual([SELF]);
  });

  it("받을 사람이 없거나 꺼져 있으면 표시하지 않는다(켜면 그 단계 안에서 간다)", async () => {
    const { client, marks } = setup();
    state.suppressed = true;
    await runAttendanceReminders(client, { now: NOW });
    expect(marks()).toEqual([]);
  });

  it("예전에 보낸 줄만 있고 표시가 없으면(배포 직후) 표시만 채운다", async () => {
    const { client, marks } = setup();
    for (const key of [...ADMIN, SELF]) state.rows.add(key);
    await runAttendanceReminders(client, { now: NOW });
    expect(state.sent).toEqual([]);
    expect(marks()).toHaveLength(2);
  });

  it("표가 아직 없으면 예전처럼 알림 줄의 중복 키만으로 돈다", async () => {
    const client = withMarkError(setup().client, "42P01");
    await runAttendanceReminders(client, { now: NOW });
    await runAttendanceReminders(client, { now: NOW });
    expect(state.sent).toEqual([...ADMIN, SELF]);
  });

  it.each(["표시", "관리자 목록"])("%s 읽기 오류 — 그 회사의 지난 근무 알림만 쉬고, 같은 날 퇴근 안내 · 다른 회사는 그대로", async (what) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const { client } = setup([session("s1"), session("s2", "org-1", "2026-12-11"), session("s3", "org-2")]);
    if (what !== "표시") state.adminsFail.add("org-1");
    const r = await runAttendanceReminders(what === "표시" ? withMarkError(client, "57014", "org-1") : client, { now: NOW });
    expect(r.remindersCreated).toBe(1);
    // 회사 순서는 틱마다 돈다(`rotateForTick`) — 보낸 것 전체를 순서 없이 맞춘다.
    expect([...state.sent].sort()).toEqual([
      "attendance_open_reminder:2026-12-11:u-s2",
      "attendance_stale:s3:first:admin-1",
      "attendance_stale:s3:first:admin-2",
      "attendance_stale_self:s3:first:u-s3",
    ]);
    expect(errors).toHaveBeenCalled();
    errors.mockRestore();
  });
});
