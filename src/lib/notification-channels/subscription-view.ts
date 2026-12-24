import type { Locale } from "@/lib/i18n";
import { isChannelEligibleEvent, isChannelLocale, parseChannelConditions, type ChannelConditions } from "@/lib/notification-channels/model";
import type { Json } from "@/types/database";

export type ChannelSubscriptionView = {
  eventKey: string;
  buildingIds: string[];
  /** 고른 건물이 모두 지워졌다 — 이 구독은 아무것도 보내지 않는다(「전체 건물」로 넓히지 않는다). 화면이 다시 고르게 한다. */
  scopeLost: boolean;
  locale: Locale | null;
  conditions: ChannelConditions;
};

export const CHANNEL_SUBSCRIPTION_COLUMNS = "channel_id, event_key, building_ids, locale, conditions";

type SubscriptionRow = { channel_id: string; event_key: string; building_ids: string[] | null; locale: string | null; conditions: Json | null };

/** 구독 줄 → 화면 값(채널별). Slack 채널 · 웹훅이 같은 규칙을 쓴다 — 채널로 보낼 수 있는 사건만, 지워진 건물 id 는 뺀다. */
export function channelSubscriptionViews(rows: readonly SubscriptionRow[], buildingExists: (id: string) => boolean): Map<string, ChannelSubscriptionView[]> {
  const byChannel = new Map<string, ChannelSubscriptionView[]>();
  for (const row of rows) {
    if (!isChannelEligibleEvent(row.event_key)) continue;
    const picked = row.building_ids ?? [];
    // 지워진 건물 id 는 빼고 보여 준다(보낼 때도 그 id 는 아무 사건과도 맞지 않는다).
    const buildingIds = picked.filter(buildingExists);
    const list = byChannel.get(row.channel_id) ?? [];
    list.push({
      eventKey: row.event_key,
      buildingIds,
      scopeLost: picked.length > 0 && buildingIds.length === 0,
      locale: isChannelLocale(row.locale) ? row.locale : null,
      conditions: parseChannelConditions(row.conditions) ?? {},
    });
    byChannel.set(row.channel_id, list);
  }
  return byChannel;
}
