import "server-only";

/**
 * 알림 B1 「네이티브 급」 개인 설정 서버 함수(core, 문서 24b §1 · §6 · 결정 B-1~B-13) — 세션 객체를 받는 순수 함수(23 §6-1).
 * 웹은 `src/actions/notification-settings.ts` 껍데기가 쿠키 세션을 넘기고, 나중의 앱(RN) API 는 Bearer 세션을 넘긴다.
 *
 * - 권한: 세션 · 회사가 없거나 지원 보기면 `forbidden`(`notificationMemberGate`). 개인 칸은 본인 '*' 줄만, 회사는 세션에서만.
 * - 저장은 보낸 칸만(undefined = 그대로, null = 기본으로). 펼침은 organization_id · user_id · event_key 앞에.
 * - 미리보기: 회사가 잠갔으면 개인 값을 못 바꾼다(`locked`). 회사보다 더 보이게 고른 값은 저장돼도 쓰지 않는다(보내기가 더 숨기는 쪽).
 * - 잠깐 끄기: 회사 시간대 · 회사 근무 시간('*' work_day_*) · 아침 요약 시각(summary.morning reference_time)으로 끝 시각을 셈.
 *   잠긴 알림은 근무 시간 안이면 꺼져 있어도 온다(엔진 `planRecipients`).
 */

import { minutesOfDayIn, timeToMinutes } from "@/lib/notifications/org-time";
import {
  DEFAULT_DESKTOP_SOUND,
  DEFAULT_PREVIEW_LEVEL,
  DEFAULT_SOUND_NORMAL,
  DEFAULT_SOUND_URGENT,
  effectivePreviewLevel,
  isBadgeCount,
  isDesktopSound,
  isMutePreset,
  isNotificationSound,
  isPreviewLevel,
  muteUntilFor,
  workEndMuteAvailable,
  type BadgeCount,
  type DesktopSound,
  type MutePreset,
  type NotificationSound,
  type PreviewLevel,
} from "@/lib/notifications/native-settings";
import { DEFAULT_WORK_DAY_END_MINUTES, DEFAULT_WORK_DAY_START_MINUTES } from "@/lib/notifications/recipients";
import { notificationMemberGate } from "@/lib/notifications/session-gate";
import { DEFAULT_REFERENCE_TIMES } from "@/lib/notifications/settings-model";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type NativeSettingsErrorKey = "forbidden" | "invalid" | "locked" | "failed";
type Fail = { ok: false; errorKey: NativeSettingsErrorKey };

const DEFAULT_MORNING_MINUTES = timeToMinutes(DEFAULT_REFERENCE_TIMES["summary.morning"]) ?? 8 * 60;

export type NativeNotificationSettings = {
  /** 잠깐 끄기 끝(ISO). 지났거나 없으면 null. */
  mutedUntil: string | null;
  /** 지금 「근무 끝까지」를 고를 수 있나(회사 근무 시간 안). */
  workEndMuteAvailable: boolean;
  badgeCount: BadgeCount;
  /** 내가 고른 값(null = 회사 값). */
  previewLevel: PreviewLevel | null;
  /** 실제로 쓰이는 값. */
  effectivePreviewLevel: PreviewLevel;
  soundUrgent: NotificationSound;
  soundNormal: NotificationSound;
  vibrate: boolean;
  desktopSound: DesktopSound;
  tabBadge: boolean;
  company: { previewLevel: PreviewLevel; previewLocked: boolean };
  /** 회사 시간대(IANA, 회사 설정) — 화면이 잠깐 끄기 끝 · 기기 마지막 사용 시각을 이 시간대로 그린다. */
  timeZone: string;
};

function fail(errorKey: NativeSettingsErrorKey): Fail {
  return { ok: false, errorKey };
}

function logFailure(action: string, error: { code?: string } | null) {
  console.error(`[notifications] ${action} failed`, { code: error?.code ?? "unknown" });
}

type CompanyClock = { timeZone: string; workStartMinutes: number; workEndMinutes: number; morningMinutes: number };

