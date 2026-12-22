"use server";

// 알림 채널 서버 액션(0-I ① 「알림 채널 = 받는 사람」) — /admin · /mobile 설정 화면이 같이 부른다.
//
// ── 화면(S3)이 알아야 할 계약 ─────────────────────────────────────────────────────────────
//   * 채널 = 회사가 「받는 곳」으로 올린 자리 하나(지금은 Slack 자리 — `ops_alert` · `daily_report` · `automation.<key>`).
//     채널마다 사건을 켜고(구독), 구독마다 건물 범위 · 언어 · 조건을 둔다. 사람 알림 설정과 따로다.
//   * 읽기 = integrations.read, 바꾸기 = integrations.manage. 막히면 { ok:false, error:"forbidden" }(redirect 없음).
//     회사는 세션에서만 — 인자로 받지 않는다. 돌려주는 값에 토큰 · 웹훅 주소 없음.
//   * loadNotificationChannelSettings()  → 화면 한 번에 필요한 것 전부:
//       channels[]         { id, provider, providerRef, presetKey, displayName, channelName, connected, includeBookingDetails, subscriptions[] }
//                          includeBookingDetails = 「예약 정보 포함」 — 켜면 예약 알림(`RESERVATION_ALERT_EVENTS`)이 카드로 간다.
//                          providerRef 는 식별자다 — **이름으로 그리지 않는다**. displayName 은 회사가 적은 이름 또는 `#채널이름`,
//                          둘 다 없으면 ""(빈 글). 그때 presetKey('ops_alert' | 'daily_report')가 있으면 화면이 그 말로 옮기고,
//                          null 이면 화면의 일반 이름(예: 「Slack 채널」)을 쓴다.
//                          subscriptions[] = { eventKey, buildingIds, scopeLost, locale, conditions } — 줄이 있으면 켜진 것.
//                          buildingIds 는 지금 있는 건물만. scopeLost = 고른 건물이 모두 지워짐 → 보내지 않음(다시 고르게 안내).
//       availableTargets[] 아직 채널로 올리지 않은 연결된 자리 { provider, providerRef, presetKey, channelName }
//       eventGroups[]      { group, events[{ key, supportsConditions, buildingScoped }] } — 채널에 걸 수 있는 사건만
//                          (본인만 받는 사건 · 이 회사가 안 쓰는 기능의 사건은 빠져 있다). 이름은 화면이
//                          알림 설정 화면과 같은 방법(`notificationSettingsCopy(dictionary, locale)` 의 events[key] → b4.events[key])
//                          · groups[group] 로 그린다 — 채널로 가는 글의 제목도 같은 값이다(`channelEventTitle`).
//       bookingSources[]   조건 `channels` 에 넣을 수 있는 값(airbnb · booking · direct · other)
//       buildings[]        { id, key, canonicalName } — 이름은 화면이 건물 키로 그 언어 이름을 찾는다
//       bundles[]          { key, eventKeys[] } — 추천 묶음(operations · cleaning · manager)
//       defaultLocale      구독 언어가 null 일 때 쓰는 회사 기본 언어
//       canManage          false 면 읽기 전용으로 그린다
//   * registerNotificationChannel({ provider, providerRef, displayName? }) — 회사가 직접 연결한 자리만 올릴 수 있다(not_connected).
//     서버 env 웹훅만 있는 자리는 연결된 것으로 치지 않는다(기본 회사도 같다).
//     이름을 안 주면 DB 가 그 자리의 Slack 채널 이름(`#이름`)으로 채운다. 오류: exists = 그 자리는 이미 채널,
//     already_added = 그 Slack 채널을 이미 다른 알림 채널이 쓴다(자리 이름이 달라도 — DB 유니크).
//     「채널 바꾸기」(`setSlackTargetChannel`, slack-integration.ts)도 같은 경우 { ok:false, error:"already_added" } 이고 자리는 그대로다.
//   * removeNotificationChannel(channelId) — 구독 · 아직 안 나간 대기 줄까지 지운다(되돌리기 없음 → 화면에서 확인받기).
//     「채널 추가」가 만든 자리(automation.ch_<id>)면 자리 줄도 같이 지운다.
//   * discardChannelSlot(providerRef) — 「채널 추가」를 하다 그만둘 때: 고르면서 만든 자리(automation.ch_<id>)를 지운다.
//     알림 채널로 이미 올린 자리 · 자동화 받는 곳이 쓰는 자리는 지우지 않는다(in_use). 다른 자리 이름은 invalid.
//     돌려주는 removed = 실제로 지운 줄이 있었는지.
//   * setNotificationChannelIncludeBooking(channelId, value) — 「예약 정보 포함」 켜고 끄기(integrations.manage). 다음 알림부터 적용.
//       오류: forbidden · not_found(이 회사 채널이 아님) · failed.
//   * setChannelEvent({ channelId, eventKey, enabled }) — 켜기 = 구독 줄 만들기(범위 전체 · 회사 언어 · 조건 없음), 끄기 = 줄 지움.
//   * enableChannelEvent({ channelId, eventKey, buildingIds, locale }) — 사건을 켜면서 채널의 건물 범위 · 언어를 **한 번에** 넣는다
//     (DB 함수 하나 = 트랜잭션 하나. 실패하면 구독 줄이 생기지 않는다). 건물 범위는 건물 사건에만 들어가고 아니면 전체.
//     이미 켜져 있었으면 created:false(범위 · 언어는 넣은 값이 되고 조건은 그대로).
//   * saveChannelOptions(channelId, { buildingIds, locale }) — 그 채널 구독 전부의 건물 범위 · 언어를 DB 함수 하나로 바꾼다
//     (전부 바뀌거나 하나도 안 바뀐다). 조건은 그대로. updated = 바뀐 구독 수.
//   * saveChannelEventOptions({ channelId, eventKey, buildingIds, locale, conditions }) — 켜진 구독의 세 값을 통째로 바꾼다.
//       buildingIds [] = 전체 건물 · locale null = 회사 기본 언어 · conditions {} = 조건 없음.
//       conditions 는 { channels?, minNights?, maxNights?, minAmount?, maxAmount? } 만 — 모르는 키는 invalid_conditions.
//       조건은 예약 사건(`supportsConditions`)에만, 건물 범위는 건물 사건(`buildingScoped`)에만 걸 수 있다.
//   * applyChannelBundle({ channelId, bundle }) — 묶음의 사건 중 아직 안 켠 것만 켠다(이미 켠 것의 범위 · 조건은 그대로).
//       돌려주는 added = 새로 켠 수.

