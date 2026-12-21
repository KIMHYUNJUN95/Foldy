// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-tabs-check.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import ts from "typescript";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const read = (path) => readFileSync("src/components/" + path, "utf8");
const source = ts.transpileModule(read("shared/watch-mobile-tabs.ts"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText.replace('import "./mobile-tab-edges.css";', "").replace("export function", "function");
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  for (const [prefix, path, attr] of [
    ["tkw", "tasks/tasks-white.css", "aria-selected"],
    ["rqw", "requests/requests-list.css", "aria-selected"],
    ["cbd", "mobile/cleaning-board/cleaning-board.css", "aria-pressed"],
    ["bdw", "board/board-white.css", "aria-selected"],
  ]) {
    const page = await browser.newPage({ viewport: { width: 320, height: 650 }, reducedMotion: "reduce" });
    page.setDefaultTimeout(5000);
    const tab = prefix === "cbd" ? "cbd-filter" : prefix + "-tab";
    await page.setContent(`<style>body{margin:20px;height:1300px}</style>
      <header class="bdw-head"><div class="bdw-head__l"><h1>공지사항·게시판</h1></div><a class="bdw-compose">＋ 글쓰기</a></header>
      <div id="row" class="${tab}s">${Array.from({ length: 8 }, (_, i) =>
        `<button class="${tab}" ${attr}="${i === 0}">분류 항목 ${i}</button>`).join("")}</div>`);
    await page.addStyleTag({ content: read(path) + read("shared/mobile-tab-edges.css") });
    await page.addScriptTag({ content: source + "\nwindow.cleanup=watchMobileTabs(document.querySelector('#row'));" });
    if (prefix === "bdw") {
      assert(await page.locator("h1").evaluate(el => el.clientHeight < parseFloat(getComputedStyle(el).lineHeight) * 1.5));
    }
    await page.waitForSelector("#row[data-tab-end]:not([data-tab-start])");
    await page.locator("#row").evaluate((row, attr) => {
      row.firstElementChild.setAttribute(attr, "false");
      row.lastElementChild.setAttribute(attr, "true");
    }, attr);
    await page.waitForSelector("#row[data-tab-start]:not([data-tab-end])");
    assert(await page.locator("#row").evaluate(row =>
      row.lastElementChild.getBoundingClientRect().right <= row.getBoundingClientRect().right + 1 && !window.scrollY));
    await page.keyboard.press("Tab");
    await page.waitForSelector("#row[data-tab-end]:not([data-tab-start])");
    await page.setViewportSize({ width: 1100, height: 650 });
    await page.waitForSelector("#row:not([data-tab-start],[data-tab-end],[data-swipe-back])");
    await page.evaluate(() => window.cleanup());
    await page.close();
    console.log(prefix, "OK");
  }
} finally {
  await browser.close();
}
