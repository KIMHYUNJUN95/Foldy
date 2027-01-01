// R2-2 — 직원 앱(React Native) 안 웹 화면: 앱 표시(UA) 판정과 웹 → 앱 신호 보내기.
import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { parseStaffWebMessage } from "@/lib/app-api/contract/web-bridge";
import { getDeviceSurface, isMobileUserAgent } from "@/lib/mobile-device";
import {
  canPostStaffWebMessage,
  createStaffChromeSender,
  STAFF_APP_DARK_ATTR,
  STAFF_APP_DARK_SELECTOR,
  hasOpenStaffOverlay,
  staffOverlayState,
  isStaffAppUserAgent,
  postStaffWebMessage,
  resetStaffSignalMemoryForTest,
  forgetStaffBadges,
  sendStaffBadges,
  sendStaffModal,
  staffBadgesMessage,
  staffChromeMessage,
  STAFF_APP_TABBAR_ATTR,
  STAFF_APP_TABBAR_COVER_SELECTOR,
  STAFF_APP_TABBAR_OVERLAY,
} from "@/lib/staff-app";

const IPAD_AS_MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const MAC_CHROME = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128 Safari/537.36";

function fakeWindow(over: Record<string, unknown> = {}) {
  const postMessage = vi.fn();
  const win: Record<string, unknown> = {
    ReactNativeWebView: { postMessage },
    document: { documentElement: { hasAttribute: () => false } },
    ...over,
  };
  if (!("self" in over)) win.self = win;
  if (!("top" in over)) win.top = win;
  return { win, postMessage };
}

describe("앱 표시(UA)", () => {
  it("FoldyStaff/x.y.z 꼬리표만 앱으로 본다", () => {
    expect(isStaffAppUserAgent(`${IPAD_AS_MAC} FoldyStaff/0.1.0`)).toBe(true);
    expect(isStaffAppUserAgent("FoldyStaff/12.3.45")).toBe(true);
  });

  it.each([null, undefined, "", MAC_CHROME, `${IPAD_AS_MAC} StayOpsApp`, "FoldyStaff", "FoldyStaff/1.2", "XFoldyStaff/1.2.3", "FoldyStaff/1.2.3x", "foldystaff/1.2.3"])(
    "%j 는 앱이 아니다",
    (ua) => {
      expect(isStaffAppUserAgent(ua)).toBe(false);
    },
  );

  it("아이패드 앱(Mac UA + 꼬리표)은 쿠키 없이도 모바일 화면", () => {
    expect(getDeviceSurface(IPAD_AS_MAC)).toBe("desktop");
    expect(getDeviceSurface(`${IPAD_AS_MAC} FoldyStaff/0.1.0`)).toBe("mobile");
    expect(isMobileUserAgent(`${IPAD_AS_MAC} FoldyStaff/0.1.0`)).toBe(true);
  });

  it("꼬리표가 없으면 판정이 예전과 같다", () => {
    expect(getDeviceSurface(MAC_CHROME)).toBe("desktop");
    expect(getDeviceSurface(`${IPAD_AS_MAC} StayOpsApp`)).toBe("mobile");
    expect(getDeviceSurface(`${MAC_CHROME} FoldyStaff`)).toBe("desktop");
    expect(getDeviceSurface("")).toBe("unknown");
  });
});

