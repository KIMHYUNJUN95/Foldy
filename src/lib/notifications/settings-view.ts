import "server-only";

/**
 * N4 알림 설정 화면 데이터 — 모바일 「설정 › 알림」 · 대시보드 「설정 › 알림」이 같이 쓴다.
 * 세션 회사 · 본인 줄만 읽는다(서비스 키 — 화면 권한은 호출하는 페이지 게이트 + 저장 액션이 다시 본다).
 * 회사 칸은 automation.manage 가 있을 때만 채운다. 빈 회사(설정 줄 · 멤버 0)에서도 추천값으로 그려진다.
 */
import type { OrgTier } from "@/config/capabilities";
import { withB1ColumnFallback } from "@/lib/notifications/b1-schema-fallback";
import { DEFAULT_PREVIEW_LEVEL, isPreviewLevel } from "@/lib/notifications/native-settings";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { checkinDb } from "@/lib/checkin/server";
import { isDeliveryStyle, resolveDeliveryStyle } from "@/lib/notifications/recipients";
import {
  DEFAULT_REFERENCE_TIMES,
  companyEventEntries,
  companyEventView,
  effectiveLocked,
  hasHiddenOptionalSources,
  personalDigestAllowed,
  personalEventEntries,
  personalModeOf,
  settingGroupOf,
  type NotificationSettingsView,
  type OrgEventRow,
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

const hhmm = (value: string | null | undefined) => (value ? value.slice(0, 5) : null);

/** 셀프 체크인을 쓰는 회사인가 — 숙소 설정 줄이 하나라도 있으면. 읽기 실패는 「안 씀」(알림 줄만 숨는다). */
async function selfCheckinEnabled(organizationId: string): Promise<boolean> {
  try {
    const { count, error } = await checkinDb()
      .from("property_settings")
      .select("property_key", { count: "exact", head: true })
      .eq("organization_id", organizationId);
    return !error && (count ?? 0) > 0;
  } catch {
    return false;
  }
}

export async function loadNotificationSettingsView(session: AppSession): Promise<NotificationSettingsView> {
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const tier: OrgTier = session.user.orgTier ?? "staff";
  const canManage = session.capabilities.includes("automation.manage");
  const db = getSupabaseServiceClient();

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
            "event_key, enabled, locked, channels, digest, escalation_minutes, escalation_minutes_final, reference_time, os_level, off_hours_urgent, work_day_start, work_day_end, preview_level, preview_locked",
          )
          .eq("organization_id", organizationId),
      async () => {
        const res = await db
          .from("notification_org_settings")
          .select(
            "event_key, enabled, locked, channels, digest, escalation_minutes, escalation_minutes_final, reference_time, off_hours_urgent, work_day_start, work_day_end",
          )
          .eq("organization_id", organizationId);
        return { data: res.data?.map((r) => ({ ...r, os_level: null })) ?? null, error: res.error };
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
      mode: personalModeOf(prefs.get(entry.key)?.mode),
      digestAllowed: personalDigestAllowed(entry, locked),
    });
  }
  const storedStyle = isDeliveryStyle(globalPref?.delivery_style) ? globalPref.delivery_style : null;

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
    },
    company: null,
  };

  if (canManage) {
    const memberTiers = ((membersRes.data ?? []) as { tier: OrgTier }[]).map((m) => m.tier);
    const wideRow = orgRows.get("*");
    const morningRow = orgRows.get("summary.morning");
    const morningDefault = DEFAULT_REFERENCE_TIMES["summary.morning"]!;
    const morningSummaryTime = hhmm(morningRow?.reference_time) ?? morningDefault;
    view.company = {
      events: companyEventEntries(flags).map((entry) => companyEventView(entry, orgRows.get(entry.key), memberTiers)),
      wide: {
        offHoursUrgent: wideRow?.off_hours_urgent === "push" ? "push" : "digest",
        workDayStart: hhmm(wideRow?.work_day_start),
        workDayEnd: hhmm(wideRow?.work_day_end),
        morningSummaryTime,
        previewLevel: isPreviewLevel(wideRow?.preview_level) ? wideRow.preview_level : DEFAULT_PREVIEW_LEVEL,
        previewLocked: wideRow?.preview_locked === true,
        changed:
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
    };
  }
  return view;
}

