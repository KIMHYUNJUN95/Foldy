import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SegmentedControl, segmentKeyAction, segmentTabId, segmentTabStop, segmentTargetIndex } from "@/components/shared/segmented-control";

/**
 * 공용 고르기 버튼(J5) — 이 저장소엔 jsdom 이 없어서 키보드 판정은 순수 함수로, 접근성 속성은 서버 렌더 글로 확인한다.
 */
const noop = () => {};

describe("segmentTargetIndex — 키보드", () => {
  const none = [false, false, false];
  it("← → 는 한 칸씩, 끝에서는 돌아간다", () => {
    expect(segmentTargetIndex("ArrowRight", 0, none)).toBe(1);
    expect(segmentTargetIndex("ArrowRight", 2, none)).toBe(0);
    expect(segmentTargetIndex("ArrowLeft", 0, none)).toBe(2);
    expect(segmentTargetIndex("ArrowDown", 1, none)).toBe(2);
    expect(segmentTargetIndex("ArrowUp", 1, none)).toBe(0);
  });
  it("Home · End 는 처음 · 끝 활성 칸", () => {
    expect(segmentTargetIndex("Home", 2, none)).toBe(0);
    expect(segmentTargetIndex("End", 0, none)).toBe(2);
    expect(segmentTargetIndex("Home", 2, [true, false, false])).toBe(1);
    expect(segmentTargetIndex("End", 0, [false, false, true])).toBe(1);
  });
  it("비활성 칸은 건너뛴다", () => {
    expect(segmentTargetIndex("ArrowRight", 0, [false, true, false])).toBe(2);
    expect(segmentTargetIndex("ArrowLeft", 2, [false, true, false])).toBe(0);
  });
  it("옮길 곳이 없거나 다른 키면 null", () => {
    expect(segmentTargetIndex("ArrowRight", 0, [false, true, true])).toBeNull();
    expect(segmentTargetIndex("Enter", 0, none)).toBeNull();
    expect(segmentTargetIndex("Home", 0, [true, true])).toBeNull();
  });
  it("activation: auto 는 옮기며 고르고, manual 은 포커스만", () => {
    expect(segmentKeyAction("ArrowRight", 0, none, "auto")).toEqual({ focus: 1, select: true });
    expect(segmentKeyAction("ArrowRight", 0, none, "manual")).toEqual({ focus: 1, select: false });
    expect(segmentKeyAction("End", 0, none, "manual")).toEqual({ focus: 2, select: false });
    expect(segmentKeyAction("Enter", 0, none, "manual")).toBeNull();
  });
  it("Tab 으로 들어오는 칸 = 골라진 칸, 없으면 첫 활성 칸", () => {
    expect(segmentTabStop(["a", "b"], "b", [false, false])).toBe(1);
    expect(segmentTabStop(["a", "b"], null, [false, false])).toBe(0);
    expect(segmentTabStop(["a", "b"], "a", [true, false])).toBe(1);
  });
});

describe("SegmentedControl — 접근성 속성", () => {
  const options = [
    { value: "active", label: "사용 중" },
    { value: "suspended", label: "중지", tone: "danger" as const },
  ];

  it("radio: radiogroup / radio + aria-checked, 로빙 tabindex", () => {
    const html = renderToString(<SegmentedControl options={options} value="suspended" onChange={noop} aria-label="상태" />);
    expect(html).toContain('role="radiogroup"');
    expect(html).toContain('aria-label="상태"');
    expect(html.match(/role="radio"/g)).toHaveLength(2);
    expect(html).toMatch(/aria-checked="false"[^>]*tabindex="-1"[^>]*>사용 중/);
    expect(html).toMatch(/aria-checked="true"[^>]*tabindex="0"[^>]*data-tone="danger"[^>]*class="on"/);
    expect(html).not.toContain("aria-selected");
    expect(html).toContain('class="seg"');
  });

  it("tabs: tablist / tab + aria-selected + aria-controls, fullWidth · sm", () => {
    const html = renderToString(
      <SegmentedControl
        kind="tabs"
        size="sm"
        fullWidth
        options={[
          { value: "a", label: "A", controls: "panel-a", count: 3 },
          { value: "b", label: "B", controls: "panel-b", disabled: true },
        ]}
        value="a"
        onChange={noop}
        aria-labelledby="hdr"
      />,
    );
    expect(html).toContain('role="tablist"');
    expect(html).toContain('aria-labelledby="hdr"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-controls="panel-a"');
    expect(html).not.toContain("aria-checked");
    expect(html).toContain('class="seg seg--sm seg--full"');
    expect(html).toMatch(/disabled=""[^>]*>B/);
    expect(html).toContain('class="seg__n num">3<');
  });

  it("tabs: idPrefix 로 탭 id 를 정한다 — tabpanel 이 aria-labelledby 로 가리킨다", () => {
    const html = renderToString(
      <SegmentedControl kind="tabs" idPrefix="usw-tab" options={[{ value: "a", label: "A", controls: "panel-a" }]} value="a" onChange={noop} aria-label="t" />,
    );
    expect(segmentTabId("usw-tab", "a")).toBe("usw-tab-a");
    expect(html).toContain('id="usw-tab-a"');
  });

  it("pending: 진짜 disabled 없이 aria-disabled 만(포커스 유지), option.disabled 는 그대로 disabled", () => {
    const html = renderToString(
      <SegmentedControl
        options={[
          { value: "active", label: "활성" },
          { value: "suspended", label: "중지", disabled: true },
        ]}
        value="active"
        onChange={noop}
        pending
        aria-label="x"
      />,
    );
    expect(html.match(/disabled=""/g)).toHaveLength(1);
    expect(html).toMatch(/aria-disabled="true"[^>]*>활성/);
    expect(html).toContain('aria-busy="true"');
  });

  it("묶음 전체 비활성", () => {
    const html = renderToString(<SegmentedControl options={options} value="active" onChange={noop} disabled aria-label="x" />);
    expect(html.match(/disabled=""/g)).toHaveLength(2);
    expect(html).toContain('aria-disabled="true"');
  });
});

describe("locked — 바꿀 수 없음(J5 ③)", () => {
  it("칸은 aria-disabled 로만 막고(포커스 · 읽기는 됨) 묶음에 data-locked", () => {
    const html = renderToString(
      <SegmentedControl aria-label="t" value="a" locked onChange={noop} options={[{ value: "a", label: "A" }, { value: "b", label: "B" }]} />,
    );
    expect(html).toContain("data-locked");
    expect(html.match(/aria-disabled="true"/g)?.length).toBeGreaterThanOrEqual(2);
    expect(html).not.toMatch(/<button[^>]* disabled=""/);
  });
});
