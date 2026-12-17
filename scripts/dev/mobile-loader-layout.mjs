// npm run build 후 실제 CSS 레이어 순서와 관리자 공통 로딩 위치 규칙을 함께 확인한다.
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const chunks = ".next/static/chunks";
const sheets = readdirSync(chunks)
  .filter(name => name.endsWith(".css"))
  .map(name => readFileSync(chunks + "/" + name, "utf8"))
  .filter(css => css.includes("fldr"));
const picker = readFileSync("src/components/tasks/context-picker-sheet.tsx", "utf8")
  .match(/function PickerLoading[^]*?className="([^"]+)"/)?.[1];
assert.ok(picker);
const loader = '<div class="fldr"><div class="fldr__in"><span class="fldr__bars"><i></i><i></i><i></i></span><span class="fldr__t">Loading</span></div></div>';
const fixture = `
  <div class="${picker}">${loader}</div>
  <div class="adm"><div class="content"><div class="alg-rv">${loader}</div></div></div>
  <div class="hf-kbsheet"><div role="group">${loader}</div></div>
  <div class="msw-detail-loading">${loader}</div>
  <div class="adm ops mops-panel mops-side"><div class="msw-panel-loading">${loader}</div></div>
  <div class="maf-loading">${loader}</div>`;
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const order of [sheets, [...sheets].reverse()]) {
    await page.setContent("<style>" + order.join("\n") + "</style>" + fixture);
    for (const width of [390, 600, 1024]) {
      await page.setViewportSize({ width, height: 850 });
      const heights = await page.locator(".fldr").evaluateAll(nodes =>
        nodes.map(node => getComputedStyle(node).position === "absolute" ? "absolute" : node.clientHeight),
      );
      assert.deepEqual(heights, [100, 100, 100, 96, 184, 190], "loader heights at " + width);
    }
  }
  console.log("모바일 로딩 높이와 관리자 상세 로딩 위치 검사 통과");
} finally {
  await browser.close();
}
