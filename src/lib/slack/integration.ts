// Slack 연결 관리(서버 전용) — OAuth 설치 마무리 · 끊기 · 채널 확인 · 상태 읽기.
// 권한 판정은 부르는 쪽(라우트 · 서버 액션)이 한다. 여기는 회사 id 를 받아 그 회사 줄만 다룬다.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「(나)」.
//
//   * 같은 Slack 워크스페이스(team)는 살아 있는 연결이 한 회사만(202612020011 부분 유니크) — 봇 토큰을 나눠 쓰면
//     한쪽의 끊기(auth.revoke)가 다른 회사를 끊는다. 다른 회사가 쓰는 중이면 workspace_in_use 로 거절하고,
//     새 토큰은 무효화하지 않는다(같은 설치의 토큰일 수 있다 — 저쪽 회사가 끊긴다).
//   * 다시 연결: 살아 있는 줄을 그대로 고쳐 쓴다(새 줄 아님). 워크스페이스가 바뀌면 자리 채널을 비우고(unchecked)
//     옛 토큰은 무효화(실패해도 진행).
//   * 끊기: auth.revoke → 비밀 지우기 → 줄 disconnected. 자리 채널 설정은 남긴다(같은 워크스페이스로 다시 붙이면 그대로).

import "server-only";

import { cache } from "react";

import { postOpsAlert } from "@/lib/automation/channels";
import { isSlackTarget, type SlackTargetStatus } from "@/lib/org-integration-rules";
import { deleteOrgSecret, listOrgSecretLast4, readOrgSecret, writeOrgSecret } from "@/lib/org-secrets";
import { getPlatformHomeOrganizationId } from "@/lib/platform-home";
import { SLACK_BOT_TOKEN_PURPOSE, recordSlackOutcome } from "@/lib/slack/destination";
import { slackErrorEffect } from "@/lib/slack/errors";
import { SLACK_BOT_SCOPES, revokeSlackToken, type SlackInstall } from "@/lib/slack/oauth";
import { callSlackApi } from "@/lib/slack/web-api";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type IntegrationRow = {
  id: string;
  status: string;
  method: string;
  external_account_id: string | null;
  scopes: string[] | null;
  metadata: Record<string, unknown> | null;
  created_at?: string | null;
  last_success_at: string | null;
  last_error_at: string | null;
  last_error_code: string | null;
};

const INTEGRATION_COLUMNS =
  "id, status, method, external_account_id, scopes, metadata, created_at, last_success_at, last_error_at, last_error_code";

function db() {
  return getSupabaseServiceClient();
}

