// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/pc-reply-check.mjs
// 실제 작성기와 AI 도우미에 지연 응답을 주입한다. 외부 요청과 실제 전송은 막는다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { getDictionary } from "@/lib/i18n";
  import { Composer } from "@/components/guest-messages/gm-parts";
  import "@/components/guest-messages/guest-messages.css";
  const d = getDictionary(window.lang);
  const root = createRoot(document.querySelector("#root"));
  window.draw = () => root.render(h("div", {className:"gm-root gm-tfoot"}, h(Composer, {
      organizationId:"local", variant:"pc", locale:window.lang, canReply:!window.readOnly, canManageReplies:false,
      copy:d.guestMessages, clockCopy:d.worldClock, notify:()=>{}, onSent:()=>{},
      thread:{conversation:{id:window.thread||"local",channel:"airbnb",guestLanguage:"ja"},messages:[{id:window.mid||"m1",direction:"guest"}],reservation:{}},
      sendReply:window.unexpected,
    })));
  window.draw();
`;
const mocks = {
  "@/components/providers/session-provider":
    'export const useSession=()=>({session:{organization:{id:window.org||"local"},user:{id:window.writer||"writer"}}})',
  "next/link": 'export default "a"',
  "@/actions/guest-messages": `
    export const translateGuestMessage=window.unexpected, prepareGuestReplyPhotoUpload=window.unexpected;
    export const previewReplyTranslation=async()=>new Promise(r=>window.resolveTranslation=()=>r({ok:true,text:"Translation A",language:"en"}));
  `,
  "@/lib/haptics": "export const haptic=()=>{}",
  "@/components/shared/building-names": "export const useBuildingName=()=>{}, useRoomPlaceLabel=()=>{}",
  "@/components/admin/shared/adm-dropdown":
    'import {createElement as h} from "react"; export const AdmDropdown=({onChange})=>h("button",{id:"translate",onClick:()=>onChange("en")},"Translate")',
  "@/components/shared/guest-local-time": "export const GuestNightNotice=()=>null",
  "@/components/shell/split-list": "export const useIsTablet=()=>innerWidth>=1000",
};
for (const [name, code] of Object.entries({
  "guest-writes": "export const guestWrites=new Proxy({},{get:()=>window.unexpected})",
  "reply-send": "export const composerShowsQueuedToast=()=>false",
  "composer-inserts": "export const InsertTools=()=>null",
  "task-create": "export const TaskLinkLine=()=>null",
  "ai-state": "export const SourceChipsRow=()=>null, SourceFoot=()=>null",
  "gm-common": "export const GmConfirm=()=>null, errorText=()=>''",
  "message-body-view": "export const MessageBodyView=()=>null",
  "reply-photo-parts": "export const PhotoAddButton=()=>null,ReplyPhotoStrip=()=>null,SentPhotoGroup=()=>null",
  "use-reply-photos": "export const useReplyPhotos=()=>({items:[],max:5,compressing:false})",
}))
  mocks["@/components/guest-messages/" + name] = code;

Object.assign(mocks, {
  "@/components/ai/yura": "export const Yura=()=>null",
  "@/components/ai/yura-conversation": "export const setYuraConversation=()=>{}",
  "@/components/shell/bottom-sheet": "export const BottomSheet=()=>null",
  "@/actions/guest-messages-compose": "export const getComposerInserts=async()=>({ok:false})",
  "@/actions/guest-messages-assist":
    'export const getReplyAssist=async()=>({kind:"ready",suggestions:[],similar:[],capReached:false}),markAssistDiscarded=async()=>{},markAssistWrong=async()=>{},draftGuestReply=()=>new Promise(r=>window.finishAI=()=>r({ok:true,kind:"draft",draftId:"draft1",text:"AI for message 1",checks:[],placeholders:[],needsHuman:false,reason:null}))',
});
const { output } = await build({
  configFile: false,
  envFile: false,
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [
    {
      name: "pc-reply-test",
      enforce: "pre",
      resolveId(id) {
        if (id === "test-entry" || Object.hasOwn(mocks, id)) return "\0" + id;
      },
      load(id) {
        if (id.startsWith(resolve("src") + "/")) {
          const key = "@" + id.slice(resolve("src").length).replace(/\.tsx?$/, "");
          if (Object.hasOwn(mocks, key)) return mocks[key];
        }
        if (id === "\0test-entry") return entry;
        if (id.startsWith("\0")) return mocks[id.slice(1)];
      },
    },
  ],
  build: {
    write: false,
    rollupOptions: { input: "test-entry", output: { format: "iife", codeSplitting: false } },
  },
});
const browser = await chromium.launch();
try {
  const failures = [];
  for (const [width, height, lang] of [
    [1280, 800, "ko"],
    [1440, 900, "ja"],
    [1920, 1080, "en"],
  ]) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: false, isMobile: false });
    page.setDefaultTimeout(3000);
    page.on("pageerror", (e) => failures.push(e.message));
    await page.route("**/*", (route) =>
      route.request().url() === "https://localhost/"
        ? route.fulfill({
            contentType: "text/html",
            body: `<meta name="viewport" content="width=device-width,initial-scale=1">
      <style>*{box-sizing:border-box}body{margin:0;--tabbar-h:80px;font:16px system-ui}
      [data-shell-scroll]{height:100dvh;overflow:auto;padding:24px 20px 124px}
      textarea,input,button,select{font:inherit}textarea:not([data-keep-font-size]){font-size:16px}</style>
      <main data-shell-scroll><div id="root" data-shell-column></div></main>`,
          })
        : route.abort(),
    );
    await page.goto("https://localhost/");
    await page.evaluate((locale) => {
      window.lang = locale;
      window.sends = 0;
      window.unexpected = () => {
        window.sends++;
        throw Error("unexpected write");
      };
    }, lang);
    for (const file of output) {
      if (file.type === "chunk") await page.addScriptTag({ content: file.code });
      else if (file.fileName.endsWith(".css")) await page.addStyleTag({ content: String(file.source) });
    }
    const field = page.locator(".gm-field__input");
    await field.waitFor().catch((e) => {
      throw Error(failures.join(",") || e.message);
    });
    const toggle = page.locator(".gm-composer__bar [aria-pressed]");
    const change = async (props) => {
      await page.evaluate((v) => {
        Object.assign(window, v);
        window.draw();
      }, props);
      await page.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))),
      );
    };
    const make = async () => {
      await page.evaluate(() => delete window.finishAI);
      await page.locator(".ax-draftbtn").click();
      await page.waitForFunction(() => !!window.finishAI);
    };
    const finish = async () => {
      await page.evaluate(() => window.finishAI());
      await page.waitForFunction(() => !document.querySelector(".gm-field__input")?.readOnly);
    };
    await make();
    await change({ mid: "m2" });
    await finish();
    assert.equal(await field.inputValue(), "");
    await make();
    await toggle.click();
    await field.fill("private");
    await finish();
    await change({});
    assert.equal(await field.inputValue(), "private");
    await toggle.click();
    assert.equal(await field.inputValue(), "AI for message 1");
    await field.fill("reply A");
    await change({ mid: "m3" });
    assert.equal(await field.inputValue(), "reply A");
    await toggle.click();
    assert.equal(await field.inputValue(), "private");
    await field.fill("memo B");
    await toggle.click();
    assert.equal(await field.inputValue(), "reply A");
    await toggle.click();
    await change({ thread: "other" });
    assert.equal(await field.inputValue(), "");
    await change({ thread: "local" });
    await page.waitForFunction(() => document.querySelector(".gm-field__input").value === "reply A");
    await toggle.click();
    assert.equal(await field.inputValue(), "");
    await toggle.click();
    const translate = async () => {
      await page.evaluate(() => delete window.resolveTranslation);
      await page.locator(".gm-composer__bar .gm-btn--primary").click();
      await page.waitForFunction(() => !!window.resolveTranslation);
    };
    await page.locator("#translate").click();
    await translate();
    await field.fill("reply B");
    await page.evaluate(() => window.resolveTranslation());
    await page.waitForFunction(() => !document.querySelector(".gm-composer__bar .gm-btn--primary")?.disabled);
    await change({});
    assert.equal(await page.locator(".gm-preview").count(), 0);
    assert.equal(await field.inputValue(), "reply B");
    await field.fill("reply A");
    await translate();
    await page.evaluate(() => window.resolveTranslation());
    await page.locator(".gm-preview textarea").waitFor();
    assert.equal(await page.locator(".gm-preview textarea").inputValue(), "Translation A");
    assert.equal(await page.evaluate(() => window.sends), 0);
    console.log(lang, "OK");
    await page.close();
  }
  assert.deepEqual(failures, []);
} finally {
  await browser.close();
}
