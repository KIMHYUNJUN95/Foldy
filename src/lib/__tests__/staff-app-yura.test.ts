// 직원 앱 네이티브 화면 위의 유라(23a §7-29) — 웹 → 앱 신호 모양 · 바뀔 때만 보내기 · 「오늘은 숨기기」가 웹 화면끼리 갈라지지 않기.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  STAFF_APP_YURA_OPEN_EVENT,
  STAFF_APP_YURA_SHOW_EVENT,
  parseStaffWebMessage,
} from "@/lib/app-api/contract/web-bridge";
import { resetStaffSignalMemoryForTest, sendStaffYura, staffYuraPanel, staffYuraState, staffYuraVisible } from "@/lib/staff-app";

function fakeWindow() {
  const postMessage = vi.fn();
  const win: Record<string, unknown> = { ReactNativeWebView: { postMessage } };
  win.self = win;
  win.top = win;
  return { win, postMessage };
}

describe("유라 신호 — 계약", () => {
  it("보임 · 오늘 숨김 · (있으면) 기다리는 손님 표정만 받는다", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":true,"hidden":false}')).toEqual({ v: 1, type: "yura", visible: true, hidden: false });
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":true,"hidden":true,"alert":true}')).toEqual({
      v: 1,
      type: "yura",
      visible: true,
      hidden: true,
      alert: true,
    });
  });

  it("모양이 틀리면 버린다 · 더 실린 값(건수 · 이름)은 앱에 넘기지 않는다", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":"yes","hidden":false}')).toBeNull();
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":true}')).toBeNull();
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":true,"hidden":false,"alert":1}')).toBeNull();
    expect(parseStaffWebMessage('{"v":1,"type":"yura","visible":true,"hidden":false,"awaiting":3,"guest":"Kim"}')).toEqual({
      v: 1,
      type: "yura",
      visible: true,
      hidden: false,
    });
  });

  it("자리 신호는 두 자리만", () => {
    expect(parseStaffWebMessage('{"v":1,"type":"yura-spot","spot":"corner"}')).toEqual({ v: 1, type: "yura-spot", spot: "corner" });
    expect(parseStaffWebMessage('{"v":1,"type":"yura-spot","spot":"left"}')).toEqual({ v: 1, type: "yura-spot", spot: "left" });
    expect(parseStaffWebMessage('{"v":1,"type":"yura-spot","spot":"top"}')).toBeNull();
  });

  it("앱 → 웹 사건 이름은 계약에 한 번만 적는다", () => {
    expect(STAFF_APP_YURA_OPEN_EVENT).toBe("foldy:yura-open");
    expect(STAFF_APP_YURA_SHOW_EVENT).toBe("foldy:yura-show");
  });
});

describe("유라 신호 — 보내기", () => {
  beforeEach(() => resetStaffSignalMemoryForTest());

  it("바뀔 때만 보내고, force 면 같은 값도 보낸다", () => {
    const { win, postMessage } = fakeWindow();
    expect(sendStaffYura({ visible: true, hidden: false, alert: false }, { win })).toBe(true);
    expect(sendStaffYura({ visible: true, hidden: false, alert: false }, { win })).toBe(false);
    expect(sendStaffYura({ visible: true, hidden: false, alert: true }, { win })).toBe(true);
    expect(sendStaffYura({ visible: true, hidden: false, alert: true }, { win, force: true })).toBe(true);
    expect(postMessage.mock.calls.map(([raw]) => JSON.parse(raw as string))).toEqual([
      { v: 1, type: "yura", visible: true, hidden: false },
      { v: 1, type: "yura", visible: true, hidden: false, alert: true },
      { v: 1, type: "yura", visible: true, hidden: false, alert: true },
    ]);
  });

  it("안 보이는 사람은 표정 · 숨김을 싣지 않는다(알 수 있는 것이 없게)", () => {
    const { win, postMessage } = fakeWindow();
    sendStaffYura({ visible: false, hidden: true, alert: true }, { win });
    expect(JSON.parse(postMessage.mock.calls[0][0] as string)).toEqual({ v: 1, type: "yura", visible: false, hidden: false });
  });

  it("받을 앱이 없으면 보내지 않고 기억하지도 않는다", () => {
    expect(sendStaffYura({ visible: true, hidden: false, alert: false }, { win: {} })).toBe(false);
    const { win } = fakeWindow();
    expect(sendStaffYura({ visible: true, hidden: false, alert: false }, { win })).toBe(true);
  });
});

