import { afterEach, expect, it, vi } from "vitest";
import { useDrawerDragClose as mountDrawer } from "@/components/shell/use-drawer-drag-close";

let unmount: (() => void) | undefined;
vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (setup: () => (() => void) | undefined) => {
    const previous = unmount;
    const cleanup = setup();
    unmount = () => { cleanup?.(); previous?.(); };
  },
}));
vi.mock("@/lib/haptics", () => ({ haptic: vi.fn() }));

afterEach(() => {
  unmount?.();
  unmount = undefined;
  vi.unstubAllGlobals();
});

function fixture(open = true, handle = false) {
  const root = new Map();
  const doc = Object.assign(new EventTarget(), {
    hidden: true,
    documentElement: { clientWidth: 320, setAttribute: root.set.bind(root), removeAttribute: root.delete.bind(root) },
  });
  const frames = new Map<number, () => void>();
  vi.stubGlobal("document", doc);
  const postMessage = vi.fn();
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    matchMedia: () => Object.assign(new EventTarget(), { matches: false }),
    webkit: { messageHandlers: { foldySwipeRate: { postMessage } } },
  }));
  vi.stubGlobal("Element", EventTarget);
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { frames.set(1, fn); return 1; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const css = new Map<string, string>();
  const timing = new Map<string, string>();
  const drawer = Object.assign(new EventTarget(), {
    closest: (selector: string) => handle && selector === "[data-reveal-handle]",
    setAttribute: vi.fn(), removeAttribute: vi.fn(),
    style: {
      setProperty: (key: string, value: string) => (key.startsWith("--release-") ? timing : css).set(key, value),
      removeProperty: (key: string) => (key.startsWith("--release-") ? timing : css).delete(key),
    },
    getBoundingClientRect: () => ({ width: 300, left: 0 }),
  });
  const page = { getBoundingClientRect: () => ({ left: open ? 300 : 0 }) };
  Object.assign(drawer, { querySelectorAll: () => [drawer], querySelector: () => page });
  const onClose = vi.fn();
  const onOpen = vi.fn();
  const ref = { current: drawer as unknown as HTMLElement };
  mountDrawer({ drawerRef: ref, revealRef: ref, open, onOpen, onClose });
  function touch(type: string, ...xs: number[]) {
    drawer.dispatchEvent(Object.assign(new Event(type), { touches: xs.map(clientX => ({ clientX, clientY: 0 })) }));
  }
  const state = { touch, css, timing, frames, onClose, onOpen, root, postMessage, drawer, page };
  if (!open) return state;
  touch("touchstart", 250);
  touch("touchmove", 230);
  touch("touchmove", 160);
  frames.get(1)?.();
  frames.clear();
  expect(Number(css.get("--menu-progress"))).toBeCloseTo(1 - 90 / 300);
  touch("touchmove", 80);
  return state;
}

it.each(["second", "resize", "touchcancel", "pagehide", "hidden", "unmount"])("메뉴 당김 중단 후 복구 — %s", reason => {
  const { touch, css, frames, onClose, root } = fixture();
  if (reason === "resize") {
    Object.assign(document.documentElement, { clientWidth: 640 });
    window.dispatchEvent(new Event("resize"));
    expect(css.size).toBe(0);
  }
  if (reason === "second") touch("touchstart", 80, 200);
  if (reason === "touchcancel") touch("touchcancel");
  if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
  if (reason === "hidden") document.dispatchEvent(new Event("visibilitychange"));
  if (reason === "unmount") unmount?.();
  touch("touchend");
  expect(onClose).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  expect(root.has("data-gesture")).toBe(false);
  expect(css.size).toBe(0);
});

it("한 손가락으로 충분히 밀면 한 번만 닫힌다", () => {
  const { touch, onClose } = fixture();
  touch("touchend");
  touch("touchend");
  expect(onClose).toHaveBeenCalledTimes(1);
});

