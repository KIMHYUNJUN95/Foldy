import "server-only";

import { loadNotificationWebhooks, type NotificationWebhookView } from "@/actions/notification-webhooks";
import type { Locale } from "@/lib/i18n";
import { channelListRows, channelPanelData, type ChannelScreenData } from "@/lib/integrations/channel-screen";
import {
  beds24ServiceStatus,
  latestInstant,
  sentDayKind,
  serviceRowEnd,
  unbreakable,
  slackServiceStatus,
  webhookServiceStatus,
  type ServiceListStatus,
} from "@/lib/integrations/list-status";
import { slackReportSlots } from "@/lib/integrations/report-slots";
import type { IntegrationsScreenData } from "@/lib/integrations/screen-data";
import { automationTargets } from "@/lib/integrations/status-rules";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";
import { getOrgLocale } from "@/lib/org-locale";
import { getWebhookDictionary, type WebhookDictionary } from "@/lib/webhook-i18n";

import type { AddWebhookConfig } from "./add-webhook-flow";
import { attentionFirst, channelDisplayName, channelRowOpensPicker, displayChannelRows, slotDisplayName, type ChannelDisplayTone } from "./display-rules";
import type { IntegrationsCopy } from "./shared";
import {
  listedWebhooks,
  webhookDisplayName,
  webhookIsStopped,
  webhookListAdd,
  webhookLogoKind,
  webhookMissKind,
  webhookTone,
  type WebhookLogoKind,
} from "./webhook-display";
import { enabledEventCount } from "@/lib/integrations/channel-view";

/**
 * 「알림 채널」 화면 값 → 화면에 그릴 값(0-I ①-b) — PC · 모바일 네 화면이 같이 쓴다.
 * 이름 없는 자동화 자리 = 「자동화 알림」, 채널을 안 고른 자리 = 「채널 선택 필요」. 규칙은 `display-rules.ts`.
 */

export function channelRowsDisplay(data: ChannelScreenData) {
  const channels = data.settings?.channels ?? [];
  const refs = Object.fromEntries(channels.map((channel) => [channel.id, channel.providerRef]));
  const slackIds = Object.fromEntries(channels.map((channel) => [channel.id, data.meta[channel.id]?.slackChannelId ?? null]));
  return displayChannelRows(channelListRows(data), refs, slackIds, data.names);
}

export function channelPanelDisplay(data: ChannelScreenData, channelId: string | null | undefined) {
  const panel = channelPanelData(data, channelId);
  return panel ? { ...panel, name: channelDisplayName(panel.channel, data.names) } : null;
}

export function targetRowsDisplay(data: ChannelScreenData) {
  return data.targetRows.map((row) => ({ ...row, name: slotDisplayName(row.name, row.providerRef, data.names) }));
}

/**
 * 웹훅(0-I D · 문서 56b) — 알림 채널 목록 아래 줄 · 상세 · 추가 흐름에 넘길 값.
 * 웹훅은 `loadNotificationWebhooks()` 에서만 온다(채널 설정 읽기에는 섞이지 않는다). 시각은 회사 시간대 · 보는 사람 언어로 여기서 적는다.
 */
export type WebhookScreenData = {
  /** 못 읽었으면 true — 목록은 「불러오지 못함」 한 줄, 추가 흐름은 웹훅 줄을 막는다. */
  failed: boolean;
  /** 초안 포함 전부. 목록에는 `listedWebhooks` 로 거른 것만 나간다. */
  hooks: NotificationWebhookView[];
  limit: number;
  canManage: boolean;
  timezone: string;
  wh: WebhookDictionary;
  /** 웹훅 id → 화면에 적을 시각. */
  when: Record<string, { lastSent: string | null; paused: string | null }>;
};

