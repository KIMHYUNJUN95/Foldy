/**
 * 유라 연결 · 자동화 보기(Y5-9a) — 문서 51c 「Y5-9a 에서 정한 세부」.
 *
 * 1. **읽기만 하고 바깥을 부르지 않는다.** 저장된 자료만 본다 — Beds24 · Slack · 웹훅 주소로 요청이 나가는 본체는 쓰지 않는다.
 * 2. **비밀값을 풀지 않는다.** 봇 토큰 · 웹훅 비밀값은 「저장돼 있는가」 만 보고, 주소 · 끝 4자리 · 계정 번호는 고르지 않는다. 오류 코드는 아는 종류만 넘긴다.
 * 3. **본체가 삼키는 읽기 실패는 던진다** — 「연결 안 됨」 「실패 0건」 「꺼짐」 으로 둔갑하지 않게(`watched-client.ts` · 확인 읽기).
 * 4. 자료를 읽기 전에 권한을 DB 에서 다시 본다.
 */
import "server-only";

import { automationReceiverName, channelDisplayName, channelDisplayTone } from "@/components/integrations/display-rules";
import { listedWebhooks, webhookDisplayName, webhookFailureOf } from "@/components/integrations/webhook-display";
import { checkReservationGate, loadDestinations, loadJobs } from "@/lib/automation/data";
import { AUTOMATION_JOB_KEYS, isAutomationJobKey, type AutomationJobKey } from "@/lib/automation/jobs";
import { nextScheduledSend } from "@/lib/automation/schedule";
import { getBeds24CreditDetail } from "@/lib/beds24/credit-usage-read";
import { beds24CreditRangeStart } from "@/lib/beds24/credit-usage-model";
import { BEDS24_SECRET_PURPOSES } from "@/lib/beds24/integration-rules";
import { readBeds24Connections, signalAfterSecret } from "@/lib/beds24/integration-status";
import { resolveBeds24OrganizationScope } from "@/lib/beds24/sync-targets-server";
import { buildingDisplayName } from "@/lib/buildings/catalog-model";
import { CheckinNotReadyError, checkinDb, throwOnCheckinError } from "@/lib/checkin/server";
import { getDictionary } from "@/lib/i18n";
import { channelNameCopy } from "@/lib/integrations/channel-view";
import { beds24Tone, slackTargetTone, slackWorkspaceTone } from "@/lib/integrations/status-rules";
import { groupChannelEvents, hasChannelConditions } from "@/lib/notification-channels/model";
import { CHANNEL_SUBSCRIPTION_COLUMNS, channelSubscriptionViews } from "@/lib/notification-channels/subscription-view";
import { WEBHOOK_PROVIDER } from "@/lib/notification-channels/webhook-payload";
import { eventAvailable } from "@/lib/notifications/settings-model";
import { notificationSettingsCopy } from "@/lib/notifications/terms";
import { isSlackTarget } from "@/lib/org-integration-rules";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { SLACK_BOT_TOKEN_PURPOSE } from "@/lib/slack/destination";
import { readSlackIntegrationStatus, type SlackIntegrationStatusView } from "@/lib/slack/integration";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedDayEndExclusive, zonedDayStart, zonedToday } from "@/lib/zoned-date";
import type { Database, Tables } from "@/types/database";
import type { YuraAutomationRun, YuraChannelState, YuraConnectionsLoaders, YuraLinkState, YuraNotificationChannels, YuraRunResult, YuraUsageRange, YuraWebhookStatus } from "../tools/connections-types";
import { domainOnly } from "./connection-names";
import { checkedCatalog, connectionNames, liveSession, NO_PERMISSION, partOf, problemOf, reasonKind, timeIn } from "./connections-shared";
import { everyRow, labels } from "./people-admin-loaders";
import { watchedClient } from "./watched-client";

export const AUTOMATION_RUNS_SHOWN = 20;
export const AUTOMATION_DEFAULT_DAYS = 7;
/** 이만큼 지난 「보내는 중」 줄은 멈춘 발송이다(실행기가 다시 볼 때 `interrupted` 로 고친다). */
const SENDING_STALE_MS = 5 * 60_000;
const FAILED_READ_MAX = 1000;
const WEBHOOK_SLOT = "slack.webhook.";
/** 보내는 쪽(`destination.ts`)이 쓰지 않는 자리 상태. */
const DEAD_TARGETS: ReadonlySet<string> = new Set(["archived", "channel_not_found", "not_in_channel"]);

