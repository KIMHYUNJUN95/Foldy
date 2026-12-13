// 알림 N3 — 아침 요약(summary.morning): 0 인 부분 빼기 · 모두 0 이면 안 보냄 · 권한(단계)별 부분 · 빈 회사 · 오늘 이미 받은 사람.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ enqueued: [] as Record<string, unknown>[] }));
vi.mock("@/lib/notifications/enqueue", () => ({
  enqueueNotification: async (_s: unknown, input: Record<string, unknown>) => {
    state.enqueued.push(input);
    return { status: "queued", created: 1, failed: 0, pushQueued: 0, pushFailed: 0, plan: {}, incidentKey: null };
  },
}));

import { tierCan } from "@/config/capabilities";
import {
  buildMorningSummaryPayload,
  runMorningSummaryForOrg,
  type MorningSummaryFacts,
  type MorningSummaryResult,
} from "@/lib/notifications/morning-summary";
import { isWithinReferenceWindow, referenceWindowDay, rotateForTick } from "@/lib/notifications/scheduled-orgs";

const DAY = "2026-12-13";

function facts(over: Partial<MorningSummaryFacts> = {}): MorningSummaryFacts {
  return {
    dayKey: DAY,
    checkins: 0,
    checkouts: 0,
    cleaningsTotal: 0,
    cleaningsByUser: new Map(),
    scheduledStaffUserIds: [],
    staffNames: new Map(),
    ...over,
  };
}

describe("아침 요약 — 한 사람 내용(순수)", () => {
  it("0 인 부분은 빼고, 모두 0 이면 null(안 보냄)", () => {
    expect(buildMorningSummaryPayload({ userId: "a", tier: "admin" }, facts(), 0)).toBeNull();
    const p = buildMorningSummaryPayload({ userId: "a", tier: "admin" }, facts({ checkins: 3 }), 0);
    expect(p).toEqual({ eventKey: "summary.morning", dayKey: DAY, checkins: 3 });
  });

  it("어드민 단계는 체크인 · 체크아웃 · 전체 청소 · 근무 예정 인원 · 이름 · 요약 수", () => {
    const p = buildMorningSummaryPayload(
      { userId: "a", tier: "admin" },
      facts({
        checkins: 2,
        checkouts: 1,
        cleaningsTotal: 4,
        cleaningsByUser: new Map([["s1", 3], ["s2", 1]]),
        scheduledStaffUserIds: ["s1", "s2"],
        staffNames: new Map([["s1", "Yamada"], ["s2", "Ito"]]),
      }),
      5,
    );
    expect(p).toEqual({
      eventKey: "summary.morning",
      dayKey: DAY,
      checkins: 2,
      checkouts: 1,
      cleanings: 4,
      scheduledStaff: 2,
      scheduledStaffNames: ["Ito", "Yamada"],
      digestCount: 5,
    });
  });

  it("권한이 없는 부분은 넣지 않는다 — 스태프는 본인 배정 청소 · 본인 요약 수만", () => {
    expect(tierCan("staff", "ops_calendar.write")).toBe(false);
    expect(tierCan("staff", "cleaning.read_all")).toBe(false);
    expect(tierCan("staff", "cleaning.assign")).toBe(false);
    const f = facts({
      checkins: 2,
      checkouts: 1,
      cleaningsTotal: 4,
      cleaningsByUser: new Map([["s1", 3], ["s2", 1]]),
      scheduledStaffUserIds: ["s1", "s2"],
      staffNames: new Map([["s1", "Yamada"]]),
    });
    expect(buildMorningSummaryPayload({ userId: "s1", tier: "staff" }, f, 0)).toEqual({
      eventKey: "summary.morning",
      dayKey: DAY,
      cleanings: 3,
    });
    expect(buildMorningSummaryPayload({ userId: "s9", tier: "staff" }, f, 0)).toBeNull();
    expect(buildMorningSummaryPayload({ userId: "s9", tier: "staff" }, f, 2)).toEqual({
      eventKey: "summary.morning",
      dayKey: DAY,
      digestCount: 2,
    });
  });

  it("이름은 attendance.manage 가 있을 때만(인원 수는 cleaning.assign)", () => {
    const f = facts({ scheduledStaffUserIds: ["s1"], staffNames: new Map([["s1", "Yamada"]]) });
    const mgr = buildMorningSummaryPayload({ userId: "m", tier: "manager" }, f, 0);
    if (tierCan("manager", "cleaning.assign")) {
      expect(mgr?.scheduledStaff).toBe(1);
      expect(mgr?.scheduledStaffNames === undefined).toBe(!tierCan("manager", "attendance.manage"));
    } else {
      expect(mgr).toBeNull();
    }
  });
});

