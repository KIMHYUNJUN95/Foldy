"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown } from "lucide-react";
import { shiftMonthKey } from "@/components/admin/shared/admin-month-key";
import {
  AllUnknownState,
  BuildingBody,
  CompareBlock,
  BuildingTop,
  buildingTopRows,
  CountryBuildings,
  EmptyState,
  ErrorState,
  Footnote,
  Kpis,
  MobileRank,
  MonthBars,
  nameOf,
  emptyKindOf,
  detailSubText,
  periodState,
  type Ctx,
} from "@/components/ops/countries-sections";
import "@/components/ops/countries.css";
import { useCountriesPick, type CountriesServerFilters } from "@/components/ops/use-countries-pick";
import { FoldyLoader } from "@/components/shared/foldy-loader";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useIsTablet } from "@/components/shell/split-list";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import { lastTwelveFullMonths, type CountryMetric } from "@/lib/ops-countries";
import type { CountriesBase, CountriesFilters } from "@/lib/ops-countries-view";
import { SALES_CHANNELS } from "@/lib/ops-sales-summary";
import { localizeBuildingName } from "@/lib/room-label-normalization";
import "./mobile-countries.css";

/**
 * 모바일 손님 나라 — 확정 시안(ph-main · ph-cty · ph-bld · fo-main · ta-main)대로.
 * 글자 필터 셋(기간 · 건물 · 채널) → 숫자 넷 → 나라별 비중(누르면 시트) → 건물별 가장 많은 나라 셋(누르면 시트).
 * 도메인 계약: docs/product/59-guest-country.md §5. 대시보드로 가는 링크는 두지 않는다.
 */
const BASE_PATH = "/mobile/ops/countries";

type Copy = Dictionary["opsCountries"];
type Sheet = "period" | "building" | "channel" | null;
type PeriodOption = { id: string; label: string; query: Record<string, string> };

function href(f: CountriesFilters, over: { period?: Record<string, string>; basis?: string; channel?: string | null; building?: string | null }): string {
  const q = new URLSearchParams(over.period ?? periodQuery(f));
  const basis = over.basis ?? f.basis;
  if (basis !== "checkin") q.set("basis", basis);
  const channel = over.channel === undefined ? f.channel : over.channel;
  if (channel) q.set("channel", channel);
  const building = over.building === undefined ? f.building : over.building;
  if (building) q.set("building", building);
  const s = q.toString();
  return s ? `${BASE_PATH}?${s}` : BASE_PATH;
}

function periodQuery(f: CountriesFilters): Record<string, string> {
  if (f.mode === "month") return { mode: "month", ym: f.range.from.slice(0, 7) };
  if (f.mode === "custom") return { from: f.range.from, mode: "custom", to: f.range.to };
  return { from: f.range.from, mode: f.mode };
}

