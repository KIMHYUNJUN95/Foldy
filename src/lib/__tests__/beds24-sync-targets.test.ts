import { describe, expect, it, vi } from "vitest";

import {
  planBeds24ReservationTargets,
  planGuestMessagesTargets,
  pickBeds24OrganizationTarget,
  beds24RotationOffset,
  beds24DeadlinePassed,
  beds24DeadlineSignal,
  rotateBeds24Targets,
  runBeds24Targets,
  type Beds24ConnectionRow,
} from "@/lib/beds24/sync-targets";

/**
 * 0-C-2b-1 — 크론이 돌 대상 고르기(순수). 핵심 약속:
 *  ① 연결 줄이 하나도 없으면 지금과 똑같이 env 한 번 — 단 **기본 회사로 범위를 묶어서**(다른 회사 「확인 못 함」 예약을 env 토큰으로 건드리지 않게).
 *     기본 회사가 비어 있으면 env 는 돌지 않고 건너뜀 코드를 남긴다.
 *  ② 다른 회사 연결은 그 회사 연결로만(회사 고정).
 *  ③ 기본 회사가 연결 줄로 옮겨 가면 env 는 더 돌지 않는다(두 번 돌지 않게).
 *  ④ 하나가 실패해도 나머지는 돈다.
 */

const HOME = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ORG_C = "cccccccc-0000-4000-8000-000000000003";
const id = (n: number) => `0c2b1000-0000-4000-8000-00000000000${n}`;

function row(n: number, organizationId: string, purpose: Beds24ConnectionRow["purpose"], status: Beds24ConnectionRow["status"] = "connected"): Beds24ConnectionRow {
  return { id: id(n), organizationId, purpose, status };
}