describe("웹 → 앱 신호", () => {
  it("받을 앱이 있으면 약속한 모양 그대로 한 번 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    expect(postStaffWebMessage({ v: 1, type: "open-menu" }, win)).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(parseStaffWebMessage(postMessage.mock.calls[0][0])).toEqual({ v: 1, type: "open-menu" });
  });

  it("받을 앱이 없으면(브라우저 · PWA · Capacitor 앱) 조용히 건너뛴다", () => {
    expect(postStaffWebMessage({ v: 1, type: "open-menu" }, {})).toBe(false);
    expect(postStaffWebMessage({ v: 1, type: "open-menu" }, { ReactNativeWebView: {} })).toBe(false);
    // 서버(창 없음)에서도 던지지 않는다.
    expect(postStaffWebMessage({ v: 1, type: "open-menu" })).toBe(false);
  });

  it("2분할 오른쪽 칸 · 미리보기(iframe) 안에서는 보내지 않는다", () => {
    const pane = fakeWindow({ document: { documentElement: { hasAttribute: (name: string) => name === "data-pane" } } });
    expect(postStaffWebMessage(staffChromeMessage(true), pane.win)).toBe(false);
    expect(pane.postMessage).not.toHaveBeenCalled();

    const framed = fakeWindow({ top: {} });
    expect(postStaffWebMessage(staffChromeMessage(true), framed.win)).toBe(false);
    expect(framed.postMessage).not.toHaveBeenCalled();

    // 다른 출처 부모 — top 을 읽다 던져도 조용히.
    const crossOrigin = fakeWindow();
    Object.defineProperty(crossOrigin.win, "top", { get() { throw new Error("blocked"); } });
    expect(postStaffWebMessage(staffChromeMessage(true), crossOrigin.win)).toBe(false);
  });

  it("앱이 던져도 화면은 멈추지 않는다", () => {
    const { win } = fakeWindow({ ReactNativeWebView: { postMessage: () => { throw new Error("gone"); } } });
    expect(postStaffWebMessage({ v: 1, type: "captcha-error" }, win)).toBe(false);
  });

  it("chrome 신호는 hideBottomNav 를 그대로 뒤집는다", () => {
    expect(staffChromeMessage(false)).toEqual({ v: 1, type: "chrome", tabBar: true });
    expect(staffChromeMessage(true)).toEqual({ v: 1, type: "chrome", tabBar: false });
  });

  it("chrome 신호의 scrolled 는 셸이 넣을 때만 실린다", () => {
    expect(staffChromeMessage(false, true)).toEqual({ v: 1, type: "chrome", tabBar: true, scrolled: true });
    expect(staffChromeMessage(false, false)).toEqual({ v: 1, type: "chrome", tabBar: true, scrolled: false });
    expect(JSON.stringify(staffChromeMessage(false))).not.toContain("scrolled");
  });

  it("보안 문자 토큰은 신호에만 실린다", () => {
    const { win, postMessage } = fakeWindow();
    postStaffWebMessage({ v: 1, type: "captcha", token: "tok_123" }, win);
    expect(parseStaffWebMessage(postMessage.mock.calls[0][0])).toEqual({ v: 1, type: "captcha", token: "tok_123" });
  });
});

describe("탭 바 숨김 신호 — 바뀔 때만", () => {
  const at = (scrolled: boolean, over: { hideBottomNav?: boolean; pathname?: string } = {}) =>
    ({ hideBottomNav: false, pathname: "/mobile/board", scrolled, ...over });

  it("처음 한 번, 숨을 때, 다시 나타날 때만 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    const sender = createStaffChromeSender((message) => postStaffWebMessage(message, win));
    for (const scrolled of [false, false, true, true, true, false, false]) sender.send(at(scrolled));
    expect(postMessage.mock.calls.map(([raw]) => parseStaffWebMessage(raw))).toEqual([
      { v: 1, type: "chrome", tabBar: true, scrolled: false },
      { v: 1, type: "chrome", tabBar: true, scrolled: true },
      { v: 1, type: "chrome", tabBar: true, scrolled: false },
    ]);
  });

  it("탭이 없는 화면은 스크롤해도 다시 보내지 않는다(scrolled 는 늘 false)", () => {
    const post = vi.fn(() => true);
    const sender = createStaffChromeSender(post);
    sender.send(at(false, { hideBottomNav: true }));
    sender.send(at(true, { hideBottomNav: true }));
    expect(post.mock.calls).toEqual([[{ v: 1, type: "chrome", tabBar: false, scrolled: false }]]);
  });

  it("화면이 바뀌거나 새 셸이 붙으면 같은 값이어도 알린다", () => {
    const post = vi.fn(() => true);
    const sender = createStaffChromeSender(post);
    sender.send(at(false));
    sender.send(at(false, { pathname: "/mobile/orders" }));
    createStaffChromeSender(post).send(at(false, { pathname: "/mobile/orders" }));
    expect(post).toHaveBeenCalledTimes(3);
  });

  it("못 보낸 값은 기억하지 않고, forget 뒤에는 같은 값도 보낸다", () => {
    const post = vi.fn().mockReturnValueOnce(false).mockReturnValue(true);
    const sender = createStaffChromeSender(post);
    expect(sender.send(at(false))).toBe(false);
    expect(sender.send(at(false))).toBe(true);
    expect(sender.send(at(false))).toBe(false);
    sender.forget();
    expect(sender.send(at(false))).toBe(true);
  });
});

