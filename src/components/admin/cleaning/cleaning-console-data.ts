// 관리자 청소 콘솔의 공용 도메인 상수 + 순수 서식 헬퍼. 실제 작업/
// 이력 데이터는 2026-07-14 부로 src/lib/admin-cleaning.ts(서버)에서 온다 — 이 모듈은
// 변하지 않는 도메인 사실(표준 건물 집합과 고정 표시 순서)과 작은
// 클라이언트 안전 날짜/소요시간 포매터만 두며, 오늘 보드 · 이력 보드 · 상세 패널 ·
// 강제 완료 모달이 함께 쓴다. docs/product/07-cleaning-workflow.md →
// "2026-07-14 어드민 청소 대시보드 — 백엔드 연동".

import type { BuildingCatalog } from "@/lib/buildings/catalog-model";
import { isExcludedOperationalProperty } from "@/lib/room-label-normalization";

/** 건물 키 — 회사 건물 카탈로그의 `buildings.key`(0-D ②, 2026-12-07. 전엔 우리 회사 건물 8개 고정 목록). */
export type BuildingKey = string;

/**
 * 청소 현황 · 기록의 건물 순서 — **예약 캘린더와 같은 순서**(카탈로그 `sort_order`, 활성 건물만).
 * 운영에서 뺀 건물(옛 이름 규칙) · 보관 건물 · 카탈로그에 없는 건물은 「기타」 칸(이름 그대로)으로 간다 — 조용히 사라지지 않는다(2026-10-15 스테이아리 사고).
 */
export function cleaningBuildingOrder(catalog: Pick<BuildingCatalog, "list">): BuildingKey[] {
  return catalog.list.filter((b) => !isExcludedOperationalProperty(b.canonicalName)).map((b) => b.key);
}

/**
 * 청소 콘솔이 아는(활성) 건물이면 그 키, 아니면 null(→ 화면의 「기타」 칸 — 이름 그대로).
 * **정규 이름과 똑같을 때만** 맞춘다(전의 `CANONICAL_TO_BUILDING_KEY[이름]` 과 같은 규칙) — `lookup` 처럼 앞부분 · 다른 이름으로
 * 넓게 찾으면, 방 목록에서 못 찾아 원래 라벨(`A동 999` 같은 지운 방 · 직접 넣은 방)이 그대로 들어온 세션이 「기타」 대신
 * 건물 칸으로 옮겨 간다(0-D ② 독립 검사 6번 — 동작을 바꾸지 않는다).
 */
export function buildingKeyOf(canonicalPropertyName: string, catalog: Pick<BuildingCatalog, "byCanonical">): BuildingKey | null {
  const building = catalog.byCanonical.get(canonicalPropertyName);
  return building && building.status === "active" && !isExcludedOperationalProperty(building.canonicalName) ? building.key : null;
}

export type CleaningTaskType = "checkout" | "simple" | "longstay" | "setup";

/* ---------------- 헬퍼 ---------------- */
export function toMin(hhmm: string | null): number | null {
  if (!hhmm) return null;
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}
export function todayDateKeyTokyo(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "1970";
  const m = parts.find((p) => p.type === "month")?.value ?? "01";
  const d = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${y}-${m}-${d}`;
}
export function nowMinutesTokyo(): number {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date());
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  return hour * 60 + minute;
}
export function nowLabelTokyo(): string {
  const min = nowMinutesTokyo();
  return `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
}
export function elapsedMin(start: string | null): number | null {
  const s = toMin(start);
  return s == null ? null : nowMinutesTokyo() - s;
}
export function durationMin(start: string | null, end: string | null): number | null {
  const s = toMin(start);
  const e = toMin(end);
  return s == null || e == null ? null : e - s;
}
function pad2(n: number): string {
  return String(n).padStart(2, "0");
}
export function iso(y: number, m: number, d: number): string {
  return `${y}-${pad2(m + 1)}-${pad2(d)}`;
}
export function monthRange(y: number, m: number): { from: string; to: string } {
  return { from: iso(y, m, 1), to: iso(y, m, new Date(y, m + 1, 0).getDate()) };
}
export function fmtDate(dateKey: string, localeTag: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
  }).format(new Date(`${dateKey}T00:00:00+09:00`));
}