describe("planBeds24ReservationTargets", () => {
  it("연결 줄 없음 + env 있음 → env 한 번 · 기본 회사로 범위", () => {
    expect(planBeds24ReservationTargets({ connections: [], homeOrganizationId: HOME, envConfigured: true })).toEqual({
      targets: [{ kind: "env", organizationId: HOME }],
      skipped: [],
    });
  });

  it("기본 회사 미설정 → env 는 돌지 않고 home_not_configured(회사 범위 없는 env 금지)", () => {
    expect(planBeds24ReservationTargets({ connections: [], homeOrganizationId: null, envConfigured: true })).toEqual({
      targets: [],
      skipped: [{ organizationId: null, reason: "home_not_configured" }],
    });
    // 한 회사 지정이어도 마찬가지
    expect(
      planBeds24ReservationTargets({ connections: [], homeOrganizationId: null, envConfigured: true, onlyOrganizationId: ORG_B }).skipped,
    ).toEqual([{ organizationId: ORG_B, reason: "home_not_configured" }]);
  });

  it("기본 회사 미설정 + 연결 줄 있음 → env 와 연결을 섞지 않음: 연결만 · env 는 건너뜀 코드", () => {
    const plan = planBeds24ReservationTargets({ connections: [row(1, ORG_B, "reservations")], homeOrganizationId: null, envConfigured: true });
    expect(plan.targets).toEqual([{ kind: "integration", organizationId: ORG_B, integrationId: id(1) }]);
    expect(plan.skipped).toEqual([{ organizationId: null, reason: "home_not_configured" }]);
  });

  it("env 없음 + 기본 회사 연결 없음 → 아무것도 안 돌고 missing_env 로 남긴다(크론 감시가 잡게)", () => {
    expect(planBeds24ReservationTargets({ connections: [], homeOrganizationId: HOME, envConfigured: false })).toEqual({
      targets: [],
      skipped: [{ organizationId: HOME, reason: "missing_env" }],
    });
  });

  it("다른 회사 연결 → env + 그 회사 연결(회사 고정) · 손님 메시지 연결 · 끊긴 줄은 대상 아님", () => {
    const plan = planBeds24ReservationTargets({
      connections: [
        row(1, ORG_B, "reservations"),
        row(2, ORG_B, "guest_messages"),
        row(3, ORG_C, "reservations", "disconnected"),
      ],
      homeOrganizationId: HOME,
      envConfigured: true,
    });
    expect(plan.targets).toEqual([
      { kind: "env", organizationId: HOME },
      { kind: "integration", organizationId: ORG_B, integrationId: id(1) },
    ]);
  });

  it("기본 회사가 연결 줄로 옮겨 가면 env 는 빠진다", () => {
    const plan = planBeds24ReservationTargets({
      connections: [row(1, HOME, "reservations")],
      homeOrganizationId: HOME,
      envConfigured: true,
    });
    expect(plan.targets).toEqual([{ kind: "integration", organizationId: HOME, integrationId: id(1) }]);
  });

  it("기본 회사 연결이 고장(needs_reconnect)이면 env 로 조용히 돌아가지 않고 건너뜀으로 남긴다", () => {
    const plan = planBeds24ReservationTargets({
      connections: [row(1, HOME, "reservations", "needs_reconnect")],
      homeOrganizationId: HOME,
      envConfigured: true,
    });
    expect(plan.targets).toEqual([]);
    expect(plan.skipped).toEqual([{ organizationId: HOME, integrationId: id(1), reason: "needs_reconnect" }]);
  });

  it("error 상태 연결은 돈다(갱신이 막힌 코드면 refresh 가 needs_reconnect 로 돌려준다)", () => {
    const plan = planBeds24ReservationTargets({
      connections: [row(1, ORG_B, "reservations", "error")],
      homeOrganizationId: HOME,
      envConfigured: false,
    });
    expect(plan.targets).toEqual([{ kind: "integration", organizationId: ORG_B, integrationId: id(1) }]);
  });

  it("한 회사만 돌리기(?organizationId) — 그 회사 대상만", () => {
    const connections = [row(1, ORG_B, "reservations")];
    expect(
      planBeds24ReservationTargets({ connections, homeOrganizationId: HOME, envConfigured: true, onlyOrganizationId: ORG_B }).targets,
    ).toEqual([{ kind: "integration", organizationId: ORG_B, integrationId: id(1) }]);
    expect(
      planBeds24ReservationTargets({ connections, homeOrganizationId: HOME, envConfigured: true, onlyOrganizationId: HOME }).targets,
    ).toEqual([{ kind: "env", organizationId: HOME }]);
    expect(
      planBeds24ReservationTargets({ connections, homeOrganizationId: HOME, envConfigured: true, onlyOrganizationId: ORG_C }).targets,
    ).toEqual([]);
  });
});

