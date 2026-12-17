"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { Dictionary } from "@/lib/i18n";
import {
  COMPARE_UNKNOWN_GAP_PP,
  FEW_BOOKINGS,
  emptyKind,
  monthNoteModel,
  UNKNOWN_KEY,
  averageStay,
  buildHeatmap,
  countryLabel,
  languageName,
  metricOf,
  monthShare,
  pctText,
  pctWhole,
  rankCountries,
  shareDelta,
  shareOf,
  sortedUnknownLanguages,
  topCountriesOfBuilding,
  unknownShare,
  HEAT_CUTS,
  type CountryAgg,
  type CountryMetric,
  type CountryMonth,
  EMPTY_MARK,
  barSize,
  compareState,
  diffOf,
  fixedText,
  knownBreakdown,
} from "@/lib/ops-countries";
import type { OpsCountriesData } from "@/lib/ops-countries-server";
import "./countries.css";

/**
 * 손님 나라 — PC(`/admin/ops/countries`)와 모바일(`/mobile/ops/countries`)이 같이 쓰는 부품. 확정 시안(캔버스 4Pv7aS5t…)대로.
 * 도메인 계약: docs/product/59-guest-country.md §4 · §5
 *
 * 숫자는 서버가 낸 합계(`OpsCountriesData`)를 그리기만 한다 — 손님 이름 · 전화번호 · 예약 id 는 이 화면에 오지 않는다.
 */
export type CountriesCopy = Dictionary["opsCountries"];

export type Ctx = { copy: CountriesCopy; tag: string; bName: (name: string) => string };

export const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((text, [key, value]) => text.replaceAll(`{${key}}`, String(value)), template);

export const nameOf = (ctx: Ctx, key: string) => countryLabel(key, ctx.tag, ctx.copy.usCa);
/** %p 증감 — 값이 없으면(비교 기준이 0) 「–」 만. */
const ppText = (copy: CountriesCopy, d: number | null) => {
  if (d === null) return EMPTY_MARK;
  const text = Math.abs(d).toFixed(1);
  return `${text === "0.0" ? "" : d >= 0 ? "+" : "−"}${text}${copy.ppUnit}`;
};
/** 선택한 칸(나라 · 건물)의 「예약 N건 · 평균 숙박 X박」 — 예약이 0 이면 평균은 「0.0박」이 아니라 빼고 예약 수만. */
export function detailSubText(copy: CountriesCopy, tag: string, cell: { count: number; fullNights: number }): string {
  const stay = averageStay(cell);
  return stay === null ? fill(copy.detailSubNoStay, { n: num(tag, cell.count) }) : fill(copy.detailSub, { n: num(tag, cell.count), stay: fixedText(stay) });
}

/** 「{v}건」 같은 문구에서 숫자 뒤 단위만. */
const unitOf = (template: string) => template.replace("{v}", "").replace("{n}", "");
const num = (tag: string, value: number) => value.toLocaleString(tag);
const bare = (value: number | null) => pctText(value).replace("%", "");

export function monthLabel(tag: string, month: string): string {
  const style = tag.startsWith("en") ? "short" : "numeric";
  return new Intl.DateTimeFormat(tag, { month: style, timeZone: "UTC" }).format(new Date(`${month}-15T00:00:00Z`));
}
export function monthLong(tag: string, month: string): string {
  return new Intl.DateTimeFormat(tag, { month: "long", timeZone: "UTC", year: "numeric" }).format(new Date(`${month}-15T00:00:00Z`));
}

// ── 숫자 줄(KPI) ──────────────────────────────────────────────────────

/** PC 다섯 칸(예약 · 숙박 · 평균 숙박 · 나라 · 나라를 아는 비율), 모바일 네 칸(평균 숙박 뺌). 비교 불가면 작년 줄을 접는다. */
export type KpiItem = { id: string; label: string; value: string; unit: string; sub: string };

