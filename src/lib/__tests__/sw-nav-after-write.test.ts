/**
 * 저장 직후 다시 열면 30초 동안 옛 화면이 보이던 문제(public/sw.js).
 *
 * SW 는 문서 이동에서 저장본을 먼저 그리고, 저장본이 30초(NAV_FRESH_MS) 안쪽이면 새로고침 신호도 보내지 않았다.
 * 그 사이 서버 액션(쓰기)이 있었는지는 보지 않았다. 판정 함수 `navCopyMode` 를 sw.js 에서 그대로 읽어 확인한다.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

type Mode = "wait-network" | "fresh" | "stale";

function loadSw() {
  const source = readFileSync(join(process.cwd(), "public/sw.js"), "utf8");
  const listeners: Record<string, unknown> = {};
  const context = vm.createContext({
    self: {
      addEventListener: (type: string, fn: unknown) => {
        listeners[type] = fn;
      },
      location: { origin: "https://app.example.test" },
      clients: { matchAll: async () => [] },
      skipWaiting: () => undefined,
      registration: {},
    },
    caches: { open: async () => ({}), keys: async () => [], delete: async () => true },
    URL,
    Headers,
    Response,
    AbortController,
    setTimeout,
    clearTimeout,
    console,
  });
  vm.runInContext(source, context);
  // 맨 위 const 는 context 속성이 아니라서 따로 읽는다.
  Object.assign(context, vm.runInContext("({ NAV_FRESH_MS, INPUT_WINDOW_MS })", context));
  return context as unknown as {
    navCopyMode?: (cachedAt: number, lastActionAt: number, now: number) => Mode;
    isServerActionRequest?: (req: { method: string; url: string; headers: Headers }) => boolean;
    userActionAt?: (actions: number[], inputs: number[], now: number) => number;
    isStorageUploadRequest?: (req: { method: string; url: string }) => boolean;
    isCacheableNavigation?: (url: URL) => boolean;
    isUserInputMessage?: (data: unknown, now: number) => boolean;
    NAV_FRESH_MS: number;
    INPUT_WINDOW_MS: number;
  };
}

const sw = loadSw();
const T = 1_000_000_000_000;

describe("sw.js 쓰기 뒤 문서 이동 판정 (navCopyMode)", () => {
  it("판정 함수가 있다", () => {
    expect(typeof sw.navCopyMode).toBe("function");
  });

  const mode = (cachedAt: number, lastActionAt: number, now: number) => sw.navCopyMode!(cachedAt, lastActionAt, now);

  it("저장본을 받은 뒤 액션이 있었고 30초 안이면 저장본을 그리지 않고 새 문서를 기다린다", () => {
    expect(mode(T, T + 5_000, T + 8_000)).toBe("wait-network");
  });

  it("문서 요청이 액션 도중(시작 뒤 10초 안)에 출발했으면 옛 데이터일 수 있어 기다린다", () => {
    expect(mode(T + 2_000, T, T + 6_000)).toBe("wait-network");
  });

  it("액션이 끝난 뒤(시작 10초 이후) 출발한 문서는 믿고 바로 그린다", () => {
    expect(mode(T + 12_000, T, T + 20_000)).toBe("fresh");
  });

  it("액션이 30초보다 오래전이면 예전처럼 저장본 + 새로고침 신호", () => {
    expect(mode(T, T + 1_000, T + 40_000)).toBe("stale");
  });

  it("액션이 없으면 예전과 같다 — 30초 안 fresh, 넘으면 stale", () => {
    expect(mode(T, 0, T + 10_000)).toBe("fresh");
    expect(mode(T, 0, T + 31_000)).toBe("stale");
  });

  it("시각 헤더 없는 예전 저장본(0)은 액션이 있으면 기다리고, 없으면 stale", () => {
    expect(mode(0, T, T + 1_000)).toBe("wait-network");
    expect(mode(0, 0, T)).toBe("stale");
  });
});

describe("sw.js 서버 액션 요청 알아보기 (isServerActionRequest)", () => {
  const req = (method: string, url: string, headers: Record<string, string> = {}) => ({
    method,
    url,
    headers: new Headers(headers),
  });

  it("같은 출처 POST + Next-Action 헤더만 액션으로 센다", () => {
    expect(sw.isServerActionRequest!(req("POST", "https://app.example.test/mobile", { "Next-Action": "abc" }))).toBe(true);
    expect(sw.isServerActionRequest!(req("POST", "https://app.example.test/mobile"))).toBe(false);
    expect(sw.isServerActionRequest!(req("GET", "https://app.example.test/mobile", { "Next-Action": "abc" }))).toBe(false);
    expect(sw.isServerActionRequest!(req("POST", "https://other.example.test/x", { "Next-Action": "abc" }))).toBe(false);
  });
});

describe("sw.js 사용자 조작 뒤 액션만 쓰기로 센다 (userActionAt)", () => {
  const at = (actions: number[], inputs: number[], now: number) => sw.userActionAt!(actions, inputs, now);

  it("판정 함수가 있다", () => {
    expect(typeof sw.userActionAt).toBe("function");
  });

  it("누르거나 입력한 뒤 창 안에 출발한 액션은 쓰기로 센다", () => {
    expect(at([T + 300], [T], T + 2_000)).toBe(T + 300);
  });

  it("조작 없이 저절로 도는 액션(배지 · 알림 읽기)은 세지 않는다", () => {
    expect(at([T, T + 30], [], T + 2_000)).toBe(0);
  });

  it("조작 뒤 창이 지나 출발한 액션(주기 읽기)은 세지 않는다", () => {
    expect(at([T + sw.INPUT_WINDOW_MS + 1], [T], T + sw.INPUT_WINDOW_MS + 2_000)).toBe(0);
  });

  it("조작보다 먼저 출발한 액션은 세지 않는다", () => {
    expect(at([T - 10], [T], T + 1_000)).toBe(0);
  });

  it("입력 신호가 액션보다 늦게 도착해도 같다 — 도착 순서가 아니라 시각으로 맞춘다", () => {
    // 목록에 들어간 순서와 상관없이: 액션이 먼저 적히고 입력이 나중에 적혀도 결과가 같다.
    expect(at([T + 200], [T + 5_000, T], T + 6_000)).toBe(T + 200);
  });

  it("30초가 지난 액션은 세지 않는다", () => {
    expect(at([T + 100], [T], T + 100 + sw.NAV_FRESH_MS)).toBe(0);
  });

  it("여러 개면 가장 늦은 쓰기를 고른다", () => {
    expect(at([T + 100, T + 400, T + 20_000], [T, T + 300], T + 21_000)).toBe(T + 400);
  });
});

describe("sw.js 입력 신호 받기 (isUserInputMessage)", () => {
  const ok = (data: unknown, now = T) => sw.isUserInputMessage!(data, now);

  it("시각만 담은 신호를 받는다", () => {
    expect(ok({ type: "sw-user-input", at: T - 100 })).toBe(true);
  });

  it("모양이 다르거나 시각이 엉뚱하면 버린다", () => {
    expect(ok(null)).toBe(false);
    expect(ok({ type: "sw-nav-fresh", at: T })).toBe(false);
    expect(ok({ type: "sw-user-input", at: "1" })).toBe(false);
    expect(ok({ type: "sw-user-input", at: Number.NaN })).toBe(false);
    expect(ok({ type: "sw-user-input", at: T + 120_000 })).toBe(false);
    expect(ok({ type: "sw-user-input", at: T - 120_000 })).toBe(false);
  });
});

describe("sw.js 사진 · 파일 올리기도 입력으로 친다 (isStorageUploadRequest)", () => {
  const up = (method: string, url: string) => sw.isStorageUploadRequest!({ method, url });

  it("저장소 올리기(POST · PUT)만 센다", () => {
    expect(up("POST", "https://proj.supabase.example.test/storage/v1/object/photos/a.jpg")).toBe(true);
    expect(up("PUT", "https://proj.supabase.example.test/storage/v1/object/upload/sign/photos/a.jpg?token=x")).toBe(true);
    expect(up("GET", "https://proj.supabase.example.test/storage/v1/object/photos/a.jpg")).toBe(false);
    expect(up("POST", "https://proj.supabase.example.test/rest/v1/tasks")).toBe(false);
    expect(up("POST", "not a url")).toBe(false);
  });

  it("여러 장을 차례로 올린 뒤 늦게 출발한 저장도 쓰기로 센다", () => {
    // 누르기 T → 올리기 T+8s, T+16s → 저장 T+22s: 마지막 올리기 뒤 창 안이라 센다.
    expect(sw.userActionAt!([T + 22_000], [T, T + 8_000, T + 16_000], T + 23_000)).toBe(T + 22_000);
  });
});

describe("sw.js 검토 뒤 보강", () => {
  const up = (method: string, url: string) => sw.isStorageUploadRequest!({ method, url });
  const base = "https://abc.supabase.co/storage/v1/object";

  it("서명 주소 만들기 · 목록 · 옮기기 · 복사는 올리기가 아니다", () => {
    expect(up("POST", `${base}/sign/photos/a.jpg`)).toBe(false);
    expect(up("POST", `${base}/list/photos`)).toBe(false);
    expect(up("POST", `${base}/move`)).toBe(false);
    expect(up("POST", `${base}/copy`)).toBe(false);
  });

  it("서명된 올리기 주소(upload/sign)는 올리기다", () => {
    expect(up("PUT", `${base}/upload/sign/photos/a.jpg?token=x`)).toBe(true);
    expect(up("POST", `${base}/photos/a.jpg`)).toBe(true);
  });

  it("시계가 뒤로 가서 미래 시각이 된 액션은 세지 않는다", () => {
    expect(sw.userActionAt!([T + 60_000], [T + 59_000], T)).toBe(0);
  });

  it("SW 내부 기록 주소(/__sw/…)는 화면 저장본으로 내주지 않는다", () => {
    expect(sw.isCacheableNavigation!(new URL("https://app.example.test/__sw/activity"))).toBe(false);
    expect(sw.isCacheableNavigation!(new URL("https://app.example.test/admin"))).toBe(true);
  });
});