describe("planGuestMessagesTargets", () => {
  const base = { homeOrganizationId: HOME, envConfigured: true, fallbackByOrganization: {} as Record<string, boolean> };

  it("연결 줄 없음 + 기본 회사 있음 → env 는 기본 회사만 · 기본 회사로 떨어뜨림", () => {
    const plan = planGuestMessagesTargets({ ...base, organizationIds: [HOME, ORG_B], connections: [] });
    expect(plan.targets).toEqual([{ kind: "env", organizationIds: [HOME], fallbackOrganizationId: HOME }]);
    expect(plan.skipped).toEqual([{ organizationId: ORG_B, reason: "no_connection" }]);
  });

  it("기본 회사 미설정 → env 는 아무 회사도 안 돈다 · home_not_configured(연결 회사는 그대로)", () => {
    const plan = planGuestMessagesTargets({
      ...base,
      homeOrganizationId: null,
      organizationIds: [HOME, ORG_B],
      connections: [row(1, ORG_B, "guest_messages")],
    });
    expect(plan.targets).toEqual([{ kind: "integration", organizationId: ORG_B, integrationId: id(1), use: "guest_messages" }]);
    expect(plan.skipped).toEqual([{ organizationId: HOME, reason: "home_not_configured" }]);
  });

  it("손님 메시지 연결 → 그 연결 · 회사 고정", () => {
    const plan = planGuestMessagesTargets({
      ...base,
      organizationIds: [HOME, ORG_B],
      connections: [row(1, ORG_B, "reservations"), row(2, ORG_B, "guest_messages")],
    });
    expect(plan.targets).toEqual([
      { kind: "env", organizationIds: [HOME], fallbackOrganizationId: HOME },
      { kind: "integration", organizationId: ORG_B, integrationId: id(2), use: "guest_messages" },
    ]);
  });

  it("손님 메시지 연결 없음 → 대체 스위치가 켜졌을 때만 예약 연결", () => {
    const connections = [row(1, ORG_B, "reservations")];
    const off = planGuestMessagesTargets({ ...base, organizationIds: [ORG_B], connections });
    expect(off.targets).toEqual([]);
    expect(off.skipped).toEqual([{ organizationId: ORG_B, reason: "no_guest_messages_connection" }]);
    const on = planGuestMessagesTargets({ ...base, organizationIds: [ORG_B], connections, fallbackByOrganization: { [ORG_B]: true } });
    expect(on.targets).toEqual([{ kind: "integration", organizationId: ORG_B, integrationId: id(1), use: "primary" }]);
  });

  it("기본 회사가 연결로 옮겨 가면 env 는 빠진다", () => {
    const plan = planGuestMessagesTargets({
      ...base,
      organizationIds: [HOME],
      connections: [row(1, HOME, "reservations")],
      fallbackByOrganization: { [HOME]: true },
    });
    expect(plan.targets).toEqual([{ kind: "integration", organizationId: HOME, integrationId: id(1), use: "primary" }]);
  });

  it("env 없음 → 연결 없는 회사는 건너뜀", () => {
    const plan = planGuestMessagesTargets({ ...base, envConfigured: false, organizationIds: [HOME], connections: [] });
    expect(plan.targets).toEqual([]);
    expect(plan.skipped).toEqual([{ organizationId: HOME, reason: "no_connection" }]);
  });
});

describe("runBeds24Targets", () => {
  it("하나가 던져도 나머지는 돈다 · 순서대로", async () => {
    const order: string[] = [];
    const run = vi.fn(async (t: string) => {
      order.push(t);
      if (t === "a") throw new Error("boom");
      return t.toUpperCase();
    });
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const results = await runBeds24Targets(["a", "b"], run);
    spy.mockRestore();
    expect(order).toEqual(["a", "b"]);
    expect(results).toEqual([
      { target: "a", ok: false, error: "boom" },
      { target: "b", ok: true, value: "B" },
    ]);
  });
});