/** KPI 칸 값 — 분모가 0 이면(예약 0 인 기간의 평균 숙박 · 아는 비율) 「–」만 보이고 단위는 붙이지 않는다. */
export function kpiItems(ctx: Ctx, data: OpsCountriesData, variant: "pc" | "mobile", metric: CountryMetric): KpiItem[] {
  const { copy, tag } = ctx;
  const { current, previous } = data;
  const cmp = compareState(data.current, data.previous, metric);
  const comparable = cmp.allowed;
  const hasPrev = previous.count > 0;
  // 증감을 숨겨도 작년 값(예약 · 숙박 · 평균 숙박)은 그대로 보인다 — 나라 수만 「비교 안 함」(문서 59 §5). 작년 예약이 0 이면 비운다.
  const prevText = (value: string) => (hasPrev ? fill(copy.lastYear, { v: value }) : "");
  const n = (v: number) => num(tag, v);
  // 아는 비율과 아래 출처 줄은 같은 기준(지금 고른 예약 수 | 박수)의 같은 분모 — 확인 + 번호 + 추정 = 아는 비율.
  const src = knownBreakdown(current, metric);
  const pctOf = (share: number | null) => fixedText(share, variant === "pc" ? 1 : 0);
  const stayNow = averageStay(current);
  const items: KpiItem[] = [
    { id: "bookings", label: copy.kpiBookings, sub: prevText(fill(copy.bookingsValue, { v: n(previous.count) })), unit: unitOf(copy.bookingsValue), value: n(current.count) },
    { id: "nights", label: copy.kpiNights, sub: prevText(fill(copy.nightsValue, { v: n(previous.nights) })), unit: unitOf(copy.nightsValue), value: n(current.nights) },
    {
      id: "stay",
      label: copy.kpiAvgStay,
      sub: averageStay(previous) === null ? "" : prevText(fill(copy.nightsValue, { v: fixedText(averageStay(previous)) })),
      unit: stayNow === null ? "" : unitOf(copy.nightsValue),
      value: fixedText(stayNow),
    },
    {
      id: "countries",
      label: copy.kpiCountries,
      // 모름이 크게 달라지면 나라 수도 비교하지 않는다.
      sub: comparable ? (hasPrev ? fill(copy.lastYear, { v: fill(copy.countriesValue, { n: n(previous.countries) }) }) : "") : cmp.reason === "unknown_gap" ? copy.noCompare : "",
      unit: unitOf(copy.countriesValue),
      value: n(current.countries),
    },
    {
      id: "known",
      label: copy.kpiKnown,
      sub: src.hasAny ? fill(copy.sourceLine, { a: pctOf(src.confirmed), b: pctOf(src.phone), c: pctOf(src.estimated) }).replace(/(\S) (\d[\d.]*%)/g, "$1\u00a0$2") : "",
      unit: src.known === null ? "" : "%",
      value: fixedText(src.known),
    },
  ];
  return variant === "mobile" ? items.filter((i) => i.id !== "stay") : items;
}

export function Kpis({ ctx, data, variant, metric = "bookings" }: { ctx: Ctx; data: OpsCountriesData; variant: "pc" | "mobile"; metric?: CountryMetric }) {
  const { copy } = ctx;
  const shown = kpiItems(ctx, data, variant, metric);
  // 「나라」 단위는 `{n}개국` 에서 숫자만 빼면 되고, 영어는 단위가 없다.
  return (
    <dl className={variant === "pc" ? "ocw-kpis cty-kp" : "cty-mkp"} title={copy.sourceHint}>
      {shown.map((item) => (
        <div className="ocw-kpi" key={item.id}>
          <dt className="l">{item.label}</dt>
          <dd className="v cty-num">
            {item.value}
            {item.unit.trim() && <small>{item.unit.trim()}</small>}
          </dd>
          <dd className="s">{item.sub}</dd>
        </div>
      ))}
    </dl>
  );
}

// ── 비교 불가 줄 ──────────────────────────────────────────────────────

/** 「모름 {now}% · 작년 {prev}%」 — 문구에 % 가 이미 있어 숫자만 넣는다(`%%` 방지). */
export function compareNums(copy: CountriesCopy, now: number | null, prev: number | null): string {
  return fill(copy.compareHiddenNums, { now: bare(now), prev: bare(prev) });
}

export function CompareBlock({ ctx, data, metric = "bookings" }: { ctx: Ctx; data: OpsCountriesData; metric?: CountryMetric }) {
  const cmp = compareState(data.current, data.previous, metric);
  if (cmp.allowed || cmp.reason !== "unknown_gap") return null;
  const now = unknownShare(data.current, metric);
  const prev = unknownShare(data.previous, metric);
  return (
    <p className="cty-blk" role="note">
      {(diffOf(now, prev) ?? 0) > 0 ? ctx.copy.compareHidden : ctx.copy.compareHiddenPrev}
      <span>{compareNums(ctx.copy, now, prev)}</span>
    </p>
  );
}

