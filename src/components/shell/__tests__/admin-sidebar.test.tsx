import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { AdminShell, adminSidebarItems } from "../admin-shell";
import { navTerms } from "@/lib/navigation-terms";
import { sidebarLabels } from "@/lib/sidebar-i18n";

const session = vi.hoisted(() => ({
  user: { id: "u", name: "User", preferredLanguage: "ko", role: "admin" },
  organization: { id: "o", name: "Demo" },
  capabilities: [] as string[],
  enabledFeatures: [],
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/cleaning" }));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session }) }));
vi.mock("../admin-account-menu", () => ({ AdminAccountMenu: () => null }));
vi.mock("../admin-guest-search", () => ({ AdminGuestSearch: () => <input type="search" data-guest="" /> }));
vi.mock("@/components/admin/admin-nav-badges", () => ({ useAdminNavBadges: () => ({ messages: 3, "ai-replies": 2, complaints: 0 }) }));
vi.mock("@/components/admin/beds24-credit-gauge", () => ({ Beds24CreditGauge: () => null }));
vi.mock("@/components/admin/notification-bell", () => ({ NotificationBell: () => null }));
vi.mock("@/components/admin/admin-tab-badge", () => ({ AdminTabBadge: () => null }));
vi.mock("@/components/admin/world-clock-chip", () => ({ WorldClockChip: () => null }));
vi.mock("@/components/ai/yura-float", () => ({ YuraFloat: () => null }));
vi.mock("@/components/ai/yura-restore", () => ({ useYuraRestore: () => ({ visible: false }) }));

function render(capabilities: string[]) {
  session.capabilities = capabilities;
  return renderToStaticMarkup(
    <AdminShell activeItem="cleaning" title="Dashboard">
      Body
    </AdminShell>,
  );
}

it.each(["ko", "ja", "en"] as const)("2A — 처음에는 아이콘만 보이고 로그는 권한을 따라 하단에 고정한다 (%s)", (locale) => {
  session.user.preferredLanguage = locale;
  const html = render(["activity_log.view"]);
  const current = html.match(/<button[^>]+data-current="true"[^>]*>/)?.[0];
  expect(current).toContain(`aria-label="${sidebarLabels[locale].rooms.replaceAll("&", "&amp;")}"`);
  expect(current).toContain('aria-expanded="false"');
  expect(html).toContain('data-rail="true"');
  expect(html).not.toContain('class="asb-tools"');
  expect(html).not.toContain('lucide-menu"');
  expect(html).not.toContain('data-open="true"');
  expect(html).not.toContain('href="/admin/cleaning"');
  const pins = html.split('class="asb-pinned"')[1].split("</aside>")[0];
  expect(pins).toContain('href="/admin/activity-log"');
  expect(pins).toContain('href="/mobile/bugs"');
  expect(render([])).not.toContain('href="/admin/activity-log"');
});

it("고객 응대는 열 수 있는 화면만 각각 연결한다", () => {
  const destinations = (capabilities: string[]) => adminSidebarItems({ capabilities, enabledFeatures: [] })
    .filter(item => ["messages", "ai-replies", "complaints"].includes(item.id))
    .map(item => item.href);
  expect(destinations([])).toEqual(["/admin/complaints"]);
  expect(destinations(["guest_messages.view"])).toEqual([
    "/admin/messages", "/admin/ai-replies", "/admin/complaints",
  ]);
});

it.each(["ko", "ja", "en"] as const)("접힌 고객 응대 메뉴는 권한이 있는 항목의 양수 건수만 읽는다 (%s)", locale => {
  session.user.preferredLanguage = locale;
  const group = sidebarLabels[locale].guests;
  const messages = navTerms.admin.messages[locale];
  const ai = navTerms.admin.aiRepliesTab[locale];
  expect(render(["guest_messages.view"])).toContain(`aria-label="${group}, ${messages} (3), ${ai} (2)"`);
  expect(render([])).toContain(`aria-label="${group}"`);
});