describe("0-C-2b-2 ⑧ 대상마다 시간 몫 · 돌아가며 순서", () => {
  it("남은 시간을 남은 대상 수로 나눠 대상마다 시작 · 마감을 준다(빨리 끝나면 다음 대상 몫이 커진다)", async () => {
    let clock = 0;
    const slots: Array<{ target: string; startedAtMs: number; deadlineMs: number }> = [];
    const results = await runBeds24Targets(
      ["a", "b", "c"],
      async (target, slot) => {
        slots.push({ target, ...slot });
        clock += target === "a" ? 3_000 : 1_000;
        return target;
      },
      { deadlineMs: 30_000, now: () => clock },
    );
    expect(slots).toEqual([
      { target: "a", startedAtMs: 0, deadlineMs: 10_000 },
      { target: "b", startedAtMs: 3_000, deadlineMs: 16_500 },
      { target: "c", startedAtMs: 4_000, deadlineMs: 30_000 },
    ]);
    expect(results.every((r) => r.ok)).toBe(true);
  });

  it("몫이 최소보다 작으면 돌리지 않고 time_budget 으로 남긴다 · 마감을 넘긴 대상은 timedOut", async () => {
    let clock = 0;
    const ran: string[] = [];
    const results = await runBeds24Targets(
      ["a", "b", "c"],
      async (target) => {
        ran.push(target);
        clock += 25_000;
        return target;
      },
      { deadlineMs: 30_000, now: () => clock, minSlotMs: 6_000 },
    );
    expect(ran).toEqual(["a"]);
    expect(results).toEqual([
      { target: "a", ok: true, value: "a", timedOut: true },
      { target: "b", ok: false, error: "skipped:time_budget", skipped: "time_budget" },
      { target: "c", ok: false, error: "skipped:time_budget", skipped: "time_budget" },
    ]);
  });

  it("시간이 모자라면 돌아가며 순서의 뒤에서 자른다 — 앞(이번 차례) 대상을 건너뛰지 않는다(수정 E)", async () => {
    let clock = 0;
    const ran: string[] = [];
    await runBeds24Targets(
      ["a", "b", "c"],
      async (target) => {
        ran.push(target);
        clock += 1_000;
        return target;
      },
      { deadlineMs: 10_000, now: () => clock, minSlotMs: 5_000 },
    );
    // 10초 ÷ 3 = 3.3초 < 5초 라도 맨 앞 a 는 돈다(들어갈 수 있는 2개 몫으로).
    expect(ran).toEqual(["a", "b", "c"]);

    clock = 0;
    const ran2: string[] = [];
    const results = await runBeds24Targets(
      ["a", "b", "c"],
      async (target, slot) => {
        ran2.push(target);
        clock = slot.deadlineMs;
        return target;
      },
      { deadlineMs: 10_000, now: () => clock, minSlotMs: 5_000 },
    );
    expect(ran2).toEqual(["a", "b"]);
    expect(results[2]).toEqual({ target: "c", ok: false, error: "skipped:time_budget", skipped: "time_budget" });
  });

  it("마감 도우미 — 지났나 · 요청 signal 은 min(30초, 남은 몫), 마감 없으면 undefined(수정 E)", () => {
    expect(beds24DeadlinePassed(undefined, () => 10)).toBe(false);
    expect(beds24DeadlinePassed(Number.POSITIVE_INFINITY, () => 10)).toBe(false);
    expect(beds24DeadlinePassed(10, () => 10)).toBe(true);
    expect(beds24DeadlinePassed(11, () => 10)).toBe(false);
    expect(beds24DeadlineSignal(undefined)).toBeUndefined();
    const spy = vi.spyOn(AbortSignal, "timeout");
    beds24DeadlineSignal(100_000, () => 0);
    beds24DeadlineSignal(5_000, () => 0);
    beds24DeadlineSignal(5_000, () => 9_000);
    expect(spy.mock.calls.map((c) => c[0])).toEqual([30_000, 5_000, 1]);
    spy.mockRestore();
  });

  it("회전 수에 트리거 종류를 섞는다 — 같은 시간대의 다른 크론이 같은 회사부터 시작하지 않게(수정 E)", () => {
    const sixHours = 6 * 60 * 60 * 1000;
    const base = beds24RotationOffset(sixHours * 7, sixHours);
    expect(beds24RotationOffset(sixHours * 7, sixHours, "pg_cron")).toBe(beds24RotationOffset(sixHours * 7, sixHours, "pg_cron"));
    const kinds = ["pg_cron", "vercel_cron", "cron_secret"].map((k) => beds24RotationOffset(sixHours * 7, sixHours, k) - base);
    expect(new Set(kinds.map((k) => k % 3)).size).toBeGreaterThan(1);
    expect(kinds.every((k) => Number.isInteger(k) && k >= 0)).toBe(true);
  });

  it("skip 이 이유를 주면(예: 그 연결 쿨다운) 돌리지 않고 남긴다 — 다른 대상은 돈다", async () => {
    const run = vi.fn(async (t: string) => t);
    const results = await runBeds24Targets(["a", "b"], run, { skip: async (t) => (t === "a" ? "cooldown" : null) });
    expect(run).toHaveBeenCalledTimes(1);
    expect(results).toEqual([
      { target: "a", ok: false, error: "skipped:cooldown", skipped: "cooldown" },
      { target: "b", ok: true, value: "b" },
    ]);
  });

  it("돌아가며 순서 — 실행마다 시작 대상이 하나씩 밀린다", () => {
    expect(rotateBeds24Targets(["a", "b", "c"], 0)).toEqual(["a", "b", "c"]);
    expect(rotateBeds24Targets(["a", "b", "c"], 1)).toEqual(["b", "c", "a"]);
    expect(rotateBeds24Targets(["a", "b", "c"], 5)).toEqual(["c", "a", "b"]);
    expect(rotateBeds24Targets([], 3)).toEqual([]);
    const sixHours = 6 * 60 * 60 * 1000;
    expect(beds24RotationOffset(sixHours * 7 + 5, sixHours)).toBe(7);
    expect(beds24RotationOffset(sixHours * 8 - 1, sixHours)).toBe(7);
  });
});

