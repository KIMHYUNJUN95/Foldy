import { describe, expect, it } from "vitest";
import { estimateTextWidth, layoutCompareChart, niceStep, type ChartPointInput } from "@/lib/cleaning-assign/compare-chart";

const pt = (key: string, rooms: number, pay: number, tone: ChartPointInput["tone"] = "in", dev: number | null = 0): ChartPointInput => ({ dev, key, name: key, pay, rooms, tone });

describe("niceStep", () => {
  it("급여 ¥91,500 → ¥20,000 눈금", () => expect(niceStep(91500, 5, [1, 2, 2.5, 5])).toBe(20000));
  it("방 36 → 10 눈금, 방 10 → 2 눈금", () => {
    expect(niceStep(36, 5)).toBe(10);
    expect(niceStep(10, 5)).toBe(2);
  });
});

describe("layoutCompareChart", () => {
  // 시안 11월 데이터(8명) — 평균 ¥3,391/방.
  const points = [
    pt("임채원", 9, 91500, "high", 200),
    pt("山本 蓮", 18, 80640, "high", 32),
    pt("Nguyen Van An", 18, 79800, "high", 31),
    pt("윤하은", 20, 61100, "in", -10),
    pt("伊藤 さくら", 27, 80325, "in", -12),
    pt("강도윤", 28, 60000, "low", -37),
    pt("조수아", 36, 75600, "low", -38),
    pt("정민호", 9, 0, "out", null),
  ];
  const layout = layoutCompareChart(points, 3391, { avgLabel: "평균 ¥3,391/방", width: 460 });

  it("눈금은 ¥20,000 단위로 ¥100,000 까지, 가로는 0~40", () => {
    expect(layout.yTicks.map((t) => t.value)).toEqual([20000, 40000, 60000, 80000, 100000]);
    expect(layout.xTicks.map((t) => t.value)).toEqual([0, 10, 20, 30, 40]);
  });

  it("벗어난 사람만 이름표 — 범위 안 · 비교에서 뺀 사람은 점만", () => {
    expect(layout.labels.map((l) => l.key).sort()).toEqual(["Nguyen Van An", "山本 蓮", "강도윤", "임채원", "조수아"].sort());
    expect(layout.labels.find((l) => l.key === "조수아")?.pct).toBe("−38%");
  });

  it("이름표는 오른쪽 끝 · 왼쪽 끝 밖으로 나가지 않는다", () => {
    for (const label of layout.labels) {
      const w = estimateTextWidth(`${label.name} ${label.pct}`);
      const [a, b] = label.anchor === "start" ? [label.x, label.x + w] : [label.x - w, label.x];
      expect(a).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(layout.width);
    }
  });

  it("이름표끼리 겹치지 않는다", () => {
    const boxes = layout.labels.map((l) => {
      const w = estimateTextWidth(`${l.name} ${l.pct}`);
      return l.anchor === "start" ? { a: l.x, b: l.x + w, y: l.y } : { a: l.x - w, b: l.x, y: l.y };
    });
    for (let i = 0; i < boxes.length; i += 1)
      for (let j = i + 1; j < boxes.length; j += 1) {
        const p = boxes[i];
        const q = boxes[j];
        expect(Math.abs(p.y - q.y) < 15 && p.a < q.b && p.b > q.a).toBe(false);
      }
  });

  it("같은 자리에 겹친 두 점은 반대쪽으로 먼저 비킨다(아래로 내리기 전에)", () => {
    const two = layoutCompareChart([pt("A", 10, 30000, "high", 40), pt("B", 10, 30000, "high", 40), pt("C", 20, 50000)], 2500, { avgLabel: "x", width: 460 });
    const [first, second] = two.labels;
    expect(first.y).toBe(second.y);
    expect(first.anchor).not.toBe(second.anchor);
  });

  it("평균선은 그래프 끝까지 · 평균 0 이면 선 없음", () => {
    expect(layout.avgLine).not.toBeNull();
    const line = layout.avgLine!;
    expect(Math.abs(line.x2 - layout.right) < 0.5 || Math.abs(line.y2 - layout.top) < 0.5).toBe(true);
    expect(line.labelY).toBeGreaterThan(line.y1 - (line.y1 - line.y2) * 0.42); // 선 아래
    expect(layoutCompareChart([pt("A", 5, 10000)], 0, { avgLabel: "x", width: 460 }).avgLine).toBeNull();
  });
});
