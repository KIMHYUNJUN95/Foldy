import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 24 「이른 출근 막기」 — 실제 훅을 react-dom + act 로 돌려 시간이 흐를 때의 동작을 본다
 * (jsdom 없음 — transport-detail-reload 시험과 같은 방식).
 */
const h = vi.hoisted(() => ({ lookup: vi.fn(), pending: false, refresh: vi.fn() }));
const router = { push: () => {}, refresh: h.refresh, replace: () => {} };
vi.mock("next/navigation", () => ({ usePathname: () => "/", useRouter: () => router, useSearchParams: () => new URLSearchParams() }));
vi.mock("react-dom", async (original) => {
  const actual = await original<typeof import("react-dom")>();
  return { ...actual, useFormStatus: () => ({ pending: h.pending }) };
});
vi.mock("@/components/providers/session-provider", () => ({ useSession: () => ({ orgClock: null, session: null }) }));
vi.mock("@/app/mobile/attendance/actions", () => ({ getCorrectionStartReference: h.lookup }));
vi.mock("@/app/admin/attendance/actions", () => ({}));
vi.mock("@/app/admin/attendance/roster/actions", () => ({}));

import { CorrectionDiff, correctionApproveError } from "@/components/admin/attendance/attendance-queue-client";
import { EarlyClockInSettings } from "@/components/admin/settings/early-clock-in-settings";
import { dismissGoesHome } from "@/components/attendance/attendance-capture";
import { clockInGateView, shouldRefreshGate, type ClockInGate, type ClockInGateView } from "@/components/attendance/clock-in-gate";
import { ClockInGateBody, ClockInGatePanel, useServerNow } from "@/components/attendance/clock-in-gate-panel";
import { EarlyStartNote, useCorrectionStart } from "@/components/attendance/early-start-note";
import { getDictionary } from "@/lib/i18n";

const ko = getDictionary("ko");
const at = (iso: string) => Date.parse(`${iso}+09:00`);

const doc = Object.assign(new EventTarget(), { activeElement: null, body: {}, nodeType: 9, visibilityState: "visible" });
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, document: doc }));
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  h.refresh.mockReset();
  h.lookup.mockReset();
  h.pending = false;
  doc.visibilityState = "visible";
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(node: ReactNode) {
  const { createRoot } = await import("react-dom/client");
  const noop = () => {};
  const root = createRoot({ addEventListener: noop, nodeName: "DIV", nodeType: 1, ownerDocument: doc, removeEventListener: noop, tagName: "DIV" } as unknown as Element);
  await act(async () => root.render(node));
  return { render: (next: ReactNode) => act(async () => root.render(next)), unmount: () => act(async () => root.unmount()) };
}
const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));
const show = (state: "visible" | "hidden") =>
  act(async () => {
    doc.visibilityState = state;
    doc.dispatchEvent(new Event("visibilitychange"));
  });

