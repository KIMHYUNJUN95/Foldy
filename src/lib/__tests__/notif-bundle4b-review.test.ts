// 알림 묶음 4-b 독립 검사 고치기(2026-12-16) — 배포 순서 방어 · 크론 시간 예산 공유 · 늦게 넣은 배정.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingCatalog: vi.fn() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));

import { selectStaysWithCheckoutFallback } from "@/lib/checkin/stays";
import { SCHEDULED_RUN_BUDGET_MS } from "@/lib/notifications/scheduled-orgs";
import { assignedMinutesOn, lateTargets, runAttendanceLateChecks } from "@/lib/notifications/sources/attendance-late";

const TZ = "Asia/Seoul";

describe("도착 목록 — checked_out_* 칸이 없는 DB(마이그레이션 전)", () => {
  it("칸 없음(42703)이면 예전 칸으로 다시 읽고 체크아웃 버튼을 숨긴다", async () => {
    const calls: string[] = [];
    const out = await selectStaysWithCheckoutFallback(async (columns) => {
      calls.push(columns);
      return columns.includes("checked_out_at")
        ? { data: null, error: { code: "42703" } }
        : { data: [{ id: "s1" }], error: null };
    });
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toContain("checked_out");
    expect(out).toMatchObject({ data: [{ id: "s1" }], error: null, checkoutSupported: false });
  });

  it("PostgREST 스키마 캐시(PGRST204)도 같은 처리", async () => {
    const out = await selectStaysWithCheckoutFallback(async (columns) =>
      columns.includes("checked_out_at") ? { data: null, error: { code: "PGRST204" } } : { data: [], error: null },
    );
    expect(out.checkoutSupported).toBe(false);
  });

  it("칸이 있으면 한 번만 읽고 버튼을 보인다", async () => {
    const run = vi.fn(async () => ({ data: [], error: null }));
    const out = await selectStaysWithCheckoutFallback(run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(out.checkoutSupported).toBe(true);
  });

  it("다른 오류는 다시 읽지 않고 그대로 돌려준다", async () => {
    const run = vi.fn(async () => ({ data: null, error: { code: "42501" } }));
    const out = await selectStaysWithCheckoutFallback(run);
    expect(run).toHaveBeenCalledTimes(1);
    expect(out.error).toEqual({ code: "42501" });
  });

  it("체크아웃 버튼은 checkoutSupported 일 때만", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const panel = readFileSync(join(__dirname, "..", "..", "components", "admin", "checkin", "checkin-stay-panel.tsx"), "utf8");
    expect(panel).toContain('status === "checked_in" && data.detail.stay.checkoutSupported');
  });
});

describe("아침 요약 크론 — 출근 늦음과 마감 시각 하나를 같이 쓴다", () => {
  afterEach(() => vi.useRealTimers());

  function orgService(orgs: { id: string; timezone: string | null }[]) {
    const chain = {
      select: () => chain,
      eq: () => chain,
      order: () => chain,
      then: (resolve: (value: unknown) => void) => resolve({ data: orgs, error: null }),
    };
    return { from: vi.fn(() => chain) } as never;
  }

  it("마감이 이미 지났으면 회사를 시작하지 않고 미룬다", async () => {
    const out = await runAttendanceLateChecks(
      orgService([
        { id: "00000000-0000-4000-8000-000000000001", timezone: TZ },
        { id: "00000000-0000-4000-8000-000000000002", timezone: TZ },
      ]),
      { now: new Date("2026-12-16T00:00:00Z"), deadline: Date.now() - 1 },
    );
    expect(out).toMatchObject({ organizations: 0, deferred: 2 });
  });

  it("라우트는 마감 시각 하나를 만들어 두 일에 같이 넘긴다", async () => {
    vi.resetModules();
    type Runner = (service: unknown, options: { deadline?: number }) => Promise<{ organizations: number }>;
    const summary = vi.fn<Runner>().mockResolvedValue({ organizations: 0 });
    const late = vi.fn<Runner>().mockResolvedValue({ organizations: 0 });
    vi.doMock("@/lib/notifications/morning-summary", () => ({ runMorningSummary: summary }));
    vi.doMock("@/lib/notifications/sources/attendance-late", () => ({ runAttendanceLateChecks: late }));
    vi.doMock("@/lib/cron-token-auth", () => ({ authorizeCronSecretOrVaultToken: async () => ({ ok: true }) }));
    vi.doMock("next/server", () => ({
      NextResponse: { json: (body: unknown, init?: { status?: number }) => ({ body, status: init?.status ?? 200 }) },
    }));
    const { GET } = await import("@/app/api/notifications/morning-summary/route");
    const before = Date.now();
    await GET({ nextUrl: new URL("https://example.test/api/notifications/morning-summary") } as never);
    const first = summary.mock.calls[0]![1].deadline!;
    const second = late.mock.calls[0]![1].deadline!;
    expect(first).toBe(second);
    expect(first).toBeGreaterThanOrEqual(before + SCHEDULED_RUN_BUDGET_MS);
    expect(first).toBeLessThanOrEqual(Date.now() + SCHEDULED_RUN_BUDGET_MS);
  });
});

describe("출근 늦음 — 시작 + N분 뒤에 넣은 배정은 늦음이 아니다", () => {
  const base = { nowMinutes: 600, triggerMinutes: 10, clockedIn: new Set<string>() };

  it("시작(09:00) + 10분 이후에 배정되면 건너뛴다", () => {
    expect(lateTargets([{ userId: "a", startMinutes: 540, assignedMinutes: 555 }], base)).toEqual([]);
    expect(lateTargets([{ userId: "a", startMinutes: 540, assignedMinutes: 550 }], base)).toEqual([]);
  });

  it("그 전에 배정됐거나 전날 배정(null)이면 그대로 늦음", () => {
    expect(lateTargets([{ userId: "a", startMinutes: 540, assignedMinutes: 549 }], base)).toHaveLength(1);
    expect(lateTargets([{ userId: "b", startMinutes: 540, assignedMinutes: null }], base)).toHaveLength(1);
    expect(lateTargets([{ userId: "c", startMinutes: 540 }], base)).toHaveLength(1);
  });

  it("배정 시각은 근태 날짜 · 분 기준 — 전날 생긴 배정은 null", () => {
    expect(assignedMinutesOn("2026-12-16", { date: "2026-12-16", minutes: 555 })).toBe(555);
    expect(assignedMinutesOn("2026-12-16", { date: "2026-12-15", minutes: 1380 })).toBeNull();
    expect(assignedMinutesOn("2026-12-16", null)).toBeNull();
  });
});