describe("겹친 탭 바 — 표시 이름이 CSS 와 같다", () => {
  const css = readFileSync("src/app/globals.css", "utf8");
  it("표시가 있을 때만 걸리는 규칙", () => {
    expect(`${STAFF_APP_TABBAR_ATTR}="${STAFF_APP_TABBAR_OVERLAY}"`).toBe('data-staff-app-tabbar="overlay"');
    // 자리 계산을 바꾸는 규칙은 모두 표시를 요구한다 — 옛 앱 · 브라우저에는 걸리지 않는다.
    const rules = [...css.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const mine = rules.filter(([, , body]) => body.includes("--staff-app-tabbar-h")).concat(rules.filter(([, sel]) => sel.includes("data-staff-app-tabs")));
    expect(mine.length).toBeGreaterThanOrEqual(3);
    for (const [, selector] of mine) {
      for (const one of selector.split(/,\s*(?=html)/)) expect(one).toContain('data-staff-app-tabbar="overlay"');
    }
  });

  it("탭 자리를 덮는 막대의 이름이 실제 화면과 같다", () => {
    const files: Record<string, string> = {
      ".nfw-bar": "src/components/notifications/notification-list.tsx",
      ".tkw-selact": "src/components/tasks/tasks-workspace.tsx",
      ".mops-dock": "src/components/mobile/ops/mobile-ops-calendar.tsx",
    };
    expect(STAFF_APP_TABBAR_COVER_SELECTOR.split(", ").sort()).toEqual(Object.keys(files).sort());
    for (const [name, file] of Object.entries(files)) expect(readFileSync(file, "utf8")).toContain(name.slice(1));
  });
});

describe("앱이 받는 쪽(계약 파서)", () => {
  it("chrome 의 scrolled — 없는 옛 신호도 받고, 있으면 그대로", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"chrome","tabBar":true}')).toEqual({ v: 1, type: "chrome", tabBar: true });
    expect(parseStaffWebMessage('{"v":1,"type":"chrome","tabBar":true,"scrolled":true}')).toEqual({ v: 1, type: "chrome", tabBar: true, scrolled: true });
    expect(parseStaffWebMessage('{"v":1,"type":"chrome","tabBar":true,"scrolled":"yes"}')).toBeNull();
  });

  it.each([
    "",
    "not json",
    "null",
    JSON.stringify({ type: "open-menu" }),
    JSON.stringify({ v: 2, type: "open-menu" }),
    JSON.stringify({ v: 1, type: "chrome", tabBar: "yes" }),
    JSON.stringify({ v: 1, type: "captcha" }),
    JSON.stringify({ v: 1, type: "captcha", token: "" }),
    JSON.stringify({ v: 1, type: "captcha", token: "x".repeat(4097) }),
    JSON.stringify({ v: 1, type: "navigate", href: "https://example.com" }),
  ])("약속에 없는 %j 는 버린다", (raw) => {
    expect(parseStaffWebMessage(raw)).toBeNull();
  });

  it("문자열이 아니면 버린다", () => {
    expect(parseStaffWebMessage({ v: 1, type: "open-menu" })).toBeNull();
    expect(parseStaffWebMessage(undefined)).toBeNull();
  });
});

