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

function fixture() {
  const root = new Map();
  const doc = Object.assign(new EventTarget(), {
    hidden: true,
    documentElement: { setAttribute: root.set.bind(root), removeAttribute: root.delete.bind(root) },
  });
  const frames = new Map<number, () => void>();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("Element", class {});
  vi.stubGlobal("requestAnimationFrame", (fn: () => void) => { frames.set(1, fn); return 1; });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
  const drawer = Object.assign(new EventTarget(), {
    style: { transform: "translate3d(0, 0, 0)", transition: "transform 300ms" },
    getBoundingClientRect: () => ({ width: 300 }),
  });
  const onClose = vi.fn();
  mountDrawer({ drawerRef: { current: drawer as unknown as HTMLElement }, open: true, onClose });
  function touch(type: string, ...xs: number[]) {
    drawer.dispatchEvent(Object.assign(new Event(type), { touches: xs.map(clientX => ({ clientX, clientY: 0 })) }));
  }
  touch("touchstart", 250);
  touch("touchmove", 230);
  touch("touchmove", 160);
  frames.get(1)?.();
  frames.clear();
  expect(drawer.style.transform).toContain("-70px");
  touch("touchmove", 80);
  return { touch, drawer, frames, onClose, root };
}

it.each(["second", "touchcancel", "pagehide", "hidden", "unmount"])("메뉴 당김 중단 후 복구 — %s", reason => {
  const { touch, drawer, frames, onClose, root } = fixture();
  if (reason === "second") touch("touchstart", 80, 200);
  if (reason === "touchcancel") touch("touchcancel");
  if (reason === "pagehide") window.dispatchEvent(new Event("pagehide"));
  if (reason === "hidden") document.dispatchEvent(new Event("visibilitychange"));
  if (reason === "unmount") unmount?.();
  touch("touchend");
  expect(onClose).not.toHaveBeenCalled();
  expect(frames.size).toBe(0);
  expect(root.has("data-gesture")).toBe(false);
  expect(drawer.style).toEqual({ transform: "translate3d(0, 0, 0)", transition: "transform 300ms" });
});

it("한 손가락으로 충분히 밀면 한 번만 닫힌다", () => {
  const { touch, onClose } = fixture();
  touch("touchend");
  touch("touchend");
  expect(onClose).toHaveBeenCalledTimes(1);
});
