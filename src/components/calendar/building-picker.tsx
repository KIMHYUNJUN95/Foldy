"use client";

import Link from "next/link";
import { Check, ChevronRight, List, Boxes } from "lucide-react";
import { useSyncExternalStore, type CSSProperties } from "react";
import type { Dictionary } from "@/lib/i18n";
import { useBuildingCatalog } from "@/components/shared/building-names";
import { VillageModel } from "@/components/admin/village-model";
import "./building-picker.css";

export type BuildingPickerRow = { property: string; label: string; rooms: number; empty: number; href: string };

const VIEW_KEY = "foldy.calPick.view";
type View = "map" | "list";
const listeners = new Set<() => void>();
function readView(): View {
  try {
    return window.localStorage.getItem(VIEW_KEY) === "list" ? "list" : "map";
  } catch {
    return "map";
  }
}
function writeView(v: View) {
  try {
    window.localStorage.setItem(VIEW_KEY, v);
  } catch {
    // 저장이 막혀도 이번 화면에선 바뀐다(아래 메모리 값).
  }
  memoryView = v;
  listeners.forEach((l) => l());
}
let memoryView: View | null = null;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

// 기존 기기 설정의 map 값은 이제 모형 보기다.
export function BuildingPicker({
  rows,
  w,
  blocksLoadFailed = false,
  current,
  onPick,
}: {
  rows: BuildingPickerRow[];
  w: Dictionary["mobile"]["calendarW"];
  blocksLoadFailed?: boolean;
  current?: string;
  onPick?: () => void;
}) {
  const view = useSyncExternalStore(
    subscribe,
    () => memoryView ?? readView(),
    () => "map" as View,
  );
  const catalog = useBuildingCatalog();
  const totalEmpty = rows.reduce((sum, row) => sum + row.empty, 0);
  const lots = rows.map((row) => ({ row, record: catalog.lookup(row.property) }));
  if (view === "map") {
    lots.sort(
      (a, b) =>
        Number(a.record?.kind === "house") - Number(b.record?.kind === "house") ||
        (b.record?.mapStyle.floors ?? 0) - (a.record?.mapStyle.floors ?? 0),
    );
  }
  const firstHouse = lots.findIndex((lot) => lot.record?.kind === "house");

  return (
    <div className="mcw bpk">
      <div className="mcw-h is-row">
        {!onPick && (
          <div className="mcw-h__main">
            <span className="mcw-h__k">{w.title}</span>
            <h1 className="mcw-h__t">{w.pickBuilding}</h1>
          </div>
        )}
        <div aria-label={w.viewAria} className="bpk-seg" role="group">
          {(
            [
              ["map", w.viewModel, Boxes],
              ["list", w.viewList, List],
            ] as const
          ).map(([key, label, Icon]) => (
            <button aria-pressed={view === key} key={key} onClick={() => writeView(key)} type="button">
              <Icon aria-hidden="true" />
              {label}
            </button>
          ))}
        </div>
      </div>
      <p className="bpk-sum" role="status">
        {blocksLoadFailed
          ? w.blocksLoadFailed
          : w.mapSummary.replace("{n}", String(rows.length)).replace("{e}", String(totalEmpty))}
      </p>
      <div className={view === "map" ? "bpk-village" : "mcw-blist"}>
        {lots.map(({ row, record }, i) => {
          const active = current === row.property;
          const house = record?.kind === "house";
          const style = record?.mapStyle;
          const label = style?.mapLabel || row.label;
          const summary = blocksLoadFailed
            ? w.mapRoomsN.replace("{n}", String(row.rooms)) + " · " + w.vacantUncertain
            : w.roomsToday.replace("{n}", String(row.rooms)).replace("{e}", row.empty ? String(row.empty) : w.noneEmpty);
          return view === "map" ? (
            <Link
              key={row.property}
              href={row.href}
              onClick={onPick}
              aria-current={active ? "true" : undefined}
              aria-label={[label, label !== row.label ? row.label : null, summary].filter(Boolean).join(" · ")}
              className="bpk-lot"
              style={{ "--delay": Math.min(i, 7) * 45 + "ms" } as CSSProperties}
            >
              <span className="bpk-model">
                <VillageModel
                  house={house}
                  floors={style?.floors ?? (house ? 2 : 3)}
                  wide={(style?.size?.[0] ?? 1) > 1.5}
                  variant={house ? (i - firstHouse) % 3 : i % 3}
                />
              </span>
              <span className="bpk-label">
                <b>{label}</b>
                <span className="bpk-badge" data-vacant={!blocksLoadFailed && row.empty > 0}>
                  {blocksLoadFailed || !row.rooms
                    ? w.mapRoomsN.replace("{n}", String(row.rooms))
                    : row.empty
                      ? w.mapEmptyN.replace("{n}", String(row.empty))
                      : w.mapFull}
                </span>
              </span>
            </Link>
          ) : (
            <Link
              aria-current={active ? "true" : undefined}
              className={active ? "mcw-brow on" : "mcw-brow"}
              href={row.href}
              key={row.property}
              onClick={onPick}
            >
              <span className="mcw-brow__t">
                <b>{row.label}</b>
                <span className="num">{summary}</span>
              </span>
              {active ? (
                <Check aria-hidden="true" className="mcw-brow__ck" />
              ) : (
                <ChevronRight aria-hidden="true" className="mcw-brow__go" />
              )}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