import type { Capability } from "@/config/capabilities";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import type { Locale } from "@/lib/i18n";
import {
  CHANNEL_BUNDLES,
  CHANNEL_REF_PATTERN,
  MAX_SUBSCRIPTION_BUILDINGS,
  channelBundleEvents,
  channelEligibleEntries,
  eventSupportsConditions,
  groupChannelEvents,
  hasChannelConditions,
  isChannelBundle,
  isChannelEligibleEvent,
  isChannelLocale,
  isChannelProvider,
  isUuid,
  parseChannelConditions,
  validateChannelConditions,
  type ChannelBundle,
  type ChannelConditions,
  type ChannelProvider,
} from "@/lib/notification-channels/model";
import { catalogEntry } from "@/lib/notifications/catalog";
import { selfCheckinEnabled } from "@/lib/notifications/settings-core";
import { RESERVATION_CHANNELS, eventAvailable, type ReservationChannel, type SettingGroup, type SourceFlags } from "@/lib/notifications/settings-model";
import { isSlackChannelSlot, isSlackTarget } from "@/lib/org-integration-rules";
import { readOrgLocale } from "@/lib/org-locale";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { hasSlackDestination } from "@/lib/slack/destination";
import { readSlackIntegrationStatus } from "@/lib/slack/integration";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Forbidden = { ok: false; error: "forbidden" };
const FORBIDDEN: Forbidden = { ok: false, error: "forbidden" };
const MAX_DISPLAY_NAME = 80;
/** 「같은 바깥 채널은 회사 안에서 하나」 유니크 이름(202701220101). */
const EXTERNAL_KEY = "notification_channels_external_key";

/** 제품이 정해 둔 자리 — 화면이 이 키로 이름을 옮긴다. 그 밖의 자리 이름(회사 키 · 채널 id)은 화면에 내지 않는다. */
export type ChannelPresetKey = "ops_alert" | "daily_report";
function presetKeyOf(providerRef: string): ChannelPresetKey | null {
  return providerRef === "ops_alert" || providerRef === "daily_report" ? providerRef : null;
}

/** 실패 기록 — 오류 이름 · 짧은 글만(토큰 · 주소는 이 경로의 오류 글에 들어가지 않는다. 그래도 길이를 자른다). */
function logFailure(scope: string, error: unknown) {
  const detail = error instanceof Error ? { name: error.name, message: error.message.slice(0, 160) } : { name: "unknown" };
  console.error(`[notification-channels] ${scope} failed`, detail);
}

