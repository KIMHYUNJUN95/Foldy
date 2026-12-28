import { Plus } from "lucide-react";

import { MobileShell } from "@/components/shell/mobile-shell";
import { AddChannelButton } from "@/components/integrations/add-channel-flow";
import "@/components/integrations/integrations.css";
import { addWebhookConfig, loadWebhookScreen, targetRowsDisplay, webhookHubDisplay } from "@/components/integrations/screen-display";
import { webhookBlockedNoteShown } from "@/components/integrations/webhook-display";
import { WebhookListPanel } from "@/components/integrations/webhook-list-panel";
import { getDictionary } from "@/lib/i18n";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../gate";

export const dynamic = "force-dynamic";

const BASE = "/mobile/settings/integrations";

// 모바일 웹훅 목록(연동 목록 개편 ③) — 웹훅마다 한 줄 → 기존 상세(`/channels/[id]`). 「웹훅 추가」는 공용 시트(채널 추가 흐름의 웹훅 길).
export default async function MobileWebhooksPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession(`${BASE}/webhooks`);
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false })]);
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const webhookData = await loadWebhookScreen(session, channelData);
  const canManage = session.capabilities.includes("integrations.manage");
  const hub = webhookHubDisplay({ copy, webhookData, channelData, canManage, href: (id) => `${BASE}/channels/${id}` });

  // 막혀도 같은 단추를 막아서 넘긴다 — 이미 열린 시트(서명 키 · 초안)가 새로 고침에 내려가지 않게.
  // 채널 설정을 못 읽어도 단추(막힘)와 열린 시트는 남긴다 — 시트 안 흐름이 마지막 설정으로 이어 간다.
  const addButton = canManage ? (
    <AddChannelButton
      targets={targetRowsDisplay(channelData)}
      takenSlackIds={channelData.takenSlackIds}
      bundles={channelData.settings?.bundles ?? []}
      copy={copy}
      detailBase={`${BASE}/channels/`}
      eventTitles={channelData.eventTitles}
      settingsLoaded={channelData.settings !== null}
      slackHref={`${BASE}/slack`}
      slackLive={channelData.slackLive}
      webhook={addWebhookConfig(webhookData, channelData)}
      webhookDirect
      triggerClassName="itg-btn is-sm"
      triggerDisabled={hub.add === "blocked"}
      triggerDescribedBy={webhookBlockedNoteShown(hub) ? "itg-webhook-blocked" : undefined}
    >
      <Plus aria-hidden="true" />
      {copy.webhookHub.add}
    </AddChannelButton>
  ) : null;

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={webhookData.wh.name} wide>
      <div className="itg itg-m">
        <WebhookListPanel copy={copy} name={webhookData.wh.name} data={hub} addSlot={addButton} blockedAddSlot={addButton} />
      </div>
    </MobileShell>
  );
}
