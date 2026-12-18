import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { getDictionary, type Locale } from "@/lib/i18n";
import { QuickActions } from "../quick-actions";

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
  expect(html.match(/href="[^"]+"/g)).toEqual([
    'href="/mobile/cleaning"',
    'href="/mobile/maintenance/new"',
    'href="/mobile/lost-found/new"',
    'href="/mobile/orders/new"',
  ]);
});

it("청소 배정 담당도 청소를 열 수 있고 권한이 없으면 나머지 세 칸만 보인다", () => {
  expect(render("ko", ["cleaning.assign"])).toContain('href="/mobile/cleaning"');
  const html = render("ko", []);
  expect(html).not.toContain('href="/mobile/cleaning"');
  expect(html.match(/<a /g)).toHaveLength(3);
});