describe("배지 신호", () => {
  it("서랍 배지에서 알림 수는 따로, 나머지는 건수만 — 키를 정렬해 같은 값이면 같은 글", () => {
    const a = staffBadgesMessage({ requests: 3, notifications: 2, messages: 0, cleaning: undefined });
    const b = staffBadgesMessage({ messages: 0, notifications: 2, requests: 3 });
    expect(a).toEqual({ v: 1, type: "badges", notifications: 2, items: { messages: 0, requests: 3 } });
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it("0 이상 정수가 아닌 값 · 이상한 키는 싣지 않는다", () => {
    const dirty = JSON.parse('{"__proto__":5,"ok":1,"neg":-1,"half":1.5,"text":"3","nan":null,"bad key":2,"notifications":-4}');
    const message = staffBadgesMessage(dirty);
    expect(message).toEqual({ v: 1, type: "badges", notifications: 0, items: { ok: 1 } });
    expect(Object.getPrototypeOf((message as { items: object }).items)).toBe(Object.prototype);
  });

  it("항목이 너무 많으면 60개까지만 — 만든 신호는 언제나 파서를 지난다", () => {
    const many = Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`item-${String(i).padStart(2, "0")}`, i]));
    const message = staffBadgesMessage({ ...many, notifications: 7 });
    expect(Object.keys((message as { items: object }).items)).toHaveLength(60);
    expect(parseStaffWebMessage(JSON.stringify(message))).toEqual(message);
  });

  it("빈 배지도 파서를 지난다(전부 0 으로 지우는 신호)", () => {
    const message = staffBadgesMessage({});
    expect(parseStaffWebMessage(JSON.stringify(message))).toEqual({ v: 1, type: "badges", notifications: 0, items: {} });
  });

  it.each([
    JSON.stringify({ v: 1, type: "badges", items: {} }),
    JSON.stringify({ v: 1, type: "badges", notifications: -1, items: {} }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1.5, items: {} }),
    JSON.stringify({ v: 1, type: "badges", notifications: "2", items: {} }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1 }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: null }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: [1, 2] }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: { requests: -1 } }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: { requests: "3" } }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: { requests: 1e20 } }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: { "bad key": 1 } }),
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: { ok: 1, "": 2 } }),
    '{"v":1,"type":"badges","notifications":1,"items":{"__proto__":3}}',
    '{"v":1,"type":"badges","notifications":1,"items":{"ok":1,"__proto__":{"polluted":1}}}',
    JSON.stringify({ v: 1, type: "badges", notifications: 1, items: Object.fromEntries(Array.from({ length: 61 }, (_, i) => [`i${i}`, 1])) }),
  ])("틀린 배지 %s 는 통째로 버린다", (raw) => {
    expect(parseStaffWebMessage(raw)).toBeNull();
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("맞는 배지는 그대로 받는다", () => {
    const raw = JSON.stringify({ v: 1, type: "badges", notifications: 4, items: { requests: 2, "guest-messages": 0 }, extra: "x" });
    expect(parseStaffWebMessage(raw)).toEqual({ v: 1, type: "badges", notifications: 4, items: { requests: 2, "guest-messages": 0 } });
  });
});

describe("배지 보내기 — 처음 한 번 · 바뀔 때만 · 사람이 바뀌면 다시", () => {
  beforeEach(() => resetStaffSignalMemoryForTest());
  const sent = (postMessage: ReturnType<typeof vi.fn>) => postMessage.mock.calls.map(([raw]) => parseStaffWebMessage(raw));

  it("처음 한 번 보내고, 같은 값은 다시 보내지 않는다(셸이 새로 붙어도)", () => {
    const { win, postMessage } = fakeWindow();
    expect(sendStaffBadges("u1:o1", { notifications: 2, messages: 3 }, win)).toBe(true);
    expect(sendStaffBadges("u1:o1", { messages: 3, notifications: 2 }, win)).toBe(false);
    expect(postMessage).toHaveBeenCalledTimes(1);
    expect(sent(postMessage)[0]).toEqual({ v: 1, type: "badges", notifications: 2, items: { messages: 3 } });
  });

  it("값이 바뀌면 전체를 다시 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffBadges("u1:o1", { notifications: 2, messages: 3 }, win);
    expect(sendStaffBadges("u1:o1", { notifications: 2, messages: 4 }, win)).toBe(true);
    expect(sent(postMessage)[1]).toEqual({ v: 1, type: "badges", notifications: 2, items: { messages: 4 } });
  });

  it("사람 · 회사가 바뀌면 값이 같아도 다시 보낸다 — 누구인지는 신호에 싣지 않는다", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffBadges("user-a:org-1", { notifications: 0 }, win);
    expect(sendStaffBadges("user-b:org-1", { notifications: 0 }, win)).toBe(true);
    expect(sendStaffBadges("user-b:org-2", { notifications: 0 }, win)).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(3);
    for (const [raw] of postMessage.mock.calls) expect(raw).not.toMatch(/user-|org-/);
  });

  it("동반 화면이 깨어나면 마지막 값을 잊는다 — 같은 값이어도 꼭 한 번 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffBadges("u1:o1", { messages: 3 }, win);
    forgetStaffBadges();
    expect(sendStaffBadges("u1:o1", { messages: 3 }, win)).toBe(true);
    expect(sendStaffBadges("u1:o1", { messages: 3 }, win)).toBe(false);
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it("받을 앱이 없어 못 보냈으면 기억하지 않는다 — 다음에 처음처럼 보낸다", () => {
    expect(sendStaffBadges("u1:o1", { notifications: 1 }, {})).toBe(false);
    const { win, postMessage } = fakeWindow();
    expect(sendStaffBadges("u1:o1", { notifications: 1 }, win)).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });
});

