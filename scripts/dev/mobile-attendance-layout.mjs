// 로컬 Chromium에서 실제 근무 기록 화면과 월 선택기를 확인한다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  "attendance-fixture": `
    import { createRoot } from "react-dom/client";
    import { createElement } from "react";
    import { AttendanceHistory } from "@/components/attendance/attendance-history";
    import { AttendancePay } from "@/components/attendance/attendance-pay";
    const root=createRoot(document.querySelector("main"));
    window.renderHistory=([locale,kind])=>root.render(createElement(kind==="history"?AttendanceHistory:AttendancePay,{view:{ym:"2025-09",salariedOnly:true,days:[],allowanceTotal:0},
      key:locale, locale, summary:{date:"2026-01-01"}, sessions:[], currentYm:"2026-01", ym:"2025-09"
    }));`,
  "next/navigation": "export const useRouter=()=>({push:()=>{}})",
  "next/link": 'export default "a"',
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"attendance-local", enforce:"pre",
    resolveId(id) { if(Object.hasOwn(mocks,id)) return "\0"+id; },
    load(id) { if(id.startsWith("\0")) return mocks[id.slice(1)]; },
  }],
  build:{write:false,rollupOptions:{input:"attendance-fixture",output:{format:"iife",codeSplitting:false}}},
});
const browser=await chromium.launch();
try {
  const page=await browser.newPage({hasTouch:true,reducedMotion:"reduce"});
  page.on("pageerror",e=>console.error(e.message));
  page.setDefaultTimeout(1800);
  await page.route("**/*",r=>r.abort());
  await page.setContent('<style>*{box-sizing:border-box}body,h1{margin:0}body{font:16px system-ui}main{padding:20px}button{font:inherit}</style><main></main>');
  for(const file of output) {
    if(file.type==="chunk") await page.addScriptTag({content:file.code});
    else if(file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
  }
  const failures=[];
  for(const kind of ["history","pay"]) for(const width of [320,390,600,1024]) {
    await page.setViewportSize({width,height:850});
    for(const locale of ["ko","ja","en"]) {
      await page.evaluate(args=>{document.documentElement.lang=args[0];window.renderHistory(args)},[locale,kind]);
      await page.waitForSelector(".msw__label");
      await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
      const geometry=await page.evaluate(()=> {
        const row=document.querySelector(".ptitle-row").getBoundingClientRect();
        const picker=document.querySelector(".msw").getBoundingClientRect();
        const next=document.querySelector(".msw__arrow--next");
        const box=next.getBoundingClientRect();
        return {hit:next.contains(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)),overflow:document.body.scrollWidth-innerWidth,right:Math.round(picker.right-row.right),height:row.height};
      });

      if(geometry.overflow>0||geometry.right>1 || !geometry.hit) failures.push({kind,width,locale,geometry});
      await page.locator(".msw__label").tap();
      await page.waitForSelector(".msw__opt");
      const targets = await page.locator(".msw button").evaluateAll(buttons =>
        buttons.map(button => Math.min(button.offsetWidth, button.offsetHeight)),
      );
      if (targets.length !== 15 || Math.min(...targets) < 44) failures.push({kind,width,locale,targets});
      if (process.env.ATT_MENU_SCREEN && kind === "history" && width === 390 && locale === "ko") {
        await page.screenshot({path:process.env.ATT_MENU_SCREEN,clip:{x:0,y:0,width,height:470}});
      }
      await page.locator(".msw__backdrop").tap({position:{x:5,y:5}});
      if(process.env.ATT_SCREEN && locale==="en") await page.screenshot({path:process.env.ATT_SCREEN+kind+width+".png"});
    }
  }
  assert.deepEqual(failures,[]);
} finally {await browser.close()}
