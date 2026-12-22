// PLAYWRIGHT_PATH=/path/to/playwright CHROME_CHANNEL=chrome node scripts/dev/mobile-swipe-check.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
import { attachSwipeBack } from "@/lib/swipe-back/controller";
import { installHistoryTracker, getHistoryIndex } from "@/lib/swipe-back/history-tracker";
import { trackScreen, clearSwipeSnapshots, getSnapshot, getSnapshotByUrl } from "@/lib/swipe-back/snapshot-store";
Object.assign(window, { attachSwipeBack, installHistoryTracker, getHistoryIndex, trackScreen, clearSwipeSnapshots, getSnapshot, getSnapshotByUrl });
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
    const writes = await page.evaluate(() => {
      const root = document.querySelector("main");
      const queue = [];
      const original = window.requestIdleCallback;
      window.requestIdleCallback = fn => queue.push(fn);
      const stale = window.trackScreen(root, "qa");
      stale.commit(0, "/stale");
      stale.dispose();
      window.clearSwipeSnapshots();
      const current = window.trackScreen(root, "qa");
      current.commit(1, "/old");
      current.commit(2, "/next");
      current.commit(1, "/latest");
      const scheduled = queue.length;
      queue.shift()(); // 로그아웃 전 예약
      queue.shift()(); // 첫 화면만 직렬화, 저장은 아직
      const midway = sessionStorage.getItem("stayops:swipe-snapshots");
      current.commit(2, "/updated");
      current.dispose();
      let steps = 0;
      while (queue.length && steps++ < 10) queue.shift()();
      window.requestIdleCallback = original;
      const stored = JSON.parse(sessionStorage.getItem("stayops:swipe-snapshots"));
      window.clearSwipeSnapshots();
      return [scheduled, midway, steps, stored.map(item => item.url)];
    });
    assert.deepEqual(writes, [2, null, 2, ["/latest", "/updated"]]);
    const pending = await page.evaluate(() => {
      const root = document.querySelector("main");
      const surface = root.firstChild;
      const queue = [];
      const original = window.requestIdleCallback;
      window.requestIdleCallback = fn => queue.push(fn);
      const capture = window.trackScreen(root, "qa");
      surface.textContent = "old";
      capture.commit(1, "/same");
      queue.shift()();
      surface.innerHTML = "<article>new</article>".repeat(25);
      surface.scrollTop = 110;
      capture.commit(1, "/same");
      for (let i = 2; i <= 7; i++) capture.commit(i, "/" + i);
      const fresh = window.getSnapshot(1, "/same");
      const result = [fresh.node.textContent.startsWith("new"), fresh.scrolls[0][1],
        window.getSnapshotByUrl("/same") === fresh];
      queue.shift()();
      root.cloneNode = () => { throw Error("failed capture"); };
      surface.textContent = "changed";
      capture.commit(1, "/same");
      delete root.cloneNode;
      result.push(window.getSnapshot(1, "/same"), window.getSnapshotByUrl("/same"));
      while (queue.length) queue.shift()();
      result.push(window.getSnapshot(1, "/same"));
      capture.commit(3, "/other");
      capture.commit(5, "/other2");
      queue.shift()(); // 일부 직렬화 후 계정 변경
      window.trackScreen(root, "other").dispose();
      window.trackScreen(root, "qa").dispose();
      capture.commit(4, "/expired-session");
      capture.dispose();
      queue.forEach(run => run());
      result.push(window.getSnapshot(3, "/other"), window.getSnapshot(4, "/expired-session"));
      window.requestIdleCallback = original;
      window.clearSwipeSnapshots();
      return result;
    });
    assert.deepEqual(pending, [true, 110, true, null, null, null, null, null]);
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
