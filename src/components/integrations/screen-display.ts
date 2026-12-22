import "server-only";

import { channelListRows, channelPanelData, type ChannelScreenData } from "@/lib/integrations/channel-screen";

import { channelDisplayName, displayChannelRows, slotDisplayName } from "./display-rules";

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
