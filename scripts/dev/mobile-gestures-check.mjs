// npm run build 후 PLAYWRIGHT_PATH=/path/to/playwright-core CHROME_CHANNEL=chrome node scripts/dev/mobile-gestures-check.mjs
// 실제 모바일 셸과 시트, 빌드한 CSS를 쓴다. 서버·세션·라우터는 테스트 대역이다.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";
import { readFileSync, readdirSync } from "node:fs";
import { mocks as composerMocks } from "./guest-composer-mocks.mjs";
const mocks = {
  ...composerMocks,
  "next/navigation":
    'const r={refresh:()=>{window.refreshes=true},replace:()=>{window.backs=true},push:()=>{}};export const usePathname=()=>"/mobile/announcements/1",useRouter=()=>r',
  "next/link": 'export default "a"',
  "@/components/providers/session-provider":
    'const session={user:{id:"qa",name:"Test",preferredLanguage:"ko",role:"admin"},organization:{id:"qa",name:"QA"},capabilities:[],switchableOrganizations:[]};export const useSession=()=>({session})',
  "@/components/shell/org-switch-sheet": "export const OrgSwitchSheet=()=>null,OrgSwitchRow=()=>null",
  "@/components/shell/tab-editor": "export const TabEditor=()=>null",
  "@/components/ai/yura-float": "export const YuraFloat=()=>null",
  "@/components/ai/yura-restore": "export const useYuraRestore=()=>({visible:false})",
  "@/components/shared/nav-badge-overrides": "export const useNavBadges=x=>x||{}",
  "@/components/shell/offline-pill": "export const OfflinePill=()=>null",
  "@/components/notifications/app-badge-sync": "export const AppBadgeSync=()=>null",
  "@/app/auth/actions": "export const signOut=()=>{}",
  "@/app/account/actions": "export const updateBottomNavTabs=()=>{}",
  "@/lib/haptics": "export const haptic=()=>{}",
  probe: `
  import { getDictionary } from "@/lib/i18n";
  import { KeyboardInsetSync } from "@/components/pwa/keyboard-inset-sync";
  import { Composer } from "@/components/guest-messages/gm-parts";
  import "@/components/guest-messages/guest-messages.css";
  window.chat=()=>{
    const d=getDictionary("ko");
    createRoot(document.querySelector("#root")).render(h(MobileShell,{title:"QA",activeItem:"messages",hideBottomNav:true},
      h("div",{className:"gm-root gm-mthread"},h(KeyboardInsetSync),
        h("div",{className:"gm-mthread__body",style:{minHeight:2500,background:"lavender"}},"Long message"),
        h("div",{className:"gm-mfoot"},h(Composer,{
          organizationId:"qa",variant:"phone",locale:"ko",canReply:true,canManageReplies:false,
          copy:d.guestMessages,clockCopy:d.worldClock,notify:()=>{},onSent:()=>{},
          thread:{conversation:{id:"local",channel:"airbnb",guestLanguage:"ja"},messages:[],reservation:{}},
          sendReply:()=>{throw Error("unexpected write")}
        })))));
  };
  import React,{createElement as h} from 'react';import {createRoot} from 'react-dom/client';import {MobileShell} from '@/components/shell/mobile-shell';window.mount=n=>createRoot(document.querySelector('#root')).render(h(MobileShell,{title:'QA',activeItem:'home'},h('div',{},Array.from({length:n},(_,i)=>h('article',{key:i,style:{height:68,padding:12,borderBottom:'1px solid #eee'}},h('b',{},i+' 호실'),h('button',{style:{padding:10}},'처리하기'))))))`,
};
const { output } = await build({
  configFile: false,
  envFile: false,
  logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  define: {
    "process.env.NODE_ENV": '"production"',
    "process.env.NEXT_PUBLIC_BUILD_SHA": '"qa"',
    "process.env.NEXT_PUBLIC_SWIPE_DEBUG": '"0"',
  },
  plugins: [
    {
      name: "probe",
      enforce: "pre",
      resolveId(id) {
        id = id.replace(resolve("src") + "/", "@/");
        if (mocks[id]) return "\0" + id;
      },
      load(id) {
        if (id.startsWith("\0")) return mocks[id.slice(1)];
        if (id.startsWith(resolve("src")+"/")) return mocks["@"+id.slice(resolve("src").length).replace(/\.tsx?$/, "")];
      },
    },
  ],
  build: { write: false, rollupOptions: { input: "probe", output: { format: "iife", codeSplitting: false } } },
});
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core"),
  b = await chromium.launch({ channel: process.env.CHROME_CHANNEL });
