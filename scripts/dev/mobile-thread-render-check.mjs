import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";
import { mocks as baseMocks } from "./guest-composer-mocks.mjs";
const mocks = {
  ...baseMocks,
  "@/components/guest-messages/message-body-view": `
    export const MessageBodyView=({body,textOverride})=>{
      window.renders++;
      return textOverride ?? body;
    };
  `,
};
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import {createElement as h,createRef} from "react";
  import {createRoot} from "react-dom/client";
  import {getDictionary} from "@/lib/i18n";
  import {ThreadMessages} from "@/components/guest-messages/gm-parts";
  const root=createRoot(document.querySelector("main"));
  const messages=Array.from({length:300},(_,i)=>({
    id:String(i),direction:window.mixed ? ["guest","host","internal"][i%3] : "guest",sentAt:"2026-01-01T10:00:00Z",get body(){window.reads.add(i);return "original "+i;},
    images:[],attachmentCount:0,bodyTranslated:"translated "+i,translatedLang:"ko",
  }));
  const thread={messages,conversation:{id:"local",channel:"airbnb"}};
  const copy=getDictionary("ko").guestMessages;
  const endRef=createRef();
  window.renders=0;
  window.reads=new Set();
  const notify=()=>{};
  const onChanged=()=>{};
  const onTogglePick=id=>{
    window.picked=id;
    window.reads.clear();
    window.draw(true,new Set([id]));
  };
  window.draw=(selectable=false,pickedIds=new Set())=>root.render(h(ThreadMessages,{
    thread,copy,locale:"ko",canReply:true,translateAll:false,endRef,selectable,
    onTogglePick,pickedIds,notify,onChanged,
  }));
  window.draw();
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"thread-test", enforce:"pre",
    resolveId(id) {
      if (id === "test-entry" || Object.hasOwn(mocks,id)) return "\0"+id;
    },
    load(id) {
      if (id.startsWith(resolve("src")+"/")) {
        const key="@"+id.slice(resolve("src").length).replace(/\.tsx?$/, "");
        if (Object.hasOwn(mocks,key)) return mocks[key];
      }
      if (id === "\0test-entry") return entry;
      if (id.startsWith("\0")) return mocks[id.slice(1)];
    },
  }],
  build:{write:false,rollupOptions:{input:"test-entry",output:{format:"iife",codeSplitting:false}}},
});
const browser = await chromium.launch();
try {
  for (const mixed of [false,true]) {
    const page = await browser.newPage();
    page.setDefaultTimeout(4000);
    page.on("pageerror", error => { throw error; });
    await page.route("**/*", route => route.abort());
    await page.setContent("<main></main>");
    await page.evaluate(value=>{window.mixed=value;},mixed);
    await page.addScriptTag({ content: output.find(f=>f.type==="chunk").code });
    const rows = page.locator(".gm-msg--guest");
    await rows.last().waitFor();
    assert.equal(await rows.count(),mixed ? 100 : 300);
    assert.equal(await page.locator(".gm-msg--host").count(),mixed ? 100 : 0);
    assert.equal(await page.locator(".gm-msg--note").count(),mixed ? 100 : 0);
    assert.equal(await page.evaluate(()=>window.renders),300);
    await rows.nth(mixed ? 50 : 150).locator("button").click();
    await page.waitForFunction(()=>window.renders>300);
    assert.equal(await page.evaluate(()=>window.renders),301);
    assert.equal(await rows.nth(mixed ? 50 : 150).locator(".gm-bubble").innerText(),"original 150");
    assert.equal(await rows.last().locator(".gm-bubble").innerText(),mixed ? "translated 297" : "translated 299");
    await page.evaluate(()=>window.draw(true));
    await rows.nth(mixed ? 50 : 150).locator(".gm-bubble--pick").click();
    await page.waitForSelector(".gm-msg[data-picked]");
    assert.deepEqual(await page.evaluate(()=>Array.from(window.reads)),[150]);
    assert.equal(await page.evaluate(()=>window.picked),"150");
    console.log(mixed ? "mixed" : "guest", "300 messages: one translation re-render, one selection read");
    await page.close();
  }
} finally {
  await browser.close();
}