export function MobileCountries({
  base,
  loading = false,
  filters: serverFilters,
  copy,
  localeTag,
  buildingLabels,
  today,
}: {
  /** 건물 × 채널 합계. 읽는 중이거나 실패면 null. */
  base: CountriesBase | null;
  /** 숫자를 읽는 중 — 제목과 필터 줄만 먼저 보인다. */
  loading?: boolean;
  filters: CountriesServerFilters;
  copy: Copy;
  localeTag: string;
  buildingLabels: Record<string, string>;
  /** 회사 시간대의 오늘(서버가 구한다) — 읽기가 실패해도 기간 끝으로 바뀌지 않는다. */
  today: string;
}) {
  const { data, filters, pick: pickHref } = useCountriesPick(base, serverFilters);
  const bName = (name: string) => localizeBuildingName(name, buildingLabels);
  const ctx: Ctx = { bName, copy, tag: localeTag };
  const router = useRouter();
  const isTablet = useIsTablet();
  const [pending, startNav] = useTransition();
  const [sheet, setSheet] = useState<Sheet>(null);
  const [metric, setMetric] = useState<CountryMetric>("bookings");
  const [country, setCountry] = useState<string | null>(null);
  const [building, setBuilding] = useState<string | null>(null);

  const go = (to: string) => startNav(() => router.push(to));
  // 보이는 건물은 목록과 맞춘 값(`data.building`) — 주소에 아무 이름이나 넣어도 그대로 보이지 않게.
  const shownBuilding = data ? data.building : null;
  const inProgress = filters.range.to >= today && filters.range.from <= today;
  const thisMonth = today.slice(0, 7);
  const lastMonth = shiftMonthKey(thisMonth, -1);
  const lastYear = String(Number(today.slice(0, 4)) - 1);
  const last12 = lastTwelveFullMonths(today);
  const options: PeriodOption[] = [
    { id: "last12", label: copy.periodLast12, query: {} },
    { id: "thisYear", label: copy.periodThisYear, query: { from: `${today.slice(0, 4)}-01-01`, mode: "year" } },
    { id: "lastYear", label: copy.periodLastYear, query: { from: `${lastYear}-01-01`, mode: "year" } },
    { id: "thisMonth", label: copy.periodThisMonth, query: { mode: "month", ym: thisMonth } },
    { id: "lastMonth", label: copy.periodLastMonth, query: { mode: "month", ym: lastMonth } },
  ];
  const isLast12 = filters.mode === "custom" && filters.range.from === last12.from && filters.range.to === last12.to;
  const sameQuery = (o: PeriodOption) => {
    if (o.id === "last12") return isLast12;
    const q = periodQuery(filters);
    return Object.entries(o.query).every(([k, v]) => q[k] === v) && filters.mode === o.query.mode;
  };
  const currentOption = options.find(sameQuery);
  // 직접 고른 기간은 숫자만 · 연도 두 자리(25.3.5 – 26.10.28)로 짧게 — 390 폭에서 필터 세 개가 한 줄에 들어가게. 같은 해면 뒤쪽 연도를 뺀다.
  const ymd = (d: string, year: boolean) => `${year ? `${d.slice(2, 4)}.` : ""}${Number(d.slice(5, 7))}.${Number(d.slice(8, 10))}`;
  const shortRange = (from: string, to: string) => `${ymd(from, true)} – ${ymd(to, from.slice(0, 4) !== to.slice(0, 4))}`;
  const periodText = currentOption?.label ?? shortRange(filters.range.from, filters.range.to);

  const channelName: Record<string, string> = { airbnb: copy.channelAirbnb, booking: copy.channelBooking, direct: copy.channelDirect, other: copy.channelOther };
  const state = data ? periodState(data) : "error";
  const limit = isTablet ? 10 : 8;
  const buildings = data?.buildings ?? [];

  const pick = (value: string | null, apply: (v: string | null) => string, close: () => void, current: string | null, move: (to: string) => void) => {
    haptic("light");
    close();
    if (value !== current) move(apply(value));
  };

  const filterButton = (id: Exclude<Sheet, null>, label: string) => (
    <button aria-haspopup="dialog" disabled={loading} key={id} onClick={() => setSheet(id)} type="button">
      {label}
      <ChevronDown aria-hidden="true" />
    </button>
  );

  const sheetOptions = (rows: Array<{ value: string | null; label: string }>, current: string | null, apply: (v: string | null) => string, close: () => void, move: (to: string) => void) => (
    <div className="cty-sheet">
      {rows.map((o) => (
        <button aria-pressed={o.value === current} className="cty-opt" key={o.value ?? "all"} onClick={() => pick(o.value, apply, close, current, move)} type="button">
          <span>{o.label}</span>
          {o.value === current && <Check aria-hidden="true" />}
        </button>
      ))}
    </div>
  );

  const rank = data && (
    <section className="cty-ms is-v">
      <div className="cty-msh">
        <h2>{copy.rankTitle}</h2>
        <div aria-label={copy.metricLabel} className="cty-mseg" role="group">
          {(["bookings", "nights"] as const).map((key) => (
            <button
              aria-pressed={metric === key}
              key={key}
              onClick={() => {
                if (metric !== key) haptic("light");
                setMetric(key);
              }}
              type="button"
            >
              {key === "bookings" ? copy.metricBookings : copy.metricNights}
            </button>
          ))}
        </div>
      </div>
      <MobileRank ctx={ctx} data={data} limit={limit} metric={metric} onPick={setCountry} wide={isTablet} />
    </section>
  );
  // 내용 없는 구역은 제목만 남기지 않는다(예약 0 인 기간을 예약 수 기준으로 볼 때).
  const byBuilding = data && data.buildings.length > 0 && buildingTopRows(data).length > 0 && (
    <section className="cty-ms">
      <div className="cty-msh">
        <div>
          <h2>{copy.buildingsTitle}</h2>
          <p>{copy.buildingsHint}</p>
        </div>
      </div>
      <BuildingTop ctx={ctx} data={data} onPick={setBuilding} />
    </section>
  );

  const activeCell = data && country ? data.current.groups[country] : undefined;

  return (
    <div className={`cty cty-m moc-c${pending ? " is-pending" : ""}`}>
      <h1>{copy.title}</h1>
      {(loading || (data && (state !== "empty" || emptyKindOf(data) === "noMatch"))) && (
        <div className="cty-mf">
          {filterButton("period", currentOption?.id === "last12" ? copy.periodLast12Short : periodText)}
          {(loading || buildings.length > 0) && filterButton("building", shownBuilding ? bName(shownBuilding) : loading && filters.building ? copy.buildingLabel : copy.buildingAllShort)}
          {filterButton("channel", filters.channel ? (channelName[filters.channel] ?? filters.channel) : copy.channelAllShort)}
        </div>
      )}
      {data && state !== "empty" && inProgress && <p className="cty-mp">{copy.inProgress}</p>}
      {loading ? (
        <FoldyLoader />
      ) : !data ? (
        <ErrorState copy={copy} mobile onRetry={() => startNav(() => router.refresh())} />
      ) : state === "empty" ? (
        <EmptyState copy={copy} kind={emptyKindOf(data)!} mobile />
      ) : (
        <div className={isTablet ? "cty-m-wide" : undefined}>
          <Kpis ctx={ctx} data={data} metric={metric} variant="mobile" />
          <CompareBlock ctx={ctx} data={data} metric={metric} />
          {state === "allUnknown" ? (
            <AllUnknownState copy={copy} mobile />
          ) : isTablet ? (
            <>
              <div>{rank}</div>
              <div>{byBuilding}</div>
            </>
          ) : (
            <>
              {rank}
              {byBuilding}
            </>
          )}
          <Footnote copy={copy} mergeUsCa={data.mergeUsCa} showSourceHint />
        </div>
      )}

      {sheet === "period" && (
        <BottomSheet ariaLabel={copy.periodLabel} onClose={() => setSheet(null)}>
          {({ close }) =>
            sheetOptions(
              options.map((o) => ({ label: o.label, value: o.id })),
              currentOption?.id ?? null,
              (v) => href(filters, { period: options.find((o) => o.id === v)?.query ?? {} }),
              close,
              go,
            )
          }
        </BottomSheet>
      )}
      {sheet === "building" && (
        <BottomSheet ariaLabel={copy.buildingLabel} onClose={() => setSheet(null)}>
          {({ close }) =>
            sheetOptions(
              [{ label: copy.buildingAll, value: null }, ...buildings.map((b) => ({ label: bName(b), value: b }))],
              shownBuilding,
              (v) => href(filters, { building: v }),
              close,
              pickHref,
            )
          }
        </BottomSheet>
      )}
      {sheet === "channel" && (
        <BottomSheet ariaLabel={copy.channelLabel} onClose={() => setSheet(null)}>
          {({ close }) =>
            sheetOptions(
              [{ label: copy.channelAll, value: null }, ...SALES_CHANNELS.map((c) => ({ label: channelName[c] ?? c, value: c }))],
              filters.channel,
              (v) => href(filters, { channel: v }),
              close,
              pickHref,
            )
          }
        </BottomSheet>
      )}
      {data && country && activeCell && (
        <BottomSheet ariaLabel={nameOf(ctx, country)} onClose={() => setCountry(null)}>
          {() => (
            <div className="cty-sheet">
              <h3>{nameOf(ctx, country)}</h3>
              <p className="sub cty-num">
                {periodText} · {detailSubText(copy, localeTag, activeCell)}
              </p>
              <h4>{copy.monthsTitle} (%)</h4>
              <MonthBars countryKey={country} ctx={ctx} dense highlight={filters.mode === "month" ? filters.range.from.slice(0, 7) : undefined} months={data.months} />
              <h4>{copy.detailBuildings}</h4>
              <CountryBuildings countryKey={country} ctx={ctx} data={data} />
            </div>
          )}
        </BottomSheet>
      )}
      {data && building && (
        <BottomSheet ariaLabel={bName(building)} onClose={() => setBuilding(null)}>
          {() => (
            <div className="cty-sheet">
              <h3>{bName(building)}</h3>
              {data.current.byBuilding[building] && (
                <p className="sub cty-num">
                  {periodText} · {detailSubText(copy, localeTag, data.current.byBuilding[building])}
                </p>
              )}
              <h4>{copy.rankTitle}</h4>
              <BuildingBody building={building} ctx={ctx} data={data} />
            </div>
          )}
        </BottomSheet>
      )}
    </div>
  );
}
