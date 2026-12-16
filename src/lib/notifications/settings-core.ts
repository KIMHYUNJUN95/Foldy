import "server-only";

/**
 * 알림 설정 서버 함수(core) — 세션 객체를 받는 순수 함수(문서 23 §6-1). 웹은 `src/actions/notification-settings.ts` 껍데기가
 * 쿠키 세션을 읽어 부르고, 나중의 앱 API(Bearer)도 같은 함수를 부른다. `cookies()` · `redirect()` · `revalidatePath()` 금지.
 * 오류 문구: `dictionary.mobile.notifications.settingsErrors[errorKey]`. 설계: docs/planning/24a-notification-catalog.md §3 · §6,
 * docs/product/14-notification-design.md
 *
 * - 권한은 늘 서버에서: 세션이 없거나 지원 보기(읽기 전용)면 redirect 없이 `forbidden`(`notificationMemberGate`).
 * - 회사는 세션에서만 — 모든 읽기 · 쓰기에 `organization_id = 세션 회사`(서비스 롤이라 RLS 대신 여기서 막는다).
 * - 개인 설정 · 따라가기 = 본인 줄만. 회사 설정 = `automation.manage`.
 * - 따라가기는 등록할 때도 볼 권한(24a §3-3) — `canFollow` + 대상이 이 회사 것인지. 보낼 때는 엔진이 다시 본다.
 * - 회사 전체('*') 설정 = `saveNotificationOrgWideSettingsForSession`(근무 외 급한 알림 · 근무 시간 창, automation.manage).
 * - 저장은 보낸 칸만(undefined = 그대로, null = 지우기) — 부분 저장이 다른 칸을 지우지 않는다.
 * - 「언제부터 알릴까요」 기준 분(`trigger_minutes`)은 회사 표 저장에 같이 — 손님 답 없음 · 재고 소식 없음만, 1~10080 · null = 기본.
 * - N4: 개인 큰 선택 `saveNotificationDeliveryStyleForSession`, 회사 표 한 번에 저장 `saveNotificationCompanySettingsForSession`
 *   (추천으로 되돌리기 = 줄 지우기). 잠금(직원이 끌 수 있는지)은 어드민 단계만 바꾼다 · 잠금 알림은 개인이 끄거나 요약으로 못 돌린다
 *   (회사 줄의 잠금이 카탈로그보다 먼저).
 * - 근무 외 직원 호출 받는 사람 `saveNotificationOffHoursRecipientsForSession`(automation.manage · 받을 권한 있는 멤버만).
 * - 급한 알림 확인: `notification_ack` RPC 는 받는 사람을 보지 않는다 → 여기서 「이 회사 열린 사건 · 내가 받은 알림」을 먼저 확인.
 */

import type { Database } from "@/types/database";
import { tierCan } from "@/config/capabilities";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  catalogEntry,
  isNotificationOsLevel,
  LOWERABLE_OS_LEVELS,
  osLevelRank,
  type FollowTarget,
  type NotificationOsLevel,
} from "@/lib/notifications/catalog";
import { isPreviewLevel, type PreviewLevel } from "@/lib/notifications/native-settings";
import {
  canFollow,
  isDeliveryStyle,
  type DeliveryStyle,
} from "@/lib/notifications/recipients";
import {
  MAX_ESCALATION_MINUTES,
  ORG_URGENCIES,
  DEFAULT_RETENTION_DAYS,
  RESERVATION_FILTER_EVENT,
  TRIGGER_MINUTE_EVENTS,
  companyTriggerOnly,
  effectiveLocked,
  isEmptyReservationFilter,
  isRetentionDays,
  validateReservationFilter,
  type RetentionDays,
  eventSource,
  isKnownSettingsEvent,
  orgFieldsForUrgency,
  storedTriggerMinutes,
  validTriggerMinutes,
  personalDigestAllowed,
  personalEventEntries,
  type OrgUrgency,
} from "@/lib/notifications/settings-model";
import { notificationMemberGate } from "@/lib/notifications/session-gate";

export type NotificationSettingsErrorKey =
  "forbidden" | "invalid" | "locked" | "not_found" | "failed";
export type NotificationSettingsResult =
  { ok: true } | { ok: false; errorKey: NotificationSettingsErrorKey };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FOLLOW_TARGETS: readonly FollowTarget[] = [
  "person",
  "building",
  "reservation",
  "maintenance",
];
const MODES = ["on", "off", "digest"] as const;
export type NotificationPreferenceMode = (typeof MODES)[number];