export async function loadLiveSlackIntegration(organizationId: string): Promise<IntegrationRow | null> {
  const { data, error } = await db()
    .from("organization_integrations")
    .select(INTEGRATION_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("provider", "slack")
    .eq("purpose", "workspace")
    .neq("status", "disconnected")
    .maybeSingle();
  if (error) throw new Error(`integration_read:${error.code}`);
  return (data as IntegrationRow | null) ?? null;
}

/** 이 회사의 가장 최근 Slack 워크스페이스(끊긴 줄 포함) — 다시 연결할 때 워크스페이스가 바뀌었는지 본다. */
async function loadLastSlackTeam(organizationId: string): Promise<string | null> {
  const { data, error } = await db()
    .from("organization_integrations")
    .select("external_account_id, updated_at")
    .eq("organization_id", organizationId)
    .eq("provider", "slack")
    .eq("purpose", "workspace")
    .order("updated_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`integration_read:${error.code}`);
  const row = ((data ?? []) as Array<{ external_account_id: string | null }>)[0];
  return row?.external_account_id ?? null;
}

async function teamUsedByOtherOrganization(organizationId: string, teamId: string): Promise<boolean> {
  const { data, error } = await db()
    .from("organization_integrations")
    .select("organization_id")
    .eq("provider", "slack")
    .eq("purpose", "workspace")
    .eq("external_account_id", teamId)
    .neq("status", "disconnected")
    .neq("organization_id", organizationId)
    .limit(1);
  if (error) throw new Error(`integration_read:${error.code}`);
  return ((data ?? []) as unknown[]).length > 0;
}

export type CompleteInstallResult =
  | { ok: true; teamChanged: boolean }
  | { ok: false; error: "workspace_in_use" | "secret_failed" | "save_failed" | "install_conflict" };

/**
 * 경합이 의심되면 닫힌 쪽으로(fail-closed): 우리 줄을 needs_reconnect(install_conflict)로 내리고 우리 Vault 토큰을 지운다.
 * 토큰 팀과 줄 팀이 어긋난 채 남으면 나중 끊기의 auth.revoke 가 우리 줄이 잡고 있지 않은 팀(= 다른 회사가 잡을 수 있는 팀)의
 * 토큰을 무효화할 수 있다 — 그래서 지운다. 지우는 건 우리 회사 Vault 뿐이고 Slack 은 부르지 않는다.
 */
async function failInstallClosed(organizationId: string, reason: string): Promise<CompleteInstallResult> {
  console.error("[slack] install conflict", { organizationId, reason });
  const { error } = await db()
    .from("organization_integrations")
    .update({ status: "needs_reconnect", last_error_code: "install_conflict", last_error_at: new Date().toISOString() } as never)
    .eq("organization_id", organizationId)
    .eq("provider", "slack")
    .eq("purpose", "workspace")
    .neq("status", "disconnected");
  if (error) console.error("[slack] install conflict mark failed", { code: error.code });
  if (!(await deleteOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE))) console.error("[slack] install conflict secret delete failed", { organizationId });
  await alertInstallConflict(organizationId, reason);
  return { ok: false, error: "install_conflict" };
}

/**
 * install_conflict 운영 경보 한 번 — **플랫폼 기본 회사의 운영 경보 자리(`ops_alert`)**로(기존 `postOpsAlert` 경로). 회사 id · 이유 코드만,
 * 토큰 없음. 줄을 needs_reconnect 로 내리고 토큰을 지운 **뒤**에 보내므로, 내려간 회사가 기본 회사 자신이어도 그 봇은 타지 않는다
 * (받는 곳 고르기는 connected 봇만 쓴다 → 회사 웹훅 · env). 보내기는 install 을 다시 부르지 않아 고리가 없고, 실패해도 결과는 그대로.
 */
async function alertInstallConflict(organizationId: string, reason: string): Promise<void> {
  try {
    const home = getPlatformHomeOrganizationId();
    if (!home) {
      console.warn("[slack] install conflict alert skipped: no platform home", { organizationId });
      return;
    }
    const sent = await postOpsAlert(home, `[Slack] install_conflict organization=${organizationId} reason=${reason}`);
    if (!sent.ok) console.warn("[slack] install conflict alert failed", { organizationId, reason: sent.reason });
  } catch (error) {
    console.error("[slack] install conflict alert threw", { organizationId, message: error instanceof Error ? error.message.slice(0, 80) : "unknown" });
  }
}

/**
 * 모든 쓰기 뒤 다시 읽어 맞춰 본다: Vault 토큰 = 내가 쓴 토큰, 살아 있는 줄 팀 = 내 팀. 같은 회사 요청이 끼어들어
 * 어느 쪽 쓰기가 마지막에 떨어지든, 어긋난 상태가 connected 로 남지 않게 한다. 토큰 원문은 비교에만 쓰고 남기지 않는다.
 */
async function installStillMine(organizationId: string, install: SlackInstall): Promise<boolean> {
  const stored = await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);
  if (stored !== install.token) return false;
  const row = await loadLiveSlackIntegration(organizationId);
  return row !== null && row.status === "connected" && row.external_account_id === install.teamId;
}