describe("0-C-2b-2 ⑦ 보정은 보이는 숙소의 예약만", () => {
  it("허용 목록이 없으면 모두 · 있으면 그 숙소만 · 숙소 id 없는 예약은 허용 목록이 있을 때 건너뜀", async () => {
    const { isBeds24PropertyAllowed } = await import("@/lib/beds24/reservations-backfill");
    expect(isBeds24PropertyAllowed("9", null)).toBe(true);
    expect(isBeds24PropertyAllowed(null, null)).toBe(true);
    const allowed = new Set(["1"]);
    expect(isBeds24PropertyAllowed("1", allowed)).toBe(true);
    expect(isBeds24PropertyAllowed("2", allowed)).toBe(false);
    expect(isBeds24PropertyAllowed(null, allowed)).toBe(false);
  });
});

describe("0-C-2b-2 ⑨ 회사 하나의 Beds24 자격 고르기(크론 · 가격 작업 · 지연 새로 읽기)", () => {
  const HOME_ORG = "home-org";
  const OTHER_ORG = "other-org";
  const row = (over: Partial<Beds24ConnectionRow>): Beds24ConnectionRow => ({
    id: "c1",
    organizationId: OTHER_ORG,
    purpose: "reservations",
    status: "connected",
    ...over,
  });
  const pick = (connections: Beds24ConnectionRow[], org: string, envConfigured = true) =>
    pickBeds24OrganizationTarget(
      planBeds24ReservationTargets({ connections, homeOrganizationId: HOME_ORG, envConfigured, onlyOrganizationId: org }),
    );

  it("기본 회사이고 연결 줄이 없으면 env", () => {
    expect(pick([], HOME_ORG)).toEqual({ kind: "env" });
  });

  it("기본 회사가 연결 줄로 옮겨 갔으면(adopt 뒤) 그 연결 — env 로 돌아가지 않는다", () => {
    expect(pick([row({ id: "h1", organizationId: HOME_ORG })], HOME_ORG)).toEqual({
      kind: "integration",
      integrationId: "h1",
    });
  });

  it("다른 회사는 그 회사 연결로만, env 는 절대 아니다", () => {
    expect(pick([row({ id: "o1" })], OTHER_ORG)).toEqual({ kind: "integration", integrationId: "o1" });
    expect(pick([], OTHER_ORG)).toEqual({ kind: "none", reason: "no_connection" });
  });

  it("다시 연결이 필요한 연결은 이유를 남기고 건너뛴다", () => {
    expect(pick([row({ id: "o1", status: "needs_reconnect" })], OTHER_ORG)).toEqual({
      kind: "none",
      reason: "needs_reconnect",
    });
  });

  it("기본 회사인데 env 도 연결도 없으면 missing_env", () => {
    expect(pick([], HOME_ORG, false)).toEqual({ kind: "none", reason: "missing_env" });
  });
});