// ── 나라별 줄 계산 ────────────────────────────────────────────────────

const otherLabel = (copy: CountriesCopy, n: number) => fill(n === 1 ? copy.otherCountriesOne : copy.otherCountries, { n });

/** share 가 null 이면 분모가 0(예: 예약 0 인 기간을 예약 수 기준으로 봄) — 화면에는 「–」만. */
export type RankRow = { key: string; count: number; nights: number; stay: number | null; value: number; share: number | null; delta: number | null };

export const shareText = (share: number | null): string => pctText(share, 1);

export function rankModel(data: OpsCountriesData, metric: CountryMetric, limit: number) {
  const { current, previous } = data;
  const { known, unknown } = rankCountries(current, metric);
  const total = metric === "nights" ? current.nights : current.count;
  const compare = compareState(current, previous, metric).allowed;
  const prevTotal = metric === "nights" ? previous.nights : previous.count;
  const make = (key: string, cell: { count: number; nights: number; fullNights: number }): RankRow => {
    const value = metricOf(cell, metric);
    return {
      count: cell.count,
      delta: compare ? shareDelta(current, previous, key, metric) : null,
      key,
      nights: cell.nights,
      share: shareOf(value, total),
      stay: averageStay(cell),
      value,
    };
  };
  const top = known.slice(0, limit).map((r) => make(r.key, r));
  const rest = known.slice(limit).map((r) => make(r.key, r));
  const restValue = rest.reduce((s, r) => s + r.value, 0);
  const other: RankRow | null =
    rest.length === 0
      ? null
      : {
          count: rest.reduce((s, r) => s + r.count, 0),
          // 작년에만 있던 나라도 「그 밖」 작년 몫에 들어간다 — 위에 보이는 나라와 모름을 뺀 나머지가 그 밖이다.
          delta: compare
            ? (() => {
                const prevTop = top.reduce((s, r) => s + metricOf(previous.groups[r.key], metric), 0);
                const prevUnknown = metricOf(previous.groups[UNKNOWN_KEY], metric);
                return diffOf(shareOf(restValue, total), shareOf(prevTotal - prevTop - prevUnknown, prevTotal));
              })()
            : null,
          key: "__other",
          nights: rest.reduce((s, r) => s + r.nights, 0),
          share: shareOf(restValue, total),
          stay: averageStay({ count: known.slice(limit).reduce((s, r) => s + r.count, 0), fullNights: known.slice(limit).reduce((s, r) => s + r.fullNights, 0) }),
          value: rest.reduce((s, r) => s + r.value, 0),
        };
  // 모름 줄은 예약이나 박수가 하나라도 있으면 보인다 — 이어 묵는 손님만 있는 기간을 예약 수 기준으로 봐도(비중은 「–」) 줄은 남는다.
  const unk = unknown.count > 0 || unknown.nights > 0 ? make(UNKNOWN_KEY, unknown) : null;
  const max = Math.max(1, ...top.map((r) => r.value), other?.value ?? 0, unk?.value ?? 0);
  return { max, other, rest, top, unknown: unk };
}

/** 「모름」 펼침 줄 — 언어마다 보고 있는 기준(예약 수 | 박수)의 값 · 비중. 비중 합 = 모름 줄. */
export type LanguageRow = { language: string; count: number; value: number; share: number | null };
export function languageRows(data: OpsCountriesData, metric: CountryMetric): LanguageRow[] {
  const total = metric === "nights" ? data.current.nights : data.current.count;
  return sortedUnknownLanguages(data.current, metric)
    .map((l) => {
      const value = metric === "nights" ? l.nights : l.count;
      return { count: l.count, language: l.language, share: shareOf(value, total), value };
    })
    .sort((a, b) => {
      if ((a.language === "") !== (b.language === "")) return a.language === "" ? 1 : -1;
      return b.value - a.value || (a.language < b.language ? -1 : 1);
    });
}

// ── PC 나라별 비중 표 ─────────────────────────────────────────────────

