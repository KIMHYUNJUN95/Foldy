import { describe, expect, it } from "vitest";

import { upcomingFilterState } from "@/lib/guest-messages/auto-run-filter";

describe("자동 안내 「보낼 예정」 필터", () => {
  it("규칙이 0 · 1개면 거를 게 없어 숨긴다", () => {
    expect(upcomingFilterState(0, "", []).show).toBe(false);
    expect(upcomingFilterState(1, "", ["a"]).show).toBe(false);
  });

  it("규칙이 2개 이상이면 보인다", () => {
    expect(upcomingFilterState(2, "", ["a", "b"]).show).toBe(true);
    expect(upcomingFilterState(5, "a", ["a", "b"]).show).toBe(true);
  });

  it("전체(빈 값)는 그대로 둔다", () => {
    expect(upcomingFilterState(1, "", ["a"]).resetNeeded).toBe(false);
  });

  it("고른 규칙이 있는 채 1개로 줄면 전체로 되돌린다", () => {
    expect(upcomingFilterState(1, "a", ["a"]).resetNeeded).toBe(true);
  });

  it("고른 규칙이 목록에서 사라지면 전체로 되돌린다", () => {
    expect(upcomingFilterState(2, "gone", ["a", "b"]).resetNeeded).toBe(true);
  });

  it("고른 규칙이 남아 있고 2개 이상이면 유지한다", () => {
    expect(upcomingFilterState(2, "a", ["a", "b"]).resetNeeded).toBe(false);
  });
});
