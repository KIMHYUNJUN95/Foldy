// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-order-action-check.mjs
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
  import { OrderActionBar } from "@/components/requests/order-action-bar";
  const root = createRoot(document.querySelector("main"));
  window.draw = ([locale,status]) => {
    window.calls = []; window.refreshes = 0;
    window.save = data => new Promise((resolve,reject) => {
      window.calls.push(data);
      window.fail = () => reject(new Error("offline"));
      window.conflict = () => resolve({ok:false,error:"invalid_transition"});
      window.finish = () => resolve({ok:true});
    });
    window.renderOrder = currentDeliveryDate => flushSync(() => root.render(React.createElement(OrderActionBar, {
      currentDeliveryDate, key:locale+status, orderId:"test", locale,status, labels:getDictionary(locale).mobile.orderDetail
    })));
    window.renderOrder("2027-01-12");
  };
`;
const mocks = {
  "form-entry": entry,
  "@/actions/orders": "export const updateOrderDeliveryDate=data=>window.save(data),updateOrderRequestStatus=updateOrderDeliveryDate",
  "@/components/shell/bottom-sheet": 'import React from "react";export const BottomSheet=({children,onClose,dismissDisabled})=>React.createElement("section",{"data-locked":!!dismissDisabled},children({close:()=>{window.dismiss=onClose}}))',
  "@/components/shell/permission-denied-sheet": "export const PermissionDeniedSheet=()=>null",
  "next/navigation": "export const useRouter=()=>({refresh(){window.refreshes++}})",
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
    for (const status of ["requested","approved","ordered"]) {
      await page.evaluate(args=>window.draw(args),[locale,status]);
      const reject = status==="requested";
      await page.locator(".odw-act button").nth(reject?0:1).click();
      if (reject) await page.locator("textarea").fill("draft");
      else await page.locator(".odw-day").first().click();
      const send = page.locator(".odw-btn.is-lg").last();
      await send.evaluate(button=>{button.click();button.click()});
      assert.equal(await page.locator("section").getAttribute("data-locked"),"true");
      assert.equal(await page.locator(".odw-sheet").evaluate(el=>el.inert),true);
      await page.evaluate(()=>window.fail());
      await page.waitForSelector(".odw-err");
      assert.equal(await page.locator("section").getAttribute("data-locked"),"false");
      if (reject) assert.equal(await page.locator("textarea").inputValue(),"draft");
      else assert.equal(await page.locator(".odw-day").first().getAttribute("aria-pressed"),"true");
      await send.click();
      const calls = await page.evaluate(()=>window.calls);
      assert.equal(calls.length,2);
      assert.deepEqual(calls[0],calls[1]);
      if (status==="ordered") {
        assert.deepEqual(calls[1].expectedDelivery,{date:"2027-01-12",start:null,end:null});
        await page.evaluate(()=>window.conflict());
        await page.waitForFunction(()=>window.refreshes===1);
        await page.evaluate(()=>window.renderOrder("2027-01-20"));
        await send.click();
        assert.equal(await page.evaluate(()=>window.calls.at(-1).expectedDelivery.date),"2027-01-12");
      }
      await page.evaluate(()=>window.finish());
      await page.waitForSelector(".odw-done");
      assert.equal(await page.locator(".odw-sheet").evaluate(el=>el.inert),true);
      await send.evaluate(button=>button.click());
      assert.equal(await page.evaluate(()=>window.calls.length),status==="ordered"?3:2);
      await page.evaluate(()=>window.dismiss());
      await page.waitForSelector("section",{state:"detached"});
      if (status==="ordered") {
        await page.locator(".odw-act button").last().click();
        await send.click();
        assert.equal(await page.evaluate(()=>window.calls.at(-1).expectedDelivery.date),"2027-01-20");
        await page.evaluate(()=>window.finish());
      }
    }
  }
} finally { await browser.close(); }
