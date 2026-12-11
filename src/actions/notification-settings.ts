"use server";

/**
 * 알림 설정 공용 액션(단계 N1) — 모바일 「알림 설정」 · PC 설정 › 알림 이 같이 쓴다(CLAUDE.md `src/actions`). 오류 문구: `dictionary.mobile.notifications.settingsErrors[errorKey]`.
 * 설계: docs/planning/24a-notification-catalog.md §3 · §6, docs/product/14-notification-design.md
 *
 * - 권한은 늘 서버에서: 세션이 없거나 지원 보기(읽기 전용)면 redirect 없이 `forbidden`.
 * - 회사는 세션에서만 — 모든 읽기 · 쓰기에 `organization_id = 세션 회사`(서비스 롤이라 RLS 대신 여기서 막는다).
 * - 개인 설정 · 따라가기 = 본인 줄만. 회사 설정 = `automation.manage`.
 * - 따라가기는 등록할 때도 볼 권한(24a §3-3) — `canFollow` + 대상이 이 회사 것인지. 보낼 때는 엔진이 다시 본다.
 * - 회사 전체('*') 설정 = `saveNotificationOrgWideSettings`(근무 외 급한 알림 · 근무 시간 창, automation.manage).
 * - 저장은 보낸 칸만(undefined = 그대로, null = 지우기) — 부분 저장이 다른 칸을 지우지 않는다.
 * - 급한 알림 확인: `notification_ack` RPC 는 받는 사람을 보지 않는다 → 여기서 「이 회사 열린 사건 · 내가 받은 알림」을 먼저 확인.
 */

import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { catalogEntry, NOTIFICATION_CHANNELS, type FollowTarget, type NotificationChannel } from "@/lib/notifications/catalog";
import { canFollow } from "@/lib/notifications/recipients";

export type NotificationSettingsErrorKey = "forbidden" | "invalid" | "locked" | "not_found" | "failed";
export type NotificationSettingsResult = { ok: true } | { ok: false; errorKey: NotificationSettingsErrorKey };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
const FOLLOW_TARGETS: readonly FollowTarget[] = ["person", "building", "reservation", "maintenance"];
const MODES = ["on", "off", "digest"] as const;
type Mode = (typeof MODES)[number];

type Gate = { ok: true; session: AppSession } | { ok: false; errorKey: "forbidden" };

async function memberGate(): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session) || session.supportMode) return { ok: false, errorKey: "forbidden" };
  return { ok: true, session };
}

function fail(errorKey: NotificationSettingsErrorKey): { ok: false; errorKey: NotificationSettingsErrorKey } {
  return { ok: false, errorKey };
}

function logFailure(action: string, error: { code?: string } | null) {
  console.error(`[notifications] ${action} failed`, { code: error?.code ?? "unknown" });
}

// ── 개인 설정 ─────────────────────────────────────────────────────────────

export async function saveNotificationPreference(input: {
  eventKey: string;
  mode?: Mode | null;
  push?: boolean | null;
}): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const entry = catalogEntry(input.eventKey);
  if (!entry) return fail("invalid");
  if (input.mode != null && !MODES.includes(input.mode)) return fail("invalid");
  // 잠금 사건은 개인이 끄거나 요약으로 돌릴 수 없다(N3) — 엔진도 무시하지만 저장부터 막아 화면과 어긋나지 않게.
  if (entry.locked && (input.mode === "off" || input.mode === "digest")) return fail("locked");

  if (input.mode === undefined && input.push === undefined) return fail("invalid");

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

/** '*' 줄 — 조용한 시간(N4 개인만) · 근무 밖 푸시(P2). 둘 다 null 이면 조용한 시간 없음. */
export async function saveNotificationQuietHours(input: {
  quietStart: string | null;
  quietEnd: string | null;
  pushOutsideDuty: boolean | null;
}): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const { quietStart, quietEnd } = input;
  const bothEmpty = quietStart === null && quietEnd === null;
  const bothValid = quietStart !== null && quietEnd !== null && TIME_RE.test(quietStart) && TIME_RE.test(quietEnd) && quietStart !== quietEnd;
  if (!bothEmpty && !bothValid) return fail("invalid");

  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        organization_id: gate.session.organization.id,
        user_id: gate.session.user.id,
        event_key: "*",
        quiet_start: quietStart,
        quiet_end: quietEnd,
        push_outside_duty: input.pushOutsideDuty,
        updated_at: new Date().toISOString(),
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