export async function completeSlackInstall(organizationId: string, userId: string, install: SlackInstall): Promise<CompleteInstallResult> {
  try {
    if (await teamUsedByOtherOrganization(organizationId, install.teamId)) return { ok: false, error: "workspace_in_use" };

    const live = await loadLiveSlackIntegration(organizationId);
    const lastTeam = live?.external_account_id ?? (await loadLastSlackTeam(organizationId));
    const teamChanged = lastTeam !== null && lastTeam !== install.teamId;
    const oldToken = await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);

    // 순서는 「비밀 먼저 → 줄」 그대로 둔다. 줄을 먼저 바꾸면 그 사이 connected 줄이 옛(다른 팀) 토큰을 가리키는 틈이 생긴다.
    // 대신 끝에 installStillMine 으로 다시 맞춰 보고, 어긋나면 닫힌 쪽으로 떨어뜨린다.
    const written = await writeOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE, install.token, userId);
    if (!written.ok) return { ok: false, error: "secret_failed" };

    const fields = {
      method: "oauth",
      status: "connected",
      external_account_id: install.teamId,
      scopes: install.scopes,
      metadata: { team_name: install.teamName, bot_user_id: install.botUserId },
      last_error_at: null,
      last_error_code: null,
    };
    const { error } = live
      ? await db().from("organization_integrations").update(fields as never).eq("id", live.id).eq("organization_id", organizationId)
      : await db()
          .from("organization_integrations")
          .insert({ provider: "slack", purpose: "workspace", created_by: userId, ...fields, organization_id: organizationId } as never);
    if (error) {
      if (error.code === "23505" && !(await teamUsedByOtherOrganization(organizationId, install.teamId))) {
        // 23505 인데 다른 회사가 이 워크스페이스를 잡은 게 아니다 = **같은 회사** 요청이 동시에 와서 먼저 줄을 남겼다.
        // 되돌리지 않는다 — 이긴 요청의 토큰을 지우면 살아 있는 연결이 토큰 없이 남는다. 우리 토큰을 다시 쓰고 그 줄을 고친다.
        const winner = await loadLiveSlackIntegration(organizationId);
        if (winner) {
          const rewritten = await writeOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE, install.token, userId);
          if (!rewritten.ok) return failInstallClosed(organizationId, "retry_secret");
          const { error: retryError } = await db()
            .from("organization_integrations")
            .update(fields as never)
            .eq("id", winner.id)
            .eq("organization_id", organizationId);
          // 다시 쓰기는 됐는데 줄을 못 고쳤다 — Vault(우리 팀 토큰)와 줄(이긴 쪽 팀)이 어긋난다. 23505 면 그 사이 다른 회사가
          // 이 팀을 잡은 것이라 우리 Vault 에 남은 토큰은 그 회사와 같은 토큰이다 → 지워야 나중 끊기의 revoke 가 그 회사를 안 끊는다.
          if (retryError) return failInstallClosed(organizationId, `retry_update:${retryError.code}`);
          if (!(await installStillMine(organizationId, install))) return failInstallClosed(organizationId, "verify_after_retry");
          return finishInstall(organizationId, userId, teamChanged);
        }
      }
      // 줄을 못 남겼으면 토큰도 되돌린다(옛 토큰 다시 쓰기 · 없었으면 지우기). 새 토큰은 무효화하지 않는다.
      if (oldToken) await writeOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE, oldToken, userId);
      else await deleteOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);
      console.error("[slack] install save failed", { organizationId, code: error.code });
      // 살아 있는 줄이 있었으면 「다시 연결 필요」로 내린다 — 되돌리기가 됐는지 확신할 수 없는 채로 connected 로 두지 않는다.
      if (error.code !== "23505" && live) await markInstallFailed(organizationId, "install_save_failed");
      // 23505 = 다른 회사가 같은 워크스페이스를 먼저 잡았다(위 확인이 같은 회사 경쟁을 걸렀다).
      return { ok: false, error: error.code === "23505" ? "workspace_in_use" : "save_failed" };
    }
    if (!(await installStillMine(organizationId, install))) return failInstallClosed(organizationId, "verify");
    return finishInstall(organizationId, userId, teamChanged);
  } catch (error) {
    console.error("[slack] install threw", { message: error instanceof Error ? error.message.slice(0, 80) : "unknown" });
    await markInstallFailed(organizationId, "install_failed");
    return { ok: false, error: "save_failed" };
  }
}

/**
 * 설치가 23505 아닌 이유로 중간에 실패했을 때 살아 있는 줄을 needs_reconnect + 오류 코드로 내린다(PMS 0-C-2b-2).
 * Vault 와 줄이 맞는지 확신할 수 없으니 connected 로 남기지 않는다 — 화면이 「다시 연결」을 보여 준다. 비밀은 지우지 않는다
 * (다른 회사와 겹친 경우가 아니다 — 그건 failInstallClosed). 이 쓰기마저 실패하면 로그만 — 던지지 않는다.
 */
async function markInstallFailed(organizationId: string, code: "install_save_failed" | "install_failed"): Promise<void> {
  try {
    const { error } = await db()
      .from("organization_integrations")
      .update({ status: "needs_reconnect", last_error_code: code, last_error_at: new Date().toISOString() } as never)
      .eq("organization_id", organizationId)
      .eq("provider", "slack")
      .eq("purpose", "workspace")
      .neq("status", "disconnected");
    if (error) console.error("[slack] install failure mark failed", { code: error.code });
  } catch {
    console.error("[slack] install failure mark threw");
  }
}

