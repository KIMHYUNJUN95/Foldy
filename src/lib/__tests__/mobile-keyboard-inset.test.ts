import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KeyboardInsetSync } from "@/components/pwa/keyboard-inset-sync";

const hook = vi.hoisted(() => ({ cleanup: () => {} }));
vi.mock("react", () => ({
  useEffect: (setup: () => () => void) => {
    hook.cleanup = setup();
  },
}));

function style() {
  const values = new Map<string, string>();
  return {
    setProperty: (key: string, value: string) => values.set(key, value),
    getPropertyValue: (key: string) => values.get(key) ?? "",
    removeProperty: (key: string) => values.delete(key),
  };
}
const viewport = Object.assign(new EventTarget(), { height: 800, offsetTop: 0, scale: 1 });
const root = { style: style(), hasAttribute: (key: string) => key === "data-pane" && mode === "pane" };
const shell = {
  scrollTop: 0,
  clientHeight: 800,
  scrollHeight: 900,
  getBoundingClientRect: () => ({ top: 0, bottom: 800 }),
};
const column = { style: style(), getBoundingClientRect: () => ({ bottom: 700 }) };
const foot = { scrollTop: 0, getBoundingClientRect: () => ({ top: 300, bottom: 500 }) };
let mode = "normal";
const field = {
  matches: () => true,
  getBoundingClientRect: () => ({ top: 640 - shell.scrollTop, bottom: 700 - shell.scrollTop }),
  closest: (selector: string) => {
    if (mode === "auth") return selector.split(", ").includes(".authw") ? {} : null;
    if (selector === "[data-shell-scroll]") return shell;
    if (selector === "[data-shell-column]") return column;
    if (mode === "sheet" && selector.includes("[data-sheet]")) return {};
    if (mode === "guest" && selector === ".gm-mfoot .gm-composer--phone") return foot;
    return null;
  },
};
const doc = Object.assign(new EventTarget(), {
  documentElement: root,
  activeElement: field as typeof field | null,
});
function resize(height: number) {
  viewport.height = height;
  viewport.dispatchEvent(new Event("resize"));
  vi.advanceTimersByTime(150);
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("window", Object.assign(new EventTarget(), { document: doc, visualViewport: viewport, innerHeight: 800 }));
  vi.stubGlobal("document", doc);
  Object.assign(viewport, { height: 800, offsetTop: 0, scale: 1 });
  mode = "normal";
  doc.activeElement = field;
  shell.scrollTop = foot.scrollTop = 0;
  shell.scrollHeight = 900;
  KeyboardInsetSync();
});
afterEach(() => {
  hook.cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
it("늦게 열린 키보드에 가려진 만큼만 이동하고 닫으면 추가 공간을 없앤다", () => {
  resize(800);
  expect(shell.scrollTop).toBe(0);
  resize(500);
  expect(shell.scrollTop).toBe(208);
  expect(column.style.getPropertyValue("padding-bottom")).toBe("108px");
  resize(800);
  expect(column.style.getPropertyValue("padding-bottom")).toBe("");
});
it("화면 이동량을 반영하고 손가락 확대를 키보드로 세지 않는다", () => {
  viewport.offsetTop = 80;
  resize(500);
  expect(shell.scrollTop).toBe(128);
  viewport.scale = 2;
  resize(400);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("0px");
  expect(column.style.getPropertyValue("padding-bottom")).toBe("");
});
it("시트 내부에서는 셸을 움직이지 않는다", () => {
  mode = "sheet";
  resize(500);
  expect(shell.scrollTop).toBe(0);
});
it("답장 칸은 셸 대신 해당 영역만 움직인다", () => {
  mode = "guest";
  resize(500);
  expect(foot.scrollTop).toBe(208);
  expect(shell.scrollTop).toBe(0);
});
it("초점을 잃으면 남은 여백이 사라진다", () => {
  resize(500);
  doc.activeElement = null;
  doc.dispatchEvent(new Event("focusout"));
  vi.advanceTimersByTime(150);
  expect(column.style.getPropertyValue("padding-bottom")).toBe("");
});
it("스크롤이 없던 짧은 폼의 끝에도 이동 공간이 생긴다", () => {
  vi.stubGlobal("getComputedStyle", () => ({ paddingBottom: "40px" }));
  shell.scrollHeight = 800;
  resize(500);
  expect(column.style.getPropertyValue("padding-bottom")).toBe("268px");
});

it("짧은 폼에서 이미 보이는 칸에는 여백을 더하지 않는다", () => {
  vi.stubGlobal("getComputedStyle", () => ({ paddingBottom: "40px" }));
  shell.scrollHeight = 800;
  resize(740);
  expect(column.style.getPropertyValue("padding-bottom")).toBe("");
});
function mountPane(crossOrigin = false) {
  hook.cleanup();
  mode = "pane";
  const parentViewport = Object.assign(new EventTarget(), { height: 900, offsetTop: 0, scale: 1 });
  const parentWindow = Object.assign(new EventTarget(), { document: { documentElement: { style: style() } }, innerHeight: 900, visualViewport: parentViewport });
  Object.assign(window, {
    parent: parentWindow,
    frameElement: crossOrigin ? null : { getBoundingClientRect: () => ({ top: 120, bottom: 920, height: 800 }) },
  });
  KeyboardInsetSync();
  return parentViewport;
}
it("같은 출처의 상세 칸은 부모의 보이는 영역을 칸 좌표로 바꾼다", () => {
  const parentViewport = mountPane();
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("0px");
  Object.assign(parentViewport, { height: 600, offsetTop: 40 });
  parentViewport.dispatchEvent(new Event("resize"));
  vi.advanceTimersByTime(150);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("280px");
  expect(root.style.getPropertyValue("--keyboard-viewport-height")).toBe("520px");
  expect(shell.scrollTop).toBe(188);
  parentViewport.scale = 2;
  parentViewport.dispatchEvent(new Event("scroll"));
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("0px");
  hook.cleanup();
  parentViewport.dispatchEvent(new Event("resize"));
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("");
});
it("부모에 접근할 수 없으면 현재 칸의 화면 높이만 사용한다", () => {
  const parentViewport = mountPane(true);
  parentViewport.height = 300;
  parentViewport.dispatchEvent(new Event("resize"));
  resize(500);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("300px");
});
it("화면이 위로 밀려 하단 여백이 없어도 상단에 가린 칸을 보인다", () => {
  shell.scrollTop = 500;
  viewport.offsetTop = 300;
  resize(500);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("0px");
  expect(root.style.getPropertyValue("--keyboard-viewport-height")).toBe("500px");
  expect(shell.scrollTop).toBe(332);
});
it("키보드를 연 뒤 확대해도 실제 키보드만큼의 여백은 남긴다", () => {
  resize(500);
  viewport.scale = 2;
  resize(250);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("300px");
});
it("스크롤은 기존 예약을 늦추거나 다음 이동을 강제하지 않는다", () => {
  viewport.height = 500;
  viewport.dispatchEvent(new Event("resize"));
  vi.advanceTimersByTime(100);
  viewport.offsetTop = 40;
  viewport.dispatchEvent(new Event("scroll"));
  vi.advanceTimersByTime(30);
  expect(shell.scrollTop).toBe(168);
  shell.scrollTop = 0;
  viewport.offsetTop = 50;
  viewport.dispatchEvent(new Event("scroll"));
  vi.advanceTimersByTime(200);
  expect(shell.scrollTop).toBe(0);
  expect(root.style.getPropertyValue("--keyboard-inset")).toBe("250px");
});

it("로그인 입력칸은 문서에서 가린 만큼만 이동한다", () => {
  mode = "auth";
  const scrollBy = vi.fn();
  Object.assign(window, { scrollBy });
  resize(740);
  expect(scrollBy).not.toHaveBeenCalled();
  resize(500);
  expect(scrollBy).toHaveBeenCalledWith(0, 208);
  expect(shell.scrollTop).toBe(0);
});
