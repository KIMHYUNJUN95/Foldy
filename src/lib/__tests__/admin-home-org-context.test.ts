import { isValidElement, type ReactElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /admin 홈 — 회사 없는 세션(플랫폼 관리자, organization.id = "platform")에서 회사 데이터를 읽거나 실시간 구독을 열지 않는다
 * (2026-12-07, 2026-11-26 보안 점검 「낮음」). 다른 /admin 화면처럼 `hasOrganizationContext` 로 판정한다.
 * `/onboarding` 으로 보내지 않는다 — 플랫폼 관리자의 도착 화면이 /admin 이라 되돌이 고리가 된다.
 */

const opsSummary = vi.fn();
const adminDashboard = vi.fn();
let session: Record<string, unknown>;

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: async () => ({ status: "ready" }) }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/config/capabilities", () => ({ hasAdminWebAccess: () => true }));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => true }));
vi.mock("@/lib/ops-revenue-server", () => ({ getDashboardOpsSummary: (...a: unknown[]) => opsSummary(...a) }));
vi.mock("@/lib/admin-dashboard", () => ({ getAdminDashboard: (...a: unknown[]) => adminDashboard(...a) }));
vi.mock("@/lib/i18n", async () => {
  const actual = await vi.importActual<typeof import("@/lib/i18n")>("@/lib/i18n");
  return { getDictionary: actual.getDictionary };
});
vi.mock("@/components/shell/admin-shell", () => ({ AdminShell: (p: { children: ReactNode }) => p.children }));
vi.mock("@/components/admin/dashboard-home", () => ({ DashboardHome: () => null }));
vi.mock("@/components/shared/beds24-live-refresh", () => ({ Beds24LiveRefresh: function Beds24LiveRefresh() { return null; } }));
vi.mock("@/components/shared/live-refresh", () => ({ LiveRefresh: function LiveRefresh() { return null; } }));
vi.mock("@/lib/live-sources", () => ({
  attendanceQueueLiveSources: () => [],
  requestLiveSources: () => [],
  taskLiveSources: () => [],
}));

const { default: AdminDashboardPage } = await import("@/app/admin/page");

function componentNames(node: ReactNode): string[] {
  if (!isValidElement(node)) return Array.isArray(node) ? node.flatMap(componentNames) : [];
  const el = node as ReactElement<{ children?: ReactNode }>;
  const name = typeof el.type === "function" ? el.type.name : String(el.type);
  return [name, ...componentNames(el.props.children)];
}

function makeSession(orgId: string) {
  return {
    user: { id: "u1", preferredLanguage: "ko" },
    organization: { id: orgId, name: "x" },
    capabilities: ["admin_web.access"],
  };
}

beforeEach(() => {
  opsSummary.mockReset().mockResolvedValue(null);
  adminDashboard.mockReset().mockResolvedValue({});
});

describe("/admin 홈 회사 컨텍스트", () => {
  it("회사 없는 세션(platform)은 운영 요약을 읽지 않고 실시간 구독도 열지 않는다", async () => {
    session = makeSession("platform");
    const tree = await AdminDashboardPage({ searchParams: Promise.resolve({}) });
    expect(opsSummary).not.toHaveBeenCalled();
    const names = componentNames(tree);
    expect(names).not.toContain("LiveRefresh");
    expect(names).not.toContain("Beds24LiveRefresh");
  });

  it("회사 세션은 예전 그대로 — 운영 요약 · 실시간 구독", async () => {
    session = makeSession("11111111-1111-4111-8111-111111111111");
    const tree = await AdminDashboardPage({ searchParams: Promise.resolve({}) });
    expect(opsSummary).toHaveBeenCalledTimes(1);
    const names = componentNames(tree);
    expect(names).toContain("LiveRefresh");
    expect(names).toContain("Beds24LiveRefresh");
  });
});