/**
 * 줄을 남긴 뒤: 팀이 바뀌었으면 자리 비우기 · 채널 캐시 비우기. 옛 토큰은 **auth.revoke 하지 않는다** — 같은 앱 · 같은
 * 워크스페이스는 같은 봇 토큰을 주므로, 확인 뒤 다른 회사가 옛 팀을 잡으면 그 회사가 끊긴다. 옛 토큰은 이미 우리 Vault 에서
 * 새 토큰으로 덮어썼다. 옛 워크스페이스의 앱 제거는 그 워크스페이스 관리자가 Slack 에서 한다.
 */
async function finishInstall(organizationId: string, userId: string, teamChanged: boolean): Promise<CompleteInstallResult> {
  try {
    if (teamChanged) {
      const { error: clearError } = await db()
        .from("organization_slack_targets")
        .update({ channel_id: null, channel_name: null, is_private: false, status: "unchecked", updated_by: userId } as never)
        .eq("organization_id", organizationId);
      if (clearError) console.error("[slack] target clear failed", { code: clearError.code });
      clearSlackChannelCache(organizationId);
    }
    return { ok: true, teamChanged };
  } catch (error) {
    // 줄은 이미 남았다 — 뒷정리 실패는 연결 결과를 바꾸지 않는다.
    console.error("[slack] install cleanup threw", { message: error instanceof Error ? error.message.slice(0, 80) : "unknown" });
    return { ok: true, teamChanged };
  }
}

export async function disconnectSlackIntegration(
  organizationId: string,
): Promise<{ ok: true; revoked: boolean } | { ok: false; error: "not_connected" | "secret_failed" | "save_failed" }> {
  try {
    const live = await loadLiveSlackIntegration(organizationId);
    const token = await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);
    if (!live && !token) return { ok: false, error: "not_connected" };
    let revoked = false;
    if (token) {
      // 끊기의 revoke 는 남긴다: 우리 줄이 살아 있는 동안 부분 유니크 인덱스(0011)가 다른 회사의 같은 팀 연결을 막는다.
      const result = await revokeSlackToken(token);
      revoked = result.ok;
      if (!result.ok) console.warn("[slack] revoke failed", { error: result.error });
    }
    if (token && !(await deleteOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE))) {
      // 토큰이 남았는데 「끊김」으로 바꾸면 화면은 끊겼다고 하고 비밀은 남는다 — 줄은 그대로 두고 실패로 돌려준다.
      console.error("[slack] disconnect secret delete failed");
      return { ok: false, error: "secret_failed" };
    }
    clearSlackChannelCache(organizationId);
    if (live) {
      const { error } = await db()
        .from("organization_integrations")
        .update({ status: "disconnected" } as never)
        .eq("id", live.id)
        .eq("organization_id", organizationId);
      if (error) {
        console.error("[slack] disconnect save failed", { code: error.code });
        return { ok: false, error: "save_failed" };
      }
    }
    return { ok: true, revoked };
  } catch {
    console.error("[slack] disconnect threw");
    return { ok: false, error: "save_failed" };
  }
}

/** 봇 토큰 — 살아 있는 oauth 연결이 있을 때만. needs_reconnect 도 돌려준다(시험 · 다시 확인용). */
export async function readSlackBotToken(organizationId: string): Promise<{ token: string; integrationId: string } | null> {
  const live = await loadLiveSlackIntegration(organizationId);
  if (!live || live.method !== "oauth") return null;
  const token = await readOrgSecret(organizationId, SLACK_BOT_TOKEN_PURPOSE);
  return token ? { token, integrationId: live.id } : null;
}

