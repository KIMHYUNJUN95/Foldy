import "server-only";

import { isActivityFeature, type ActivityFeature } from "@/config/activity-log-features";
import { buildAdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminTableReportInput } from "@/lib/admin-table-report";
import type { AdminTableColumn, AdminTableExportRow } from "@/lib/admin-table-workbook";
import {
  activityActorText,
  activityDateText,
  activitySubjectText,
  activityTargetText,
  activityTimeBounds,
  activityValueText,
  activityViaText,
  ACTIVITY_EXPORT_MAX,
  canSeeActivityNetworkDetails,
  collapseYuraLevelChanges,
  decodeActivityCursor,
  encodeActivityCursor,
  groupActivityRows,
  visibleSensitiveCapabilities,
  type ActivityActorKind,
  type ActivityChange,
  type ActivityCursor,
  type ActivityGroup,
  type ActivityResult,
  type ActivityRowCore,
  type ActivityTextContext,
} from "@/lib/activity-log-model";
import { getDictionary, type Dictionary } from "@/lib/i18n";
import { getOrgLocale } from "@/lib/org-locale";
import { toOriginalReservationId } from "@/lib/beds24/reservation-id";
import { canViewOpsCalendar } from "@/lib/ops-admin";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { isOrgAdminTier } from "@/lib/user-management-gate";
import { yuraLevelsFor } from "@/lib/yura-levels-i18n";

/**
 * 활동 로그 읽기 — 목록(키셋 페이지) · 한 줄 자세히 · 내보내기 줄.
 *
 * - 서버 전용. service_role 로 읽되 **권한은 여기서 다시 건다**: `activity_log.view` 없으면 forbidden, 민감 줄은
 *   `required_capability is null or in (보는 사람이 가진 민감 키)` 를 쿼리 안에서 거른다(RLS 정책과 같은 규칙 —
 *   나중에 사용자 세션 읽기로 바꿔도 결과가 같다). 회사는 항상 `session.organization.id` 하나.
 * - IP · 기기는 대표 · 개발자만 — 아니면 열 자체를 고르지 않는다.
 * - 정렬은 시각 ↓ · id ↓, 커서는 (시각, id). 묶기는 받은 페이지 안에서만(페이지 경계에서 묶음이 나뉠 수 있다).
 * 설계: docs/product/57-activity-log.md §6.
 */

export type ActivityWho = "all" | "staff" | "system";

export type ActivityFilters = {
  from?: string | null;
  to?: string | null;
  who?: ActivityWho;
  /** 한 사람만. 있으면 who 는 무시. */
  actorUserId?: string | null;
  feature?: string | null;
  result?: string | null;
  /** `yura` = 유라 확인 카드로 한 것만(되돌린 것도). 사람 거르기와 함께 걸린다. */
  via?: "yura" | null;
  search?: string | null;
};

export type ActivityLogRow = {
  id: string;
  created_at: string;
  actor_kind: ActivityActorKind;
  actor_user_id: string | null;
  actor_name: string | null;
  system_source: string | null;
  feature: ActivityFeature;
  action: string;
  target_type: string | null;
  target_id: string | null;
  target_label: string | null;
  changes: ActivityChange[];
  summary: { key: string; params?: Record<string, string | number> } | null;
  result: ActivityResult;
  error_code: string | null;
  group_key: string | null;
  required_capability: string | null;
  retention_class: string;
  /** 지워지는 순간(`audit_logs.expires_at`, DB 트리거가 보관 등급으로 채운다). */
  expires_at?: string | null;
  metadata: Record<string, unknown>;
  ip: string | null;
  user_agent: string | null;
  /**
   * 읽을 때 찾은 예약 행 id — `target_id` 가 비어 있는 옛 예약 줄(Beds24 취소)만. 「관리 화면 열기」 `?resv=` 용(id 만).
   * 저장된 줄은 고치지 않는다(audit_logs 는 바꿀 수 없다).
   */
  link_target_id?: string | null;
} & Pick<ActivityRowCore, "via" | "via_ref">;

export type ActivityListResult =
  | { ok: true; rows: ActivityLogRow[]; groups: ActivityGroup<ActivityLogRow>[]; nextCursor: string | null }
  | { ok: false; reason: "forbidden" | "error" };

