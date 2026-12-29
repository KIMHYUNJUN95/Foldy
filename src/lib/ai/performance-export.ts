import type { AdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminTableSheet } from "@/lib/admin-table-workbook";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { durationText, fillText, longDate, numberText, topicName, visibleParts } from "@/lib/ai/performance-format";
import { percentOf, type PerformanceView } from "@/lib/ai/performance-model";
import { ymdShift } from "@/lib/tokyo-date";

const NONE = "—";

/** 성과 내보내기 표(Excel · PDF 같은 입력) — 처리 결과 · 주제별(모두) · 첫 답변 시간 · 다른 점. 화면과 같은 숫자이고 고객 글은 없다. */
export function buildPerformanceSheets(view: PerformanceView, meta: AdminExportMeta): AdminTableSheet[] {
  const { locale } = meta;
  const copy = aiPerformanceDictionary[locale];
  const modes = aiAutoReplyDictionary[locale].modes;
  const x = copy.export;
  const t = copy.topics;
  const n = (value: number) => numberText(value, locale);
  const pct = (value: number | null) => (value === null ? t.collecting : `${value}%`);
  const base = { colNoLabel: meta.shared.colNo, totalLabel: meta.shared.exportTotalLabel };
  const rangeLabel = `${view.period.from} – ${view.period.to}`;
  const sheets: AdminTableSheet[] = [
    {
      ...base,
      sheetName: copy.parts.title.replace(/[?？]/g, "").slice(0, 31),
      title: copy.parts.title,
      rangeLabel,
      columns: [
        { key: "part", label: x.part, width: 40, printWidth: 56, wrap: true },
        { key: "count", label: x.count, width: 14, printWidth: 22, bold: true },
        { key: "share", label: x.share, width: 12, printWidth: 16 },
      ],
      rows: visibleParts(view, copy.parts).map((row) => ({ part: row.name, count: n(row.n), share: `${percentOf(row.n, view.total)}%` })),
      totals: { count: n(view.total) },
    },
  ];
  if (view.topics.length > 0) {
    sheets.push({
      ...base,
      sheetName: t.title.slice(0, 31),
      title: `${t.title} (${t.scoreNote.replace(/[.。]$/, "")})`,
      rangeLabel,
      columns: [
        { key: "topic", label: t.columns.topic, width: 28, printWidth: 24, wrap: true },
        { key: "made", label: t.columns.made, width: 16, printWidth: 12, bold: true },
        { key: "unanswered", label: t.columns.unanswered, width: 16, printWidth: 12, bold: true },
        { key: "comparisons", label: t.columns.comparisons, width: 14, printWidth: 11 },
        { key: "match", label: t.columns.match, width: 12, printWidth: 11 },
        { key: "reask", label: t.columns.reask, width: 16, printWidth: 11 },
        { key: "mode", label: t.columns.mode, width: 22, printWidth: 14, wrap: true },
      ],
      rows: view.topics.map((row) => ({
        topic: topicName(row, t),
        made: n(row.made),
        unanswered: n(row.unanswered),
        comparisons: n(row.comparisons),
        match: pct(row.matchPct),
        reask: pct(row.reaskPct),
        mode: row.mode === null ? NONE : row.mode === "staff" ? t.staffOnly : modes[row.mode].name,
      })),
      totals: { made: n(view.parts.auto + view.parts.prepared), unanswered: n(view.parts.nokb) },
    });
  }
  sheets.push({
    ...base,
    sheetName: copy.replyTime.title.slice(0, 31),
    title: copy.replyTime.title,
    // 고른 기간이 아니라 표에 있는 주들의 첫날 – 끝날.
    rangeLabel: `${view.weeks[0].monday} – ${ymdShift(view.weeks[view.weeks.length - 1].monday, 6)}`,
    columns: [
      { key: "week", label: x.week, width: 18, printWidth: 34 },
      { key: "median", label: x.median, width: 26, printWidth: 36, bold: true },
      { key: "answers", label: x.answers, width: 14, printWidth: 24 },
    ],
    rows: view.weeks.map((week) => ({
      week: `${week.monday} (${longDate(week.monday, locale)})`,
      median: week.minutes === null ? NONE : durationText(week.minutes, copy.replyTime),
      answers: n(week.answers),
    })),
    totals: { answers: n(view.weeks.reduce((sum, week) => sum + week.answers, 0)) },
  });
  const { match } = view;
  if (match.samples > 0) {
    const summary = match.matchPct === null ? fillText(copy.match.ratio, { c: n(match.samples), s: n(match.same) }) : `${match.matchPct}%`;
    sheets.push({
      ...base,
      sheetName: copy.match.title.slice(0, 31),
      title: `${copy.match.title} ${summary}`,
      rangeLabel: copy.match.period,
      columns: [
        { key: "difference", label: x.difference, width: 30, printWidth: 60 },
        { key: "count", label: x.count, width: 14, printWidth: 34, bold: true },
      ],
      rows: match.differences.map((row) => ({ difference: copy.match.differences[row.code], count: n(row.n) })),
      totals: { count: n(match.samples - match.same) },
    });
  }
  return sheets;
}
