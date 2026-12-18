// PLAYWRIGHT_PATH=/path/to/playwright CHROME_CHANNEL=chrome node scripts/dev/dashboard-map-check.mjs
// 실제 공용 지도 카드와 테스트 카탈로그. 네트워크와 운영 DB 없이 확인한다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const mocks = {
  "next/dynamic": 'import {lazy} from "react";export default load=>lazy(async()=>({default:await load()}))',
  "next/link": 'export default "a"',
  "@/components/shared/building-names": 'import { TEST_BUILDING_CATALOG } from "@/lib/__tests__/fixtures/building-catalog";export const useBuildingCatalog=()=>TEST_BUILDING_CATALOG',
  "map-entry": `
    import {createElement as h} from "react";
    import {createRoot} from "react-dom/client";
    import {DashboardBuildingMap} from "@/components/admin/dashboard-building-map";
    import {buildingMapCopy,pickMapCardCopy} from "@/components/admin/building-map-copy";
    import {TEST_BUILDING_CATALOG} from "@/lib/__tests__/fixtures/building-catalog";
    import {getDictionary} from "@/lib/i18n";
    const root=createRoot(document.querySelector("#root"));
    const locale=document.documentElement.lang;
    const d=getDictionary(locale.split("-")[0]);
    const sites=TEST_BUILDING_CATALOG.list.filter(b=>b.location);
    window.update=(booked=false)=>{
      const buildings=sites.map((b,i)=>({
        property:b.canonicalName,label:b.canonicalName,rooms:Array.from({length:8},(_,j)=>({label:String(j+101),state:"stay"})),
        empty:i===0&&booked?1:i<3?2:i<6?1:0,checkIns:i===6?1:0,checkOuts:0,
        cleanDone:0,cleanTotal:i<5?1:0,cleanLeft:i<5?["101"]:[],inRooms:[],outRooms:[]
      }));
      const feed=buildings.slice(0,booked?3:2).map((b,i)=>({kind:"booking",at:"2026-12-18T03:10:00Z",id:String(i),room:"30"+i,property:booked&&i===2?buildings[0].property:b.property,source:"Airbnb",checkIn:"2026-12-18",checkOut:"2026-12-20"}));
      root.render(h(DashboardBuildingMap,{c:pickMapCardCopy(d.admin.console),mapCopy:buildingMapCopy(d.mobile.calendarW),locale,mobile:window.innerWidth<1000,data:{buildings,feed}}));
    };
    window.update();`,
};
const { output } = await build({
  configFile:false, esbuild:{jsx:"automatic"}, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"dashboard-map", enforce:"pre",
    resolveId(id) { if(id===resolve("src/components/shared/building-names")) return "\0@/components/shared/building-names"; if (Object.hasOwn(mocks,id)) return "\0"+id; },
    load(id) { if (id.startsWith("\0")) return mocks[id.slice(1)]; },
  }],
  build:{write:false,rollupOptions:{input:"map-entry",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL});
try {
  for (const [width,lang] of [[1600,"ko-KR"],[390,"ko"],[320,"en"],[720,"ja"],[1024,"ja-JP"]]) {
    const page = await browser.newPage({viewport:{width,height:900}, reducedMotion:width===320?"reduce":"no-preference"});
    page.setDefaultTimeout(6000);
    const errors=[];
    page.on("pageerror",e=>{errors.push(e.message);console.error(e.message)});
    await page.setContent(`<html lang="${lang}"><style>*{box-sizing:border-box}body{margin:12px;font:15px -apple-system,sans-serif}button{font:inherit}a{text-decoration:none}button,ul,h3{margin:0;padding:0}</style><div id="root"></div></html>`);
    for (const f of output) {
      if (f.type==="chunk") await page.addScriptTag({content:f.code});
      else if (f.fileName.endsWith(".css")) await page.addStyleTag({content:String(f.source)});
    }
    await page.waitForSelector(".bm-chip").catch(async e=>{console.log(await page.evaluate(()=>document.body.innerHTML.slice(0,750)));throw e});
    await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState==="finished"));
    assert.equal(await page.locator(".bm-b").count(),8);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    if (process.env.MAP_CAPTURE_DIR) await page.screenshot({path:resolve(process.env.MAP_CAPTURE_DIR,"building-"+width+".png"),fullPage:true});
    const original=await page.locator(".bm").elementHandle();
    await page.evaluate(()=>window.update(true));
    await page.waitForFunction(()=>document.querySelector(".dhm-sum span:last-child b").textContent==="8");
    assert(await original.evaluate(el=>el.isConnected));
    for(const n of [1,2,0]) await page.locator(".dhm-flt button").nth(n).click();
    await page.locator(".dhm-fd").first().click();
    const url=await page.locator(".dhm-go").getAttribute("href");
    assert(url.startsWith(width<1000?"/mobile/calendar?property=":"/admin/calendar?property="));
    await page.locator(".dhm-back").click();
    await page.waitForFunction(()=>document.getAnimations().every(a=>a.playState==="finished"));
    assert.deepEqual(errors,[]);
    console.log(width,lang,"OK");
    await page.close();
  }
} finally { await browser.close(); }
