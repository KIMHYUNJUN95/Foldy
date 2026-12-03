import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 발송 라우트의 시간 한도 — 함수 시작부터 잰 마감 하나를 모든 조직에 넘긴다(조직마다 다시 세지 않는다). 47 §4-1
 */

vi.mock("server-only", () => ({}));
vi.mock("@/lib/guest-messages/cron-auth", () => ({ authorizeGuestMessagesCron: async () => ({ ok: true }) }));
const orgs = [{ id: "00000000-0000-4000-8000-000000000001" }, { id: "00000000-0000-4000-8000-000000000002" }];
vi.mock("@/lib/supabase/service", () => ({
  getSupabaseServiceClient: () => ({
    from: () => ({ select: () => ({ eq: async () => ({ data: orgs, error: null }) }) }),
  }),
}));
const runGuestOutbox = vi.fn();
vi.mock("@/lib/guest-messages/outbox-runner", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/guest-messages/outbox-runner")>();
  return { ...real, isGuestMessageSendEnabled: () => true, runGuestOutbox: (...args: unknown[]) => runGuestOutbox(...args) };
});
// 회사 칸(organization_settings.guest_messages_send_enabled) — 기본은 모두 켜짐, 「회사별」 시험만 끈 회사를 둔다.
const orgOff = new Set<string>();
vi.mock("@/lib/org-settings", () => ({
  isGuestMessageSendEnabledForOrg: async (_db: unknown, organizationId: string) => !orgOff.has(organizationId),
}));
vi.mock("@/lib/guest-messages/auto-scheduler", () => ({ runAutoMessagePlanner: async () => ({ enqueued: 1 }) }));

