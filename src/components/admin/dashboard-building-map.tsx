"use client";

import { getMapTerms } from "@/lib/dashboard-map-terms";
import { VillageModel } from "./village-model";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { BuildingMapCopy, MapBadge } from "@/components/calendar/building-map/building-map";
import type { DashboardBuildingMap as MapData, DashBuilding, DashFeedItem } from "@/lib/admin-building-map";
import type { Dictionary } from "@/lib/i18n";
import { useBuildingCatalog } from "@/components/shared/building-names";
import "./dashboard-building-map.css";

type ConsoleCopy = Dictionary["admin"]["console"];
type MapKey = Extract<keyof ConsoleCopy, `dhMap${string}`> | "dhRealtime" | "dhCleaningLink";
/** 이 카드가 쓰는 문구만(콘솔 사전엔 함수 값이 있어 통째로 클라이언트에 못 넘긴다). */
export type MapCardCopy = Pick<ConsoleCopy, MapKey>;
type Console = MapCardCopy;
type Filter = "status" | "cleaning" | "inout";

export function DashboardBuildingMap({
  data,
  c: original,
  mapCopy: originalMap,
  locale,
  mobile = false,
}: {
  data: MapData;
  c: Console;
  mapCopy: BuildingMapCopy;
  locale: string;
  mobile?: boolean;
}) {
  const terms = getMapTerms(locale);
  const c = useMemo(
    () => ({
      ...original,
      dhMapCleaning: terms.cleaning,
      dhMapSchClean: terms.pending,
      dhMapLegClean: terms.inProgress,
      dhMapLegVacant: terms.vacant,
      dhMapStatEmpty: terms.vacant,
      dhMapCleanN: terms.cleanN,
      dhMapCleanDone: terms.cleanDone,
      dhCleaningLink: terms.openCleaning,
    }),
    [original, terms],
  );
  const mapCopy = useMemo(() => ({ ...originalMap, emptyN: terms.emptyN }), [originalMap, terms]);
  const [compact, setCompact] = useState(mobile);
  const base = mobile ? "/mobile" : "/admin";
  const [filter, setFilter] = useState<Filter>("status");
  const rootRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!rootRef.current) return;
    const observer = new ResizeObserver(([entry]) => setCompact(entry.contentRect.width < 940));
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, []);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const io = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) {
        setVisible(true);
        io.disconnect();
      }
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [selected, setSelected] = useState<string | null>(null);

  const catalog = useBuildingCatalog();
  const panel = useRef<HTMLElement>(null);
  const lastButton = useRef<HTMLButtonElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const byProperty = useMemo(() => new Map(data.buildings.map((b) => [b.property, b])), [data.buildings]);
  const shortName = (property: string) =>
    catalog.lookup(property)?.mapStyle.mapLabel ?? byProperty.get(property)?.label ?? property;
  const lots = useMemo(
    () =>
      data.buildings
        .map((b) => ({ b, record: catalog.lookup(b.property) }))
        .sort(
          (a, b) =>
            Number(a.record?.kind === "house") - Number(b.record?.kind === "house") ||
            (b.record?.mapStyle.floors ?? 0) - (a.record?.mapStyle.floors ?? 0),
        ),
    [data.buildings, catalog],
  );
  const firstHouse = lots.findIndex((lot) => lot.record?.kind === "house");
  useEffect(() => {
    if (selected) panel.current?.focus();
  }, [selected]);

  // ── 늘어난 것만 한 번 움직인다(처음 그릴 땐 안 움직임). 이전 값과 비교는 렌더 중에(React 권장: 바뀐 props 로 상태 고치기).
  const [prev, setPrev] = useState(data);
  const [pulses, setPulses] = useState(new Map<string, number>());
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  if (prev !== data) {
    const before = new Map(prev.buildings.map((b) => [b.property, b]));
    const next = new Map(pulses);
    const seen = new Set(prev.feed.map((f) => f.id));
    const changed = new Set(data.feed.filter((f) => !seen.has(f.id)).map((f) => f.property));
    for (const b of data.buildings) {
      const old = before.get(b.property);
      if (
        old &&
        (changed.has(b.property) ||
          b.cleanDone !== old.cleanDone ||
          b.cleanTotal !== old.cleanTotal ||
          b.empty !== old.empty ||
          b.checkIns !== old.checkIns ||
          b.checkOuts !== old.checkOuts)
      ) {
        next.set(b.property, (next.get(b.property) ?? 0) + 1);
      }
    }
    setPrev(data);
    setPulses(next);
    setFresh(new Set(data.feed.filter((f) => !seen.has(f.id)).map((f) => f.id)));
  }

  const totalRooms = data.buildings.reduce((a, b) => a + b.rooms.length, 0);
  const totalEmpty = data.buildings.reduce((a, b) => a + b.empty, 0);

  const sel = selected ? (byProperty.get(selected) ?? null) : null;

  // 지금 시각 — 소식의 「방금」 판단용. 서버 그림과 어긋나지 않게 칠한 뒤 · 데이터가 바뀔 때만 잡는다.
  const [nowAt, setNowAt] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowAt(Date.now());
  }, [data]);

  return (
    <div className="dhm" data-compact={compact} ref={rootRef}>
      <div className="dhm-hd">
        <span className="dhm-live">
          <i aria-hidden="true" />
          {c.dhRealtime}
        </span>
        <h3 className="dhm-sum">
          <span>
            {terms.buildings} <b>{data.buildings.length}</b>
          </span>
          <span>
            {terms.rooms} <b>{totalRooms}</b>
          </span>
          <span>
            {terms.vacant} <b>{totalEmpty}</b>
          </span>
        </h3>
        <MapOccupancy rooms={totalRooms} empty={totalEmpty} locale={locale} />
      </div>
      <div aria-label={c.dhMapFilterAria} className="dhm-flt" role="group">
        {(
          [
            ["status", terms.today],
            ["cleaning", terms.cleaning],
            ["inout", c.dhMapFilterInOut],
          ] as const
        ).map(([key, label]) => (
          <button
            aria-pressed={filter === key}
            className={filter === key ? "on" : undefined}
            key={key}
            onClick={() => setFilter(key)}
            type="button"
          >
            {label}
          </button>
        ))}
      </div>
      <div className="dhm-village" data-visible={visible}>
        {lots.map(({ b, record }, i) => {
          const house = record?.kind === "house";
          const style = record?.mapStyle;
          const badge = badgeFor(b, filter, c, mapCopy);
          const pulse = pulses.get(b.property);
          return (
            <button
              type="button"
              key={b.property}
              className="dhm-lot"
              style={{ "--delay": Math.min(i, 7) * 45 + "ms" } as CSSProperties}
              aria-pressed={sel?.property === b.property}
              onClick={(e) => {
                lastButton.current = e.currentTarget;
                setSelected(sel?.property === b.property ? null : b.property);
              }}
            >
              <span className="dhm-model">
                <VillageModel
                  house={house}
                  floors={style?.floors ?? (house ? 2 : 3)}
                  wide={(style?.size?.[0] ?? 1) > 1.5}
                  variant={house ? (i - firstHouse) % 3 : i % 3}
                />
              </span>
              <span className="dhm-label">
                <span>{shortName(b.property)}</span>
                <span key={pulse ?? 0} className="dhm-badge" data-tone={badge?.tone ?? "quiet"} data-pulse={!!pulse}>
                  {badge?.text ?? "—"}
                </span>
              </span>
            </button>
          );
        })}
      </div>
      {!sel && (
        <button type="button" className="dhm-toggle" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          <span>
            {terms.cleaning}{" "}
            <b>
              {data.buildings.reduce((n, b) => n + b.cleanDone, 0)} / {data.buildings.reduce((n, b) => n + b.cleanTotal, 0)}
            </b>
          </span>
          <span>
            {c.dhMapInOutN
              .replace("{in}", String(data.buildings.reduce((n, b) => n + b.checkIns, 0)))
              .replace("{out}", String(data.buildings.reduce((n, b) => n + b.checkOuts, 0)))}
          </span>
          <span>
            {terms.activity} <ChevronRight size={15} aria-hidden="true" />
          </span>
        </button>
      )}
      {(sel || expanded) && (
        <aside className="dhm-panel" tabIndex={-1} ref={panel}>
          {sel ? (
            <BuildingDetail
              base={base}
              locale={locale}
              b={sel}
              c={c}
              key={sel.property}
              floors={catalog.lookup(sel.property)?.mapStyle.floors}
              name={shortName(sel.property)}
              onBack={() => {
                setSelected(null);
                if (lastButton.current) lastButton.current.focus();
                else requestAnimationFrame(() => rootRef.current?.querySelector<HTMLButtonElement>(".dhm-toggle")?.focus());
              }}
            />
          ) : (
            <Feed
              base={base}
              c={c}
              feed={data.feed}
              fresh={fresh}
              locale={locale}
              name={shortName}
              nowAt={nowAt}
              onPick={(p) => {
                lastButton.current = null;
                setSelected(p);
              }}
            />
          )}
        </aside>
      )}
    </div>
  );
}