export async function loadWebhookScreen(session: { organization: { id: string }; user: { preferredLanguage: Locale } }, data: ChannelScreenData): Promise<WebhookScreenData> {
  const [loaded, orgLocale] = await Promise.all([loadNotificationWebhooks(), getOrgLocale(session.organization.id)]);
  const wh = getWebhookDictionary(session.user.preferredLanguage);
  const hooks = loaded.ok ? loaded.webhooks : [];
  const format = new Intl.DateTimeFormat(data.localeTag, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: orgLocale.timezone });
  const at = (value: string | null) => (value ? format.format(new Date(value)) : null);
  return {
    failed: !loaded.ok,
    hooks,
    limit: loaded.ok ? loaded.limit : 0,
    canManage: loaded.ok ? loaded.canManage : false,
    timezone: orgLocale.timezone,
    wh,
    when: Object.fromEntries(hooks.map((hook) => [hook.id, { lastSent: at(hook.lastSuccessAt), paused: at(hook.pausedAt) }])),
  };
}

/** 웹훅 하나의 패널에 넘길 값 — 이 회사 웹훅이 아니거나 아직 초안이면 null. */
export function webhookPanelDisplay(screen: WebhookScreenData, data: ChannelScreenData, id: string | null | undefined) {
  const settings = data.settings;
  const hook = id ? listedWebhooks(screen.hooks).find((item) => item.id === id) : undefined;
  if (!settings || !hook) return null;
  return {
    wh: screen.wh,
    hook,
    name: webhookDisplayName(hook, screen.wh.name),
    lastSent: screen.when[hook.id]?.lastSent ?? null,
    pausedWhen: screen.when[hook.id]?.paused ?? null,
    eventGroups: settings.eventGroups,
    eventTitles: data.eventTitles,
    groupTitles: data.groupTitles,
    buildings: settings.buildings.map((building) => ({ id: building.id, label: data.buildingLabels[building.id] ?? building.canonicalName })),
    bookingSources: settings.bookingSources,
    defaultLocale: settings.defaultLocale,
    canManage: screen.canManage,
    currencyCode: data.currencyCode,
    localeTag: data.localeTag,
    timezone: screen.timezone,
  };
}

/**
 * 「채널 추가」의 웹훅 길에 넘길 값 — 채널 설정을 못 읽었으면 undefined(Slack 길만 연다).
 * 웹훅만 못 읽었으면 `failed: true` 로 넘긴다 — 서비스 선택에서 웹훅 줄을 숨기지 않고 막은 까닭을 적는다.
 */
export function addWebhookConfig(screen: WebhookScreenData, data: ChannelScreenData): AddWebhookConfig | undefined {
  const settings = data.settings;
  if (!settings) return undefined;
  return {
    wh: screen.wh,
    hooks: screen.hooks,
    limit: screen.limit,
    failed: screen.failed,
    eventGroups: settings.eventGroups,
    groupTitles: data.groupTitles,
    buildings: settings.buildings.map((building) => ({ id: building.id, label: data.buildingLabels[building.id] ?? building.canonicalName })),
    bookingSources: settings.bookingSources,
    defaultLocale: settings.defaultLocale,
    currencyCode: data.currencyCode,
    localeTag: data.localeTag,
    timezone: screen.timezone,
  };
}

/** 상세 주소에 웹훅이 없을 때 적을 글 — 못 읽은 것이면 「불러오지 못했습니다」, 정말 없으면 `notFound`. */
export function webhookMissText(screen: WebhookScreenData, notFound: string, data?: Pick<ChannelScreenData, "settings">): string {
  // 채널 설정만 못 읽었을 때(`settings === null`)도 「찾을 수 없음」이 아니라 불러오기 실패다.
  return webhookMissKind(screen.failed, data ? data.settings !== null : true) === "load_failed" ? screen.wh.errors.load_failed : notFound;
}

// ── 첫 목록(서비스마다 한 줄) ──────────────────────────────────────────────────────

/** 첫 목록 한 줄 — 상태는 `list-status.ts` 규칙, 설명 줄은 여기서 보는 사람 언어로. `href` 가 null 이면 누를 곳이 없다. */
export type ServiceListRow = { key: ServiceKey; title: string; hint: string; status: ServiceListStatus; end: "connect" | "status"; href: string | null };
export type ServiceKey = "slack" | "webhook" | "beds24";