const failed = (what: string) => new Error(`yura_connection_${what}_failed`);
function rowsOf<T>(result: { data: unknown; error: unknown }, what: string): T[] {
  if (result.error) throw failed(what);
  return (result.data ?? []) as T[];
}
const gate = (session: AppSession, key: "integrations.read" | "ops_admin.access") => liveSession(session, key, true);
const orgOf = (session: AppSession) => readOrgLocale(getSupabaseServiceClient(), session.organization.id);

/** 저장된 비밀값의 이름과 때만 — 값도 끝자리도 읽지 않는다. */
async function secretSlots(organizationId: string): Promise<Map<string, string | null>> {
  const rows = await everyRow<Pick<Tables<"organization_secret_refs">, "purpose" | "updated_at">>(
    (from, to) => getSupabaseServiceClient().from("organization_secret_refs").select("purpose, updated_at", { count: "exact" }).eq("organization_id", organizationId).order("purpose").range(from, to),
    "connection_secrets",
  );
  return new Map(rows.map((row) => [row.purpose, row.updated_at]));
}
/** 메신저 상태 — 본체는 웹훅 자리 읽기 실패를 「없음」 으로 삼킨다. */
async function messengerStatus(organizationId: string, slots: ReadonlyMap<string, string | null>): Promise<SlackIntegrationStatusView> {
  const view = await readSlackIntegrationStatus(organizationId, false);
  const seen = new Set(view.webhooks.map((hook) => hook.target));
  for (const purpose of slots.keys()) {
    const target = purpose.startsWith(WEBHOOK_SLOT) ? purpose.slice(WEBHOOK_SLOT.length) : null;
    if (target && isSlackTarget(target) && !seen.has(target)) throw failed("webhook_slots");
  }
  return view;
}
/** 그 자리로 실제로 보낼 수 있나 — 보내는 쪽과 같은 조건을 비밀값을 풀지 않고 본다. */
function canDeliver(view: SlackIntegrationStatusView, slots: ReadonlyMap<string, string | null>, ref: string): boolean {
  const target = view.targets.find((row) => row.target === ref);
  const bot = view.connection?.status === "connected" && view.connection.method === "oauth" && slots.has(SLACK_BOT_TOKEN_PURPOSE);
  return Boolean(bot && target?.enabled && target.channelId && !DEAD_TARGETS.has(target.status)) || slots.has(`${WEBHOOK_SLOT}${ref}`);
}

/** 셀프 체크인을 쓰는 회사인가 — 이 환경에 셀프 체크인이 없으면(스키마 · 표 없음) 쓰지 않는 것이다. `head` 읽기는 오류 코드가 오지 않아 쓰지 않는다. */
async function usesSelfCheckin(organizationId: string): Promise<boolean> {
  const { data, error } = await checkinDb().from("property_settings").select("property_key").eq("organization_id", organizationId).limit(1);
  try {
    throwOnCheckinError(error, "yura_connection_self_checkin");
  } catch (reason) {
    if (reason instanceof CheckinNotReadyError) return false;
    throw reason;
  }
  return (data ?? []).length > 0;
}
/** 이 회사의 예약 연결 줄이 다시 연결해야 하는 상태인가(화면의 「다시 연결」 과 같은 판정). 줄이 없으면 null. */
async function bookingLinkBroken(organizationId: string): Promise<boolean | null> {
  const link = (await readBeds24Connections(organizationId)).find((item) => item.purpose === "reservations");
  return link ? link.status !== "connected" : null;
}
/**
 * 예약 연결을 쓸 수 없는 까닭 — 끊긴 연결과 설정이 빠진 플랫폼 연결은 「없음」 이 아니다. 세 도구가 같은 말을 한다.
 * 고르기 본체의 까닭은 첫 번째 것뿐이라(플랫폼 설정 까닭이 앞설 수 있다) 이 회사의 연결 줄을 먼저 본다.
 */
const missingLink = (scope: { kind: "none"; reason: string }, broken: boolean | null) => (broken !== null || scope.reason === "missing_env" ? ("reconnect" as const) : ("not_connected" as const));

const linkState = (tone: string): YuraLinkState => (tone === "off" ? "off" : tone === "reconnect" ? "reconnect" : "connected");