describe("기준 시각 창(회사 시간대)", () => {
  it("기준 시각부터 창 끝 전까지만, 자정 넘김 포함", () => {
    expect(isWithinReferenceWindow(480, 480, 60)).toBe(true);
    expect(isWithinReferenceWindow(539, 480, 60)).toBe(true);
    expect(isWithinReferenceWindow(540, 480, 60)).toBe(false);
    expect(isWithinReferenceWindow(479, 480, 60)).toBe(false);
    expect(isWithinReferenceWindow(5, 1410, 60)).toBe(true);
    expect(isWithinReferenceWindow(1409, 1410, 60)).toBe(false);
  });
  it("자정을 넘긴 창(23:30 + 60분)의 0시 뒤 틱은 기준 시각이 있던 날 키 — 다음 날 몫으로 한 번 더 가지 않는다", () => {
    expect(referenceWindowDay(1410, "2026-12-13", 1410, 60)).toBe("2026-12-13");
    expect(referenceWindowDay(1439, "2026-12-13", 1410, 60)).toBe("2026-12-13");
    expect(referenceWindowDay(0, "2026-12-14", 1410, 60)).toBe("2026-12-13");
    expect(referenceWindowDay(29, "2026-12-14", 1410, 60)).toBe("2026-12-13");
    expect(referenceWindowDay(30, "2026-12-14", 1410, 60)).toBeNull();
    expect(referenceWindowDay(1409, "2026-12-14", 1410, 60)).toBeNull();
    // 월 · 해 넘김도 날짜 계산만.
    expect(referenceWindowDay(10, "2027-01-01", 1410, 60)).toBe("2026-12-31");
    expect(referenceWindowDay(480, "2026-12-13", 480, 60)).toBe("2026-12-13");
  });
});

describe("회사 순서 돌리기", () => {
  const ids = ["a", "b", "c", "d", "e"];
  it("같은 틱이면 같은 순서 · 원형 순서 유지 · 빠지는 회사 없음", () => {
    const now = new Date("2026-12-13T00:05:00Z");
    const one = rotateForTick(ids, now, 60);
    expect(rotateForTick(ids, now, 60)).toEqual(one);
    expect([...one].sort()).toEqual(ids);
    const start = ids.indexOf(one[0]);
    expect(one).toEqual([...ids.slice(start), ...ids.slice(0, start)]);
  });
  it("틱이 바뀌면 시작점이 바뀐다 — 하루 안에 맨 앞이 여러 회사로 돈다", () => {
    const firsts = new Set<string>();
    for (let h = 0; h < 24; h += 1) firsts.add(rotateForTick(ids, new Date(Date.UTC(2026, 11, 13, h, 5)), 60)[0]);
    expect(firsts.size).toBeGreaterThan(1);
  });
});

/** 표마다 결과를 정해 두는 체인 목(모든 필터 메서드는 체인을 돌려준다). 조직 조건이 붙었는지도 기록한다. */
function fakeService(tables: Record<string, { data?: unknown[]; count?: number }>, members: { user_id: string; tier: string }[]) {
  const orgFilters: string[] = [];
  const chain = (table: string) => {
    const result = { data: tables[table]?.data ?? [], count: tables[table]?.count ?? 0, error: null };
    const q: Record<string, unknown> = {};
    for (const m of ["select", "not", "in", "gte", "gt", "neq", "contains", "order", "limit", "range"]) q[m] = () => q;
    q.eq = (col: string, value: unknown) => {
      if (col === "organization_id") orgFilters.push(`${table}=${String(value)}`);
      return q;
    };
    q.then = (resolve: (v: unknown) => unknown) => resolve(result);
    return q;
  };
  return {
    orgFilters,
    client: {
      from: chain,
      rpc: async () => ({ data: members, error: null }),
    } as never,
  };
}

