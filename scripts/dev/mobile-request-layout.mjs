// npm run build 후 PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-request-layout.mjs
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const chunks = [".next/static/chunks", ".next/static/immutable/chunks"].find(path => existsSync(path));
assert.ok(chunks, "먼저 npm run build를 실행하세요.");
const globals = readdirSync(chunks).filter(file => file.endsWith(".css"))
  .map(file => readFileSync(resolve(chunks, file), "utf8"))
  .find(css => css.includes("94dvh") && css.includes("overscroll-y-contain"));
assert.ok(globals);

const entry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { flushSync } from "react-dom";
  import { LostFoundArchiveList } from "@/components/requests/lost-found-archive-list";
  import { OrderCreateForm } from "@/components/requests/order-create-form";
  import { MaintenanceCreateForm } from "@/components/requests/maintenance-create-form";
  import { LostFoundCreateForm } from "@/components/requests/lost-found-create-form";
  import { getDictionary } from "@/lib/i18n";
  const root = createRoot(document.querySelector("main"));
  window.archive = ([locale,kind]) => {
    const d = getDictionary(locale);
    flushSync(() => root.render(React.createElement(LostFoundArchiveList, {
      key: locale+kind, locale, items: [], stats: {total:0,month:0,week:0}, buildingOptions: [],
      copy: d.lostFound[kind], filterLabel: d.mobile.filterButton
    })));
  };
  window.draw = ([locale, n]) => {
    const d = getDictionary(locale);
    const form = [OrderCreateForm, MaintenanceCreateForm, LostFoundCreateForm][n];
    flushSync(() => root.render(React.createElement(form, {
      key: locale+n, locale, buildings: ["A"], buildingLabels: {}, roomCatalog: [],
      cleaningSessionId: "", defaultRoom: "", initialPropertyName: "", linkedGuestName: "",
      linkedReservationId: "", copy: [d.mobile.orderForm,d.maintenance,d.lostFound][n],
      imgCopy: d.requestImages, organizationId: "local", reporterName: "Alexander".repeat(5)
    })));
  };
`;
const mocks = {
  "form-entry": entry,
  "next/link": "export default 'a'",
  "@/app/mobile/maintenance/new/actions": "export const createMaintenanceReport=()=>{}",
  "@/app/mobile/lost-found/new/actions": "export const createLostItem=()=>{}",
  "@/app/mobile/orders/new/actions": "export const createOrderRequest=()=>{}",
  "@/components/announcements/announcement-image-uploader": "export const AnnouncementImageUploader=()=>null",
  "@/components/requests/request-image-upload": "export const removeRequestImages=async()=>{},uploadRequestImageOne=async()=>{}",
  "@/lib/haptics": "export const haptic=()=>{}",
  "next/navigation": "export const unstable_rethrow=()=>{}",
};
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "forms", enforce: "pre",
    resolveId(id) {
      const key = id.replace(resolve("src"), "@");
      if (Object.hasOwn(mocks, key)) return "\0"+key;
    },
    load(id) { if (id.startsWith("\0")) return mocks[id.slice(1)]; },
  }],
  build: { write: false, rollupOptions: { input: "form-entry", output: { format: "iife", codeSplitting: false } } },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch: true });
  await page.route("**/*", route => route.abort());
  await page.setContent("<main style='padding:0 20px'></main>");
  await page.addStyleTag({ content: globals });
  for (const file of output) {
    if (file.type === "chunk") await page.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({ content: file.source });
  }
  for (const width of [320,390,640,1024]) {
    await page.setViewportSize({ width, height: 900 });
    for (const locale of ["ko","ja","en"]) {
      for (const kind of ["disposed", "returned"]) {
        await page.evaluate(args => window.archive(args), [locale,kind]);
        const overflow = await page.locator(".lfa-bar").evaluate(bar =>
          bar.querySelector(".rqw-filter").getBoundingClientRect().right - bar.getBoundingClientRect().right);
        assert.ok(overflow <= 1, JSON.stringify({ width, locale, kind, overflow }));
      }
      for (let n=0; n<3; n++) {
        await page.evaluate(args => window.draw(args), [locale,n]);
        const overflow = await page.locator(".ofw-who").evaluate(el => el.scrollWidth - el.clientWidth);
        assert.ok(overflow <= 1, JSON.stringify({ width, locale, n, overflow }));
        assert.ok(await page.locator(".ofw-submit").isVisible());
      }
    }
  }
  console.log("요청 등록·분실물 내역 5종 × 3언어 × 4폭 통과");
} finally {
  await browser.close();
}