/** 줄 타입은 DB 타입에서 뽑는다 — 손으로 적으면 null 이 올 수 있는 칸을 놓친다. */
type ChannelRow = Pick<Tables<"notification_channels">, "created_at" | "display_name" | "id" | "include_booking_details" | "provider" | "provider_ref">;
type HookRow = Pick<Tables<"notification_webhooks">, "channel_id" | "failing_since" | "last_success_at" | "paused_at" | "paused_reason" | "service" | "url_host"> & { status: "active" | "draft" | "paused" | "paused_auto" };
type FailureRow = Pick<Tables<"notification_webhook_deliveries">, "channel_id" | "last_error" | "last_response_code">;
type StatRow = Database["public"]["Functions"]["notification_webhook_recent_stats"]["Returns"][number];
const channelRows = (organizationId: string) =>
  everyRow<ChannelRow>(
    (from, to) =>
      getSupabaseServiceClient().from("notification_channels").select("id, provider, provider_ref, display_name, include_booking_details, created_at", { count: "exact" }).eq("organization_id", organizationId).order("created_at").order("id").range(from, to),
    "connection_channels",
  );
const hookRows = (organizationId: string) =>
  everyRow<HookRow>(
    (from, to) =>
      getSupabaseServiceClient()
        .from("notification_webhooks")
        .select("channel_id, status, url_host, service, paused_reason, paused_at, last_success_at, failing_since", { count: "exact" })
        .eq("organization_id", organizationId)
        .order("channel_id")
        .range(from, to),
    "connection_webhooks",
  );
const hookName = (channel: ChannelRow | undefined, hook: HookRow) => webhookDisplayName({ displayName: channel?.display_name ?? "", urlHost: domainOnly(hook.url_host) }, "webhook");
const hookService = (hook: HookRow) => (hook.service === "zapier" || hook.service === "make" ? hook.service : "webhook");

type RunRow = Pick<Tables<"automation_runs">, "channel_key" | "created_at" | "id" | "job_key" | "locale" | "reason" | "status" | "target_date" | "trigger">;
/** 실행 줄 하나 → 결과와 까닭 종류. 보내는 중은 실패로 저장돼 있다. */
function runOutcome(row: RunRow, now: number): { reason: string | null; result: YuraRunResult } {
  if (row.status === "sent") return { reason: null, result: "sent" };
  if (row.reason === "sending") return now - Date.parse(row.created_at) < SENDING_STALE_MS ? { reason: null, result: "in_progress" } : { reason: "interrupted", result: "failed" };
  return { reason: reasonKind(row.reason), result: row.status === "skipped" ? "skipped" : "failed" };
}

const USAGE_RANGE = { last_7_days: "7d", last_hour: "1h", now: "5m", today: "today" } as const satisfies Record<YuraUsageRange, string>;

