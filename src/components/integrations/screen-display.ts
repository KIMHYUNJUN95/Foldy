import "server-only";

import { loadNotificationWebhooks, type NotificationWebhookView } from "@/actions/notification-webhooks";
import type { Locale } from "@/lib/i18n";
import { channelListRows, channelPanelData, type ChannelScreenData } from "@/lib/integrations/channel-screen";
import { enabledEventCount } from "@/lib/integrations/channel-view";
import { getOrgLocale } from "@/lib/org-locale";
import { getWebhookDictionary, type WebhookDictionary } from "@/lib/webhook-i18n";

import type { AddWebhookConfig } from "./add-webhook-flow";
import { channelDisplayName, displayChannelRows, slotDisplayName } from "./display-rules";
import { listedWebhooks, webhookDisplayName, webhookLogoKind, webhookMissKind, webhookTone, type WebhookLogoKind } from "./webhook-display";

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

export type WebhookListRow = { id: string; name: string; logo: WebhookLogoKind; count: number; lastSent: string | null; stopped: boolean };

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

export function webhookRowsDisplay(screen: WebhookScreenData, data: ChannelScreenData): WebhookListRow[] {
  const groups = data.settings?.eventGroups ?? [];
  return listedWebhooks(screen.hooks).map((hook) => ({
    id: hook.id,
    name: webhookDisplayName(hook, screen.wh.name),
    logo: webhookLogoKind(hook.service),
    count: enabledEventCount(hook.subscriptions, groups),
    lastSent: screen.when[hook.id]?.lastSent ?? null,
    stopped: webhookTone(hook.status) !== "connected",
  }));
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

/** 목록에 넘길 웹훅 묶음 — 못 읽었어도 넘긴다(줄 대신 「불러오지 못함」 한 줄, 빈 상태 없음). */
export function webhookListDisplay(screen: WebhookScreenData, data: ChannelScreenData) {
  const { wh } = screen;
  return {
    failed: screen.failed,
    rows: screen.failed ? [] : webhookRowsDisplay(screen, data),
    copy: {
      name: wh.name,
      loadFailed: wh.errors.load_failed,
      connected: wh.connected,
      stopped: wh.stopped,
      rowCount: wh.rowCount,
      rowCountNone: wh.rowCountNone,
      lastSent: wh.lastSent,
      neverSent: wh.neverSent,
    },
  };
}

/** 상세 주소에 웹훅이 없을 때 적을 글 — 못 읽은 것이면 「불러오지 못했습니다」, 정말 없으면 `notFound`. */
export function webhookMissText(screen: WebhookScreenData, notFound: string, data?: Pick<ChannelScreenData, "settings">): string {
  // 채널 설정만 못 읽었을 때(`settings === null`)도 「찾을 수 없음」이 아니라 불러오기 실패다.
  return webhookMissKind(screen.failed, data ? data.settings !== null : true) === "load_failed" ? screen.wh.errors.load_failed : notFound;
}
