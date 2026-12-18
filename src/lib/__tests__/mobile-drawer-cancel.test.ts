import { afterEach, expect, it, vi } from "vitest";
import { useDrawerDragClose as mountDrawer } from "@/components/shell/use-drawer-drag-close";

let unmount: (() => void) | undefined;
vi.mock("react", () => ({
  useRef: (current: unknown) => ({ current }),
  useEffect: (setup: () => (() => void) | undefined) => { unmount = setup(); },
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
    documentElement: { setAttribute: root.set.bind(root), removeAttribute: root.delete.bind(root) },
  });
  const frames = new Map<number, () => void>();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("Element", EventTarget);
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { frames.set(1, fn); return 1; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const css = new Map<string, string>();
  const drawer = Object.assign(new EventTarget(), {
    closest: (selector: string) => handle && selector === "[data-reveal-handle]",
    setAttribute: vi.fn(), removeAttribute: vi.fn(),
    style: { setProperty: css.set.bind(css), removeProperty: css.delete.bind(css) },
    getBoundingClientRect: () => ({ width: 300 }),
  });
  const onClose = vi.fn();
  const onOpen = vi.fn();
  const ref = { current: drawer as unknown as HTMLElement };
  mountDrawer({ drawerRef: ref, revealRef: ref, open, onOpen, onClose });
  function touch(type: string, ...xs: number[]) {
    drawer.dispatchEvent(Object.assign(new Event(type), { touches: xs.map(clientX => ({ clientX, clientY: 0 })) }));
  }
  const state = { touch, css, frames, onClose, onOpen, root };
  if (!open) return state;
  touch("touchstart", 250);
  touch("touchmove", 230);
  touch("touchmove", 160);
  frames.get(1)?.();
  frames.clear();
  expect(Number(css.get("--menu-progress"))).toBeCloseTo(1 - 70 / 300);
  touch("touchmove", 80);
  return state;
}

it.each(["second", "touchcancel", "pagehide", "hidden", "unmount"])("메뉴 당김 중단 후 복구 — %s", reason => {
  const { touch, css, frames, onClose, root } = fixture();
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
  expect(css.get("--menu-progress")).toBe(handle ? "0.5" : undefined);
  touch("touchend");
  expect(onOpen).toHaveBeenCalledTimes(handle ? 1 : 0);
  expect(css.size).toBe(0);
});
