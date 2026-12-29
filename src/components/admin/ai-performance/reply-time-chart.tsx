import { durationText, countText, fillText, longDate, shortDate } from "@/lib/ai/performance-format";
import type { ReplyWeek } from "@/lib/ai/performance-model";
import type { AiPerformanceCopy } from "@/lib/ai-performance-i18n";
import type { Locale } from "@/lib/i18n";

const W = 440;
const H = 168;
export const CHART_BASE = H - 44;
/** 위 여백 — 시작 표시 글자가 있으면 점의 값과 겹치지 않게 더 비운다. */
const TOP = 26;
const TOP_WITH_START = 48;
const round = (n: number) => Math.round(n * 10) / 10;

export const chartX = (index: number, weeks: number): number => round(20 + (index * (W - 84)) / Math.max(1, weeks - 1));
export const chartY = (minutes: number, max: number, withStart: boolean): number => round(CHART_BASE - (minutes / max) * (CHART_BASE - (withStart ? TOP_WITH_START : TOP)));

/** 12px 굵은 글자의 어림 폭 — 한글 · 가나 · 한자는 넓다. */
export const textWidth = (text: string): number => [...text].reduce((sum, char) => sum + (char > "\u2e7f" ? 12 : 7.5), 0);

/**
 * 점 위 숫자의 기준선 — 이웃 점으로 가는 선과 겹치지 않는 자리. 보통은 점 위, 옆 점이 가파르게 높으면 점 아래,
 * 아래에 자리가 없으면(축 글자 · 내려가는 선) 숫자 폭 안의 선보다 위로 올린다.
 */
export function labelBaseline(points: ReadonlyArray<{ x: number; y: number | null }>, index: number, halfWidth: number): number {
  const { x, y } = points[index];
  if (y === null) return 0;
  // 숫자 폭의 끝에서 선이 점보다 얼마나 높은가(+) · 낮은가(−)
  const rises = [points[index - 1], points[index + 1]].flatMap((near) => (near && near.y !== null ? [((y - near.y) * Math.min(1, halfWidth / Math.abs(near.x - x)))] : []));
  const up = Math.max(0, ...rises);
  const down = Math.max(0, ...rises.map((rise) => -rise));
  if (up <= 6) return round(y - 11);
  if (down <= 6 && y + 21 < CHART_BASE) return round(y + 19);
  return round(y - up - 6);
}

/** 주별 첫 답변 시간 — 답이 없는 주는 점을 찍지 않고 선을 끊는다. 값은 `aria-label` 에도 모두 담는다. */
export function ReplyTimeChart({ weeks, startAt, copy, locale }: { weeks: readonly ReplyWeek[]; startAt: number | null; copy: AiPerformanceCopy; locale: Locale }) {
  const t = copy.replyTime;
  const x = (index: number) => chartX(index, weeks.length);
  const max = Math.max(1, ...weeks.map((week) => week.minutes ?? 0));
  const y = (minutes: number) => chartY(minutes, max, startAt !== null);
  const points = weeks.map((week, index) => ({ x: x(index), y: week.minutes === null ? null : y(week.minutes) }));

  const lines: string[][] = [[]];
  weeks.forEach((week, index) => {
    if (week.minutes === null) lines.push([]);
    else lines[lines.length - 1].push(`${x(index)},${y(week.minutes)}`);
  });

  const last = weeks.length - 1;
  const startX = startAt === null ? null : Math.max(0, x(startAt));
  // 마지막 값은 점 오른쪽 — 시작 표시가 그 자리를 지나면 위로 올린다.
  const lastAbove = startAt !== null && startAt > last;
  const startOnLeft = startAt !== null && startAt > last - 1.2;
  const label = fillText(t.aria, {
    weeks: weeks
      .map((week) => {
        const date = longDate(week.monday, locale);
        return week.minutes === null ? fillText(t.ariaNone, { date }) : fillText(t.ariaWeek, { date, time: durationText(week.minutes, t), n: week.answers });
      })
      .join(". "),
  });

  return (
    <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <line x1="0" x2={W} y1={CHART_BASE} y2={CHART_BASE} className="pf-axis" />
      {startX !== null ? (
        <>
          <line x1={startX} x2={startX} y1="8" y2={CHART_BASE} className="pf-start" />
          <text x={startOnLeft ? startX - 8 : startX + 8} y="16" textAnchor={startOnLeft ? "end" : "start"}>
            {t.start}
          </text>
        </>
      ) : null}
      {lines.map((points) => (points.length > 1 ? <polyline key={points[0]} points={points.join(" ")} className="pf-line" /> : null))}
      {weeks.map((week, index) => {
        const beside = index === last && !lastAbove;
        return (
          <g key={week.monday}>
            {week.minutes !== null ? (
              <>
                <circle cx={x(index)} cy={y(week.minutes)} r="4" className="pf-dot" />
                <text className="v" x={beside ? x(index) + 10 : x(index)} y={beside ? y(week.minutes) + 4 : labelBaseline(points, index, textWidth(durationText(week.minutes, t)) / 2)} textAnchor={beside ? "start" : "middle"}>
                  {durationText(week.minutes, t)}
                </text>
              </>
            ) : null}
            <text x={x(index)} y={CHART_BASE + 20} textAnchor="middle">
              {shortDate(week.monday, locale)}
            </text>
            <text x={x(index)} y={CHART_BASE + 38} textAnchor="middle">
              {countText(week.answers, copy, locale)}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
