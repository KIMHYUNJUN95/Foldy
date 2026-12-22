"use server";

// Slack 연결 서버 액션 — 회사 설정 「연결」 화면(/admin/settings/integrations · /mobile/settings/integrations, PMS 0-C-3 · 문서 56)이 부른다.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」 · 05-rls-permissions.md 「integrations.*」.
//
//   * 바꾸기 · Slack 부르기 = integrations.manage, 상태 읽기 = integrations.read. 막히면 { ok:false, error:'forbidden' }
//     (getAdminSessionForApi — redirect 하지 않음). 회사는 세션에서만 — 인자로 받지 않는다.
//   * 돌려주는 값에 토큰 · 웹훅 주소 없음 — 끝 4자리 · 짧은 코드만.

import type { Capability } from "@/config/capabilities";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { getAdminSessionForApi } from "@/lib/admin-session";
import { appBaseUrlFromEnv } from "@/lib/beds24/webhook-url";
import { buildChannelMessagePreview } from "@/lib/notification-channels/message-preview";
import { groupChannelEvents, isChannelEligibleEvent, pickChannelSampleEvent, resolveChannelLocale } from "@/lib/notification-channels/model";
import { renderChannelMessage, sendChannelSlackMessage, type ChannelNotificationMessage } from "@/lib/notifications/slack-sender";
import { isSlackTarget, type SlackTargetStatus } from "@/lib/org-integration-rules";
import { readOrgLocale } from "@/lib/org-locale";
import { deleteOrgSecret, writeOrgSecret } from "@/lib/org-secrets";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { slackWebhookPurpose } from "@/lib/slack/destination";
import {
  channelTargetStatus,
  clearSlackChannelCache,
  disconnectSlackIntegration,
  findSlackChannelByName,
  getSlackChannelInfo,
  listSlackChannelsPage,
  normalizeSlackChannelName,
  readSlackBotToken,
  readSlackIntegrationStatus,
  saveTargetCheck,
  testSlackBot,
  type SlackChannelInfo,
  type SlackIntegrationStatusView,
} from "@/lib/slack/integration";
import { getSlackOAuthConfig } from "@/lib/slack/oauth";
import { slackErrorEffect } from "@/lib/slack/errors";
import { isSlackWebhookUrl } from "@/lib/slack/webhook";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Forbidden = { ok: false; error: "forbidden" };

async function sessionWith(capability: Capability): Promise<AppSession | null> {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return null;
  if (!hasOrganizationContext(auth.session)) return null;
  if (!auth.session.capabilities.includes(capability)) return null;
  return auth.session;
}

const FORBIDDEN: Forbidden = { ok: false, error: "forbidden" };

/**
 * 활동 로그(docs/product/57) — 웹훅 주소 · 끝 4자리 · 봇 토큰은 절대 넣지 않는다. 자리(target) · 채널 이름 · 결과 코드만.
 * 시험 보내기 · 다시 확인은 남기지 않는다(설정이 바뀌지 않음).
 */
async function logSlack(
  session: AppSession,
  action: string,
  extra: {
    targetLabel?: string | null;
    changes?: { field: string; before: string | null; after: string | null }[];
    result?: "succeeded" | "failed";
    errorCode?: string | null;
    metadata?: Record<string, string | boolean | null>;
  } = {},
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "integrations",
    action,
    targetType: "slack_integration",
    targetLabel: extra.targetLabel ?? null,
    changes: extra.changes,
    result: extra.result,
    errorCode: extra.errorCode ?? null,
    metadata: { provider: "slack", ...(extra.metadata ?? {}) },
  });
}

export async function getSlackIntegrationStatus(): Promise<{ ok: true; status: SlackIntegrationStatusView } | Forbidden | { ok: false; error: "load_failed" }> {
  const session = await sessionWith("integrations.read");
  if (!session) return FORBIDDEN;
  try {
    return { ok: true, status: await readSlackIntegrationStatus(session.organization.id, getSlackOAuthConfig() !== null) };
  } catch {
    console.error("[slack] status read failed");
    return { ok: false, error: "load_failed" };
  }
}