describe("오늘은 숨기기 — 다른 웹 화면이 바꾼 값을 다시 읽는다", () => {
  const listeners: Record<string, Array<(event?: unknown) => void>> = {};
  const storage = new Map<string, string>();
  let visibility = "visible";

  beforeEach(() => {
    vi.resetModules();
    storage.clear();
    for (const key of Object.keys(listeners)) delete listeners[key];
    visibility = "visible";
    const add = (type: string, fn: (event?: unknown) => void) => {
      (listeners[type] ??= []).push(fn);
    };
    vi.stubGlobal("document", {
      addEventListener: add,
      get visibilityState() {
        return visibility;
      },
    });
    vi.stubGlobal("window", {
      addEventListener: add,
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: (key: string, value: string) => void storage.set(key, value),
      },
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("화면으로 돌아오면(visibilitychange) 저장된 값을 다시 읽는다 — 숨김 · 되돌리기 둘 다", async () => {
    const store = await import("@/components/ai/yura-float-store");
    const { yuraPrefsKey } = await import("@/components/ai/yura-float-model");
    const key = yuraPrefsKey("u1", "mobile");
    store.initYuraFloatPrefs("u1", "mobile");
    expect(store.readYuraFloatPrefs().hidden).toBe(false);

    // 다른 웹 화면(같은 저장소)이 숨겼다.
    storage.set(key, JSON.stringify({ freq: "important", hiddenUntil: Date.now() + 60_000 }));
    listeners.visibilitychange?.forEach((fn) => fn());
    expect(store.readYuraFloatPrefs().hidden).toBe(true);

    storage.set(key, JSON.stringify({ freq: "important", hiddenUntil: 0 }));
    listeners.visibilitychange?.forEach((fn) => fn());
    expect(store.readYuraFloatPrefs().hidden).toBe(false);
  });

  it("storage 사건(같은 키)으로도 다시 읽고, 다른 키는 무시한다", async () => {
    const store = await import("@/components/ai/yura-float-store");
    const { yuraPrefsKey } = await import("@/components/ai/yura-float-model");
    const key = yuraPrefsKey("u1", "mobile");
    store.initYuraFloatPrefs("u1", "mobile");
    storage.set(key, JSON.stringify({ freq: "never", hiddenUntil: Date.now() + 60_000 }));
    listeners.storage?.forEach((fn) => fn({ key: "other" }));
    expect(store.readYuraFloatPrefs().hidden).toBe(false);
    listeners.storage?.forEach((fn) => fn({ key }));
    expect(store.readYuraFloatPrefs()).toMatchObject({ hidden: true, freq: "never" });
  });
});

describe("동반 화면 — 유라 창은 같이 쓰고, 떠 있는 유라는 그리지 않는다", () => {
  const read = (path: string) => readFileSync(path, "utf8");

  it("창은 yura-float-layer 의 것을 그대로 쓴다", () => {
    const layer = read("src/components/ai/yura-float-layer.tsx");
    const companion = read("src/components/ai/yura-float-companion.tsx");
    expect(layer).toMatch(/export function YuraFloatPanelSheet/);
    expect(companion).toMatch(/YuraFloatPanelSheet/);
    // 동반 화면은 떠 있는 유라 본체 · 진입을 붙이지 않는다(네이티브 유라와 둘이 겹치지 않게).
    expect(companion).not.toMatch(/<YuraFloatLayer|<YuraFloat\b/);
    expect(read("src/app/mobile/app-companion/page.tsx")).toMatch(/<YuraFloatCompanion/);
  });
});

describe("동반 화면의 유라 — 무엇을 언제 보내고 언제 판을 여나", () => {
  const shown = { visible: true, awaiting: 0 };
  const base = { enabled: true, canView: true, settled: true, snapshot: shown, hidden: false };

  it("직원 앱이 아니면 보내지 않는다", () => {
    expect(staffYuraState({ ...base, enabled: false })).toBeNull();
    expect(staffYuraVisible({ ...base, enabled: false })).toBe(false);
  });

  it("권한이 없으면(세션 거름) 서버 한 장을 기다리지 않고 「안 보임」을 보낸다", () => {
    expect(staffYuraState({ ...base, canView: false, snapshot: null, settled: false })).toEqual({ visible: false, hidden: false, alert: false });
    expect(staffYuraVisible({ ...base, canView: false })).toBe(false);
  });

  it("값을 알기 전(한 장 없음 · 마지막 조회 실패)에는 아무것도 보내지 않는다 — 새로 읽힐 때 유라가 깜빡이지 않게", () => {
    expect(staffYuraState({ ...base, snapshot: null, settled: false })).toBeNull();
    expect(staffYuraState({ ...base, snapshot: { visible: false, awaiting: 0 }, settled: false })).toBeNull();
    expect(staffYuraState({ ...base, settled: false })).toBeNull();
  });

  it("서버가 제대로 답한 숨김(AI 꺼짐 · 권한 회수)은 보낸다", () => {
    expect(staffYuraState({ ...base, snapshot: { visible: false, awaiting: 4 } })).toEqual({ visible: false, hidden: false, alert: false });
  });

  it("보이는 사람 — 오늘 숨김 · 기다리는 손님 표정을 싣는다", () => {
    expect(staffYuraState(base)).toEqual({ visible: true, hidden: false, alert: false });
    expect(staffYuraState({ ...base, hidden: true, snapshot: { visible: true, awaiting: 2 } })).toEqual({ visible: true, hidden: true, alert: true });
  });

  it("판은 보이는 사람이 숨기지 않았을 때만 — 아니면 열어 달라던 것도 비운다(나중에 갑자기 열리지 않게)", () => {
    const panel = { moved: true, left: false };
    expect(staffYuraPanel(panel, { visible: true, hidden: false })).toBe(panel);
    expect(staffYuraPanel(panel, { visible: false, hidden: false })).toBeNull();
    expect(staffYuraPanel(panel, { visible: true, hidden: true })).toBeNull();
    expect(staffYuraPanel(null, { visible: true, hidden: false })).toBeNull();
  });

  it("컴패니언은 이 판정들로만 보내고 그린다 — 깨어날 때는 다시 읽은 값으로 한 번만", () => {
    const source = readFileSync("src/components/ai/yura-float-companion.tsx", "utf8");
    expect(source).toMatch(/staffYuraState\(/);
    expect(source).toMatch(/staffYuraVisible\(/);
    expect(source).toMatch(/staffYuraPanel\(/);
    expect(source.match(/sendStaffYura\(/g)).toHaveLength(1);
    expect(source).not.toMatch(/Boolean\(snapshot\?\.visible\)/);
  });
});