/** 연결 시험(auth.test). 결과를 연결 줄에 남긴다 — 성공이면 connected 로 되돌린다. */
export async function testSlackBot(organizationId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const bot = await readSlackBotToken(organizationId);
  if (!bot) return { ok: false, error: "not_connected" };
  const result = await callSlackApi("auth.test", { token: bot.token });
  const now = new Date().toISOString();
  const effect = result.ok ? null : slackErrorEffect(result.error);
  const patch = effect
    ? { last_error_at: now, last_error_code: effect.code, ...(effect.integrationStatus ? { status: effect.integrationStatus } : {}) }
    : { last_success_at: now, status: "connected" };
  const { error } = await db()
    .from("organization_integrations")
    .update(patch as never)
    .eq("id", bot.integrationId)
    .eq("organization_id", organizationId)
    .neq("status", "disconnected");
  if (error) console.error("[slack] test record failed", { code: error.code });
  return effect ? { ok: false, error: effect.code } : { ok: true };
}

export type SlackChannelInfo = { id: string; name: string; isPrivate: boolean; isMember: boolean; isArchived: boolean };

type RawChannel = { id?: string; name?: string; is_private?: boolean; is_member?: boolean; is_archived?: boolean };

function toChannel(raw: RawChannel): SlackChannelInfo | null {
  if (!raw.id || !/^[A-Z0-9]{1,32}$/.test(raw.id) || typeof raw.name !== "string") return null;
  return { id: raw.id, name: raw.name, isPrivate: raw.is_private === true, isMember: raw.is_member === true, isArchived: raw.is_archived === true };
}

/** 채널로 보낼 수 있는지 → 자리 상태. 공개 채널은 chat:write.public 으로 들어가지 않아도 보낸다. */
export function channelTargetStatus(channel: SlackChannelInfo): SlackTargetStatus {
  if (channel.isArchived) return "archived";
  if (channel.isPrivate && !channel.isMember) return "not_in_channel";
  return "ok";
}

const CHANNEL_CACHE_MS = 60_000;
const channelCache = new Map<string, { at: number; value: { channels: SlackChannelInfo[]; nextCursor: string | null } }>();

export function clearSlackChannelCache(organizationId?: string) {
  if (!organizationId) return channelCache.clear();
  for (const key of channelCache.keys()) if (key.startsWith(`${organizationId}|`)) channelCache.delete(key);
}

export async function listSlackChannelsPage(
  organizationId: string,
  token: string,
  cursor: string | null,
): Promise<{ ok: true; channels: SlackChannelInfo[]; nextCursor: string | null } | { ok: false; error: string }> {
  const key = `${organizationId}|${cursor ?? ""}`;
  const cached = channelCache.get(key);
  if (cached && Date.now() - cached.at < CHANNEL_CACHE_MS) return { ok: true, ...cached.value };
  const result = await callSlackApi<{ channels?: RawChannel[]; response_metadata?: { next_cursor?: string } }>("conversations.list", {
    token,
    params: { types: "public_channel,private_channel", exclude_archived: true, limit: 200, cursor: cursor || undefined },
  });
  if (!result.ok) return { ok: false, error: slackErrorEffect(result.error).code };
  const channels = (result.data.channels ?? []).map(toChannel).filter((c): c is SlackChannelInfo => c !== null);
  const next = result.data.response_metadata?.next_cursor?.trim() || null;
  const value = { channels, nextCursor: next };
  channelCache.set(key, { at: Date.now(), value });
  return { ok: true, ...value };
}

export async function getSlackChannelInfo(token: string, channelId: string): Promise<{ ok: true; channel: SlackChannelInfo } | { ok: false; error: string }> {
  const result = await callSlackApi<{ channel?: RawChannel }>("conversations.info", { token, params: { channel: channelId } });
  if (!result.ok) return { ok: false, error: slackErrorEffect(result.error).code };
  const channel = result.data.channel ? toChannel(result.data.channel) : null;
  return channel ? { ok: true, channel } : { ok: false, error: "bad_response" };
}

