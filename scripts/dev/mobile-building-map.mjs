// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-building-map.mjs
// 실제 건물 선택기 + 모형 단지. 회사 데이터와 Next 탐색만 로컬 대역으로 교체한다.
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
  import "@/components/calendar/mobile-calendar.css";
  import { useBuildingCatalog } from "@/components/shared/building-names";
  const root = createRoot(document.querySelector("#root"));
  const w = getDictionary(document.documentElement.lang).mobile.calendarW;
  function Picker({empty,sheet,failed}) {
    const rows = useBuildingCatalog().list.map((b,i)=>({
      property:b.canonicalName,label:b.names[document.documentElement.lang],rooms:10,
      empty:i === 0 ? empty : i%3,href:"/mobile/calendar?property="+encodeURIComponent(b.canonicalName)
    }));
    window.hrefs=rows.map(row=>row.href);
    return h(BuildingPicker,{w,rows,blocksLoadFailed:failed,...(sheet?{current:rows[0].property,onPick:()=>window.picked=true}:{})});
  }
  window.update = (empty=0,sheet=false,failed=false) => root.render(h(Picker,{empty,sheet,failed}));
  window.update();
`;
const mocks = {
  "next/link": 'export default "a"',
  "@/components/shared/building-names": `
    import { TEST_BUILDING_CATALOG } from "@/lib/__tests__/fixtures/building-catalog";
    import { indexBuildingCatalog } from "@/lib/buildings/catalog-model";
    const catalog=indexBuildingCatalog(TEST_BUILDING_CATALOG.list.slice(0,8).map((b,i)=>({
      ...b,location:i===0?null:i===1?{lat:37,lng:127}:b.location
    })));
    export const useBuildingCatalog=()=>catalog;`,
};
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"map-test", enforce:"pre",
    resolveId(id) {
      if (id === resolve("src/components/shared/building-names")) return "\0@/components/shared/building-names";
      if (id === "map-entry" || Object.hasOwn(mocks,id)) return "\0"+id;
    },
    load(id) {
      if (id === "\0map-entry") return entry;
      if (id.startsWith("\0")) return mocks[id.slice(1)];
    },
  }],
  build:{write:false,rollupOptions:{input:"map-entry",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
try {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true});
  const errors=[];
  page.on("pageerror", e=>errors.push(e.message));
  page.setDefaultTimeout(7000);
  await page.route("https://localhost/**",route=>route.fulfill({contentType:"text/html",
    body:'<meta name="viewport" content="width=device-width"><style>*{box-sizing:border-box}body{margin:20px;font:15px -apple-system,sans-serif;--text-3:#666;--separator:#eee}a{text-decoration:none;color:inherit}</style><div id="root"></div>'}));
  await page.goto("https://localhost/");
  const locale = process.env.CALENDAR_LOCALE || "ko";
  await page.evaluate(lang=>document.documentElement.lang=lang,locale);
  for (const file of output) {
    if (file.type === "chunk") await page.addScriptTag({content:file.code});
    else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
  }
  const lots=page.locator(".bpk-lot");
  const toggle=page.locator(".bpk-seg button");
  const settle=()=>page.waitForFunction(()=>document.getAnimations().every(a=>a.playState==="finished"));
  const links=locator=>locator.evaluateAll(elements=>elements.map(el=>el.getAttribute("href")).sort());
  await lots.first().waitFor();
  await settle();
  const expected=await page.evaluate(()=>[...window.hrefs].sort());
  assert.equal(expected.length,8);
  assert.deepEqual(await links(lots),expected);
  assert.equal(await lots.locator('[data-kind="house"]').count(),3);
  assert.equal(await page.locator(".bm").count(),0);
  const original=await lots.first().locator(".village-model").elementHandle();
  for(const [width,height] of [[390,844],[844,390],[720,900],[1024,768],[320,680],[390,844]]) {
    await page.setViewportSize({width,height});
    await settle();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
    assert.ok(await original.evaluate(el=>el.isConnected));
    assert.ok(await lots.evaluateAll(els=>els[0].offsetTop===els[1].offsetTop));
    assert.ok(await lots.evaluateAll(els=>els.every(el=>el.scrollWidth<=el.clientWidth+1)));
    if(process.env.MAP_CAPTURE_DIR) await page.screenshot({path:resolve(process.env.MAP_CAPTURE_DIR,"calendar-"+width+".png"),fullPage:true});
  }
  await page.evaluate(()=>window.update(4));
  await page.waitForFunction(()=>[...document.querySelectorAll(".bpk-lot")].some(el=>
    el.getAttribute("href")===window.hrefs[0] && el.querySelector(".bpk-badge")?.textContent.includes("4")));
  assert.ok(await original.evaluate(el=>el.isConnected));
  await toggle.nth(1).tap();
  await page.waitForSelector(".mcw-brow");
  assert.deepEqual(await links(page.locator(".mcw-brow")),expected);
  assert.equal(await toggle.nth(1).getAttribute("aria-pressed"),"true");
  assert.equal(await page.evaluate(()=>localStorage.getItem("foldy.calPick.view")),"list");
  await page.emulateMedia({reducedMotion:"reduce"});
  await toggle.first().tap();
  await lots.first().waitFor();
  assert.equal(await lots.first().evaluate(el=>el.getAnimations({subtree:true}).length),0);
  await page.evaluate(()=>window.update(2,true,true));
  await page.waitForSelector('.bpk-lot[aria-current="true"]');
  assert.equal(await page.locator('.bpk-badge[data-vacant="true"]').count(),0);
  assert.match(await page.locator(".bpk-sum").innerText(),/차단|blocked dates|ブロック/);
  await page.evaluate(()=>window.update(2,true));
  await page.waitForSelector('.bpk-badge[data-vacant="true"]');
  const current=page.locator('.bpk-lot[aria-current="true"]');
  await current.waitFor();
  assert.equal(await current.getAttribute("href"),await page.evaluate(()=>window.hrefs[0]));
  await page.evaluate(()=>document.addEventListener("click",e=>e.preventDefault(),{once:true}));
  await current.tap();
  assert.equal(await page.evaluate(()=>window.picked),true);
  const url=await lots.first().getAttribute("href");
  await lots.first().tap();
  await page.waitForURL("https://localhost"+url);
  assert.deepEqual(errors,[]);
  console.log("Calendar picker: 8 buildings, 3 houses, rotation, direct links, list preference and reduced motion OK");
} finally { await browser.close(); }