describe("modal 신호", () => {
  beforeEach(() => resetStaffSignalMemoryForTest());

  it("바뀔 때만 보낸다 — 열림 → 닫힘", () => {
    const { win, postMessage } = fakeWindow();
    expect(sendStaffModal(true, { win })).toBe(true);
    expect(sendStaffModal(true, { win })).toBe(false);
    expect(sendStaffModal(false, { win })).toBe(true);
    expect(sendStaffModal(false, { win })).toBe(false);
    expect(postMessage.mock.calls.map(([raw]) => parseStaffWebMessage(raw))).toEqual([
      { v: 1, type: "modal", open: true },
      { v: 1, type: "modal", open: false },
    ]);
  });

  it("문서를 새로 읽은 첫 값은 같은 값이어도 꼭 보낸다(앱에 남은 true 를 지운다)", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffModal(false, { win });
    expect(sendStaffModal(false, { force: true, win })).toBe(true);
    expect(postMessage).toHaveBeenCalledTimes(2);
  });

  it("통화 중이면 함께 알린다 — 시트는 그대로여도 통화가 시작 · 끝나면 다시 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffModal(true, { win });
    expect(sendStaffModal(true, { call: true, win })).toBe(true);
    expect(sendStaffModal(true, { call: true, win })).toBe(false);
    expect(sendStaffModal(true, { win })).toBe(true);
    // 닫혔으면 통화도 아니다.
    expect(sendStaffModal(false, { call: true, win })).toBe(true);
    expect(postMessage.mock.calls.map(([raw]) => JSON.parse(raw))).toEqual([
      { v: 1, type: "modal", open: true },
      { v: 1, type: "modal", open: true, call: true },
      { v: 1, type: "modal", open: true },
      { v: 1, type: "modal", open: false },
    ]);
  });

  it("파서 — 통화 칸이 없으면(옛 웹) 전과 같고, 틀린 값이면 버린다", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"call":true}')).toEqual({ v: 1, type: "modal", open: true, call: true });
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"call":1}')).toBeNull();
  });

  it("파서 — open 이 참 · 거짓이 아니면 버린다", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true}')).toEqual({ v: 1, type: "modal", open: true });
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":"true"}')).toBeNull();
    expect(parseStaffWebMessage('{"v":1,"type":"modal"}')).toBeNull();
  });

  it("어두운 전체 화면 창이면 함께 알린다 — 열려 있을 때만, 바뀌면 다시 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffModal(true, { win });
    expect(sendStaffModal(true, { dark: true, win })).toBe(true);
    expect(sendStaffModal(true, { dark: true, win })).toBe(false);
    expect(sendStaffModal(true, { call: true, dark: true, win })).toBe(true);
    expect(sendStaffModal(true, { win })).toBe(true);
    // 닫혔으면 어두운 것도 아니다.
    expect(sendStaffModal(false, { dark: true, win })).toBe(true);
    expect(postMessage.mock.calls.map(([raw]) => JSON.parse(raw))).toEqual([
      { v: 1, type: "modal", open: true },
      { v: 1, type: "modal", open: true, dark: true },
      { v: 1, type: "modal", open: true, call: true, dark: true },
      { v: 1, type: "modal", open: true },
      { v: 1, type: "modal", open: false },
    ]);
  });

  it("파서 — dark 칸이 없으면(옛 웹) 전과 같고, true 가 아니면 싣지 않는다(열림은 그대로 받는다)", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"dark":true}')).toEqual({ v: 1, type: "modal", open: true, dark: true });
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"call":true,"dark":true}')).toEqual({ v: 1, type: "modal", open: true, call: true, dark: true });
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"dark":1}')).toEqual({ v: 1, type: "modal", open: true });
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"dark":false}')).toEqual({ v: 1, type: "modal", open: true });
    // 닫힌 창에는 뜻이 없다.
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":false,"dark":true}')).toEqual({ v: 1, type: "modal", open: false });
    // 모르는 칸이 더 있어도 받는다(새 웹 + 옛 앱).
    expect(parseStaffWebMessage('{"v":1,"type":"modal","open":true,"later":"x"}')).toEqual({ v: 1, type: "modal", open: true });
  });

  it("받을 앱이 없거나 칸(iframe) 안이면 관찰을 붙이지 않는다", () => {
    expect(canPostStaffWebMessage(fakeWindow().win)).toBe(true);
    expect(canPostStaffWebMessage({})).toBe(false);
    expect(canPostStaffWebMessage(fakeWindow({ top: {} }).win)).toBe(false);
    expect(canPostStaffWebMessage()).toBe(false);
  });
});