function fail(errorKey: NotificationSettingsErrorKey): {
  ok: false;
  errorKey: NotificationSettingsErrorKey;
} {
  return { ok: false, errorKey };
}

function validMinutes(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === "number" &&
      Number.isInteger(value) &&
      value >= 1 &&
      value <= MAX_ESCALATION_MINUTES)
  );
}

function logFailure(action: string, error: { code?: string } | null) {
  console.error(`[notifications] ${action} failed`, {
    code: error?.code ?? "unknown",
  });
}

// ── 개인 설정 ─────────────────────────────────────────────────────────────

/** 셀프 체크인을 쓰는 회사인가 — 숙소 설정 줄이 하나라도 있으면. 읽기 실패는 「안 씀」(알림 줄만 숨는다). */
export async function selfCheckinEnabled(organizationId: string): Promise<boolean> {
  try {
    // checkin 스키마 — `@/lib/checkin/server` 는 웹 세션을 끌고 와서 core 에선 직접 쓴다.
    const { count, error } = await getSupabaseServiceClient()
      .schema("checkin")
      .from("property_settings")
      .select("property_key", { count: "exact", head: true })
      .eq("organization_id", organizationId);
    return !error && (count ?? 0) > 0;
  } catch {
    return false;
  }
}

/** 이 사람 화면 목록에 있는 사건인가 — 단계 · 기능 켜짐 · 연결 안 된(pending) 사건 빼기. 화면 목록과 같은 판정. */
async function inPersonalList(session: AppSession & { organization: { id: string } }, key: string): Promise<boolean> {
  const tier = session.user.orgTier ?? "staff";
  // 셀프 체크인 켜짐은 DB 를 읽어야 해서 그 사건일 때만 본다. 손님 AI 넘김은 화면처럼 아직 끔.
  const selfCheckin = eventSource(key) === "self_checkin" ? await selfCheckinEnabled(session.organization.id) : false;
  const flags = { features: session.enabledFeatures ?? [], selfCheckin, guestAi: false };
  return personalEventEntries(tier, flags).some((e) => e.key === key);
}

export async function saveNotificationPreferenceForSession(
  rawSession: AppSession | null,
  input: {
    eventKey: string;
    mode?: NotificationPreferenceMode | null;
    push?: boolean | null;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const entry = catalogEntry(input.eventKey);
  if (!entry || !isKnownSettingsEvent(entry.key, "personal")) return fail("invalid");
  if (!(await inPersonalList(gate.session, entry.key))) return fail("invalid");
  if (input.mode != null && !MODES.includes(input.mode)) return fail("invalid");
  if (input.push != null && typeof input.push !== "boolean")
    return fail("invalid");
  // 앱 안 알림만인 사건(N7 일반 공지)은 개인이 푸시를 켤 수 없다(엔진도 보내지 않는다).
  if (input.push === true && entry.inAppOnly) return fail("invalid");
  // 잠금 사건은 개인이 끄거나 요약으로 돌릴 수 없다(N3) — 잠금은 회사 줄이 카탈로그보다 먼저(N4: 회사가 풀었거나 새로 잠갔을 수 있다).
  if (input.mode === "off" || input.mode === "digest") {
    const orgRow = await getSupabaseServiceClient()
      .from("notification_org_settings")
      .select("locked")
      .eq("organization_id", gate.session.organization.id)
      .eq("event_key", entry.key)
      .maybeSingle();
    if (orgRow.error) {
      logFailure("preference lock read", orgRow.error);
      return fail("failed");
    }
    const locked = effectiveLocked(entry, orgRow.data ?? undefined);
    if (locked) return fail("locked");
    if (input.mode === "digest" && !personalDigestAllowed(entry, locked))
      return fail("invalid");
  }

  if (input.mode === undefined && input.push === undefined)
    return fail("invalid");

  // M2 — 보낸 칸만 쓴다(펼침은 organization_id 앞에 — 회사 칸을 덮지 못하게). undefined = 그대로 두기, null = 지우기(회사 기본으로).
  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        ...(input.mode !== undefined ? { mode: input.mode } : {}),
        ...(input.push !== undefined ? { push: input.push } : {}),
        organization_id: gate.session.organization.id,
        user_id: gate.session.user.id,
        event_key: entry.key,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("preference save", error);
    return fail("failed");
  }
  return { ok: true };
}