/** 웹훅 서비스 이름 — 서버가 URL 에서 읽은 브랜드면 그 이름, 아니면 붙인 이름 · 주소. */
const WEBHOOK_BRAND: Readonly<Record<string, string>> = { zapier: "Zapier", make: "Make" };

/**
 * 「마지막 발송 …」 시각 — 회사 시간대 기준 오늘이면 시각만, 어제면 「어제 시각」, 그 밖은 날짜 + 시각.
 * 없으면 「발송 기록 없음」.
 */
function sentText(iso: string | null, copy: IntegrationsCopy, ctx: { localeTag: string; timezone: string; now: number }): string {
  if (!iso) return copy.channels.neverSent;
  // 「오전 7:42」가 두 줄로 갈라지지 않게 시각 안의 공백은 줄바꿈 없는 공백으로.
  const time = unbreakable(new Intl.DateTimeFormat(ctx.localeTag, { hour: "numeric", minute: "2-digit", timeZone: ctx.timezone }).format(new Date(iso)));
  const kind = sentDayKind(iso, ctx.now, ctx.timezone);
  const when =
    kind === "today"
      ? time
      : kind === "yesterday"
        ? copy.list.yesterday.replace("{time}", time)
        : unbreakable(new Intl.DateTimeFormat(ctx.localeTag, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: ctx.timezone }).format(new Date(iso)));
  return copy.channels.lastSent.replace("{when}", when);
}

/**
 * 첫 목록 세 줄(Slack · 웹훅 · Beds24)의 값. 주소는 화면(PC · 모바일)이 정해서 넘긴다.
 * 웹훅 줄은 몇 개든(0개 포함) 웹훅 목록 화면으로 — 상태는 가장 나쁜 것 한 칸(`webhookServiceStatus`).
 */
export function serviceListDisplay(input: {
  copy: IntegrationsCopy;
  data: Pick<IntegrationsScreenData, "slack" | "slackFailed" | "beds24" | "beds24Failed">;
  channelData: ChannelScreenData;
  webhookData: WebhookScreenData;
  canManage: boolean;
  hrefs: { slack: string; beds24: string; webhooks: string };
  now?: number;
}): ServiceListRow[] {
  const { copy, data, channelData, webhookData, canManage, hrefs } = input;
  const ctx = { localeTag: channelData.localeTag, timezone: webhookData.timezone, now: input.now ?? Date.now() };

  const channelsFailed = channelData.settings === null;
  const channelRows = channelsFailed ? [] : channelRowsDisplay(channelData);
  const slack = slackServiceStatus({ failed: data.slackFailed, view: data.slack, channels: { failed: channelsFailed, tones: channelRows.map((row) => row.tone) } });
  const channelsPart = channelsFailed ? copy.list.channelsFailed : channelRows.length > 0 ? copy.list.channels.replace("{n}", String(channelRows.length)) : copy.list.channelsNone;
  const slackLast = latestInstant((data.slack?.targets ?? []).map((target) => target.lastSuccessAt));
  const slackHint =
    slack.kind === "load_failed"
      ? copy.list.loadFailed
      : slack.kind === "off"
        ? copy.list.slackHint
        : `${channelsPart} · ${slack.kind === "reconnect" ? copy.list.stopped : sentText(slackLast, copy, ctx)}`;

  const hooks = webhookData.failed ? [] : listedWebhooks(webhookData.hooks);
  const readWebhook = webhookServiceStatus({ failed: webhookData.failed, hooks });
  // 웹훅이 없는데 채널 설정을 못 읽었으면 추가 흐름을 열 수 없다 — 「연결 안 됨」 대신 불러오지 못함.
  const webhook: ServiceListStatus = readWebhook.kind === "off" && channelData.settings === null ? { ...readWebhook, tone: "load_failed", kind: "load_failed" } : readWebhook;
  const hookLabel =
    hooks.length === 1 ? WEBHOOK_BRAND[hooks[0].service ?? ""] ?? webhookDisplayName(hooks[0], webhookData.wh.name) : copy.list.webhooks.replace("{n}", String(hooks.length));
  const webhookHint =
    webhook.kind === "load_failed"
      ? copy.list.loadFailed
      : webhook.kind === "off"
        ? copy.list.webhookHint
        : `${hookLabel} · ${sentText(latestInstant(hooks.map((hook) => hook.lastSuccessAt)), copy, ctx)}`;

  const beds24 = beds24ServiceStatus({ failed: data.beds24Failed, connections: data.beds24?.connections ?? [] });

  return [
    { key: "slack", title: copy.slackName, hint: slackHint, status: slack, end: serviceRowEnd(slack, canManage), href: hrefs.slack },
    {
      key: "webhook",
      title: webhookData.wh.name,
      hint: webhookHint,
      status: webhook,
      end: serviceRowEnd(webhook, canManage),
      href: hrefs.webhooks,
    },
    { key: "beds24", title: copy.beds24Name, hint: beds24.kind === "load_failed" ? copy.list.loadFailed : copy.beds24Hint, status: beds24, end: serviceRowEnd(beds24, canManage), href: hrefs.beds24 },
  ];
}

