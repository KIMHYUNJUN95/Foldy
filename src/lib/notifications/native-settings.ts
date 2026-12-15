/**
 * 알림 B1 「네이티브 급」 설정의 순수 규칙(문서 24b §1 · 결정 B-1~B-13) — 서버 core · 보내기 · 시험이 같은 함수를 쓴다.
 * 세션 · DB · 쿠키에 묶지 않는다(23 §6-1). 회사 시간대는 부르는 쪽이 `readOrgLocale()` 로 읽어 넘긴다(도쿄 고정 아님).
 */
import { minutesOfDayIn } from "@/lib/notifications/org-time";
import { inMinuteWindow } from "@/lib/notifications/recipients";

/** 숨기는 쪽부터. */
export const PREVIEW_LEVELS = ["title_only", "safe", "full"] as const;
export type PreviewLevel = (typeof PREVIEW_LEVELS)[number];
export const DEFAULT_PREVIEW_LEVEL: PreviewLevel = "safe";

export const BADGE_COUNTS = ["unread", "off"] as const;
export type BadgeCount = (typeof BADGE_COUNTS)[number];

export const NOTIFICATION_SOUNDS = ["foldy_alert", "default", "none"] as const;
export type NotificationSound = (typeof NOTIFICATION_SOUNDS)[number];
/** 24b §1-2 기본: 급함 = Foldy 알림음 · 보통 = 기기 기본음. */
export const DEFAULT_SOUND_URGENT: NotificationSound = "foldy_alert";
export const DEFAULT_SOUND_NORMAL: NotificationSound = "default";

/** 열린 대시보드 탭 소리 — off · 급함만 · 바로까지. 기본 = 급함만(B-12). */
export const DESKTOP_SOUNDS = ["off", "urgent", "immediate"] as const;
export type DesktopSound = (typeof DESKTOP_SOUNDS)[number];
export const DEFAULT_DESKTOP_SOUND: DesktopSound = "urgent";

export const DEVICE_LEVEL_FILTERS = ["all", "urgent_only"] as const;
export type DeviceLevelFilter = (typeof DEVICE_LEVEL_FILTERS)[number];
export const DEVICE_LABEL_MAX = 60;

export const MUTE_PRESETS = ["1h", "work_end", "tomorrow_morning"] as const;
export type MutePreset = (typeof MUTE_PRESETS)[number];
const TOMORROW_MORNING_MIN_GAP_MS = 60 * 60_000;

const isOneOf =
  <T extends string>(values: readonly T[]) =>
  (value: unknown): value is T =>
    typeof value === "string" && (values as readonly string[]).includes(value);

export const isPreviewLevel = isOneOf(PREVIEW_LEVELS);
export const isBadgeCount = isOneOf(BADGE_COUNTS);
export const isNotificationSound = isOneOf(NOTIFICATION_SOUNDS);
export const isDesktopSound = isOneOf(DESKTOP_SOUNDS);
export const isDeviceLevelFilter = isOneOf(DEVICE_LEVEL_FILTERS);
export const isMutePreset = isOneOf(MUTE_PRESETS);

/**
 * 실제로 쓸 미리보기(B-8) — 회사 기본(없으면 safe), 회사가 잠갔으면 회사 값, 아니면 회사 · 개인 중 **더 숨기는 쪽**.
 * 개인이 회사보다 더 보이게 고른 값은 저장돼 있어도 쓰지 않는다.
 */
export function effectivePreviewLevel(
  orgLevel: string | null | undefined,
  orgLocked: boolean | null | undefined,
  personalLevel: string | null | undefined,
): PreviewLevel {
  const org = isPreviewLevel(orgLevel) ? orgLevel : DEFAULT_PREVIEW_LEVEL;
  if (orgLocked || !isPreviewLevel(personalLevel)) return org;
  return PREVIEW_LEVELS.indexOf(personalLevel) < PREVIEW_LEVELS.indexOf(org) ? personalLevel : org;
}

/** 잠깐 끄기 「근무 끝까지」를 지금 고를 수 있나 — 회사 근무 시간 안일 때만(밖이면 다음 날 근무 끝까지 꺼지는 실수를 막는다). */
export function workEndMuteAvailable(nowMinutes: number, workStartMinutes: number, workEndMinutes: number): boolean {
  return inMinuteWindow(nowMinutes, workStartMinutes, workEndMinutes);
}

/** 회사 시간대 벽시계 `targetMinutes` 가 다음에 오는 순간(지금 이후, 24시간 안). 분 단위로 맞춘다. */
export function nextWallClockInstant(timeZone: string, nowMs: number, targetMinutes: number): number {
  const nowMinutes = minutesOfDayIn(timeZone, nowMs);
  const delta = (targetMinutes - nowMinutes + 1440) % 1440 || 1440;
  return Math.floor(nowMs / 60_000) * 60_000 + delta * 60_000;
}

/**
 * 잠깐 끄기 끝 시각(B-7). 1시간 · 근무 끝까지(회사 work_day_end) · 내일 아침(아침 요약 시각). 근무 밖에서 「근무 끝까지」 = null.
 * 서머타임이 있는 시간대에서 바뀌는 날은 1시간 어긋날 수 있다(벽시계 분 차이로 셈 — 그날만).
 */
export function muteUntilFor(
  preset: MutePreset,
  input: { timeZone: string; nowMs: number; workStartMinutes: number; workEndMinutes: number; morningMinutes: number },
): number | null {
  if (preset === "1h") return input.nowMs + 60 * 60_000;
  if (preset === "work_end") {
    const nowMinutes = minutesOfDayIn(input.timeZone, input.nowMs);
    if (!workEndMuteAvailable(nowMinutes, input.workStartMinutes, input.workEndMinutes)) return null;
    return nextWallClockInstant(input.timeZone, input.nowMs, input.workEndMinutes);
  }
  // 아침 시각이 1시간 안으로 남았으면(예: 7:30 에 고름, 아침 8:00) 그 다음 날 아침 — 「내일 아침」이 30분 만에 끝나지 않게.
  const morning = nextWallClockInstant(input.timeZone, input.nowMs, input.morningMinutes);
  return morning - input.nowMs < TOMORROW_MORNING_MIN_GAP_MS ? morning + 24 * 60 * 60_000 : morning;
}