function badgeFor(b: DashBuilding, filter: Filter, c: Console, m: BuildingMapCopy): MapBadge | null {
  const cleanLeft = b.cleanTotal - b.cleanDone;
  const clean: MapBadge | null = b.cleanTotal
    ? cleanLeft
      ? { text: c.dhMapCleanN.replace("{done}", String(b.cleanDone)).replace("{total}", String(b.cleanTotal)), tone: "clean" }
      : { text: c.dhMapCleanDone, tone: "clean" }
    : null;
  if (filter === "cleaning") return clean;
  if (filter === "inout") {
    return b.checkIns || b.checkOuts
      ? { text: c.dhMapInOutN.replace("{in}", String(b.checkIns)).replace("{out}", String(b.checkOuts)), tone: "in" }
      : null;
  }
  if (b.empty > 0) return { text: m.emptyN.replace("{n}", String(b.empty)), tone: "v" };
  if (b.checkIns > 0) return { text: c.dhMapInN.replace("{n}", String(b.checkIns)), tone: "in" };
  if (cleanLeft > 0) return clean;
  if (b.checkOuts > 0) return { text: c.dhMapOutN.replace("{n}", String(b.checkOuts)), tone: "out" };
  return { text: m.full };
}

export function MapOccupancy({ rooms, empty, locale }: { rooms: number; empty: number; locale: string }) {
  const percent = new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 1 });
  return (
    <div className="dhm-occupancy">
      {getMapTerms(locale).occupancy}
      <b>{rooms ? percent.format((rooms - empty) / rooms) : "—"}</b>
    </div>
  );
}