describe("열린 시트 · 창 판정(한 곳)", () => {
  const rect = (top: number, height = 400) => ({ bottom: top + height, height, left: 0, right: 390, top, width: 390 });
  const el = (over: { closed?: boolean; rect?: ReturnType<typeof rect>; style?: Record<string, string> } = {}) => ({
    closest: () => (over.closed ? {} : null),
    getBoundingClientRect: () => over.rect ?? rect(400),
    style: over.style ?? {},
  });
  const judge = (...elements: ReturnType<typeof el>[]) =>
    hasOpenStaffOverlay({ elements, height: 800, styleOf: (e) => (e as ReturnType<typeof el>).style, width: 390 });

  it("아무것도 없으면 닫힘, 화면에 걸친 시트가 하나라도 있으면 열림", () => {
    expect(judge()).toBe(false);
    expect(judge(el())).toBe(true);
    expect(judge(el({ closed: true }), el())).toBe(true);
  });

  it("닫힌 채 DOM 에 남은 것은 세지 않는다 — inert · 숨김 · 뒤로가기 밑그림 · 투명 · 화면 밖", () => {
    expect(judge(el({ closed: true }))).toBe(false);
    expect(judge(el({ style: { display: "none" } }))).toBe(false);
    expect(judge(el({ style: { visibility: "hidden" } }))).toBe(false);
    expect(judge(el({ style: { opacity: "0" } }))).toBe(false);
    expect(judge(el({ rect: rect(800) }))).toBe(false);
    expect(judge(el({ rect: { bottom: 0, height: 0, left: 0, right: 0, top: 0, width: 0 } }))).toBe(false);
  });
});

