"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { exportOpsCountriesReport, exportOpsCountriesWorkbook } from "@/app/admin/ops/countries/actions";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { AdminExportButtons } from "@/components/admin/shared/admin-export-buttons";
import { AdminMonthPicker } from "@/components/admin/shared/admin-month-picker";
import { FoldyLoader } from "@/components/shared/foldy-loader";
import { useBuildingName } from "@/components/shared/building-names";
import {
  AllUnknownState,
  CompareAll,
  CompareBlock,
  CountryBuildings,
  EmptyState,
  ErrorState,
  Footnote,
  Heatmap,
  Kpis,
  MonthBars,
  RankTable,
  fill,
  nameOf,
  emptyKindOf,
  detailSubText,
  periodState,
  type Ctx,
} from "@/components/ops/countries-sections";
import { useCountriesPick, type CountriesServerFilters } from "@/components/ops/use-countries-pick";
import "@/components/ops/countries.css";
import type { Dictionary } from "@/lib/i18n";
import { COUNTRY_MODES, compareState, metricOf, rankCountries, shiftCountriesRange, type CountryMetric } from "@/lib/ops-countries";
import type { CountriesBase, CountriesFilters } from "@/lib/ops-countries-view";
import { SALES_CHANNELS } from "@/lib/ops-sales-summary";
import { fiscalPeriodNumber, type RevenueMode, type RevenueRange } from "@/lib/ops-revenue";
import "./ops-occupancy-white.css";

/**
 * 손님 나라 — PC 콘솔. 확정 시안대로: 한 줄 도구 줄(가동률 · 매출과 같은 기간 조절) · 숫자 다섯 · 왼쪽 나라별 표 + 오른쪽 나라 패널 · 건물 × 나라 분포.
 * 도메인 계약: docs/product/59-guest-country.md §5
 */
type Copy = Dictionary["opsCountries"];
type RevenueCopy = Dictionary["opsRevenue"];
type SharedCopy = Dictionary["admin"]["shared"];

export function countriesHref(f: CountriesFilters, over: Partial<{ mode: RevenueMode; range: RevenueRange; basis: string; channel: string | null; building: string | null }> = {}): string {
  const mode = over.mode ?? f.mode;
  const range = over.range ?? f.range;
  const q = new URLSearchParams({ mode });
  if (mode === "month") q.set("ym", range.from.slice(0, 7));
  else q.set("from", range.from);
  if (mode === "custom") q.set("to", range.to);
  const basis = over.basis ?? f.basis;
  if (basis !== "checkin") q.set("basis", basis);
  const channel = over.channel === undefined ? f.channel : over.channel;
  if (channel) q.set("channel", channel);
  const building = over.building === undefined ? f.building : over.building;
  if (building) q.set("building", building);
  return `/admin/ops/countries?${q.toString()}`;
}

function shiftToMode(mode: RevenueMode, range: RevenueRange, today: string): RevenueRange {
  const base = range.to > today && range.from <= today ? today : range.to;
  return mode === "month" ? { from: `${base.slice(0, 7)}-01`, to: base } : { from: base, to: base };
}

