import { describe, expect, it } from "vitest";
import { opsUrgentVacantCells } from "@/lib/ops-urgent-vacant";

const dates = ["2026-10-01", "2026-10-02", "2026-10-03", "2026-10-04", "2026-10-05"];

describe("opsUrgentVacantCells", () => {
  it("오늘부터 3일 · 안 팔림 · 안 막힘 · 요금 있음만", () => {
    const cells = opsUrgentVacantCells({
      dates,
      hasPrice: (_, date) => date !== "2026-10-03",
      isBlocked: () => false,
      isSold: (_, date) => date === "2026-10-02",
      excludedProperties: new Set(),
      roomKeys: ["아라키초A::201"],
      today: "2026-10-01",
    });
    expect(cells.map((cell) => cell.date)).toEqual(["2026-10-01"]);
  });

  it("회사가 뺀 건물은 뺀다(우리 회사 값: 사노 — 예전과 같다)", () => {
    const cells = opsUrgentVacantCells({
      dates,
      excludedProperties: new Set(["사노"]),
      hasPrice: () => true,
      isBlocked: () => false,
      isSold: () => false,
      roomKeys: ["사노::1", "가부키초::502"],
      today: "2026-10-01",
    });
    expect(new Set(cells.map((cell) => cell.roomKey))).toEqual(new Set(["가부키초::502"]));
  });

  it("새 회사(뺄 건물 없음)는 어느 건물도 빼지 않는다", () => {
    const cells = opsUrgentVacantCells({
      dates,
      excludedProperties: new Set(),
      hasPrice: () => true,
      isBlocked: () => false,
      isSold: () => false,
      roomKeys: ["사노::1", "가부키초::502"],
      today: "2026-10-01",
    });
    expect(new Set(cells.map((cell) => cell.roomKey))).toEqual(new Set(["사노::1", "가부키초::502"]));
  });

  it("보는 기간에 오늘이 없으면 비어 있다", () => {
    expect(
      opsUrgentVacantCells({
        dates,
        hasPrice: () => true,
        isBlocked: () => false,
        isSold: () => false,
        excludedProperties: new Set(),
        roomKeys: ["가부키초::502"],
        today: "2026-09-30",
      }),
    ).toEqual([]);
  });
});