/** 대상이 세션 회사 것인가 — 사람은 활성 멤버, 나머지는 그 표의 줄. */
async function targetInOrganization(
  organizationId: string,
  targetType: FollowTarget,
  targetId: string,
): Promise<"yes" | "no" | "error"> {
  const db = getSupabaseServiceClient();
  const read =
    targetType === "person"
      ? db.from("memberships").select("user_id").eq("organization_id", organizationId).eq("user_id", targetId).eq("status", "active").maybeSingle()
      : targetType === "building"
        ? db.from("buildings").select("id").eq("organization_id", organizationId).eq("id", targetId).maybeSingle()
        : targetType === "reservation"
          ? db.from("reservations").select("id").eq("organization_id", organizationId).eq("id", targetId).maybeSingle()
          : db.from("maintenance_reports").select("id").eq("organization_id", organizationId).eq("id", targetId).maybeSingle();
  const { data, error } = await read;
  if (error) {
    // 모양이 틀린 id(uuid 아님)는 「없음」.
    if (error.code === "22P02") return "no";
    logFailure("follow target read", error);
    return "error";
  }
  return data ? "yes" : "no";
}

export async function followNotificationTarget(input: {
  targetType: FollowTarget;
  targetId: string;
  /** null = 그 대상의 모든 사건(볼 수 있는 것만 엔진이 보낸다). */
  eventKey: string | null;
}): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!FOLLOW_TARGETS.includes(input.targetType)) return fail("invalid");
  const targetId = typeof input.targetId === "string" ? input.targetId.trim() : "";
  if (targetId.length < 1 || targetId.length > 120) return fail("invalid");
  if (input.eventKey !== null && !catalogEntry(input.eventKey)) return fail("invalid");
  const tier = session.user.orgTier;
  if (!tier || !canFollow(tier, input.targetType, input.eventKey)) return fail("forbidden");

  const found = await targetInOrganization(session.organization.id, input.targetType, targetId);
  if (found === "error") return fail("failed");
  if (found === "no") return fail("not_found");

  const { error } = await getSupabaseServiceClient().from("notification_follows").insert({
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

export async function unfollowNotificationTarget(followId: string): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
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

export async function saveNotificationOrgSetting(input: {
  eventKey: string;
  enabled?: boolean | null;
  locked?: boolean | null;
  channels?: readonly NotificationChannel[] | null;
  escalationMinutes?: number | null;
  referenceTime?: string | null;
}): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!session.capabilities.includes("automation.manage")) return fail("forbidden");
  const entry = catalogEntry(input.eventKey);
  if (!entry) return fail("invalid");
  if (input.channels != null && !input.channels.every((c) => NOTIFICATION_CHANNELS.includes(c))) return fail("invalid");
  const minutes = input.escalationMinutes;
  if (minutes != null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440)) return fail("invalid");
  if (input.referenceTime != null && !TIME_RE.test(input.referenceTime)) return fail("invalid");

  // M2 — 보낸 칸만 쓴다(펼침은 organization_id 앞에 — 회사 칸을 덮지 못하게). undefined = 그대로 두기, null = 지우기(카탈로그 기본으로).
  const { error } = await getSupabaseServiceClient()
    .from("notification_org_settings")
    .upsert(
      {
        ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
        ...(input.locked !== undefined ? { locked: input.locked } : {}),
        ...(input.channels !== undefined ? { channels: input.channels ? [...new Set(input.channels)] : null } : {}),
        ...(minutes !== undefined ? { escalation_minutes: minutes } : {}),
        ...(input.referenceTime !== undefined ? { reference_time: input.referenceTime } : {}),
        organization_id: session.organization.id,
        event_key: entry.key,
        updated_by: session.user.id,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,event_key" },
    );
  if (error) {
    logFailure("org setting save", error);
    return fail("failed");
  }
  return { ok: true };
}

/**
 * 회사 전체('*' 줄) — 근무 외 급한 알림(P1: 'digest' 기본 · 'push') · 근무 시간 창(work_day_start/end, 회사 시간대 기준 시각).
 * M3 — automation.manage 만. 보낸 칸만 바꾼다. 시각은 둘 다 함께(또는 둘 다 null) · HH:MM · 서로 달라야(DB 체크와 같은 규칙).
 */
export async function saveNotificationOrgWideSettings(input: {
  offHoursUrgent?: "digest" | "push" | null;
  workDayStart?: string | null;
  workDayEnd?: string | null;
}): Promise<NotificationSettingsResult> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const { session } = gate;
  if (!session.capabilities.includes("automation.manage")) return fail("forbidden");
  const { offHoursUrgent, workDayStart, workDayEnd } = input;
  if (offHoursUrgent === undefined && workDayStart === undefined && workDayEnd === undefined) return fail("invalid");
  if (offHoursUrgent != null && offHoursUrgent !== "digest" && offHoursUrgent !== "push") return fail("invalid");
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
        ...(offHoursUrgent !== undefined ? { off_hours_urgent: offHoursUrgent } : {}),
        ...(workDayStart !== undefined ? { work_day_start: workDayStart, work_day_end: workDayEnd ?? null } : {}),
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

export async function acknowledgeNotificationIncident(
  incidentKey: string,
): Promise<{ ok: true; acknowledged: boolean } | { ok: false; errorKey: NotificationSettingsErrorKey }> {
  const gate = await memberGate();
  if (!gate.ok) return gate;
  const { session } = gate;
  if (typeof incidentKey !== "string" || incidentKey.length < 1 || incidentKey.length > 200) return fail("invalid");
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
