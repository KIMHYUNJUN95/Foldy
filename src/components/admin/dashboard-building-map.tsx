"use client";

import { getMapTerms } from "@/lib/dashboard-map-terms";
import dynamic from "next/dynamic";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import type { BuildingMapCopy, MapBadge, MapBuilding, MapPulse } from "@/components/calendar/building-map/building-map";
import type { DashboardBuildingMap as MapData, DashBuilding, DashFeedItem } from "@/lib/admin-building-map";
import type { Dictionary } from "@/lib/i18n";
import { useBuildingMapPlaces, type MapPlace } from "@/components/calendar/building-map/map-places";
import "./dashboard-building-map.css";

// 지도(신주쿠구 경계 데이터 포함)는 카드가 그려질 때 따로 받는다 — 홈의 다른 칸은 먼저 뜬다.
const BuildingMap = dynamic(() => import("@/components/calendar/building-map/building-map").then((m) => m.BuildingMap), { ssr: false });

type ConsoleCopy = Dictionary["admin"]["console"];
type MapKey = Extract<keyof ConsoleCopy, `dhMap${string}`> | "dhRealtime" | "dhCleaningLink";
/** 이 카드가 쓰는 문구만(콘솔 사전엔 함수 값이 있어 통째로 클라이언트에 못 넘긴다). */
export type MapCardCopy = Pick<ConsoleCopy, MapKey>;
type Console = MapCardCopy;
type Filter = "status" | "cleaning" | "inout";

const PANEL_W = 344;
const PANEL_GAP = 18;
/** 왼쪽 위 제목 · 필터 자리 — 이름표가 피한다. */
const HEAD_BOX: [number, number, number, number] = [0, 0, 470, 150];