/** Slack 채널 이름 규칙: 소문자 · 숫자 · - · _ , 80자 이하. 맞추지 못하면 null. */
export function normalizeSlackChannelName(raw: string): string | null {
  const name = raw.trim().replace(/^#/, "").toLowerCase().replace(/\s+/g, "-");
  if (!name || name.length > 80 || !/^[a-z0-9][a-z0-9_-]*$/.test(name)) return null;
  return name;
}

export async function findSlackChannelByName(organizationId: string, token: string, name: string): Promise<SlackChannelInfo | null> {
  let cursor: string | null = null;
  for (let page = 0; page < 10; page += 1) {
    const result = await listSlackChannelsPage(organizationId, token, cursor);
    if (!result.ok) return null;
    const found = result.channels.find((c) => c.name === name);
    if (found) return found;
    if (!result.nextCursor) return null;
    cursor = result.nextCursor;
  }
  return null;
}

/** 자리 줄 상태 고치기(채널 확인 결과). 시각 · 코드도 같이. */
export async function saveTargetCheck(
  organizationId: string,
  target: string,
  outcome: { status: SlackTargetStatus; errorCode: string | null },
  userId: string,
) {
  const now = new Date().toISOString();
  const { error } = await db()
    .from("organization_slack_targets")
    .update({
      status: outcome.status,
      ...(outcome.errorCode ? { last_error_at: now, last_error_code: outcome.errorCode } : {}),
      updated_by: userId,
    } as never)
    .eq("organization_id", organizationId)
    .eq("target", target);
  if (error) console.error("[slack] target check save failed", { code: error.code, target });
  return !error;
}

export { recordSlackOutcome };

export type SlackIntegrationStatusView = {
  oauthAvailable: boolean;
  connection: {
    status: string;
    method: string;
    teamName: string | null;
    connectedAt: string | null;
    lastSuccessAt: string | null;
    lastErrorAt: string | null;
    lastErrorCode: string | null;
    missingScopes: string[];
  } | null;
  targets: Array<{
    target: string;
    channelId: string | null;
    channelName: string | null;
    isPrivate: boolean;
    enabled: boolean;
    status: SlackTargetStatus;
    lastSuccessAt: string | null;
    lastErrorAt: string | null;
    lastErrorCode: string | null;
  }>;
  webhooks: Array<{ target: string; last4: string | null; updatedAt: string | null }>;
};

/**
 * 한 번의 화면 그리기 안에서는 회사마다 한 번만 읽는다 — 설정 › 연결 화면이 연결 목록과 알림 채널 양쪽에서 같은 값을 부른다.
 * (그리기 밖 — 서버 액션 · 테스트 — 에서는 React `cache` 가 기억하지 않아 매번 새로 읽는다. 쓰고 난 뒤 읽기가 낡지 않는다.)
 */
export async function readSlackIntegrationStatus(organizationId: string, oauthAvailable: boolean): Promise<SlackIntegrationStatusView> {
  return { ...(await readSlackStatusOnce(organizationId)), oauthAvailable };
}

const readSlackStatusOnce = cache(async (organizationId: string): Promise<SlackIntegrationStatusView> => {
  const oauthAvailable = false;
  const live = await loadLiveSlackIntegration(organizationId);
  const { data, error } = await db()
    .from("organization_slack_targets")
    .select("target, channel_id, channel_name, is_private, enabled, status, last_success_at, last_error_at, last_error_code")
    .eq("organization_id", organizationId);
  if (error) throw new Error(`target_read:${error.code}`);
  const webhookRefs = await listOrgSecretLast4(organizationId, "slack.webhook.");
  const scopes = live?.scopes ?? [];
  return {
    oauthAvailable,
    connection: live
      ? {
          status: live.status,
          method: live.method,
          teamName: typeof live.metadata?.team_name === "string" ? live.metadata.team_name : null,
          connectedAt: live.created_at ?? null,
          lastSuccessAt: live.last_success_at,
          lastErrorAt: live.last_error_at,
          lastErrorCode: live.last_error_code,
          missingScopes: live.method === "oauth" ? SLACK_BOT_SCOPES.filter((s) => !scopes.includes(s)) : [],
        }
      : null,
    targets: ((data ?? []) as Array<Record<string, unknown>>)
      .filter((r) => typeof r.target === "string" && isSlackTarget(r.target))
      .map((r) => ({
        target: r.target as string,
        channelId: (r.channel_id as string | null) ?? null,
        channelName: (r.channel_name as string | null) ?? null,
        isPrivate: r.is_private === true,
        enabled: r.enabled !== false,
        status: r.status as SlackTargetStatus,
        lastSuccessAt: (r.last_success_at as string | null) ?? null,
        lastErrorAt: (r.last_error_at as string | null) ?? null,
        lastErrorCode: (r.last_error_code as string | null) ?? null,
      })),
    webhooks: webhookRefs
      .map((ref) => ({ target: ref.purpose.slice("slack.webhook.".length), last4: ref.last4, updatedAt: ref.updatedAt }))
      .filter((w) => isSlackTarget(w.target)),
  };
});
