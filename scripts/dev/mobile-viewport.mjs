// npm run build 후 PLAYWRIGHT_PATH=/path/to/playwright-core node scripts/dev/mobile-viewport.mjs
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { build } from "vite";

const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_PATH || "playwright-core");
const chunks = ".next/static/chunks";
const globals = readdirSync(chunks).filter(file => file.endsWith(".css"))
  .map(file => readFileSync(resolve(chunks, file), "utf8"))
  .find(css => css.includes("94dvh") && css.includes("overscroll-y-contain"));
if (!globals) throw Error("먼저 npm run build를 실행하세요.");

// 로그인·서버 없이 실제 선택창과 번역을 사용한다.
const entry = `
  import React from "react";
  import { createRoot } from "react-dom/client";
  import { BottomSheet } from "@/components/shell/bottom-sheet";
  import { ImageLightbox } from "@/components/shell/image-lightbox";
  import { DatePickerSheet } from "@/components/shell/date-picker-sheet";
  import { HireDatePicker } from "@/components/attendance/hire-date-picker";
  import { LeaveDatePicker } from "@/components/attendance/leave-date-picker";
  import { TimePickerSheet } from "@/components/attendance/time-picker-sheet";
  import "@/components/attendance/attendance.css";
  import { getDictionary } from "@/lib/i18n";
  const root = createRoot(document.querySelector("#root"));
  import { KeyboardInsetSync } from "@/components/pwa/keyboard-inset-sync";
  window.nativeForm = ([surface, type]) => {
    const h = React.createElement;
    const field = type === "textarea" ? h("textarea") : h("input", { type });
    const spacer = h("div", { style: { height: "85dvh", flexShrink: 0 } });
    const form = surface === "sheet"
      ? h(BottomSheet, { onClose() {} }, spacer, field)
      : surface === "auth"
        ? h("main", { className: "authw" }, spacer, field)
        : h("main", { className: "obw-main flex min-h-dvh flex-col" },
            h("section", { className: "obw-col flex flex-col" },
              h("div", { className: "overflow-y-auto", style: { maxHeight: "80dvh" } }, spacer, field),
              h("div", { className: "obw-cta", style: { height: "var(--keyboard-inset,0px)" } })));
    root.render(h(React.Fragment, { key: surface + type }, h(KeyboardInsetSync), form));
  };
  window.showPhoto = locale => {
    window.testLocale = locale;
    root.render(React.createElement(ImageLightbox, {
      key: locale, urls: ["/api/request-images/" + locale + ".jpg"], openIndex: 0,
      closeLabel: getDictionary(locale).common.lightboxDialog, onClose: () => root.render(null),
    }));
  };
  window.showForm = key => {
    window.closedSheets = 0;
    root.render(React.createElement(BottomSheet, { key, onClose() { window.closedSheets++; } },
      React.createElement("div", { style: { height: key === "motion" ? 1000 : 400 } }),
      React.createElement("textarea", { style: { width: "100%" } })));
  };
  window.show = ([locale, name]) => {
    const d = getDictionary(locale);
    const w = d.mobile.calendarW;
    const component = { DatePickerSheet, HireDatePicker, LeaveDatePicker, TimePickerSheet }[name];
    root.render(React.createElement(component, {
      key: locale + name, locale, copy: d.leave,
      labels: { title: w.pickDate, prevMonth: w.prevMonth, nextMonth: w.nextMonth, today: d.mobile.today },
      label: d.attendance.corrFieldClockIn, confirmLabel: d.attendance.corrTimeConfirm,
      value: name === "TimePickerSheet" ? "13:10" : "2026-08-15",
      today: "2026-08-15", startDate: "2026-08-15", endDate: "2026-08-17",
      onClose() {}, onConfirm() {}, onSelect() {}
    }));
  };
`;
const { output } = await build({
  configFile: false, envFile: false, logLevel: "error",
  resolve: { alias: { "@": resolve("src") } },
  plugins: [{
    name: "offline-picker",
    enforce: "pre",
    resolveId(id) {
      if (id === "picker-entry" || id === "@/lib/haptics") return "\0" + id;
    },
    load(id) {
      if (id.endsWith("/providers/session-provider.tsx")) {
        return "export const useSession = () => ({ session: { user: { preferredLanguage: window.testLocale } } })";
      }
      if (id === "\0picker-entry") return entry;
      if (id === "\0@/lib/haptics") return "export const haptic = () => {}";
    },
  }],
  build: { write: false, rollupOptions: {
    input: "picker-entry", output: { format: "iife", codeSplitting: false },
  } },
});

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ hasTouch: true, reducedMotion: "reduce" });
  page.setDefaultTimeout(3000);
  await page.route("**/*", route => route.abort());
  await page.route("https://foldy.invalid/", route => route.fulfill({
    contentType: "text/html", body: '<!doctype html><div id="root"></div>',
  }));
  await page.goto("https://foldy.invalid/");
  await page.addStyleTag({ content: globals });
  for (const item of output) {
    if (item.fileName.endsWith(".css")) await page.addStyleTag({ content: item.source });
    if (item.type === "chunk") await page.addScriptTag({ content: item.code });
  }
  const sizes = [[390,844], [844,390], [667,375], [320,568], [600,900], [900,600], [1024,768], [768,1024]];
  const sheet = page.locator("[data-sheet]");
  let count = 0;
  for (const locale of ["ko", "ja", "en"]) {
    for (const picker of ["DatePickerSheet", "HireDatePicker", "LeaveDatePicker", "TimePickerSheet"]) {
      const previous = await page.$("[data-sheet]");
      await page.evaluate(args => window.show(args), [locale, picker]);
      if (previous) await previous.waitForElementState("hidden");
      await sheet.waitFor();
      for (const [width, height] of sizes) {
        await page.setViewportSize({ width, height });
        const context = [locale, picker, width, height].join(" ");
        const overflow = await sheet.evaluate(el => {
          el.scrollTop = 0;
          return Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth);
        });
        if (overflow > 1) throw Error(context + " 가로 넘침 " + overflow + "px");
        if (width === 844 || width === 667) {
          const visible = await sheet.evaluate(async el => {
            await new Promise(requestAnimationFrame);
            await Promise.allSettled(el.getAnimations().map(animation => animation.finished));
            const bounds = el.getBoundingClientRect();
            const button = [...el.querySelectorAll("button")].at(-1).getBoundingClientRect();
            return button.top >= Math.max(bounds.top, 0) && button.bottom <= Math.min(bounds.bottom, innerHeight);
          });
          if (!visible) throw Error(context + " 스크롤 전 마지막 버튼 잘림");
        }
        // 실제 저장 없이 스크롤 후 터치 가능 여부까지 확인한다.
        await sheet.locator("button").last().tap({ trial: true }).catch(error => {
          throw Error(context + " 마지막 버튼 접근 실패", { cause: error });
        });
        count++;
      }
    }
  }
  console.log(count + "개 모바일 선택창 검사 통과");

  const keyboards = [[390,844,340], [844,390,210], [600,720,300], [1024,768,310]];
  for (const [width, height, inset] of keyboards) {
    await page.setViewportSize({ width, height });
    const previous = await page.$("[data-sheet]");
    await page.evaluate(width => {
      document.documentElement.style.removeProperty("--keyboard-inset");
      window.showForm(width);
    }, width);
    if (previous) await previous.waitForElementState("hidden");
    const field = sheet.locator("textarea");
    await field.waitFor();
    await field.evaluate((el, inset) => {
      el.focus();
      document.documentElement.style.setProperty("--keyboard-inset", inset + "px");
    }, inset);
    // 키보드 열림 대기와 부드러운 스크롤을 모두 마친 뒤 측정한다.
    await page.waitForTimeout(900);
    const bottom = await field.evaluate(el => el.getBoundingClientRect().bottom);
    if (bottom > height - inset) throw Error(width + "×" + height + " 키보드가 입력란을 " + (bottom - height + inset) + "px 가림");
  }
  console.log(keyboards.length + "개 키보드 가림 검사 통과");

  // 포커스 시점의 스크롤이 끝난 뒤에 키보드가 늦게 올라오는 경우.
  await page.setViewportSize({ width: 390, height: 736 });
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("--keyboard-inset");
    window.showForm("late-keyboard");
  });
  await page.waitForTimeout(450);
  const memo = sheet.locator("textarea");
  await memo.focus();
  await page.waitForTimeout(600);
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--keyboard-inset", "298px");
    window.visualViewport.dispatchEvent(new Event("resize"));
  });
  await page.waitForTimeout(850);
  if (await memo.evaluate(el => el.getBoundingClientRect().bottom > innerHeight - 298)) {
    throw Error("뒤늦게 열린 키보드가 입력란을 가립니다.");
  }

  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 390, height: 844 });
  const oldSheet = await page.$("[data-sheet]");
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("--keyboard-inset");
    window.showForm("motion");
  });
  await oldSheet.waitForElementState("hidden");
  await sheet.waitFor();
  await page.waitForTimeout(550);
  await sheet.evaluate(el => {
    window.motion = { gap: 0, frames: 0 };
    function sample() {
      window.motion.frames++;
      window.motion.gap = Math.max(window.motion.gap, innerHeight - el.getBoundingClientRect().bottom);
      window.motion.id = requestAnimationFrame(sample);
    }
    sample();
  });
  for (const [width, height] of [[390,844], [844,390]]) {
    await page.setViewportSize({ width, height });
    const handle = sheet.locator(".cursor-grab").first();
    await handle.tap();
    await page.waitForTimeout(500);
    const { x, y } = await handle.boundingBox();
    await page.mouse.move(x + 40, y + 16);
    await page.mouse.down();
    await page.mouse.move(x + 40, y + 52, { steps: 12 });
    await page.waitForTimeout(80);
    await page.mouse.move(x + 40, y + 51);
    await page.waitForTimeout(40);
    const pulled = await sheet.evaluate(el => el.getBoundingClientRect().bottom - innerHeight);
    await page.mouse.up();
    if (pulled < 10) throw Error(width + "px 손잡이 끌기 실패");
    await page.waitForTimeout(550);
    const offset = await sheet.evaluate(el => el.getBoundingClientRect().bottom - innerHeight);
    if (Math.abs(offset) > 1) throw Error(width + "px 드래그 해제 뒤 시트 하단 이탈 " + offset + "px");
    await sheet.evaluate(el => el.scrollTop = 120);
    await page.waitForTimeout(150);
    if (!await sheet.evaluate(el => el.scrollTop > 0)) throw Error(width + "px 시트 스크롤 실패");
    await sheet.evaluate(el => el.scrollTop = 0);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(550);
  const motion = await sheet.evaluate(el => {
    cancelAnimationFrame(window.motion.id);
    return { ...window.motion, end: el.getBoundingClientRect().bottom - innerHeight };
  });

  // 셸을 부팅하지 않고 실제 복귀 곡선을 별도 판에 적용한다.
  const shell = readFileSync("src/components/shell/mobile-shell.tsx", "utf8");
  const transition = shell.match(/data-swipe-surface=""[\s\S]*?"(transform 420ms [^"]+)"/)?.[1];
  if (!transition) throw Error("당겨서 새로고침 복귀 전환을 찾지 못했습니다.");
  const refresh = await page.evaluate(async transition => {
    const surface = document.createElement("div");
    surface.style.cssText = "position:fixed;inset:0;transform:translateY(80px)";
    document.body.append(surface);
    const start = surface.getBoundingClientRect().top;
    surface.style.transition = transition;
    surface.style.transform = "translateY(0px)";
    let min = start;
    let frames = 0;
    const begin = performance.now();
    do {
      await new Promise(requestAnimationFrame);
      const top = surface.getBoundingClientRect().top;
      if (top > 0 && top < start) frames++;
      min = Math.min(min, top);
    } while (performance.now() - begin < 550);
    const end = surface.getBoundingClientRect().top;
    surface.remove();
    return { start, min, end, frames };
  }, transition);
  console.log({ motion, refresh });
  if (motion.gap > 1 || Math.abs(motion.end) > 1) throw Error("시트 하단 이탈");
  if (refresh.start !== 80 || refresh.min < -1 || Math.abs(refresh.end) > 1 || !refresh.frames) throw Error("당겨서 새로고침 복귀 이탈");

  // 브라우저가 입력을 취소하거나 페이지가 가려지면 닫기 거리 이상 당겨도 복귀해야 한다.
  const failures = [];
  for (const reason of ["pointercancel", "touchcancel", "pagehide", "secondTouch", "newPrimary", "pointerup"]) {
    await page.evaluate(key => window.showForm(key), reason);
    await page.waitForTimeout(560);
    const result = await sheet.evaluate(async (el, reason) => {
      const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
      const handle = el.querySelector("[data-sheet-handle]");
      const body = handle.nextElementSibling;
      const pointer = (type, y, pointerId = 1) => handle.dispatchEvent(new PointerEvent(type, {
        bubbles: true, pointerId, pointerType: "touch", isPrimary: true, clientY: y,
      }));
      const touch = (type, y) => body.dispatchEvent(new TouchEvent(type, {
        bubbles: true, cancelable: true,
        touches: y ? [new Touch({ identifier: 1, target: body, clientX: 60, clientY: y })] : [],
      }));
      if (reason === "touchcancel") {
        touch("touchstart", 100);
        touch("touchmove", 130);
        touch("touchmove", 510);
      } else {
        pointer("pointerdown", 100);
        pointer("pointermove", 480);
      }
      await wait(100);
      const offset = () => Math.round(el.getBoundingClientRect().bottom - innerHeight);
      const pulled = offset();
      if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
      else if (reason === "newPrimary") {
        // 시스템이 이전 손짓의 종료 이벤트를 누락한 뒤 새 손가락으로 누르는 경우.
        pointer("pointerdown", 100, 2);
        pointer("pointerup", 100, 2);
      } else if (reason === "secondTouch") {
        handle.dispatchEvent(new TouchEvent("touchstart", {
          bubbles: true, touches: [1, 2].map(identifier => new Touch({ identifier, target: handle })),
        }));
      } else if (reason === "touchcancel") touch(reason, 0);
      else pointer(reason, 480);
      await wait(550);
      return { pulled, end: offset(), closes: window.closedSheets, height: el.offsetHeight, stuck: document.documentElement.hasAttribute("data-gesture") };
    }, reason);
    console.log(reason, result);
    const wrongEnd = reason === "pointerup"
      ? result.end < result.height - 1 || result.closes !== 1
      : Math.abs(result.end) > 1 || result.closes !== 0;
    if (result.pulled < 100 || wrongEnd || result.stuck) failures.push(reason);
  }
  if (failures.length) throw Error("시트 드래그 검사 실패 " + failures.join(", "));

  // 실제 파일을 받지 않고 첫 요청은 실패, 같은 주소의 재시도만 성공시킨다.
  let attempts = 0;
  await page.route("https://foldy.invalid/api/request-images/*.jpg", route => {
    if (++attempts === 1) return route.abort();
    return route.fulfill({
      contentType: "image/svg+xml",
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="120" height="80"><rect width="120" height="80"/></svg>',
    });
  });
  for (const locale of ["ko", "ja", "en"]) {
    console.log("photo", locale);
    attempts = 0;
    await page.evaluate(locale => window.showPhoto(locale), locale);
    const failed = page.locator('[data-photo-state="failed"]');
    await failed.locator("button").tap();
    await page.locator('[data-photo-state="ready"] img').waitFor();
    if (attempts !== 2) throw Error(locale + " 사진 재시도 요청 횟수 오류");
    await page.keyboard.press("Escape");
    await page.locator("[data-photo-state]").waitFor({ state: "detached" });
  }
  console.log("지연 키보드 및 세 언어 사진 재시도 검사 통과");

  // TestFlight의 resize=none처럼 visualViewport는 그대로 두고 iOS 신호만 보낸다.
  await page.evaluate(() => {
    window.Capacitor = { isNativePlatform: () => true, getPlatform: () => "ios", isPluginAvailable: name => name === "Keyboard" };
  });
  for (const file of ["src/app/auth/login/auth-white.css", "src/app/onboarding/onboarding-wizard.css"]) {
    await page.addStyleTag({ content: readFileSync(file, "utf8") });
  }
  for (const [width, height, inset] of [[430,932,320], ...keyboards]) {
    await page.setViewportSize({ width, height });
    for (const [surface, type] of [
      ["sheet","textarea"], ["auth","password"], ["auth","email"], ["join","tel"],
      ["join","text"], ["join","number"], ["join","search"], ["join","url"],
    ]) {
      await page.evaluate(args => { window.scrollTo(0, 0); window.nativeForm(args); }, [surface, type]);
      const field = page.locator(type === "textarea" ? "[data-sheet] textarea" : 'main input[type="' + type + '"]');
      await field.focus();
      if (surface === "sheet") await page.waitForTimeout(650);
      await page.evaluate(n => window.dispatchEvent(Object.assign(new Event("keyboardDidShow"), { keyboardHeight: n })), inset);
      await page.waitForFunction(n => document.documentElement.style.getPropertyValue("--keyboard-inset") === n + "px", inset);
      await page.waitForTimeout(surface === "sheet" ? 800 : 200);
      const { top, bottom } = await field.evaluate(el => el.getBoundingClientRect().toJSON());
      if (top < -1 || bottom > height - inset + 1) throw Error([surface,type,width,top,bottom,height-inset].join(" "));
      await page.evaluate(() => window.dispatchEvent(new Event("keyboardDidHide")));
      await page.waitForFunction(() => document.documentElement.style.getPropertyValue("--keyboard-inset") === "0px");
    }
    console.log(width, "iOS 시트·로그인·초기 설정 입력 8종 통과");
  }
} finally {
  await browser.close();
}