function emptyResult(): MorningSummaryResult {
  return { organizations: 0, failedOrganizations: 0, sent: 0, alreadySent: 0, empty: 0, skipped: 0, failed: 0, deferredOrganizations: 0 };
}

beforeEach(() => {
  state.enqueued = [];
});

describe("아침 요약 — 회사 하나 돌리기", () => {
  const now = new Date("2026-12-12T23:10:00Z");

  it("빈 회사(멤버 없음)는 아무것도 안 보낸다", async () => {
    const f = fakeService({}, []);
    const r = emptyResult();
    await runMorningSummaryForOrg(f.client, { organizationId: "org-1", today: DAY }, now, r);
    expect(state.enqueued).toHaveLength(0);
    expect(r).toEqual(emptyResult());
  });

  it("멤버는 있어도 첫날 데이터가 없으면 모두 0 → 보내지 않음", async () => {
    const f = fakeService({}, [{ user_id: "a", tier: "admin" }, { user_id: "s", tier: "staff" }]);
    const r = emptyResult();
    await runMorningSummaryForOrg(f.client, { organizationId: "org-1", today: DAY }, now, r);
    expect(state.enqueued).toHaveLength(0);
    expect(r.empty).toBe(2);
  });

  it("사람마다 하나씩 · 회사 날짜 dedupe · /mobile/notifications · 모든 읽기에 회사 조건", async () => {
    const f = fakeService(
      {
        reservations: { count: 2 },
        cleaning_assignments: { data: [{ user_id: "s", room_key: "r1" }] },
        profiles: { data: [{ id: "s", name: "Ito" }] },
      },
      [{ user_id: "a", tier: "admin" }, { user_id: "s", tier: "staff" }],
    );
    const r = emptyResult();
    await runMorningSummaryForOrg(f.client, { organizationId: "org-1", today: DAY }, now, r);
    expect(r.sent).toBe(2);
    expect(state.enqueued.map((e) => e.subjectUserIds)).toEqual([["a"], ["s"]]);
    expect(state.enqueued[0]).toMatchObject({
      organizationId: "org-1",
      eventKey: "summary.morning",
      href: "/mobile/notifications",
      sourceType: "notification_summary",
      sourceId: "org-1",
      dedupeKey: `summary_morning:org-1:${DAY}`,
      payload: { eventKey: "summary.morning", dayKey: DAY, checkins: 2, checkouts: 2, cleanings: 1 },
    });
    expect(state.enqueued[1]).toMatchObject({ payload: { eventKey: "summary.morning", dayKey: DAY, cleanings: 1 } });
    for (const table of ["notifications", "reservations", "cleaning_assignments"]) {
      expect(f.orgFilters, table).toContain(`${table}=org-1`);
    }
  });

  it("오늘 이미 받은 사람은 건너뛴다", async () => {
    const f = fakeService(
      {
        reservations: { count: 1 },
        notifications: {
          data: [{ recipient_user_id: "a", dedupe_key: `summary_morning:org-1:${DAY}:a`, created_at: "2026-12-12T23:00:00Z" }],
        },
      },
      [{ user_id: "a", tier: "admin" }],
    );
    const r = emptyResult();
    await runMorningSummaryForOrg(f.client, { organizationId: "org-1", today: DAY }, now, r);
    expect(state.enqueued).toHaveLength(0);
    expect(r.alreadySent).toBe(1);
  });

  it("떠난 사람의 남은 배정 줄은 근무 예정 인원 · 이름에서 빠진다(방 수는 그대로)", async () => {
    const f = fakeService(
      {
        cleaning_assignments: {
          data: [
            { user_id: "s", room_key: "r1" },
            { user_id: "gone", room_key: "r2" },
          ],
        },
        profiles: { data: [{ id: "s", name: "Ito" }, { id: "gone", name: "Old" }] },
      },
      [{ user_id: "a", tier: "admin" }, { user_id: "s", tier: "staff" }],
    );
    const r = emptyResult();
    await runMorningSummaryForOrg(f.client, { organizationId: "org-1", today: DAY }, now, r);
    expect(state.enqueued[0]).toMatchObject({ payload: { cleanings: 2, scheduledStaff: 1, scheduledStaffNames: ["Ito"] } });
  });
});