/** 모바일 홈과 관리자 대시보드가 같은 좌표·운영 데이터를 사용한다. */
export function DashboardBuildingMap({ data, c: original, mapCopy: originalMap, locale, mobile = false }: {
  data: MapData; c: Console; mapCopy: BuildingMapCopy; locale: string; mobile?: boolean;
}) {
  const terms = getMapTerms(locale);
  const c = useMemo(() => ({
    ...original,
    dhMapCleaning: terms.cleaning,
    dhMapSchClean: terms.pending,
    dhMapLegClean: terms.inProgress,
    dhMapLegVacant: terms.vacant,
    dhMapStatEmpty: terms.vacant,
    dhMapCleanN: terms.cleanN,
    dhMapCleanDone: terms.cleanDone,
    dhCleaningLink: terms.openCleaning,
  }), [original, terms]);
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
  const [shown, setShown] = useState(false);
  const [motion, setMotion] = useState<"full" | "none">("full");
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMotion("none");
      setShown(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        setShown(true);
        io.disconnect();
      },
      { threshold: 0.45 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  const [selected, setSelected] = useState<string | null>(null);

  // 지도 자리 · 이름표 보정은 회사 건물 카탈로그(`buildings.lat/lng/map_style`, 0-D ②).
  const { placeOf, nudges } = useBuildingMapPlaces();
  const byProperty = useMemo(() => new Map(data.buildings.map((b) => [b.property, b])), [data.buildings]);
  const mapBuildings = useMemo<MapBuilding[]>(
    () =>
      data.buildings.flatMap((b) => {
        const loc = placeOf(b.property);
        return loc
          ? [{ id: b.property, label: loc.mapLabel ?? b.label, rooms: b.rooms.length, empty: b.empty, lat: loc.lat, lng: loc.lng, floors: loc.floors, size: loc.size, area: loc.area, adjoin: loc.adjoin }]
          : [];
      }),
    [data.buildings, placeOf],
  );
  const shortName = (property: string) => placeOf(property)?.mapLabel ?? byProperty.get(property)?.label ?? "";

  // ── 늘어난 것만 한 번 움직인다(처음 그릴 땐 안 움직임). 이전 값과 비교는 렌더 중에(React 권장: 바뀐 props 로 상태 고치기).
  const [prev, setPrev] = useState(data);
  const [pulses, setPulses] = useState<Record<string, MapPulse>>({});
  const [fresh, setFresh] = useState<Set<string>>(() => new Set());
  if (prev !== data) {
    const before = new Map(prev.buildings.map((b) => [b.property, b]));
    const next = { ...pulses };
    for (const b of data.buildings) {
      const old = before.get(b.property);
      if (!old) continue;
      const n = (next[b.property]?.n ?? 0) + 1;
      if (b.cleanDone > old.cleanDone) next[b.property] = { kind: "clean", n };
      else if (b.checkIns > old.checkIns) next[b.property] = { kind: "in", n };
    }
    const seen = new Set(prev.feed.map((f) => f.id));
    for (const f of data.feed) {
      if (f.kind === "booking" && !seen.has(f.id) && next[f.property] === pulses[f.property]) {
        next[f.property] = { kind: "in", n: (next[f.property]?.n ?? 0) + 1 };
      }
    }
    setPrev(data);
    setPulses(next);
    setFresh(new Set(data.feed.filter((f) => !seen.has(f.id)).map((f) => f.id)));
  }

  const badges = useMemo(() => {
    const out: Record<string, MapBadge | null> = {};
    for (const b of data.buildings) out[b.property] = badgeFor(b, filter, c, mapCopy);
    return out;
  }, [data.buildings, filter, c, mapCopy]);

  const totalRooms = data.buildings.reduce((a, b) => a + b.rooms.length, 0);
  const totalEmpty = data.buildings.reduce((a, b) => a + b.empty, 0);

  const sel = selected ? byProperty.get(selected) ?? null : null;

  // 지금 시각 — 소식의 「방금」 판단용. 서버 그림과 어긋나지 않게 칠한 뒤 · 데이터가 바뀔 때만 잡는다.
  const [nowAt, setNowAt] = useState(0);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNowAt(Date.now());
  }, [data]);

  return (
    <div className="dhm" data-compact={compact} ref={rootRef}>
      {shown ? (
        <>
          <div className="dhm-map">
            <BuildingMap
              avoid={compact ? undefined : [HEAD_BOX]}
              badges={badges}
              blockScale={compact ? 0.82 : 1.4}
              buildings={mapBuildings}
              copy={mapCopy}
              cta={false}
              focusZoom={1.5}
              insetRight={compact ? 0 : PANEL_W + PANEL_GAP * 2}
              insetTop={compact ? 115 : 152}
              introMode={motion}
              nudge={compact ? undefined : nudges}
              onOpen={() => {}}
              onSelect={setSelected}
              pulses={pulses}
              selectedId={selected}
            />
          </div>

          <div className="dhm-hd">
            <span className="dhm-live">
              <i aria-hidden="true" />
              {c.dhRealtime}
            </span>
            <h3 className="dhm-sum">
              <span>{terms.buildings} <b>{data.buildings.length}</b></span>
              <span>{terms.rooms} <b>{totalRooms}</b></span>
              <span>{terms.vacant} <b>{totalEmpty}</b></span>
            </h3>
            <div aria-label={c.dhMapFilterAria} className="dhm-flt" role="group">
              {(
                [
                  ["status", terms.today],
                  ["cleaning", terms.cleaning],
                  ["inout", c.dhMapFilterInOut],
                ] as const
              ).map(([key, label]) => (
                <button aria-pressed={filter === key} className={filter === key ? "on" : undefined} key={key} onClick={() => setFilter(key)} type="button">
                  {label}
                </button>
              ))}
            </div>
          </div>

          <aside className="dhm-panel" style={compact ? undefined : { width: PANEL_W, top: PANEL_GAP, right: PANEL_GAP, bottom: PANEL_GAP }}>
            {sel ? (
              <BuildingDetail base={base} b={sel} c={c} key={sel.property} loc={placeOf(sel.property)} name={shortName(sel.property)} onBack={() => setSelected(null)} />
            ) : (
              <Feed base={base} c={c} feed={data.feed} fresh={fresh} locale={locale} name={shortName} nowAt={nowAt} onPick={(p) => setSelected(p)} />
            )}
            <MapOccupancy rooms={sel?.rooms.length ?? totalRooms} empty={sel?.empty ?? totalEmpty} locale={locale} />
          </aside>
        </>
      ) : null}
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
    return b.checkIns || b.checkOuts ? { text: c.dhMapInOutN.replace("{in}", String(b.checkIns)).replace("{out}", String(b.checkOuts)), tone: "in" } : null;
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
                ? [`${md(f.checkIn)} → ${md(f.checkOut)}`, c.dhMapNights.replace("{n}", String(nights(f.checkIn, f.checkOut))), f.source ? sourceName(f.source) : ""].filter(Boolean).join(" · ")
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

function BuildingDetail({ base, b, c, loc, name, onBack }: { base: string; b: DashBuilding; c: Console; loc: MapPlace | null; name: string; onBack: () => void }) {
  const roomName = (label: string) => (label === b.property ? name : label);
  const pct = b.cleanTotal ? (b.cleanDone / b.cleanTotal) * 100 : 0;
  const plan: Array<[string, string, string[]]> = [
    ["o", c.dhMapSchOut, b.outRooms],
    ["c", c.dhMapSchClean, b.cleanLeft],
    ["n", c.dhMapSchIn, b.inRooms],
  ];
  const planned = plan.filter(([, , rooms]) => rooms.length > 0);
  return (
    <div className="dhm-pane dhm-bd">
      <button className="dhm-back" onClick={onBack} type="button">
        <ChevronRight aria-hidden="true" />
        {c.dhMapBack}
      </button>
      <div className="dhm-bh">
        {loc ? <small>{c.dhMapFloors.replace("{n}", String(loc.floors))}</small> : null}
        <b>{b.label}</b>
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
      <div className="dhm-sec">
        <b>{c.dhMapSchedule}</b>
      </div>
      {planned.length ? (
        <ul className="dhm-tl">
          {planned.map(([tone, label, rooms]) => (
            <li key={tone}>
              <i className={tone} aria-hidden="true" />
              <span>{label}</span>
              <em className="num">{rooms.map(roomName).join(" · ")}</em>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dhm-empty">{c.dhMapSchNone}</p>
      )}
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
  );
}
