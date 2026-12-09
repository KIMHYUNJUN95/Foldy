import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/** 0-J: 휴가계 도장 칸은 직함 없이 「承認」. 고정 일본 양식이라 소스 문자열로 잠근다. */
describe("휴가계 도장 칸", () => {
  const src = readFileSync("src/components/admin/attendance/leave-documents-view.tsx", "utf-8");
  it("승인 칸 머리글은 承認, 専務 · 社長 직함은 없다", () => {
    expect(src).toContain("<th>承認</th>");
    expect(src).not.toMatch(/専務|社長/);
  });
});
