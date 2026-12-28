import { unbreakable } from "./list-status";
import { slackTargetTone, type IntegrationTone, type SlackRowFocus, type SlackStatusLike } from "./status-rules";

/**
 * Slack 상세(0-I 연동 목록 개편 ②) — 자리(slot)마다 「알림 채널」 · 「리포트 채널」 중 어디에 그릴지 정하는 순수 규칙.
 *
 * - 알림 채널 = 회사가 알림 채널로 올린 줄(notification_channels.provider_ref). 그 자리는 리포트 쪽에 다시 그리지 않는다.
 * - 리포트 채널 = 나머지 자리(업무일지 · 자동화 자리 · 운영 알림). `listOrgAutomationChannels` 처럼 알림 채널이 쓰는 자리는 뺀다.
 * - 「채널 추가」가 만든 자리(`automation.ch_<id>`)는 알림 채널 전용이라 언제나 뺀다 — 서버 `listOrgAutomationChannels` 와 같다.
 *   지운 채널의 남은 자리가 리포트에 「자동화 채널 N」으로 뜨지 않게.
 * - 업무일지(`daily_report`)는 회사가 그 기능을 켰을 때만 — 숨기기만 하고 저장된 값은 그대로 둔다.
 * - 운영 알림(`ops_alert`)은 알림 채널 줄이 아니면 언제나 리포트에 있다(알림 채널이 하나도 없는 회사에서도 바꿀 수 있게).
 */

const CHANNEL_SLOT = /^automation\.ch_/;

export function slackReportSlots(input: {
  /** 화면이 아는 자리 전부 — `daily_report` · `automation.*` · `ops_alert`. 순서를 지킨다. */
  targets: readonly string[];
  /** 알림 채널 줄의 자리(provider_ref). 못 읽었으면 null. */
  channelRefs: readonly string[] | null;
  dailyReportOn: boolean;
}): string[] {
  const taken = new Set(input.channelRefs ?? []);
  const out: string[] = [];
  for (const target of input.targets) {
    if (out.includes(target) || taken.has(target)) continue;
    if (CHANNEL_SLOT.test(target)) continue;
    if (target === "daily_report" && !input.dailyReportOn) continue;
    out.push(target);
  }
  return out;
}

/** 리포트 자리 하나가 이 화면에 있는지 — 주소(`report=`)로 열 때 모르는 자리 · 알림 채널 자리는 열지 않는다. */
export function isReportSlot(slot: string | null | undefined, reportSlots: readonly string[]): slot is string {
  return typeof slot === "string" && reportSlots.includes(slot);
}

/** `?focus=` 로 강조할 줄 — 업무일지 · 운영 알림은 그 자리(알림 채널 줄이어도), 자동화는 리포트 자리 안의 첫 자동화 자리만. */
export function slackHubFocusTarget(focus: SlackRowFocus | null | undefined, targets: readonly string[], reportSlots: readonly string[]): string | null {
  if (focus === "daily") return targets.includes("daily_report") ? "daily_report" : null;
  if (focus === "ops") return targets.includes("ops_alert") ? "ops_alert" : null;
  if (focus === "automation") return reportSlots.find((t) => t.startsWith("automation.")) ?? null;
  return null;
}

/**
 * 모바일 Slack 하위 화면(리포트 채널 하나 · 예비 웹훅)을 열 수 없어 Slack 상세로 보낼지 — 모르는 리포트 자리 · 바꿀 권한 없는 예비 웹훅.
 * Slack 상태를 못 읽었으면 리포트 자리가 비어 보여도 옮기지 않는다 — 그 자리에서 「불러오지 못함」을 보인다(빈 화면 · 엉뚱한 이동 금지).
 */
export function slackSubViewFallsBack(input: {
  view: { kind: "report"; slot: string } | { kind: "backup" } | null;
  reportSlots: readonly string[];
  canManage: boolean;
  slackFailed: boolean;
}): boolean {
  if (input.view?.kind === "report") return !input.slackFailed && !isReportSlot(input.view.slot, input.reportSlots);
  if (input.view?.kind === "backup") return !input.canManage;
  return false;
}

// ── Slack 상세 머리 · 「채널 추가」 · 예비 웹훅(연동 목록 개편 검토 C1 · C2 · C3 · C10) ──────────────────

export type SlackPanelMode = "load_failed" | "off" | "live" | "broken";

type SlackConnectionLike = { status: string; teamName: string | null; connectedAt: string | null };

