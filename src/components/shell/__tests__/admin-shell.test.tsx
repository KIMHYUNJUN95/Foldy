import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AdminShell } from "../admin-shell";
import { getDictionary } from "@/lib/i18n";

const session = vi.hoisted(() => ({
  user: { id: "u", name: "User", preferredLanguage: "ko", role: "admin" },
  organization: { id: "o", name: "Demo" },
  capabilities: [] as string[],
  enabledFeatures: [],
}));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session }) }));
vi.mock("../admin-account-menu", () => ({ AdminAccountMenu: () => null }));
vi.mock("../admin-guest-search", () => ({ AdminGuestSearch: () => <input type="search" data-guest="" /> }));
vi.mock("@/components/admin/admin-nav-badges", () => ({ useAdminNavBadges: () => ({}) }));
vi.mock("@/components/admin/beds24-credit-gauge", () => ({ Beds24CreditGauge: () => null }));
vi.mock("@/components/admin/notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/admin/admin-tab-badge", () => ({ AdminTabBadge: () => null }));
vi.mock("@/components/admin/world-clock-chip", () => ({ WorldClockChip: () => null }));
vi.mock("@/components/ai/yura-float", () => ({ YuraFloat: () => null }));
vi.mock("@/components/ai/yura-restore", () => ({ useYuraRestore: () => ({ visible: false }) }));

function render(capabilities: string[]) {
  session.capabilities = capabilities;
  return renderToStaticMarkup(<AdminShell activeItem="dashboard" title="Dashboard">Body</AdminShell>);
}

it.each(["ko", "ja", "en"] as const)("관리 메뉴와 현재 위치를 안내한다 (%s)", (locale) => {
  session.user.preferredLanguage = locale;
  const html = render([]);
  const nav = html.match(/<nav\b[\s\S]*?<\/nav>/)?.[0] ?? "";
  expect(nav).toContain('aria-label="' + getDictionary(locale).admin.console.brandRole + '"');
  expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
  expect(nav).toMatch(/<a(?=[^>]*aria-current="page")(?=[^>]*href="\/admin")/);
});

it("판매 캘린더를 볼 수 있는 사람에게만 예약 검색을 제공한다", () => {
  expect(render(["guest_messages.view"])).not.toContain('type="search"');
  for (const key of ["ops_calendar.view", "ops_admin.access"]) {
    expect(render([key])).toContain("data-guest");
  }
});
