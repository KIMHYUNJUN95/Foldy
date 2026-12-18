// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-building-map.mjs
// 실제 건물 선택기 + 지도. 회사 데이터와 Next 탐색만 로컬 대역으로 교체한다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { BuildingPicker } from "@/components/calendar/building-picker";
  import { getDictionary } from "@/lib/i18n";
  const root = createRoot(document.querySelector("#root"));
  const w = getDictionary("ko").mobile.calendarW;
  window.update = (empty=0) => root.render(h(BuildingPicker, { w,
    rows: Array.from({length:8}, (_,i)=>({ property:String(i),label:"건물"+i,rooms:10,
      empty:i === 0 ? empty : i%3, href:"/test/"+i }))
  }));
  window.update();
`;
const mocks = {
  "next/dynamic": 'import { lazy } from "react"; export default load=>lazy(async()=>({default:await load()}))',
  "next/navigation": 'export const useRouter=()=>({push:url=>{window.opened=url}})',
  "next/link": 'export default "a"',
  "@/components/calendar/building-map/map-places": `
    export const useBuildingMapPlaces=()=>({placeOf:i=>({
      lat:35.695+Math.floor(i/4)*0.009,lng:139.69+(i%4)*0.006,floors:4+Number(i),size:[1,1]
    })})`,
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"map-test", enforce:"pre",
    resolveId(id) {
      if (id === "map-entry" || Object.hasOwn(mocks,id)) return "\0"+id;
    },
    load(id) {
      if (id === "\0map-entry") return entry;
      if (id.endsWith("/building-map/map-places.ts")) return mocks["@/components/calendar/building-map/map-places"];
      if (id.startsWith("\0")) return mocks[id.slice(1)];
    },
  }],
  build:{write:false,rollupOptions:{input:"map-entry",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  page.on("pageerror", e=>console.error(e.message));
  page.setDefaultTimeout(7000);
  await page.route("https://localhost/**",route=>route.fulfill({contentType:"text/html",
    body:'<meta name="viewport" content="width=device-width"><style>body{margin:0 20px} .mcw-brow{display:block}</style><div id="root"></div>'}));
  await page.goto("https://localhost/");
  for (const file of output) {
    if (file.type === "chunk") await page.addScriptTag({content:file.code});
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
  }
  await page.waitForSelector(".bm-chip");
  await page.waitForFunction(()=>document.getAnimations().every(a=>a.effect.getTiming().iterations===Infinity));
  assert.equal(await page.locator(".bm-b").count(),8);
  assert.equal(await page.locator(".bm").evaluate(el=>el.getAnimations({subtree:true}).filter(a=>a.effect.getTiming().iterations===Infinity).length),0);
  const building = page.locator(".bm-b").filter({has:page.locator('[aria-label^="건물0"]')});
  assert.equal(await building.evaluate(el=>el.getAnimations({subtree:true})
    .filter(a=>a.effect.getTiming().iterations===Infinity && a.playState==="running").length),0);
  await page.evaluate(()=>window.update(1));
  const beam = building.locator(".bm-b__dot");
  await beam.waitFor({state:"attached"});
  await page.waitForSelector(".bm-b.is-vac [aria-label^='건물0']",{state:"attached"});
  const delay = await beam.evaluate(el=>{
    if (getComputedStyle(el).visibility !== "visible") throw Error("빈방 표시가 숨겨짐");
    return Math.max(0,...el.getAnimations().map(a=>a.effect.getTiming().delay-Number(a.currentTime)));
  });
  const chip = page.locator(".bm-chip").filter({hasText:"건물0"});
  const badge = await chip.locator("em").elementHandle();
  await page.evaluate(()=>window.update(2));
  await page.waitForFunction(()=>[...document.querySelectorAll(".bm-chip")]
    .some(c=>c.textContent.includes("건물0") && c.querySelector("em")?.textContent.includes("2")));
  assert.ok(await badge.evaluate(el=>el.isConnected));
  await chip.tap();
  const position = async () => {
    await page.waitForFunction(()=>document.querySelector(".bm").clientWidth ===
      document.querySelector(".bpk-map").clientWidth);
    await page.waitForTimeout(950);
    return building.evaluate(el=>{
      const box=el.closest(".bm").getBoundingClientRect();
      const p=el.getBoundingClientRect();
      return Math.round(p.x-box.x-box.width/2);
    });
  };
  const offsets=[await position()];
  for (const [width,height] of [[844,390],[1024,768],[390,844]]) {
    await page.setViewportSize({width,height});
    offsets.push(await position());
  }
  await page.evaluate(()=>{window.original=document.querySelector(".bm-b");document.querySelector(".bpk-map").style.display="none"});
  await page.waitForTimeout(150);
  await page.evaluate(()=>{document.querySelector(".bpk-map").style.display=""});
  await page.waitForSelector(".bm-chip");
  const kept=await page.evaluate(()=>window.original===document.querySelector(".bm-b"));
  console.log({delay,offsets,kept});
  await page.getByRole("radio",{name:"목록"}).tap();
  await page.getByRole("radio",{name:"지도"}).tap();
  await page.waitForSelector(".bm--short .bm-chip");
  assert.ok(kept);
  assert.ok(offsets.every(x=>Math.abs(x)<12));
  assert.equal(delay,0);
  await page.emulateMedia({reducedMotion:"reduce"});
  await page.getByRole("radio",{name:"목록"}).tap();
  await page.getByRole("radio",{name:"지도"}).tap();
  await page.waitForSelector(".bm-chip");
  assert.equal(await page.locator(".bm").evaluate(el=>el.getAnimations({subtree:true})
    .filter(a=>a.effect.getTiming().iterations===Infinity).length),0);
} finally { await browser.close(); }
