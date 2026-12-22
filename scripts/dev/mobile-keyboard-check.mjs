// PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-keyboard-check.mjs
// 실제 Composer와 키보드 동기화. 외부 전송 없이 VisualViewport 변화 및 iOS 앱 키보드 이벤트를 모의한다.
import { checkNativeReply } from "./native-reply-check.mjs";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";
import { mocks as baseMocks } from "./guest-composer-mocks.mjs";
const mocks = {
  ...baseMocks,
  "@capacitor/core": "export const registerPlugin=()=>window.nativeBridge; export const Capacitor=window.Capacitor; export class WebPlugin {}",
  "@/components/guest-messages/composer-inserts": `export function InsertTools({onInsert}) {
    window.testInsert = onInsert;
    return null;
  }`,
  "@/components/guest-messages/ai-assist": `
    import {createElement} from "react";
    export const AssistLine = () => null;
    export function useReplyAssist() {
      window.renderCount = (window.renderCount || 0) + 1;
      return {state:{kind:window.ai?"draft":"idle"}, fadeKey:0, discard:()=>{}};
    }
    export function AssistFieldLayer({highlightRef}) {
      return window.ai ? createElement("div",{ref:highlightRef,id:"highlight",style:{position:"absolute"}}) : null;
    }`,
};

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const entry = `
  import { createElement as h } from "react";
  import { createRoot } from "react-dom/client";
  import { getDictionary } from "@/lib/i18n";
  import { KeyboardInsetSync } from "@/components/pwa/keyboard-inset-sync";
  import { Composer } from "@/components/guest-messages/gm-parts";
  import "@/components/guest-messages/guest-messages.css";
  import { composerDrafts, notifyDraftSent } from "@/lib/guest-messages/composer-draft";
  if (window.nativeBridge) {
    const scope="local:restored:local";
    composerDrafts.set(scope,"restored draft");
    window.sentElsewhere=()=>notifyDraftSent(scope,"restored draft",{});
  }
  const d = getDictionary(window.lang);
  const root = createRoot(document.querySelector("#root"));
  window.form = () => root.render(h("div",null,h(KeyboardInsetSync),h("div",{style:{height:900}}),h("input",{type:"search"})));
  window.candidate = () => root.render(h("div",{className:"gm-root gm-cand-m","data-bar":""},
    h(KeyboardInsetSync), h("div",{style:{height:900}}),
    h("textarea",{className:"gm-cand-notch__input"}),
    h("div",{className:"gm-cand-mbar"}, h("button",{className:"gm-btn"},"Save"))));
  window.draw = () => root.render(h("div", {className:"gm-root gm-mthread"},
    h(KeyboardInsetSync),
    h("div",{className:"gm-mthread__body",style:{minHeight:1200}}, h("span",{id:"last",style:{marginTop:"auto"}},"Last message")),
    h("div",{className:"gm-mfoot"}, window.nativeTest && h("aside",{style:{height:80}},"Knowledge base"), h("div",null,h(Composer, {
      organizationId:"local", variant:"phone", locale:window.lang, canReply:!window.readOnly, canManageReplies:false,
      copy:d.guestMessages, clockCopy:d.worldClock, notify:()=>{}, onSent:()=>{},
      thread:{conversation:{id:"local",channel:"airbnb",guestLanguage:"ja"},messages:[],reservation:{}},
      sendReply:window.unexpected,
    })))));
  window.draw();
`;
const { output } = await build({
  configFile:false, envFile:false, logLevel:"error",
  resolve:{alias:{"@":resolve("src")}},
  plugins:[{
    name:"keyboard-test", enforce:"pre",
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
  const failures = [];
  for (const [width,height,inset,lang] of [[430,932,320,"ko"],[390,844,340,"ko"],[844,390,210,"ja"],[600,720,300,"en"],[1024,768,310,"ko"]]) {
    const page = await browser.newPage({viewport:{width,height},hasTouch:true,isMobile:true});
    page.setDefaultTimeout(3000);
    page.on("pageerror", e=>failures.push(e.message));
    await page.route("**/*",route=>route.request().url()==="https://localhost/" ? route.fulfill({
      contentType:"text/html",body:`<meta name="viewport" content="width=device-width,initial-scale=1">
      <style>*{box-sizing:border-box}body{margin:0;height:100dvh;--tabbar-h:80px;font:16px system-ui}
      [data-shell-scroll]{height:100dvh;overflow:auto;padding:24px 20px 124px}
      textarea,input,button,select{font:inherit}textarea:not([data-keep-font-size]){font-size:16px}</style>
      <main data-shell-scroll><div id="root" data-shell-column></div></main>`,
    }) : route.abort());
    await page.goto("https://localhost/");
    await page.evaluate(locale=>{
      window.lang=locale;
      window.nativeTest=innerWidth===430;
      if (window.nativeTest) {
        window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"ios",isPluginAvailable:name=>name==="Keyboard"};
        document.querySelector("main").style.paddingTop="100px"; // 상태 막대 + 점검 안내
      }
      window.sends=0;
      window.unexpected=()=>{window.sends++;throw Error("unexpected write")};
      window.keyboard=(px,offset=0)=>{
        if (window.nativeTest) {
          for (const phase of ["Will","Did"]) {
            const name="keyboard"+phase+(px?"Show":"Hide");
            window.dispatchEvent(Object.assign(new Event(name),{keyboardHeight:px}));
          }
          return;
        }
        Object.defineProperties(visualViewport,{
          height:{configurable:true,value:innerHeight-px-offset},
          offsetTop:{configurable:true,value:offset},
        });
        visualViewport.dispatchEvent(new Event("resize"));
      };
    },lang);
    for (const file of output) {
      if (file.type==="chunk") await page.addScriptTag({content:file.code});
      else if (file.fileName.endsWith(".css")) await page.addStyleTag({content:String(file.source)});
    }
    const field=page.locator(".gm-field__input");
    await field.waitFor().catch(e=>{throw Error(failures.join(",")||e.message)});
    const spacing = await page.locator(".gm-tools").evaluate(tools => {
      const status = document.createElement("div");
      status.className = "gm-aistatus gm-aistatus--line";
      status.dataset.status = "human_active";
      status.innerHTML = '<span class="gm-aistatus__text">Staff</span>';
      tools.closest(".gm-composer").parentElement.before(status);
      const assist = document.createElement("div");
      assist.className = "ax-assist";
      tools.before(assist);
      const button = tools.querySelector(".gm-chipbtn").getBoundingClientRect();
      const gap = button.top + button.height / 2 - status.firstChild.getBoundingClientRect().bottom;
      const hidden = getComputedStyle(assist).display === "none";
      assist.textContent = "Draft";
      const visible = assist.offsetHeight > 0;
      assist.remove();
      status.remove();
      return {gap, hidden, visible, height:button.height};
    });
    console.log(width, "reply spacing", spacing);
    assert.ok(spacing.hidden && spacing.visible && spacing.height >= 44);
    // Button centre to bottom of status line, including half the icon height.
    assert.ok(spacing.gap >= 21 && spacing.gap <= 25);
    if (width === 430) {
      const changes = await page.evaluate(() => {
        const heights = [];
        const record = () => heights.push(document.documentElement.style.getPropertyValue("--keyboard-inset"));
        window.addEventListener("foldy:ios-keyboard", record);
        window.keyboard(310);
        window.keyboard(345);
        window.keyboard(0);
        window.removeEventListener("foldy:ios-keyboard", record);
        return heights;
      });
      assert.deepEqual(changes, ["310px", "345px", "0px"]);
    }
    if (width === 390) {
      await field.fill("작성 중");
      await page.evaluate(()=>{ window.writer="colleague"; window.draw(); });
      await page.waitForFunction(()=>document.querySelector(".gm-field__input")?.value==="");
      await page.evaluate(()=>{ window.writer="writer"; window.draw(); });
      await page.waitForFunction(()=>document.querySelector(".gm-field__input")?.value==="작성 중");
      for (const flag of ["readOnly","org"]) {
        await page.evaluate(key=>{ window[key]=key==="org"?"other":true; window.draw(); }, flag);
        await page.locator(".gm-composer__readonly").waitFor();
        assert.equal(await field.count(),0);
        await page.evaluate(key=>{ delete window[key]; window.draw(); }, flag);
        await page.waitForFunction(()=>document.querySelector(".gm-field__input")?.value==="작성 중");
      }
      await field.fill("");
      console.log("같은 탭에서 작성자 전환·권한 회수·다른 회사 초안 보호 통과");
    }
    await page.evaluate(()=>{const sc=document.querySelector("main");sc.scrollTop=sc.scrollHeight});
    const check=async (kind,el)=>{
      await el.focus();
      await page.waitForTimeout(220);
      if(width===430 && kind==="reply") {
        await page.evaluate(()=>{const sc=document.querySelector("main");sc.scrollTop=sc.scrollHeight});
      }
      await page.evaluate(px=>window.keyboard(px),inset);
      await page.waitForTimeout(350);
      const result=await el.evaluate(input=>{
        const parent=input.closest(".gm-composer");
        const area=parent?.getBoundingClientRect();
        const r=input.getBoundingClientRect();
        const send=document.querySelector(".gm-send-round")?.getBoundingClientRect();
        const hit=document.elementFromPoint(r.left+20,Math.min(r.bottom,area?.bottom??r.bottom)-12);
        const visible=input===hit;
        return {visible,top:Math.round(r.top),bottom:Math.round(r.bottom),send:Math.round(send?.bottom||0),font:parseFloat(getComputedStyle(input).fontSize)};
      });
      if (kind === "reply" || kind === "long draft" || kind === "note") {
        const edges = await el.evaluate(input => {
          const composer = input.closest(".gm-composer--phone");
          const box = composer.getBoundingClientRect();
          const field = input.getBoundingClientRect();
          const foot = composer.closest(".gm-mfoot").getBoundingClientRect();
          return {
            left: field.left - box.left,
            right: box.right - field.right,
            widthLoss: foot.width - field.width,
            overflow: composer.scrollWidth - composer.clientWidth,
          };
        });
        assert.ok(edges.left >= 4 && edges.right >= 4 && Math.abs(edges.widthLoss) < 1 && !edges.overflow,
          JSON.stringify({width,kind,edges}));
      }
      console.log(width,kind,height-inset,result);
      if (!result.visible || result.bottom>height-inset+1 || result.top<0 || result.send>height-inset+1 || result.font<16) failures.push([width,kind]);
      if (width===430 && kind==="reply") {
        const verify=async()=>{
          const state=await page.evaluate(()=>{
            const last=document.querySelector("#last").getBoundingClientRect();
            const foot=document.querySelector(".gm-mfoot").getBoundingClientRect();
            const button=document.querySelector(".gm-send-round");
            const rect=button.getBoundingClientRect();
            return {last:last.bottom,top:last.top,foot:foot.top,edge:foot.bottom,send:rect.bottom,
              hit:button.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2)),
              inset:document.documentElement.style.getPropertyValue("--keyboard-inset")};
          });
          console.log("iOS",state);
          if(Math.abs(state.edge-(height-inset))>1 || state.top<100 || state.last>state.foot+1 || state.send>height-inset+1 || !state.hit || state.inset!==inset+"px") failures.push(state);
        };
        await verify();
        // 웹뷰에서도 뒤늦게 높이를 알렸을 때 키보드 여백을 두 번 빼지 않는다.
        for (const px of [inset,0]) {
          await page.evaluate(value=>{
            Object.defineProperty(visualViewport,"height",{configurable:true,value:innerHeight-value});
            visualViewport.dispatchEvent(new Event("resize"));
          },px);
          await page.waitForTimeout(180);
          await verify();
        }
      }
      await el.blur();
      await page.evaluate(()=>window.keyboard(0));
      await page.waitForTimeout(220);
      assert.equal(await page.evaluate(()=>document.documentElement.style.getPropertyValue("--keyboard-inset")),"0px");
      if (kind === "form") return;
      // 마지막 말 이전으로 스크롤한 상태에서도 답장 칸 아래로 대화가 비치지 않아야 한다.
      const gap = await page.evaluate(() => {
        const scroll = document.querySelector("[data-shell-scroll]");
        scroll.scrollTop = 120;
        const foot = document.querySelector(".gm-mfoot");
        const tabs = matchMedia("(min-width: 600px)").matches ? 0 :
          parseFloat(getComputedStyle(document.body).getPropertyValue("--tabbar-h"));
        return innerHeight - tabs - foot.getBoundingClientRect().bottom;
      });
      assert.ok(Math.abs(gap) < 1, JSON.stringify({width,kind,gap}));
    };
    await field.fill("한글 日本語 English");
    await field.press("Enter");
    await page.keyboard.insertText("Second line");
    assert.equal(await field.inputValue(),"한글 日本語 English\nSecond line");
    await field.evaluate(el=>el.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",isComposing:true,ctrlKey:true,bubbles:true})));
    await check("reply",field);
    await page.evaluate(()=>{window.ai=true;window.draw()});
    const long="한국어 English 日本語 ".repeat(28);
    await field.fill(long);
    await check("long draft",field);
    if (width === 390) {
      const sync = await field.evaluate(async el => {
        const frame = () => new Promise(requestAnimationFrame);
        const before = window.renderCount;
        el.scrollTop = el.scrollHeight;
        await frame(); await frame();
        const offset = el.scrollTop;
        const y = new DOMMatrix(getComputedStyle(document.querySelector("#highlight")).transform).m42;
        return {offset, y, renders: window.renderCount - before};
      });
      assert.ok(sync.offset > 0 && Math.abs(sync.offset + sync.y) < 1 && sync.renders === 0, JSON.stringify(sync));
      await field.focus();
      await field.evaluate(el => {
        el.setSelectionRange(0, 0);
        window.testInsert("A\r\nB\rC");
      });
      await page.waitForFunction(() => {
        const el = document.querySelector(".gm-field__input");
        return el.value.startsWith("A\nB\nC") && el.selectionStart === 5 && el.selectionEnd === 5;
      });
      assert.equal(await field.evaluate(async el => {
        const next = document.body.appendChild(document.createElement("input"));
        window.testInsert("Test");
        next.focus();
        await new Promise(requestAnimationFrame);
        const kept = document.activeElement === next && el.value.includes("Test");
        next.remove();
        return kept;
      }), true);
      await field.fill(long);
    }
    if (width === 390) {
      await field.focus();
      await page.evaluate(()=>window.keyboard(340));
      await page.waitForTimeout(220);
      await page.setViewportSize({width:844,height:390});
      for (const [inset,offset] of [[210,0],[0,210]]) {
        await page.evaluate(([px,top])=>window.keyboard(px,top),[inset,offset]);
        await page.waitForTimeout(300);
        const pos=await page.locator(".gm-send-round").evaluate(el=>{
          const rect=el.getBoundingClientRect();
          return {top:rect.top,bottom:rect.bottom,target:document.elementFromPoint(rect.left+18,rect.top+18)?.tagName,hit:el.contains(document.elementFromPoint(rect.left+18,rect.top+18))};
        });
        console.log("rotation",offset,pos);
        if (!pos.hit || pos.bottom>390-inset+1 || pos.top<offset) failures.push(["rotate",offset]);
      }
      await page.setViewportSize({width,height});
      await page.evaluate(()=>window.keyboard(0));
      await page.waitForTimeout(220);
    }
    await page.evaluate(()=>{window.ai=false;window.draw()});
    assert.equal(await field.inputValue(),long);
    const toggle=page.locator(".gm-tools [aria-pressed]");
    await toggle.click();
    await field.fill("Memo");
    await check("note",field);
    await toggle.click();
    await field.fill("Test");
    await page.locator(".gm-select--target").selectOption({index:1});
    await page.locator(".gm-send-round").click();
    await check("preview",page.locator(".gm-preview textarea"));
    await page.locator(".gm-preview textarea").focus();
    await page.evaluate(px=>window.keyboard(px),inset);
    await page.waitForTimeout(300);
    const confirm=page.locator(".gm-preview .gm-btn--primary");
    await confirm.scrollIntoViewIfNeeded();
    const confirmBox=await confirm.boundingBox();
    if (confirmBox.y+confirmBox.height>height-inset+1) failures.push([width,"confirm"]);
    await page.evaluate(()=>window.keyboard(0));
    assert.equal(await page.evaluate(()=>window.sends),0);
    await page.evaluate(()=>window.form());
    const search=page.locator('input[type="search"]');
    await search.fill("Search");
    await check("form",search);
    assert.equal(await page.locator("[data-shell-column]").evaluate(el=>el.style.paddingBottom),"");
    if(width===430) {
      await page.evaluate(()=>window.candidate());
      const edit=page.locator(".gm-cand-notch__input");
      await edit.fill("Draft");
      await page.evaluate(px=>window.keyboard(px),inset);
      await page.waitForTimeout(350);
      const bar=await page.locator(".gm-cand-mbar .gm-btn").boundingBox();
      const inputBox=await edit.boundingBox();
      console.log("candidate",inputBox,bar);
      if(!bar || bar.y+bar.height>height-inset+1 || inputBox.y+inputBox.height>bar.y ||
        !await page.locator(".gm-cand-mbar .gm-btn").isVisible()) failures.push("candidate");
      await page.evaluate(()=>window.keyboard(0));
    }
    if (width === 430) {
      const offsets = await page.evaluate(() => {
        const frame = (height, moving) => window.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
          detail: { height, moving },
        }));
        window.webkit = { messageHandlers: { foldyKeyboard: { postMessage: () => frame(0, false) } } };
        window.dispatchEvent(new Event("foldy:keyboard-ready"));
        const read = () => parseInt(document.documentElement.style.getPropertyValue("--keyboard-inset"));
        window.keyboard(328);
        const steps = [read()];
        for (const height of [110, 196, 302, 328, 241, 128, 0]) {
          frame(height, height !== 328 && height !== 0);
          if (height === 241) window.keyboard(0);
          steps.push(read());
        }
        return steps;
      });
      assert.deepEqual(offsets, [0, 110, 196, 302, 328, 241, 128, 0]);
    }
    if (width === 430) {
      await page.evaluate(()=>{window.readOnly=false;window.draw()});
      const trace = await field.evaluate(el => {
        window.dispatchEvent(new Event("foldy:keyboard-ready"));
        el.focus();
        const scroll = document.querySelector("[data-shell-scroll]");
        const foot = el.closest(".gm-mfoot");
        scroll.scrollTop = scroll.scrollHeight;
        const heights = [112, 210, 306, 172, 328, 245, 128, 0];
        return heights.map(height => {
          window.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
            detail: { height, moving: height !== 328 && height !== 0 },
          }));
          if (height === 328) el.blur();
          return [scroll.clientHeight, scroll.scrollTop, Math.round(innerHeight - foot.getBoundingClientRect().bottom)];
        });
      });
      console.log("keyboard trace", trace);
      assert.deepEqual(trace.map(row => row[2]), [112,210,306,172,328,245,128,80]);
      for (const i of [0,1,2,3,5,6]) assert.deepEqual(trace[i].slice(0,2),trace[7].slice(0,2));
      // 지연된 과거 위치가 재생 시각을 되돌리지 않아야 한다. 열기·닫기 양쪽을 검사한다.
      const delayed = await field.evaluate(async el => {
        const foot = el.closest(".gm-mfoot");
        const send = (name, detail) => window.dispatchEvent(new CustomEvent("foldy:keyboard-" + name, {detail}));
        const frame = (height, moving) => send("frame", {height, moving});
        const read = () => Math.round(innerHeight - foot.getBoundingClientRect().bottom);
        const results = [];
        el.focus();
        for (const target of [328, 0]) {
          send("motion", {height:target, duration:383, timestamp:Date.now()});
          frame(328-target, true);
          const animation = foot.getAnimations()[0];
          await animation.ready;
          animation.pause();
          await animation.ready;
          const rates = [];
          const apply = animation.updatePlaybackRate.bind(animation);
          animation.updatePlaybackRate = rate => { rates.push(rate); apply(rate); };
          for (const lag of [32,24,16,12,8]) {
            animation.currentTime = 100 - lag;
            const sample = read();
            animation.currentTime = 100;
            const before = read();
            frame(sample, true);
            results.push([target, lag, read() - before, animation.currentTime]);
          }
          if (rates.length < 2 || rates[0] !== 0.96 || rates.at(-1) !== 1 ||
              rates.some(rate => rate < 0.88 || rate > 1.12)) throw Error("Unexpected correction " + rates);
          const current = read();
          frame(current, true);
          frame(target ? 50 : 300, true);
          results.push([target, "old", read() - current, animation.currentTime]);
          // 방향 변경 알림이 없어도 두 번 연속 반대로 이동하면 실제 위치로 복귀한다.
          if (target) {
            frame(180, true);
            frame(135, true);
            frame(110, true);
            if (foot.getAnimations().length || read() !== 110) throw Error("Missed reversal without a motion event");
          }
          frame(target, false);
        }
        return results;
      });
      console.log("delayed frames", delayed);
      assert.ok(delayed.every(([, , delta, clock]) => delta === 0 && clock === 100));
      // 첫 위치 알림이 늦어도 시작 신호만으로 움직이고, 알림이 유실되면 고정 위치로 돌아간다.
      const startup = await field.evaluate(async el => {
        const foot = el.closest(".gm-mfoot");
        const plan = () => window.dispatchEvent(new CustomEvent("foldy:keyboard-motion", {
          detail: { height:328, duration:383, timestamp:Date.now() },
        }));
        const idle = () => !foot.getAnimations().length && !foot.style.transform && !foot.style.boxShadow;
        el.focus();
        plan();
        const immediate = foot.getAnimations().length === 1;
        el.blur();
        await new Promise(resolve => requestAnimationFrame(resolve));
        const cancelled = idle();
        el.focus();
        plan();
        await new Promise(resolve => setTimeout(resolve, 210));
        return { immediate, cancelled, recovered:idle(), focused:document.activeElement === el };
      });
      assert.deepEqual(startup, { immediate:true, cancelled:true, recovered:true, focused:true });
      console.log("first keyboard", startup);
      const motion = await field.evaluate(async el => {
        const foot = el.closest(".gm-mfoot");
        const frame = (height, moving) => window.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
          detail: { height, moving },
        }));
        const plan = height => window.dispatchEvent(new CustomEvent("foldy:keyboard-motion", {
          detail: { height, duration: 383, timestamp: Date.now() },
        }));
        el.focus();
        plan(328);
        const first = foot.getAnimations()[0];
        window.dispatchEvent(new CustomEvent("foldy:keyboard-motion", {
          detail: { height:300, duration:383, timestamp:Date.now() - 500 },
        }));
        if (foot.getAnimations()[0] !== first) throw Error("Stale signal cancelled opening");
        plan(328);
        if (foot.getAnimations()[0] !== first) throw Error("Duplicate signal restarted opening");
        frame(0, true);
        const animation = foot.getAnimations()[0];
        if (animation !== first) throw Error("First keyboard frame restarted the animation");
        if (!animation) throw Error("Missing keyboard animation");
        await animation.ready;
        animation.currentTime = 120;
        const mid = Math.round(innerHeight - foot.getBoundingClientRect().bottom);
        let reads = 0;
        const list = foot.closest("[data-shell-scroll]");
        const listRect = list.getBoundingClientRect.bind(list);
        list.getBoundingClientRect = () => { reads++; return listRect(); };
        const measure = foot.getBoundingClientRect.bind(foot);
        foot.getBoundingClientRect = () => { reads++; return measure(); };
        frame(mid, true);
        delete foot.getBoundingClientRect;
        delete list.getBoundingClientRect;
        if (reads) throw Error("Measured the animated reply on a normal keyboard frame");
        plan(0);
        const replacement = foot.getAnimations()[0];
        const reversed = replacement !== animation && animation.playState === "idle";
        frame(0, false);
        const stopped = foot.getAnimations().length === 0 && !foot.style.transform;
        plan(328);
        frame(0, true);
        frame(328, false);
        const open = Math.round(innerHeight - foot.getBoundingClientRect().bottom);
        el.blur();
        plan(0);
        frame(328, true);
        const closing = foot.getAnimations().length;
        const listHeight = list.style.height;
        list.style.height = "700px";
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        if (foot.getAnimations().length) throw Error("Animation survived a resized scroll area");
        list.style.height = listHeight;
        frame(0, false);
        return {mid, reversed, stopped, open, closing, end:foot.getAnimations().length};
      });
      assert.ok(motion.mid > 80 && motion.mid < 328);
      assert.deepEqual({...motion,mid:0},{mid:0,reversed:true,stopped:true,open:328,closing:1,end:0});
      // 대화 상세에서는 탭 자리를 비우지 않는다. blur 뒤에도 닫기 신호에서 즉시 시작한다.
      const dismissal = await field.evaluate(async el => {
        const foot = el.closest(".gm-mfoot");
        const scroll = foot.closest("[data-shell-scroll]");
        const send = (name, detail) => window.dispatchEvent(new CustomEvent("foldy:keyboard-" + name, {detail}));
        const plan = () => send("motion", {height:0, duration:383, timestamp:Date.now()});
        const frame = (height, moving) => send("frame", {height, moving});
        const read = () => Math.round(innerHeight - foot.getBoundingClientRect().bottom);
        scroll.dataset.tabbar = "hidden";
        el.focus();
        frame(328, false);
        el.blur();
        plan();
        await new Promise(resolve => setTimeout(resolve, 210));
        const restored = read();
        plan();
        const first = foot.getAnimations()[0];
        if (!first) throw Error("Closing waited for a keyboard frame");
        plan();
        frame(328, true);
        if (foot.getAnimations()[0] !== first) throw Error("Closing restarted");
        await first.ready;
        first.pause();
        await first.ready;
        const offsets = [115,153,191,300].map(ms => { first.currentTime = ms; return read(); });
        frame(0, false);
        const end = read();
        delete scroll.dataset.tabbar;
        return {restored, offsets, end};
      });
      console.log("keyboard dismissal", dismissal);
      assert.equal(dismissal.restored, 328);
      assert.equal(dismissal.end, 0);
      assert.ok(dismissal.offsets.every((v,i,a) => v > 0 && v < (i ? a[i-1] : 328)));
      assert.ok(dismissal.offsets[1] < 80);
      const overlap = await field.evaluate(el => {
        const scroll = document.querySelector("[data-shell-scroll]");
        const foot = el.closest(".gm-mfoot");
        const last = document.querySelector("#last");
        last.parentElement.style.minHeight = "0";
        last.style.marginTop = "0";
        last.style.flex = "none";
        last.style.height = Math.max(1, last.parentElement.clientHeight - 132) + "px";
        el.focus();
        return [122, 254, 328, 328, 0].map((height, i) => {
          if (i === 1) scroll.dataset.tabbar = "hidden";
          if (i === 2) delete scroll.dataset.tabbar;
          window.dispatchEvent(new CustomEvent("foldy:keyboard-frame", {
            detail: { height, moving: i < 3 },
          }));
          const box = foot.getBoundingClientRect();
          return [Math.round(innerHeight - box.bottom), Math.round(box.top - last.getBoundingClientRect().bottom)];
        });
      });
      console.log("short thread", overlap);
      assert.deepEqual(overlap.map(row => row[0]), [122,254,328,328,80]);
      assert.ok(overlap.every(row => row[1] >= 0));
      assert.equal(overlap[1][1], overlap[3][1]);
      assert.equal(overlap[2][1], overlap[3][1]);
    }
    await page.close();
  }
  // 태블릿 오른쪽 상세 칸은 iframe 자체의 viewport가 줄어들지 않는다.
  await checkNativeReply(browser, output);
  const outer=await browser.newPage({viewport:{width:1024,height:768},hasTouch:true});
  await outer.evaluate(()=>{
    window.lang="ko";
    window.Capacitor={isNativePlatform:()=>true,getPlatform:()=>"ios",isPluginAvailable:name=>name==="Keyboard"};
  });
  await outer.setContent('<div id="root"></div><iframe style="position:fixed;inset:60px 0 auto auto;width:580px;height:688px;border:0"></iframe>');
  for (const file of output) {
    if (file.type==="chunk") await outer.addScriptTag({content:file.code});
  }
  await outer.locator(".gm-field__input").waitFor({timeout:3000});
  const pane=outer.frames()[1];
  await pane.setContent('<style>body{margin:0}*{box-sizing:border-box}[data-shell-scroll]{height:100dvh;overflow:auto;padding:18px 24px 32px!important}</style><main data-shell-scroll><div id="root" data-shell-column></div></main>');
  await pane.evaluate(()=>{document.documentElement.dataset.pane="";window.lang="ko"});
  for (const file of output) {
    if (file.type==="chunk") await pane.addScriptTag({content:file.code});
    else if (file.fileName.endsWith(".css")) await pane.addStyleTag({content:String(file.source)});
  }
  const input=pane.locator(".gm-field__input");
  await input.waitFor({timeout:3000});
  await input.focus();
  await outer.evaluate(()=>{
    Object.defineProperty(visualViewport,"height",{configurable:true,value:458});
    visualViewport.dispatchEvent(new Event("resize"));
  });
  await outer.waitForTimeout(350);
  const box=await input.boundingBox();
  console.log("pane bottom",box.y+box.height);
  if (box.y+box.height>459) failures.push("pane");
  await outer.evaluate(()=>{
    Object.defineProperty(visualViewport,"height",{configurable:true,value:innerHeight});
    visualViewport.dispatchEvent(new Event("resize"));
  });
  const paneInset=()=>pane.evaluate(()=>document.documentElement.style.getPropertyValue("--keyboard-inset"));
  assert.equal(await paneInset(),"0px");
  const frameBox=await outer.locator("iframe").boundingBox();
  const keyboardHeight=310;
  const keyboardTop=outer.viewportSize().height-keyboardHeight;
  const overlap=Math.max(0,Math.min(frameBox.height,frameBox.y+frameBox.height-keyboardTop));
  assert.ok(overlap>0 && overlap<keyboardHeight);
  await outer.evaluate(height=>{
    window.dispatchEvent(Object.assign(new Event("keyboardWillShow"),{keyboardHeight:height}));
  },keyboardHeight);
  await outer.waitForTimeout(350);
  assert.equal(await paneInset(),Math.round(overlap)+"px");
  const nativeBox=await input.boundingBox();
  if(nativeBox.y+nativeBox.height>keyboardTop+1) failures.push("native pane");
  await outer.evaluate(()=>window.dispatchEvent(new Event("keyboardDidHide")));
  assert.equal(await paneInset(),"0px");
  await outer.close();
  assert.deepEqual(failures,[]);
} finally {await browser.close()}
