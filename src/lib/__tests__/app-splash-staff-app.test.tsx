// 새 직원 앱(React Native)은 로고를 앱이 그린다 — 웹 로고가 탭마다 또 나오지 않는지. 브라우저 · PWA · 기존 앱은 그대로.
// 서버 HTML 에 들어가는 인라인 스크립트를 그대로 꺼내 가짜 문서에서 돌린다.
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { renderToString } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AppSplash } from "@/components/mobile/app-splash";

vi.mock("@/components/mobile/app-splash.css", () => ({}));

/** 이 표시가 `<html>` 에 있는 문서에서 스크립트를 돌리고, body 에 붙은 것의 클래스를 돌려준다. */
function run(attributes: string[]) {
  const script = renderToString(<AppSplash tagline="TAG" />).match(/<script>([\s\S]*)<\/script>/)?.[1] ?? "";
  const added: string[] = [];
  const classes = new Set<string>();
  const element = {
    className: "",
    classList: { add: (name: string) => classes.add(name), contains: (name: string) => classes.has(name) },
    querySelector: () => null,
    remove() {},
    setAttribute() {},
  };
  const store = { getItem: () => null, removeItem() {}, setItem() {} };
  const context: Record<string, unknown> = {
    document: {
      createElement: () => element,
      currentScript: { parentElement: { appendChild: (el: typeof element) => added.push(el.className) } },
      documentElement: { hasAttribute: (name: string) => attributes.includes(name) },
      querySelector: () => null,
      timeline: null,
    },
    localStorage: store,
    matchMedia: () => ({ matches: false }),
    performance: { now: () => 0 },
    sessionStorage: store,
    setTimeout: () => 0,
  };
  context.window = context;
  vm.runInNewContext(script, context);
  return added;
}

describe("모바일 스플래시 — 새 직원 앱", () => {
  it("브라우저 · PWA · 기존 앱에서는 그대로 뜬다", () => {
    expect(run([])).toEqual(["spl"]);
  });

  it("새 직원 앱에서는 아예 붙이지 않는다", () => {
    expect(run(["data-staff-app"])).toEqual([]);
  });

  it("셸 밖 화면(가입 · 내 정보)의 아이콘 스플래시도 새 직원 앱에서는 숨긴다", () => {
    const css = readFileSync("src/app/globals.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rule = css.match(/([^{}]*html\[data-staff-app\] \[data-splash\][^{}]*)\{([^}]*)\}/);
    expect(rule?.[2]).toContain("display: none !important");
    // 표시 없는 선택자가 섞이면 브라우저 · PWA 에서도 사라진다.
    for (const selector of rule?.[1].split(",") ?? []) expect(selector.trim()).toMatch(/^html\[data-(native|staff)-app\] \[data-splash\]$/);
    expect(readFileSync("src/components/pwa/splash-screen.tsx", "utf8")).toContain("data-splash");
  });

  it("CSS 로도 숨기고, 표시는 루트 레이아웃이 다는 것과 같다", () => {
    expect(readFileSync("src/components/mobile/app-splash.css", "utf8")).toMatch(/html\[data-staff-app\] \.spl \{ display: none; \}/);
    expect(readFileSync("src/app/layout.tsx", "utf8")).toContain("data-staff-app={");
  });
});