/** 웹훅마다 7일 발송 결과 — 합계는 화면이 쓰는 함수, 까닭 종류는 실패 줄에서 센다. */
export async function readWebhookDeliveryStatus(asked: AppSession): Promise<YuraWebhookStatus> {
  const session = await gate(asked, "integrations.read");
  if (!session) return NO_PERMISSION;
  const db = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const org = await orgOf(session);
  const tz = org.timezone;
  const to = zonedToday(tz);
  const from = ymdShift(to, -6);
  const [channels, allHooks, stats, failures, retrying, today] = await Promise.all([
    channelRows(organizationId),
    hookRows(organizationId),
    db.rpc("notification_webhook_recent_stats", { p_organization_id: organizationId }),
    db
      .from("notification_webhook_deliveries")
      .select("channel_id, last_error, last_response_code")
      .eq("organization_id", organizationId)
      .eq("status", "failed")
      .neq("event_key", "webhook.test")
      .gte("created_at", zonedDayStart(from, tz))
      .order("created_at", { ascending: false })
      .limit(FAILED_READ_MAX),
    everyRow<Pick<Tables<"notification_webhook_deliveries">, "channel_id" | "id">>(
      (start, end) => db.from("notification_webhook_deliveries").select("id, channel_id", { count: "exact" }).eq("organization_id", organizationId).eq("status", "retry_wait").neq("event_key", "webhook.test").order("id").range(start, end),
      "connection_retries",
    ),
    db.from("notification_webhook_daily_counts").select("rejected_count").eq("organization_id", organizationId).eq("local_day", to).maybeSingle(),
  ]);
  if (today.error) throw failed("daily_counts");
  const statOf = new Map(rowsOf<StatRow>(stats, "stats").map((row) => [row.channel_id, row]));
  const failureRows = rowsOf<FailureRow>(failures, "deliveries");
  const kindOf = (code: number | null, error: string | null) => {
    const failure = webhookFailureOf({ errorCode: error, responseCode: code });
    return failure.kind === "response" ? `http_${failure.code}` : failure.key;
  };
  const channelOf = new Map(channels.map((channel) => [channel.id, channel]));
  const hooks = listedWebhooks(allHooks);
  const clean = await connectionNames(session, hooks.map((hook) => hookName(channelOf.get(hook.channel_id), hook)));
  const webhooks = hooks.map((hook, index) => {
    // 함수는 웹훅마다 한 줄을 준다 — 없으면 0건이 아니라 읽지 못한 것이다.
    const stat = statOf.get(hook.channel_id);
    if (!stat) throw failed("stats_row");
    const failureKinds: Record<string, number> = {};
    let counted = 0;
    for (const row of failureRows) {
      // 멈춘 동안 보내지 않은 줄은 화면도 실패로 세지 않는다.
      if (row.channel_id !== hook.channel_id || row.last_error === "webhook_paused" || row.last_error === "webhook_draft") continue;
      const kind = kindOf(row.last_response_code, row.last_error);
      failureKinds[kind] = (failureKinds[kind] ?? 0) + 1;
      counted += 1;
    }
    return {
      failingSince: timeIn(hook.failing_since, tz),
      host: domainOnly(hook.url_host),
      last7Days: { failed: Number(stat.failed_7d), failureKinds, failureKindsCapped: counted < Number(stat.failed_7d), total: Number(stat.total_7d), waitingRetry: retrying.filter((row) => row.channel_id === hook.channel_id).length },
      lastFailure: stat.last_failure_at
        ? { at: timeIn(stat.last_failure_at, tz)!, kind: kindOf(stat.last_failure_code, stat.last_failure_error), solved: hook.last_success_at !== null && Date.parse(hook.last_success_at) > Date.parse(stat.last_failure_at) }
        : null,
      lastSuccessAt: timeIn(hook.last_success_at, tz),
      name: clean[index]!,
      pausedAt: hook.status === "active" ? null : timeIn(hook.paused_at, tz),
      pausedReason: hook.status === "active" ? null : hook.paused_reason === "gone_410" ? ("address_gone" as const) : hook.paused_reason === "failing_3d" ? ("failing_3_days" as const) : hook.status === "paused" ? ("by_person" as const) : null,
      state: hook.status === "active" ? ("on" as const) : (hook.status as "paused" | "paused_auto"),
    };
  });
  return { from, ok: true, rejectedToday: today.data?.rejected_count ?? 0, timeZone: tz, to, webhooks };
}

