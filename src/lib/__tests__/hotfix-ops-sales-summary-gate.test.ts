import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 핫픽스 「판매 캘린더 보기」 독립 검사 HIGH(2026-12-11) — 판매 캘린더 안 「매출 요약」(매출 · 수수료 · 가동률 · ADR · 빈방)은
 * 보기 키(`ops_calendar.view`)만으로 열리면 안 된다. 액션은 `ops_admin.access` 가 없으면 forbidden, 화면은 서버가 준 `canSeeSales`
 * 가 거짓이면 버튼 · 미리 부르기 · 모달이 없다. 근거: docs/product/32-ops-admin-area.md 「매니저가 못 보는 것」.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));

const state: { session: unknown } = { session: null };
vi.mock("@/lib/admin-session", () => ({
  getAdminSessionForApi: vi.fn(async () => ({ ok: true, session: state.session })),
}));
vi.mock("@/app/api/ops/calendar/reads", () => ({ readRoomNames: vi.fn() }));
vi.mock("@/lib/beds24/live-signal", () => ({ signalBeds24Change: vi.fn(async () => undefined) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => ({}) }));

const calls = vi.hoisted(() => ({ summary: [] as Array<{ start: string }> }));
vi.mock("@/lib/ops-sales-summary-server", () => ({
  getOpsSalesSummary: async (_session: unknown, args: { start: string }) => {
    calls.summary.push(args);
    return { days: 30, previous: null, properties: [], salesTotalExcluded: [], start: args.start };
  },
}));

const { CAPABILITIES, capabilityAllowed } = await import("@/config/capabilities");
const { loadOpsSalesSummary } = await import("@/actions/ops-calendar");

type Tier = "admin" | "manager" | "staff";

function sessionFor(tier: Tier) {
  return {
    capabilities: Object.keys(CAPABILITIES).filter((key) =>
      capabilityAllowed({ capability: key as keyof typeof CAPABILITIES, orgTier: tier, platformOperator: false }),
    ),
    organization: { id: "org-a" },
    user: { id: "user-1", platformOperator: false, role: "cs_staff" },
  };
}

const WINDOW = { days: 30, start: "2026-12-01" };

describe("loadOpsSalesSummary — 매출 요약은 ops_admin.access 만", () => {
  beforeEach(() => {
    calls.summary.length = 0;
  });

  it("매니저(보기 키만) → forbidden, 숫자를 읽지도 않는다", async () => {
    state.session = sessionFor("manager");
    const result = await loadOpsSalesSummary(WINDOW);
    expect(result).toEqual({ error: "forbidden", ok: false });
    expect(calls.summary).toHaveLength(0);
  });

  it("스태프 → forbidden", async () => {
    state.session = sessionFor("staff");
    expect(await loadOpsSalesSummary(WINDOW)).toEqual({ error: "forbidden", ok: false });
    expect(calls.summary).toHaveLength(0);
  });

  it("어드민 → 통과", async () => {
    state.session = sessionFor("admin");
    const result = await loadOpsSalesSummary(WINDOW);
    expect(result.ok).toBe(true);
    expect(calls.summary).toHaveLength(1);
  });
});

describe("화면 — canSeeSales 가 거짓이면 버튼 · 미리 부르기 · 모달 없음", () => {
  const grid = readFileSync("src/components/admin/ops/ops-calendar-grid.tsx", "utf8");
  const mobile = readFileSync("src/components/mobile/ops/mobile-ops-calendar.tsx", "utf8");

  it("PC 격자: 미리 부르기 · 버튼 · 모달이 모두 canSeeSales 뒤에 있다", () => {
    expect(grid).toMatch(/const prefetchSales = \(\) =>\s*canSeeSales && days\.length > 0/);
    expect(grid).toMatch(/\{canSeeSales && days\.length > 0 && \(\s*<button[\s\S]{0,400}onPointerEnter=\{prefetchSales\}/);
    expect(grid).toMatch(/\{canSeeSales && salesOpen && days\.length > 0 && \(\s*<OpsSalesSummaryModal/);
    // 미리 부르기를 부르는 곳은 그 버튼 하나뿐이다.
    expect(grid.match(/prefetchSalesSummary\(/g)?.length).toBe(1);
    expect(grid.match(/=\{prefetchSales\}/g)?.length).toBe(2);
  });

  it("모바일: 칩 · 시트가 canSeeSales 뒤에 있다", () => {
    expect(mobile).toMatch(/\{canSeeSales && days\.length > 0 && \(\s*<button[^>]*onClick=\{\(\) => setSalesOpen\(true\)\}/);
    expect(mobile).toMatch(/\{canSeeSales && salesOpen && days\.length > 0 && \(\s*<OpsSalesSummarySheet/);
    expect(mobile).not.toMatch(/prefetchSalesSummary/);
  });

  it("페이지 서버 컴포넌트가 canAccessOpsAdmin 으로 canSeeSales 를 정한다", () => {
    for (const page of ["src/app/admin/ops/calendar/page.tsx", "src/app/mobile/ops/calendar/page.tsx"]) {
      expect(readFileSync(page, "utf8")).toContain("canSeeSales={canAccessOpsAdmin(session)}");
    }
  });
});