/**
 * 새 예약 개인 조건(묶음 4-b) — 채널 여러 개 · 최소 숙박 수. 아무것도 안 고르면 칸을 비운다(모두 받음).
 * 본인 줄만(세션 회사 · 세션 사람), 새 예약이 이 사람 개인 목록에 있을 때만. 받는 방법(mode)은 건드리지 않는다.
 */
export async function saveNotificationReservationFilterForSession(
  rawSession: AppSession | null,
  input: unknown,
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const filter = validateReservationFilter(input);
  if (!filter) return fail("invalid");
  if (!(await inPersonalList(gate.session, RESERVATION_FILTER_EVENT))) return fail("invalid");
  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        filters: isEmptyReservationFilter(filter) ? null : filter,
        organization_id: gate.session.organization.id,
        user_id: gate.session.user.id,
        event_key: RESERVATION_FILTER_EVENT,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("reservation filter save", error);
    return fail("failed");
  }
  return { ok: true };
}

/** '*' 줄 — 조용한 시간(N4 개인만) · 근무 밖 푸시(P2). 둘 다 null 이면 조용한 시간 없음. */
export async function saveNotificationQuietHoursForSession(
  rawSession: AppSession | null,
  input: {
    quietStart: string | null;
    quietEnd: string | null;
    /** undefined = 그대로(N4 화면은 큰 선택으로 대신한다). */
    pushOutsideDuty?: boolean | null;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { quietStart, quietEnd } = input;
  const bothEmpty = quietStart === null && quietEnd === null;
  const bothValid =
    quietStart !== null &&
    quietEnd !== null &&
    TIME_RE.test(quietStart) &&
    TIME_RE.test(quietEnd) &&
    quietStart !== quietEnd;
  if (!bothEmpty && !bothValid) return fail("invalid");

  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        ...(input.pushOutsideDuty !== undefined
          ? { push_outside_duty: input.pushOutsideDuty }
          : {}),
        quiet_start: quietStart,
        quiet_end: quietEnd,
        updated_at: new Date().toISOString(),
        // 회사 · 본인 키는 펼침 뒤(덮어쓸 수 없게).
        organization_id: gate.session.organization.id,
        user_id: gate.session.user.id,
        event_key: "*",
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("quiet hours save", error);
    return fail("failed");
  }
  return { ok: true };
}

// ── 따라가기 ──────────────────────────────────────────────────────────────

/** '*' 줄 — N4 「알림 받는 방식」 큰 선택(모두 바로 · 근무 중에만 · 중요한 것만). null = 단계 기본. */
export async function saveNotificationDeliveryStyleForSession(
  rawSession: AppSession | null,
  input: {
    style: DeliveryStyle | null;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (input?.style !== null && !isDeliveryStyle(input?.style))
    return fail("invalid");
  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        organization_id: gate.session.organization.id,
        user_id: gate.session.user.id,
        event_key: "*",
        delivery_style: input.style,
        // 예전 「근무 밖에도 푸시」 칸은 방식이 대신한다 — 남아 있으면 「추천(null)」을 골라도 important 로 읽힌다.
        push_outside_duty: null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("delivery style save", error);
    return fail("failed");
  }
  return { ok: true };
}

/** 대상이 세션 회사 것인가 — 사람은 활성 멤버, 나머지는 그 표의 줄. */
async function targetInOrganization(
  organizationId: string,
  targetType: FollowTarget,
  targetId: string,
): Promise<"yes" | "no" | "error"> {
  const db = getSupabaseServiceClient();
  const read =
    targetType === "person"
      ? db
          .from("memberships")
          .select("user_id")
          .eq("organization_id", organizationId)
          .eq("user_id", targetId)
          .eq("status", "active")
          .maybeSingle()
      : targetType === "building"
        ? db
            .from("buildings")
            .select("id")
            .eq("organization_id", organizationId)
            .eq("id", targetId)
            .maybeSingle()
        : targetType === "reservation"
          ? db
              .from("reservations")
              .select("id")
              .eq("organization_id", organizationId)
              .eq("id", targetId)
              .maybeSingle()
          : db
              .from("maintenance_reports")
              .select("id")
              .eq("organization_id", organizationId)
              .eq("id", targetId)
              .maybeSingle();
  const { data, error } = await read;
  if (error) {
    // 모양이 틀린 id(uuid 아님)는 「없음」.
    if (error.code === "22P02") return "no";
    logFailure("follow target read", error);
    return "error";
  }
  return data ? "yes" : "no";
}

