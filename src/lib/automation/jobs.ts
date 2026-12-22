/**
 * 자동화 레지스트리 — 어떤 자동화가 있고, 기본값이 무엇인가. **순수하다**(서버 import 없음 — 화면도 쓴다).
 *
 * 도메인 계약: docs/product/36-automation-control.md
 *
 * 정해진 시각에 보내는 리포트 둘뿐이다(일일 운영 리포트 · 청소·셋팅 명단). 일이 생길 때 보내는 알림(취소 · 당일 예약 ·
 * 시스템 오류)은 알림 채널이 맡는다(0-I ① — `src/lib/notification-channels`). 예전 사건형 줄(`cancel_alert` 등)은 DB 에
 * 남아 있어도 `isAutomationJobKey` 가 걸러 읽지도 저장하지도 않는다.
 *
 * `automation_jobs` 에 줄이 없으면 아래 기본값 + **꺼짐**이다. 처음 저장할 때 줄이 생긴다.
 */

import { RESERVATION_CHANNELS, type ReservationChannel } from "@/lib/notifications/settings-model";

export const AUTOMATION_JOB_KEYS = ["daily_report", "cleaning_list"] as const;

export type AutomationJobKey = (typeof AUTOMATION_JOB_KEYS)[number];

export function isAutomationJobKey(value: unknown): value is AutomationJobKey {
  return typeof value === "string" && (AUTOMATION_JOB_KEYS as readonly string[]).includes(value);
}

export const AUTOMATION_LOCALES = ["ko", "ja", "en"] as const;
export type AutomationLocale = (typeof AUTOMATION_LOCALES)[number];

export function isAutomationLocale(value: unknown): value is AutomationLocale {
  return typeof value === "string" && (AUTOMATION_LOCALES as readonly string[]).includes(value);
}

/**
 * 일일 리포트가 셀 수 있는 예약 출처 — 제품 공용 출처 네 갈래(`RESERVATION_CHANNELS`) 그대로다(0-I ①).
 * 회사가 고르지 않았으면 `DEFAULT_DAILY_REPORT_CHANNELS`(예전 저장값 `["airbnb","booking"]` 도 그대로 읽힌다).
 */
export const DAILY_REPORT_CHANNELS = RESERVATION_CHANNELS;
export type DailyReportChannel = ReservationChannel;
export const DEFAULT_DAILY_REPORT_CHANNELS: readonly DailyReportChannel[] = ["airbnb", "booking"];

/** 변동 재전송(저쪽의 죽은 코드를 살림 — 2026-10-06 사용자 결정). */
export type ResendSettings = {
  enabled: boolean;
  /** 예약이 바뀐 뒤 이만큼 모아서 한 번. */
  debounceMinutes: number;
  /** 하루 최대 재전송 횟수. */
  maxPerDay: number;
  /** 이 시각(회사 시간대)까지만 다시 본다. */
  until: string;
};

export type AutomationSettings = {
  /** 메시지에서 뺄 건물(운영 표준 이름). */
  excludedProperties: string[];
  /** 일일 리포트가 세는 채널. */
  channels: DailyReportChannel[];
  /** 일일 리포트: 어제 숫자가 늦게 바뀌면 다시 보냄. 청소 명단: 예약이 바뀌면 정정본. */
  resend: ResendSettings;
};

export const DEFAULT_RESEND: ResendSettings = { debounceMinutes: 10, enabled: true, maxPerDay: 3, until: "18:00" };
export const CLEANING_CORRECTION_MAX_PER_DAY = 8;

export function defaultSettings(): AutomationSettings {
  return { channels: [...DEFAULT_DAILY_REPORT_CHANNELS], excludedProperties: [], resend: { ...DEFAULT_RESEND } };
}

export type AutomationJobConfig = {
  jobKey: AutomationJobKey;
  enabled: boolean;
  /** "HH:MM" — 회사 시간대 벽시계. */
  sendTime: string;
  retryUntil: string;
  /** ISO 요일 1=월 … 7=일. */
  weekdays: number[];
  settings: AutomationSettings;
};

export function defaultJobConfig(jobKey: AutomationJobKey): AutomationJobConfig {
  return {
    enabled: false,
    jobKey,
    retryUntil: "09:00",
    sendTime: "06:30",
    // 청소 명단 정정본은 바뀐 것을 묶어 보내므로(확인 간격 동안 그대로면 한 통) 하루 상한은 폭주 방지용으로 넉넉히 —
    // 3번이면 4번째 진짜 변경이 안 나간다(2026-10-07 결정).
    settings:
      jobKey === "cleaning_list"
        ? { ...defaultSettings(), resend: { ...DEFAULT_RESEND, maxPerDay: CLEANING_CORRECTION_MAX_PER_DAY } }
        : defaultSettings(),
    weekdays: [1, 2, 3, 4, 5, 6, 7],
  };
}

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isHhmm(value: unknown): value is string {
  return typeof value === "string" && HHMM.test(value);
}

/** DB `time`(HH:MM:SS) → "HH:MM". */
export function toHhmm(value: unknown, fallback: string): string {
  if (typeof value !== "string") return fallback;
  const short = value.slice(0, 5);
  return isHhmm(short) ? short : fallback;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * 저장된 `settings` jsonb 를 믿지 않고 다시 읽는다 — 화면과 서버가 같은 결과를 본다. 모르는 값은 기본값으로.
 */
export function parseSettings(value: unknown): AutomationSettings {
  const base = defaultSettings();
  if (!value || typeof value !== "object" || Array.isArray(value)) return base;
  const record = value as Record<string, unknown>;
  const excluded = Array.isArray(record.excludedProperties)
    ? record.excludedProperties.filter((item): item is string => typeof item === "string" && item.trim().length > 0).slice(0, 30)
    : base.excludedProperties;
  const channels = Array.isArray(record.channels)
    ? DAILY_REPORT_CHANNELS.filter((channel) => (record.channels as unknown[]).includes(channel))
    : base.channels;
  const resendRaw = record.resend && typeof record.resend === "object" ? (record.resend as Record<string, unknown>) : {};
  return {
    channels: channels.length > 0 ? [...channels] : base.channels,
    excludedProperties: [...new Set(excluded.map((item) => item.trim()))],
    resend: {
      debounceMinutes: clampInt(resendRaw.debounceMinutes, 1, 120, DEFAULT_RESEND.debounceMinutes),
      enabled: typeof resendRaw.enabled === "boolean" ? resendRaw.enabled : DEFAULT_RESEND.enabled,
      maxPerDay: clampInt(resendRaw.maxPerDay, 0, 20, DEFAULT_RESEND.maxPerDay),
      until: isHhmm(resendRaw.until) ? resendRaw.until : DEFAULT_RESEND.until,
    },
  };
}

export function parseWeekdays(value: unknown): number[] {
  if (!Array.isArray(value)) return [1, 2, 3, 4, 5, 6, 7];
  const days = [...new Set(value.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7))].sort();
  return days;
}

/** 받는 곳 하나 = Slack 채널 키 × 체크한 언어들. */
export type AutomationDestination = { channelKey: string; locales: AutomationLocale[] };

export const CHANNEL_KEY_PATTERN = /^[A-Z0-9_]{1,40}$/;

export function parseLocales(value: unknown): AutomationLocale[] {
  if (!Array.isArray(value)) return [];
  return AUTOMATION_LOCALES.filter((locale) => value.includes(locale));
}
