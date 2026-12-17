// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-integration-layout.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const globals = readFileSync("src/app/globals.css", "utf8");
const integrations = readFileSync("src/components/integrations/integrations.css", "utf8");
const shell = readFileSync("src/components/shell/mobile-shell.tsx", "utf8");
const [, left, right] = shell.match(/paddingLeft: "(calc\(1\.25rem[^"]+)", paddingRight: "([^"]+)"/);
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  for (const width of [390, 600, 1000, 1024, 1366]) {
    const split = width >= 1000;
    await page.setViewportSize({ width, height: 768 });
    await page.setContent(`<style>*{box-sizing:border-box}body{margin:0}
      ${globals}
      ${integrations}</style>
      <div data-shell-scroll style="overflow-y:auto;margin-left:${split ? 248 : 0}px;padding-left:${left};padding-right:${right}">
        <div><div class="split-list" data-split="${split ? "on" : "off"}">
          <div class="split-list__list"><div class="itg itg-m">연결</div></div>
          ${split ? '<section class="split-list__pane"></section>' : ""}
        </div></div>
      </div>`);
    const delta = await page.locator("[data-shell-scroll]").evaluate(el => {
      const rect = el.querySelector(".split-list").getBoundingClientRect();
      const shell = el.getBoundingClientRect();
      return [el.scrollWidth - el.clientWidth, rect.left - shell.left, shell.right - rect.right];
    });
    const gutter = split ? 0 : 20;
    assert.deepEqual(delta, [0, gutter, gutter], String(width));
  }
} finally {
  await browser.close();
}
