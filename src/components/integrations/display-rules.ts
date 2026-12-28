import { channelLabel, type ChannelNameCopy } from "@/lib/integrations/channel-view";
import type { IntegrationRowTone } from "@/lib/integrations/status-rules";

/**
 * 설정 › 외부 서비스 연동 「알림 채널」 — 화면에 그리기 직전의 순수 규칙(0-I ①-b). 서버 · 클라이언트 어디서 써도 된다.
 * 상태 계산(`status-rules.ts`) · 이름 계산(`channel-view.ts`) 결과를 받아 화면 낱말만 고친다.
 */

/** 화면 낱말 — 서비스 상태 + 「채널 선택 필요」(주황). */
export type ChannelDisplayTone = IntegrationRowTone | "needs_channel";

/** 「채널 선택 필요」 줄은 채널 고르기를 편 채로 연다(`change=1`) — 고를 수 있을 때만(바꿀 권한 · Slack 연결이 살아 있음). */
export function channelRowOpensPicker(input: { tone: ChannelDisplayTone; canManage: boolean; slackLive: boolean }): boolean {
  return input.tone === "needs_channel" && input.canManage && input.slackLive;
}

/**
 * 채널을 아직 고르지 않은 자리는 고장이 아니라 「할 일」이다 — 빨간 「보내지 못함」 · 회색 「보내지 않음」 대신 「채널 선택 필요」.
 * 연결 자체가 끊겼거나(다시 연결 필요 · 연결 안 됨) 상태를 못 읽은 줄은 그 낱말이 먼저다(채널을 골라도 풀리지 않는다).
 */
export function channelDisplayTone(tone: IntegrationRowTone, hasChannel: boolean): ChannelDisplayTone {
  return !hasChannel && (tone === "failing" || tone === "not_sending") ? "needs_channel" : tone;
}

/**
 * 채널 이름 — `channelLabel()` 과 같되, 이름을 모르는 자동화 자리(`automation.<모르는 키>`)는 「이름 없는 채널」 대신 「자동화 알림」.
 * 안쪽 키는 어느 경우에도 화면에 내지 않는다.
 */
export function channelDisplayName(channel: { displayName?: string | null; channelName: string | null; providerRef: string }, names: ChannelNameCopy): string {
  return slotDisplayName(channelLabel(channel, names), channel.providerRef, names);
}

/** 이미 정한 이름(`channelLabel()` 결과)을 화면용으로 — 이름 없는 자동화 자리만 「자동화 알림」으로 바꾼다. */
export function slotDisplayName(label: string, providerRef: string, names: Pick<ChannelNameCopy, "automation" | "unnamed">): string {
  return label === names.unnamed && providerRef.startsWith("automation.") ? names.automation : label;
}

/**
 * 왼쪽 목록 줄을 화면용으로 — 이름(「자동화 알림」)과 상태 낱말(「채널 선택 필요」)을 한 번에 고친다.
 * `refs` = 채널 id → 자리 키, `slackIds` = 채널 id → 고른 Slack 채널 id(없으면 null).
 */
export function displayChannelRows<Row extends { id: string; name: string; tone: IntegrationRowTone }>(
  rows: readonly Row[],
  refs: Readonly<Record<string, string>>,
  slackIds: Readonly<Record<string, string | null | undefined>>,
  names: Pick<ChannelNameCopy, "automation" | "unnamed">,
): Array<Omit<Row, "tone"> & { tone: ChannelDisplayTone }> {
  return rows.map((row) => ({
    ...row,
    name: slotDisplayName(row.name, refs[row.id] ?? "", names),
    tone: channelDisplayTone(row.tone, Boolean(slackIds[row.id])),
  }));
}

/** 미리보기 머리줄의 채널 이름 — `#general` 은 그대로, 자리 이름(「운영 알림」)에는 `#` 를 붙이지 않는다. */
export function previewHeadText(template: string, channelName: string, languageName: string): string {
  return template.replace("{channel}", channelName).replace("{language}", languageName);
}

// ── 운영 자동화 「받는 채널」 줄 이름 ──────────────────────────────────────────────

export type AutomationReceiverCopy = {
  /** 아는 자리 키(소문자) → 자리 이름(「일일 운영 리포트 채널」). */
  names: Readonly<Record<string, string>>;
  /** 모르는 자리. */
  other: string;
};

/**
 * 자동화 받는 채널 한 줄의 이름 — Slack 채널 이름을 알면 `#이름`, 모르면 자리 이름, 그것도 모르면 「자동화 채널」.
 * 저장 키(`CLEANING` · `DAILY_REPORT`)는 화면에 내지 않는다.
 */
export function automationReceiverName(channel: { key: string; channelName?: string | null }, copy: AutomationReceiverCopy): string {
  const name = channel.channelName?.trim().replace(/^#/, "") ?? "";
  if (name) return `#${name}`;
  const key = channel.key.trim().toLowerCase();
  return Object.hasOwn(copy.names, key) ? copy.names[key] : copy.other;
}

/** 실행 기록 · 요약 줄처럼 키만 아는 곳 — 채널 목록에서 찾아 이름으로, 목록에 없으면(지워진 자리) 자리 이름. */
export function automationReceiverNameByKey(
  key: string,
  channels: ReadonlyArray<{ key: string; channelName?: string | null }>,
  copy: AutomationReceiverCopy,
): string {
  return automationReceiverName(channels.find((channel) => channel.key === key) ?? { key }, copy);
}

/** Slack 상세 「알림 채널」 순서 — 할 일(채널 선택 필요 · 보내지 못함)이 먼저, 나머지는 원래 순서 그대로(안정 정렬). */
export function attentionFirst<Row extends { tone: ChannelDisplayTone }>(rows: readonly Row[]): Row[] {
  const needs = (tone: ChannelDisplayTone) => tone === "needs_channel" || tone === "failing";
  return [...rows.filter((row) => needs(row.tone)), ...rows.filter((row) => !needs(row.tone))];
}