async function loadCompanyClock(organizationId: string): Promise<CompanyClock | null> {
  const db = getSupabaseServiceClient();
  const [locale, rows] = await Promise.all([
    readOrgLocale(db, organizationId).catch(() => null),
    db
      .from("notification_org_settings")
      .select("event_key, work_day_start, work_day_end, reference_time")
      .eq("organization_id", organizationId)
      .in("event_key", ["*", "summary.morning"]),
  ]);
  if (!locale || rows.error) {
    if (rows.error) logFailure("native clock read", rows.error);
    return null;
  }
  const wide = rows.data?.find((r) => r.event_key === "*");
  const morning = rows.data?.find((r) => r.event_key === "summary.morning");
  const start = timeToMinutes(wide?.work_day_start);
  const end = timeToMinutes(wide?.work_day_end);
  const hasHours = start !== null && end !== null && start !== end;
  return {
    timeZone: locale.timezone,
    workStartMinutes: hasHours ? start : DEFAULT_WORK_DAY_START_MINUTES,
    workEndMinutes: hasHours ? end : DEFAULT_WORK_DAY_END_MINUTES,
    morningMinutes: timeToMinutes(morning?.reference_time) ?? DEFAULT_MORNING_MINUTES,
  };
}

async function loadCompanyPreview(organizationId: string) {
  const { data, error } = await getSupabaseServiceClient()
    .from("notification_org_settings")
    .select("preview_level, preview_locked")
    .eq("organization_id", organizationId)
    .eq("event_key", "*")
    .maybeSingle();
  if (error) {
    logFailure("native company preview read", error);
    return null;
  }
  return {
    previewLevel: isPreviewLevel(data?.preview_level) ? data.preview_level : DEFAULT_PREVIEW_LEVEL,
    previewLocked: data?.preview_locked === true,
  };
}

/** 모바일 「알림 설정」 · PC 설정 › 알림 의 B1 칸들 — 내 값 + 회사 미리보기 + 지금 잠깐 끄기 상태. */
export async function readNativeNotificationSettingsForSession(
  rawSession: AppSession | null,
  nowMs: number = Date.now(),
): Promise<{ ok: true; settings: NativeNotificationSettings } | Fail> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  const organizationId = gate.session.organization.id;
  const [personal, company, clock] = await Promise.all([
    getSupabaseServiceClient()
      .from("notification_preferences")
      .select("muted_until, badge_count, preview_level, sound_urgent, sound_normal, vibrate, desktop_sound, tab_badge")
      .eq("organization_id", organizationId)
      .eq("user_id", gate.session.user.id)
      .eq("event_key", "*")
      .maybeSingle(),
    loadCompanyPreview(organizationId),
    loadCompanyClock(organizationId),
  ]);
  if (personal.error) {
    logFailure("native settings read", personal.error);
    return fail("failed");
  }
  if (!company || !clock) return fail("failed");
  const row = personal.data;
  const mutedMs = row?.muted_until ? Date.parse(row.muted_until) : NaN;
  const personalPreview = isPreviewLevel(row?.preview_level) ? row.preview_level : null;
  return {
    ok: true,
    settings: {
      mutedUntil: Number.isFinite(mutedMs) && mutedMs > nowMs ? new Date(mutedMs).toISOString() : null,
      workEndMuteAvailable: workEndMuteAvailable(
        minutesOfDayIn(clock.timeZone, nowMs),
        clock.workStartMinutes,
        clock.workEndMinutes,
      ),
      badgeCount: isBadgeCount(row?.badge_count) ? row.badge_count : "unread",
      previewLevel: personalPreview,
      effectivePreviewLevel: effectivePreviewLevel(company.previewLevel, company.previewLocked, personalPreview),
      soundUrgent: isNotificationSound(row?.sound_urgent) ? row.sound_urgent : DEFAULT_SOUND_URGENT,
      soundNormal: isNotificationSound(row?.sound_normal) ? row.sound_normal : DEFAULT_SOUND_NORMAL,
      vibrate: row?.vibrate !== false,
      desktopSound: isDesktopSound(row?.desktop_sound) ? row.desktop_sound : DEFAULT_DESKTOP_SOUND,
      tabBadge: row?.tab_badge !== false,
      company,
      timeZone: clock.timeZone,
    },
  };
}

/**
 * 잠깐 끄기(B-7) — `preset` = 1시간 · 근무 끝까지 · 내일 아침, null = 지금 다시 켜기.
 * 근무 밖에서 「근무 끝까지」는 `invalid`(화면은 `workEndMuteAvailable` 로 미리 숨긴다). 돌려주는 `mutedUntil` 로 화면이 바로 그린다.
 */
