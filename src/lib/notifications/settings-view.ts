import "server-only";

/**
 * N4 알림 설정 화면 데이터 — 모바일 「설정 › 알림」 · 대시보드 「설정 › 알림」이 같이 쓴다.
 * 세션 회사 · 본인 줄만 읽는다(서비스 키 — 화면 권한은 호출하는 페이지 게이트 + 저장 액션이 다시 본다).
 * 회사 칸은 automation.manage 가 있을 때만 채운다. 빈 회사(설정 줄 · 멤버 0)에서도 추천값으로 그려진다.
 */
import { tierCan, type OrgTier } from "@/config/capabilities";
import { withB1ColumnFallback } from "@/lib/notifications/b1-schema-fallback";
import { DEFAULT_PREVIEW_LEVEL, isPreviewLevel } from "@/lib/notifications/native-settings";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { isDeliveryStyle, resolveDeliveryStyle } from "@/lib/notifications/recipients";
import { OFF_HOURS_ON_CALL_EVENT, selfCheckinEnabled } from "@/lib/notifications/settings-core";
import {
  DEFAULT_REFERENCE_TIMES,
  DEFAULT_RETENTION_DAYS,
  RESERVATION_FILTER_EVENT,
  companyEventEntries,
  companyEventView,
  effectiveLocked,
  hasHiddenOptionalSources,
  isRetentionDays,
  parseReservationFilter,
  personalDigestAllowed,
  personalFollowDefault,
  personalEventEntries,
  personalSubjectAuto,
  personalModeOf,
  settingGroupOf,
  type NotificationSettingsView,
  type OffHoursCallView,
  type OrgEventRow,
  type ReservationFilter,
  type RetentionDays,
  type SourceFlags,
} from "@/lib/notifications/settings-model";

/** 회사 줄 — B1 칸(os_level · preview_*)이 아직 없는 DB(마이그레이션 전 배포)에서는 비어 온다. */
type OrgViewRow = OrgEventRow & {
  event_key: string;
  off_hours_urgent?: string | null;
  work_day_start?: string | null;
  work_day_end?: string | null;
  preview_level?: string | null;
  preview_locked?: boolean | null;
};

/**
 * 근무 외 직원 호출 받는 사람 — 고를 수 있는 사람(받을 수 있는 멤버 중 checkin.call 단계) + 이름 + 지금 목록.
 * 읽기 실패(표가 아직 없는 DB 포함)는 화면 전체를 막지 않는다 — 고르기 칸만 숨긴다(null).
 */