export function RankTable({
  ctx,
  data,
  metric,
  limit,
  selected,
  onPick,
}: {
  ctx: Ctx;
  data: OpsCountriesData;
  metric: CountryMetric;
  limit: number;
  selected: string | null;
  onPick: (key: string) => void;
}) {
  const { copy, tag } = ctx;
  const [openOther, setOpenOther] = useState(false);
  const [openUnknown, setOpenUnknown] = useState(false);
  const model = rankModel(data, metric, limit);
  const showDelta = compareState(data.current, data.previous, metric).allowed;
  const languages = languageRows(data, metric);

  const line = (row: RankRow, opts: { label: string; kind: "country" | "other" | "unknown"; sub?: boolean; open?: boolean; onClick: () => void; gray?: boolean }) => {
    const on = opts.kind === "country" && selected === row.key;
    return (
      <tr aria-selected={opts.kind === "country" ? on : undefined} className={opts.sub ? "is-sub" : ""} data-on={on || undefined} key={`${opts.kind}-${row.key}`} onClick={opts.onClick}>
        <td>
          <button aria-expanded={opts.kind === "country" ? undefined : opts.open} aria-pressed={opts.kind === "country" ? on : undefined} type="button">
            {opts.kind !== "country" && (opts.open ? <ChevronDown aria-hidden="true" className="cty-chev" /> : <ChevronRight aria-hidden="true" className="cty-chev" />)}
            {opts.label}
          </button>
        </td>
        <td>
          <div className="cty-sh">
            <span className="cty-bar">
              <i data-gray={opts.gray || undefined} data-on={on || undefined} style={{ width: `${barSize(row.value, model.max, 100)}%` }} />
            </span>
            <b className="cty-num">{shareText(row.share)}</b>
          </div>
        </td>
        <td className="cty-num">{num(tag, row.count)}</td>
        <td className="cty-num q">{row.stay === null ? EMPTY_MARK : fill(copy.nightsValue, { v: fixedText(row.stay) })}</td>
        {showDelta && <td className="cty-num q">{row.delta === null ? "" : ppText(copy, row.delta)}</td>}
      </tr>
    );
  };

  return (
    <table className="cty-t">
      <colgroup>
        <col style={{ width: 172 }} />
        <col />
        <col style={{ width: 72 }} />
        <col style={{ width: 96 }} />
        {showDelta && <col style={{ width: 96 }} />}
      </colgroup>
      <thead>
        <tr>
          <th className="l">{copy.colCountry}</th>
          <th className="l">{copy.colShare}</th>
          <th>{copy.colBookings}</th>
          <th>{copy.colAvgStay}</th>
          {showDelta && <th>{copy.colChange}</th>}
        </tr>
      </thead>
      <tbody>
        {model.top.map((row) => line(row, { kind: "country", label: nameOf(ctx, row.key), onClick: () => onPick(row.key) }))}
        {model.other &&
          line(model.other, {
            gray: true,
            kind: "other",
            label: otherLabel(copy, model.rest.length),
            onClick: () => setOpenOther((v) => !v),
            open: openOther,
          })}
        {model.other && openOther && model.rest.map((row) => line(row, { kind: "country", label: nameOf(ctx, row.key), onClick: () => onPick(row.key), sub: true }))}
        {model.unknown &&
          line(model.unknown, { gray: true, kind: "unknown", label: copy.unknownName, onClick: () => setOpenUnknown((v) => !v), open: openUnknown })}
        {model.unknown &&
          openUnknown &&
          languages.map((l) => (
            <tr className="is-sub is-lang" key={`lang-${l.language}`}>
              <td>{l.language ? fill(copy.unknownByLanguage, { language: languageName(l.language, tag) }) : copy.unknownNoLanguage}</td>
              <td>
                <div className="cty-sh">
                  <span className="cty-bar">
                    <i data-gray="true" style={{ width: `${barSize(l.value, model.unknown!.value, barSize(model.unknown!.value, model.max, 100))}%` }} />
                  </span>
                  <b className="cty-num">{pctText(l.share)}</b>
                </div>
              </td>
              <td className="cty-num">{num(tag, l.count)}</td>
              <td />
              {showDelta && <td />}
            </tr>
          ))}
      </tbody>
    </table>
  );
}

// ── 달마다 비중 ───────────────────────────────────────────────────────

