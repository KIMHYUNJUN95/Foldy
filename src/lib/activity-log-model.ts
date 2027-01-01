import { ACTIVITY_FEATURES, type ActivityFeature, type ActivityRetentionClass } from "@/config/activity-log-features";
import type { Capability } from "@/config/capabilities";
import { localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { yuraLevelRowOf, type YuraLevelRowKey } from "@/lib/ai-yura/tools/bundle-rows";
import { isCalendarYmd } from "@/lib/tokyo-date";
import { zonedDayEndExclusive, zonedDayStart } from "@/lib/zoned-date";


/** 내보내기 한 번에 담는 최대 줄 수 — 서버(내보내기)와 화면(안내 문구)이 같이 쓴다. */
export const ACTIVITY_EXPORT_MAX = 5000;

/**
 * 활동 로그 — 서버 · 클라이언트 어디서나 쓰는 순수 규칙(보관 등급 · 민감 판정 · 권한 거르기 · 묶기 · 커서 · 도쿄 범위).
 * DB 를 건드리지 않는다. 설계: docs/product/57-activity-log.md.
 */

export type ActivityActorKind = "user" | "system";
export type ActivityResult = "succeeded" | "failed";

/**
 * 바뀐 값 한 칸 — 「전 → 후」. `subject` 는 여러 칸을 한 줄에 담을 때 어느 칸인지.
 * 방 · 날짜는 **구조로** 남긴다(`{ room, date }`, room = 정규 이름 `건물 방`) — 화면 · 내보내기가 보는 사람 언어로 바꾼다.
 * 글자 subject 는 언어가 없는 값(번호 등)만.
 */
export type ActivityChangeSubject = string | { room?: string | null; date?: string | null };
export type ActivityChange = {
  field: string;
  before: string | number | boolean | null;
  after: string | number | boolean | null;
  subject?: ActivityChangeSubject;
};

/** 묶기 · 거르기에 필요한 최소 열. */
export type ActivityRowCore = {
  id: string;
  created_at: string;
  actor_kind: ActivityActorKind;
  actor_user_id: string | null;
  system_source: string | null;
  action: string;
  target_type: string | null;
  group_key: string | null;
  required_capability: string | null;
  ip: string | null;
  user_agent: string | null;
  /** 유라 확인 카드로 한 일이면 `yura` · `yura_undo`(되돌림), 사람이 화면에서 했으면 비어 있다. */
  via?: string | null;
  /** 그 카드(제안) 번호. */
  via_ref?: string | null;
  changes?: readonly ActivityChange[] | null;
};

export const ACTIVITY_GROUP_WINDOW_MS = 60_000;

/** 보관 등급 — 돈 기능은 7년(사람 · 시스템 모두), 그 밖은 사람 2년 · 시스템 1년. */
export function retentionClassFor(feature: ActivityFeature, actorKind: ActivityActorKind): ActivityRetentionClass {
  if (ACTIVITY_FEATURES[feature].retention === "money") return "money";
  return actorKind === "system" ? "system" : "staff";
}

export function requiredCapabilityFor(feature: ActivityFeature): Capability | null {
  return ACTIVITY_FEATURES[feature].requiredCapability;
}

/**
 * 기능 칸이 없는 옛 기록(또는 SQL 함수가 쓰는 기록)의 action → 기능.
 * **DB 의 `public.activity_log_feature_for_action()`(202612070101) 과 같은 규칙** — 바꾸면 둘 다.
 */
export function legacyFeatureForAction(action: string): ActivityFeature {
  if (action.startsWith("member.") || action.startsWith("invite.") || action.startsWith("organization.")) return "users";
  if (action.startsWith("hourly_rate_") || action.startsWith("employment_type_")) return "wages";
  if (action.startsWith("attendance_")) return "attendance";
  if (action.startsWith("payroll_") || action.startsWith("org_payroll_")) return "payroll";
  if (action.startsWith("linen_")) return "linen";
  if (action.startsWith("task_daily_report_")) return "daily_report";
  if (action.startsWith("staff_document.")) return "staff_documents";
  if (action.startsWith("checkin.")) return "checkin";
  if (action.startsWith("recruit.")) return "hiring";
  return "other";
}

/** 이 줄이 보이는가 — `activity_log.view` + (민감 줄이면) 그 기능 권한. RLS 정책과 같은 규칙. */
export function viewerCanSeeActivityRow(
  row: Pick<ActivityRowCore, "required_capability">,
  capabilities: readonly string[],
): boolean {
  if (!capabilities.includes("activity_log.view")) return false;
  return row.required_capability === null || capabilities.includes(row.required_capability);
}

/** 보는 사람이 가진 민감 키 — 쿼리의 `required_capability is null or in (...)` 에 그대로 쓴다. */
export function visibleSensitiveCapabilities(capabilities: readonly string[]): string[] {
  const sensitive = new Set<string>();
  for (const policy of Object.values(ACTIVITY_FEATURES)) {
    if (policy.requiredCapability && capabilities.includes(policy.requiredCapability)) sensitive.add(policy.requiredCapability);
  }
  return [...sensitive];
}

/**
 * IP · 기기는 그 회사 **어드민 단계**만(2026-12-07 「대표만」 결정을 0-J J3c 에서 단계로 바꿈 — 「대표 역할 없음」 2026-12-10).
 * 호출부가 `isOrgAdminTier(session.user)` 로 넘긴다 — 지원 보기 세션은 단계가 없어 false(R-J23, 운영자에게 직원 IP 가 열리지 않는다).
 */
export function canSeeActivityNetworkDetails(viewerAdminTier: boolean): boolean {
  return viewerAdminTier;
}

export function redactActivityRow<T extends Pick<ActivityRowCore, "ip" | "user_agent">>(row: T, viewerAdminTier: boolean): T {
  if (canSeeActivityNetworkDetails(viewerAdminTier)) return row;
  return { ...row, ip: null, user_agent: null };
}

export type ActivityGroup<T extends ActivityRowCore> = { key: string; rows: T[] };

function actorKey(row: ActivityRowCore): string {
  return row.actor_kind === "system" ? `system:${row.system_source ?? ""}` : `user:${row.actor_user_id ?? ""}`;
}

/**
 * 시각 내림차순으로 받은 줄을 묶는다.
 * - 이어진 줄만 묶는다(사이에 다른 줄이 끼면 끊는다).
 * - 같은 사람(시스템은 같은 출처) · 같은 action · 같은 대상 종류 + 묶음의 첫 줄(가장 새것)에서 1분 안.
 * - 유라로 한 것 · 되돌린 것 · 손으로 한 것, 그리고 서로 다른 카드는 섞지 않는다 — 대표 줄의 「유라로」 가 묶음 전체에 맞는 말이 되게.
 * - 둘 다 `group_key` 가 있고 같으면 1분을 넘어도 묶는다(가격 바꾸기 한 번 = 한 묶음). 다르면 끊는다.
 */
export function groupActivityRows<T extends ActivityRowCore>(rows: readonly T[]): ActivityGroup<T>[] {
  const groups: ActivityGroup<T>[] = [];
  let current: { anchor: T; anchorMs: number; rows: T[] } | null = null;
  for (const row of rows) {
    if (current && joins(current.anchor, current.anchorMs, row)) {
      current.rows.push(row);
      continue;
    }
    current = { anchor: row, anchorMs: Date.parse(row.created_at), rows: [row] };
    groups.push({ key: row.id, rows: current.rows });
  }
  return groups;
}

function joins(anchor: ActivityRowCore, anchorMs: number, row: ActivityRowCore): boolean {
  if (actorKey(anchor) !== actorKey(row)) return false;
  if ((anchor.via ?? null) !== (row.via ?? null) || (anchor.via_ref ?? null) !== (row.via_ref ?? null)) return false;
  if (anchor.action !== row.action || anchor.target_type !== row.target_type) return false;
  // 유라 단계는 설정의 다른 줄을 바꾼 것이면 따로 — 대상(줄 이름)이 다르다.
  if (yuraLevelRowKeys(anchor.changes).join() !== yuraLevelRowKeys(row.changes).join()) return false;
  if (anchor.group_key !== null && row.group_key !== null) return anchor.group_key === row.group_key;
  const gap = anchorMs - Date.parse(row.created_at);
  return gap >= 0 && gap <= ACTIVITY_GROUP_WINDOW_MS;
}

/** 회사 시간대(`organizations.timezone`)의 날짜 범위 → timestamptz 경계. 잘못된 날짜는 그쪽 경계 없음. */
export function activityTimeBounds(
  range: { from: string | null; to: string | null },
  timeZone: string,
): {
  start: string | null;
  endExclusive: string | null;
} {
  return {
    start: isCalendarYmd(range.from) ? zonedDayStart(range.from, timeZone) : null,
    endExclusive: isCalendarYmd(range.to) ? zonedDayEndExclusive(range.to, timeZone) : null,
  };
}

export type ActivityCursor = { createdAt: string; id: string };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 커서 시각 — 엄격한 ISO 하나만. `Date.parse` 는 괄호 · 따옴표가 든 글도 받아서 PostgREST 식에 끼어들 수 있었다(2026-12-07 검토). */
const CURSOR_TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export function encodeActivityCursor(cursor: ActivityCursor): string {
  return Buffer.from(JSON.stringify([cursor.createdAt, cursor.id]), "utf8").toString("base64url");
}

export function decodeActivityCursor(value: string | null | undefined): ActivityCursor | null {
  if (!value) return null;
  try {
    const parsed: unknown = JSON.parse(Buffer.from(value, "base64url").toString("utf8"));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [createdAt, id] = parsed;
    if (typeof createdAt !== "string" || typeof id !== "string") return null;
    if (!UUID_RE.test(id) || !CURSOR_TIME_RE.test(createdAt) || Number.isNaN(Date.parse(createdAt))) return null;
    // 검사를 통과한 글자만 다시 쓴다(정규식이 전체를 덮으므로 같은 값).
    return { createdAt: createdAt.match(CURSOR_TIME_RE)![0], id: id.toLowerCase() };
  } catch {
    return null;
  }
}

/** 여러 방 이름 → 겹치지 않는 목록(정규 이름, 최대 `max`개) — `metadata.rooms` 로 남겨 화면이 번역한다. */
export function activityRoomsList(labels: readonly string[], max = 50): string[] {
  return [...new Set(labels.map((label) => label.trim()).filter(Boolean))].slice(0, max);
}

/** 여러 방 이름 → 대상 한 줄(「A, B 외 3」 대신 언어 없는 「A, B +3」). 같은 이름은 한 번만. */
export function activityRoomsLabel(labels: readonly string[], max = 3): string | null {
  const unique = [...new Set(labels.map((label) => label.trim()).filter(Boolean))];
  if (unique.length === 0) return null;
  const head = unique.slice(0, max).join(", ");
  return unique.length > max ? `${head} +${unique.length - max}` : head;
}

/** 웹훅 예약 결과 하나가 실은 활동 정보(`process-webhook-booking.ts` 의 `activity`)와 같은 모양. */
export type BookingActivityInput = {
  organizationId: string;
  kind: "created" | "updated" | "cancelled";
  guestName: string | null;
  /** 정규 이름(`건물 방`) — 화면이 번역한다. */
  roomLabel: string | null;
  checkInDate: string | null;
  checkOutDate: string | null;
  /** 변경(updated)일 때 실제로 바뀐 칸만(`reservationFieldChanges`). */
  changes?: ActivityChange[];
};

/** 예약 행에서 비교하는 칸. 값이 `undefined` 면(옛 조회 · 모르는 값) 비교하지 않는다. */
export type ReservationSnapshot = {
  room_label?: string | null;
  guest_name?: string | null;
  check_in_date?: string | null;
  check_out_date?: string | null;
  status?: string | null;
};

const RESERVATION_FIELD_MAP: ReadonlyArray<[keyof ReservationSnapshot, string]> = [
  ["room_label", "room"],
  ["guest_name", "guest_name"],
  ["check_in_date", "check_in_date"],
  ["check_out_date", "check_out_date"],
  ["status", "status"],
];

/** 순수 — 저장돼 있던 예약(전)과 이번 배달(후)에서 실제로 다른 칸만 「전 → 후」로. */
export function reservationFieldChanges(previous: ReservationSnapshot, next: ReservationSnapshot): ActivityChange[] {
  const changes: ActivityChange[] = [];
  for (const [column, field] of RESERVATION_FIELD_MAP) {
    const before = previous[column];
    const after = next[column];
    if (before === undefined || after === undefined) continue;
    if ((before ?? null) === (after ?? null)) continue;
    changes.push({ field, before: before ?? null, after: after ?? null });
  }
  return changes;
}

/**
 * Beds24 웹훅 배달 결과 → 시스템 활동 줄(순수). 같은 배달 = 같은 `group_key`(배달 시각 키), 예약번호는 `target_ref`.
 * 활동 정보가 없는 결과(건너뜀 · 실패 · 오래된 배달 · 바뀐 것 없는 변경 · 이미 취소된 재배달)는 남기지 않는다 —
 * 실패는 웹훅 관측 표(beds24_webhook_events)가 원본. 손님 · 방은 `metadata` 에 따로(화면이 방 이름을 번역).
 */
export function bookingActivityEntries(
  results: ReadonlyArray<{ ok: boolean; sourceReservationId?: string | null; reservationId?: string; activity?: BookingActivityInput }>,
  deliveryKey: string,
) {
  return results.flatMap((result) => {
    const activity = result.ok ? result.activity : undefined;
    if (!activity) return [];
    const stay = activity.checkInDate && activity.checkOutDate ? `${activity.checkInDate} → ${activity.checkOutDate}` : null;
    const changes: ActivityChange[] =
      activity.kind === "updated" ? (activity.changes ?? []) : stay ? [{ field: "stay", before: null, after: stay }] : [];
    return [
      {
        organizationId: activity.organizationId,
        source: "beds24" as const,
        feature: "reservations" as const,
        action: `reservation.${activity.kind}`,
        targetType: "reservation",
        targetId: result.reservationId ?? result.sourceReservationId ?? null,
        targetLabel: [activity.guestName, activity.roomLabel].filter(Boolean).join(" · ") || null,
        groupKey: `beds24:${deliveryKey}`,
        changes,
        metadata: {
          booking_id: result.sourceReservationId ?? null,
          guest_name: activity.guestName ?? null,
          room: activity.roomLabel ?? null,
        },
      },
    ];
  });
}

// ── 표시(화면 · 내보내기 공용) — 방 · 건물 이름 · 날짜 · 돈 · 상태는 보는 사람 언어로 ─────────────────────────────

type BuildingLabels = Record<string, string>;

/**
 * 그리기 맥락 — 화면(PC · 모바일)과 내보내기(Excel · PDF)가 같은 모양으로 만든다. 날 값(「12000」 · 「confirmed」 ·
 * 「2026-12-24」 · true)을 그대로 찍지 않기 위한 것. 통화는 회사 설정(`organizations.currency_code`) — 엔을 박지 않는다.
 */
export type ActivityTextContext = {
  buildingLabels: BuildingLabels;
  /** 「ko-KR」 · 「ja-JP」 · 「en-US」. */
  localeTag: string;
  /** 회사 통화(ISO 4217). 못 읽었으면 null — 그때는 숫자만 자리 구분해 찍는다. */
  currencyCode: string | null;
  /** 예약 상태 이름(`admin.reservationStatusLabels`). 기능별 이름(`statusByFeature`)에 없을 때 쓴다. */
  statusLabels: Readonly<Record<string, string>>;
  /** 기능별 상태 이름(`activityLog.statusValues`) — 같은 값(`closed`)이 기능마다 뜻이 달라 하나로 합치지 않는다. */
  statusByFeature?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  /** 중요도 이름(`activityLog.priorityValues`). */
  priorityLabels?: Readonly<Record<string, string>>;
  yes: string;
  no: string;
  /** 대상 이름이 없을 때 대상 종류 이름(`activityLog.targetTypes`). */
  targetTypes: Readonly<Record<string, string>>;
  /** 0-G G3 Q9 — 대상이 Foldy 운영팀(`metadata.target_kind = "foldy_support"`)일 때 이름 틀(`activityLog.foldySupportActor` · `foldySupportTeam`). */
  foldySupport?: { actor: string; team: string };
  /** 가린 이름 표시(`activityLog.redacted`) — 저장된 `[redacted]` 를 이 말로 바꿔 그린다. */
  redacted?: string;
  /** 「유라가 할 수 있는 일」의 줄 · 단계 이름(`yura-levels-i18n.ts`) — 설정 화면과 같은 말. */
  yuraLevels?: { rows: Readonly<Record<string, { name: string }>>; levels: Readonly<Record<string, string>> };
};

/** 「유라가 할 수 있는 일」의 단계를 바꾼 칸 — subject 는 묶음 키, 값은 off · read · write · high. */
const YURA_LEVEL_FIELD = "yura_level";

/** 유라 단계 변경에 든 설정의 줄(줄이 없는 옛 묶음은 빼고, 그런 것뿐이면 묶음 키 그대로). 단계 변경이 아니면 빈 목록. */
function yuraLevelRowKeys(changes: readonly ActivityChange[] | null | undefined): string[] {
  const bundles = (changes ?? []).flatMap(({ field, subject }) => (field === YURA_LEVEL_FIELD && typeof subject === "string" ? [subject] : []));
  const rows = bundles.flatMap((bundle) => yuraLevelRowOf(bundle) ?? []);
  return [...new Set(rows.length > 0 ? rows : bundles)].sort();
}

/** 설정의 한 줄이 여러 묶음이라 같은 줄 · 같은 전 → 후가 되풀이된다 — 한 번만 남긴다(사람이 고른 것은 하나다). */
export function collapseYuraLevelChanges(changes: ActivityChange[]): ActivityChange[] {
  const seen = new Set<string>();
  return changes.filter((change) => {
    if (change.field !== YURA_LEVEL_FIELD || typeof change.subject !== "string") return true;
    const key = `${yuraLevelRowOf(change.subject) ?? change.subject}|${change.before}|${change.after}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * 개인정보 삭제 요청으로 가린 이름 자리에 DB 가 남기는 표시(202612070601 `redact_activity_log_subject`). 언어가 없는 값 —
 * 화면 · 내보내기는 `localizeActivityRedaction()` 으로 사전 말(`activityLog.redacted`)로 바꿔 그린다. 날 값으로 찍지 않는다.
 */
export const ACTIVITY_REDACTED_MARKER = "[redacted]";

/** 글 안의 `[redacted]` 를 보는 사람 언어로. 말이 없으면 그대로(내부 호출 · 테스트). */
export function localizeActivityRedaction(text: string, label: string | undefined): string {
  if (!label || !text.includes(ACTIVITY_REDACTED_MARKER)) return text;
  return text.split(ACTIVITY_REDACTED_MARKER).join(label);
}

/**
 * 예전 기록 불러오기(202612070701 `backfill_activity_log`)로 넣은 줄인지 — `metadata.backfilled === true` 만.
 * 화면은 이 줄에 조용한 「예전 기록에서 불러옴」 표시를 단다(바뀐 값 · IP 가 없는 까닭을 알려 준다).
 */
export function isBackfilledActivity(metadata: unknown): boolean {
  return (
    typeof metadata === "object" &&
    metadata !== null &&
    !Array.isArray(metadata) &&
    (metadata as Record<string, unknown>).backfilled === true
  );
}

const YMD_IN_TEXT = /\b(\d{4}-\d{2}-\d{2})\b/g;
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** 달력 날짜(YYYY-MM-DD) → 보는 사람 언어 날짜(「2026년 12월 24일」 · 「Dec 24, 2026」). 이미 회사 날짜라 UTC 정오로 찍는다. */
export function activityDateText(ymd: string, localeTag: string): string {
  if (!isCalendarYmd(ymd)) return ymd;
  let fmt = dateFormatters.get(localeTag);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(localeTag, { timeZone: "UTC", year: "numeric", month: "short", day: "numeric" });
    dateFormatters.set(localeTag, fmt);
  }
  return fmt.format(new Date(`${ymd}T12:00:00Z`));
}

/** 글 안의 달력 날짜만 바꾼다(「2026-12-12 → 2026-12-14」 같은 묶음 값). */
function localizeDatesInText(text: string, localeTag: string): string {
  return text.replace(YMD_IN_TEXT, (match) => activityDateText(match, localeTag));
}

function stringList(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? (value as string[]) : null;
}

function stringAt(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function recordAt(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/**
 * 대상 한 줄. `target_label` 은 찾기용(정규 이름 · 사람 이름 · 날짜) — 그리기는 구조 칸에서 다시 만든다:
 * `metadata.rooms`(여러 방) → 「A, B +N」, `metadata.room`(예약) → 「손님 · 방」, `metadata.building_name`(리넨) → 건물,
 * 날짜 이름 → 보는 사람 언어 날짜, 이름이 없으면 대상 종류 이름(사전). 화면 글을 `target_label` 에 저장하지 않는다.
 */
export function activityTargetText(
  row: { target_label: string | null; target_type?: string | null; metadata: Record<string, unknown>; changes?: readonly ActivityChange[] | null },
  ctx: Pick<ActivityTextContext, "buildingLabels" | "localeTag" | "targetTypes" | "redacted" | "foldySupport" | "yuraLevels">,
): string {
  // 유라 단계 변경 — 대상은 바꾼 줄. 기록에는 묶음 키만 있어 보는 사람 언어로 그린다.
  const levelRows = yuraLevelRowKeys(row.changes);
  if (levelRows.length > 0 && !row.target_label) {
    return levelRows.map((key) => ctx.yuraLevels?.rows[key as YuraLevelRowKey]?.name ?? key).join(" · ");
  }
  if (ctx.foldySupport && row.metadata.target_kind === FOLDY_SUPPORT_ACTOR_KIND) {
    const name = row.target_label?.trim() ?? "";
    return name ? ctx.foldySupport.actor.replace("{name}", name) : ctx.foldySupport.team;
  }
  return localizeActivityRedaction(rawTargetText(row, ctx), ctx.redacted);
}

function rawTargetText(
  row: { target_label: string | null; target_type?: string | null; metadata: Record<string, unknown> },
  ctx: Pick<ActivityTextContext, "buildingLabels" | "localeTag" | "targetTypes">,
): string {
  const { buildingLabels } = ctx;
  const rooms = stringList(row.metadata.rooms);
  if (rooms && rooms.length > 0) {
    return activityRoomsLabel(rooms.map((room) => localizeRoomPlaceLabel(room, buildingLabels))) ?? row.target_label ?? "";
  }
  const room = stringAt(row.metadata.room);
  const guest = stringAt(row.metadata.guest_name);
  if (room || guest) {
    return [guest, room ? localizeRoomPlaceLabel(room, buildingLabels) : null].filter(Boolean).join(" · ");
  }
  const building = stringAt(row.metadata.building_name) ?? stringAt(recordAt(row.metadata.after)?.building_name);
  if (building) return localizeRoomPlaceLabel(building, buildingLabels);
  if (row.target_label) return localizeDatesInText(row.target_label, ctx.localeTag);
  return (row.target_type ? ctx.targetTypes[row.target_type] : undefined) ?? "";
}

/** 바뀐 칸의 subject → 그릴 글자. 구조(`{room, date}`)면 방 · 날짜를 보는 사람 언어로. */
export function activitySubjectText(
  subject: ActivityChangeSubject | undefined,
  ctx: Pick<ActivityTextContext, "buildingLabels" | "localeTag" | "redacted" | "yuraLevels">,
  field?: string,
): string | null {
  if (!subject) return null;
  if (field === YURA_LEVEL_FIELD && typeof subject === "string") {
    const rowKey = yuraLevelRowOf(subject);
    return (rowKey ? ctx.yuraLevels?.rows[rowKey]?.name : undefined) ?? subject;
  }
  if (typeof subject === "string") return localizeActivityRedaction(localizeDatesInText(subject, ctx.localeTag), ctx.redacted);
  const parts = [
    subject.room ? localizeRoomPlaceLabel(subject.room, ctx.buildingLabels) : null,
    subject.date ? activityDateText(subject.date, ctx.localeTag) : null,
  ].filter(Boolean);
  return parts.length > 0 ? localizeActivityRedaction(parts.join(" · "), ctx.redacted) : null;
}

/** 돈 칸 — 회사 통화로. 통화를 모르면 자리 구분만. `amount` = 교통비(회사 통화의 정수 금액). */
const MONEY_FIELDS: ReadonlySet<string> = new Set(["price", "amount"]);

/**
 * 바뀐 칸의 값 → 그릴 글자. 날 값을 그대로 찍지 않는다: 방 → 건물 이름 번역, 돈 → 회사 통화, 상태 → 상태 이름,
 * 참/거짓 → 사전 말, 날짜(값 안의 날짜 포함) → 보는 사람 언어 날짜, 숫자 → 자리 구분.
 */
export function activityValueText(
  field: string,
  value: ActivityChange["before"],
  ctx: ActivityTextContext,
  /** 줄의 기능(`audit_logs.feature`) — 상태 이름을 기능별로 찾는다. */
  feature?: string | null,
): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? ctx.yes : ctx.no;
  if (field === "room" && typeof value === "string") return localizeRoomPlaceLabel(value, ctx.buildingLabels);
  if (MONEY_FIELDS.has(field)) {
    const amount = typeof value === "number" ? value : Number(value);
    if (Number.isFinite(amount)) {
      if (ctx.currencyCode) {
        try {
          return new Intl.NumberFormat(ctx.localeTag, { style: "currency", currency: ctx.currencyCode, currencyDisplay: "narrowSymbol" }).format(amount);
        } catch {
          // 이상한 통화 코드 — 아래 숫자 표기로.
        }
      }
      return new Intl.NumberFormat(ctx.localeTag).format(amount);
    }
  }
  if (field === "status" && typeof value === "string") {
    return (feature ? ctx.statusByFeature?.[feature]?.[value] : undefined) ?? ctx.statusLabels[value] ?? value;
  }
  if (field === YURA_LEVEL_FIELD && typeof value === "string") return ctx.yuraLevels?.levels[value] ?? value;
  if (field === "priority" && typeof value === "string") return ctx.priorityLabels?.[value] ?? value;
  if (typeof value === "number") return new Intl.NumberFormat(ctx.localeTag).format(value);
  return localizeActivityRedaction(localizeDatesInText(String(value), ctx.localeTag), ctx.redacted);
}

/**
 * 0-G G3 Q9 — Foldy 운영팀(지원 보기) 줄 표시. DB 는 `actor_name` 에 운영자 이름만, `metadata.actor_kind = "foldy_support"` 표시를 남긴다
 * (`log_platform_access_view`). 화면 · 내보내기는 이 표시가 있으면 「Foldy 운영팀 · 이름」(i18n)으로 그린다 — 회사 직원으로 안 보이게.
 */
export const FOLDY_SUPPORT_ACTOR_KIND = "foldy_support";

export function isFoldySupportActor(metadata: unknown): boolean {
  return (
    !!metadata &&
    typeof metadata === "object" &&
    !Array.isArray(metadata) &&
    (metadata as Record<string, unknown>).actor_kind === FOLDY_SUPPORT_ACTOR_KIND
  );
}

/** 한 줄의 「누가」 — 표 · 상세 · 모바일 · 내보내기가 모두 이 함수 하나로 그린다. */
export function activityActorText(
  row: { actor_kind: string; actor_name: string | null; system_source?: string | null; metadata?: unknown },
  labels: {
    sources: Record<string, string>;
    systemActor: string;
    unknownActor: string;
    foldySupportActor: string;
    foldySupportTeam: string;
  },
): string {
  if (row.actor_kind === "system") {
    return labels.sources[row.system_source ?? ""] ?? labels.systemActor;
  }
  const name = row.actor_name?.trim() ?? "";
  if (isFoldySupportActor(row.metadata)) {
    return name ? labels.foldySupportActor.replace("{name}", name) : labels.foldySupportTeam;
  }
  return name || labels.unknownActor;
}

/** 사람 이름 옆 「유라로」 · 「유라로 되돌림」. 사람이 화면에서 한 줄(과 모르는 값)은 null. */
export function activityViaText(via: string | null | undefined, labels: { via: string; viaUndone: string }): string | null {
  return via === "yura" ? labels.via : via === "yura_undo" ? labels.viaUndone : null;
}
