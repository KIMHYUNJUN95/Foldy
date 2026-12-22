import { describe, expect, it } from "vitest";
import { parsePercentField, percentView, togglePercentSign } from "@/lib/ops-percent-input";

/** 한 글자씩 친다 — 칸에 보이는 글자 뒤에 다음 글자가 붙는다. */
const type = (keys: string, start = "") =>
  [...keys].reduce((field, key) => parsePercentField(field.text + key), parsePercentField(start));

describe("직접 % 입력", () => {
  it.each([
    ["50", 50],
    ["55", 55],
    ["100", 100],
    ["-50", -50],
    ["-15", -15],
    ["5", 5],
    ["0", 0],
  ])("%s 를 한 글자씩 쳐도 그대로 — 중간 값이 프리셋과 같아도", (keys, expected) => {
    expect(type(keys)).toEqual({ percent: expected, text: keys });
  });

  it("앞의 0 은 떼고 부호는 지킨다", () => {
    expect(type("05")).toEqual({ percent: 5, text: "5" });
    expect(type("-05")).toEqual({ percent: -5, text: "-5" });
    expect(Object.is(type("-0").percent, 0)).toBe(true);
  });

  it("± — 빈 칸에서 먼저 눌러도, 숫자 뒤에 눌러도 할인이 된다", () => {
    const minus = togglePercentSign("");
    expect(minus).toEqual({ percent: null, text: "-" });
    expect(type("15", minus.text).percent).toBe(-15);
    expect(togglePercentSign("15").percent).toBe(-15);
    expect(togglePercentSign("-15")).toEqual({ percent: 15, text: "15" });
    expect(togglePercentSign("-")).toEqual({ percent: null, text: "" });
  });

  it("친 값이 프리셋과 같아도 칸을 비우지 않는다 — 프리셋 단추로 골랐을 때만 비운다", () => {
    expect(percentView({ percent: 5, text: "5", typed: true })).toEqual({ activePreset: null, fieldOn: true, fieldText: "5" });
    expect(percentView({ percent: 5, text: "5", typed: false })).toEqual({ activePreset: 5, fieldOn: false, fieldText: "" });
    // 금액에서 나온 % 는 보이기만 한다.
    expect(percentView({ percent: null, text: "-20", typed: false })).toEqual({ activePreset: null, fieldOn: false, fieldText: "-20" });
  });
});