/** 회사 웹훅 주소 저장(빈 값이면 지움). hooks.slack.com/services/… 만. */
export async function saveSlackWebhook(
  target: string,
  url: string,
): Promise<{ ok: true; last4: string | null } | Forbidden | { ok: false; error: "invalid_target" | "invalid_url" | "save_failed" }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (typeof target !== "string" || !isSlackTarget(target)) return { ok: false, error: "invalid_target" };
  const value = typeof url === "string" ? url.trim() : "";
  const organizationId = session.organization.id;
  if (!value) {
    await deleteOrgSecret(organizationId, slackWebhookPurpose(target));
    await logSlack(session, "integration.slack_webhook_clear", { targetLabel: target, metadata: { target } });
    return { ok: true, last4: null };
  }
  if (value.length > 500 || !isSlackWebhookUrl(value)) return { ok: false, error: "invalid_url" };
  const written = await writeOrgSecret(organizationId, slackWebhookPurpose(target), value, session.user.id);
  if (!written.ok) {
    await logSlack(session, "integration.slack_webhook_save", {
      targetLabel: target,
      result: "failed",
      errorCode: "save_failed",
      metadata: { target },
    });
    return { ok: false, error: "save_failed" };
  }
  await logSlack(session, "integration.slack_webhook_save", { targetLabel: target, metadata: { target } });
  return { ok: true, last4: written.last4 };
}

export async function testSlackConnection(): Promise<{ ok: true } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  try {
    return await testSlackBot(session.organization.id);
  } catch {
    return { ok: false, error: "load_failed" };
  }
}

/**
 * 자리 하나에 시험 메시지 — 실제 보내기와 같은 경로(봇 → 웹훅 → 기본 회사 env).
 *
 * 그 자리가 알림 채널이면 **그 채널이 실제로 받는 글 모양**으로 보낸다(0-I ①-b): 켠 알림 중 화면 순서로 첫 예약 알림(없으면 첫 알림) ·
 * 그 구독의 발송 언어(없으면 회사 기본 언어) · 「예약 정보 포함」 설정 그대로 · 보기 값(실제 예약 아님) · 「[테스트]」 표시.
 * 알림 채널이 아니거나 켠 알림이 없으면 일반 제목만. 안쪽 자리 키(`automation.…`)는 글에 넣지 않는다.
 */
export async function testSlackTarget(target: string): Promise<{ ok: true; via: string } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (typeof target !== "string" || !isSlackTarget(target)) return { ok: false, error: "invalid_target" };
  const organizationId = session.organization.id;
  let message: ChannelNotificationMessage;
  try {
    const service = getSupabaseServiceClient();
    const [org, channel] = await Promise.all([
      readOrgLocale(service, organizationId),
      service
        .from("notification_channels")
        .select("id, include_booking_details")
        .eq("organization_id", organizationId)
        .eq("provider", "slack")
        .eq("provider_ref", target)
        .maybeSingle(),
    ]);
    if (channel.error) throw new Error("channel_read_failed");
    const subscriptions = channel.data
      ? await service
          .from("notification_channel_subscriptions")
          .select("event_key, locale")
          .eq("organization_id", organizationId)
          .eq("channel_id", channel.data.id)
      : null;
    if (subscriptions?.error) throw new Error("subscriptions_read_failed");
    const subscribed = (subscriptions?.data ?? []).filter((row) => isChannelEligibleEvent(row.event_key));
    const eventKey = pickChannelSampleEvent(
      subscribed.map((row) => row.event_key),
      groupChannelEvents().flatMap((group) => group.events.map((entry) => entry.key)),
    );
    const base = appBaseUrlFromEnv();
    message = renderChannelMessage(
      buildChannelMessagePreview({
        currency: org.currencyCode,
        eventKey,
        includeBookingDetails: channel.data?.include_booking_details === true,
        locale: resolveChannelLocale(subscribed.find((row) => row.event_key === eventKey)?.locale, org.defaultLocale),
        test: true,
      }),
      base ? `${base}/` : null,
    );
  } catch {
    console.error("[slack] test message build failed");
    return { ok: false, error: "load_failed" };
  }
  const result = await sendChannelSlackMessage(organizationId, target, message);
  return result.ok ? { ok: true, via: result.via } : { ok: false, error: result.reason };
}