export const connectionsLoaders: YuraConnectionsLoaders = {
  async integrationStatus(asked) {
    const session = await gate(asked, "integrations.read");
    if (!session) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const [org, connections, slots, scope, settings] = await Promise.all([
      orgOf(session),
      readBeds24Connections(organizationId),
      secretSlots(organizationId),
      resolveBeds24OrganizationScope(db, organizationId),
      db.from("organization_settings").select("guest_messages_fallback_to_primary").eq("organization_id", organizationId).maybeSingle(),
    ]);
    if (settings.error) throw failed("settings");
    const tz = org.timezone;
    const messengers = await partOf("messengers", async () => {
      const messenger = await messengerStatus(organizationId, slots);
      if (!messenger.connection) return [];
      const [team] = await connectionNames(session, [messenger.connection.teamName]);
      return [
        {
          connectedAt: timeIn(messenger.connection.connectedAt, tz),
          lastProblem: problemOf(messenger.connection, tz),
          lastSuccessAt: timeIn(messenger.connection.lastSuccessAt, tz),
          missingPermissions: messenger.connection.missingScopes.length,
          name: team ?? "",
          service: "slack",
          state: linkState(slackWorkspaceTone(messenger)),
        },
      ];
    });
    // 플랫폼이 준비한 연결을 쓰는 회사인데 그 설정이 빠졌다 — 예약이 들어오지 않는다.
    const platformBroken = scope.kind === "none" && scope.reason === "missing_env";
    const booking = connections.find((link) => link.purpose === "reservations") ?? null;
    const secretAt = slots.get(BEDS24_SECRET_PURPOSES.webhook);
    return {
      booking: {
        guestMessagesUseBookingLink: settings.data?.guest_messages_fallback_to_primary === true,
        links: connections.map((link) => ({
          connectedAt: timeIn(link.connectedAt, tz),
          lastProblem: problemOf(link, tz),
          lastSuccessAt: timeIn(link.lastSuccessAt, tz),
          state: link.status === "connected" ? "connected" : "reconnect",
          use: link.purpose,
        })),
        liveUpdates: booking
          ? { lastSignalAt: secretAt === undefined ? null : timeIn(signalAfterSecret(booking.lastWebhookAt, secretAt), tz), setUp: secretAt !== undefined }
          : null,
        runsOnPlatformLink: scope.kind === "env" || platformBroken,
        state: platformBroken ? "reconnect" : linkState(beds24Tone(connections)),
      },
      messengers,
      ok: true,
      timeZone: tz,
    };
  },

  async notificationChannels(asked) {
    const session = await gate(asked, "integrations.read");
    if (!session) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const locale = session.user.preferredLanguage;
    const [org, slots, channels, hooks, subscriptions, catalog, selfCheckin] = await Promise.all([
      orgOf(session),
      secretSlots(organizationId),
      channelRows(organizationId),
      hookRows(organizationId),
      everyRow<Parameters<typeof channelSubscriptionViews>[0][number]>(
        (from, to) => db.from("notification_channel_subscriptions").select(CHANNEL_SUBSCRIPTION_COLUMNS, { count: "exact" }).eq("organization_id", organizationId).order("channel_id").order("event_key").range(from, to),
        "connection_subscriptions",
      ),
      checkedCatalog(organizationId),
      usesSelfCheckin(organizationId),
    ]);
    const messenger = await messengerStatus(organizationId, slots);
    const tz = org.timezone;
    const dictionary = getDictionary(locale);
    const copy = notificationSettingsCopy(dictionary, locale);
    const names = channelNameCopy(dictionary.integrations);
    const flags = { features: session.enabledFeatures ?? [], guestAi: true, selfCheckin };
    const listed = groupChannelEvents((entry) => eventAvailable(entry.key, flags)).flatMap((group) => group.events.map((event) => event.key));
    const titleOf = (key: string) => {
      const title = (copy.events as Record<string, unknown>)[key] ?? (copy.b4.events as Record<string, unknown>)[key];
      return typeof title === "string" && title ? title : dictionary.integrations.channels.eventUnnamed;
    };
    const views = channelSubscriptionViews(subscriptions, (id) => catalog.byId.has(id));
    const buildingIds = [...new Set([...views.values()].flat().flatMap((view) => view.buildingIds))];
    const buildingLabels = await labels(session, buildingIds.map((id) => buildingDisplayName(catalog.byId.get(id)!, locale)));
    const buildingOf = new Map(buildingIds.map((id, index) => [id, buildingLabels[index]!]));
    const hookOf = new Map(hooks.map((hook) => [hook.channel_id, hook]));

    type Channel = Extract<YuraNotificationChannels, { ok: true }>["channels"][number];
    const shown: Channel[] = [];
    let unfinished = 0;
    for (const channel of channels) {
      const base = {
        bookingDetails: channel.include_booking_details === true,
        events: listed.flatMap((key) =>
          (views.get(channel.id) ?? [])
            .filter((view) => view.eventKey === key)
            .map((view) => ({
              buildings: view.scopeLost ? ("none_left" as const) : view.buildingIds.length === 0 ? ("all" as const) : view.buildingIds.map((id) => buildingOf.get(id)!),
              language: view.locale ?? org.defaultLocale,
              onlyWhen: hasChannelConditions(view.conditions) ? view.conditions : null,
              title: titleOf(key),
            })),
        ),
        lastProblem: null,
        lastSentAt: null,
      };
      if (channel.provider === WEBHOOK_PROVIDER) {
        const hook = hookOf.get(channel.id);
        if (!hook) throw failed("webhook_row");
        if (hook.status === "draft") {
          unfinished += 1;
          continue;
        }
        shown.push({ ...base, lastSentAt: timeIn(hook.last_success_at, tz), name: hookName(channel, hook), service: hookService(hook), state: hook.status === "active" ? "on" : hook.status });
        continue;
      }
      if (channel.provider !== "slack") {
        shown.push({ ...base, name: channel.display_name?.trim() || channel.provider, service: channel.provider, state: "unknown" });
        continue;
      }
      const target = messenger.targets.find((row) => row.target === channel.provider_ref) ?? null;
      const raw = slackTargetTone(messenger, channel.provider_ref);
      const tone = channelDisplayTone(raw === "connected" && !canDeliver(messenger, slots, channel.provider_ref) ? "not_sending" : raw, Boolean(target?.channelId));
      const state: YuraChannelState = tone === "connected" ? "on" : tone === "failing" || tone === "needs_channel" || tone === "reconnect" ? tone : "off";
      shown.push({
        ...base,
        lastProblem: target ? problemOf(target, tz) : null,
        lastSentAt: timeIn(target?.lastSuccessAt, tz),
        name: channelDisplayName({ channelName: target?.channelName ?? null, displayName: channel.display_name, providerRef: channel.provider_ref }, names),
        service: channel.provider,
        state,
      });
    }
    const clean = await connectionNames(session, shown.map((channel) => channel.name));
    return { channels: shown.map((channel, index) => ({ ...channel, name: clean[index]! })), companyLanguage: org.defaultLocale, currencyCode: org.currencyCode, ok: true, timeZone: tz, unfinished };
  },

  webhookStatus: readWebhookDeliveryStatus,

  async automationStatus(asked, args) {
    const session = await gate(asked, "ops_admin.access");
    if (!session) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const now = new Date();
    const org = await orgOf(session);
    const tz = org.timezone;
    const today = zonedToday(tz, now);
    const to = args.to ?? today;
    const from = args.from ?? ymdShift(to, -(AUTOMATION_DEFAULT_DAYS - 1));
    const keys = args.job ? [args.job] : [...AUTOMATION_JOB_KEYS];
    const watched = watchedClient();
    const [jobs, destinations, scope, linkBroken, bookingGate, targets, lastSent, runs] = await Promise.all([
      loadJobs(db, organizationId),
      loadDestinations(db, organizationId),
      resolveBeds24OrganizationScope(db, organizationId),
      bookingLinkBroken(organizationId),
      checkReservationGate(watched.db, now, organizationId),
      db.from("organization_slack_targets").select("target, channel_name").eq("organization_id", organizationId),
      // 「마친 날」(`last_done_on`)은 건너뛰고 끝낸 날도 들어 있어 쓰지 않는다 — 실제로 보낸 줄에서 찾는다(기간과 상관없이).
      Promise.all(
        keys.map((key) => db.from("automation_runs").select("created_at").eq("organization_id", organizationId).eq("job_key", key).eq("status", "sent").order("created_at", { ascending: false }).limit(1)),
      ),
      everyRow<RunRow>(
        (start, end) =>
          db
            .from("automation_runs")
            .select("id, job_key, created_at, target_date, channel_key, locale, trigger, status, reason", { count: "exact" })
            .eq("organization_id", organizationId)
            .in("job_key", keys)
            .gte("created_at", zonedDayStart(from, tz))
            .lt("created_at", zonedDayEndExclusive(to, tz))
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(start, end),
        "connection_runs",
      ),
    ]);
    watched.check();
    const nameOf = new Map(rowsOf<Pick<Tables<"organization_slack_targets">, "channel_name" | "target">>(targets, "targets").map((row) => [row.target, row.channel_name]));
    const receiverCopy = getDictionary(session.user.preferredLanguage).automation.settings;
    const receiverKeys = [...new Set([...keys.flatMap((key) => destinations[key].map((item) => item.channelKey)), ...runs.flatMap((row) => row.channel_key ?? [])])];
    const receiverNames = await connectionNames(
      session,
      receiverKeys.map((key) => automationReceiverName({ channelName: nameOf.get(`automation.${key.toLowerCase()}`) ?? null, key }, { names: receiverCopy.receiverNames, other: receiverCopy.receiverOther })),
    );
    const receiverOf = new Map(receiverKeys.map((key, index) => [key, receiverNames[index]!]));
    const outcomes = runs.map((row) => ({ ...runOutcome(row, now.getTime()), row }));
    return {
      bookingData: { lastSyncAt: timeIn(bookingGate.lastSyncAt, tz), needsReconnect: linkBroken === true, state: scope.kind === "none" ? missingLink(scope, linkBroken) : bookingGate.ok ? "fresh" : "stale" },
      from,
      jobs: keys.map((key, index) => {
        const job = jobs[key];
        const next = nextScheduledSend(job, now);
        // 보내는 시간대 안이면 본체가 「지금」 을 돌려준다.
        const dueNow = next !== null && next.getTime() === now.getTime();
        const results: Record<YuraRunResult, number> = { failed: 0, in_progress: 0, sent: 0, skipped: 0 };
        const reasons = new Map<string, { count: number; reason: string; result: YuraRunResult }>();
        for (const { reason, result, row } of outcomes) {
          if (row.job_key !== key) continue;
          results[result] += 1;
          if (!reason) continue;
          const seen = reasons.get(`${result}:${reason}`);
          if (seen) seen.count += 1;
          else reasons.set(`${result}:${reason}`, { count: 1, reason, result });
        }
        return {
          dueNow,
          job: key,
          lastSentAt: timeIn(rowsOf<Pick<Tables<"automation_runs">, "created_at">>(lastSent[index]!, "last_sent")[0]?.created_at, tz),
          nextSendAt: next && !dueNow ? timeIn(next.toISOString(), tz) : null,
          on: job.enabled,
          reasons: [...reasons.values()].sort((a, b) => b.count - a.count),
          receivers: destinations[key].map((item) => ({ languages: item.locales, name: receiverOf.get(item.channelKey)! })),
          resendsOnChange: job.settings.resend.enabled,
          results,
          retryUntil: job.retryUntil,
          sendTime: job.sendTime,
          weekdays: job.weekdays,
        };
      }),
      ok: true,
      runs: outcomes.slice(0, AUTOMATION_RUNS_SHOWN).flatMap(({ reason, result, row }): YuraAutomationRun[] =>
        isAutomationJobKey(row.job_key)
          ? [{ at: timeIn(row.created_at, tz)!, forDate: row.target_date, job: row.job_key as AutomationJobKey, language: row.locale, reason, receiver: (row.channel_key && receiverOf.get(row.channel_key)) || null, result, trigger: row.trigger }]
          : [],
      ),
      runsOmitted: Math.max(0, outcomes.length - AUTOMATION_RUNS_SHOWN),
      timeZone: tz,
      to,
      today,
    };
  },

  async connectionUsage(asked, range) {
    const session = await gate(asked, "ops_admin.access");
    if (!session) return NO_PERMISSION;
    const organizationId = session.organization.id;
    // 연결이 없는 회사에 0 을 사용량처럼 말하지 않는다.
    const [scope, linkBroken] = await Promise.all([resolveBeds24OrganizationScope(getSupabaseServiceClient(), organizationId), bookingLinkBroken(organizationId)]);
    if (scope.kind === "none") return { connected: false, ok: true, state: missingLink(scope, linkBroken) };
    const watched = watchedClient();
    const nowMs = Date.now();
    const [org, detail] = await Promise.all([orgOf(session), getBeds24CreditDetail(organizationId, USAGE_RANGE[range], { nowMs, supabase: watched.db })]);
    watched.check();
    const tz = org.timezone;
    const at = (ms: number | null) => (ms === null ? null : timeIn(new Date(ms).toISOString(), tz));
    const sum = (kind: string) => detail.actors.filter((actor) => actor.kind === kind).reduce((total, actor) => total + actor.credits, 0);
    const { snapshot } = detail;
    return {
      byFeature: detail.features.map(({ credits, feature }) => ({ credits, feature })),
      bySource: { automatic: sum("auto"), outside: sum("outside"), staff: sum("user") },
      connected: true,
      limit: snapshot.limit,
      needsReconnect: linkBroken === true,
      ok: true,
      pausedUntil: at(snapshot.pausedUntil),
      pausesToday: detail.pausesToday.count,
      recordedAt: at(snapshot.recordedAt),
      refillsAt: at(snapshot.resetsAt),
      remaining: snapshot.remaining,
      since: at(beds24CreditRangeStart(USAGE_RANGE[range], nowMs))!,
      state: snapshot.state,
      total: detail.total,
    };
  },
};
