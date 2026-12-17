// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-handling-check.mjs
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { createRequire } from "node:module";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { flushSync } from "react-dom";
  import { getDictionary } from "@/lib/i18n";
  const root = createRoot(document.querySelector("main"));
  import { MaintenanceHandlingForm } from "@/components/requests/maintenance-handling-form";
  import { LostFoundHandlingForm } from "@/components/requests/lost-found-handling-form";
  window.draw = ([locale,lost]) => {
    const d = getDictionary(locale);
    window.calls = 0;
    window.save = () => new Promise(resolve => { window.calls++; window.finish = resolve });
    flushSync(() => root.render(React.createElement(lost ? LostFoundHandlingForm : MaintenanceHandlingForm, {
      key: locale+lost, canHandle:true, initialMemo:"", existingPhotoCount:0,
      initialStatus:lost?"registered":"open", copy:lost?d.lostFound:d.maintenance, imgCopy:d.requestImages
    })));
  };
`;
const mocks = {
  "form-entry": entry,
  "@/app/mobile/requests/maintenance/actions": "export const updateMaintenanceHandling=()=>window.save()",
  "@/app/mobile/requests/lost-found/actions": "export const updateLostItemHandling=()=>window.save()",
  "@/components/announcements/announcement-image-uploader": "export const AnnouncementImageUploader=()=>null",
  "@/components/requests/request-image-upload": "export const removeRequestImages=async()=>{},uploadRequestImages=async()=>{}",
  "@/components/shell/bottom-sheet": "export const BottomSheet=()=>null",
  "@/lib/haptics": "export const haptic=()=>{}",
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
  for (const file of output) {
    if (file.type === "chunk") await page.addScriptTag({ content: file.code });
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({ content: file.source });
  }
  for (const locale of ["ko","ja","en"]) {
    for (const lost of [false,true]) {
      await page.evaluate(args => window.draw(args), [locale,lost]);
      const memo = page.locator("textarea");
      await memo.fill("draft");
      await page.locator(".mdw-save").evaluate(button => { button.click(); button.click(); });
      await page.waitForSelector(".mdw-save:disabled");
      assert.equal(await page.evaluate(() => window.calls), 1);
      assert.equal(await memo.evaluate(el => { el.focus(); return document.activeElement === el; }), false);
      await page.evaluate(() => window.finish({ok:false,error:"conflict"}));
      await page.waitForSelector(".mdw-save:enabled");
      assert.equal(await memo.inputValue(), "draft");
      await memo.fill("retry");
      await page.locator(".mdw-save").tap();
      await page.evaluate(() => window.finish({ok:true}));
      await page.waitForSelector(".mdw-save.is-saved");
      assert.equal(await page.evaluate(() => window.calls), 2);
    }
  }
  console.log("6 handling save checks passed");
} finally {
  await browser.close();
}
