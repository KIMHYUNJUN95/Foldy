/**
 * 청소 월 비교표 점 그래프 배치 — 눈금 · 평균선 · 점 · 이름표 자리를 계산하는 순수 모듈(그리기는 `assign-compare.tsx`).
 * 이름표는 점 · 다른 이름표와 겹치면 반대쪽을 먼저 보고, 그래도 겹치면 아래로 내리고 짧은 연결선을 단다. 오른쪽 끝 밖으로 나가지 않는다.
 * docs/product/37-cleaning-shift-assignment.md 「4-4」
 */

export type ChartTone = "high" | "low" | "in" | "out";

export type ChartPointInput = { key: string; name: string; rooms: number; pay: number; tone: ChartTone; dev: number | null };

export type ChartLayout = {
  width: number;
  height: number;
  x0: number;
  y0: number;
  top: number;
  right: number;
  yTicks: Array<{ value: number; y: number }>;
  xTicks: Array<{ value: number; x: number }>;
  avgLine: { x1: number; y1: number; x2: number; y2: number; labelX: number; labelY: number } | null;
  dots: Array<ChartPointInput & { cx: number; cy: number; r: number }>;
  labels: Array<{ key: string; name: string; pct: string; x: number; y: number; anchor: "start" | "end"; leader: { x1: number; y1: number; x2: number; y2: number } | null }>;
};

/** 대략 글자 폭(px) — 한자 · 한글은 넓게. 12px 기준, size 로 비례. */
export function estimateTextWidth(text: string, size = 12): number {
  return [...text].reduce((sum, ch) => sum + (ch.charCodeAt(0) > 255 ? 13 : 7.4), 0) * (size / 12);
}

/** 눈금 간격 — 1 · 2 · (2.5) · 5 × 10^k 중 눈금이 maxTicks 개 이하가 되는 가장 작은 값. */
export function niceStep(max: number, maxTicks: number, bases: readonly number[] = [1, 2, 5]): number {
  if (!(max > 0)) return 1;
  for (let power = Math.floor(Math.log10(max / maxTicks)) - 1; ; power += 1) {
    for (const base of bases) {
      const step = base * 10 ** power;
      if (step > 0 && max / step <= maxTicks) return step;
    }
  }
}

const LABEL_GAP = 10;
const ROW = 15;

type Box = { a: number; b: number; y: number };

export function layoutCompareChart(points: ChartPointInput[], avg: number, opts: { width: number; avgLabel: string; measure?: (text: string, size: number) => number }): ChartLayout {
  const measure = opts.measure ?? estimateTextWidth;
  const width = opts.width;
  const x0 = 72;
  const y0 = 268;
  const top = 24;
  const right = width - 24;
  const maxRooms = Math.max(10, ...points.map((p) => p.rooms));
  const maxPay = Math.max(10000, ...points.map((p) => p.pay));
  const yStep = niceStep(maxPay, 5, [1, 2, 2.5, 5]);
  const yMax = Math.ceil(maxPay / yStep) * yStep;
  const xStep = Math.max(1, niceStep(maxRooms, 5));
  const xMax = Math.ceil(maxRooms / xStep) * xStep;
  const sx = (v: number) => x0 + (v / xMax) * (right - x0);
  const sy = (v: number) => y0 - (v / yMax) * (y0 - top);

  const yTicks: ChartLayout["yTicks"] = [];
  for (let v = yStep; v <= yMax + 1e-6; v += yStep) yTicks.push({ value: v, y: sy(v) });
  const xTicks: ChartLayout["xTicks"] = [];
  for (let v = 0; v <= xMax + 1e-6; v += xStep) xTicks.push({ value: v, x: sx(v) });

  const placed: Box[] = [];
  let avgLine: ChartLayout["avgLine"] = null;
  if (avg > 0) {
    const endRooms = Math.min(xMax, yMax / avg);
    const at = endRooms * 0.42;
    // 선 아래 오른쪽 — 선 위 점 이름표와 덜 부딪힌다.
    const labelX = sx(at) + 10;
    const labelY = sy(at * avg) + 16;
    avgLine = { labelX, labelY, x1: sx(0), x2: sx(endRooms), y1: sy(0), y2: sy(endRooms * avg) };
    placed.push({ a: labelX, b: labelX + measure(opts.avgLabel, 11), y: labelY });
  }

  const dots = points.map((p) => ({ ...p, cx: sx(p.rooms), cy: sy(p.pay), r: p.tone === "high" || p.tone === "low" ? 6 : 5 }));
  for (const dot of dots) placed.push({ a: dot.cx - 7, b: dot.cx + 7, y: dot.cy + 4 });

  const hit = (box: Box) => placed.some((p) => Math.abs(p.y - box.y) < ROW && box.a < p.b && box.b > p.a);
  const labels: ChartLayout["labels"] = [];
  const flagged = dots.filter((d) => (d.tone === "high" || d.tone === "low") && d.dev !== null).sort((a, b) => a.cy - b.cy);
  for (const dot of flagged) {
    const pct = `${dot.dev! >= 0 ? "+" : "−"}${Math.abs(dot.dev!)}%`;
    const w = measure(`${dot.name} ${pct}`, 12);
    const fits = (left: boolean) => (left ? dot.cx - LABEL_GAP - w >= 0 : dot.cx + LABEL_GAP + w <= width - 2);
    const box = (left: boolean, y: number): Box => (left ? { a: dot.cx - LABEL_GAP - w, b: dot.cx - LABEL_GAP, y } : { a: dot.cx + LABEL_GAP, b: dot.cx + LABEL_GAP + w, y });
    let left = !fits(false) && fits(true);
    let y = dot.cy + 4;
    for (let guard = 0; guard < 10; guard += 1) {
      if (!hit(box(left, y))) break;
      if (fits(!left) && !hit(box(!left, y))) {
        left = !left;
        break;
      }
      y += ROW;
    }
    placed.push(box(left, y));
    const x = left ? dot.cx - LABEL_GAP : dot.cx + LABEL_GAP;
    labels.push({
      anchor: left ? "end" : "start",
      key: dot.key,
      leader: Math.abs(y - (dot.cy + 4)) > 2 ? { x1: dot.cx, x2: left ? x + 2 : x - 2, y1: dot.cy, y2: y - 4 } : null,
      name: dot.name,
      pct,
      x,
      y,
    });
  }

  return { avgLine, dots, height: y0 + 44, labels, right, top, width, x0, xTicks, y0, yTicks };
}