it.each([true, false])("메뉴 손잡이에서만 열기 — 손잡이 %s", handle => {
  const { touch, frames, onOpen, css } = fixture(false, handle);
  touch("touchstart", 20);
  touch("touchmove", 40);
  touch("touchmove", 190);
  frames.get(1)?.();
  if (handle) expect(Number(css.get("--menu-progress"))).toBeCloseTo(170 / 300);
  else expect(css.size).toBe(0);
  touch("touchend");
  expect(onOpen).toHaveBeenCalledTimes(handle ? 1 : 0);
  expect(css.size).toBe(0);
});

it("첫 이동부터 다음 프레임을 기다리지 않고 전체 이동 거리를 반영한다", () => {
  const { touch, frames, onOpen, css } = fixture(false, true);
  touch("touchstart", 20);
  touch("touchmove", 195);
  expect(Number(css.get("--menu-progress"))).toBeCloseTo(175 / 300);
  expect(frames.size).toBe(0);
  touch("touchend");
  expect(onOpen).toHaveBeenCalledOnce();
});

it("첫 이동 한 번으로도 메뉴를 닫고 전환 취소 뒤 고주사율을 해제한다", () => {
  const { drawer, touch, postMessage, onClose } = fixture();
  touch("touchcancel");
  touch("touchstart", 250);
  touch("touchmove", 75);
  touch("touchend");
  expect(onClose).toHaveBeenCalledOnce();
  for (const type of ["transitionrun", "transitioncancel"]) {
    drawer.dispatchEvent(Object.assign(new Event(type), { propertyName: "transform" }));
  }
  expect(postMessage.mock.calls).toEqual([["start"], ["stop"], ["start"], ["stop"], ["start"], ["stop"]]);
});

it("짧은 터치 흔들림은 빠르게 움직여도 열지 않는다", () => {
  const { touch, onOpen } = fixture(false, true);
  touch("touchstart", 20);
  touch("touchmove", 30);
  touch("touchend");
  expect(onOpen).not.toHaveBeenCalled();
});

it("열리는 도중 다시 잡으면 보이는 위치에서 이어지며 취소 때 원래 상태로 돌아간다", () => {
  const { touch, css, onClose, page } = fixture();
  touch("touchcancel");
  page.getBoundingClientRect = () => ({ left: 219 });
  touch("touchstart", 250);
  page.getBoundingClientRect = () => ({ left: 260 });
  touch("touchmove", 228);
  expect(Number(css.get("--menu-progress"))).toBeCloseTo(197 / 300);
  touch("touchcancel");
  expect(css.size).toBe(0);
  expect(onClose).not.toHaveBeenCalled();
});

it("문턱을 넘은 뒤 반대로 튕기면 닫지 않는다", () => {
  const { touch, drawer, onClose } = fixture();
  touch("touchcancel");
  for (const [type, x, t] of [["touchstart", 250, 0], ["touchmove", 85, 40], ["touchmove", 120, 105], ["touchend", 0, 110]] as const) {
    const event = Object.defineProperty(new Event(type), "timeStamp", { value: t });
    drawer.dispatchEvent(Object.assign(event, { touches: x ? [{clientX: x, clientY: 0}] : [] }));
  }
  expect(onClose).not.toHaveBeenCalled();
});

it("열리는 중 보이는 60px만 끝까지 닫고 잠깐 멈춰도 다시 열리지 않는다", () => {
  const { touch, page, drawer, onClose } = fixture();
  touch("touchcancel");
  page.getBoundingClientRect = () => ({ left: 60 });
  touch("touchstart", 90);
  touch("touchmove", 30);
  const end = Object.defineProperty(new Event("touchend"), "timeStamp", { value: performance.now() + 200 });
  drawer.dispatchEvent(Object.assign(end, { touches: [] }));
  expect(onClose).toHaveBeenCalledOnce();
});

it("끌다가 멈추고 놓으면 정지 상태에서 시작하고 다음 탭에 곡선을 남기지 않는다", () => {
  const { drawer, timing, frames } = fixture();
  const end = Object.defineProperty(new Event("touchend"), "timeStamp", { value: performance.now() + 200 });
  drawer.dispatchEvent(Object.assign(end, { touches: [] }));
  expect(timing.get("--release-ease")).toBe("cubic-bezier(0.28, 0, 0.38, 1)");
  frames.get(1)?.();
  frames.get(1)?.();
  expect(timing.size).toBe(0);
});