/** 도구 줄의 글자 버튼 + 드롭다운 — 가동률의 `.ocw-inc` 와 같은 모양. */
function PickMenu({ disabled, title, summary, value, options, onPick }: { disabled?: boolean; title: string; summary: string; value: string; options: Array<{ value: string; label: string }>; onPick: (value: string) => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);
  return (
    <div className={`ocw-inc${open ? " open" : ""}`} ref={rootRef}>
      <button aria-expanded={open} aria-haspopup="dialog" className="ocw-inc__btn" disabled={disabled} onClick={() => setOpen((v) => !v)} title={title} type="button">
        <span className="t">{summary}</span>
        <ChevronDown aria-hidden="true" className="chev" />
      </button>
      {open && (
        <div aria-label={title} className="ocw-inc__menu" role="dialog">
          <div className="ocw-inc__hd">
            <span>{title}</span>
          </div>
          {options.map((o) => (
            <button
              aria-pressed={o.value === value}
              className={`ocw-inc__opt${o.value === value ? " on" : ""}`}
              key={o.value}
              onClick={() => {
                setOpen(false);
                if (o.value !== value) onPick(o.value);
              }}
              type="button"
            >
              <span aria-hidden="true" className="ck">
                {o.value === value && <Check />}
              </span>
              <span className="n">{o.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function OpsCountriesConsole({
  base,
  loading = false,
  filters: serverFilters,
  copy,
  rcopy,
  shared,
  localeTag,
  today,
}: {
  /** 건물 × 채널 합계. 읽는 중이거나 실패면 null. */
  base: CountriesBase | null;
  /** 숫자를 읽는 중 — 도구 줄만 먼저 보인다. */
  loading?: boolean;
  filters: CountriesServerFilters;
  copy: Copy;
  rcopy: RevenueCopy;
  shared: SharedCopy;
  localeTag: string;
  /** 회사 시간대의 오늘(서버가 구해 준다) — 읽기가 실패해도 같은 값이라 「진행 중」 · 기수 이동이 흔들리지 않는다. */
  today: string;
}) {
  const { data, filters, pick } = useCountriesPick(base, serverFilters);
  const bName = useBuildingName();
  const router = useRouter();
  const [navPending, startNav] = useTransition();
  const [metric, setMetric] = useState<CountryMetric>("bookings");
  const [country, setCountry] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const ctx: Ctx = { bName, copy, tag: localeTag };

  // 기간 · 필터가 바뀌면 고른 나라는 풀고 1위로 되돌린다(다른 숫자 위에 옛 선택이 남지 않게).
  const periodKey = `${filters.mode}|${filters.range.from}|${filters.range.to}|${filters.basis}|${filters.channel}|${filters.building}`;
  const [seenKey, setSeenKey] = useState(periodKey);
  if (seenKey !== periodKey) {
    setSeenKey(periodKey);
    setCountry(null);
  }

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast((current) => (current === text ? null : current)), 2000);
  };
  const go = (href: string) => startNav(() => router.push(href));
  const modeLabel: Record<string, string> = { custom: rcopy.modeCustom, fiscal: rcopy.modeFiscal, month: rcopy.modeMonth, week: rcopy.modeWeek, year: rcopy.modeYear };
  const rangePickerLabels = {
    apply: shared.dateApply,
    nextMonth: shared.dateNextMonth,
    pickMonth: shared.datePickMonth,
    pickYear: shared.datePickYear,
    prevMonth: shared.datePrevMonth,
    reset: shared.dateReset,
    thisMonth: shared.dateThisMonth,
    typeEnd: shared.dateTypeEnd,
    typeStart: shared.dateTypeStart,
  };
  // 화면에 보이는 건물은 목록과 맞춘 값(`data.building`) — 주소에 없는 건물 이름이 그대로 보이지 않게.
  const building = data ? data.building : null;
  const monthLongText = (m: string) => new Intl.DateTimeFormat(localeTag, { month: "long", timeZone: "UTC", year: "numeric" }).format(new Date(`${m}-15T00:00:00Z`));
  const monthShort = (date: string) => new Intl.DateTimeFormat(localeTag, { month: "short", timeZone: "UTC", year: "numeric" }).format(new Date(`${date.slice(0, 7)}-15T00:00:00Z`));
  const dayLabel = (date: string, withYear: boolean) =>
    new Intl.DateTimeFormat(localeTag, { day: "numeric", month: "short", timeZone: "UTC", ...(withYear ? { year: "numeric" } : {}) }).format(new Date(`${date}T00:00:00Z`));
  const rangeLabel = (mode: RevenueMode, range: RevenueRange) => {
    if (mode === "month") return monthLongText(range.from.slice(0, 7));
    if (mode === "fiscal") {
      return fill(rcopy.fiscalLabel, {
        from: range.from.slice(0, 7).replace("-", "."),
        n: fiscalPeriodNumber(Number(range.from.slice(0, 4))),
        to: range.to.slice(0, 7).replace("-", "."),
      });
    }
    if (mode === "year") return range.from.slice(0, 4);
    const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
    return `${dayLabel(range.from, true)} – ${dayLabel(range.to, !sameYear)}`;
  };
  const prevRange = shiftCountriesRange(filters.mode, filters.range, -1, today);
  const nextRange = shiftCountriesRange(filters.mode, filters.range, 1, today);
  const state = data ? periodState(data) : "error";
  const inProgress = filters.range.to >= today && filters.range.from <= today;
  const channelName: Record<string, string> = { airbnb: copy.channelAirbnb, booking: copy.channelBooking, direct: copy.channelDirect, other: copy.channelOther };
  const exportInput = { basis: filters.basis, building, channel: filters.channel, metric, mode: filters.mode, range: filters.range };

  const topKey = data ? rankCountries(data.current, metric).known[0]?.key ?? null : null;
  const hasCountry = (key: string | null) => key !== null && data !== null && metricOf(data.current.groups[key], "bookings") + metricOf(data.current.groups[key], "nights") > 0;
  const activeKey = hasCountry(country) ? country : topKey;
  const activeCell = data && activeKey ? data.current.groups[activeKey] : undefined;

  return (
    <div className={`ocw cty${navPending ? " is-pending" : ""}`}>
      <div className="ocw-bar">
        <div aria-label={copy.metricLabel} className="ocw-seg" role="group">
          {(["bookings", "nights"] as const).map((key) => (
            <button aria-pressed={metric === key} className={metric === key ? "on" : ""} disabled={loading} key={key} onClick={() => setMetric(key)} type="button">
              {key === "bookings" ? copy.metricBookings : copy.metricNights}
            </button>
          ))}
        </div>
        <div className="ocw-seg" role="tablist" aria-label={copy.periodLabel}>
          {COUNTRY_MODES.map((mode) => (
            <Link
              aria-selected={mode === filters.mode}
              className={mode === filters.mode ? "on" : ""}
              href={countriesHref(filters, { mode, range: mode === "custom" ? filters.range : shiftToMode(mode, filters.range, today) })}
              key={mode}
              role="tab"
            >
              {modeLabel[mode]}
            </Link>
          ))}
        </div>
        <div className="ocw-period">
          {filters.mode === "month" ? (
            <AdminMonthPicker
              basePath="/admin/ops/countries"
              labels={{
                nextMonth: shared.dateNextMonth,
                nextYear: shared.dateNextYear,
                open: shared.dateSelect,
                prevMonth: shared.datePrevMonth,
                prevYear: shared.datePrevYear,
                thisMonth: shared.dateThisMonth,
              }}
              localeTag={localeTag}
              preserveQueryKeys={["mode", "basis", "channel", "building"]}
              ym={filters.range.from.slice(0, 7)}
            />
          ) : filters.mode === "custom" ? (
            <AdminDateRangePicker
              ariaLabel={shared.pickRange}
              from={filters.range.from}
              labels={rangePickerLabels}
              localeTag={localeTag}
              onChange={(from, to) => {
                if (from && to) go(countriesHref(filters, { mode: "custom", range: { from, to } }));
              }}
              to={filters.range.to}
            />
          ) : (
            <>
              <Link aria-label={rcopy.prev} className="ocw-arw" href={countriesHref(filters, { range: prevRange })}>
                <ChevronLeft aria-hidden="true" />
              </Link>
              <span className="ocw-plabel">{rangeLabel(filters.mode, filters.range)}</span>
              <Link aria-label={rcopy.next} className="ocw-arw" href={countriesHref(filters, { range: nextRange })}>
                <ChevronRight aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
        <div className="ocw-bar__rest">
          {inProgress && <span className="ocw-phase">{copy.inProgress}</span>}
          <div className="ocw-tools">
            <PickMenu
              disabled={loading}
              onPick={(v) => go(countriesHref(filters, { basis: v }))}
              options={[
                { label: copy.basisCheckin, value: "checkin" },
                { label: copy.basisBooking, value: "booking" },
              ]}
              summary={filters.basis === "checkin" ? copy.basisCheckin : copy.basisBooking}
              title={copy.basisLabel}
              value={filters.basis}
            />
            <PickMenu
              disabled={loading}
              onPick={(v) => pick(countriesHref(filters, { channel: v === "all" ? null : v }))}
              options={[{ label: copy.channelAll, value: "all" }, ...SALES_CHANNELS.map((c) => ({ label: channelName[c] ?? c, value: c }))]}
              summary={filters.channel ? (channelName[filters.channel] ?? filters.channel) : copy.channelAll}
              title={copy.channelLabel}
              value={filters.channel ?? "all"}
            />
            {loading && <PickMenu disabled onPick={() => {}} options={[]} summary={filters.building ? copy.buildingLabel : copy.buildingAll} title={copy.buildingLabel} value="" />}
            {data && data.buildings.length > 0 && (
              <PickMenu
                onPick={(v) => pick(countriesHref(filters, { building: v === "all" ? null : v }))}
                options={[{ label: copy.buildingAll, value: "all" }, ...data.buildings.map((b) => ({ label: bName(b), value: b }))]}
                summary={building ? bName(building) : copy.buildingAll}
                title={copy.buildingLabel}
                value={building ?? "all"}
              />
            )}
            <AdminExportButtons
              disabled={!data || state === "empty"}
              labels={shared}
              onExportPdf={() => exportOpsCountriesReport(exportInput)}
              onExportXls={() => exportOpsCountriesWorkbook(exportInput)}
              onToast={flash}
            />
          </div>
        </div>
      </div>

      <div className="ocw-body">
        {loading ? (
          <FoldyLoader />
        ) : !data ? (
          <ErrorState copy={copy} onRetry={() => startNav(() => router.refresh())} />
        ) : state === "empty" ? (
          <EmptyState
            kind={emptyKindOf(data)!}
            action={
              <Link className="cty-btn" href="/admin/settings/integrations">
                {copy.emptyCta}
              </Link>
            }
            copy={copy}
          />
        ) : (
          <>
            <Kpis ctx={ctx} data={data} metric={metric} variant="pc" />
            <CompareBlock ctx={ctx} data={data} metric={metric} />
            {state === "allUnknown" ? (
              <AllUnknownState copy={copy} />
            ) : (
              <>
                <div className="cty-grid">
                  <section aria-labelledby="cty-rank-h">
                    <div className="cty-h">
                      <b id="cty-rank-h">{copy.rankTitle}</b>
                      <span>
                        {compareState(data.current, data.previous, metric).allowed
                          ? monthShort(data.previousRange.from) === monthShort(data.previousRange.to)
                            ? fill(copy.compareLineOne, { from: monthShort(data.previousRange.from) })
                            : fill(copy.compareLine, { from: monthShort(data.previousRange.from), to: monthShort(data.previousRange.to) })
                          : copy.rankHint}
                      </span>
                    </div>
                    <RankTable ctx={ctx} data={data} limit={12} metric={metric} onPick={setCountry} selected={activeKey} />
                  </section>
                  {activeKey && activeCell && (
                    <aside aria-label={nameOf(ctx, activeKey)}>
                      <div className="cty-panel-t">
                        <h2>{nameOf(ctx, activeKey)}</h2>
                        <span className="cty-num">{detailSubText(copy, localeTag, activeCell)}</span>
                      </div>
                      <div className="cty-h">
                        <b>{copy.monthsTitle}</b>
                        <span>%</span>
                      </div>
                      <MonthBars countryKey={activeKey} ctx={ctx} highlight={filters.mode === "month" ? filters.range.from.slice(0, 7) : undefined} months={data.months} />
                      {building && data.overall ? (
                        <>
                          <div className="cty-h">
                            <b>{copy.compareAllTitle}</b>
                            <span>{copy.compareAllHint}</span>
                          </div>
                          <CompareAll building={building} ctx={ctx} current={data.current} overall={data.overall} />
                        </>
                      ) : (
                        <>
                          <div className="cty-h">
                            <b>{copy.detailBuildings}</b>
                            <span>{copy.detailBuildingsHint}</span>
                          </div>
                          <CountryBuildings countryKey={activeKey} ctx={ctx} data={data} />
                        </>
                      )}
                    </aside>
                  )}
                </div>
                {!building && <Heatmap ctx={ctx} data={data} />}
              </>
            )}
            <Footnote copy={copy} mergeUsCa={data.mergeUsCa} />
          </>
        )}
      </div>
      {toast && (
        <div className="ocw-toast" role="status">
          {toast}
        </div>
      )}
    </div>
  );
}
