import "server-only";

import { loadNotificationChannelSettings, type NotificationChannelSettings } from "@/actions/notification-channels";
import { getOrgBuildingNames } from "@/lib/buildings/catalog";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { getDictionary, type Locale } from "@/lib/i18n";
import { channelLabel, channelNameCopy, enabledEventCount, type ChannelNameCopy } from "@/lib/integrations/channel-view";
import { rowTone, slackTargetTone, type IntegrationRowTone } from "@/lib/integrations/status-rules";
import { notificationSettingsCopy } from "@/lib/notifications/terms";
import { getOrgLocale } from "@/lib/org-locale";
import { localizeBuildingName } from "@/lib/room-label-normalization";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";

/**
 * 설정 › 연결 「알림 채널」 화면 한 번 읽기(0-I ①) — PC · 모바일 공용.
 * 권한은 `loadNotificationChannelSettings()` 가 본다(integrations.read). 회사 id 는 세션에서만 넘긴다.
 * 이름(사건 · 묶음 · 건물)은 여기서 보는 사람 언어로 바꿔 넘긴다 — 클라이언트는 사전 전체를 받지 않는다.
 */

export type ChannelMeta = {
  tone: IntegrationRowTone;
  /** 마지막 발송 시각(회사 시간대 · 보는 사람 언어) — 기록이 없으면 null. */
  lastSent: string | null;
  /** Slack 쪽 문제 코드(`not_in_channel` 등) — 없으면 null. */
  problem: string | null;
  slackChannelId: string | null;
};

/** 「채널 추가」 목록 한 줄 — 이름은 보는 사람 언어로 이미 정해 넘긴다(자리 키는 화면에 내지 않는다). */
export type ChannelTargetRow = { providerRef: string; name: string };

export type ChannelScreenData = {
  settings: NotificationChannelSettings | null;
  eventTitles: Record<string, string>;
  groupTitles: Record<string, string>;
  /** 건물 id → 보는 사람 언어 이름. */
  buildingLabels: Record<string, string>;
  currencyCode: string;
  localeTag: string;
  /** 채널 id → 상태. */
  meta: Record<string, ChannelMeta>;
  slackLive: boolean;
  /** 연결된 Slack 워크스페이스 이름 — 연결 데이터에 이름이 없으면 null(그 줄을 숨긴다). */
  workspaceName: string | null;
  names: ChannelNameCopy;
  /** 이미 알림 채널이거나 「연결된 채널」에 있는 Slack 채널 id — 채널 고르기 목록에서 뺀다(같은 채널을 두 자리로 올리지 않는다). */
  takenSlackIds: string[];
  targetRows: ChannelTargetRow[];
};

export async function loadChannelScreen(
  session: { organization: { id: string }; user: { preferredLanguage: Locale } },
  slack: SlackIntegrationStatusView | null,
  slackFailed: boolean,
): Promise<ChannelScreenData> {
  const locale = session.user.preferredLanguage;
  const localeTag = adminLocaleTag(locale);
  const organizationId = session.organization.id;
  const [loaded, orgLocale, buildingNames] = await Promise.all([
    loadNotificationChannelSettings(),
    getOrgLocale(organizationId),
    getOrgBuildingNames(organizationId, locale),
  ]);
  const settings = loaded.ok ? loaded.settings : null;

  const dictionary = getDictionary(locale);
  const copy = notificationSettingsCopy(dictionary, locale);
  const names = channelNameCopy(dictionary.integrations);
  const unnamedEvent = dictionary.integrations.channels.eventUnnamed;
  const eventTitles: Record<string, string> = {};
  const groupTitles: Record<string, string> = {};
  for (const group of settings?.eventGroups ?? []) {
    groupTitles[group.group] = (copy.groups as Record<string, string>)[group.group] ?? unnamedEvent;
    for (const event of group.events) {
      const label = (copy.events as Record<string, unknown>)[event.key] ?? (copy.b4.events as Record<string, unknown>)[event.key];
      eventTitles[event.key] = typeof label === "string" && label ? label : unnamedEvent;
    }
  }

  const buildingLabels: Record<string, string> = {};
  for (const building of settings?.buildings ?? []) buildingLabels[building.id] = localizeBuildingName(building.canonicalName, buildingNames);

  const when = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: orgLocale.timezone });
  const view = slack ?? { connection: null, targets: [], webhooks: [], oauthAvailable: false };
  const meta: Record<string, ChannelMeta> = {};
  for (const channel of settings?.channels ?? []) {
    const row = view.targets.find((target) => target.target === channel.providerRef) ?? null;
    const tone = rowTone(slackFailed, () => slackTargetTone(view, channel.providerRef));
    meta[channel.id] = {
      tone: tone === "connected" && !channel.connected ? "not_sending" : tone,
      lastSent: row?.lastSuccessAt ? when.format(new Date(row.lastSuccessAt)) : null,
      problem: row?.channelId && row.enabled && row.status !== "ok" && row.status !== "unchecked" ? row.status : null,
      slackChannelId: row?.channelId ?? null,
    };
  }

  const slackIdOf = new Map(view.targets.filter((target) => target.channelId).map((target) => [target.target, target.channelId as string]));
  const takenRefs = [...(settings?.channels ?? []), ...(settings?.availableTargets ?? [])].map((item) => item.providerRef);
  const takenSlackIds = [...new Set(takenRefs.map((ref) => slackIdOf.get(ref)).filter((id): id is string => Boolean(id)))];
  const workspace = view.connection?.teamName?.trim() ?? "";

  return {
    workspaceName: workspace || null,
    names,
    takenSlackIds,
    targetRows: (settings?.availableTargets ?? []).map((target) => ({
      providerRef: target.providerRef,
      name: channelLabel({ channelName: target.channelName, providerRef: target.providerRef }, names),
    })),
    settings,
    eventTitles,
    groupTitles,
    buildingLabels,
    currencyCode: orgLocale.currencyCode,
    localeTag,
    meta,
    slackLive: Boolean(view.connection),
  };
}

/** 목록 줄 — 이름 · 받는 알림 수 · 마지막 발송 · 상태. */
export function channelListRows(data: ChannelScreenData) {
  const settings = data.settings;
  if (!settings) return [];
  return settings.channels.map((channel) => ({
    id: channel.id,
    name: channelLabel(channel, data.names),
    count: enabledEventCount(channel.subscriptions, settings.eventGroups),
    lastSent: data.meta[channel.id]?.lastSent ?? null,
    tone: data.meta[channel.id]?.tone ?? ("load_failed" as IntegrationRowTone),
  }));
}

/** 채널 하나의 패널에 넘길 값 — 그 채널이 이 회사 것이 아니면(없으면) null. */
export function channelPanelData(data: ChannelScreenData, channelId: string | null | undefined) {
  const settings = data.settings;
  const channel = settings?.channels.find((item) => item.id === channelId);
  if (!settings || !channel) return null;
  return {
    channel,
    name: channelLabel(channel, data.names),
    workspaceName: data.workspaceName,
    takenSlackIds: data.takenSlackIds.filter((id) => id !== data.meta[channel.id]?.slackChannelId),
    meta: data.meta[channel.id],
    eventGroups: settings.eventGroups,
    eventTitles: data.eventTitles,
    groupTitles: data.groupTitles,
    buildings: settings.buildings.map((building) => ({ id: building.id, label: data.buildingLabels[building.id] ?? building.canonicalName })),
    bookingSources: settings.bookingSources,
    defaultLocale: settings.defaultLocale,
    canManage: settings.canManage,
    currencyCode: data.currencyCode,
    localeTag: data.localeTag,
  };
}