export async function followNotificationTargetForSession(
  rawSession: AppSession | null,
  input: {
    targetType: FollowTarget;
    targetId: string;
    /** null = 그 대상의 모든 사건(볼 수 있는 것만 엔진이 보낸다). */
    eventKey: string | null;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!FOLLOW_TARGETS.includes(input.targetType)) return fail("invalid");
  const targetId =
    typeof input.targetId === "string" ? input.targetId.trim() : "";
  if (targetId.length < 1 || targetId.length > 120) return fail("invalid");
  if (input.eventKey !== null && !catalogEntry(input.eventKey))
    return fail("invalid");
  const tier = session.user.orgTier;
  if (!tier || !canFollow(tier, input.targetType, input.eventKey))
    return fail("forbidden");

  const found = await targetInOrganization(
    session.organization.id,
    input.targetType,
    targetId,
  );
  if (found === "error") return fail("failed");
  if (found === "no") return fail("not_found");

  const { error } = await getSupabaseServiceClient()
    .from("notification_follows")
    .insert({
      organization_id: session.organization.id,
      user_id: session.user.id,
      target_type: input.targetType,
      target_id: targetId,
      event_key: input.eventKey,
    });
  // 이미 따라가는 중(고유 색인) = 원하는 상태 그대로.
  if (error && error.code !== "23505") {
    logFailure("follow insert", error);
    return fail("failed");
  }
  return { ok: true };
}

export async function unfollowNotificationTargetForSession(
  rawSession: AppSession | null,
  followId: string,
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { error } = await getSupabaseServiceClient()
    .from("notification_follows")
    .delete()
    .eq("organization_id", gate.session.organization.id)
    .eq("user_id", gate.session.user.id)
    .eq("id", followId);
  if (error) {
    if (error.code === "22P02") return fail("not_found");
    logFailure("unfollow", error);
    return fail("failed");
  }
  return { ok: true };
}

// ── 회사 설정(automation.manage) ──────────────────────────────────────────

/**
 * 회사 전체('*' 줄) — 근무 외 급한 알림(P1: 'digest' 기본 · 'push') · 근무 시간 창(work_day_start/end, 회사 시간대 기준 시각).
 * M3 — automation.manage 만. 보낸 칸만 바꾼다. 시각은 둘 다 함께(또는 둘 다 null) · HH:MM · 서로 달라야(DB 체크와 같은 규칙).
 */