/** Slack 상세가 그릴 상태 하나 — 상태를 못 읽음 · 연결 안 됨 · 연결됨 · 다시 연결 필요(오류 포함). */
export function slackPanelMode(status: { connection: SlackConnectionLike | null } | null): SlackPanelMode {
  if (!status) return "load_failed";
  const s = status.connection?.status;
  if (s === "connected") return "live";
  if (s === "needs_reconnect" || s === "error") return "broken";
  return "off";
}

/**
 * 「채널 추가」 단추는 연결이 살아 있을 때만 보인다. 단추 · 시트(모바일)는 상태와 상관없이 같은 자리에 붙어 있고 숨기기만 한다 —
 * 새로 고침에 상태를 못 읽거나 연결이 끊겨도 열린 시트(고른 채널 · 단계)가 내려가지 않게.
 */
export function slackAddTriggerShown(mode: SlackPanelMode): boolean {
  return mode === "live";
}

/** 상세 머리 둘째 줄 — 「워크스페이스 이름 · 연결 날짜」. 연결됨 · 다시 연결 필요일 때만, 둘 다 없으면 null. */
export function slackHeadSubline(connection: SlackConnectionLike | null, connectedOnTemplate: string, formatDate: (iso: string) => string): string | null {
  if (!connection) return null;
  const mode = slackPanelMode({ connection });
  if (mode !== "live" && mode !== "broken") return null;
  // 날짜 부분만 묶는다 — 줄이 넘치면 「2026.11.28 연결」이 통째로 다음 줄로 간다. 긴 워크스페이스 이름은 묶지 않는다.
  const parts = [connection.teamName || null, connection.connectedAt ? unbreakable(connectedOnTemplate.replace("{date}", formatDate(connection.connectedAt))) : null].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * 예비 웹훅 URL 자리 — 운영 알림은 언제나, 업무일지는 회사가 그 기능을 켰을 때만.
 * 꺼졌어도 이미 저장한 업무일지 URL 이 있으면 남긴다(지울 수 있게).
 */
export function backupTargets(input: { dailyReportOn: boolean; savedTargets: readonly string[] }): Array<"daily_report" | "ops_alert"> {
  return input.dailyReportOn || input.savedTargets.includes("daily_report") ? ["daily_report", "ops_alert"] : ["ops_alert"];
}

/**
 * 봇이 끊겨도 예비 웹훅으로 계속 가는 자리가 있나 — 끊김 안내 · 연결 해제 확인의 「계속 발송」 문장 기준.
 * 운영 알림 URL 이 있거나, 업무일지 URL 이 있으면서 업무일지 기능이 켜졌을 때만(꺼진 회사는 그 URL 로 보낼 일이 없다).
 */
export function slackHasActiveBackup(input: { webhooks: ReadonlyArray<{ target: string; last4: string | null }>; dailyReportOn: boolean }): boolean {
  return input.webhooks.some((w) => Boolean(w.last4) && (w.target === "ops_alert" || (w.target === "daily_report" && input.dailyReportOn)));
}

/** 끊김 안내 한 문단 — 예비 웹훅이 있으면 「이 Slack 으로 보내는 알림」만 멈췄다고 하고 예비 웹훅 문장을 붙인다. */
export function slackBrokenNotice(copy: { appRemovedAll: string; appRemovedSome: string; slackDisconnectBackup: string }, hasBackup: boolean): string {
  return hasBackup ? `${copy.appRemovedSome} ${copy.slackDisconnectBackup}` : copy.appRemovedAll;
}

/**
 * 리포트 채널 줄의 상태 낱말. 끊김이면 `slackTargetTone` 은 reconnect 라 줄에서 숨지만(머리가 이미 말함),
 * 채널도 예비 웹훅도 없는 자리는 다시 연결해도 보내지 않으므로 「보내지 않음」을 그대로 보인다.
 */
export function slackReportRowTone(view: SlackStatusLike, target: string): IntegrationTone {
  const tone = slackTargetTone(view, target);
  if (tone !== "reconnect") return tone;
  // 꺼 둔 채널은 다시 연결해도 보내지 않는다. 예비 웹훅은 그 자리 것만 본다 — 업무일지 줄은 기능이 켜졌을 때만 그려져 slackHasActiveBackup 과 기준이 같다.
  const hasChannel = view.targets.some((t) => t.target === target && t.channelId && t.enabled);
  const hasBackup = view.webhooks.some((w) => w.target === target && w.last4);
  return hasChannel || hasBackup ? tone : "not_sending";
}
