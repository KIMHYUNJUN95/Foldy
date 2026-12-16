// 알림 묶음 4-b 결정 반영(2026-12-16) — 늦음 날짜 = 근태 운영일 · 근태 안 쓰는 회사 · 단계 알림 보냄 표시.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));
vi.mock("@/lib/notifications/sources/activity-feed", () => ({ loadTargetFollowers: vi.fn(async () => []) }));
vi.mock("@/lib/work-conditions-server", () => ({
  loadWorkConditions: vi.fn(async () => ({})),
  loadMemberWorkContexts: vi.fn(async () => new Map()),
}));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn(async () => ({ timezone: "America/Los_Angeles" })) }));
vi.mock("@/lib/notifications/recipients-server", () => ({ notificationRecipientIdsWithCapability: async () => ["admin-1"] }));
const createResult = vi.hoisted(() => ({ failFor: null as string | null }));
vi.mock("@/lib/notifications/create", () => ({
  createNotification: vi.fn(async (_s: unknown, input: { recipientUserId: string }) =>
    input.recipientUserId === createResult.failFor ? { created: false, failed: true } : { created: true, failed: false },
  ),
}));

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { attendanceOperatingClock, attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { createNotification } from "@/lib/notifications/create";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { runIdDocumentExpiryReminders } from "@/lib/notifications/id-document-reminders";
import { ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS, runAttendanceLateCheck } from "@/lib/notifications/sources/attendance-late";
import { notifyTranslationQuota, resetTranslationQuotaMemo, translationQuotaMarkKey } from "@/lib/notifications/sources/integrations";
import { idDocExpiryMarkKey } from "@/lib/staff-documents/expiry";

const ORG = "org-1";
const enqueue = vi.mocked(enqueueNotification);
const create = vi.mocked(createNotification);

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued" } as never);
  create.mockClear();
  createResult.failFor = null;
  resetTranslationQuotaMemo();
});

describe("출근 늦음 — 날짜는 근태 운영일(출근 저장)과 같게", () => {
  // UTC 12월 17일 00:30 = 근태 운영일 12월 17일 09:30 · LA 는 아직 12월 16일 16:30.
  const NOW = new Date("2026-12-17T00:30:00Z");

  function tables(extra: { sessions?: Record<string, unknown>[] } = {}) {
    return {
      organizations: [{ id: ORG, status: "active", timezone: "America/Los_Angeles" }],
      cleaning_assignments: [
        { organization_id: ORG, work_date: "2026-12-17", user_id: "in", created_by: null, created_at: "2026-12-10T00:00:00Z" },
        { organization_id: ORG, work_date: "2026-12-17", user_id: "late", created_by: null, created_at: "2026-12-10T00:00:00Z" },
      ],
      cleaning_shift_applications: [
        { organization_id: ORG, work_date: "2026-12-17", user_id: "in", start_time: "09:00", cancelled_at: null },
        { organization_id: ORG, work_date: "2026-12-17", user_id: "late", start_time: "09:00", cancelled_at: null },
      ],
      notification_org_settings: [],
      attendance_sessions: extra.sessions ?? [
        { id: "s1", organization_id: ORG, user_id: "in", operating_date: "2026-12-17", clock_in_at: "2026-12-16T23:55:00Z", invalidated_at: null },
      ],
      profiles: [
        { id: "in", name: "In" },
        { id: "late", name: "Late" },
      ],
    };
  }

  it("근태 시계는 운영일과 같은 날짜를 준다", async () => {
    const clock = await attendanceOperatingClock(ORG, NOW);
    expect(clock).toEqual({ date: await attendanceOperatingDate(ORG, NOW), minutes: 9 * 60 + 30 });
  });

  it("LA 회사라도 이미 출근한 사람에게는 늦음이 가지 않고, 안 한 사람만 운영일 키로 한 번", async () => {
    const fake = createFakeSupabase(tables());
    await runAttendanceLateCheck(fake.client as never, { organizationId: ORG, now: NOW });
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1]).toMatchObject({
      subjectUserIds: ["late"],
      dedupeKey: "attendance_late:2026-12-17:late",
      payload: { dayKey: "2026-12-17", startTime: "09:00" },
    });
  });

  it(`근태를 안 쓰는 회사(최근 ${ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS}일 출근 기록 없음)는 보내지 않는다`, async () => {
    const none = createFakeSupabase(tables({ sessions: [] }));
    expect(await runAttendanceLateCheck(none.client as never, { organizationId: ORG, now: NOW })).toEqual([]);
    const old = createFakeSupabase(
      tables({
        sessions: [{ id: "s0", organization_id: ORG, user_id: "in", operating_date: "2026-10-01", clock_in_at: "2026-10-01T00:00:00Z", invalidated_at: null }],
      }),
    );
    expect(await runAttendanceLateCheck(old.client as never, { organizationId: ORG, now: NOW })).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("다른 회사의 출근 기록은 「근태 쓰는 회사」 판정에 섞이지 않는다", async () => {
    const fake = createFakeSupabase(
      tables({
        sessions: [{ id: "x", organization_id: "org-2", user_id: "z", operating_date: "2026-12-16", clock_in_at: "2026-12-16T00:00:00Z", invalidated_at: null }],
      }),
    );
    expect(await runAttendanceLateCheck(fake.client as never, { organizationId: ORG, now: NOW })).toEqual([]);
  });
});