describe("발송 라우트 시간 한도", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T03:00:00.000Z"));
    runGuestOutbox.mockReset();
    orgOff.clear();
  });
  afterEach(() => vi.useRealTimers());

  it("마감은 60 − POST 20 − 내려받기 8 − 저장 12 = 시작 뒤 20초", async () => {
    const { outboxDeadlineFrom } = await import("@/lib/guest-messages/outbox-runner");
    expect(outboxDeadlineFrom(1_000)).toBe(21_000);
  });

  for (const path of ["outbox", "auto"] as const) {
    it(`/${path} — 첫 조직이 오래 걸려도 둘째 조직은 같은 마감을 받고, 마감이 지났으면 부르지 않는다`, async () => {
      const start = Date.now();
      runGuestOutbox.mockImplementation(async () => {
        vi.setSystemTime(start + 25_000);
        return { ran: true, sent: 1, failed: 0, uncertain: 0, requeued: 0, stoppedReason: null };
      });
      const route = path === "outbox" ? await import("@/app/api/guest-messages/outbox/route") : await import("@/app/api/guest-messages/auto/route");
      const response = await route.POST(new NextRequest(`http://localhost/api/guest-messages/${path}`, { method: "POST" }));
      expect(response.status).toBe(200);
      expect(runGuestOutbox).toHaveBeenCalledTimes(1);
      // /auto 는 회사 판정 결과를 그대로 넘긴다(2026-12-02 검토 L3) — 발송기가 같은 칸을 다시 읽지 않는다.
      expect(runGuestOutbox.mock.calls[0][2]).toEqual(
        path === "auto" ? { deadlineMs: start + 20_000, enabled: true } : { deadlineMs: start + 20_000 },
      );
    });
  }

  it("/auto — 회사 칸을 끈 회사는 발송기를 부르지 않고, 켠 회사만 enabled: true 로 부른다", async () => {
    orgOff.add(orgs[1].id);
    runGuestOutbox.mockResolvedValue({ ran: true, sent: 0, failed: 0, uncertain: 0, requeued: 0, stoppedReason: null });
    const route = await import("@/app/api/guest-messages/auto/route");
    const response = await route.POST(new NextRequest("http://localhost/api/guest-messages/auto", { method: "POST" }));
    const json = (await response.json()) as { results: Array<{ organizationId: string; sendEnabled: boolean }> };
    expect(runGuestOutbox).toHaveBeenCalledTimes(1);
    expect(runGuestOutbox.mock.calls[0][1]).toBe(orgs[0].id);
    expect(runGuestOutbox.mock.calls[0][2]).toMatchObject({ enabled: true });
    expect(Object.fromEntries(json.results.map((row) => [row.organizationId, row.sendEnabled]))).toEqual({
      [orgs[0].id]: true,
      [orgs[1].id]: false,
    });
  });

  it("조직 순서는 실행 칸(5분)마다 한 칸씩 돈다 — 늘 같은 회사가 시간 한도에 밀리지 않게(2026-12-03)", async () => {
    const { rotateOrganizations } = await import("@/lib/guest-messages/outbox-runner");
    const ids = ["c", "a", "b"];
    const slot = 5 * 60_000;
    expect(rotateOrganizations(ids, 0)).toEqual(["a", "b", "c"]);
    expect(rotateOrganizations(ids, slot)).toEqual(["b", "c", "a"]);
    expect(rotateOrganizations(ids, 2 * slot + 1)).toEqual(["c", "a", "b"]);
    expect(rotateOrganizations(ids, 3 * slot)).toEqual(["a", "b", "c"]);
    expect(rotateOrganizations(["x"], slot)).toEqual(["x"]);
  });

  it("/outbox — 두 실행 칸에서 첫 회사가 바뀐다", async () => {
    runGuestOutbox.mockResolvedValue({ ran: true, sent: 0, failed: 0, uncertain: 0, requeued: 0, stoppedReason: null });
    const route = await import("@/app/api/guest-messages/outbox/route");
    await route.POST(new NextRequest("http://localhost/api/guest-messages/outbox", { method: "POST" }));
    const first = runGuestOutbox.mock.calls[0][1];
    runGuestOutbox.mockClear();
    vi.setSystemTime(Date.now() + 5 * 60_000);
    await route.POST(new NextRequest("http://localhost/api/guest-messages/outbox", { method: "POST" }));
    expect(runGuestOutbox.mock.calls[0][1]).not.toBe(first);
  });

  it("/auto — 계획 마감(시작 뒤 45초)이 지나면 남은 회사는 계획하지 않고 skipped 로 센다", async () => {
    const { autoPlanDeadlineFrom } = await import("@/lib/guest-messages/outbox-runner");
    expect(autoPlanDeadlineFrom(1_000)).toBe(46_000);
    const scheduler = await import("@/lib/guest-messages/auto-scheduler");
    const start = Date.now();
    const planner = vi.spyOn(scheduler, "runAutoMessagePlanner").mockImplementation(async () => {
      vi.setSystemTime(start + 50_000);
      return { enqueued: 0 } as never;
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const route = await import("@/app/api/guest-messages/auto/route");
    const response = await route.POST(new NextRequest("http://localhost/api/guest-messages/auto", { method: "POST" }));
    const json = (await response.json()) as { skipped: number; maxPlanMs: number; results: Array<{ skipped?: string; planMs?: number }> };
    expect(planner).toHaveBeenCalledTimes(1);
    expect(json.skipped).toBe(1);
    expect(json.results.filter((row) => row.skipped === "time_budget")).toHaveLength(1);
    // 회사별 계획 시간을 응답 · 로그에 — 어느 회사가 시간을 먹었는지 보이게(2026-12-03 점검 수정).
    expect(json.results.find((row) => row.planMs !== undefined)?.planMs).toBe(50_000);
    expect(json.maxPlanMs).toBe(50_000);
    expect(warn).toHaveBeenCalledWith("[guest-messages/auto] organizations skipped — time budget", { skipped: 1, maxPlanMs: 50_000 });
    warn.mockRestore();
    planner.mockRestore();
  });
});
