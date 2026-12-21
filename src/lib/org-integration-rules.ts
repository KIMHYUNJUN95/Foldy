/**
 * 공용 연동 표(202612020009)의 값 규칙 — DB check 와 **글자까지 같게** 유지한다
 * (src/lib/__tests__/organization-integrations-sql.test.ts 가 SQL 과 대조).
 * 서버 · 클라이언트 어디서 읽어도 되는 순수 상수 · 판정만 둔다(비밀값 없음).
 */

export const INTEGRATION_PROVIDERS = ["slack", "beds24", "pricelabs"] as const;
export type IntegrationProvider = (typeof INTEGRATION_PROVIDERS)[number];

/** 공급자마다 허용되는 용도(purpose). 같은 회사 · 공급자 · 용도는 끊긴 것 빼고 한 줄. */
export const INTEGRATION_PURPOSES_BY_PROVIDER = {
  slack: ["workspace"],
  beds24: ["reservations", "guest_messages"],
  pricelabs: ["pricing"],
} as const satisfies Record<IntegrationProvider, readonly string[]>;

/** 공급자마다 허용되는 연결 방식(method). */
export const INTEGRATION_METHODS_BY_PROVIDER = {
  slack: ["oauth", "webhook"],
  beds24: ["invite_code", "partner"],
  pricelabs: ["api_key"],
} as const satisfies Record<IntegrationProvider, readonly string[]>;

export const INTEGRATION_STATUSES = ["connected", "needs_reconnect", "error", "disconnected"] as const;
export type IntegrationStatus = (typeof INTEGRATION_STATUSES)[number];

export const SLACK_TARGET_STATUSES = ["unchecked", "ok", "not_in_channel", "channel_not_found", "archived", "error"] as const;
export type SlackTargetStatus = (typeof SLACK_TARGET_STATUSES)[number];

/**
 * 연결 표 · Slack 알림 자리 표를 읽는 권한 키. **아직 capabilities 에 등록 · 역할 부여 전**(17 Q2 대기) —
 * 그동안 has_capability 가 플랫폼 관리자(활성 멤버)만 통과시킨다. 앱은 service 클라이언트로 읽는다.
 */
export const INTEGRATIONS_READ_CAPABILITY = "integrations.read";

/**
 * 회사 비밀 이름(organization_secret_refs.purpose): `<공급자>.<이름>[.<이름>…]`, 소문자 · 숫자 · `_` 만.
 * 예) beds24.refresh_token · beds24.webhook_secret · slack.bot_token · slack.webhook.daily_report
 */
export const ORG_SECRET_PURPOSE_PATTERN = /^[a-z][a-z0-9]*(\.[a-z0-9_]+)+$/;
export const ORG_SECRET_PURPOSE_MAX_LENGTH = 100;

/**
 * Slack 알림 자리(organization_slack_targets.target): daily_report · ops_alert · automation.<lower(channel_key)>.
 * 자동화는 automation_destinations.channel_key 단위 — target = 'automation.' || lower(channel_key).
 */
export const SLACK_TARGET_PATTERN = /^(daily_report|ops_alert|automation\.[a-z0-9_]{1,40})$/;

/**
 * 「채널 추가」가 Slack 채널 하나에 만드는 자리 — `automation.ch_<Slack 채널 id 소문자>`(Slack 채널 id 는 C · G · D 로 시작).
 * 알림 채널 전용 자리라 자동화 받는 곳 목록에는 내지 않고, 알림 채널이 없어지면 같이 지운다.
 */
export const SLACK_CHANNEL_SLOT_PATTERN = /^automation\.ch_[cgd][a-z0-9]{6,31}$/;

export function isSlackChannelSlot(target: string): boolean {
  return SLACK_CHANNEL_SLOT_PATTERN.test(target);
}

/** automation_destinations.channel_key check(202610060003)와 같은 모양 — 40자 한도. */
export const AUTOMATION_CHANNEL_KEY_PATTERN = /^[A-Z0-9_]{1,40}$/;

export function isOrgSecretPurpose(value: string): boolean {
  return value.length <= ORG_SECRET_PURPOSE_MAX_LENGTH && ORG_SECRET_PURPOSE_PATTERN.test(value);
}

export function isSlackTarget(value: string): boolean {
  return SLACK_TARGET_PATTERN.test(value);
}

/** 자동화 채널 키(예: CANCEL_ALERT) → Slack 알림 자리 이름(automation.cancel_alert). 모양이 틀리면 throw. */
export function automationSlackTarget(channelKey: string): string {
  if (!AUTOMATION_CHANNEL_KEY_PATTERN.test(channelKey)) {
    throw new Error("invalid_channel_key");
  }
  return `automation.${channelKey.toLowerCase()}`;
}
