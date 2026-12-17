// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-camera-retry.mjs
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  fixture: `
    import { createElement } from "react";
    import { createRoot } from "react-dom/client";
    import { AttendanceCapture } from "@/components/attendance/attendance-capture";
    window.opened = window.stopped = 0;
    Object.defineProperty(navigator, "mediaDevices", {value:{ getUserMedia:async()=>{
      window.opened++;
      const track={stop:()=>window.stopped++};
      return {getTracks:()=>[track]};
    }}});
    Object.defineProperty(navigator, "geolocation", {value:null});
    Object.defineProperty(HTMLMediaElement.prototype,"srcObject",{writable:true});
    HTMLMediaElement.prototype.play=async()=>{if(window.opened===1)throw new Error("interrupted")};
    const root=createRoot(document.querySelector("main"));
    window.closePage=()=>root.unmount();
    root.render(createElement(AttendanceCapture,{locale:window.lang}));`,
  "next/navigation": "export const useRouter=()=>({})",
  "next/link": 'export default "a"',
  "@/components/shell/bottom-sheet": "export const BottomSheet=()=>null",
  "@/lib/native-app": "export const hasNativePlugin=()=>false",
  "@/lib/haptics": "export const haptic=()=>{}",
  "@/app/mobile/attendance/actions": 'export const submitAttendanceScan=()=>{throw Error("unexpected submit")}',
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error", resolve:{alias:{"@":resolve("src")}},
  plugins:[{name:"capture", enforce:"pre",
    resolveId(id){if(Object.hasOwn(mocks,id)) return "\0"+id;},
    load(id){ if(id.startsWith(resolve("src")+"/")) { const key="@"+id.slice(resolve("src").length).replace(/\.tsx?$/, ""); if(Object.hasOwn(mocks,key)) return mocks[key]; } if(id.startsWith("\0"))return mocks[id.slice(1)];},
  }],
  build:{write:false,rollupOptions:{input:"fixture",output:{format:"iife",codeSplitting:false}}},
});
const browser=await chromium.launch();
try {
  for(const locale of ["ko","ja","en"]) {
    const page=await browser.newPage({hasTouch:true});
    page.setDefaultTimeout(2000);
    await page.route("**/*", route=>route.abort());
    await page.setContent("<main></main>");
    await page.evaluate(lang=>{window.lang=lang;},locale);
    await page.addScriptTag({content:output.find(file=>file.type==="chunk").code});
    await page.locator(".capw__retry").waitFor();
    assert.equal(await page.evaluate(()=>window.stopped),1);
    await page.locator(".capw__retry").tap();
    await page.waitForFunction(()=>window.opened===2 && !document.querySelector(".capw__retry"));
    assert.equal(await page.evaluate(()=>window.stopped),1);
    await page.evaluate(()=>window.closePage());
    assert.equal(await page.evaluate(()=>window.stopped),2);
    await page.close();
    console.log(locale,"camera retry OK");
  }
} finally {await browser.close();}