const css =
  readdirSync(".next/static/chunks")
    .filter((x) => x.endsWith(".css"))
    .map((x) => readFileSync(".next/static/chunks/" + x, "utf8"))
    .filter((x) => x.includes("tabbar__fab"))
    .join("") +
  output
    .filter((x) => x.type === "asset" && x.fileName.endsWith(".css"))
    .map((x) => x.source)
    .join("");
try {
  for (const [width, rate, n] of [
    [390, 1, 40],
    [390, 4, 500],
    [640, 4, 500],
    [1024, 4, 500],
  ]) {
    const p = await b.newPage({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    const c = await p.context().newCDPSession(p);
    await p.route("**/*", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: '<meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>',
      }),
    );
    const wait = (ms) => p.waitForTimeout(ms);
    async function loadShell() {
      await p.goto("https://example.test/mobile/announcements/1");
      await p.addStyleTag({ content: css });
      await p.addScriptTag({ content: 'window.process={env:{NODE_ENV:"production"}};' + output[0].code });
      await p.evaluate((n) => mount(n), n);
      await wait(700);
    }
    if (width === 390 && rate === 1) {
      await p.setViewportSize({width:430,height:932});
      await p.goto("https://example.test/mobile/messages/1");
      await c.send("Emulation.setSafeAreaInsetsOverride", {insets:{bottom:34, bottomMax:34}});
      await p.addStyleTag({content:css});
      await p.addScriptTag({content:'window.process={env:{NODE_ENV:"production"}};' + output[0].code});
      await p.evaluate(() => {
        window.Capacitor = {
          isNativePlatform: () => true,
          getPlatform: () => "ios",
          isPluginAvailable: name => name === "Keyboard",
        };
        window.chat();
      });
      const field = p.locator(".gm-field__input");
      await field.waitFor();
      const scroll = p.locator("[data-shell-scroll]");
      const checkEdge = async (expected) => {
        await wait(490);
        const { actual, color, filter } = await p.locator(".gm-mfoot").evaluate(el => {
          const style = getComputedStyle(el);
          return { actual: innerHeight - el.getBoundingClientRect().bottom,
            color: style.backgroundColor, filter: style.backdropFilter };
        });
        assert.equal(color, "rgb(255, 255, 255)");
        assert.equal(filter, "none");
        assert.ok(Math.abs(actual-expected)<1, JSON.stringify({expected,actual}));
      };
      assert.equal(await p.locator(".tabbar").count(), 0);
      assert.equal(await scroll.getAttribute("data-tabbar"), "hidden");
      await checkEdge(34);
      await scroll.evaluate(el => {
        const foot = el.querySelector(".gm-mfoot");
        window.maxGap = 0;
        function sample() {
          // 키보드 뒤로 가려진 영역은 제외하되 닫은 뒤에는 안전 영역까지 전부 검사한다.
          const edge = Math.min(el.getBoundingClientRect().bottom, visualViewport.height + visualViewport.offsetTop,
            innerHeight - (window.foldyKeyboardFrame?.height ?? 0));
          window.maxGap = Math.max(window.maxGap, edge - foot.getBoundingClientRect().bottom);
          window.frame = requestAnimationFrame(sample);
        }
        sample();
        el.scrollTop = 420;
      });
      await checkEdge(34);
      await field.fill("draft");
      const keyboard = px => p.evaluate(px => {
        Object.defineProperty(visualViewport,"height",{configurable:true,value:innerHeight-px});
        visualViewport.dispatchEvent(new Event("resize"));
      },px);
      await keyboard(320);
      await checkEdge(320);
      await field.blur();
      await keyboard(0);
      await checkEdge(34);
      await scroll.evaluate(el => el.scrollTop = 160);
      await checkEdge(34);
      assert.equal(await field.inputValue(),"draft");
      await scroll.evaluate(el => el.scrollTop = 600);
      await wait(90);
      await scroll.evaluate(el => el.scrollTop = 150);
      await checkEdge(34);
      // 스크롤 도중에 키보드가 열리고 닫혀도 초안과 하단 경계를 지킨다.
      for (let cycle = 0; cycle < 6; cycle++) {
        await scroll.evaluate(el => el.scrollTop = 620);
        await wait(cycle % 2 ? 25 : 100);
        await field.focus();
        await keyboard(320);
        await wait(70);
        await field.blur();
        await keyboard(0);
        await scroll.evaluate(el => el.scrollTop = 130);
        await wait(90);
      }
      await checkEdge(34);
      assert.equal(await field.inputValue(), "draft");
      assert.equal(await field.evaluate(el => el === document.activeElement), false);
      // iOS 앱은 visualViewport가 그대로인 상태에서 시작과 끝만 알려준다.
      const nativeMotion = async (direction, reverse = false, reduced = false) => {
        const samples = await p.locator(".gm-mfoot").evaluate(async (foot, {direction, reverse, reduced}) => {
          const edge = () => Math.round(innerHeight - foot.getBoundingClientRect().bottom);
          const fire = (phase, action) => window.dispatchEvent(Object.assign(
            new Event("keyboard" + phase + action), {keyboardHeight: action === "Show" ? 320 : 0},
          ));
          const transition = async (action, interrupt) => {
            const values = [edge()];
            fire("Will", action);
            const deadline = performance.now() + 1500;
            do {
              await new Promise(requestAnimationFrame);
              const y = edge();
              values.push(y);
              if (reduced || (interrupt ? y >= 235 : y === (action === "Show" ? 320 : 34))) break;
            } while (performance.now() < deadline);
            if (!interrupt) fire("Did", action);
            return values;
          };
          const first = await transition(direction, reverse);
          // 브라우저와 검사 도구 사이 왕복 지연 없이 같은 프레임에서 반전한다.
          return reverse ? [first, await transition("Hide", false)] : [first];
        }, {direction, reverse, reduced});
        for (const [index, values] of samples.entries()) {
          const opening = direction === "Show" && index === 0;
          const sign = opening ? 1 : -1;
          assert.ok(values.every((y, i) => y >= 34 && y <= 320 &&
            (!i || (y - values[i - 1]) * sign >= -1)), JSON.stringify(values));
          if (!reduced) {
            const middle = values.filter(y => y !== values[0] && y !== values.at(-1));
            assert.ok(new Set(middle).size >= 2, JSON.stringify(values));
          }
          if (reverse && opening) assert.ok(values.at(-1) >= 235 && values.at(-1) < 320);
          else assert.equal(values.at(-1), opening ? 320 : 34);
        }
      };
      await field.focus();
      await nativeMotion("Show");
      await nativeMotion("Hide");
      await nativeMotion("Show", true);
      await p.emulateMedia({ reducedMotion: "reduce" });
      await nativeMotion("Show", false, true);
      await nativeMotion("Hide", false, true);
      await p.emulateMedia({ reducedMotion: "no-preference" });
      assert.equal(await field.inputValue(), "draft");
      await field.blur();
      const gap = await p.evaluate(() => {
        cancelAnimationFrame(window.frame);
        return window.maxGap;
      });
      assert.ok(gap < 1, "대화가 입력창 아래로 노출됨: " + gap);
      for (const reducedMotion of ["no-preference", "reduce"]) {
        await p.emulateMedia({reducedMotion});
        await scroll.evaluate(el => el.scrollTop = el.scrollHeight);
        await checkEdge(34);
        await scroll.evaluate(el => el.scrollTop = 0);
        await checkEdge(34);
      }
      await p.emulateMedia({reducedMotion:"no-preference"});
      await c.send("Emulation.setSafeAreaInsetsOverride", {insets:{}});
      await p.setViewportSize({width,height:844});
    }
    await loadShell();
    await p.evaluate(() => {
      const tab = document.querySelector(".tabbar__item.is-active");
      const old = location.href;
      history.replaceState(null, "", tab.href);
      const column = document.querySelector("[data-shell-column]");
      const draft = document.createElement("textarea");
      draft.value = "draft";
      column.append(draft);
      window.addEventListener("foldy:tab-retap", e => { window.retap = e.detail; }, {once:true});
      tab.click();
      history.replaceState(null, "", old);
    });
    await wait(100);
    assert.equal(await p.evaluate(() => window.retap), "home");
    assert.equal(await p.locator("[data-shell-column] textarea").inputValue({timeout:1000}), "draft");
    await p.locator("[data-shell-column] textarea").evaluate(el => el.remove());
    await c.send("Emulation.setCPUThrottlingRate", { rate });
    const touch = (type, x, y) =>
      c.send("Input.dispatchTouchEvent", { type: "touch" + type, touchPoints: x ? [{ x, y }] : [] });
    const pos = () => p.evaluate(() => document.querySelector(".reveal-page").getBoundingClientRect().x);
    const state = () =>
      p.evaluate(() => ({
        refresh: !!window.refreshes,
        back: !!window.backs,
        ptr: !!document.querySelector("[data-ptr-active]"),
      }));
    const idle = { refresh: false, back: false, ptr: false };
    // 브라우저의 전환을 중간 지점에 멈춰 두면 CPU 속도와 무관하게 같은 위치에서 다시 잡는다.
    const pauseTransition = async (selector, property) => {
      await p.waitForFunction(
        ([selector, property]) =>
          document
            .querySelector(selector)
            ?.getAnimations()
            .some((a) => a.transitionProperty === property),
        [selector, property],
        { timeout: 1500 },
      );
      return p.locator(selector).evaluate((el, property) => {
        const transition = el.getAnimations().find((a) => a.transitionProperty === property);
        transition.pause();
        transition.currentTime = 75;
        const { x, y } = el.getBoundingClientRect();
        return { x, y };
      }, property);
    };
    if (width === 390 && rate === 1) {
      await p.evaluate(() => {
        const field = document.createElement("textarea");
        field.style.cssText = "width:230px;height:160px;position:relative;z-index:1";
        document.querySelector("article").prepend(field);
      });
      const field = p.locator("textarea");
      await field.fill("draft");
      for (const x of [130, 348]) {
        await field.focus();
        await touch("Start", x, 140);
        await touch("Move", x, 260);
        await wait(70);
        assert.deepEqual(await state(), idle);
        await touch("End");
        await wait(100);
        assert.deepEqual(await state(), idle);
        assert.equal(await field.inputValue(), "draft");
      }
      await loadShell();
      await touch("Start", 60, 410);
      await touch("Move", 215, 410);
      await wait(80);
      const active = () => p.evaluate(() => document.documentElement.hasAttribute("data-gesture"));
      assert.ok(await active());
      await p.setViewportSize({ width: 1024, height: 768 });
      await wait(180);
      assert.equal(await active(), false);
      await touch("End");
      await wait(470);
      assert.deepEqual(await state(), idle);
      const panel = p.locator("[data-swipe-surface]").first();
      assert.equal(await panel.evaluate(el => el.style.transform), "");
      // 155px exceeds the old phone threshold but not the new tablet threshold.
      await touch("Start", 240, 350);
      await touch("Move", 395, 350);
      await wait(170);
      assert.ok(await active());
      await touch("End");
      await wait(500);
      assert.deepEqual(await state(), idle);
      await p.setViewportSize({width, height:844});
      await wait(350);
    }
    if (width === 390) {
      if (rate === 1) {
        await p.setViewportSize({width:320, height:844});
        await p.locator("[data-reveal-handle]:visible").tap();
        await wait(480);
        const groups = p.locator(".reveal-menu .mm__group");
        assert.ok(await groups.count() >= 2);
        await groups.first().tap();
        await wait(100);
        await groups.nth(1).evaluate(el => el.click());
        await wait(400);
        const sizes = await p.locator(".reveal-menu .mm__sub").evaluateAll(items =>
          items.map(el => [el.offsetHeight, el.querySelector("nav").offsetHeight, el.inert]));
        assert.equal(sizes[0][0], 0);
        assert.ok(sizes[0][2] && sizes[1][0] > 0 && sizes[1][0] === sizes[1][1] && !sizes[1][2]);
        await groups.nth(1).evaluate(el => el.click());
        await wait(400);
        await touch("Start", 220, 360);
        await touch("Move", 110, 360);
        await p.waitForSelector("[data-dragging-menu]");
        await p.setViewportSize({width:640, height:844});
        await p.waitForSelector("[data-dragging-menu]", {state:"detached"});
        await touch("End");
        await wait(480);
        assert.ok(Math.abs((await pos()) - 306) < 1);
        await p.setViewportSize({width:1024, height:844});
        await p.waitForSelector('[data-reveal="closed"]');
        assert.equal(await p.locator(".reveal-page").evaluate(el => el.inert), false);
        assert.ok(Math.abs(await pos()) < 1);
        await p.setViewportSize({width, height:844});
        await wait(400);
      }
      await p.locator("[data-reveal-handle]:visible").tap();
      const pageAtGrab = await pauseTransition(".reveal-page", "transform");
      assert.ok(pageAtGrab.x > 50 && pageAtGrab.x < 290);
      await touch("Start", 100, 420);
      await touch("Move", 78, 420);
      await wait(50);
      assert.ok(Math.abs((await pos()) - (pageAtGrab.x - 22)) < 3, "drawer must follow the visible position");
      await touch("Cancel");
      await wait(550);
      const opened = await pos();
      assert.ok(opened > 300);
      await touch("Start", 235, 430);
      await touch("Move", 65, 430);
      await touch("Move", 115, 430);
      await touch("End");
      await wait(550);
      assert.ok(Math.abs(opened - (await pos())) < 2, "drawer reversal should cancel");
      await touch("Start", 235, 430);
      await touch("Move", 60, 430);
      await wait(150);
      assert.ok(Math.abs(opened - (await pos()) - 175) < 2);
      await touch("End");
      if (rate === 1) {
        // 멈춰 놓은 뒤 75ms에 남은 거리의 절반 이상이 한 번에 사라지면 안 된다.
        const held = await pauseTransition(".reveal-page", "transform");
        assert.ok(held.x > (opened - 175) / 2 && held.x < opened - 175);
        await p.locator(".reveal-page").evaluate(el => {
          el.getAnimations().find(a => a.transitionProperty === "transform").play();
        });
      }
      await wait(550);
      assert.ok(Math.abs(await pos()) < 1);
      await p.locator(".tabbar__fab").tap();
      const sheet = p.locator("[role=dialog]");
      const sheetAtGrab = await pauseTransition("[data-sheet]", "translate");
      const grabY = Math.round(sheetAtGrab.y + 58);
      await touch("Start", 40, grabY);
      await touch("Move", 40, grabY + 20);
      await wait(65);
      assert.ok(
        Math.abs((await sheet.boundingBox()).y - sheetAtGrab.y - 20) < 3,
        "sheet must follow the visible position",
      );
      await touch("Cancel");
      await wait(650);
      const top = (await sheet.boundingBox()).y;
      // 본문에서 12ms 동안 8px 흔들린 경우 닫지 않아야 한다.
      await sheet.evaluate((el) => {
        for (const [type, y, time] of [
          ["touchstart", 500, 1],
          ["touchmove", 508, 13],
          ["touchend", 0, 14],
        ]) {
          const e = new Event(type, { bubbles: true, cancelable: true });
          Object.defineProperty(e, "timeStamp", { value: time });
          el.dispatchEvent(Object.assign(e, { touches: y ? [{ clientX: 50, clientY: y }] : [] }));
        }
      });
      await wait(500);
      assert.equal(await sheet.count(), 1);
      const y = Math.round(top + 74);
      await touch("Start", 40, y);
      await touch("Move", 40, y + 140);
      await touch("Move", 40, y + 90);
      await touch("End");
      await wait(580);
      assert.equal(await sheet.count(), 1, "sheet reversal should cancel");
      await touch("Start", 40, y);
      await touch("Move", 40, y + 110);
      await wait(100);
      assert.ok(Math.abs((await sheet.boundingBox()).y - top - 110) < 2);
      await touch("Cancel");
      await wait(600);
      assert.ok(Math.abs((await sheet.boundingBox()).y - top) < 2);
      await touch("Start", 40, y);
      await touch("Move", 40, y + 110);
      await touch("End");
      await wait(620);
      assert.equal(await sheet.count(), 0);
      const captures = await p.evaluate(() => {
        document.querySelector("article b").textContent = "updated";
        performance.clearMeasures();
        const link = document.querySelector(".tabbar__item");
        link.addEventListener("click", (e) => e.preventDefault(), { once: true });
        link.click();
        return performance.getEntriesByName("swipe-back:capture").length;
      });
      assert.equal(captures, 0);
    }
    const x = Math.floor(width * 0.42);
    const inner = p.locator("article").first();
    await inner.evaluate((el) => {
      const list = document.createElement("div");
      list.id = "nested";
      list.style.cssText =
        "height:320px; overflow-y:auto; overscroll-behavior:contain; position:relative; z-index:1";
      list.innerHTML = '<div style="height:1200px">list</div>';
      el.prepend(list);
      list.scrollTop = 450;
    });
    await touch("Start", x, 170);
    await touch("Move", x, 200);
    await touch("Move", x, 280);
    await wait(90);
    assert.deepEqual(await state(), idle);
    await touch("End");
    await wait(120);
    assert.deepEqual(await state(), idle);
    assert.ok(await p.locator("#nested").evaluate((el) => el.scrollTop < 450));
    const nested = p.locator("#nested");
    await nested.evaluate((el) => {
      el.scrollTop = 0;
      el.style.overscrollBehavior = "auto";
    });
    await touch("Start", x, 170);
    await touch("Move", x, 280);
    await touch("End");
    await wait(100);
    assert.deepEqual(await state(), idle);
    await nested.evaluate(el => el.setAttribute("data-pull-refresh-at-top", ""));
    await touch("Start", x, 170);
    await touch("Move", x, 280);
    await wait(70);
    assert.ok((await state()).ptr);
    await touch("Cancel");
    await wait(500);
    await nested.evaluate((el) => el.remove());
    // 복귀 도중 가로 손짓이 시작돼도 세로 전환을 취소하지 않는다.
    await touch("Start", x, 180);
    await touch("Move", x, 245);
    await wait(70);
    await touch("End");
    const returning = await pauseTransition("[data-swipe-surface]", "translate");
    assert.ok(returning.y > 2);
    // 실제 셸에서 실행 중인 복귀 전환을 검사한다. CSS 문자열이나 시간 상수에 의존하지 않는다.
    const positions = await p.locator("[data-swipe-surface]").first().evaluate(el => {
      const animation = el.getAnimations().find(a => a.transitionProperty === "translate");
      const duration = Number(animation.effect.getComputedTiming().duration);
      const saved = animation.currentTime;
      const samples = Array.from({length: 21}, (_, i) => {
        animation.currentTime = duration * i / 20;
        return el.getBoundingClientRect().top;
      });
      animation.currentTime = saved;
      return samples;
    });
    assert.ok(positions[0] > 2 && Math.abs(positions.at(-1)) < 1);
    assert.ok(positions.every((y, i) => y >= -0.5 && (!i || y <= positions[i - 1] + 0.5)),
      "새로고침 복귀 중 화면 위로 튀거나 방향이 바뀜");
    await touch("Start", x, 220);
    await touch("Move", x + 65, 220);
    const surface = p.locator("[data-swipe-surface]").first();
    const moving = await surface.boundingBox();
    assert.ok(Math.abs(moving.x - returning.x - 65) < 3);
    assert.ok(Math.abs(moving.y - returning.y) < 2);
    await surface.evaluate((el) => el.getAnimations().forEach((a) => a.play()));
    await touch("Cancel");
    await wait(580);
    assert.ok(Math.abs((await surface.boundingBox()).y) < 1);
    assert.deepEqual(await state(), idle);
    await touch("Start", x, 180);
    await touch("Move", x, 290);
    await wait(80);
    assert.ok((await state()).ptr);
    await touch("Cancel");
    await wait(500);
    assert.deepEqual(await state(), idle);
    await touch("Start", x, 180);
    await touch("Move", x, 295);
    await touch("End");
    await wait(500);
    assert.deepEqual(await state(), { ...idle, refresh: true });
    await p.evaluate(() => {
      window.refreshes = false;
    });
    await touch("Start", x, 180);
    await touch("Move", x + 155, 184);
    await touch("Move", x + 220, 430);
    assert.deepEqual(await state(), idle);
    await touch("End");
    await wait(600);
    assert.deepEqual(await state(), { ...idle, back: true });
    assert.deepEqual(errors, []);
    console.log(width, rate, n, "gesture checks passed");
    await p.close();
  }
} finally {
  await b.close();
}