export type ChannelSubscriptionView = {
  eventKey: string;
  buildingIds: string[];
  /** 고른 건물이 모두 지워졌다 — 이 구독은 아무것도 보내지 않는다(「전체 건물」로 넓히지 않는다). 화면이 다시 고르게 한다. */
  scopeLost: boolean;
  locale: Locale | null;
  conditions: ChannelConditions;
};
export type NotificationChannelView = {
  id: string;
  provider: ChannelProvider;
  /** 식별자 — 이름으로 그리지 않는다. */
  providerRef: string;
  presetKey: ChannelPresetKey | null;
  /** 회사가 적은 이름 또는 `#채널이름`. 둘 다 없으면 ""(빈 글) — presetKey 또는 화면의 일반 이름을 쓴다. */
  displayName: string;
  /** 제공자 쪽 채널 이름(Slack 봇 채널이면 `general` 같은 이름) — 모르면 null. */
  channelName: string | null;
  /** 지금 그 자리에 보낼 수 있는지. false 면 보낼 때 건너뛴다. */
  connected: boolean;
  /** 「예약 정보 포함」 — 켜면 예약 알림이 카드(손님 이름 · 금액 · 채널 예약 번호)로 간다. */
  includeBookingDetails: boolean;
  subscriptions: ChannelSubscriptionView[];
};
export type ChannelTargetOption = { provider: ChannelProvider; providerRef: string; presetKey: ChannelPresetKey | null; channelName: string | null };
export type ChannelEventOption = { key: string; supportsConditions: boolean; buildingScoped: boolean };
export type ChannelEventGroupView = { group: SettingGroup; events: ChannelEventOption[] };
export type NotificationChannelSettings = {
  channels: NotificationChannelView[];
  availableTargets: ChannelTargetOption[];
  eventGroups: ChannelEventGroupView[];
  bookingSources: ReservationChannel[];
  buildings: Array<{ id: string; key: string; canonicalName: string }>;
  bundles: Array<{ key: ChannelBundle; eventKeys: string[] }>;
  defaultLocale: Locale;
  canManage: boolean;
};

async function sessionWith(capability: Capability): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  if (!hasOrganizationContext(auth.session)) return null;
  if (!auth.session.capabilities.includes(capability)) return null;
  return auth.session;
}

async function sourceFlags(session: AppSession, organizationId: string): Promise<SourceFlags> {
  // guestAi: 넘김(guest_message.ai_handoff)은 채널이 받아야 하는 사건이라 채널 목록에서는 숨기지 않는다.
  return { features: session.enabledFeatures ?? [], selfCheckin: await selfCheckinEnabled(organizationId), guestAi: true };
}

async function logChannel(
  session: AppSession,
  action:
    | "integration.channel_add"
    | "integration.channel_remove"
    | "integration.channel_event_update"
    | "integration.channel_bundle_apply",
  targetLabel: string,
  metadata: Record<string, string | boolean | null>,
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action,
    targetType: "notification_channel",
    targetLabel,
    metadata,
  });
}

/** 그 회사의 채널 한 줄 — 없으면 null(다른 회사 id 는 여기서 걸린다). */
async function ownChannel(organizationId: string, channelId: unknown) {
  if (!isUuid(channelId)) return null;
  const res = await getSupabaseServiceClient()
    .from("notification_channels")
    .select("id, provider, provider_ref, display_name, include_booking_details")
    .eq("organization_id", organizationId)
    .eq("id", channelId)
    .maybeSingle();
  if (res.error) throw new Error(`notification_channel_read_failed:${res.error.code ?? "unknown"}`);
  return res.data ? { ...res.data, label: res.data.display_name ?? res.data.provider_ref } : null; // label = 활동 기록용(화면 이름 아님)
}

export async function loadNotificationChannelSettings(): Promise<
  { ok: true; settings: NotificationChannelSettings } | Forbidden | { ok: false; error: "load_failed" }