// ── Slack 상세(알림 채널 · 리포트 채널) ─────────────────────────────────────────────

/** Slack 상세 「알림 채널」 한 줄 — 누르면 기존 채널 상세. `slot` 은 목록에서 `?focus=` 강조에만 쓴다(화면에 내지 않는다). */
export type SlackAlertRow = { id: string; slot: string; name: string; hint: string; tone: ChannelDisplayTone; href: string };

export type SlackHubData = {
  /** 알림 채널을 못 읽었으면 null — 상세는 「불러오지 못함」 한 줄. */
  alertRows: SlackAlertRow[] | null;
  /** 리포트 채널 자리 — 규칙은 `report-slots.ts`. */
  reportSlots: string[];
  /** 회사가 업무일지 기능을 켰는지 — 예비 웹훅 URL 의 업무일지 칸도 이 값으로(`backupTargets`). */
  dailyReportOn: boolean;
};

/**
 * Slack 상세에 넘길 두 묶음. 같은 자리가 두 묶음에 같이 나오지 않는다(알림 채널 줄이 쓰는 자리는 리포트에서 뺀다).
 * 업무일지 줄은 회사가 그 기능을 켰을 때만(`dailyReportOn`) — 숨기기만 하고 저장된 채널은 그대로.
 */
export function slackHubDisplay(input: {
  copy: IntegrationsCopy;
  slack: SlackIntegrationStatusView | null;
  automationTargetNames: readonly string[];
  channelData: ChannelScreenData;
  timezone: string;
  dailyReportOn: boolean;
  canManage: boolean;
  /** `openPicker` = 「채널 선택 필요」 줄 — 상세가 채널 고르기를 편 채로 열리게(`change=1`). */
  channelHref: (id: string, openPicker: boolean) => string;
  now?: number;
}): SlackHubData {
  const { copy, slack, channelData } = input;
  const settings = channelData.settings;
  const ctx = { localeTag: channelData.localeTag, timezone: input.timezone, now: input.now ?? Date.now() };
  const slackChannels = settings ? settings.channels.filter((channel) => channel.provider === "slack") : null;
  const refOf = new Map((slackChannels ?? []).map((channel) => [channel.id, channel.providerRef]));
  const lastOf = new Map((slack?.targets ?? []).map((target) => [target.target, target.lastSuccessAt]));
  // 끊겼거나(다시 연결 필요) 상태를 못 읽었으면 채널을 고를 수 없다 — 그냥 상세.
  const slackLive = slack?.connection?.status === "connected";

  // 할 일(채널 선택 필요 · 보내지 못함)이 먼저 — 나머지는 원래 순서(`attentionFirst`).
  const alertRows = slackChannels
    ? attentionFirst(channelRowsDisplay(channelData).filter((row) => refOf.has(row.id)))
        .map((row) => {
          const slot = refOf.get(row.id) ?? "";
          const count = row.count > 0 ? copy.channels.rowCount.replace("{n}", String(row.count)) : copy.channels.rowCountNone;
          return { id: row.id, slot, name: row.name, hint: `${count} · ${sentText(lastOf.get(slot) ?? null, copy, ctx)}`, tone: row.tone, href: input.channelHref(row.id, channelRowOpensPicker({ tone: row.tone, canManage: input.canManage, slackLive })) };
        })
    : null;

  const targets = slack ? ["daily_report", ...automationTargets(slack, input.automationTargetNames), "ops_alert"] : [];
  const reportSlots = slackReportSlots({ targets, channelRefs: slackChannels ? slackChannels.map((channel) => channel.providerRef) : null, dailyReportOn: input.dailyReportOn });
  return { alertRows, reportSlots, dailyReportOn: input.dailyReportOn };
}