export async function listSlackChannels(
  cursor?: string | null,
): Promise<{ ok: true; channels: SlackChannelInfo[]; nextCursor: string | null } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (cursor != null && (typeof cursor !== "string" || cursor.length > 500)) return { ok: false, error: "invalid_cursor" };
  try {
    const bot = await readSlackBotToken(session.organization.id);
    if (!bot) return { ok: false, error: "not_connected" };
    return await listSlackChannelsPage(session.organization.id, bot.token, cursor || null);
  } catch {
    return { ok: false, error: "load_failed" };
  }
}

/** 채널 만들기. 이름이 이미 있으면(name_taken) 그 채널을 돌려준다(existed: true). */
export async function createSlackChannel(
  name: string,
  isPrivate: boolean,
): Promise<{ ok: true; channel: SlackChannelInfo; existed: boolean } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  const normalized = typeof name === "string" ? normalizeSlackChannelName(name) : null;
  if (!normalized) return { ok: false, error: "invalid_name" };
  try {
    const organizationId = session.organization.id;
    const bot = await readSlackBotToken(organizationId);
    if (!bot) return { ok: false, error: "not_connected" };
    const { callSlackApi } = await import("@/lib/slack/web-api");
    const created = await callSlackApi<{ channel?: { id?: string; name?: string; is_private?: boolean } }>("conversations.create", {
      token: bot.token,
      params: { name: normalized, is_private: isPrivate === true },
    });
    clearSlackChannelCache(organizationId);
    if (!created.ok) {
      if (created.error === "name_taken") {
        const existing = await findSlackChannelByName(organizationId, bot.token, normalized);
        return existing ? { ok: true, channel: existing, existed: true } : { ok: false, error: "name_taken" };
      }
      return { ok: false, error: slackErrorEffect(created.error).code };
    }
    const raw = created.data.channel;
    if (!raw?.id || !/^[A-Z0-9]{1,32}$/.test(raw.id)) return { ok: false, error: "bad_response" };
    await logSlack(session, "integration.slack_channel_create", {
      targetLabel: `#${raw.name ?? normalized}`,
      metadata: { private: raw.is_private === true },
    });
    return {
      ok: true,
      existed: false,
      channel: { id: raw.id, name: raw.name ?? normalized, isPrivate: raw.is_private === true, isMember: true, isArchived: false },
    };
  } catch {
    return { ok: false, error: "load_failed" };
  }
}

