// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-inbox-layout.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { flushSync } from "react-dom";
  import { getDictionary } from "@/lib/i18n";
  import { InboxSearchBox, InboxSearchState } from "@/components/guest-messages/inbox-search-view";
  import "@/components/guest-messages/guest-messages.css";
  const root = createRoot(document.querySelector("main"));
  window.draw = ([locale,status]) => {
    const copy = getDictionary(locale).guestMessages;
    const search = { input:status ? "Alex" : "", answer:{status,results:[]}, clear:()=>window.draw([locale,null]) };
    flushSync(()=>root.render(h("div",{className:"gm-root"},
      h("div",{className:"gm-mlist-head"}, h("h1",null,copy.title),h(InboxSearchBox,{search,copy})),
      status && h(InboxSearchState,{search,copy}))));
  };
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error", resolve:{alias:{"@":resolve("src")}},
  plugins:[{name:"inbox-preview", resolveId:id=>id==="fixture"?"\0fixture":null, load:id=>id==="\0fixture"?entry:null}],
  build:{write:false,rollupOptions:{input:"fixture",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch:true, isMobile:true });
  await page.route("**/*",route=>route.abort());
  await page.setContent('<meta name="viewport" content="width=device-width,initial-scale=1"><style>*{box-sizing:border-box}body{margin:0;font:16px system-ui}main{padding:20px;max-width:600px;margin:auto}</style><main></main>');
  for (const file of output) {
    if (file.type==="chunk") await page.addScriptTag({content:file.code});
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
  }
  const failures = [];
  for (const width of [320,390,600,1024]) {
    await page.setViewportSize({width,height:440});
    for (const locale of ["ko","ja","en"]) {
      for (const state of ["error","ready"]) {
        await page.evaluate(args=>window.draw(args),[locale,state]);
        if (width===390 && locale==="ko" && process.env.INBOX_CAPTURE) {
          await page.screenshot({path:process.env.INBOX_CAPTURE+"-"+state+".png"});
        }
        const ok = await page.evaluate(()=>{
          const field=document.querySelector(".gm-search input");
          const clear=document.querySelector(".gm-search__clear").getBoundingClientRect();
          const retry=document.querySelector(".gm-empty button");
          return clear.width>=44 && clear.height>=44 && clear.right<=field.getBoundingClientRect().right
            && (!retry || retry.offsetHeight>=44) && document.body.scrollWidth<=innerWidth
            && getComputedStyle(field).borderRadius==="12px";
        });
        if (!ok) failures.push([width,locale,state]);
        await page.locator(".gm-search__clear").tap();
        assert.equal(await page.locator("input").inputValue(),"");
      }
    }
  }
  assert.deepEqual(failures,[]);
  console.log("메시지 검색 24개 화면 검사 통과");
} finally { await browser.close(); }
