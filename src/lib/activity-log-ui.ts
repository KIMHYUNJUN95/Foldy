/**
 * 로그 화면의 순수 도우미 — 열 너비 · 거르기 ↔ 주소 · 키보드 이동 · 표 줄 만들기. 서버 import 없음(클라이언트 · 테스트 공용).
 * 설계: docs/product/57-activity-log.md §5(화면).
 */

import type { ActivityFilters, ActivityWho } from "@/lib/activity-log-query";

/* ── 열 너비 ─────────────────────────────────────────────── */

export const ACTIVITY_COLUMNS = ["time", "actor", "feature", "action", "target", "changes"] as const;
export type ActivityColumn = (typeof ACTIVITY_COLUMNS)[number];
/**
 * 폴드(600~999, 모바일 셸 안) 표 — 열을 줄이고 너비는 비율로 고정(끌어 바꾸기 없음). 대상은 행동 칸 둘째 줄에,
 * 실패 표시는 행동 이름 **앞**에 둬 잘리지 않는다.
 */
export const ACTIVITY_FOLD_COLUMNS = ["time", "actor", "action", "changes"] as const satisfies readonly ActivityColumn[];
export const ACTIVITY_FOLD_COLUMN_WIDTHS: Record<(typeof ACTIVITY_FOLD_COLUMNS)[number], string> = {
  time: "96px",
  actor: "22%",
  action: "34%",
  changes: "auto",
};
export type ActivityColumnWidths = Record<ActivityColumn, number>;

/** 기본 · 최소 · 최대(px). 사람 열은 「이름 · 유라로 되돌림」이 들어가는 너비. 「바뀐 내용」이 남는 자리를 먹는 마지막 열이라 넓게 둔다. */
export const ACTIVITY_COLUMN_LIMITS: Record<ActivityColumn, { initial: number; min: number; max: number }> = {
  time: { initial: 112, min: 96, max: 220 },
  actor: { initial: 176, min: 88, max: 280 },
  feature: { initial: 136, min: 72, max: 220 },
  action: { initial: 196, min: 90, max: 320 },
  target: { initial: 190, min: 96, max: 420 },
  changes: { initial: 312, min: 160, max: 900 },
};

export function defaultColumnWidths(): ActivityColumnWidths {
  return Object.fromEntries(ACTIVITY_COLUMNS.map((col) => [col, ACTIVITY_COLUMN_LIMITS[col].initial])) as ActivityColumnWidths;
}

export function clampColumnWidth(column: ActivityColumn, width: number): number {
  const { min, max, initial } = ACTIVITY_COLUMN_LIMITS[column];
  if (!Number.isFinite(width)) return initial;
  return Math.round(Math.min(max, Math.max(min, width)));
}

/** 두 번 누름 — 그 열에서 가장 넓은 글자(제목 포함) + 칸 안쪽 여백에 맞춘다. */
export function autofitWidth(column: ActivityColumn, measuredTextWidths: readonly number[], padding = 24): number {
  let widest = 0;
  for (const width of measuredTextWidths) if (width > widest) widest = width;
  return clampColumnWidth(column, Math.ceil(widest + padding));
}

/** localStorage 열쇠 — 사람마다, 모양이 바뀌면 v 를 올린다. */
export function columnWidthStorageKey(userId: string): string {
  return `foldy.activityLog.cols.v1.${userId}`;
}

/** 저장된 값 → 알려진 열만, 범위 안으로. 망가진 값이면 기본. */
export function parseStoredColumnWidths(raw: string | null | undefined): ActivityColumnWidths {
  const widths = defaultColumnWidths();
  if (!raw) return widths;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return widths;
  }
  if (!parsed || typeof parsed !== "object") return widths;
  for (const col of ACTIVITY_COLUMNS) {
    const value = (parsed as Record<string, unknown>)[col];
    if (typeof value === "number") widths[col] = clampColumnWidth(col, value);
  }
  return widths;
}

/* ── 거르기 ↔ 주소 ───────────────────────────────────────── */

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY_RE = /^[a-z0-9_]{1,40}$/;

type ParamSource = { get(name: string): string | null } | Record<string, string | string[] | undefined>;

