import "server-only";

import { getBeds24IntegrationStatus, type Beds24IntegrationStatusView } from "@/actions/beds24-integration";
import { getSlackIntegrationStatus } from "@/actions/slack-integration";
import { automationSlackTarget, AUTOMATION_CHANNEL_KEY_PATTERN } from "@/lib/org-integration-rules";
import type { SlackIntegrationStatusView } from "@/lib/slack/integration";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 설정 「연결」 화면(PMS 0-C-3) 한 번 읽기 — PC `/admin/settings/integrations` · 모바일 `/mobile/settings/integrations` 공용.
 *
 * **부르는 쪽이 반드시 `integrations.read` 를 먼저 확인한다** — 이 함수 안에는 권한 확인이 없다(받은 organizationId 를 믿는다).
 * PC 는 `canOpenIntegrationsSettings()`, 모바일은 `requireIntegrationsSession()` 으로 문을 닫은 뒤에만 부른다.
 * 회사 id 는 세션에서만 넘긴다. 상태 두 개는 액션(`getSlackIntegrationStatus` · `getBeds24IntegrationStatus`)이 한 번 더
 * 권한을 보지만, `readAutomationTargetNames` 는 서비스 키로 바로 읽으므로 이 문이 유일한 막이다.
 * 비밀값 없음 — 상태 · 채널 이름 · 끝 4자리 · 숙소 번호만. 문서 56.
 */

export type IntegrationsScreenData = {
  slack: SlackIntegrationStatusView | null;
  beds24: Beds24IntegrationStatusView | null;
  /** 회사가 쓰는 자동화 채널 KEY → Slack 자리 이름(automation.x). 읽기 실패면 빈 목록(화면은 이미 있는 자리만). */
  automationTargets: string[];
  slackFailed: boolean;
  beds24Failed: boolean;
};

/** 회사의 자동화 받는 곳 KEY(automation_destinations.channel_key) → 자리 이름. 회사 id 는 세션에서만. */
export async function readAutomationTargetNames(organizationId: string): Promise<string[]> {
  const db = getSupabaseServiceClient();
  if (!db) return [];
  const { data, error } = await db.from("automation_destinations").select("channel_key").eq("organization_id", organizationId);
  if (error) {
    console.error("[integrations] automation destinations read failed");
    return [];
  }
  const names = new Set<string>();
  for (const row of data ?? []) {
    const key = typeof row.channel_key === "string" ? row.channel_key : "";
    if (AUTOMATION_CHANNEL_KEY_PATTERN.test(key)) names.add(automationSlackTarget(key));
  }
  return [...names].sort();
}

export async function loadIntegrationsScreen(organizationId: string, parts: { slack?: boolean; beds24?: boolean } = {}): Promise<IntegrationsScreenData> {
  const wantSlack = parts.slack ?? true;
  const wantBeds24 = parts.beds24 ?? true;
  const [slack, beds24, automationTargets] = await Promise.all([
    wantSlack ? getSlackIntegrationStatus() : null,
    wantBeds24 ? getBeds24IntegrationStatus() : null,
    wantSlack ? readAutomationTargetNames(organizationId) : Promise.resolve([] as string[]),
  ]);
  return {
    slack: slack?.ok ? slack.status : null,
    beds24: beds24?.ok ? beds24.status : null,
    automationTargets,
    slackFailed: wantSlack && !slack?.ok,
    beds24Failed: wantBeds24 && !beds24?.ok,
  };
}