export function MonthBars({ ctx, months, countryKey, dense, highlight }: { ctx: Ctx; months: CountryMonth[]; countryKey: string; dense?: boolean; highlight?: string }) {
  const { copy, tag } = ctx;
  const shares = months.map((m) => monthShare(m, countryKey));
  const max = Math.max(...shares.map((v) => v ?? 0), 0.0001);
  const height = dense ? 88 : 104;
  const note = monthNoteModel(months);
  const label = nameOf(ctx, countryKey);
  return (
    <div className="cty-months" data-dense={dense || undefined}>
      <ol className="cty-mb">
        {months.map((m, index) => (
          <li data-peak={highlight === m.month || undefined} key={m.month}>
            <div aria-label={fill(copy.monthBarAria, { country: label, month: monthLong(tag, m.month), v: pctText(shares[index]) })} className="b" role="img">
              <em className="cty-num">{bare(shares[index])}</em>
              <i style={{ height: `${barSize(shares[index], max, height, 2)}px` }} />
            </div>
            <span className="mo">{dense ? String(Number(m.month.slice(5, 7))) : monthLabel(tag, m.month)}</span>
          </li>
        ))}
      </ol>
      {note.kind === "one" && (
        <p className="cty-ukl" role="note">
          {fill(copy.monthNote, { month: monthLabel(tag, note.month), v: note.percent })}
        </p>
      )}
      {note.kind === "many" && (
        <p className="cty-ukl" role="note">
          {fill(copy.monthNoteMany, { months: note.months.map((m) => monthLabel(tag, m)).join(" · ") })}
        </p>
      )}
    </div>
  );
}

// ── 나라 → 예약한 건물 ────────────────────────────────────────────────

export function CountryBuildings({ ctx, data, countryKey }: { ctx: Ctx; data: OpsCountriesData; countryKey: string }) {
  const { copy, tag } = ctx;
  const total = data.current.groups[countryKey]?.count ?? 0;
  const rows = Object.entries(data.current.byBuilding)
    .map(([name, cell]) => ({ count: cell.groups[countryKey] ?? 0, name }))
    .filter((r) => r.count > 0)
    .sort((a, b) => b.count - a.count);
  const max = Math.max(1, ...rows.map((r) => r.count));
  if (rows.length === 0) return <p className="cty-empty-s">{copy.detailNoData}</p>;
  return (
    <ul className="cty-bl">
      {rows.map((r) => (
        <li key={r.name}>
          <span>{ctx.bName(r.name)}</span>
          <span className="cty-bar">
            <i style={{ width: `${barSize(r.count, max, 100)}%` }} />
          </span>
          <b className="cty-num">{pctText(shareOf(r.count, total), 0)}</b>
          <small className="cty-num">{fill(copy.buildingBookings, { n: num(tag, r.count) })}</small>
        </li>
      ))}
    </ul>
  );
}

// ── 전체 건물과 비교(PC, 건물을 골랐을 때) ────────────────────────────

