import type { Dictionary } from "@/lib/i18n";
import type { BuildingMapCopy } from "@/components/calendar/building-map/building-map";
import type { MapCardCopy } from "./dashboard-building-map";

/** 지도 카드에 넘길 문구만 — 콘솔 사전엔 함수 값(`occupancyRate`)이 있어 통째로 클라이언트에 못 넘긴다. */
export function pickMapCardCopy(c: Dictionary["admin"]["console"]): MapCardCopy {
  return Object.fromEntries(
    Object.entries(c).filter(([k, v]) => typeof v === "string" && (k.startsWith("dhMap") || k === "dhRealtime" || k === "dhCleaningLink")),
  ) as MapCardCopy;
}

export function buildingMapCopy(w: Dictionary["mobile"]["calendarW"]): BuildingMapCopy {
  return {
    mapAria: w.mapAria,
    emptyN: w.mapEmptyN,
    full: w.mapFull,
    roomsN: w.mapRoomsN,
    open: w.mapOpen,
    more: w.mapMore,
    reset: w.mapReset,
    stationShinjuku: w.stationShinjuku,
    stationYotsuya: w.stationYotsuya,
  };
}
