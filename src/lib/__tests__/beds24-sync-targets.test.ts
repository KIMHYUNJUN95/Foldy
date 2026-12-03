import { describe, expect, it, vi } from "vitest";

import {
  planBeds24ReservationTargets,
  planGuestMessagesTargets,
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
