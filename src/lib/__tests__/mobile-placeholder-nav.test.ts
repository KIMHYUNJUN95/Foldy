import { readFileSync, readdirSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { MobileShellPlaceholder } from "@/components/shell/mobile-shell-placeholder";

const state = vi.hoisted(() => ({ path: "", hint: undefined as { hideBottomNav: boolean } | undefined }));
vi.mock("next/navigation", () => ({ usePathname: () => state.path }));
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ session: null }) }));
vi.mock("@/components/shared/foldy-loader", () => ({ FoldyLoader: () => null }));
vi.mock("@/components/shell/mobile-shell", () => ({
  getShellHint: () => ({ hint: state.hint, badges: {} }),
  MobileShell: () => null,
}));

const root = "src/app/mobile";
const pages = readdirSync(root, { recursive: true, encoding: "utf8" }).filter(file => /(^|\/)page\.tsx$/.test(file));
// 별칭과 즉시 이동 경로는 실제로 표시할 페이지를 기준으로 한다.
const destinations: Record<string, string> = {
  "suggestions/referenced/page.tsx": "suggestions/page.tsx",
  "requests/orders/new/page.tsx": "orders/new/page.tsx",
  // Slack 상세 · 예비 웹훅 · 리포트 칸은 같은 화면 부품이 셸을 그린다.
  "settings/integrations/slack/page.tsx": "settings/integrations/slack/slack-screen.tsx",
  "settings/integrations/slack/backup/page.tsx": "settings/integrations/slack/slack-screen.tsx",
  "settings/integrations/slack/reports/[slot]/page.tsx": "settings/integrations/slack/slack-screen.tsx",
};
for (const page of pages) {
  const target = destinations[page] ?? page;
  const source = readFileSync(root + "/" + target, "utf8");
  const shell = source.match(/<MobileShell\s+[^>]+>/)?.[0];
  const path = ("/mobile/" + page).replace(/\/page\.tsx$/, "").replace(/\[[^/]+\]/g, "test-id");
  it(path + " 첫 로딩에서 하단 메뉴가 실제 화면과 같다", () => {
    state.path = path;
    state.hint = undefined;
    // 셸 없는 화면 둘 — 회사 없음 안내 · 직원 앱의 동반 웹 화면(그리는 것 없음).
    if (page !== "unavailable/page.tsx" && page !== "app-companion/page.tsx") expect(shell).toBeDefined();
    expect(MobileShellPlaceholder().props.hideBottomNav).toBe(!shell || /\bhideBottomNav\b/.test(shell));
  });
}

it("지난번 화면 정보가 있으면 경로 추정보다 우선한다", () => {
  state.path = "/mobile/attendance/capture";
  state.hint = { hideBottomNav: false };
  expect(MobileShellPlaceholder().props.hideBottomNav).toBe(false);
});
