// PLAYWRIGHT_PATH=/path/to/playwright CHROME_CHANNEL=chrome node scripts/dev/admin-history-check.mjs
// 실제 CSS와 탐색 컴포넌트. 설치 상태만 matchMedia 대역으로 바꾼다.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
import { createElement, useEffect } from "react";
import { createRoot } from "react-dom/client";
import { AdminHistory } from "@/components/shell/admin-history";
function Probe(){
  useEffect(()=>{window.ready=true},[]);
  return createElement(AdminHistory, {back:"Back", forward:"Forward"});
}
createRoot(document.querySelector(".top")).render(createElement(Probe));
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"history-test",
    resolveId(id) { if(id==="history-test") return "\0history-test"; },
    load(id) { if(id==="\0history-test") return entry; },
  }],
  build:{write:false,rollupOptions:{input:"history-test",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
try {
  for (const touch of [false,true]) {
    const page = await browser.newPage({hasTouch:touch,isMobile:touch});
    page.setDefaultTimeout(3500);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    await page.route("https://localhost/**",route=>route.fulfill({contentType:"text/html",body:`
      <main><div class="asb-layout"><aside class="asb"><nav></nav></aside><section class="main">
        <header class="top"></header>
        <div class="admcal__grid-wrap" style="width:320px"><div style="width:1200px;height:100px"></div></div>
      </section></div></main>`}));
    await page.goto("https://localhost/admin");
    for(const file of ["app/globals","components/shell/admin-sidebar","components/admin/calendar/admin-reservation-console"]) {
      const css=await readFile(resolve("src",file+".css"),"utf8");
      await page.addStyleTag({content:css.replace('@import "tailwindcss";',"")});
    }
    const axes=selector=>page.locator(selector).evaluate(el=>{
      const style=getComputedStyle(el);
      return [style.overscrollBehaviorX,style.overscrollBehaviorY];
    });
    for(const el of ["html","body"]) assert.deepEqual(await axes(el),["none","none"]);
    await page.evaluate(()=>{
      document.querySelector("main").className="adm";
      const real=window.matchMedia.bind(window);
      const standalone=new EventTarget();
      standalone.matches=false;
      window.matchMedia=q=>q==="(display-mode: standalone)"?standalone:real(q);
      window.install=()=>{
        standalone.matches=true;
        standalone.dispatchEvent(new Event("change"));
      };
    });
    for(const el of ["html","body"]) assert.deepEqual(await axes(el),[touch?"none":"auto","none"]);
    assert.deepEqual(await axes(".asb nav"),["auto","contain"]);
    assert.equal((await axes(".admcal__grid-wrap"))[0],"contain");
    if(!touch){
      await page.locator(".admcal__grid-wrap").hover();
      await page.mouse.wheel(120,0);
      await page.waitForFunction(()=>document.querySelector(".admcal__grid-wrap").scrollLeft>0);
    }
    await page.addScriptTag({content:output[0].code});
    await page.waitForFunction(()=>window.ready);
    const buttons=page.locator(".asb-history button");
    assert.equal(await buttons.count(),0);
    const preservesNative = selector => page.locator(selector).evaluate(el =>
      [{metaKey:true,code:"BracketLeft"},{altKey:true,key:"ArrowLeft"}].every(key =>
        el.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,...key}))));
    assert.ok(await preservesNative("main"));
    await page.evaluate(()=>window.install());
    if(!touch){
      await buttons.first().waitFor();
      const disabled=async (a,b)=>page.waitForFunction(expected=>{
        const buttons=[...document.querySelectorAll(".asb-history button")];
        return buttons.length===2 && buttons.every((el,i)=>el.disabled===expected[i]);
      },[a,b]);
      await disabled(true,true);
      const calls = await page.evaluate(() => {
        const original = [history.back, history.forward];
        let count = 0;
        try {
          history.back = history.forward = () => { count++; };
          for (const code of ["BracketLeft","BracketRight"]) {
            window.dispatchEvent(new KeyboardEvent("keydown",{metaKey:true,code,cancelable:true}));
          }
          return count;
        } finally {
          [history.back, history.forward] = original;
        }
      });
      assert.equal(calls,0);
      await page.evaluate(()=>history.pushState({},"","/admin/calendar"));
      await disabled(false,true);
      await buttons.first().click();
      await page.waitForURL("https://localhost/admin");
      await disabled(true,false);
      await buttons.last().click();
      await page.waitForURL("https://localhost/admin/calendar");
      await disabled(false,true);
      await page.evaluate(()=>document.body.append(document.createElement("input")));
      assert.ok(await preservesNative("input"));
      for(const [back,forward] of [["Meta+BracketLeft","Meta+BracketRight"],["Alt+ArrowLeft","Alt+ArrowRight"]]){
        await page.keyboard.press(back);
        await page.waitForURL("https://localhost/admin");
        await disabled(true,false);
        await page.keyboard.press(forward);
        await page.waitForURL("https://localhost/admin/calendar");
        await disabled(false,true);
      }
      await page.goBack();
      await disabled(true,false);
      await page.goForward();
      await disabled(false,true);
    } else {
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.equal(await buttons.count(),0);
    }
    assert.deepEqual(errors,[]);
    console.log(touch?"touch-only OK":"desktop tab, grid and standalone history OK");
    await page.close();
  }
} finally { await browser.close(); }
