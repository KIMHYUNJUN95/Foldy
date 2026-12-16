"use server";

/**
 * 알림 설정 공용 액션(단계 N1) — 모바일 「알림 설정」 · PC 설정 › 알림 이 같이 쓴다(CLAUDE.md `src/actions`).
 * 껍데기만 — 쿠키 세션을 읽어 `src/lib/notifications/settings-core.ts`(검사 · 권한 · DB, 문서 23 §6-1)를 부른다.
 * 규칙 · 오류 키 설명은 core 파일 머리에. 설계: docs/planning/24a-notification-catalog.md §3 · §6
 */

import {
  acknowledgeNotificationIncidentForSession,
  followNotificationTargetForSession,
  saveNotificationCompanySettingsForSession,
  saveNotificationDeliveryStyleForSession,
  saveNotificationOffHoursRecipientsForSession,
  saveNotificationOrgWideSettingsForSession,
  saveNotificationPreferenceForSession,
  saveNotificationQuietHoursForSession,
  saveNotificationReservationFilterForSession,
  unfollowNotificationTargetForSession,
  type CompanyEventPatch as CoreCompanyEventPatch,
  type CompanyWidePatch as CoreCompanyWidePatch,
  type NotificationSettingsErrorKey as CoreErrorKey,
  type NotificationSettingsResult as CoreResult,
} from "@/lib/notifications/settings-core";
import {
  readNativeNotificationSettingsForSession,
  saveNotificationAlertStyleForSession,
  saveNotificationMuteForSession,
  type NotificationAlertStylePatch,
} from "@/lib/notifications/native-settings-core";
import type { MutePreset } from "@/lib/notifications/native-settings";
import { getCurrentAppSession } from "@/lib/session";

export type NotificationSettingsErrorKey = CoreErrorKey;
export type NotificationSettingsResult = CoreResult;
export type CompanyEventPatch = CoreCompanyEventPatch;
export type CompanyWidePatch = CoreCompanyWidePatch;

async function currentSession() {
  return getCurrentAppSession().catch(() => null);
}

export async function saveNotificationPreference(
  input: Parameters<typeof saveNotificationPreferenceForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationPreferenceForSession(await currentSession(), input);
}

export async function saveNotificationReservationFilter(input: { channels: string[]; minNights: number | null }): Promise<NotificationSettingsResult> {
  return saveNotificationReservationFilterForSession(await currentSession(), input);
}

export async function saveNotificationQuietHours(
  input: Parameters<typeof saveNotificationQuietHoursForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationQuietHoursForSession(await currentSession(), input);
}

export async function saveNotificationDeliveryStyle(
  input: Parameters<typeof saveNotificationDeliveryStyleForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationDeliveryStyleForSession(await currentSession(), input);
}

export async function followNotificationTarget(
  input: Parameters<typeof followNotificationTargetForSession>[1],
): Promise<NotificationSettingsResult> {
  return followNotificationTargetForSession(await currentSession(), input);
}

export async function unfollowNotificationTarget(followId: string): Promise<NotificationSettingsResult> {
  return unfollowNotificationTargetForSession(await currentSession(), followId);
}

export async function saveNotificationOrgWideSettings(
  input: Parameters<typeof saveNotificationOrgWideSettingsForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationOrgWideSettingsForSession(await currentSession(), input);
}

export async function saveNotificationCompanySettings(
  input: Parameters<typeof saveNotificationCompanySettingsForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationCompanySettingsForSession(await currentSession(), input);
}

/** 근무 외 직원 호출 받는 사람(회사 알림 설정 — automation.manage). 빈 목록 = 어드민 단계 전원. */
export async function saveNotificationOffHoursRecipients(
  input: Parameters<typeof saveNotificationOffHoursRecipientsForSession>[1],
): Promise<NotificationSettingsResult> {
  return saveNotificationOffHoursRecipientsForSession(await currentSession(), input);
}

export async function acknowledgeNotificationIncident(
  incidentKey: string,
): Promise<{ ok: true; acknowledged: boolean } | { ok: false; errorKey: NotificationSettingsErrorKey }> {
  return acknowledgeNotificationIncidentForSession(await currentSession(), incidentKey);
}

/** B1 개인 「네이티브 급」 칸(잠깐 끄기 · 소리 · 진동 · 앱 아이콘 숫자 · 미리보기 · 대시보드 탭) — 문서 24b §1. */
export async function getNativeNotificationSettings() {
  return readNativeNotificationSettingsForSession(await currentSession());
}

/** 잠깐 끄기 — 1시간 · 근무 끝까지 · 내일 아침, null = 다시 켜기. */
export async function saveNotificationMute(preset: MutePreset | null) {
  return saveNotificationMuteForSession(await currentSession(), preset);
}

export async function saveNotificationAlertStyle(patch: NotificationAlertStylePatch) {
  return saveNotificationAlertStyleForSession(await currentSession(), patch);
}