> {
  const session = await sessionWith("integrations.read");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const service = getSupabaseServiceClient();
    const [channelsRes, subsRes, slack, org, catalog, flags] = await Promise.all([
      service
        .from("notification_channels")
        .select("id, provider, provider_ref, display_name, include_booking_details, created_at")
        .eq("organization_id", organizationId)
        .order("created_at", { ascending: true }),
      service
        .from("notification_channel_subscriptions")
        .select("channel_id, event_key, building_ids, locale, conditions")
        .eq("organization_id", organizationId),
      readSlackIntegrationStatus(organizationId, false),
      readOrgLocale(service, organizationId),
      getOrgBuildingCatalog(organizationId),
      sourceFlags(session, organizationId),
    ]);
    if (channelsRes.error || subsRes.error) throw new Error("notification_channels_read_failed");

    const slackNames = new Map(slack.targets.map((t) => [t.target, t.channelName]));
    const slackRefs = new Set<string>(["ops_alert", "daily_report"]);
    for (const t of slack.targets) if (isSlackTarget(t.target)) slackRefs.add(t.target);
    for (const w of slack.webhooks) if (isSlackTarget(w.target)) slackRefs.add(w.target);
    const rows = (channelsRes.data ?? []).filter((c) => isChannelProvider(c.provider));
    for (const c of rows) if (c.provider === "slack" && isSlackTarget(c.provider_ref)) slackRefs.add(c.provider_ref);
    const connected = new Map<string, boolean>(
      await Promise.all([...slackRefs].map(async (ref) => [ref, await hasSlackDestination(organizationId, ref, { allowEnv: false })] as const)),
    );

    const subsByChannel = new Map<string, ChannelSubscriptionView[]>();
    for (const s of subsRes.data ?? []) {
      if (!isChannelEligibleEvent(s.event_key)) continue;
      const list = subsByChannel.get(s.channel_id) ?? [];
      list.push({
        eventKey: s.event_key,
        // 지워진 건물 id 는 빼고 보여 준다(보낼 때도 그 id 는 아무 사건과도 맞지 않는다).
        buildingIds: (s.building_ids ?? []).filter((id) => catalog.byId.has(id)),
        scopeLost: (s.building_ids ?? []).length > 0 && !(s.building_ids ?? []).some((id) => catalog.byId.has(id)),
        locale: isChannelLocale(s.locale) ? s.locale : null,
        conditions: parseChannelConditions(s.conditions) ?? {},
      });
      subsByChannel.set(s.channel_id, list);
    }

    const channels: NotificationChannelView[] = rows.map((c) => ({
      id: c.id,
      provider: c.provider as ChannelProvider,
      providerRef: c.provider_ref,
      presetKey: presetKeyOf(c.provider_ref),
      displayName: c.display_name ?? (slackNames.get(c.provider_ref) ? `#${slackNames.get(c.provider_ref)}` : ""),
      channelName: slackNames.get(c.provider_ref) ?? null,
      connected: connected.get(c.provider_ref) ?? false,
      includeBookingDetails: c.include_booking_details === true,
      subscriptions: subsByChannel.get(c.id) ?? [],
    }));
    const registered = new Set(rows.map((c) => `${c.provider}:${c.provider_ref}`));
    const availableTargets: ChannelTargetOption[] = [...slackRefs]
      .filter((ref) => connected.get(ref) && !registered.has(`slack:${ref}`))
      .sort()
      .map((ref) => ({ provider: "slack", providerRef: ref, presetKey: presetKeyOf(ref), channelName: slackNames.get(ref) ?? null }));

    return {
      ok: true,
      settings: {
        channels,
        availableTargets,
        eventGroups: groupChannelEvents((entry) => eventAvailable(entry.key, flags)).map(({ group, events }) => ({
          group,
          events: events.map((e) => ({ key: e.key, supportsConditions: eventSupportsConditions(e.key), buildingScoped: !!e.buildingScoped })),
        })),
        bookingSources: [...RESERVATION_CHANNELS],
        buildings: catalog.list.map((b) => ({ id: b.id, key: b.key, canonicalName: b.canonicalName })),
        bundles: CHANNEL_BUNDLES.map((key) => ({ key, eventKeys: channelBundleEvents(key).filter((k) => eventAvailable(k, flags)) })),
        defaultLocale: org.defaultLocale,
        canManage: session.capabilities.includes("integrations.manage"),
      },
    };
  } catch (error) {
    logFailure("load", error);
    return { ok: false, error: "load_failed" };
  }
}

export async function registerNotificationChannel(input: {
  provider: string;
  providerRef: string;
  displayName?: string;
}): Promise<
  { ok: true; channelId: string } | Forbidden | { ok: false; error: "invalid" | "not_connected" | "exists" | "already_added" | "save_failed" }
> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  const provider = input?.provider;
  const ref = typeof input?.providerRef === "string" ? input.providerRef.trim() : "";
  if (!isChannelProvider(provider) || !CHANNEL_REF_PATTERN.test(ref) || !isSlackTarget(ref)) return { ok: false, error: "invalid" };
  const name = typeof input.displayName === "string" ? input.displayName.trim() : "";
  if (name.length > MAX_DISPLAY_NAME) return { ok: false, error: "invalid" };
  try {
    if (!(await hasSlackDestination(organizationId, ref, { allowEnv: false }))) return { ok: false, error: "not_connected" };

    // 이름을 안 주면 DB 가 그 자리의 Slack 채널 이름으로 채운다(notification_channels_bind_slot). 바깥 채널 id 도 거기서 따라온다.
    const res = await getSupabaseServiceClient()
      .from("notification_channels")
      .insert({ organization_id: organizationId, provider, provider_ref: ref, display_name: name || null })
      .select("id, display_name")
      .single();
    if (res.error) {
      if (res.error.code !== "23505") {
        console.error("[notification-channels] register failed", { code: res.error.code });
        return { ok: false, error: "save_failed" };
      }
      // 유니크 둘: 같은 자리(exists) · 같은 바깥 채널(already_added — 자리 이름이 달라도 같은 Slack 채널).
      return { ok: false, error: res.error.message?.includes(EXTERNAL_KEY) ? "already_added" : "exists" };
    }
    await logChannel(session, "integration.channel_add", res.data.display_name || name || ref, { provider, target: ref });
    return { ok: true, channelId: res.data.id };
  } catch (error) {
    logFailure("register", error);
    return { ok: false, error: "save_failed" };
  }
}

/** 자리 줄을 지워도 되는가 — 「채널 추가」가 만든 자리이고, 자동화 받는 곳이 그 키를 쓰지 않을 때만. */
async function slotFree(organizationId: string, ref: string): Promise<boolean> {
  if (!isSlackChannelSlot(ref)) return false;
  const used = await getSupabaseServiceClient()
    .from("automation_destinations")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("channel_key", ref.slice("automation.".length).toUpperCase())
    .limit(1);
  if (used.error) throw new Error(`automation_destinations_read_failed:${used.error.code ?? "unknown"}`);
  return (used.data ?? []).length === 0;
}

async function deleteSlot(organizationId: string, ref: string): Promise<{ removed: boolean } | null> {
  const res = await getSupabaseServiceClient()
    .from("organization_slack_targets")
    .delete()
    .eq("organization_id", organizationId)
    .eq("target", ref)
    .select("target");
  if (res.error) {
    console.error("[notification-channels] slot delete failed", { code: res.error.code });
    return null;
  }
  return { removed: (res.data ?? []).length > 0 };
}

export async function removeNotificationChannel(channelId: string): Promise<{ ok: true } | Forbidden | { ok: false; error: "not_found" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, channelId);
    if (!channel) return { ok: false, error: "not_found" };
    const res = await getSupabaseServiceClient()
      .from("notification_channels")
      .delete()
      .eq("organization_id", organizationId)
      .eq("id", channel.id);
    if (res.error) {
      console.error("[notification-channels] remove failed", { code: res.error.code });
      return { ok: false, error: "save_failed" };
    }
    await logChannel(session, "integration.channel_remove", channel.label, { provider: channel.provider, target: channel.provider_ref });
    // 채널은 지워졌다 — 그 채널만 쓰던 자리가 남지 않게 치운다. 여기서 실패해도 지우기는 끝난 것이다(자리는 다음 「채널 추가」가 다시 쓴다).
    try {
      if (await slotFree(organizationId, channel.provider_ref)) await deleteSlot(organizationId, channel.provider_ref);
    } catch (error) {
      logFailure("remove slot cleanup", error);
    }
    return { ok: true };
  } catch (error) {
    logFailure("remove", error);
    return { ok: false, error: "save_failed" };
  }
}

/**
 * 「예약 정보 포함」 켜고 끄기 — 켜면 그 채널로 가는 예약 알림이 카드(손님 이름 · 금액 · 채널 예약 번호)로 간다.
 * 손님 정보가 채널에 나가는 설정이라 누가 언제 바꿨는지 활동 로그에 남긴다. 이미 같은 값이면 쓰지 않는다.
 */