export async function saveNotificationOrgWideSettingsForSession(
  rawSession: AppSession | null,
  input: {
    offHoursUrgent?: "digest" | "push" | null;
    workDayStart?: string | null;
    workDayEnd?: string | null;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!session.capabilities.includes("automation.manage"))
    return fail("forbidden");
  const { offHoursUrgent, workDayStart, workDayEnd } = input;
  if (
    offHoursUrgent === undefined &&
    workDayStart === undefined &&
    workDayEnd === undefined
  )
    return fail("invalid");
  if (
    offHoursUrgent != null &&
    offHoursUrgent !== "digest" &&
    offHoursUrgent !== "push"
  )
    return fail("invalid");
  if (workDayStart !== undefined || workDayEnd !== undefined) {
    const bothNull = workDayStart === null && workDayEnd === null;
    const bothValid =
      typeof workDayStart === "string" &&
      typeof workDayEnd === "string" &&
      TIME_RE.test(workDayStart) &&
      TIME_RE.test(workDayEnd) &&
      workDayStart !== workDayEnd;
    if (!bothNull && !bothValid) return fail("invalid");
  }

  const { error } = await getSupabaseServiceClient()
    .from("notification_org_settings")
    .upsert(
      {
        ...(offHoursUrgent !== undefined
          ? { off_hours_urgent: offHoursUrgent }
          : {}),
        ...(workDayStart !== undefined
          ? { work_day_start: workDayStart, work_day_end: workDayEnd ?? null }
          : {}),
        organization_id: session.organization.id,
        event_key: "*",
        updated_by: session.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,event_key" },
    );
  if (error) {
    logFailure("org-wide setting save", error);
    return fail("failed");
  }
  return { ok: true };
}

// ── ★ 급한 알림 확인 → 다음 사람 멈춤(24a §2) ───────────────────────────

export type CompanyEventPatch = {
  eventKey: string;
  enabled?: boolean;
  /** 직원이 끌 수 없게(어드민 단계만). */
  locked?: boolean;
  urgency?: OrgUrgency;
  escalationMinutes?: number | null;
  escalationMinutesFinal?: number | null;
  referenceTime?: string | null;
  /**
   * 「언제부터 알릴까요」 기준 분 — `TRIGGER_MINUTE_EVENTS` 사건만(손님 답 없음 · 재고 소식 없음), 1~10080 정수(DB 체크와 같음).
   * null = 제품 기본으로 되돌리기. 기본과 같은 값도 null 로 저장한다.
   */
  triggerMinutes?: number | null;
  /** B1 휴대폰 알림 단계 — 카탈로그보다 낮추기만(24b §1-1 · B-2). null = 추천(카탈로그)으로. */
  osLevel?: NotificationOsLevel | null;
};

export type CompanyWidePatch = {
  offHoursUrgent?: "digest" | "push";
  /** B1 잠금 화면 미리보기 회사 기본(24b §1-3 · B-4). null = 추천(safe). */
  previewLevel?: PreviewLevel | null;
  /** 미리보기를 회사 값으로 고정 — 어드민 단계만. */
  previewLocked?: boolean;
  workDayStart?: string | null;
  workDayEnd?: string | null;
  morningSummaryTime?: string | null;
  /** 알림 보관 기간(일, 묶음 4-b) — 30 · 90 · 180 · 365. 90(기본)은 null 로 저장. */
  retentionDays?: RetentionDays;
};

const MAX_COMPANY_PATCHES = 100;
type OrgSettingInsert =
  Database["public"]["Tables"]["notification_org_settings"]["Insert"];

/**
 * N4 회사 알림 표를 한 번에 저장 — PC 저장 막대 · 모바일 시트 「완료」. automation.manage 만, 회사는 세션에서만.
 * - `events`: 바뀐 사건만. 「얼마나 급한가요」는 `orgFieldsForUrgency` 로 channels · digest 로 바꾼다(추천과 같으면 null).
 * - `reset`: 추천으로 되돌릴 사건 — 그 회사 줄을 지운다(같은 키가 events 에도 있으면 invalid).
 * - `wide`: 모든 알림 공통 — 근무 밖 급한 알림 · 근무 시간 · 아침 요약 시각.
 * - 잠금(직원이 끌 수 있는지)을 바꾸거나 잠긴 알림을 끄는 일 · 잠금 알림을 추천으로 되돌리는 일은 어드민 단계만.
 * 검사를 모두 마친 뒤에 쓴다(틀린 칸 · 권한 없는 칸이 하나라도 있으면 아무것도 쓰지 않는다).
 * 쓰기는 한 트랜잭션이 아니다 — 줄마다 upsert 뒤 되돌리기 delete. 쓰는 도중 DB 오류가 나면 앞 줄은 저장된 채 `failed`
 * (화면은 저장 전 값을 그대로 들고 있어 다시 저장하면 같은 값으로 맞춰진다). 한 번에 묶으려면 RPC(새 마이그레이션)가 필요 — 미룸.
 */
export async function saveNotificationCompanySettingsForSession(
  rawSession: AppSession | null,
  input: {
    events?: readonly CompanyEventPatch[];
    reset?: readonly string[];
    wide?: CompanyWidePatch;
  },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!session.capabilities.includes("automation.manage"))
    return fail("forbidden");
  const events = Array.isArray(input?.events) ? input.events : [];
  const reset = Array.isArray(input?.reset) ? input.reset : [];
  const wide =
    input?.wide && typeof input.wide === "object" ? input.wide : undefined;
  if (events.length + reset.length > MAX_COMPANY_PATCHES)
    return fail("invalid");
  if (events.length === 0 && reset.length === 0 && !wide)
    return fail("invalid");

  const seen = new Set<string>();
  for (const key of [...events.map((e) => e?.eventKey), ...reset]) {
    if (typeof key !== "string" || !isKnownSettingsEvent(key) || seen.has(key))
      return fail("invalid");
    seen.add(key);
  }
  const isAdmin = session.user.orgTier === "admin";

  const db = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const now = new Date().toISOString();

  // 지금 잠금(회사 줄이 카탈로그보다 먼저) — 「아침에 한 번에」 가능 여부 · 잠긴 알림 끄기 · 잠긴 알림 되돌리기 판정.
  let lockedNow = new Map<string, boolean | null>();
  if (events.length || reset.length) {
    const current = await db
      .from("notification_org_settings")
      .select("event_key, locked")
      .eq("organization_id", organizationId)
      .in("event_key", [...events.map((e) => e.eventKey), ...reset]);
    if (current.error) {
      logFailure("company settings read", current.error);
      return fail("failed");
    }
    lockedNow = new Map(
      (current.data ?? []).map((r) => [r.event_key, r.locked]),
    );
  }

  // 잠긴 알림(회사가 잠갔거나 카탈로그 잠금)을 추천으로 되돌리는 일도 어드민만 — 되돌리면 잠금이 바뀔 수 있다.
  if (
    !isAdmin &&
    reset.some((key) => {
      const entry = catalogEntry(key);
      return (
        !!entry &&
        effectiveLocked(entry, { locked: lockedNow.get(key) ?? null })
      );
    })
  )
    return fail("forbidden");

  const rows: OrgSettingInsert[] = [];
  for (const patch of events) {
    const entry = catalogEntry(patch.eventKey);
    if (!entry) return fail("invalid");
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean")
      return fail("invalid");
    if (patch.locked !== undefined && typeof patch.locked !== "boolean")
      return fail("invalid");
    if (patch.locked !== undefined && !isAdmin) return fail("forbidden");
    // 3순위 줄(출근 늦음)은 「알리기 시작」만 — 받는 방법 · 잠금 · 끄기는 따라가기 · 개인 켜기 사건이라 회사 칸이 없다.
    if (
      companyTriggerOnly(entry) &&
      (patch.enabled !== undefined || patch.locked !== undefined || patch.urgency !== undefined ||
        patch.escalationMinutes !== undefined || patch.escalationMinutesFinal !== undefined ||
        patch.referenceTime !== undefined || patch.osLevel !== undefined)
    )
      return fail("invalid");
    if (
      !validMinutes(patch.escalationMinutes) ||
      !validMinutes(patch.escalationMinutesFinal)
    )
      return fail("invalid");
    if (
      (patch.escalationMinutes != null ||
        patch.escalationMinutesFinal != null) &&
      !entry.urgent
    )
      return fail("invalid");
    if (patch.referenceTime != null && !TIME_RE.test(patch.referenceTime))
      return fail("invalid");
    if (
      patch.triggerMinutes !== undefined &&
      (!TRIGGER_MINUTE_EVENTS[entry.key] ||
        (patch.triggerMinutes !== null && !validTriggerMinutes(patch.triggerMinutes)))
    )
      return fail("invalid");
    if (patch.urgency !== undefined && !ORG_URGENCIES.includes(patch.urgency))
      return fail("invalid");
    if (
      patch.osLevel != null &&
      (!isNotificationOsLevel(patch.osLevel) ||
        !LOWERABLE_OS_LEVELS.includes(patch.osLevel) ||
        osLevelRank(patch.osLevel) >= osLevelRank(entry.osLevel))
    )
      return fail("invalid");
    const locked =
      patch.locked ??
      effectiveLocked(entry, { locked: lockedNow.get(entry.key) ?? null });
    if (patch.enabled === false && locked && !isAdmin) return fail("forbidden");
    const urgencyFields =
      patch.urgency !== undefined
        ? orgFieldsForUrgency(entry, patch.urgency, locked)
        : undefined;
    if (urgencyFields === null) return fail("invalid");
    rows.push({
      // 추천과 같은 값은 null — 카탈로그 기본을 따라간다(카탈로그가 바뀌면 같이 바뀜).
      ...(patch.enabled !== undefined
        ? { enabled: patch.enabled ? null : false }
        : {}),
      ...(patch.locked !== undefined
        ? {
            locked:
              patch.locked === (entry.locked ?? false) ? null : patch.locked,
          }
        : {}),
      ...(urgencyFields
        ? { channels: urgencyFields.channels, digest: urgencyFields.digest }
        : {}),
      ...(patch.escalationMinutes !== undefined
        ? { escalation_minutes: patch.escalationMinutes }
        : {}),
      ...(patch.escalationMinutesFinal !== undefined
        ? { escalation_minutes_final: patch.escalationMinutesFinal }
        : {}),
      ...(patch.referenceTime !== undefined
        ? { reference_time: patch.referenceTime }
        : {}),
      ...(patch.osLevel !== undefined ? { os_level: patch.osLevel } : {}),
      ...(patch.triggerMinutes !== undefined
        ? {
            trigger_minutes:
              patch.triggerMinutes === null ? null : storedTriggerMinutes(entry.key, patch.triggerMinutes),
          }
        : {}),
      updated_by: session.user.id,
      updated_at: now,
      organization_id: organizationId,
      event_key: entry.key,
    });
  }

  if (wide) {
    const {
      offHoursUrgent,
      workDayStart,
      workDayEnd,
      morningSummaryTime,
      previewLevel,
      previewLocked,
      retentionDays,
    } = wide;
    if (retentionDays !== undefined && !isRetentionDays(retentionDays)) return fail("invalid");
    if (previewLevel != null && !isPreviewLevel(previewLevel))
      return fail("invalid");
    if (previewLocked !== undefined && typeof previewLocked !== "boolean")
      return fail("invalid");
    if (previewLocked !== undefined && !isAdmin) return fail("forbidden");
    // 결정 B1-7: 회사 미리보기가 잠겨 있으면 그 값도 어드민만 바꾼다(잠금 = 어드민이 정한 값 고정).
    if (previewLevel !== undefined && !isAdmin) {
      const lock = await db
        .from("notification_org_settings")
        .select("preview_locked")
        .eq("organization_id", organizationId)
        .eq("event_key", "*")
        .maybeSingle();
      if (lock.error) {
        logFailure("company preview lock read", lock.error);
        return fail("failed");
      }
      if (lock.data?.preview_locked) return fail("forbidden");
    }
    const previewTouched =
      previewLevel !== undefined || previewLocked !== undefined;
    if (
      offHoursUrgent !== undefined &&
      offHoursUrgent !== "digest" &&
      offHoursUrgent !== "push"
    )
      return fail("invalid");
    const hoursTouched = workDayStart !== undefined || workDayEnd !== undefined;
    if (hoursTouched) {
      const bothNull = workDayStart == null && workDayEnd == null;
      const bothValid =
        typeof workDayStart === "string" &&
        typeof workDayEnd === "string" &&
        TIME_RE.test(workDayStart) &&
        TIME_RE.test(workDayEnd) &&
        workDayStart !== workDayEnd;
      if (!bothNull && !bothValid) return fail("invalid");
    }
    if (morningSummaryTime != null && !TIME_RE.test(morningSummaryTime))
      return fail("invalid");
    if (offHoursUrgent !== undefined || hoursTouched || previewTouched) {
      rows.push({
        ...(previewLevel !== undefined
          ? { preview_level: previewLevel === "safe" ? null : previewLevel }
          : {}),
        ...(previewLocked !== undefined
          ? { preview_locked: previewLocked ? true : null }
          : {}),
        ...(offHoursUrgent !== undefined
          ? { off_hours_urgent: offHoursUrgent }
          : {}),
        ...(hoursTouched
          ? {
              work_day_start: workDayStart ?? null,
              work_day_end: workDayEnd ?? null,
            }
          : {}),
        updated_by: session.user.id,
        updated_at: now,
        organization_id: organizationId,
        event_key: "*",
      });
    }
    if (retentionDays !== undefined) {
      // 따로 한 줄 — 같은 '*' 줄이지만 보낸 칸만 쓴다(위 줄과 섞으면 빠진 칸이 null 로 덮인다).
      rows.push({
        retention_days: retentionDays === DEFAULT_RETENTION_DAYS ? null : retentionDays,
        updated_by: session.user.id,
        updated_at: now,
        organization_id: organizationId,
        event_key: "*",
      });
    }
    if (morningSummaryTime !== undefined) {
      rows.push({
        organization_id: organizationId,
        event_key: "summary.morning",
        reference_time: morningSummaryTime,
        updated_by: session.user.id,
        updated_at: now,
      });
    }
  }

  // 칸이 다른 줄을 한 upsert 에 섞으면 빠진 칸이 null 로 덮인다 → 줄마다 따로(보낸 칸만 바꾸기).
  for (const row of rows) {
    const { error } = await db
      .from("notification_org_settings")
      .upsert(
        { ...row, organization_id: organizationId },
        { onConflict: "organization_id,event_key" },
      );
    if (error) {
      logFailure("company settings save", error);
      return fail("failed");
    }
  }
  if (reset.length) {
    const { error } = await db
      .from("notification_org_settings")
      .delete()
      .eq("organization_id", organizationId)
      .in("event_key", [...reset]);
    if (error) {
      logFailure("company settings reset", error);
      return fail("failed");
    }
  }
  return { ok: true };
}

