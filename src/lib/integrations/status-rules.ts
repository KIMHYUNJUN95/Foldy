/**
 * 설정 「연결」 화면(PMS 0-C-3) — 줄마다 보이는 상태 점 · 낱말을 정하는 순수 규칙. 서버 · 클라이언트 어디서 써도 된다.
 * 설계: docs/product/56-integrations-settings.md 「상태 낱말」.
 *
 *   connected   = 연결됨(초록)        — 보내는 곳 · 받는 곳이 살아 있다
 *   failing     = 보내지 못함(빨강)   — 연결은 있는데 그 채널로 못 보낸다(비공개 · 보관 · 없음 · 오류)
 *   reconnect   = 다시 연결 필요(빨강) — 연결 자체가 끊겼다(앱 지움 · 토큰 만료 · 오류)
 *   not_sending = 보내지 않음(회색)   — 연결은 있는데 이 알림은 채널을 안 골랐다
 *   off         = 연결 안 됨(회색)
 *   load_failed = 불러오지 못함(회색, 목록 줄만) — 이 서비스 상태를 읽지 못했다(다른 줄은 그대로 보인다)
 */

export type IntegrationTone = "connected" | "failing" | "reconnect" | "not_sending" | "off";
/** 목록 줄에 그리는 낱말 — 서비스 상태(IntegrationTone) + 「불러오지 못함」. */
export type IntegrationRowTone = IntegrationTone | "load_failed";

/** 그 서비스 상태를 못 읽었으면 「불러오지 못함」(연결 안 됨으로 잘못 보이지 않게), 아니면 계산한 낱말. */
export function rowTone(failed: boolean, compute: () => IntegrationTone): IntegrationRowTone {
  return failed ? "load_failed" : compute();
}

/** 화면이 쓰는 Slack 상태 모양(서버 `SlackIntegrationStatusView` 의 필요한 부분만 — 클라이언트에서 서버 파일을 부르지 않게). */
export type SlackStatusLike = {
  connection: { status: string } | null;
  targets: Array<{ target: string; channelId: string | null; enabled: boolean; status: string }>;
  webhooks: Array<{ target: string; last4: string | null }>;
};

export type Beds24ConnectionLike = { purpose: string; status: string };

const RANK: Record<IntegrationTone, number> = { off: 0, not_sending: 1, connected: 2, failing: 3, reconnect: 4 };

/** 여러 자리 중 가장 급한 상태(자동화 알림처럼 한 줄이 여러 자리를 묶을 때). */
export function worstTone(tones: readonly IntegrationTone[]): IntegrationTone {
  return tones.reduce<IntegrationTone>((acc, t) => (RANK[t] > RANK[acc] ? t : acc), "off");
}

function slackConnectionBroken(view: SlackStatusLike): boolean {
  const status = view.connection?.status;
  return status === "needs_reconnect" || status === "error";
}

function slackConnectionLive(view: SlackStatusLike): boolean {
  return view.connection?.status === "connected";
}

/** Slack 워크스페이스 연결 자체 — 「Slack 연결 관리」 줄(0-I ①). */
export function slackWorkspaceTone(view: SlackStatusLike): IntegrationTone {
  if (slackConnectionBroken(view)) return "reconnect";
  return slackConnectionLive(view) ? "connected" : "off";
}

/** Slack 알림 자리 하나(daily_report · ops_alert · automation.x). */
export function slackTargetTone(view: SlackStatusLike, target: string): IntegrationTone {
  if (slackConnectionBroken(view)) return "reconnect";
  const row = view.targets.find((t) => t.target === target);
  if (slackConnectionLive(view) && row?.channelId && row.enabled) {
    return row.status === "ok" || row.status === "unchecked" ? "connected" : "failing";
  }
  if (view.webhooks.some((w) => w.target === target && w.last4)) return "connected";
  return slackConnectionLive(view) ? "not_sending" : "off";
}

/** 자동화 알림 자리 이름들 — 회사가 쓰는 자동화 채널 KEY + 이미 채널 · 웹훅이 있는 automation.* 자리(겹침 없이, 정렬). */
export function automationTargets(view: SlackStatusLike, automationTargetNames: readonly string[]): string[] {
  const set = new Set<string>(automationTargetNames);
  for (const t of view.targets) if (t.target.startsWith("automation.")) set.add(t.target);
  for (const w of view.webhooks) if (w.target.startsWith("automation.")) set.add(w.target);
  return [...set].sort();
}

/** 「자동화 알림」 한 줄 — 묶은 자리 중 가장 급한 상태. 자리가 하나도 없으면 연결 여부로. */
export function slackAutomationTone(view: SlackStatusLike, targets: readonly string[]): IntegrationTone {
  if (slackConnectionBroken(view)) return "reconnect";
  if (targets.length === 0) return slackConnectionLive(view) ? "not_sending" : "off";
  return worstTone(targets.map((t) => slackTargetTone(view, t)));
}

