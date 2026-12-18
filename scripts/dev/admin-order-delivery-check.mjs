// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/admin-order-delivery-check.mjs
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
  import { OrdersActionModal } from "@/components/admin/orders/orders-action-modal";
  const root = createRoot(document.querySelector("main"));
  window.draw = ({locale,delivery,key}) => {
    const d=getDictionary(locale);
    const deliv=delivery.start && delivery.end ? {mode:"range",start:delivery.start,end:delivery.end} : {mode:"point",date:delivery.date};
    flushSync(()=>root.render(React.createElement(OrdersActionModal,{
      key,locale,kind:"editdeliv",shared:d.admin.shared,t:d.admin.orders.console,todayKey:"2026-12-17",
      order:{id:"test",items:[],title:"Test",totalQty:1,buildingLabel:"Demo",deliv,deliverySnapshot:delivery},
      onConfirm:(_kind,_id,payload)=>{window.result=payload},
    })));
  };
`;
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "delivery", enforce: "pre",
    resolveId(id) {
      if (id==="form-entry") return "\0form-entry";
    },
    load(id) { if (id==="\0form-entry") return entry; },
  }],
  build: { write: false, rollupOptions: { input: "form-entry", output: { format: "iife", codeSplitting: false } } },
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent("<main></main>");
  for (const file of output) if (file.type === "chunk") await page.addScriptTag({content:file.code});
  const original = { date:null,start:"2026-12-19",end:"2026-12-21" };
  const latest = { date:"2026-12-25",start:null,end:null };
  for (const locale of ["ko","ja","en"]) {
    const draw = (delivery,key)=>page.evaluate(props=>window.draw(props),{locale,delivery,key});
    await draw(original,1);
    await draw(latest,1);
    await page.locator(".lfm__ok").click();
    assert.deepEqual(await page.evaluate(()=>window.result.expectedDelivery),original);
    await draw(latest,2);
    await page.locator(".lfm__ok").click();
    assert.deepEqual(await page.evaluate(()=>window.result.expectedDelivery),latest);
    console.log(locale,"OK");
  }
} finally {
  await browser.close();
}