describe("재류카드 만료 단계 — 보관 기간과 상관없이 단계마다 한 번(보냄 표시)", () => {
  const DOC = { id: "d-1", organization_id: ORG, user_id: "u-1", expires_on: "2026-12-01", is_current: true, kind: "residence_card", status: "confirmed" };
  const base = (marks: Record<string, unknown>[] = [], doc = DOC) => ({
    staff_id_documents: [doc],
    memberships: [{ id: "m-1", organization_id: ORG, user_id: "u-1", status: "active" }],
    profiles: [{ id: "u-1", name: "A" }],
    notification_sent_marks: marks,
  });

  it("처음엔 보내고 서류 · 만료일 · 단계 표시를 남긴다", async () => {
    const fake = createFakeSupabase(base());
    const res = await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2026-12-16" });
    expect(res).toMatchObject({ due: 1, created: 2, failed: 0 });
    expect(fake.tables.notification_sent_marks).toEqual([
      expect.objectContaining({ organization_id: ORG, mark_key: idDocExpiryMarkKey("d-1", "2026-12-01", "expired") }),
    ]);
  });

  it("「만료」 표시가 있으면 알림 줄이 지워져도 다시 가지 않는다", async () => {
    const fake = createFakeSupabase(base([{ organization_id: ORG, mark_key: idDocExpiryMarkKey("d-1", "2026-12-01", "expired") }]));
    const res = await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2027-03-01" });
    expect(res.due).toBe(0);
    expect(create).not.toHaveBeenCalled();
  });

  it("카드를 바꾸면(만료일이 바뀜) 처음부터 다시 센다", async () => {
    const renewed = { ...DOC, id: "d-2", expires_on: "2027-02-10" };
    const fake = createFakeSupabase(base([{ organization_id: ORG, mark_key: idDocExpiryMarkKey("d-1", "2026-12-01", "expired") }], renewed));
    const res = await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2026-12-16" });
    expect(res.due).toBe(1);
    expect(fake.tables.notification_sent_marks.map((m) => m.mark_key)).toContain(idDocExpiryMarkKey("d-2", "2027-02-10", "d90"));
  });

  it("쓰기 실패가 있으면 표시하지 않는다(다음 날 다시)", async () => {
    createResult.failFor = "admin-1";
    const fake = createFakeSupabase(base());
    const res = await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2026-12-16" });
    expect(res.failed).toBe(1);
    expect(fake.tables.notification_sent_marks).toEqual([]);
  });

  it("다른 회사의 같은 키 표시는 막지 않는다", async () => {
    const fake = createFakeSupabase(base([{ organization_id: "org-2", mark_key: idDocExpiryMarkKey("d-1", "2026-12-01", "expired") }]));
    const res = await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2026-12-16" });
    expect(res.due).toBe(1);
  });
});