/** 자리에 채널 정하기(null 이면 비움). 채널을 Slack 에서 다시 확인해 이름 · 공개 여부 · 상태를 함께 남긴다. */
export async function setSlackTargetChannel(
  target: string,
  channelId: string | null,
): Promise<{ ok: true; status: SlackTargetStatus } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (typeof target !== "string" || !isSlackTarget(target)) return { ok: false, error: "invalid_target" };
  if (channelId !== null && (typeof channelId !== "string" || !/^[A-Z0-9]{1,32}$/.test(channelId))) return { ok: false, error: "invalid_channel" };
  const organizationId = session.organization.id;
  try {
    let row: Record<string, unknown> = { channel_id: null, channel_name: null, is_private: false, status: "unchecked" };
    if (channelId) {
      const bot = await readSlackBotToken(organizationId);
      if (!bot) return { ok: false, error: "not_connected" };
      const info = await getSlackChannelInfo(bot.token, channelId);
      if (!info.ok) {
        const effect = slackErrorEffect(info.error);
        if (effect.targetStatus !== "channel_not_found") return { ok: false, error: effect.code };
        return { ok: false, error: "channel_not_found" };
      }
      row = {
        channel_id: info.channel.id,
        channel_name: info.channel.name.slice(0, 200),
        is_private: info.channel.isPrivate,
        status: channelTargetStatus(info.channel),
      };
    }
    const { error } = await getSupabaseServiceClient()
      .from("organization_slack_targets")
      .upsert(
        {
          target,
          ...row,
          enabled: true,
          last_error_at: null,
          last_error_code: null,
          updated_by: session.user.id,
          organization_id: organizationId,
        } as never,
        { onConflict: "organization_id,target" },
      );
    const channelLabel = typeof row.channel_name === "string" ? `#${row.channel_name}` : null;
    if (error) {
      // 그 자리를 쓰는 알림 채널이 있고, 고른 Slack 채널을 이미 다른 알림 채널이 쓴다(notification_channels_external_key) — 자리도 바뀌지 않았다.
      const failure = error.code === "23505" ? "already_added" : "save_failed";
      console.error("[slack] target save failed", { code: error.code, target });
      await logSlack(session, "integration.slack_target_channel", {
        targetLabel: target,
        result: "failed",
        errorCode: failure,
        metadata: { target },
      });
      return { ok: false, error: failure };
    }
    await logSlack(session, "integration.slack_target_channel", {
      targetLabel: target,
      changes: [{ field: "slack_channel", before: null, after: channelLabel }],
      metadata: { target },
    });
    return { ok: true, status: row.status as SlackTargetStatus };
  } catch {
    return { ok: false, error: "save_failed" };
  }
}

/** 자리 채널 다시 확인(봇이 빠졌는지 · 보관됐는지). 상태만 고친다. */
export async function recheckSlackTarget(target: string): Promise<{ ok: true; status: SlackTargetStatus } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  if (typeof target !== "string" || !isSlackTarget(target)) return { ok: false, error: "invalid_target" };
  const organizationId = session.organization.id;
  try {
    const { data, error } = await getSupabaseServiceClient()
      .from("organization_slack_targets")
      .select("channel_id")
      .eq("organization_id", organizationId)
      .eq("target", target)
      .maybeSingle();
    if (error) return { ok: false, error: "load_failed" };
    const channelId = (data as { channel_id: string | null } | null)?.channel_id;
    if (!channelId) return { ok: false, error: "no_channel" };
    const bot = await readSlackBotToken(organizationId);
    if (!bot) return { ok: false, error: "not_connected" };
    const info = await getSlackChannelInfo(bot.token, channelId);
    if (!info.ok) {
      const effect = slackErrorEffect(info.error);
      if (effect.integrationStatus) {
        await testSlackBot(organizationId); // 연결 줄에 needs_reconnect 를 남긴다
        return { ok: false, error: effect.code };
      }
      if (!effect.targetStatus) return { ok: false, error: effect.code };
      await saveTargetCheck(organizationId, target, { status: effect.targetStatus, errorCode: effect.code }, session.user.id);
      return { ok: true, status: effect.targetStatus };
    }
    const status = channelTargetStatus(info.channel);
    await saveTargetCheck(organizationId, target, { status, errorCode: status === "ok" ? null : status }, session.user.id);
    return { ok: true, status };
  } catch {
    return { ok: false, error: "load_failed" };
  }
}

/** 연결 끊기 — 토큰 무효화(auth.revoke) → 비밀 지우기 → disconnected. 자리 채널 설정은 남긴다. */
export async function disconnectSlack(): Promise<{ ok: true; revoked: boolean } | Forbidden | { ok: false; error: string }> {
  const session = await sessionWith("integrations.manage");
  if (!session) return FORBIDDEN;
  clearSlackChannelCache(session.organization.id);
  const result = await disconnectSlackIntegration(session.organization.id);
  await logSlack(session, "integration.slack_disconnect", {
    result: result.ok ? "succeeded" : "failed",
    errorCode: result.ok ? null : result.error,
    metadata: result.ok ? { revoked: result.revoked } : {},
  });
  return result;
}