function sourceName(source: string) {
  const s = source.toLowerCase();
  if (s.includes("booking")) return "Booking.com";
  if (s.includes("airbnb")) return "Airbnb";
  if (s.includes("expedia")) return "Expedia";
  return source;
}

function Feed({
  base,
  feed,
  c,
  locale,
  name,
  fresh,
  nowAt,
  onPick,
}: {
  base: string;
  feed: DashFeedItem[];
  c: Console;
  locale: string;
  name: (property: string) => string;
  fresh: Set<string>;
  nowAt: number;
  onPick: (property: string) => void;
}) {
  const terms = getMapTerms(locale);
  const time = new Intl.DateTimeFormat(locale, { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Tokyo" });
  const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
  const nights = (a: string, b: string) => Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000));
  return (
    <div className="dhm-pane">
      <div className="dhm-ph">
        <b>{terms.activity}</b>
        <span className="dhm-live">
          <i aria-hidden="true" />
          {c.dhRealtime}
        </span>
      </div>
      {feed.length === 0 ? (
        <p className="dhm-empty">{c.dhMapFeedEmpty}</p>
      ) : (
        <ul className="dhm-feed">
          {feed.map((f) => {
            const place = [name(f.property), f.room && f.room !== f.property ? f.room : ""].filter(Boolean).join(" ");
            const sub =
              f.kind === "booking" && f.checkIn && f.checkOut
                ? [
                    `${md(f.checkIn)} → ${md(f.checkOut)}`,
                    c.dhMapNights.replace("{n}", String(nights(f.checkIn, f.checkOut))),
                    f.source ? sourceName(f.source) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")
                : f.who;
            const just = nowAt > 0 && nowAt - Date.parse(f.at) < 120_000;
            return (
              <li key={f.id}>
                <button className={`dhm-fd${fresh.has(f.id) ? " is-new" : ""}`} onClick={() => onPick(f.property)} type="button">
                  <span>
                    <strong data-kind={f.kind}>{terms[f.kind]}</strong>
                    <b>{place}</b>
                    {sub ? <small>{sub}</small> : null}
                  </span>
                  <time dateTime={f.at}>{just ? c.dhMapEvNow : time.format(new Date(f.at))}</time>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      <Link className="dhm-foot" href={`${base}/cleaning`}>
        {c.dhCleaningLink}
        <ChevronRight aria-hidden="true" />
      </Link>
    </div>
  );
}

function BuildingDetail({
  locale,
  base,
  b,
  c,
  floors,
  name,
  onBack,
}: {
  locale: string;
  base: string;
  b: DashBuilding;
  c: Console;
  floors?: number;
  name: string;
  onBack: () => void;
}) {
  const roomName = (label: string) => (label === b.property ? name : label);
  const pct = b.cleanTotal ? (b.cleanDone / b.cleanTotal) * 100 : 0;
  const plan: Array<[string, string, string[]]> = [
    ["o", c.dhMapSchOut, b.outRooms],
    ["c", c.dhMapSchClean, b.cleanLeft],
    ["n", c.dhMapSchIn, b.inRooms],
  ];
  const planned = plan.filter(([, , rooms]) => rooms.length > 0);
  return (
    <div className="dhm-bd">
      <div className="dhm-overview">
        <div className="dhm-heading">
          <button className="dhm-back" onClick={onBack} type="button">
            <ChevronRight aria-hidden="true" />
            {c.dhMapBack}
          </button>
          <div className="dhm-bh">
            <b>{b.label}</b>
            {floors ? <small>{c.dhMapFloors.replace("{n}", String(floors))}</small> : null}
          </div>
        </div>
        <div className="dhm-bst">
          <span>
            <small>{c.dhMapStatIn}</small>
            <b>{b.checkIns}</b>
          </span>
          <span>
            <small>{c.dhMapStatOut}</small>
            <b>{b.checkOuts}</b>
          </span>
          <span className={b.empty > 0 ? "v" : undefined}>
            <small>{c.dhMapStatEmpty}</small>
            <b>{b.empty}</b>
          </span>
          <MapOccupancy rooms={b.rooms.length} empty={b.empty} locale={locale} />
        </div>
        <div className="dhm-sec">
          <b>{c.dhMapRoomsN.replace("{n}", String(b.rooms.length))}</b>
          <span className="dhm-lg">
            <i className="stay" />
            {c.dhMapLegStay}
            <i className="in" />
            {c.dhMapLegIn}
            <i className="clean" />
            {c.dhMapLegClean}
            <i className="vacant" />
            {c.dhMapLegVacant}
          </span>
        </div>
        <div className="dhm-rms">
          {b.rooms.map((r, i) => (
            <span className={`dhm-rm ${r.state}`} key={r.label} style={{ "--i": i } as CSSProperties}>
              {roomName(r.label)}
            </span>
          ))}
        </div>
      </div>
      <div className="dhm-plans">
        <div className="dhm-sec">
          <b>{c.dhMapSchedule}</b>
          {!planned.length && <span className="dhm-empty">{c.dhMapSchNone}</span>}
        </div>
        {planned.length > 0 && (
          <ul className="dhm-tl">
            {planned.map(([tone, label, rooms]) => (
              <li key={tone}>
                <i className={tone} aria-hidden="true" />
                <span>{label}</span>
                <em className="num">{rooms.map(roomName).join(" · ")}</em>
              </li>
            ))}
          </ul>
        )}
        {b.cleanTotal ? (
          <>
            <div className="dhm-sec">
              <b>{c.dhMapCleaning}</b>
              <span className="num">
                {b.cleanDone} / {b.cleanTotal}
              </span>
            </div>
            <div className="dhm-bar">
              <i style={{ transform: `scaleX(${pct / 100})` }} />
            </div>
          </>
        ) : null}
        <div className="dhm-act">
          <Link className="dhm-go" href={`${base}/calendar?property=${encodeURIComponent(b.property)}`}>
            {c.dhMapOpenCal}
            <ChevronRight aria-hidden="true" />
          </Link>
          <Link className="dhm-ln" href={`${base}/cleaning`}>
            {c.dhCleaningLink}
            <ChevronRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    </div>
  );
}