describe("어두운 전체 화면 창 판정", () => {
  const rect = (top: number, height = 800) => ({ bottom: top + height, height, left: 0, right: 390, top, width: 390 });
  const el = (over: { closed?: boolean; dark?: boolean; rect?: ReturnType<typeof rect>; style?: Record<string, string> } = {}) => ({
    closest: () => (over.closed ? {} : null),
    getBoundingClientRect: () => over.rect ?? rect(0),
    matches: (selector: string) => selector === STAFF_APP_DARK_SELECTOR && !!over.dark,
    style: over.style ?? {},
  });
  const judge = (...elements: ReturnType<typeof el>[]) =>
    staffOverlayState({ elements, height: 800, styleOf: (e) => (e as ReturnType<typeof el>).style, width: 390 });

  it("열린 창 가운데 어두운 것이 있을 때만 dark", () => {
    expect(judge()).toEqual({ open: false, dark: false });
    expect(judge(el())).toEqual({ open: true, dark: false });
    expect(judge(el(), el({ dark: true }))).toEqual({ open: true, dark: true });
  });

  it("닫힌 채 남은 어두운 창은 세지 않는다 — 숨김 · 투명 · 화면 밖", () => {
    expect(judge(el({ closed: true, dark: true }))).toEqual({ open: false, dark: false });
    expect(judge(el(), el({ dark: true, style: { display: "none" } }))).toEqual({ open: true, dark: false });
    expect(judge(el(), el({ dark: true, style: { opacity: "0" } }))).toEqual({ open: true, dark: false });
    expect(judge(el(), el({ dark: true, rect: rect(800) }))).toEqual({ open: true, dark: false });
  });

  it("표식을 모르는 요소(matches 없음)는 어둡지 않다 · 열림 판정은 예전 함수와 같다", () => {
    const plain = { closest: () => null, getBoundingClientRect: () => rect(0) };
    const view = { elements: [plain], height: 800, styleOf: () => ({}), width: 390 };
    expect(staffOverlayState(view)).toEqual({ open: true, dark: false });
    expect(hasOpenStaffOverlay(view)).toBe(true);
  });

  it("어두운 창마다 표식이 있다 — 사진 크게 보기 둘 · 신분증 촬영 · 직원 통화, 출퇴근 촬영은 셀렉터로", () => {
    const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
    expect(STAFF_APP_DARK_SELECTOR).toContain(`[${STAFF_APP_DARK_ATTR}]`);
    expect(STAFF_APP_DARK_SELECTOR).toContain(".att.capw:not(.capw--light)");
    for (const path of [
      "../../components/shell/image-lightbox.tsx",
      "../../components/tasks/photo-gallery.tsx",
      "../../components/identity/id-card-camera.tsx",
      "../../components/checkin-call/staff-call-views.tsx",
    ]) {
      expect(read(path), path).toMatch(/data-staff-dark=""|\[STAFF_APP_DARK_ATTR\]: ""/);
    }
    // 출퇴근 촬영의 어두운 화면 · 밝은 결과 화면 이름이 셀렉터와 같다.
    const capture = read("../../components/attendance/attendance-capture.tsx");
    expect(capture).toContain('className="att capw" data-native-back-overlay=""');
    expect(capture).toContain('className="att capw capw--light" data-native-back-overlay=""');
    // 관찰이 표식이 붙고 떨어지는 것을 본다.
    const bridge = read("../../components/native/staff-app-bridge.tsx");
    expect(bridge).toMatch(/attributeFilter: \[[^\]]*STAFF_APP_DARK_ATTR/);
    expect(bridge).toMatch(/sendStaffModal\(state\.open, \{[^\n]*dark: state\.dark/);
  });
});

describe("2분할 칸 안 시트 — 바깥 창에 넘기기", () => {
  const bridge = { postMessage: () => {} };

  it("맨 위 창은 top, 앱과 이어진 창 바로 안 칸은 pane, 그 밖은 null", async () => {
    const { staffModalRole } = await import("@/lib/staff-app");
    const top: Record<string, unknown> = { ReactNativeWebView: bridge };
    top.self = top;
    top.top = top;
    expect(staffModalRole(top as never)).toBe("top");

    const frame = { removeAttribute() {}, setAttribute() {} };
    const pane: Record<string, unknown> = { frameElement: frame, parent: top, top };
    pane.self = pane;
    expect(staffModalRole(pane as never)).toBe("pane");

    // 받을 앱이 없는 브라우저의 칸 · 맨 위 창 — 관찰을 붙이지 않는다.
    const plainTop: Record<string, unknown> = {};
    plainTop.self = plainTop;
    plainTop.top = plainTop;
    expect(staffModalRole(plainTop as never)).toBeNull();
    const plainPane: Record<string, unknown> = { frameElement: frame, parent: plainTop, top: plainTop };
    plainPane.self = plainPane;
    expect(staffModalRole(plainPane as never)).toBeNull();

    // 다른 출처 틀 — frameElement 를 읽다 던진다.
    const cross = {
      get frameElement(): never {
        throw new Error("cross-origin");
      },
      self: 1,
      top: 2,
    };
    expect(staffModalRole(cross as never)).toBeNull();
  });

  it("칸은 자기 iframe 요소에 표시를 달고 뗀다 · 맨 위 창의 판정 목록에 그 표시가 들어 있다", async () => {
    const { STAFF_APP_OVERLAY_SELECTOR, STAFF_APP_PANE_MODAL_ATTR, reportStaffPaneModal } = await import("@/lib/staff-app");
    const attrs = new Map<string, string>();
    const win = {
      frameElement: {
        removeAttribute: (name: string) => void attrs.delete(name),
        setAttribute: (name: string, value: string) => void attrs.set(name, value),
      },
    };
    expect(reportStaffPaneModal(true, win as never)).toBe(true);
    expect(attrs.get(STAFF_APP_PANE_MODAL_ATTR)).toBe("open");
    expect(reportStaffPaneModal(false, win as never)).toBe(true);
    expect(attrs.has(STAFF_APP_PANE_MODAL_ATTR)).toBe(false);
    expect(reportStaffPaneModal(true, { frameElement: null } as never)).toBe(false);
    expect(STAFF_APP_OVERLAY_SELECTOR).toContain(`iframe[${STAFF_APP_PANE_MODAL_ATTR}="open"]`);
  });
});

describe("새 직원 앱 안에서만 달라지는 것", () => {
  it("isStaffAppClient 는 기기 UA 로 본다 — 지금 Capacitor 앱 · 브라우저는 아니다", async () => {
    const { isStaffAppClient } = await import("@/lib/staff-app");
    expect(isStaffAppClient({ userAgent: "Mozilla/5.0 (iPhone) Mobile/15E148 FoldyStaff/0.1.0" })).toBe(true);
    expect(isStaffAppClient({ userAgent: "Mozilla/5.0 (iPhone) Mobile/15E148 StayOpsApp" })).toBe(false);
    expect(isStaffAppClient({ userAgent: "Mozilla/5.0 (iPhone) Mobile/15E148 Safari/604.1" })).toBe(false);
    expect(isStaffAppClient({})).toBe(false);
  });

  it("안내 닫음 — 브라우저는 원래 키 · sessionStorage, 앱은 사람 + 회사 키 · localStorage", async () => {
    const { staffPromptDismissSlot } = await import("@/lib/staff-app");
    const who = { organizationId: "o1", userId: "u1" };
    expect(staffPromptDismissSlot("k", false, who)).toEqual({ key: "k", storage: "session" });
    expect(staffPromptDismissSlot("k", true, who)).toEqual({ key: "k:u1:o1", storage: "local" });
    // 사람 · 회사가 바뀌면 다른 키 — 다시 뜬다.
    expect(staffPromptDismissSlot("k", true, { organizationId: "o2", userId: "u1" }).key).toBe("k:u1:o2");
    expect(staffPromptDismissSlot("k", true, { organizationId: "o1", userId: "u2" }).key).toBe("k:u2:o1");
    // 누구인지 모르면 넓게 적지 않는다.
    expect(staffPromptDismissSlot("k", true, {})).toEqual({ key: "k", storage: "session" });
  });

  it("서비스 워커 · 웹 푸시 · 급여 파일이 새 앱 판정을 거친다(보통 길은 그대로)", async () => {
    const { readFileSync } = await import("node:fs");
    const read = (file: string) => readFileSync(file, "utf8");
    const sw = read("src/components/pwa/service-worker-register.tsx");
    expect(sw).toMatch(/if \(isNativeApp\(\)\) \{\s+void removeServiceWorkerForApp\(\);\s+return;/);
    expect(sw).toMatch(/if \(isStaffAppClient\(\)\) \{\s+void removeServiceWorkerForStaffApp\(\);\s+return;/);
    expect(sw.indexOf("isStaffAppClient()) {")).toBeLessThan(sw.indexOf('register("/sw.js")'));
    expect(read("src/components/notifications/web-push-client.ts")).toContain("isNativeApp() || isStaffAppClient()) return null;");
    const files = read("src/components/mobile/payroll/payroll-files.tsx");
    expect(files.indexOf("if (isStaffAppClient()) return;")).toBeLessThan(files.indexOf("copy.fileSaved"));
    expect(files.indexOf("if (!win && isStaffAppClient()) return;")).toBeLessThan(files.indexOf("copy.fileBlocked"));
  });
});
