// PLAYWRIGHT_PATH=/path/to/playwright CHROME_CHANNEL=chrome node scripts/dev/mobile-swipe-check.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
import { attachSwipeBack } from "@/lib/swipe-back/controller";
import { installHistoryTracker, getHistoryIndex } from "@/lib/swipe-back/history-tracker";
import { trackScreen } from "@/lib/swipe-back/snapshot-store";
Object.assign(window, { attachSwipeBack, installHistoryTracker, getHistoryIndex, trackScreen });
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"swipe-test",
    resolveId(id) { if(id==="swipe-test") return "\0swipe-test"; },
    load(id) { if(id==="\0swipe-test") return entry; },
  }],
  build:{write:false,rollupOptions:{input:"swipe-test",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
try {
  for (const width of [390, 640, 1024]) {
    const page = await browser.newPage({ viewport: { width, height: 844 }, hasTouch: true, isMobile: true });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await page.route("**/*", route => route.fulfill({
      contentType: "text/html",
      body: '<meta name="viewport" content="width=device-width"><style>body{margin:0}section{height:844px;overflow:auto;background:white}article{height:55px}</style><main><section data-swipe-surface></section></main>',
    }));
    await page.goto("https://example.test/mobile/announcements");
    await page.addScriptTag({ content: output[0].code });
    await page.evaluate(() => {
      const main = document.querySelector("main");
      const surface = main.firstChild;
      surface.innerHTML = "<article><b>name</b><span>text</span></article>".repeat(500);
      window.installHistoryTracker();
      const previous = window.trackScreen(main, "qa");
      if (innerWidth !== 640) previous.commit(window.getHistoryIndex(), location.pathname);
      previous.dispose();
      history.pushState({}, "", "/mobile/announcements/1");
      window.trackScreen(main, "qa");
      window.attachSwipeBack({ main, surface, isSwipeScreen: () => true, replace: () => { throw Error("unexpected replace"); } });
      addEventListener("popstate", () => main.remove(), { once: true });
    });
    const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", {
      type: "touch" + type, touchPoints: x ? [{ x, y: 150 }] : [],
    });
    await touch("Start", 50);
    await touch("Move", 145);
    await page.waitForFunction(() => document.querySelector("section").style.transform.includes("95px"));
    assert.equal(await page.locator("[data-swipe-placeholder]").count(), width === 640 ? 1 : 0);
    // 화면 복제 예약 시점을 넘겨도 손가락을 떼기 전에는 복제하지 않는다.
    await page.evaluate(() => {
      performance.clearMeasures();
      document.querySelector("article").textContent = "changed";
    });
    await page.waitForTimeout(1800);
    const captures = () => page.evaluate(() => performance.getEntriesByName("swipe-back:capture").length);
    assert.equal(await captures(), 0);
    await touch("Cancel");
    await page.waitForFunction(() => !document.documentElement.hasAttribute("data-gesture"));
    assert.ok(page.url().endsWith("/1"));
    await page.waitForFunction(() => performance.getEntriesByName("swipe-back:capture").length > 0);
    await touch("Start", 50);
    await touch("Move", 285);
    await touch("End");
    await page.waitForURL("**/mobile/announcements", { timeout: 2500 });
    await page.waitForFunction(() => !document.querySelector("[data-swipe-back-underlay]"));
    assert.deepEqual(errors, []);
    console.log(width, "tracking, deferred capture, cancellation, single move and cleanup passed");
    await page.close();
  }
} finally {
  await browser.close();
}
