import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { getDictionary, type Locale } from "@/lib/i18n";
import { homeQuickActionsFor, QuickActions } from "../quick-actions";

function render(locale: Locale, capabilities: string[]) {
  return renderToStaticMarkup(
    <QuickActions locale={locale} capabilities={capabilities} onNavigate={vi.fn()} onEdit={vi.fn()} />,
  );
}

it.each(["ko", "ja", "en"] as const)("%s 빠른 실행과 하단바 편집을 표시한다", locale => {
  const html = render(locale, ["cleaning.work"]);
  const { mobile, common } = getDictionary(locale);
  for (const label of Object.values(mobile.homeQuickLabels)) expect(html).toContain(label);
  expect(html).toContain(common.editBottomBar);
  // 청소 작업자(배정 권한 없음)의 「청소」는 「오늘 내 방」으로 간다(2026-12-31 결정 2).
  expect(html.match(/href="[^"]+"/g)).toEqual([
    'href="/mobile/shift/today"',
    'href="/mobile/maintenance/new"',
    'href="/mobile/lost-found/new"',
    'href="/mobile/orders/new"',
  ]);
});

it("청소 배정 담당도 청소를 열 수 있고 권한이 없으면 나머지 세 칸만 보인다", () => {
  expect(render("ko", ["cleaning.assign"])).toContain('href="/mobile/cleaning"');
  // 둘 다 가진 사람(매니저 · 어드민)은 현황판 — 배정 권한이 이긴다.
  const both = render("ko", ["cleaning.work", "cleaning.assign"]);
  expect(both).toContain('href="/mobile/cleaning"');
  expect(both).not.toContain('href="/mobile/shift/today"');
  const html = render("ko", []);
  expect(html).not.toContain('href="/mobile/cleaning"');
  expect(html).not.toContain('href="/mobile/shift/today"');
  expect(html.match(/<a /g)).toHaveLength(3);
});

it("홈의 네 칸 — 지금처럼 모두에게 보이고, 청소 주소만 사람에 따라 다르다", () => {
  const hrefs = (capabilities: string[]) => homeQuickActionsFor(capabilities).map((action) => action.href);
  const rest = ["/mobile/maintenance/new", "/mobile/lost-found/new", "/mobile/orders/new"];
  expect(hrefs(["cleaning.work"])).toEqual(["/mobile/shift/today", ...rest]);
  expect(hrefs(["cleaning.assign"])).toEqual(["/mobile/cleaning", ...rest]);
  expect(hrefs(["cleaning.work", "cleaning.assign"])).toEqual(["/mobile/cleaning", ...rest]);
  expect(hrefs([])).toEqual(["/mobile/cleaning", ...rest]);
});