// ── 웹훅 목록(웹훅마다 한 줄 → 기존 웹훅 상세) ─────────────────────────────────────

/** 웹훅 목록 한 줄 — 상태는 상세 머리와 같은 판정(`webhookTone` · 「연결됨」/「발송 중지됨」). */
export type WebhookHubRow = { id: string; name: string; logo: WebhookLogoKind; hint: string; tone: "connected" | "failing"; stopped: boolean; href: string };

export type WebhookHubData = {
  /** 웹훅을 못 읽었으면 true — 목록 대신 「불러오지 못함」 한 줄. */
  failed: boolean;
  rows: WebhookHubRow[];
  /** 「웹훅 추가」 — 규칙은 `webhookListAdd`. 막혔으면 `blockedText` 에 기존 까닭 글. */
  add: "hidden" | "open" | "blocked";
  blockedText: string | null;
  /** 보는 사람 언어로 정한 글 — 못 읽음 한 줄 · 멈춘 웹훅 상태 낱말(상세 머리와 같은 말). */
  failedText: string;
  stoppedLabel: string;
};

export function webhookHubDisplay(input: { copy: IntegrationsCopy; webhookData: WebhookScreenData; channelData: ChannelScreenData; canManage: boolean; href: (id: string) => string; now?: number }): WebhookHubData {
  const { copy, webhookData, channelData } = input;
  const wh = webhookData.wh;
  const ctx = { localeTag: channelData.localeTag, timezone: webhookData.timezone, now: input.now ?? Date.now() };
  const groups = channelData.settings?.eventGroups ?? [];
  const hooks = webhookData.failed ? [] : listedWebhooks(webhookData.hooks);
  const rows = hooks.map((hook) => {
    const count = enabledEventCount(hook.subscriptions, groups);
    const countText = count > 0 ? copy.channels.rowCount.replace("{n}", String(count)) : copy.channels.rowCountNone;
    return {
      id: hook.id,
      name: webhookDisplayName(hook, wh.name),
      logo: webhookLogoKind(hook.service),
      hint: `${countText} · ${sentText(hook.lastSuccessAt, copy, ctx)}`,
      tone: webhookTone(hook.status),
      stopped: webhookIsStopped(hook.status),
      href: input.href(hook.id),
    };
  });
  const add = webhookListAdd({ canManage: input.canManage, count: hooks.length, limit: webhookData.limit, failed: webhookData.failed, settingsLoaded: channelData.settings !== null });
  return {
    failed: webhookData.failed,
    rows,
    add: add === "hidden" || add === "open" ? add : "blocked",
    blockedText: add === "load_failed" ? wh.errors.load_failed : add === "limit" ? wh.limitReason.replace("{n}", String(webhookData.limit)) : null,
    failedText: wh.errors.load_failed,
    stoppedLabel: wh.stopped,
  };
}