export async function setNotificationChannelIncludeBooking(
  channelId: string,
  value: boolean,
): Promise<{ ok: true } | { ok: false; error: "forbidden" | "not_found" | "failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (typeof value !== "boolean") return { ok: false, error: "failed" };
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, channelId);
    if (!channel) return { ok: false, error: "not_found" };
    if (channel.include_booking_details === value) return { ok: true };
    const res = await getSupabaseServiceClient()
      .from("notification_channels")
      .update({ include_booking_details: value })
      .eq("organization_id", organizationId)
      .eq("id", channel.id)
      .select("id");
    if (res.error) {
      console.error("[notification-channels] booking details save failed", { code: res.error.code });
      return { ok: false, error: "failed" };
    }
    if ((res.data?.length ?? 0) === 0) return { ok: false, error: "not_found" };
    // 활동 종류는 등록된 「알림 채널 설정 바꿈」 묶음을 쓰고, 무엇을 바꿨는지는 setting 으로 가른다.
    await logChannel(session, "integration.channel_event_update", channel.label, {
      provider: channel.provider,
      target: channel.provider_ref,
      setting: "include_booking_details",
      enabled: value,
    });
    return { ok: true };
  } catch (error) {
    logFailure("booking details", error);
    return { ok: false, error: "failed" };
  }
}

/**
 * 「채널 추가」를 하다 그만둘 때 — 채널을 고르면서 만든 자리(automation.ch_<id>)를 지운다.
 * 알림 채널로 이미 올린 자리(= 알림 설정이 걸려 있을 수 있다)와 자동화 받는 곳이 쓰는 자리는 절대 지우지 않는다(in_use).
 */
export async function discardChannelSlot(
  providerRef: string,
): Promise<{ ok: true; removed: boolean } | Forbidden | { ok: false; error: "invalid" | "in_use" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  const ref = typeof providerRef === "string" ? providerRef.trim() : "";
  if (!isSlackChannelSlot(ref)) return { ok: false, error: "invalid" };
  try {
    const channel = await getSupabaseServiceClient()
      .from("notification_channels")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("provider", "slack")
      .eq("provider_ref", ref)
      .limit(1);
    if (channel.error) throw new Error(`notification_channel_read_failed:${channel.error.code ?? "unknown"}`);
    if ((channel.data ?? []).length > 0 || !(await slotFree(organizationId, ref))) return { ok: false, error: "in_use" };
    const deleted = await deleteSlot(organizationId, ref);
    return deleted ? { ok: true, removed: deleted.removed } : { ok: false, error: "save_failed" };
  } catch (error) {
    logFailure("discard slot", error);
    return { ok: false, error: "save_failed" };
  }
}

type EventFail = { ok: false; error: "not_found" | "invalid_event" | "save_failed" };

/** 채널에 걸 수 있고 이 회사가 쓰는 기능의 사건인지. */
async function usableEvent(session: AppSession, organizationId: string, eventKey: unknown): Promise<boolean> {
  if (typeof eventKey !== "string" || !isChannelEligibleEvent(eventKey)) return false;
  return eventAvailable(eventKey, await sourceFlags(session, organizationId));
}

export async function setChannelEvent(input: {
  channelId: string;
  eventKey: string;
  enabled: boolean;
}): Promise<{ ok: true } | Forbidden | EventFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, input?.channelId);
    if (!channel) return { ok: false, error: "not_found" };
    const service = getSupabaseServiceClient();
    if (input.enabled === false) {
      // 끄기는 목록에 있는 사건이면 된다 — 기능을 끈 뒤에도 걸려 있던 사건을 끌 수 있어야 한다.
      if (typeof input.eventKey !== "string" || !catalogEntry(input.eventKey)) return { ok: false, error: "invalid_event" };
      const res = await service
        .from("notification_channel_subscriptions")
        .delete()
        .eq("organization_id", organizationId)
        .eq("channel_id", channel.id)
        .eq("event_key", input.eventKey)
        .select("id");
      if (res.error) return { ok: false, error: "save_failed" };
      if ((res.data ?? []).length === 0) return { ok: true };
    } else {
      if (!(await usableEvent(session, organizationId, input.eventKey))) return { ok: false, error: "invalid_event" };
      const res = await service
        .from("notification_channel_subscriptions")
        .upsert(
          { organization_id: organizationId, channel_id: channel.id, event_key: input.eventKey },
          { onConflict: "organization_id,channel_id,event_key", ignoreDuplicates: true },
        );
      if (res.error) return { ok: false, error: "save_failed" };
    }
    await logChannel(session, "integration.channel_event_update", channel.label, {
      target: channel.provider_ref,
      event: input.eventKey,
      enabled: input.enabled !== false,
    });
    return { ok: true };
  } catch (error) {
    logFailure("set event", error);
    return { ok: false, error: "save_failed" };
  }
}

