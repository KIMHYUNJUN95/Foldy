// 썸네일과 서버를 제외하고 할 일 전체 화면 레일의 이미지 수와 이동을 확인한다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  fixture: `
    import {createRoot} from "react-dom/client";
    import {createElement} from "react";
    import {PhotoGallery} from "@/components/tasks/photo-gallery";
    const urls=Array.from({length:20},(_,i)=>"/img/"+i);
    createRoot(document.querySelector("main")).render(createElement(PhotoGallery,{urls,title:"Photos",closeLabel:"Close"}));
  `,
  "@/components/request-image": "export const RequestImage=()=>null",
  "@/components/shell/bottom-sheet": "export const BottomSheet=({children})=>children",
  "@/components/shell/use-body-scroll-lock": "export const useBodyScrollLock=()=>{}",
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error", resolve:{alias:{"@":resolve("src")}},
  plugins:[{name:"gallery", enforce:"pre",
    resolveId(id){ if(Object.hasOwn(mocks,id)) return "\0"+id; },
    load(id){ if(id.startsWith(resolve("src")+"/")){const key="@"+id.slice(resolve("src").length).replace(/\.tsx?$/, "");if(Object.hasOwn(mocks,key))return mocks[key];} if(id.startsWith("\0")) return mocks[id.slice(1)]; },
  }],
  build:{write:false,rollupOptions:{input:"fixture",output:{format:"iife",codeSplitting:false}}},
});
const browser=await chromium.launch();
try {
  for (const width of [390,600,1024]) {
    const page=await browser.newPage({viewport:{width,height:800},hasTouch:true});
    page.setDefaultTimeout(3000);
    page.on("pageerror",e=>console.log(e.message));
    await page.route("**/*",route=>route.fulfill({contentType:"text/html",body:'<style>.snap-x{height:400px;display:flex;overflow:auto;width:100%}.snap-x>.snap-center{flex:0 0 100%}img{max-width:100%}</style><main></main>'}));
    await page.route("**/img/*",route=>route.fulfill({contentType:"image/svg+xml",body:'<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"/>'}));
    await page.goto("https://localhost/");
    await page.addScriptTag({content:output[0].code});
    await page.locator("main button").first().click();
    await page.locator(".grid button").nth(9).click();
    const rail=page.locator(".snap-x");
    await rail.waitFor();
    await page.waitForFunction(()=>document.querySelector(".snap-x").scrollLeft>0);
    const images=rail.locator("img");
    const count=await images.count();
    console.log(width, "fullscreen images", count);
    assert.equal(count,3);
    assert.equal(await rail.locator(".snap-center").count(),20);
    for(const index of [9,10,19,0]) {
      await rail.evaluate((el,i)=>{el.scrollLeft=i*el.clientWidth;},index);
      await page.waitForFunction(i=>document.body.innerText.includes((i+1)+" / 20"),index);
      assert.equal(await images.count(),index===0||index===19?2:3);
      assert.equal(await rail.locator(".snap-center").nth(index).locator("img").getAttribute("src"),"/img/"+index);
    }
    await page.keyboard.press("Escape");
    await rail.waitFor({state:"detached"});
    await page.close();
  }
} finally {await browser.close();}