export async function acknowledgeNotificationIncidentForSession(
  rawSession: AppSession | null,
  incidentKey: string,
): Promise<
  | { ok: true; acknowledged: boolean }
  | { ok: false; errorKey: NotificationSettingsErrorKey }
> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { session } = gate;
  if (
    typeof incidentKey !== "string" ||
    incidentKey.length < 1 ||
    incidentKey.length > 200
  )
    return fail("invalid");
  const db = getSupabaseServiceClient();

  // M5 — 같은 키는 확인 뒤 새 사건으로 다시 쓰일 수 있다 → 열린(확인 전) 사건 하나만.
  const incident = await db
    .from("notification_acks")
    .select("id")
    .eq("organization_id", session.organization.id)
    .eq("incident_key", incidentKey)
    .is("acked_at", null)
    .maybeSingle();
  if (incident.error) {
    logFailure("ack incident read", incident.error);
    return fail("failed");
  }
  if (!incident.data) return fail("not_found");

  // 받는 사람만 확인할 수 있다 — 이 사건(id)의 알림을 실제로 받았는가(예전 같은 키 사건의 알림은 안 셈).
  const received = await db
    .from("notifications")
    .select("id")
    .eq("organization_id", session.organization.id)
    .eq("recipient_user_id", session.user.id)
    .eq("payload->>incidentId", incident.data.id)
    .limit(1);
  if (received.error) {
    logFailure("ack recipient read", received.error);
    return fail("failed");
  }
  if (!received.data || received.data.length === 0) return fail("forbidden");

  const { data, error } = await db.rpc("notification_ack", {
    p_organization_id: session.organization.id,
    p_incident_key: incidentKey,
    p_user_id: session.user.id,
  });
  if (error) {
    logFailure("ack", error);
    return fail("failed");
  }
  return { ok: true, acknowledged: data === true };
}