export async function saveNotificationMuteForSession(
  rawSession: AppSession | null,
  preset: MutePreset | null,
  nowMs: number = Date.now(),
): Promise<{ ok: true; mutedUntil: string | null } | Fail> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (preset !== null && !isMutePreset(preset)) return fail("invalid");
  const organizationId = gate.session.organization.id;
  let mutedUntil: string | null = null;
  if (preset !== null) {
    const clock = await loadCompanyClock(organizationId);
    if (!clock) return fail("failed");
    const untilMs = muteUntilFor(preset, { ...clock, nowMs });
    if (untilMs === null) return fail("invalid");
    mutedUntil = new Date(untilMs).toISOString();
  }
  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        muted_until: mutedUntil,
        organization_id: organizationId,
        user_id: gate.session.user.id,
        event_key: "*",
        updated_at: new Date(nowMs).toISOString(),
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("mute save", error);
    return fail("failed");
  }
  return { ok: true, mutedUntil };
}

export type NotificationAlertStylePatch = {
  soundUrgent?: NotificationSound | null;
  soundNormal?: NotificationSound | null;
  vibrate?: boolean | null;
  badgeCount?: BadgeCount | null;
  /** null = 회사 값을 따름. 회사가 잠갔으면 `locked`. */
  previewLevel?: PreviewLevel | null;
  desktopSound?: DesktopSound | null;
  tabBadge?: boolean | null;
};

/** 소리 · 진동 · 앱 아이콘 숫자 · 미리보기 · 대시보드 탭 소리/숫자(B-5 · B-6 · B-8 · B-12) — 보낸 칸만 저장. */
export async function saveNotificationAlertStyleForSession(
  rawSession: AppSession | null,
  patch: NotificationAlertStylePatch,
): Promise<{ ok: true } | Fail> {
  const gate = notificationMemberGate(rawSession);
  if (!gate.ok) return gate;
  if (!patch || typeof patch !== "object") return fail("invalid");
  const okOrNull = (value: unknown, guard: (v: unknown) => boolean) =>
    value === undefined || value === null || guard(value);
  const isBool = (v: unknown) => typeof v === "boolean";
  if (
    !okOrNull(patch.soundUrgent, isNotificationSound) ||
    !okOrNull(patch.soundNormal, isNotificationSound) ||
    !okOrNull(patch.vibrate, isBool) ||
    !okOrNull(patch.badgeCount, isBadgeCount) ||
    !okOrNull(patch.previewLevel, isPreviewLevel) ||
    !okOrNull(patch.desktopSound, isDesktopSound) ||
    !okOrNull(patch.tabBadge, isBool)
  )
    return fail("invalid");
  const fields = {
    ...(patch.soundUrgent !== undefined ? { sound_urgent: patch.soundUrgent } : {}),
    ...(patch.soundNormal !== undefined ? { sound_normal: patch.soundNormal } : {}),
    ...(patch.vibrate !== undefined ? { vibrate: patch.vibrate } : {}),
    ...(patch.badgeCount !== undefined ? { badge_count: patch.badgeCount } : {}),
    ...(patch.previewLevel !== undefined ? { preview_level: patch.previewLevel } : {}),
    ...(patch.desktopSound !== undefined ? { desktop_sound: patch.desktopSound } : {}),
    ...(patch.tabBadge !== undefined ? { tab_badge: patch.tabBadge } : {}),
  };
  if (Object.keys(fields).length === 0) return fail("invalid");
  const organizationId = gate.session.organization.id;
  if (patch.previewLevel !== undefined) {
    const company = await loadCompanyPreview(organizationId);
    if (!company) return fail("failed");
    if (company.previewLocked) return fail("locked");
  }
  const { error } = await getSupabaseServiceClient()
    .from("notification_preferences")
    .upsert(
      {
        ...fields,
        organization_id: organizationId,
        user_id: gate.session.user.id,
        event_key: "*",
        updated_at: new Date().toISOString(),
      },
      { onConflict: "organization_id,user_id,event_key" },
    );
  if (error) {
    logFailure("alert style save", error);
    return fail("failed");
  }
  return { ok: true };
}
