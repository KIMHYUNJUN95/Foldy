import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { expect, it, vi } from "vitest";
import { getDictionary } from "@/lib/i18n";
import type { AdminDashboardData } from "@/lib/admin-dashboard";
import { AdminRouteLoading } from "@/components/shared/admin-route-loading";
import { DashboardHome } from "../dashboard-home";

const route = vi.hoisted(() => ({ path: "/admin/notifications", lang: "ko" }));
vi.mock("next/navigation", () => ({ usePathname: () => route.path }));
vi.mock("@/components/providers/session-provider", () => ({
  useSession: () => ({ session: { user: { preferredLanguage: route.lang }, capabilities: ["guest_messages.view"], enabledFeatures: [] } }),
}));
vi.mock("@/components/shell/admin-shell", () => ({
  AdminShell: ({ activeItem, title }: { activeItem?: string; title: string }) => <header data-active={activeItem}>{title}</header>,
}));
vi.mock("../cleaning-live-card", () => ({ CleaningLiveCard: () => null }));
vi.mock("../dashboard-todos", () => ({ DashboardTodos: () => null }));
vi.mock("../dashboard-building-map", () => ({ DashboardBuildingMap: () => null }));
vi.mock("../shared/admin-month-picker", () => ({ AdminMonthPicker: () => null }));
vi.mock("@/components/shared/live-wash", () => ({ LiveWash: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/shared/roll-number", () => ({ RollNumber: ({ text }: { text: string }) => text }));

it.each(["ko", "ja", "en"] as const)("알림 로딩은 다른 메뉴를 선택하지 않는다 (%s)", (lang) => {
  route.lang = lang;
  route.path = "/admin/notifications";
  expect(renderToStaticMarkup(<AdminRouteLoading />)).toBe(`<header>${getDictionary(lang).admin.notificationsPage.title}</header>`);
  route.path = "/admin/linen-return";
  expect(renderToStaticMarkup(<AdminRouteLoading />)).toContain('data-active="orders"');
});

it.each([0, 5, 8])("요청 %i건 모두 같은 목록에서 확인한다", (count) => {
  const admin = getDictionary("ko").admin;
  const queue: AdminDashboardData["queue"] = Array.from({ length: count }, (_, i) => ({
    id: String(i), location: "", urgent: false, kind: i % 2 ? "order" : "lost", title: "Item " + i, createdAt: "2026-12-10T00:00:00Z",
  }));
  const data: AdminDashboardData = {
    queue, cleaning: [], notices: [], todos: null, buildingMap: null,
    ops: { openRequests: count, occupiedRooms: 0, totalRooms: 0, cleaningInProgress: 0, checkIns: 0, checkOuts: 0 },
    reservations: { checkIns: [], checkOuts: [] }
  };
  const html = renderToStaticMarkup(<DashboardHome data={data} c={admin.console} collapseLabel={admin.notificationsPage.collapse}
    locale="ko-KR" buildingLabels={{}} buildingOrder={[]} />);
  expect(html).toContain('href="#dashboard-requests"');
  expect(html).toContain('id="dashboard-requests"');
  expect(html).not.toContain('href="/admin/maintenance"');
  expect(html.match(/class="dh-row"/g) ?? []).toHaveLength(count);
  expect(html.includes("<details")).toBe(count > 5);
  if (count > 5) {
    const more = html.split("<details")[1].split("</details>")[0];
    expect(more).toContain("3건 더 보기");
    expect(more.match(/class="dh-row"/g)).toHaveLength(3);
    expect(more).toContain('href="/admin/orders"');
    expect(more).toContain('href="/admin/lost-found"');
  }
});