// ── 근무 외 직원 호출 받는 사람(2026-12-16) ─────────────────────────────────

/** 한 사건에 고를 수 있는 최대 인원(DB 함수와 같은 상한). */
export const MAX_OFF_HOURS_RECIPIENTS = 50;
/** 근무 외 당번을 고를 수 있는 사건 — 카탈로그 `offHoursOnCall`(지금은 직원 호출 하나). */
export const OFF_HOURS_ON_CALL_EVENT = "checkin.staff_call";
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * 근무 외 직원 호출 받는 사람 목록 바꾸기 — 회사 알림 설정을 바꿀 수 있는 사람(`automation.manage`)만, 회사는 세션에서만.
 * 고른 사람은 모두 이 회사의 받을 수 있는 멤버(활성 · 정지 아님 · 운영자 아님 = `notification_member_candidates`)이고
 * 단계가 `checkin.call` 을 가져야 한다 — 하나라도 아니면 `invalid`(아무것도 쓰지 않음). 빈 목록 = 어드민 단계 전원(엔진).
 * 쓰기는 DB 함수 하나(지우고 넣기 한 트랜잭션) — 회사 밖 사람은 복합 외래키가 다시 막는다.
 */
export async function saveNotificationOffHoursRecipientsForSession(
  rawSession: AppSession | null,
  input: { userIds: readonly string[] },
): Promise<NotificationSettingsResult> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!session.capabilities.includes("automation.manage"))
    return fail("forbidden");
  const raw = Array.isArray(input?.userIds) ? input.userIds : null;
  if (!raw || raw.length > MAX_OFF_HOURS_RECIPIENTS) return fail("invalid");
  if (!raw.every((id) => typeof id === "string" && UUID_RE.test(id)))
    return fail("invalid");
  const userIds = [...new Set(raw.map((id) => id.toLowerCase()))];
  const organizationId = session.organization.id;
  const db = getSupabaseServiceClient();

  if (userIds.length > 0) {
    const members = await db.rpc("notification_member_candidates", {
      p_organization_id: organizationId,
    });
    if (members.error) {
      logFailure("off-hours recipients members", members.error);
      return fail("failed");
    }
    const eligible = new Set(
      (members.data ?? [])
        .filter((m) => tierCan(m.tier, "checkin.call"))
        .map((m) => m.user_id.toLowerCase()),
    );
    if (!userIds.every((id) => eligible.has(id))) return fail("invalid");
  }

  const { error } = await db.rpc("notification_set_off_hours_recipients", {
    p_organization_id: organizationId,
    p_event_key: OFF_HOURS_ON_CALL_EVENT,
    p_user_ids: userIds,
    p_actor: session.user.id,
  });
  if (error) {
    logFailure("off-hours recipients save", error);
    return fail("failed");
  }
  return { ok: true };
}