describe("번역 한도 — 그 달 한 번(보냄 표시)", () => {
  const NOW = new Date("2026-12-10T00:00:00Z");

  it("보낸 뒤 표시를 남기고, 표시가 있으면 알림 줄이 없어도 건너뛴다", async () => {
    const fake = createFakeSupabase({ notifications: [], notification_sent_marks: [] });
    await notifyTranslationQuota(fake.client as never, ORG, "platform", NOW);
    expect(enqueue).toHaveBeenCalledTimes(1);
    const key = translationQuotaMarkKey(ORG, "2026-12", "platform");
    expect(fake.tables.notification_sent_marks.map((m) => m.mark_key)).toEqual([key]);

    resetTranslationQuotaMemo();
    const later = createFakeSupabase({ notifications: [], notification_sent_marks: [{ organization_id: ORG, mark_key: key }] });
    expect(await notifyTranslationQuota(later.client as never, ORG, "platform", NOW)).toBeNull();
    expect(enqueue).toHaveBeenCalledTimes(1);
  });
});

describe("마이그레이션 202701100101 — 보냄 표시 표", () => {
  const sql = readFileSync(join(__dirname, "..", "..", "..", "supabase", "migrations", "202701100101_notif_bundle4b.sql"), "utf8");

  it("회사 id · 회사 지우면 같이 · RLS 켬 · 서비스 롤만", () => {
    expect(sql).toContain("create table if not exists public.notification_sent_marks");
    expect(sql).toMatch(/organization_id uuid not null references public\.organizations\(id\) on delete cascade/);
    expect(sql).toContain("alter table public.notification_sent_marks enable row level security;");
    expect(sql).toContain("revoke all on table public.notification_sent_marks from public, anon, authenticated;");
    expect(sql).toContain("grant select, insert, delete on table public.notification_sent_marks to service_role;");
  });
});

describe("보냄 표시 읽기 — 키가 많으면 나눠 읽기", () => {
  it(`250개 키는 100개씩 3번에 나눠 읽고, 회사로 거른다`, async () => {
    const { loadSentMarks, SENT_MARK_READ_CHUNK } = await import("@/lib/notifications/sent-marks");
    const keys = Array.from({ length: 250 }, (_, i) => `k:${i}`);
    const fake = createFakeSupabase({
      notification_sent_marks: [
        { organization_id: ORG, mark_key: "k:0" },
        { organization_id: ORG, mark_key: "k:249" },
        { organization_id: "org-2", mark_key: "k:5" },
      ],
    });
    const from = vi.spyOn(fake.client, "from");
    const sent = await loadSentMarks(fake.client as never, ORG, keys);
    expect(SENT_MARK_READ_CHUNK).toBe(100);
    expect(from.mock.calls.filter(([t]) => t === "notification_sent_marks")).toHaveLength(3);
    expect([...sent].sort()).toEqual(["k:0", "k:249"]);
  });

  it("비활성 멤버의 카드는 표시를 읽지도 않는다", async () => {
    const fake = createFakeSupabase({
      staff_id_documents: [{ id: "d-9", organization_id: ORG, user_id: "gone", expires_on: "2026-12-01", is_current: true, kind: "residence_card", status: "confirmed" }],
      memberships: [{ id: "m-9", organization_id: ORG, user_id: "gone", status: "suspended" }],
      profiles: [],
      notification_sent_marks: [],
    });
    const from = vi.spyOn(fake.client, "from");
    await runIdDocumentExpiryReminders(fake.client as never, { organizationId: ORG, today: "2026-12-16" });
    expect(from.mock.calls.some(([t]) => t === "notification_sent_marks")).toBe(false);
  });
});

describe("번역 한도 — 실패 · 받는 사람 없음", () => {
  const NOW = new Date("2026-12-10T00:00:00Z");

  it("쓰기 실패가 있으면 표시하지 않는다", async () => {
    enqueue.mockResolvedValueOnce({ status: "queued", created: 1, failed: 1 } as never);
    const fake = createFakeSupabase({ notifications: [], notification_sent_marks: [] });
    await notifyTranslationQuota(fake.client as never, ORG, "platform", NOW);
    expect(fake.tables.notification_sent_marks).toEqual([]);
  });

  it("받는 사람 없음(skipped)은 표시 없이 메모리만 — 같은 인스턴스에선 다시 안 돈다", async () => {
    enqueue.mockResolvedValueOnce({ status: "skipped", reason: "suppressed" } as never);
    const fake = createFakeSupabase({ notifications: [], notification_sent_marks: [] });
    await notifyTranslationQuota(fake.client as never, ORG, "platform", NOW);
    expect(await notifyTranslationQuota(fake.client as never, ORG, "platform", NOW)).toBeNull();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(fake.tables.notification_sent_marks).toEqual([]);
  });
});