// `via` · `via_ref` 는 202702160102 의 칸이다 — 없는 DB 에서는 이 읽기가 통째로 실패하므로 마이그레이션을 앱보다 먼저 적용한다(57 §9).
const BASE_COLUMNS =
  "id, created_at, actor_kind, actor_user_id, actor_name, system_source, feature, action, target_type, target_id, target_label, changes, summary, result, error_code, group_key, required_capability, retention_class, expires_at, metadata, via, via_ref";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const ACTIVITY_PAGE_SIZE = 50;
// 화면(클라이언트)도 이 값을 쓰므로 서버 전용이 아닌 activity-log-model 에 둔다.
export { ACTIVITY_EXPORT_MAX };

/** 찾기 글 → PostgREST `or` 안에 넣어도 안전한 조각. 구분 기호 · 와일드카드는 공백으로 바꾼다. 비면 null. */
export function activitySearchTerm(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/[,()"'\\*%_:.]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
  return cleaned.length > 0 ? cleaned : null;
}

type FilterPlan = {
  eq: Array<[string, string]>;
  gte: Array<[string, string]>;
  lt: Array<[string, string]>;
  /**
   * `.or()` 에 **한 번만** 넘기는 식. 민감 거르기 · 찾기 · 커서가 둘 이상이면 `and(or(…),or(…))` 한 식으로 묶는다 —
   * `or=` 매개변수 여럿이 AND 로 합쳐진다는 PostgREST 동작에 민감 거르기를 맡기지 않는다(2026-12-07 검토).
   */
  logic: string;
};

const ACTION_KEY_RE = /^[a-z0-9_.]+$/;

/** 찾기 글이 (보는 사람 언어의) 행동 이름에 들어 있는 action 키들. 키 모양이 이상하면 뺀다. */
function matchingActionKeys(term: string, actionLabels: Readonly<Record<string, string>> | undefined): string[] {
  if (!actionLabels) return [];
  const needle = term.toLocaleLowerCase();
  return Object.entries(actionLabels)
    .filter(([key, label]) => ACTION_KEY_RE.test(key) && label.toLocaleLowerCase().includes(needle))
    .map(([key]) => key);
}

/**
 * 순수 — 거르기 계획(테스트 대상). 민감 줄 · 사람/시스템 · 기능 · 결과 · 기간 · 찾기 · 커서.
 * `actionLabels` = 보는 사람 언어의 행동 이름(찾기 글이 「가격 바꿈」 같은 번역 이름과 맞으면 그 키도 찾는다).
 */
export function planActivityFilters(
  filters: ActivityFilters,
  capabilities: readonly string[],
  cursor: ActivityCursor | null,
  timeZone: string,
  actionLabels?: Readonly<Record<string, string>>,
): FilterPlan {
  const plan: FilterPlan = { eq: [], gte: [], lt: [], logic: "" };
  const sensitive = visibleSensitiveCapabilities(capabilities);
  const parts: string[] = [
    sensitive.length > 0 ? `required_capability.is.null,required_capability.in.(${sensitive.join(",")})` : "required_capability.is.null",
  ];
  if (filters.actorUserId && UUID_RE.test(filters.actorUserId)) plan.eq.push(["actor_user_id", filters.actorUserId]);
  else if (filters.who === "staff") plan.eq.push(["actor_kind", "user"]);
  else if (filters.who === "system") plan.eq.push(["actor_kind", "system"]);
  if (filters.feature && isActivityFeature(filters.feature)) plan.eq.push(["feature", filters.feature]);
  if (filters.result === "succeeded" || filters.result === "failed") plan.eq.push(["result", filters.result]);
  if (filters.via === "yura") parts.push("via.in.(yura,yura_undo)");
  const bounds = activityTimeBounds({ from: filters.from ?? null, to: filters.to ?? null }, timeZone);
  if (bounds.start) plan.gte.push(["created_at", bounds.start]);
  if (bounds.endExclusive) plan.lt.push(["created_at", bounds.endExclusive]);
  const term = activitySearchTerm(filters.search);
  if (term) {
    const keys = matchingActionKeys(term, actionLabels);
    const actionIn = keys.length > 0 ? `,action.in.(${keys.map((key) => `"${key}"`).join(",")})` : "";
    parts.push(`target_label.ilike.*${term}*,action.ilike.*${term}*,actor_name.ilike.*${term}*${actionIn}`);
  }
  // 커서 값은 decodeActivityCursor 가 엄격한 ISO · uuid 로 이미 걸렀다.
  if (cursor) parts.push(`created_at.lt."${cursor.createdAt}",and(created_at.eq."${cursor.createdAt}",id.lt.${cursor.id})`);
  plan.logic = parts.length === 1 ? parts[0] : `and(${parts.map((part) => `or(${part})`).join(",")})`;
  return plan;
}

function canView(session: AppSession): boolean {
  return Boolean(session.organization?.id) && session.capabilities.includes("activity_log.view");
}

function normalizeRow(raw: Record<string, unknown>, withNetwork: boolean): ActivityLogRow {
  const changes = Array.isArray(raw.changes) ? collapseYuraLevelChanges(raw.changes as ActivityChange[]) : [];
  const metadata = raw.metadata && typeof raw.metadata === "object" && !Array.isArray(raw.metadata) ? (raw.metadata as Record<string, unknown>) : {};
  const feature = typeof raw.feature === "string" && isActivityFeature(raw.feature) ? raw.feature : "other";
  return {
    ...(raw as unknown as ActivityLogRow),
    feature,
    changes,
    metadata,
    ip: withNetwork ? ((raw.ip as string | null) ?? null) : null,
    user_agent: withNetwork ? ((raw.user_agent as string | null) ?? null) : null,
  };
}

export type ReservationLinkCandidate = {
  id: string;
  original_reservation_id: string;
  room_label: string;
  property_name: string;
  /** `raw_payload` 의 Beds24 자기 예약번호(`bookId` → `id`). */
  bookingId: string | null;
};

function metadataText(metadata: Record<string, unknown>, key: string): string | null {
  const value = metadata[key];
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * 순수 — `target_id` 없는 예약 줄이 가리키는 예약번호(`metadata.target_ref` → `booking_id`). 해당 없으면 null.
 * 옛 Beds24 취소 줄의 값은 웹훅 `sourceReservationId` — 보통 **채널 번호**(apiReference, 예: Booking.com 번호 · Airbnb HM…)이고,
 * 채널 번호가 없는 예약만 Beds24 자기 번호다.
 */
export function reservationLinkRef(row: Pick<ActivityLogRow, "feature" | "target_id" | "metadata">): string | null {
  if (row.feature !== "reservations" || row.target_id) return null;
  return metadataText(row.metadata, "target_ref") ?? metadataText(row.metadata, "booking_id");
}

/**
 * 순수 — 옛 예약 줄 하나에 맞는 예약 행 id. 같은 원본 번호(`original_reservation_id`) 행 중 ① Beds24 자기 번호가 번호와 같은 행 하나
 * ② 줄에 방(`metadata.room` = 「건물 방」 또는 방)이 있으면 그 방이 맞는 행 하나 — 하나만 남은 행이어도 방이 다르면 null(형제 방만
 * 남은 그룹 예약) ③ 방 정보가 없으면 행이 하나뿐일 때만 그 행. 못 가리면 null — 다른 방을 열지 않는다.
 */
export function pickReservationLinkId(
  row: Pick<ActivityLogRow, "feature" | "target_id" | "metadata">,
  candidates: readonly ReservationLinkCandidate[],
): string | null {
  const ref = reservationLinkRef(row);
  if (!ref) return null;
  const original = toOriginalReservationId(ref).trim();
  const same = candidates.filter((candidate) => candidate.original_reservation_id === original);
  if (same.length === 0) return null;
  const own = same.filter((candidate) => candidate.bookingId === ref);
  if (own.length === 1) return own[0].id;
  const room = metadataText(row.metadata, "room");
  if (!room) return same.length === 1 ? same[0].id : null;
  const inRoom = same.filter(
    (candidate) => candidate.room_label === room || `${candidate.property_name} ${candidate.room_label}` === room,
  );
  return inRoom.length === 1 ? inRoom[0].id : null;
}

/**
 * 옛 예약 줄(target_id 없음)에 `link_target_id` 를 붙인다 — 한 번의 조회, 같은 회사만. 실패하면 줄은 그대로.
 * 링크는 판매 캘린더(`ops_calendar.view`, 핫픽스 2026-12-11)로만 가므로 그 권한이 없으면 찾지 않는다.
 */
async function withReservationLinks(
  session: AppSession,
  rows: ActivityLogRow[],
  options: { always?: boolean } = {},
): Promise<ActivityLogRow[]> {
  if (!options.always && !canViewOpsCalendar(session)) return rows;
  const organizationId = session.organization.id;
  const originals = new Set<string>();
  for (const row of rows) {
    const ref = reservationLinkRef(row);
    const original = ref ? toOriginalReservationId(ref).trim() : "";
    if (original) originals.add(original);
  }
  if (originals.size === 0) return rows;
  const { data, error } = await getSupabaseServiceClient()
    .from("reservations")
    .select("id, original_reservation_id, room_label, property_name, raw_book_id:raw_payload->>bookId, raw_id:raw_payload->>id")
    .eq("organization_id", organizationId)
    .in("original_reservation_id", [...originals]);
  if (error || !data) {
    if (error) console.warn("[activity-log] reservation link lookup failed:", error.message);
    return rows;
  }
  const candidates: ReservationLinkCandidate[] = (
    data as unknown as Array<Omit<ReservationLinkCandidate, "bookingId"> & { raw_book_id: string | null; raw_id: string | null }>
  ).map(({ raw_book_id, raw_id, ...rest }) => ({ ...rest, bookingId: raw_book_id?.trim() || raw_id?.trim() || null }));
  return rows.map((row) => {
    if (!reservationLinkRef(row)) return row;
    const linkId = pickReservationLinkId(row, candidates);
    return linkId ? { ...row, link_target_id: linkId } : row;
  });
}

async function fetchRows(
  session: AppSession,
  filters: ActivityFilters,
  cursor: ActivityCursor | null,
  limit: number,
  extra?: { id?: string },
): Promise<ActivityLogRow[] | null> {
  const withNetwork = canSeeActivityNetworkDetails(isOrgAdminTier(session.user));
  // 기간은 회사 시간대의 날짜로 자른다(우리 회사 = 도쿄, 다른 회사는 그 회사 값). 읽기 실패면 목록도 실패로.
  let timeZone: string;
  try {
    timeZone = (await getOrgLocale(session.organization.id)).timezone;
  } catch (error) {
    console.warn("[activity-log] org locale read failed:", error instanceof Error ? error.message : error);
    return null;
  }
  const actionLabels = getDictionary(session.user.preferredLanguage).activityLog.actions as Record<string, string>;
  const plan = planActivityFilters(filters, session.capabilities, cursor, timeZone, actionLabels);
  let query = getSupabaseServiceClient()
    .from("audit_logs")
    .select(withNetwork ? `${BASE_COLUMNS}, ip, user_agent` : BASE_COLUMNS)
    .eq("organization_id", session.organization.id);
  if (extra?.id) query = query.eq("id", extra.id);
  for (const [column, value] of plan.eq) query = query.eq(column, value);
  for (const [column, value] of plan.gte) query = query.gte(column, value);
  for (const [column, value] of plan.lt) query = query.lt(column, value);
  query = query.or(plan.logic);
  const { data, error } = await query
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(limit);
  if (error || !data) {
    if (error) console.warn("[activity-log] read failed:", error.message);
    return null;
  }
  return (data as unknown as Record<string, unknown>[]).map((row) => normalizeRow(row, withNetwork));
}

/** 목록 한 페이지(기본 50줄). `cursor` 는 이전 결과의 `nextCursor`. */
export async function listActivityLogs(
  session: AppSession,
  filters: ActivityFilters,
  cursorToken?: string | null,
  pageSize = ACTIVITY_PAGE_SIZE,
): Promise<ActivityListResult> {
  if (!canView(session)) return { ok: false, reason: "forbidden" };
  const size = Math.min(Math.max(1, Math.floor(pageSize)), 200);
  const rows = await fetchRows(session, filters, decodeActivityCursor(cursorToken), size + 1);
  if (!rows) return { ok: false, reason: "error" };
  const page = await withReservationLinks(session, rows.slice(0, size));
  const last = page[page.length - 1];
  const nextCursor = rows.length > size && last ? encodeActivityCursor({ createdAt: last.created_at, id: last.id }) : null;
  return { ok: true, rows: page, groups: groupActivityRows(page), nextCursor };
}

/**
 * 한 줄 자세히. 권한 밖이거나 다른 회사 줄이면 null(있는지 여부도 알리지 않는다).
 * `reservationLinks: "always"` = 판매 캘린더 권한이 없어도 옛 예약 줄의 예약 행을 찾는다(자세히의 예약 묶음용 — 링크는 화면이 따로 가린다).
 */
export async function getActivityLog(
  session: AppSession,
  id: string,
  options: { reservationLinks?: "always" } = {},
): Promise<ActivityLogRow | null> {
  if (!canView(session) || !UUID_RE.test(id)) return null;
  const rows = await fetchRows(session, {}, null, 1, { id });
  if (!rows?.[0]) return null;
  return (await withReservationLinks(session, rows.slice(0, 1), { always: options.reservationLinks === "always" }))[0];
}

type BuildingLabels = Record<string, string>;

export function formatActivityChanges(
  changes: readonly ActivityChange[],
  labels: { fields: Record<string, string>; ctx: ActivityTextContext; feature?: string | null },
  limit = 20,
): string {
  const lines = changes.slice(0, limit).map((change) => {
    const subjectText = activitySubjectText(change.subject, labels.ctx, change.field);
    const subject = subjectText ? `${subjectText} · ` : "";
    const field = labels.fields[change.field] ?? change.field;
    const before = activityValueText(change.field, change.before, labels.ctx, labels.feature);
    const after = activityValueText(change.field, change.after, labels.ctx, labels.feature);
    return `${subject}${field}: ${before} → ${after}`;
  });
  if (changes.length > limit) lines.push(`… +${changes.length - limit}`);
  return lines.join("\n");
}

function formatActivityTime(iso: string, localeTag: string, timeZone: string): string {
  return new Intl.DateTimeFormat(localeTag, {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).format(new Date(iso));
}

/** 순수 — 줄 → 내보내기 입력(Excel · PDF 같은 모양). */
export function buildActivityExportInput(
  rows: readonly ActivityLogRow[],
  args: {
    dictionary: Dictionary["activityLog"];
    /** 보는 사람 언어의 건물 이름(`dictionary.cleaning.buildingLabels`) — 방 · 건물은 정규 이름으로 저장돼 있다. */
    buildingLabels: BuildingLabels;
    /** 회사 통화(`organizations.currency_code`) — 돈 값 표기. */
    currencyCode: string | null;
    /** 예약 상태 이름(`admin.reservationStatusLabels`). */
    statusLabels: Readonly<Record<string, string>>;
    orgName: string;
    generatedLabel: string;
    colNoLabel: string;
    totalLabel: string;
    localeTag: string;
    /** 회사 시간대(`organizations.timezone`). */
    timeZone: string;
    rangeLabel?: string;
    withNetwork: boolean;
  },
): AdminTableReportInput {
  const d = args.dictionary;
  const actions = d.actions as Record<string, string>;
  const features = d.features as Record<string, string>;
  const sources = d.sources as Record<string, string>;
  const fields = d.fields as Record<string, string>;
  const ctx: ActivityTextContext = {
    buildingLabels: args.buildingLabels,
    localeTag: args.localeTag,
    currencyCode: args.currencyCode,
    statusLabels: args.statusLabels,
    statusByFeature: d.statusValues,
    priorityLabels: d.priorityValues,
    yes: d.ui.yes,
    no: d.ui.no,
    targetTypes: d.targetTypes as Record<string, string>,
    redacted: d.redacted,
    foldySupport: { actor: d.foldySupportActor, team: d.foldySupportTeam },
    yuraLevels: yuraLevelsFor(args.localeTag),
  };
  const columns: AdminTableColumn[] = [
    { key: "time", label: d.cols.time, width: 20, printWidth: 13, bold: true },
    { key: "actor", label: d.cols.actor, width: 16, printWidth: 11 },
    // 이름과 다른 칸 — 엑셀에서 사람으로 거르거나 셀 때 이름이 둘로 갈라지지 않게.
    { key: "via", label: d.yura.method, width: 16, printWidth: 8 },
    { key: "feature", label: d.cols.feature, width: 14, printWidth: 9 },
    { key: "action", label: d.cols.action, width: 22, printWidth: 13 },
    { key: "target", label: d.cols.target, width: 24, printWidth: 12 },
    { key: "changes", label: d.cols.changes, width: 48, printWidth: args.withNetwork ? 18 : 27, wrap: true },
    { key: "result", label: d.cols.result, width: 10, printWidth: 7 },
  ];
  if (args.withNetwork) columns.push({ key: "ip", label: d.cols.ip, width: 16, printWidth: 9 });
  const body: AdminTableExportRow[] = rows.map((row) => {
    const actor = activityActorText(row, { ...d, sources });
    const out: AdminTableExportRow = {
      time: formatActivityTime(row.created_at, args.localeTag, args.timeZone),
      actor,
      via: activityViaText(row.via, d.yura) ?? "",
      feature: features[row.feature] ?? row.feature,
      action: actions[row.action] ?? row.action,
      target: activityTargetText(row, ctx),
      changes: formatActivityChanges(row.changes, { fields, ctx, feature: row.feature }),
      result: d.results[row.result] ?? row.result,
    };
    if (args.withNetwork) out.ip = row.ip ?? "";
    return out;
  });
  return {
    orgName: args.orgName,
    generatedLabel: args.generatedLabel,
    printLabel: d.export.print,
    localeTag: args.localeTag,
    sheets: [
      {
        sheetName: d.export.sheetName,
        title: d.export.title,
        rangeLabel: args.rangeLabel,
        colNoLabel: args.colNoLabel,
        totalLabel: args.totalLabel,
        columns,
        rows: body,
      },
    ],
  };
}

/**
 * 내보내기 줄 — 지금 거르기 그대로 최대 5,000줄. 언어는 서버가 세션에서 정한다(CLAUDE.md §4b).
 * 넘치면 `truncated: true`(화면이 기간을 줄이라고 안내).
 */
export async function loadActivityExport(
  session: AppSession,
  filters: ActivityFilters,
): Promise<{ ok: true; input: AdminTableReportInput; truncated: boolean } | { ok: false; reason: "forbidden" | "error" }> {
  if (!canView(session)) return { ok: false, reason: "forbidden" };
  const rows = await fetchRows(session, filters, null, ACTIVITY_EXPORT_MAX + 1);
  if (!rows) return { ok: false, reason: "error" };
  const meta = buildAdminExportMeta(session);
  let timezone: string;
  let currencyCode: string;
  try {
    const orgLocale = await getOrgLocale(session.organization.id);
    timezone = orgLocale.timezone;
    currencyCode = orgLocale.currencyCode;
  } catch {
    return { ok: false, reason: "error" };
  }
  const fullDictionary = getDictionary(meta.locale);
  const dictionary = fullDictionary.activityLog;
  const rangeLabel =
    filters.from || filters.to
      ? `${filters.from ? activityDateText(filters.from, meta.localeTag) : dictionary.ui.openStart} – ${
          filters.to ? activityDateText(filters.to, meta.localeTag) : dictionary.ui.openEnd
        }`
      : undefined;
  return {
    ok: true,
    truncated: rows.length > ACTIVITY_EXPORT_MAX,
    input: buildActivityExportInput(rows.slice(0, ACTIVITY_EXPORT_MAX), {
      dictionary,
      buildingLabels: await getSessionBuildingNames(session, meta.locale),
      currencyCode,
      statusLabels: fullDictionary.admin.reservationStatusLabels,
      orgName: meta.orgName,
      generatedLabel: meta.generatedLabel,
      colNoLabel: meta.shared.colNo,
      totalLabel: meta.shared.exportTotalLabel,
      localeTag: meta.localeTag,
      timeZone: timezone,
      rangeLabel,
      withNetwork: canSeeActivityNetworkDetails(isOrgAdminTier(session.user)),
    }),
  };
}

export type ActivityPerson = { id: string; name: string };

/**
 * 「사람」 거르기 목록 — 이 회사의 지금 직원(활성 멤버십) 이름. 권한 없으면 빈 목록.
 * 그만둔 사람의 줄은 `actor_name` 에 이름이 남아 있어 찾기 글로 찾는다.
 */
export async function loadActivityPeople(session: AppSession): Promise<ActivityPerson[]> {
  if (!canView(session)) return [];
  const supabase = getSupabaseServiceClient();
  const memberships = await supabase
    .from("memberships")
    .select("user_id")
    .eq("organization_id", session.organization.id)
    .eq("status", "active");
  if (memberships.error || !memberships.data || memberships.data.length === 0) return [];
  const ids = memberships.data.map((row) => row.user_id as string);
  // profiles 는 회사 칸이 없다 — 위에서 이 회사 멤버십으로 고른 id 만 읽는다.
  const profiles = await supabase.from("profiles").select("id, name").in("id", ids);
  if (profiles.error) return [];
  return (profiles.data ?? [])
    .map((row) => ({ id: row.id as string, name: ((row.name as string | null) ?? "").trim() }))
    .filter((person) => person.name.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name));
}