export async function saveChannelEventOptions(input: {
  channelId: string;
  eventKey: string;
  buildingIds: string[];
  locale: string | null;
  conditions: unknown;
}): Promise<
  | { ok: true }
  | Forbidden
  | EventFail
  | { ok: false; error: "invalid_buildings" | "invalid_locale" | "invalid_conditions" | "not_enabled" }
> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, input?.channelId);
    if (!channel) return { ok: false, error: "not_found" };
    if (!(await usableEvent(session, organizationId, input.eventKey))) return { ok: false, error: "invalid_event" };
    const entry = catalogEntry(input.eventKey);

    if (input.locale !== null && !isChannelLocale(input.locale)) return { ok: false, error: "invalid_locale" };
    const conditions = validateChannelConditions(input.conditions);
    if (!conditions || (hasChannelConditions(conditions) && !eventSupportsConditions(input.eventKey))) {
      return { ok: false, error: "invalid_conditions" };
    }
    const ids = Array.isArray(input.buildingIds) ? [...new Set(input.buildingIds)] : null;
    if (!ids || ids.length > MAX_SUBSCRIPTION_BUILDINGS || !ids.every((id) => isUuid(id))) {
      return { ok: false, error: "invalid_buildings" };
    }
    if (ids.length > 0) {
      if (!entry?.buildingScoped) return { ok: false, error: "invalid_buildings" };
      // 다른 회사 건물 id 를 섞어 넣지 못하게 — 이 회사 건물만.
      const catalog = await getOrgBuildingCatalog(organizationId);
      if (!ids.every((id) => catalog.byId.has(id))) return { ok: false, error: "invalid_buildings" };
    }

    const res = await getSupabaseServiceClient()
      .from("notification_channel_subscriptions")
      .update({ building_ids: ids, locale: input.locale, conditions, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("channel_id", channel.id)
      .eq("event_key", input.eventKey)
      .select("id");
    if (res.error) return { ok: false, error: "save_failed" };
    if ((res.data ?? []).length === 0) return { ok: false, error: "not_enabled" };
    await logChannel(session, "integration.channel_event_update", channel.label, {
      target: channel.provider_ref,
      event: input.eventKey,
      enabled: true,
    });
    return { ok: true };
  } catch (error) {
    logFailure("save event options", error);
    return { ok: false, error: "save_failed" };
  }
}

type OptionFail = { ok: false; error: "not_found" | "invalid_buildings" | "invalid_locale" | "save_failed" };

/** 건물 범위 · 언어 값 검사 — 이 회사 건물만(다른 회사 건물 id 를 섞어 넣지 못하게. DB 함수도 같은 검사를 한다). */
async function checkedOptions(
  organizationId: string,
  options: { buildingIds: unknown; locale: unknown } | null | undefined,
): Promise<{ ok: true; ids: string[]; locale: Locale | null } | { ok: false; error: "invalid_buildings" | "invalid_locale" }> {
  const locale = options?.locale ?? null;
  if (locale !== null && !isChannelLocale(locale)) return { ok: false, error: "invalid_locale" };
  const raw = options?.buildingIds;
  const ids = Array.isArray(raw) ? [...new Set(raw as unknown[])] : null;
  if (!ids || ids.length > MAX_SUBSCRIPTION_BUILDINGS || !ids.every((id) => isUuid(id))) return { ok: false, error: "invalid_buildings" };
  if (ids.length > 0) {
    const catalog = await getOrgBuildingCatalog(organizationId);
    if (!ids.every((id) => catalog.byId.has(id as string))) return { ok: false, error: "invalid_buildings" };
  }
  return { ok: true, ids: ids as string[], locale };
}

/** DB 함수(202701220104)의 오류 → 화면 코드. P0002 = 그 회사에 없는 채널, 22023 = 그 회사 것이 아닌 건물. */
function rpcFailure(scope: string, error: { code?: string | null }): OptionFail {
  if (error.code === "P0002") return { ok: false, error: "not_found" };
  if (error.code === "22023") return { ok: false, error: "invalid_buildings" };
  console.error(`[notification-channels] ${scope} failed`, { code: error.code ?? "unknown" });
  return { ok: false, error: "save_failed" };
}

/**
 * 사건 하나를 켜면서 채널의 건물 범위 · 언어를 같이 넣는다 — DB 함수 하나(트랜잭션 하나)라, 실패하면 구독 줄이 생기지 않는다
 * (켜기 → 범위 고치기 두 번으로 나누면 둘째가 실패했을 때 전체 건물 · 회사 언어로 켜진 채 남는다).
 * 건물 범위는 건물이 있는 사건에만 들어가고 나머지는 전체. 이미 켜져 있었으면 created:false(조건은 그대로).
 */
