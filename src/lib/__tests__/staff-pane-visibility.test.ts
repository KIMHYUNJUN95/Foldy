// 앱이 넣는 진짜 스크립트(apps/staff paneVisibility)와 웹의 신호 · 벨 규칙을 이어서 본다.
import { readFileSync } from "node:fs";

import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { parseStaffWebMessage } from "@/lib/app-api/contract/web-bridge";
import { beginResume, createResumeLiveScheduler } from "@/lib/resume-live-refresh";
import { createStaffBadgeCourier, refreshStaffBadgesOnWake, resetStaffSignalMemoryForTest, staffPaneDocument } from "@/lib/staff-app";
import { runWhileVisible } from "@/lib/while-visible";

// 앱 파일을 import 하지 않는다 — apps/staff 의 tsconfig 가 expo 를 물려받는데 웹 CI 에는 앱 라이브러리가 없다.
const appModule = { exports: {} as typeof import("../../../apps/staff/src/core/paneVisibility") };
new Function("module", "exports", ts.transpile(readFileSync("apps/staff/src/core/paneVisibility.ts", "utf8"), { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }))(appModule, appModule.exports);
const { paneVisibilityScript } = appModule.exports;

const APP = "Mozilla/5.0 FoldyStaff/1.0.0";

function page() {
  let real = "visible";
  class FakeDocument extends EventTarget {
    activeElement = null;
    get visibilityState() {
      return real as DocumentVisibilityState;
    }
  }
  const marks = new Set<string>();
  const document = Object.assign(new FakeDocument(), {
    documentElement: {
      hasAttribute: (name: string) => marks.has(name),
      setAttribute: (name: string) => void marks.add(name),
      removeAttribute: (name: string) => void marks.delete(name),
    },
  });
  const postMessage = vi.fn();
  const win = { document, Document: FakeDocument, Event, length: 0, ReactNativeWebView: { postMessage }, self: null as unknown, top: null as unknown };
  win.self = win.top = win;
  return {
    win,
    sent: () => postMessage.mock.calls.map(([raw]) => parseStaffWebMessage(raw)),
    /** 앱이 이 화면을 숨기거나 보인다. */
    pane: (visible: boolean) => new Function("window", paneVisibilityScript(visible))(win),
    /** 앱 전체 · 브라우저 탭이 뒤로 가거나 돌아온다. */
    system: (state: string) => {
      real = state;
      const event = new Event("visibilitychange");
      Object.defineProperty(event, "isTrusted", { value: true });
      document.dispatchEvent(event);
    },
  };
}

const later = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("동반 화면이 깨어나면", () => {
  beforeEach(() => {
    resetStaffSignalMemoryForTest();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const badge = (messages: number) => ({ v: 1, type: "badges", notifications: 0, items: { messages } });

  /** 서버 값 → router.refresh() → 새 props. `server` 가 null 이면 읽기 실패(새 props 가 오지 않는다). */
  function companion() {
    const p = page();
    const courier = createStaffBadgeCourier(p.win);
    let props = { messages: 2 };
    const draw = () => courier.offer(props, "u:o", props);
    const at: { server: number | null } = { server: 2 };
    const router = {
      refresh: vi.fn(() => {
        if (at.server === null) return;
        props = { messages: at.server };
        draw();
      }),
    };
    const off = refreshStaffBadgesOnWake(staffPaneDocument(p.win, { userAgent: APP }), createResumeLiveScheduler(router), courier);
    draw();
    return { p, at, draw, router, off };
  }

  it("2 → 웹 탭에서 0 → 돌아옴: 옛 2 는 보내지 않고 새로 읽은 0 을 보낸다", () => {
    const { p, at, draw, router } = companion();
    p.pane(false);
    at.server = 0;
    p.pane(true);
    draw(); // 읽는 사이 다시 그려져도
    expect(p.sent()).toEqual([badge(2)]);
    vi.runAllTimers();
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(p.sent()).toEqual([badge(2), badge(0)]);
  });

  it("새로 읽은 값이 전과 같아도 한 번은 보낸다", () => {
    const { p } = companion();
    p.pane(false);
    p.pane(true);
    vi.runAllTimers();
    expect(p.sent()).toEqual([badge(2), badge(2)]);
  });

  it("읽지 못하면 보내지 않는다 — 앱이 가진 값을 둔다", () => {
    const { p, at, draw } = companion();
    p.pane(false);
    at.server = null;
    p.pane(true);
    vi.runAllTimers();
    draw();
    expect(p.sent()).toEqual([badge(2)]);
  });

  it("앱 전체가 뒤로 갔다 온 것 · 떼어진 뒤에는 읽지 않는다", () => {
    const { p, router, off } = companion();
    p.system("hidden");
    p.system("visible");
    vi.runAllTimers();
    off();
    p.pane(false);
    p.pane(true);
    vi.runAllTimers();
    expect(router.refresh).not.toHaveBeenCalled();
  });

  it("오래 떠났다 와도 이미 있는 복귀 새로고침과 합쳐 한 번만 읽는다", () => {
    vi.stubGlobal("window", { location: { href: "https://x.test/mobile/app-companion" } });
    const { p, router } = companion();
    const live = createResumeLiveScheduler(router);
    let resume: ReturnType<typeof beginResume> | undefined;
    p.win.document.addEventListener("visibilitychange", () => {
      if (p.win.document.visibilityState === "hidden") return live.onHidden();
      live.onVisible();
      resume = beginResume(router);
    });
    p.pane(false);
    vi.advanceTimersByTime(6 * 60_000);
    p.pane(true);
    vi.runAllTimers();
    resume?.refresh(); // 배포 확인이 늦게 끝났다
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });
});

describe("벨 — 앱이 숨긴 웹 화면에서만 멈춘다", () => {
  const ring = (p: ReturnType<typeof page>, userAgent: string) => {
    const log: string[] = [];
    runWhileVisible(staffPaneDocument(p.win, { userAgent }), {
      start: () => (log.push("ring"), () => void log.push("quiet")),
      before: async () => true,
    });
    return log;
  };

  it("새 직원 앱 — 숨긴 화면은 멈추고 돌아오면 잇는다", async () => {
    const p = page();
    p.pane(true);
    const log = ring(p, APP);
    p.pane(false);
    expect(log).toEqual(["ring", "quiet"]);
    p.pane(true);
    await later();
    expect(log).toEqual(["ring", "quiet", "ring"]);
  });

  it("새 직원 앱 — 앱 전체가 뒤로 가면 보던 화면의 벨은 멈추지 않는다", () => {
    const p = page();
    p.pane(true);
    const log = ring(p, APP);
    p.system("hidden");
    p.system("visible");
    expect(log).toEqual(["ring"]);
  });

  it("브라우저 · 기존 앱 — 숨어도 계속 울리고, 숨은 채 시작한 문서도 울린다", () => {
    for (const userAgent of ["Mozilla/5.0 Chrome/140", "Mozilla/5.0 StayOpsApp"]) {
      const p = page();
      const log = ring(p, userAgent);
      p.system("hidden");
      expect(log).toEqual(["ring"]);
      const hidden = page();
      hidden.system("hidden");
      expect(ring(hidden, userAgent)).toEqual(["ring"]);
    }
  });
});