function readParam(source: ParamSource, name: string): string | null {
  if (typeof (source as { get?: unknown }).get === "function") return (source as { get(name: string): string | null }).get(name);
  const value = (source as Record<string, string | string[] | undefined>)[name];
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

/** 주소(`?from=&to=&who=&person=&feature=&result=&via=&q=`) → 거르기. 모양이 틀린 값은 버린다. */
export function filtersFromSearchParams(source: ParamSource): ActivityFilters {
  const from = readParam(source, "from");
  const to = readParam(source, "to");
  const who = readParam(source, "who");
  const person = readParam(source, "person");
  const feature = readParam(source, "feature");
  const result = readParam(source, "result");
  const via = readParam(source, "via");
  const q = readParam(source, "q");
  return {
    from: from && DATE_RE.test(from) ? from : null,
    to: to && DATE_RE.test(to) ? to : null,
    who: who === "staff" || who === "system" ? (who as ActivityWho) : "all",
    actorUserId: person && UUID_RE.test(person) ? person : null,
    feature: feature && KEY_RE.test(feature) ? feature : null,
    result: result === "succeeded" || result === "failed" ? result : null,
    via: via === "yura" ? via : null,
    search: q && q.trim() ? q.trim().slice(0, 80) : null,
  };
}

/** 거르기 → 주소 글. 기본값(전체)은 빼서 주소를 짧게 둔다. 순서 고정(같은 거르기 = 같은 글). */
export function filtersToSearchParams(filters: ActivityFilters): string {
  const params = new URLSearchParams();
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  if (filters.actorUserId) params.set("person", filters.actorUserId);
  else if (filters.who && filters.who !== "all") params.set("who", filters.who);
  if (filters.feature) params.set("feature", filters.feature);
  if (filters.result) params.set("result", filters.result);
  if (filters.via) params.set("via", filters.via);
  if (filters.search) params.set("q", filters.search);
  return params.toString();
}

/** 켜진 거르기 수(기간 제외 — 기간은 늘 보인다). 모바일 「거르기 N」 표시용. */
/* ── 「누가」 고르기 — 전체 / 직원만 / 시스템만 / 한 사람을 한 값으로(PC 드롭다운 · 모바일 시트 공용) ── */

const PERSON_PREFIX = "p:";

export function whoValueOf(filters: ActivityFilters): string {
  return filters.actorUserId ? `${PERSON_PREFIX}${filters.actorUserId}` : (filters.who ?? "all");
}

export function personWhoValue(userId: string): string {
  return `${PERSON_PREFIX}${userId}`;
}

/** 한 사람을 고르면 직원/시스템 구분은 「전체」로 — 둘이 겹쳐 빈 결과가 나지 않게. */
export function applyWhoValue(filters: ActivityFilters, value: string): ActivityFilters {
  if (value.startsWith(PERSON_PREFIX)) {
    const id = value.slice(PERSON_PREFIX.length);
    return id ? { ...filters, who: "all", actorUserId: id } : { ...filters, who: "all", actorUserId: null };
  }
  return { ...filters, actorUserId: null, who: value === "staff" || value === "system" ? value : "all" };
}

/**
 * 마지막으로 **요청한** 거르기 위에 일부만 바꾼다. 화면이 props(서버가 마지막으로 그린 값)에서 합치면, 앞 요청이 아직
 * 돌아오기 전에 두 번째 요청이 앞 요청을 지운다 — 그래서 늘 마지막 요청 위에 합친다(use-filter-nav).
 */
export function mergeActivityFilters(latest: ActivityFilters, patch: Partial<ActivityFilters>): ActivityFilters {
  return { ...latest, ...patch };
}

export function activeFilterCount(filters: ActivityFilters): number {
  let count = 0;
  if (filters.actorUserId || (filters.who && filters.who !== "all")) count += 1;
  if (filters.feature) count += 1;
  if (filters.result) count += 1;
  if (filters.via) count += 1;
  if (filters.search) count += 1;
  return count;
}

/* ── 키보드 ──────────────────────────────────────────────── */

export type ActivityKeyIntent = "up" | "down" | "open" | "close" | "toggle";

export function activityKeyIntent(key: string): ActivityKeyIntent | null {
  switch (key) {
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    case "Enter":
      return "open";
    case "Escape":
      return "close";
    case " ":
    case "Spacebar":
      return "toggle";
    default:
      return null;
  }
}

export type ActivityNavState = { active: number; open: boolean };

/**
 * 표 키보드 상태. `active` = 고른 줄(-1 = 없음), `open` = 자세히 열림. 「toggle」(묶음 펼치기)은 상태를 안 바꾼다 —
 * 화면이 고른 줄이 묶음인지 보고 처리한다. 자세히가 열린 채 ↑↓ 하면 따라 바뀐다(열림 유지).
 */
export function reduceActivityNav(state: ActivityNavState, intent: ActivityKeyIntent, rowCount: number): ActivityNavState {
  if (rowCount <= 0) return { active: -1, open: false };
  const last = rowCount - 1;
  switch (intent) {
    case "down":
      return { ...state, active: state.active < 0 ? 0 : Math.min(last, state.active + 1) };
    case "up":
      return { ...state, active: state.active < 0 ? 0 : Math.max(0, state.active - 1) };
    case "open":
      return state.active < 0 ? state : { ...state, open: true };
    case "close":
      return state.open ? { ...state, open: false } : { active: -1, open: false };
    case "toggle":
      return state;
  }
}

/* ── 표 줄 ───────────────────────────────────────────────── */

export type ActivityDisplayRow<T> =
  | { kind: "day"; key: string; dateKey: string }
  | { kind: "row"; key: string; row: T; groupKey: string; groupSize: number; child: boolean };

/**
 * 묶음 → 그릴 줄. 날짜가 바뀌는 곳에 날짜 줄. 묶음(2줄 이상)은 첫 줄이 대표 줄(「가격 수정 · 30칸」)이고,
 * 펼친 묶음만 나머지 줄을 `child` 로 잇는다. `dateKeyOf` = 회사 시간대 날짜.
 */
export function buildActivityDisplayRows<T extends { id: string; created_at: string }>(
  groups: ReadonlyArray<{ key: string; rows: readonly T[] }>,
  expanded: ReadonlySet<string>,
  dateKeyOf: (iso: string) => string,
): ActivityDisplayRow<T>[] {
  const out: ActivityDisplayRow<T>[] = [];
  let lastDay: string | null = null;
  for (const group of groups) {
    const head = group.rows[0];
    if (!head) continue;
    const day = dateKeyOf(head.created_at);
    if (day !== lastDay) {
      out.push({ kind: "day", key: `day:${day}`, dateKey: day });
      lastDay = day;
    }
    out.push({ kind: "row", key: head.id, row: head, groupKey: group.key, groupSize: group.rows.length, child: false });
    if (group.rows.length > 1 && expanded.has(group.key)) {
      for (const row of group.rows.slice(1)) {
        out.push({ kind: "row", key: row.id, row, groupKey: group.key, groupSize: group.rows.length, child: true });
      }
    }
  }
  return out;
}

/** 「{count}칸」 같은 자리 표시 바꾸기(사전에는 함수를 두지 않는다). */
export function tpl(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => (name in values ? String(values[name]) : match));
}