export function CompareAll({ ctx, current, overall, building }: { ctx: Ctx; current: CountryAgg; overall: CountryAgg; building: string }) {
  const { copy } = ctx;
  const keys = rankCountries(current, "bookings").known.slice(0, 8).map((r) => r.key);
  const pick = (agg: CountryAgg, key: string) => shareOf(agg.groups[key]?.count ?? 0, agg.count);
  return (
    <table className="cty-t cty-t--cmp">
      <colgroup>
        <col />
        <col style={{ width: 88 }} />
        <col style={{ width: 88 }} />
        <col style={{ width: 88 }} />
      </colgroup>
      <thead>
        <tr>
          <th className="l">{copy.colCountry}</th>
          <th>{ctx.bName(building)}</th>
          <th>{copy.heatTotal}</th>
          <th>{copy.colDiff}</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((key) => {
          const a = pick(current, key);
          const b = pick(overall, key);
          return (
            <tr key={key || "unknown"}>
              <td>{nameOf(ctx, key)}</td>
              <td className="cty-num">{pctText(a, 1)}</td>
              <td className="cty-num q">{pctText(b, 1)}</td>
              <td className="cty-num is-bold">{ppText(copy, diffOf(a, b))}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

// ── 건물 × 나라 분포(PC) ──────────────────────────────────────────────

const HEAT_BG = ["transparent", "#f6f3fe", "#ebe4fc", "#dacdf9", "#c5b0f5", "#ad92f0"];

export function Heatmap({ ctx, data }: { ctx: Ctx; data: OpsCountriesData }) {
  const { copy, tag } = ctx;
  const heat = buildHeatmap(data.current, 8, data.buildings);
  const anyFew = heat.rows.some((r) => r.few);
  // 예약이 0건인 건물 줄은 모든 칸이 「–」(내보내기와 같게). 예약이 있는 건물의 0 은 그대로 「0」.
  const cut = (v: number | null) => (v === 0 ? "0" : pctWhole(v, copy.shareUnderOne));
  const zero = (row: { count: number }, count: number, pct: number | null) => (row.count === 0 ? EMPTY_MARK : count === 0 ? <i className="z">0</i> : cut(pct));
  const renderRow = (row: (typeof heat.rows)[number], label: string, total?: boolean) => (
    <tr className={total ? "tot" : ""} key={total ? "total" : row.building}>
      <td className="l">{label}</td>
      <td className="n cty-num">{num(tag, row.count)}</td>
      {row.cells.map((c) => (
        <td key={c.key}>
          <span className="c cty-num" style={{ background: HEAT_BG[c.level] }}>
            {zero(row, c.count, c.pct)}
            {row.few && c.count > 0 && <small>{c.count}</small>}
          </span>
        </td>
      ))}
      <td>
        <span className="c cty-num is-muted">
          {zero(row, row.other.count, row.other.pct)}
          {row.few && row.other.count > 0 && <small>{row.other.count}</small>}
        </span>
      </td>
      <td>
        <span className="c cty-num is-muted">
          {zero(row, row.unknown.count, row.unknown.pct)}
          {row.few && row.unknown.count > 0 && <small>{row.unknown.count}</small>}
        </span>
      </td>
    </tr>
  );
  return (
    <>
      <div className="cty-gh">
        <b>{copy.heatTitle}</b>
        <span>
          {copy.heatHint}
          {anyFew ? fill(copy.heatHintFew, { n: FEW_BOOKINGS }) : ""}
        </span>
        <span aria-hidden="true" className="cty-sc">
          {HEAT_CUTS[0]}%
          {HEAT_BG.slice(1).map((bg) => (
            <i key={bg} style={{ background: bg }} />
          ))}
          {HEAT_CUTS[HEAT_CUTS.length - 1]}%+
        </span>
      </div>
      <table className="cty-x">
        <colgroup>
          <col style={{ width: 148 }} />
          <col style={{ width: 96 }} />
          {heat.keys.map((k) => (
            <col key={k} />
          ))}
          <col />
          <col />
        </colgroup>
        <thead>
          <tr>
            <th className="l">{copy.colBuilding}</th>
            <th className="n">{copy.colBookings}</th>
            {heat.keys.map((k) => (
              <th key={k}>{nameOf(ctx, k).split(copy.nameBreak).flatMap((part, i, all) => (i < all.length - 1 ? [part, copy.nameBreak, <wbr key={i} />] : [part]))}</th>
            ))}
            <th>{copy.heatOther}</th>
            <th>{copy.unknownName}</th>
          </tr>
        </thead>
        <tbody>
          {renderRow(heat.total, copy.heatTotal, true)}
          {heat.rows.map((row) => renderRow(row, ctx.bName(row.building)))}
        </tbody>
      </table>
    </>
  );
}

// ── 모바일: 나라 줄 · 건물 줄 ─────────────────────────────────────────

export function MobileRank({
  ctx,
  data,
  metric,
  limit,
  wide,
  onPick,
}: {
  ctx: Ctx;
  data: OpsCountriesData;
  metric: CountryMetric;
  limit: number;
  wide: boolean;
  onPick: (key: string) => void;
}) {
  const { copy, tag } = ctx;
  const [openOther, setOpenOther] = useState(false);
  const [openUnknown, setOpenUnknown] = useState(false);
  const model = rankModel(data, metric, limit);
  const showDelta = compareState(data.current, data.previous, metric).allowed;
  const languages = languageRows(data, metric);
  const row = (r: RankRow, label: string, opts: { kind: "country" | "other" | "unknown"; open?: boolean; onClick: () => void; sub?: boolean }) => (
    <button aria-expanded={opts.kind === "country" ? undefined : opts.open} className={`cty-mr${opts.sub ? " is-sub" : ""}`} key={`${opts.kind}-${r.key}`} onClick={opts.onClick} type="button">
      <span className="nm">{label}</span>
      <span className="cty-bar">
        <i data-gray={opts.kind !== "country" || undefined} style={{ width: `${barSize(r.value, model.max, 100)}%` }} />
      </span>
      <b className="cty-num">{pctText(r.share, 1)}</b>
      {showDelta && <em className="cty-num">{r.delta === null ? "" : ppText(copy, r.delta)}</em>}
      {opts.kind === "country" ? <ChevronRight aria-hidden="true" className="cty-chev" /> : opts.open ? <ChevronDown aria-hidden="true" className="cty-chev is-open" /> : <ChevronDown aria-hidden="true" className="cty-chev" />}
    </button>
  );
  return (
    <div className="cty-mrank" data-wide={wide || undefined} data-delta={showDelta || undefined}>
      <div aria-hidden="true" className="cty-mh">
        <span />
        <span>{copy.colShare}</span>
        {showDelta && <span>{copy.colChange}</span>}
        <span />
      </div>
      {model.top.map((r) => row(r, nameOf(ctx, r.key), { kind: "country", onClick: () => onPick(r.key) }))}
      {model.other && row(model.other, otherLabel(copy, model.rest.length), { kind: "other", onClick: () => setOpenOther((v) => !v), open: openOther })}
      {model.other && openOther && model.rest.map((r) => row(r, nameOf(ctx, r.key), { kind: "country", onClick: () => onPick(r.key), sub: true }))}
      {model.unknown && row(model.unknown, copy.unknownName, { kind: "unknown", onClick: () => setOpenUnknown((v) => !v), open: openUnknown })}
      {model.unknown &&
        openUnknown &&
        languages.map((l) => (
          <div className="cty-mr is-sub is-lang" key={`l-${l.language}`}>
            <span className="nm">{l.language ? fill(copy.unknownByLanguage, { language: languageName(l.language, tag) }) : copy.unknownNoLanguage}</span>
            <span />
            <b className="cty-num">{pctText(l.share)}</b>
            {showDelta && <em />}
            <span />
          </div>
        ))}
    </div>
  );
}

/** 건물마다 가장 많은 나라 셋. */
export function buildingTopRows(data: OpsCountriesData) {
  return Object.entries(data.current.byBuilding)
    .map(([name, cell]) => ({ cell, name }))
    .filter(({ cell }) => cell.count > 0)
    .sort((a, b) => b.cell.count - a.cell.count);
}

export function BuildingTop({ ctx, data, onPick }: { ctx: Ctx; data: OpsCountriesData; onPick: (building: string) => void }) {
  const { copy, tag } = ctx;
  const rows = buildingTopRows(data);
  return (
    <ul className="cty-mbl">
      {rows.map(({ cell, name }) => {
        const top = topCountriesOfBuilding(cell, 3);
        return (
          <li key={name}>
            <button onClick={() => onPick(name)} type="button">
              <span className="r1">
                <strong>{ctx.bName(name)}</strong>
                <small className="cty-num">{fill(copy.buildingBookings, { n: num(tag, cell.count) })}</small>
                <ChevronRight aria-hidden="true" className="cty-chev" />
              </span>
              <span className="r2 cty-num">
                {top.length === 0 ? copy.unknownName : top.map((t) => `${nameOf(ctx, t.key)} ${pctWhole(shareOf(t.count, cell.count), copy.shareUnderOne)}`).join(" · ")}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** 건물 시트 본문 — 나라별 비중(그 밖 · 모름은 회색) + 모름이 작년과 크게 다르면 안내. */
export function BuildingBody({ ctx, data, building }: { ctx: Ctx; data: OpsCountriesData; building: string }) {
  const { copy } = ctx;
  const cell = data.current.byBuilding[building];
  if (!cell || cell.count === 0) return <p className="cty-empty-s">{copy.detailNoData}</p>;
  const entries = Object.entries(cell.groups)
    .filter(([key]) => key !== UNKNOWN_KEY)
    .sort((a, b) => b[1] - a[1]);
  const top = entries.slice(0, 8);
  const otherCount = entries.slice(8).reduce((s, [, c]) => s + c, 0);
  const unknown = cell.groups[UNKNOWN_KEY] ?? 0;
  const max = Math.max(1, ...top.map(([, c]) => c), otherCount, unknown);
  const line = (label: string, count: number, gray: boolean, key: string) => (
    <li key={key}>
      <span>{label}</span>
      <span className="cty-bar">
        <i data-gray={gray || undefined} style={{ width: `${barSize(count, max, 100)}%` }} />
      </span>
      <b className="cty-num">{pctText(shareOf(count, cell.count), 1)}</b>
      <small className="cty-num">{fill(copy.buildingBookings, { n: num(ctx.tag, count) })}</small>
    </li>
  );
  const prevCell = data.previous.byBuilding[building];
  const now = shareOf(unknown, cell.count);
  const prev = prevCell && prevCell.count > 0 ? shareOf(prevCell.groups[UNKNOWN_KEY] ?? 0, prevCell.count) : null;
  const gapPp = diffOf(now, prev);
  const gap = gapPp !== null && Math.abs(gapPp) > COMPARE_UNKNOWN_GAP_PP;
  return (
    <>
      <ul className="cty-bl">
        {top.map(([key, count]) => line(nameOf(ctx, key), count, false, key))}
        {otherCount > 0 && line(copy.heatOther, otherCount, true, "__o")}
        {unknown > 0 && line(copy.unknownName, unknown, true, "__u")}
      </ul>
      {gap && (
        <p className="cty-blk" role="note">
          {(gapPp ?? 0) > 0 ? copy.compareHidden : copy.compareHiddenPrev}
          <span>{compareNums(copy, now, prev)}</span>
        </p>
      )}
    </>
  );
}

// ── 상태 · 각주 ───────────────────────────────────────────────────────

export function EmptyState({ copy, action, mobile, kind }: { copy: CountriesCopy; action?: ReactNode; mobile?: boolean; kind: NonNullable<ReturnType<typeof emptyKind>> }) {
  const none = kind === "noReservations";
  return (
    <div className="cty-empty" data-mobile={mobile || undefined} role="status">
      <p className="t">{none ? copy.empty : copy.emptyNoMatch}</p>
      <p className="s">{none ? (mobile ? copy.emptySubMobile : copy.emptySub) : copy.emptyNoMatchSub}</p>
      {none && action}
    </div>
  );
}

export function AllUnknownState({ copy, mobile }: { copy: CountriesCopy; mobile?: boolean }) {
  return (
    <div className="cty-empty" data-mobile={mobile || undefined} role="status">
      <p className="t">{copy.allUnknownTitle}</p>
      <p className="s">{copy.allUnknownBody}</p>
    </div>
  );
}

export function ErrorState({ copy, onRetry, mobile }: { copy: CountriesCopy; onRetry: () => void; mobile?: boolean }) {
  return (
    <div className="cty-empty" data-mobile={mobile || undefined} role="alert">
      <p className="t">{copy.errorTitle}</p>
      <p className="s">{copy.errorBody}</p>
      <button className="cty-btn" onClick={onRetry} type="button">
        {copy.retry}
      </button>
    </div>
  );
}

export function Footnote({ copy, mergeUsCa, showSourceHint }: { copy: CountriesCopy; mergeUsCa: boolean; showSourceHint?: boolean }) {
  // 「확인 · 번호 · 추정」의 뜻 — PC 는 숫자 칸 위에 올리면(title) 보이고, 손가락으로는 못 보니 모바일은 각주에 한 줄 더 적는다.
  return (
    <p className="cty-fn">
      {mergeUsCa ? `${copy.footnote} ${copy.footnoteUsCa}` : copy.footnote}
      {showSourceHint && ` ${copy.sourceHint}`}
    </p>
  );
}

export function emptyKindOf(data: OpsCountriesData) {
  return emptyKind({ companyHasReservations: data.companyHasReservations, periodCount: data.current.count + data.current.nights });
}

export function periodState(data: OpsCountriesData): "empty" | "allUnknown" | "ok" {
  // 예약 수와 박수가 모두 0 일 때만 빈 화면 — 이어 묵는 손님(예약 0 · 박수 있음)은 내용이 있다.
  if (data.current.count === 0 && data.current.nights === 0) return "empty";
  const knownCount = Object.entries(data.current.groups).filter(([key]) => key !== UNKNOWN_KEY).reduce((sum, [, c]) => sum + c.count + c.nights, 0);
  return knownCount === 0 ? "allUnknown" : "ok";
}