describe("출근 버튼 잠금 — 시간이 흐를 때", () => {
  /** 09:00 시작 · 08:59 열림. 날마다 다른 날짜를 써서 앞 시험의 시계가 섞이지 않게 한다. */
  const gate = (day: string, hms: string, over: Partial<ClockInGate> = {}): ClockInGate => ({
    date: day, firstShift: null, graceMinutes: 0, nowIso: new Date(at(`${day}T${hms}`)).toISOString(), openMinutes: 1,
    opensAtIso: new Date(at(`${day}T08:59:00`)).toISOString(), source: "application", startMinutes: 540, ...over,
  });
  let view: ClockInGateView;
  let first: ClockInGateView | null = null;
  function Probe({ g }: { g: ClockInGate }) {
    view = clockInGateView(g, useServerNow(g));
    first ??= view;
    return null;
  }
  const start = async (g: ClockInGate) => {
    first = null;
    const root = await mount(<Probe g={g} />);
    await pass(1);
    return root;
  };

  it("옛 화면이 다시 붙어도 첫 그림부터 흐른 시간을 센다(휴대폰 시계가 틀려도)", async () => {
    vi.setSystemTime(at("2026-12-01T03:00:00"));
    const g = gate("2026-12-01", "08:47:00");
    await (await start(g)).unmount();
    await pass(10 * 60_000);
    const again = await start(g);
    expect(first).toMatchObject({ left: { minutes: 2 }, phase: "locked" });
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await again.unmount();
  });

  it("새 화면을 받은 뒤 더 옛 화면이 복원돼도 옛 시각을 지금으로 여기지 않는다", async () => {
    vi.setSystemTime(at("2026-12-02T08:40:00"));
    const old = gate("2026-12-02", "08:40:00");
    await (await start(old)).unmount();
    await pass(10 * 60_000);
    await (await start(gate("2026-12-02", "08:50:00"))).unmount();
    await pass(5 * 60_000);
    const again = await start(old);
    expect(first).toMatchObject({ left: { minutes: 4 }, phase: "locked" });
    await again.unmount();
  });

  it("서버보다 먼저 열리지 않고 새로고침 없이 열린다", async () => {
    vi.setSystemTime(at("2026-12-03T12:00:00"));
    const root = await start(gate("2026-12-03", "08:58:00"));
    await pass(59_900);
    expect(view.phase).toBe("locked");
    await pass(200);
    expect(view.phase).toBe("open");
    await root.unmount();
  });

  it("날이 끝나면 중립이 되고, 새로고침이 실패하면 다시 보일 때 또 받는다", async () => {
    vi.setSystemTime(at("2026-12-04T23:59:30"));
    const root = await start(gate("2026-12-04", "23:59:30"));
    expect(view).toMatchObject({ phase: "open" });
    await pass(31_000);
    expect(view).toEqual({ phase: "expired" });
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await show("hidden");
    await show("visible");
    expect(h.refresh).toHaveBeenCalledTimes(2);
    // 계속 켜 두어도 스스로 다시 받는다.
    await pass(61_000);
    expect(h.refresh).toHaveBeenCalledTimes(3);
    await root.unmount();
  });

  it("잠긴 채 켜 두면 몇 분마다 받고, 숨겨진 동안에는 받지 않는다", async () => {
    vi.setSystemTime(at("2026-12-05T08:00:00"));
    const root = await start(gate("2026-12-05", "08:00:00"));
    await pass(2 * 60_000);
    expect(h.refresh).not.toHaveBeenCalled();
    await pass(8 * 60_000);
    expect(h.refresh.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(h.refresh.mock.calls.length).toBeLessThanOrEqual(4);
    await show("hidden");
    h.refresh.mockReset();
    await pass(20 * 60_000);
    expect(h.refresh).not.toHaveBeenCalled();
    await root.unmount();
  });

  it("복귀 새로고침은 받은 지 30초가 지났을 때만", async () => {
    vi.setSystemTime(at("2026-12-06T08:00:00"));
    const root = await start(gate("2026-12-06", "08:00:00"));
    await pass(10_000);
    await show("hidden");
    await show("visible");
    expect(h.refresh).not.toHaveBeenCalled();
    await show("hidden");
    await pass(25_000);
    await show("visible");
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await root.unmount();
  });

  it("덮어 둔 사이 여는 시각이 지났으면 30초 안이어도 바로 받는다", async () => {
    vi.setSystemTime(at("2026-12-07T08:58:50"));
    const root = await start(gate("2026-12-07", "08:58:50"));
    await show("hidden");
    await pass(15_000);
    await show("visible");
    expect(view.phase).toBe("open");
    expect(h.refresh).toHaveBeenCalledTimes(1);
    await root.unmount();
  });
});

describe("같은 날 두 번째 출근", () => {
  const firstShift = { lateMinutes: 12, sessionId: "s", source: "application", startMinutes: 540 } as const;
  const g = (hms: string, over: Partial<ClockInGate> = {}): ClockInGate => ({
    date: "2026-12-08", firstShift, graceMinutes: 0, nowIso: new Date(at(`2026-12-08T${hms}`)).toISOString(), openMinutes: 1,
    opensAtIso: new Date(at("2026-12-08T08:59:00")).toISOString(), source: "application", startMinutes: 540, ...over,
  });
  const draw = (gate: ClockInGate) => {
    vi.setSystemTime(Date.parse(gate.nowIso));
    return renderToStaticMarkup(<ClockInGatePanel gate={gate} copy={ko.attendance} idleRing={<i>ring</i>} />);
  };

  it("여는 시각 전이든 한참 뒤든 출근 버튼만 있고 잠금 · 늦음 · 기준 안내가 없다", () => {
    for (const hms of ["07:30:00", "08:58:30", "13:00:00"]) {
      const html = draw(g(hms));
      expect(html).toContain("/mobile/attendance/capture");
      expect(html).toContain("<i>ring</i>");
      expect(html).not.toContain("cgate__lock");
      expect(html).not.toContain("cgate__note");
    }
    // 첫 근무가 없으면 그대로 잠긴다.
    expect(draw(g("07:30:00", { firstShift: null }))).toContain("cgate__lock");
  });

  it("잠겨 있지 않으니 기준을 몇 분마다 다시 받지 않고, 날이 끝나면 받는다", () => {
    expect(shouldRefreshGate(g("07:30:00"), at("2026-12-08T07:40:00"), Infinity, false)).toBe(false);
    expect(shouldRefreshGate(g("07:30:00", { firstShift: null }), at("2026-12-08T07:40:00"), Infinity, false)).toBe(true);
    expect(shouldRefreshGate(g("07:30:00"), at("2026-12-09T00:00:01"), Infinity, false)).toBe(true);
  });
});

describe("날이 끝난 화면", () => {
  it("늦음 · 출근 링크가 없고 다시 확인 버튼이 있다", () => {
    const g = { date: "2026-12-01", firstShift: null, graceMinutes: 0, nowIso: "2026-12-01T00:00:00Z", openMinutes: 1, opensAtIso: "2026-11-30T23:59:00Z", source: "application", startMinutes: 540 } as const;
    for (const locale of ["ko", "ja", "en"] as const) {
      const copy = getDictionary(locale).attendance;
      const html = renderToStaticMarkup(<ClockInGateBody view={{ phase: "expired" }} justOpened={false} gate={g} copy={copy} idleRing={null} />);
      expect(html).not.toContain("/mobile/attendance/capture");
      expect(html).not.toContain("cgate__late");
      expect(html).toContain(copy.gateRecheck);
      expect(html).toContain(copy.gateDayOver);
    }
  });
});

describe("글자 대비 4.5:1", () => {
  const css = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
  const lum = (hex: string) =>
    [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  it("기준보다 일찍 배지", () => {
    const rule = /\.adm \.early-tag \{([^}]*)\}/.exec(css("src/components/admin/admin-console.css"))?.[1] ?? "";
    const bg = /background: (#\w{6})/.exec(rule)?.[1] ?? "";
    const ink = /[; ]color: (#\w{6})/.exec(rule)?.[1] ?? "";
    expect((lum(bg) + 0.05) / (lum(ink) + 0.05)).toBeGreaterThanOrEqual(4.5);
  });
  it("꺼짐 상태에서도 안내 글자를 흐리지 않는다", () => {
    expect(css("src/components/admin/settings/settings-white.css")).not.toMatch(/\.eci__(body|t|order|row)[^{]*\{[^}]*opacity/);
  });
});

describe("정정 폼", () => {
  it("날짜를 연달아 바꾸면 마지막 날짜만 조회한다", async () => {
    h.lookup.mockImplementation(async () => ({ ok: true, start: { date: "d", source: "default", startMinutes: 600 } }));
    let seen: number | null = null;
    function Probe({ date }: { date: string }) {
      seen = useCorrectionStart(null, date);
      return null;
    }
    const root = await mount(<Probe date="2026-12-14" />);
    for (const date of ["2026-12-13", "2026-12-12", "2026-12-11"]) {
      await pass(80);
      await root.render(<Probe date={date} />);
    }
    await pass(1000);
    expect(h.lookup.mock.calls).toEqual([[{ sessionId: null, targetDate: "2026-12-11" }]]);
    expect(seen).toBe(600);
    await root.unmount();
  });

  it("출근 시각을 안 바꿨으면 안내가 없고, 바꾸면 있고, 새 기록은 그대로 있다", () => {
    const note = (inTime: string, originalInTime: string | null) =>
      renderToStaticMarkup(<EarlyStartNote startMinutes={540} inTime={inTime} originalInTime={originalInTime} copy={ko.attendance} />);
    expect(note("08:30", "08:30")).toBe("");
    expect(note("08:20", "08:30")).toContain(ko.attendance.earlyStartBadge);
    expect(note("08:30", null)).toContain(ko.attendance.earlyStartBadge);
  });
});

describe("거절 시트 닫기", () => {
  it("이른 출근은 홈으로, 다른 실패는 다시 찍기", () => {
    expect(dismissGoesHome({ ok: false, reason: "too_early" })).toBe(true);
    expect(dismissGoesHome({ ok: false, reason: "radius" })).toBe(false);
    expect(dismissGoesHome(null)).toBe(false);
  });
});

describe("정정 상세 전 → 후", () => {
  const c = ko.admin.attendanceConsole;
  const start = (earlyMinutes: number) => ({ earlyMinutes, source: "application", startMinutes: 540 }) as const;
  const diff = (field: "clock_in" | "clock_out", s: ReturnType<typeof start> | null) =>
    renderToStaticMarkup(<CorrectionDiff diff={{ afterLabel: "08:30", beforeLabel: "09:20", field }} start={s} c={c} />);

  it("기준보다 이른 출근 칸만 새 모양, 나머지는 꺼진 회사와 똑같다", () => {
    const old = diff("clock_in", null);
    expect(old).toContain('class="diff"');
    expect(diff("clock_in", start(0))).toBe(old);
    expect(diff("clock_out", start(30))).toBe(old);
    expect(diff("clock_in", start(30))).toContain("early-diff");
    expect(diff("clock_in", start(30))).toContain(c.earlyStartBadge);
  });
});

describe("정정 승인 실패 안내", () => {
  it("현장이 없으면 이유와 그 화면에 있는 다음 행동(근무 추가 · 근무 위치)을 알린다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const c = getDictionary(locale).admin.attendanceConsole;
      const text = correctionApproveError("correction_site_required", c);
      expect(text).not.toBe(c.actionFailed);
      expect(text).toContain(c.manualAddBtn);
      expect(text.toLowerCase()).toContain(c.manualFieldLocation.toLowerCase());
    }
  });
  it("다른 사유는 예전 문구 그대로", () => {
    const c = ko.admin.attendanceConsole;
    expect(correctionApproveError("forbidden", c)).toBe(c.actionForbidden);
    expect(correctionApproveError("overlap", c)).toBe(c.actionOverlap);
    expect(correctionApproveError("invalid", c)).toBe(c.actionFailed);
  });
});

describe("일본어 용어", () => {
  it("이른 출근 문구는 기존 화면처럼 修正申請 을 쓴다", () => {
    const ja = getDictionary("ja");
    const texts = [ja.attendance.tooEarlyStart, ja.attendance.tooEarlyCorrection, JSON.stringify(ja.admin.settings.earlyClockIn)];
    for (const text of texts) {
      expect(text).toContain("修正申請");
      expect(text).not.toContain("訂正");
    }
  });
});

describe("근태 설정 저장 중", () => {
  const box = () =>
    renderToStaticMarkup(
      <EarlyClockInSettings action={() => {}} copy={ko.admin.settings.earlyClockIn} settings={{ enabled: true, graceMinutes: 3, openMinutes: 5 }} members={[]} canOpenWorkConditions />,
    );
  it("스위치 · 숫자 버튼이 모두 잠긴다", () => {
    expect(box()).not.toContain("<fieldset disabled");
    h.pending = true;
    const html = box();
    const locked = /<fieldset disabled=""[^>]*>([\s\S]*)<\/fieldset>/.exec(html)?.[1] ?? "";
    expect(locked.match(/<button/g)?.length).toBe(html.match(/<button/g)?.length);
    expect(locked).toContain('role="switch"');
  });
});

/** 눌러 보고 초점을 볼 수 있을 만큼만 흉내 낸 DOM — 그리기 · 이벤트 처리는 실제 react-dom 과 컴포넌트가 한다. */
class FakeNode {
  attrs: Record<string, string> = {};
  childNodes: FakeNode[] = [];
  namespaceURI = "http://www.w3.org/1999/xhtml";
  nodeName: string;
  ownerDocument = fakeDoc;
  parentNode: FakeNode | null = null;
  style = { setProperty() {} };
  tagName: string;
  constructor(name: string, public nodeType = 1, public nodeValue = "") {
    this.nodeName = this.tagName = name.toUpperCase();
  }
  get firstChild(): FakeNode | null { return this.childNodes[0] ?? null; }
  get lastChild(): FakeNode | null { return this.childNodes.at(-1) ?? null; }
  get textContent(): string { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map((n) => n.textContent).join(""); }
  set textContent(text: string) { this.childNodes = text ? [new FakeNode("#text", 3, text)] : []; }
  addEventListener() {}
  removeEventListener() {}
  setAttribute(name: string, value: unknown) { this.attrs[name] = String(value); }
  removeAttribute(name: string) { delete this.attrs[name]; }
  insertBefore(node: FakeNode, before: FakeNode | null) {
    node.parentNode?.removeChild(node);
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  appendChild(node: FakeNode) { return this.insertBefore(node, null); }
  removeChild(node: FakeNode) {
    this.childNodes = this.childNodes.filter((n) => n !== node);
    node.parentNode = null;
    return node;
  }
  focus() { fakeDoc.activeElement = this; }
  all(): FakeNode[] { return [this, ...this.childNodes.flatMap((n) => n.all())]; }
  /** 컴포넌트가 단 이벤트 처리기를 부른다(잠긴 버튼이면 실패). */
  fire(handler: "onBlur" | "onClick" | "onFocus") {
    const key = Object.keys(this).find((k) => k.startsWith("__reactProps$"))!;
    const props = (this as unknown as Record<string, Record<string, unknown>>)[key];
    expect(props.disabled ?? false).toBe(false);
    return act(async () => (props[handler] as () => void)());
  }
}
const fakeDoc = Object.assign(new EventTarget(), {
  activeElement: null as FakeNode | null, body: {}, nodeType: 9, visibilityState: "visible",
  createElement: (name: string) => new FakeNode(name),
  createElementNS: (_ns: string, name: string) => new FakeNode(name),
  createTextNode: (text: string) => new FakeNode("#text", 3, text),
});

async function mountTree(node: ReactNode) {
  vi.stubGlobal("document", fakeDoc);
  vi.stubGlobal("window", Object.assign(new EventTarget(), { HTMLIFrameElement: class {}, document: fakeDoc }));
  vi.stubGlobal("self", globalThis); // next/link 의 미리 불러오기가 본다
  fakeDoc.activeElement = null;
  const { createRoot } = await import("react-dom/client");
  const box = new FakeNode("div");
  const root = createRoot(box as unknown as Element);
  await act(async () => root.render(node));
  const find = (test: (n: FakeNode) => boolean) => {
    const hit = box.all().find(test);
    if (!hit) throw new Error("not found");
    return hit;
  };
  return { box, find, unmount: () => act(async () => root.unmount()) };
}

describe("잠김 → 열림 때 초점", () => {
  const open = async (day: string, before: (lock: FakeNode) => Promise<void>) => {
    vi.setSystemTime(at(`${day}T08:58:50`));
    const gate: ClockInGate = {
      date: day, firstShift: null, graceMinutes: 0, nowIso: new Date(at(`${day}T08:58:50`)).toISOString(), openMinutes: 1,
      opensAtIso: new Date(at(`${day}T08:59:00`)).toISOString(), source: "application", startMinutes: 540,
    };
    const tree = await mountTree(<ClockInGatePanel gate={gate} copy={ko.attendance} idleRing={null} />);
    await before(tree.find((n) => n.attrs["aria-disabled"] === "true"));
    expect(tree.box.all().some((n) => n.nodeName === "A")).toBe(false);
    await pass(11_000);
    return { link: tree.find((n) => n.attrs.href === "/mobile/attendance/capture"), tree };
  };

  it("잠긴 버튼에 초점이 있었으면 새 출근 버튼으로 옮긴다", async () => {
    const { link, tree } = await open("2026-12-10", async (lock) => {
      lock.focus();
      await lock.fire("onFocus");
    });
    expect(fakeDoc.activeElement === link).toBe(true);
    await tree.unmount();
  });

  it("초점이 없었거나 이미 떠났으면 초점을 빼앗지 않는다", async () => {
    const never = await open("2026-12-11", async () => {});
    expect(fakeDoc.activeElement).toBeNull();
    await never.tree.unmount();
    const left = await open("2026-12-12", async (lock) => {
      await lock.fire("onFocus");
      await lock.fire("onBlur");
    });
    expect(fakeDoc.activeElement).toBeNull();
    await left.tree.unmount();
  });
});

describe("이른 출근 막기 설정 취소", () => {
  it("바꾼 스위치 · 숫자를 저장된 값으로 되돌리고 저장 줄을 닫는다", async () => {
    const copy = ko.admin.settings.earlyClockIn;
    const action = vi.fn();
    const tree = await mountTree(
      <EarlyClockInSettings action={action} copy={copy} settings={{ enabled: true, graceMinutes: 3, openMinutes: 5 }} members={[]} canOpenWorkConditions />,
    );
    const button = (text: string) => tree.find((n) => n.nodeName === "BUTTON" && n.textContent === text);
    const labelled = (label: string) => tree.find((n) => n.attrs["aria-label"] === label);
    const toggle = () => tree.find((n) => n.attrs.role === "switch");
    const sent = () =>
      ["enabled", "openMinutes", "lateGraceMinutes"].map((name) => {
        const input = tree.find((n) => n.nodeName === "INPUT" && (n as unknown as { name: string }).name === name);
        return String((input as unknown as { value: unknown }).value);
      });
    const shown = () => tree.box.all().filter((n) => n.nodeName === "OUTPUT").map((n) => n.textContent);
    const savedText = shown();
    expect(sent()).toEqual(["1", "5", "3"]);

    await labelled(`${copy.openTitle} · ${copy.increase}`).fire("onClick");
    await labelled(`${copy.graceTitle} · ${copy.decrease}`).fire("onClick");
    await toggle().fire("onClick");
    expect(sent()).toEqual(["0", "6", "2"]);
    expect(toggle().attrs["aria-checked"]).toBe("false");
    expect(shown()).not.toEqual(savedText);

    await button(copy.cancel).fire("onClick");
    expect(sent()).toEqual(["1", "5", "3"]);
    expect(toggle().attrs["aria-checked"]).toBe("true");
    expect(shown()).toEqual(savedText);
    expect(() => button(copy.cancel)).toThrow();
    expect(() => button(copy.save)).toThrow();
    expect(action).not.toHaveBeenCalled();
    await tree.unmount();
  });
});
