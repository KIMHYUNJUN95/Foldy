import { describe, expect, it } from "vitest";
import { selectionAfterFilterChange } from "@/components/guest-messages/inbox-selection";

const rows = [{ id: "a" }, { id: "b" }];

describe("selectionAfterFilterChange — 필터를 바꾼 뒤 선택", () => {
  it("새 목록에 있으면 그대로", () => {
    expect(selectionAfterFilterChange("b", rows, null)).toBe("b");
  });
  it("새 목록에 없으면 주소의 대화, 없으면 첫 줄", () => {
    expect(selectionAfterFilterChange("x", rows, "a")).toBe("a");
    expect(selectionAfterFilterChange("x", rows, null)).toBe("a");
  });
  it("목록이 비었으면 선택 해제", () => {
    expect(selectionAfterFilterChange("x", [], null)).toBeNull();
    expect(selectionAfterFilterChange("x", undefined, null)).toBeNull();
  });
});