/** Beds24 한 줄 — 예약용 연결이 없으면 연결 안 됨, 어느 연결이든 끊겼으면 다시 연결 필요. */
export function beds24Tone(connections: readonly Beds24ConnectionLike[]): IntegrationTone {
  if (!connections.some((c) => c.purpose === "reservations")) return "off";
  if (connections.some((c) => c.status === "needs_reconnect" || c.status === "error")) return "reconnect";
  return "connected";
}

/**
 * Beds24 초대 코드 권한 6줄(시안 R2-Code 「6줄을 모두 read + write 로」). 빠진 범위(`read:bookings` 모양)를 줄로 묶는다.
 * 손님 메시지 연결은 그중 3줄만 필요하다.
 */
export const BEDS24_SCOPE_LINES = ["bookings", "bookings-personal", "bookings-financial", "inventory", "properties", "accounts"] as const;
export type Beds24ScopeLine = (typeof BEDS24_SCOPE_LINES)[number];
export const BEDS24_GUEST_SCOPE_LINES: readonly Beds24ScopeLine[] = ["bookings", "bookings-personal", "properties"];

/** 빠진 범위 → 빨간 줄 목록(6줄 순서, 겹침 없음, 모르는 모양은 버림). */
export function missingScopeLines(missingScopes: readonly string[]): Beds24ScopeLine[] {
  const areas = new Set(
    missingScopes.map((s) => {
      const value = s.trim().toLowerCase();
      const colon = value.indexOf(":");
      return colon >= 0 ? value.slice(colon + 1) : value;
    }),
  );
  return BEDS24_SCOPE_LINES.filter((line) => areas.has(line));
}

/** 자동화 알림 자리 이름 — 아는 채널 KEY 는 낱말로, 모르는 KEY 는 「N번 채널」(날 KEY 를 화면에 내지 않는다). ordinal 은 1부터. */
export function automationTargetLabel(
  target: string,
  ordinal: number,
  names: Readonly<Record<string, string>>,
  fallbackTemplate: string,
): string {
  const key = target.slice("automation.".length).toLowerCase();
  return Object.hasOwn(names, key) ? names[key] : fallbackTemplate.replace("{n}", String(ordinal));
}

/**
 * 실시간 받기 「마지막 신호 n분 전」(2026-12-07) — 1분 미만 방금 · 1시간 미만 분 · 하루 미만 시간 · 그 뒤 일.
 * 낱말은 사전(whAgo*)의 {n} 자리에 숫자만 넣는다. 미래 시각(시계 차이)은 방금.
 */
export function webhookAgoText(
  copy: { whAgoNow: string; whAgoMin: string; whAgoHour: string; whAgoDay: string },
  iso: string,
  now: number,
): string {
  const diff = Math.max(0, now - Date.parse(iso));
  if (!Number.isFinite(diff) || diff < 60_000) return copy.whAgoNow;
  const minutes = Math.floor(diff / 60_000);
  if (minutes < 60) return copy.whAgoMin.replace("{n}", String(minutes));
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return copy.whAgoHour.replace("{n}", String(hours));
  return copy.whAgoDay.replace("{n}", String(Math.floor(hours / 24)));
}

/** 「알림 보내기」 묶음의 세 줄(모두 Slack) 중 어느 줄인지 — 주소 `focus` 값. */
export type SlackRowFocus = "daily" | "automation" | "ops";

/** 주소의 `focus` 를 읽는다 — 모르는 값 · 배열 · 빈 값은 무시(null). */
export function parseSlackFocus(value: string | string[] | null | undefined): SlackRowFocus | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v === "daily" || v === "automation" || v === "ops" ? v : null;
}

/**
 * 목록 줄 하나가 선택(칠함)인지. Slack 세 줄은 같은 item 이라 줄 key(focus)까지 같아야 한다 —
 * focus 가 없으면 Slack 줄은 하나도 칠하지 않는다(세 줄 동시 선택 없음).
 */
export function isIntegrationRowSelected(
  row: { key: string; item: "slack" | "beds24" },
  selected: "slack" | "beds24" | null | undefined,
  focus: SlackRowFocus | null | undefined,
): boolean {
  if (!selected || row.item !== selected) return false;
  if (row.item === "slack") return focus != null && row.key === focus;
  return true;
}

/** focus → Slack 알림 자리. 자동화는 자리들 중 첫 줄(없으면 null). */
export function slackFocusTarget(focus: SlackRowFocus | null | undefined, targets: readonly string[]): string | null {
  if (focus === "daily") return targets.includes("daily_report") ? "daily_report" : null;
  if (focus === "ops") return targets.includes("ops_alert") ? "ops_alert" : null;
  if (focus === "automation") return targets.find((t) => t.startsWith("automation.")) ?? null;
  return null;
}