export async function enableChannelEvent(input: {
  channelId: string;
  eventKey: string;
  buildingIds: string[];
  locale: string | null;
}): Promise<{ ok: true; created: boolean } | Forbidden | EventFail | OptionFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, input?.channelId);
    if (!channel) return { ok: false, error: "not_found" };
    if (!(await usableEvent(session, organizationId, input.eventKey))) return { ok: false, error: "invalid_event" };
    const options = await checkedOptions(organizationId, input);
    if (!options.ok) return options;

    const res = await getSupabaseServiceClient().rpc("notification_channel_enable_event", {
      p_organization_id: organizationId,
      p_channel_id: channel.id,
      p_event_key: input.eventKey,
      p_building_ids: catalogEntry(input.eventKey)?.buildingScoped ? options.ids : [],
      p_locale: options.locale,
    });
    if (res.error) return rpcFailure("enable event", res.error);
    await logChannel(session, "integration.channel_event_update", channel.label, {
      target: channel.provider_ref,
      event: input.eventKey,
      enabled: true,
    });
    return { ok: true, created: res.data === true };
  } catch (error) {
    logFailure("enable event", error);
    return { ok: false, error: "save_failed" };
  }
}

/**
 * 채널 한 곳의 건물 범위 · 언어를 한 번에 저장한다 — 화면은 채널마다 고르지만 값은 구독 줄마다 있어서, 그 채널의 구독 전부를
 * **DB 함수 하나(트랜잭션 하나)**로 고친다(전부 바뀌거나 하나도 안 바뀐다). 건물 범위는 건물이 있는 사건에만 넣고 나머지는
 * 전체(빈 배열), 언어는 모든 구독에. 조건(`conditions`)은 건드리지 않는다. 구독이 없으면 `updated: 0`.
 */
export async function saveChannelOptions(
  channelId: string,
  options: { buildingIds: string[]; locale: string | null },
): Promise<{ ok: true; updated: number } | Forbidden | OptionFail> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, channelId);
    if (!channel) return { ok: false, error: "not_found" };
    const checked = await checkedOptions(organizationId, options);
    if (!checked.ok) return checked;

    const res = await getSupabaseServiceClient().rpc("notification_channel_save_options", {
      p_organization_id: organizationId,
      p_channel_id: channel.id,
      p_building_ids: checked.ids,
      p_scoped_event_keys: channelEligibleEntries()
        .filter((entry) => entry.buildingScoped)
        .map((entry) => entry.key),
      p_locale: checked.locale,
    });
    if (res.error) return rpcFailure("save options", res.error);
    const updated = typeof res.data === "number" ? res.data : 0;
    if (updated > 0) {
      await logChannel(session, "integration.channel_event_update", channel.label, {
        target: channel.provider_ref,
        options: true,
        events: String(updated),
      });
    }
    return { ok: true, updated };
  } catch (error) {
    logFailure("save options", error);
    return { ok: false, error: "save_failed" };
  }
}

export async function applyChannelBundle(input: {
  channelId: string;
  bundle: string;
}): Promise<{ ok: true; added: number } | Forbidden | { ok: false; error: "not_found" | "invalid_bundle" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const organizationId = session.organization.id;
  try {
    const channel = await ownChannel(organizationId, input?.channelId);
    if (!channel) return { ok: false, error: "not_found" };
    if (!isChannelBundle(input.bundle)) return { ok: false, error: "invalid_bundle" };
    const flags = await sourceFlags(session, organizationId);
    const eventKeys = channelBundleEvents(input.bundle).filter((key) => eventAvailable(key, flags));
    if (eventKeys.length === 0) return { ok: true, added: 0 };
    const res = await getSupabaseServiceClient()
      .from("notification_channel_subscriptions")
      .upsert(
        eventKeys.map((event_key) => ({ organization_id: organizationId, channel_id: channel.id, event_key })),
        { onConflict: "organization_id,channel_id,event_key", ignoreDuplicates: true },
      )
      .select("id");
    if (res.error) return { ok: false, error: "save_failed" };
    await logChannel(session, "integration.channel_bundle_apply", channel.label, { target: channel.provider_ref, bundle: input.bundle });
    return { ok: true, added: res.data?.length ?? 0 };
  } catch (error) {
    logFailure("apply bundle", error);
    return { ok: false, error: "save_failed" };
  }
}