async function loadOffHoursCallView(
  organizationId: string,
  members: readonly { user_id: string; tier: OrgTier }[],
): Promise<OffHoursCallView | null> {
  const db = getSupabaseServiceClient();
  const eligible = members.filter((m) => tierCan(m.tier, "checkin.call"));
  const [listRes, namesRes] = await Promise.all([
    db
      .from("notification_off_hours_recipients")
      .select("user_id")
      .eq("organization_id", organizationId)
      .eq("event_key", OFF_HOURS_ON_CALL_EVENT),
    eligible.length
      ? db.from("profiles").select("id, name").in("id", eligible.map((m) => m.user_id))
      : Promise.resolve({ data: [] as { id: string; name: string }[], error: null }),
  ]);
  if (listRes.error || namesRes.error) {
    console.error("[notifications] off-hours recipients view failed", listRes.error?.code ?? namesRes.error?.code ?? "unknown");
    return null;
  }
  const names = new Map((namesRes.data ?? []).map((p) => [p.id, p.name]));
  const eligibleIds = new Set(eligible.map((m) => m.user_id));
  const stored = (listRes.data ?? []).map((r) => r.user_id);
  const options = eligible
    .map((m) => ({ userId: m.user_id, name: names.get(m.user_id)?.trim() || "—", tier: m.tier }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return {
    eventKey: OFF_HOURS_ON_CALL_EVENT,
    options,
    selected: stored.filter((id) => eligibleIds.has(id)),
    staleCount: stored.filter((id) => !eligibleIds.has(id)).length,
  };
}

const hhmm = (value: string | null | undefined) => (value ? value.slice(0, 5) : null);

/** 회사 알림 보관 기간 — 칸이 없는 DB(마이그레이션 전)면 null(화면이 칸을 숨긴다). 값이 없으면 기본 90일. */
async function loadRetentionDays(organizationId: string): Promise<RetentionDays | null> {
  const { data, error } = await getSupabaseServiceClient()
    .from("notification_org_settings")
    .select("retention_days")
    .eq("organization_id", organizationId)
    .eq("event_key", "*")
    .maybeSingle();
  if (error) return null;
  return isRetentionDays(data?.retention_days) ? data.retention_days : DEFAULT_RETENTION_DAYS;
}

/** 본인 새 예약 조건 — 칸이 없는 DB 면 null(칸 숨김). */
async function loadReservationFilter(organizationId: string, userId: string): Promise<ReservationFilter | null> {
  const { data, error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .select("filters")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("event_key", RESERVATION_FILTER_EVENT)
    .maybeSingle();
  if (error) return null;
  return parseReservationFilter(data?.filters);
}

export async function loadNotificationSettingsView(session: AppSession): Promise<NotificationSettingsView> {
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const tier: OrgTier = session.user.orgTier ?? "staff";
  const canManage = session.capabilities.includes("automation.manage");
  const db = getSupabaseServiceClient();
  // 옛 select 로 떨어지면(trigger_minutes 칸이 없는 DB) 「알리기 시작」 칸을 숨긴다 — 저장이 실패하지 않게.
  let triggerColumnMissing = false;

  const [prefsRes, orgRes, followRes, selfCheckin, membersRes] = await Promise.all([
    db
      .from("notification_preferences")
      .select("event_key, mode, push_outside_duty, quiet_start, quiet_end, delivery_style")
      .eq("organization_id", organizationId)
      .eq("user_id", userId),
    withB1ColumnFallback<{ data: OrgViewRow[] | null; error: { code?: string } | null }>(
      "settings_view_org",
      () =>
        db
          .from("notification_org_settings")
          .select(
            "event_key, enabled, locked, channels, digest, escalation_minutes, escalation_minutes_final, reference_time, os_level, trigger_minutes, off_hours_urgent, work_day_start, work_day_end, preview_level, preview_locked",
          )
          .eq("organization_id", organizationId),
      async () => {
        const res = await db
          .from("notification_org_settings")
          .select(
            "event_key, enabled, locked, channels, digest, escalation_minutes, escalation_minutes_final, reference_time, off_hours_urgent, work_day_start, work_day_end",
          )
          .eq("organization_id", organizationId);
        triggerColumnMissing = true;
        return { data: res.data?.map((r) => ({ ...r, os_level: null, trigger_minutes: null })) ?? null, error: res.error };
      },
    ),
    db
      .from("notification_follows")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("user_id", userId),
    selfCheckinEnabled(organizationId),
    canManage ? db.rpc("notification_member_candidates", { p_organization_id: organizationId }) : Promise.resolve({ data: [], error: null }),
  ]);
  if (prefsRes.error) throw new Error(`notification_settings_load_failed:preferences:${prefsRes.error.code ?? "unknown"}`);
  if (orgRes.error) throw new Error(`notification_settings_load_failed:org_settings:${orgRes.error.code ?? "unknown"}`);
  if (membersRes.error) throw new Error(`notification_settings_load_failed:members:${membersRes.error.code ?? "unknown"}`);

  // guestAi: 「AI 가 넘김」(guest_message.ai_handoff)을 보내는 손님 AI 대화(51a 1단계 — ai_org_settings · ai_handoffs)가 아직 이 코드에 없다.
  // 지금 있는 AI(답장 초안 도움 · guest_ai_monthly_cap)는 넘김을 만들지 않는다 → 끔. 51a 가 들어오면 회사 AI 대화 켜짐을 여기서 읽는다.
  const flags: SourceFlags = { features: session.enabledFeatures ?? [], selfCheckin, guestAi: false };
  const prefs = new Map((prefsRes.data ?? []).map((p) => [p.event_key, p]));
  const orgRows = new Map<string, OrgViewRow>((orgRes.data ?? []).map((r) => [r.event_key, r]));
  const globalPref = prefs.get("*");

  // ── 개인 ──
  const alwaysOn: string[] = [];
  const events: NotificationSettingsView["personal"]["events"] = [];
  for (const entry of personalEventEntries(tier, flags)) {
    const row = orgRows.get(entry.key);
    const locked = effectiveLocked(entry, row);
    if (row?.enabled === false && !locked) continue; // 회사가 끈 알림은 개인 목록에도 없다.
    if (locked) {
      alwaysOn.push(entry.key);
      continue;
    }
    events.push({
      key: entry.key,
      group: settingGroupOf(entry.key),
      locked,
      mode: personalModeOf(prefs.get(entry.key)?.mode, personalFollowDefault(entry)),
      digestAllowed: personalDigestAllowed(entry, locked),
      followDefault: personalFollowDefault(entry),
      inAppOnly: entry.inAppOnly === true,
      subjectAuto: personalSubjectAuto(entry),
    });
  }
  const storedStyle = isDeliveryStyle(globalPref?.delivery_style) ? globalPref.delivery_style : null;
  // 새 예약 개인 조건(묶음 4-b) — 따로 읽는다: filters 칸이 없는 DB(마이그레이션 전)면 칸만 숨기고 화면은 그대로.
  const reservationFilter = events.some((e) => e.key === RESERVATION_FILTER_EVENT)
    ? await loadReservationFilter(organizationId, userId)
    : null;

  const view: NotificationSettingsView = {
    personal: {
      storedStyle,
      style: resolveDeliveryStyle(tier, { deliveryStyle: storedStyle, pushOutsideDuty: globalPref?.push_outside_duty ?? null }),
      recommendedStyle: resolveDeliveryStyle(tier, undefined),
      quietStart: hhmm(globalPref?.quiet_start),
      quietEnd: hhmm(globalPref?.quiet_end),
      alwaysOn,
      events,
      followCount: followRes.error ? 0 : (followRes.count ?? 0),
      reservationFilter,
    },
    company: null,
  };

  if (canManage) {
    const memberRows = (membersRes.data ?? []) as { user_id: string; tier: OrgTier }[];
    const memberTiers = memberRows.map((m) => m.tier);
    const companyEvents = companyEventEntries(flags);
    // 직원 호출 줄이 보일 때만(셀프 체크인 쓰는 회사) 고르기 칸 데이터를 읽는다.
    const offHoursCall = companyEvents.some((e) => e.key === OFF_HOURS_ON_CALL_EVENT)
      ? await loadOffHoursCallView(organizationId, memberRows)
      : null;
    const wideRow = orgRows.get("*");
    const morningRow = orgRows.get("summary.morning");
    const morningDefault = DEFAULT_REFERENCE_TIMES["summary.morning"]!;
    const morningSummaryTime = hhmm(morningRow?.reference_time) ?? morningDefault;
    const retentionDays = await loadRetentionDays(organizationId);
    view.company = {
      events: companyEvents.map((entry) => {
        const event = companyEventView(entry, orgRows.get(entry.key), memberTiers);
        return triggerColumnMissing ? { ...event, trigger: null } : event;
      }),
      wide: {
        offHoursUrgent: wideRow?.off_hours_urgent === "push" ? "push" : "digest",
        workDayStart: hhmm(wideRow?.work_day_start),
        workDayEnd: hhmm(wideRow?.work_day_end),
        morningSummaryTime,
        previewLevel: isPreviewLevel(wideRow?.preview_level) ? wideRow.preview_level : DEFAULT_PREVIEW_LEVEL,
        previewLocked: wideRow?.preview_locked === true,
        retentionDays,
        changed:
          (retentionDays !== null && retentionDays !== DEFAULT_RETENTION_DAYS) ||
          wideRow?.off_hours_urgent === "push" ||
          (isPreviewLevel(wideRow?.preview_level) && wideRow.preview_level !== DEFAULT_PREVIEW_LEVEL) ||
          wideRow?.preview_locked === true ||
          Boolean(wideRow?.work_day_start || wideRow?.work_day_end) ||
          morningSummaryTime !== morningDefault,
      },
      memberCount: memberTiers.length,
      adminCount: memberTiers.filter((t) => t === "admin").length,
      hiddenOptional: hasHiddenOptionalSources(flags),
      canChangeLock: tier === "admin",
      offHoursCall,
    };
  }
  return view;
}

