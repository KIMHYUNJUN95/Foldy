import { beds24Tone, rowTone, slackWorkspaceTone, type Beds24ConnectionLike, type IntegrationRowTone, type SlackStatusLike } from "./status-rules";
import { zonedDateOf, zonedToday } from "@/lib/zoned-date";

/**
 * 설정 › 외부 서비스 연동 첫 목록(서비스마다 한 줄) — 줄 끝 상태 한 칸을 정하는 순수 규칙. React · 사전 없음.
 * 서비스 안에서 가장 급한 상태 하나만 보인다: 불러오지 못함 > 다시 연결 필요 > 확인 필요 N개 > 연결됨 > 연결 안 됨.
 * 한쪽만 못 읽었으면(Slack 연결은 읽었는데 채널을 못 읽음) `partFailed` 로 그 부분만 알리고 줄 전체를 「불러오지 못함」으로 덮지 않는다.
 * 문서 56.
 */

/** 줄 끝 낱말의 색 — `.itg-tone.is-<tone>` 과 같은 이름. 확인 필요는 고장이면 빨강(failing), 할 일이면 주황(needs_channel). */
export type ServiceListTone = "connected" | "needs_channel" | "failing" | "reconnect" | "off" | "load_failed";
/** 줄 끝 낱말의 종류 — attention 만 「확인 필요 N개」, 나머지는 상태 낱말 그대로. */
export type ServiceListKind = "connected" | "attention" | "reconnect" | "off" | "load_failed";
export type ServiceListStatus = { tone: ServiceListTone; kind: ServiceListKind; count: number; partFailed: boolean };

/** 채널 한 줄의 화면 낱말(`channelRowsDisplay` 결과) — 서비스 상태 + 「채널 선택 필요」. */
export type ChannelToneLike = IntegrationRowTone | "needs_channel";

const plain = (kind: Exclude<ServiceListKind, "attention">, partFailed = false): ServiceListStatus => ({ tone: kind, kind, count: 0, partFailed });

function attention(count: number, broken: boolean): ServiceListStatus {
  return { tone: broken ? "failing" : "needs_channel", kind: "attention", count, partFailed: false };
}

/**
 * Slack 한 줄. `failed` = Slack 상태 자체를 못 읽음, `channels.failed` = 알림 채널 목록만 못 읽음.
 * 연결이 없어도 예비 웹훅 URL 이 있으면 보내는 중으로 본다(`slackTargetTone` 과 같은 기준).
 */
export function slackServiceStatus(input: {
  failed: boolean;
  view: SlackStatusLike | null;
  channels: { failed: boolean; tones: readonly ChannelToneLike[] };
}): ServiceListStatus {
  if (input.failed) return plain("load_failed");
  const view = input.view ?? { connection: null, targets: [], webhooks: [] };
  const workspace = slackWorkspaceTone(view);
  if (workspace === "reconnect") return plain("reconnect");
  if (workspace === "off" && !view.webhooks.some((hook) => hook.last4)) return plain("off");
  if (input.channels.failed) return plain("connected", true);
  const problems = input.channels.tones.filter((tone) => tone === "failing" || tone === "reconnect" || tone === "needs_channel");
  if (problems.length === 0) return plain("connected");
  return attention(problems.length, problems.some((tone) => tone !== "needs_channel"));
}

export type WebhookLike = { status: "draft" | "active" | "paused" | "paused_auto"; failingSince?: string | null };

/** 웹훅 한 줄 — 만드는 중(초안)은 세지 않는다. 멈춤(직접 · 자동)과 계속 실패 중인 웹훅이 「확인 필요」다. */
export function webhookServiceStatus(input: { failed: boolean; hooks: readonly WebhookLike[] }): ServiceListStatus {
  if (input.failed) return plain("load_failed");
  const listed = input.hooks.filter((hook) => hook.status !== "draft");
  if (listed.length === 0) return plain("off");
  const problems = listed.filter((hook) => hook.status !== "active" || Boolean(hook.failingSince)).length;
  return problems > 0 ? attention(problems, true) : plain("connected");
}

/** Beds24 한 줄 — 기존 `beds24Tone` 그대로(연결 안 됨 · 연결됨 · 다시 연결 필요) + 못 읽음. */
export function beds24ServiceStatus(input: { failed: boolean; connections: readonly Beds24ConnectionLike[] }): ServiceListStatus {
  const tone = rowTone(input.failed, () => beds24Tone(input.connections));
  return plain(tone === "load_failed" || tone === "reconnect" || tone === "off" ? tone : "connected");
}

/**
 * 줄 끝에 무엇을 그릴지 — 연결 안 됨이면 바꿀 권한이 있는 사람에게만 「연결하기」, 보기만 하는 사람에게는 상태 낱말(「연결 안 됨」).
 * 다른 상태는 권한과 상관없이 똑같이 보인다.
 */
export function serviceRowEnd(status: ServiceListStatus, canManage: boolean): "connect" | "status" {
  return status.kind === "off" && canManage ? "connect" : "status";
}

/** 가장 최근 시각(ISO) — 비었거나 잘못된 값은 건너뛴다. 하나도 없으면 null. */
export function latestInstant(values: ReadonlyArray<string | null | undefined>): string | null {
  let best: string | null = null;
  let bestMs = -Infinity;
  for (const value of values) {
    const ms = value ? Date.parse(value) : NaN;
    if (Number.isFinite(ms) && ms > bestMs) {
      best = value as string;
      bestMs = ms;
    }
  }
  return best;
}

/** 「마지막 발송」을 어떻게 적을지 — 회사 시간대 기준 오늘이면 시각만, 어제면 「어제 시각」, 그 밖은 날짜 + 시각. */
export function sentDayKind(iso: string, now: number, timezone: string): "today" | "yesterday" | "other" {
  const day = zonedDateOf(iso, timezone);
  const today = zonedToday(timezone, now);
  if (!day) return "other";
  if (day === today) return "today";
  const [y, m, d] = today.split("-").map(Number);
  const yesterday = new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
  return day === yesterday ? "yesterday" : "other";
}

/** 「오전 7:42」 · 「7:42 AM」 같은 시각이 두 줄로 갈라지지 않게 — 공백(좁은 공백 포함)을 줄바꿈 없는 공백으로. */
export function unbreakable(text: string): string {
  return text.replace(/[\s\u202f]+/g, "\u00a0");
}
