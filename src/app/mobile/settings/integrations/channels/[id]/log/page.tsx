import { MobileShell } from "@/components/shell/mobile-shell";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { loadWebhookScreen, webhookMissText, webhookPanelDisplay } from "@/components/integrations/screen-display";
import { WebhookLog } from "@/components/integrations/webhook-panel";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../../../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › 웹훅 › 발송 기록(0-I D, 문서 56b) — 상세의 다음 화면. 뒤로 단추 없이 밀어서 뒤로 · Android 뒤로가 상세로 돌아간다.
export default async function MobileWebhookLogPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = "/mobile/settings/integrations";
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession(`${base}/channels/${id}/log`);
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false })]);
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const webhookData = await loadWebhookScreen(session, channelData);
  const webhook = webhookPanelDisplay(webhookData, channelData, id);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={webhook ? webhook.wh.logTitle : copy.channels.group} wide>
      <div className="itg itg-m">
        {webhook ? (
          <WebhookLog
            back={{ kind: "pane", label: copy.channels.backToChannel, href: `${base}/channels/${webhook.hook.id}` }}
            canManage={webhook.canManage}
            channelId={webhook.hook.id}
            eventTitles={webhook.eventTitles}
            localeTag={webhook.localeTag}
            name={webhook.name}
            timezone={webhook.timezone}
            wh={webhook.wh}
          />
        ) : (
          <p className="itg-note">{webhookMissText(webhookData, copy.channels.notFound, channelData)}</p>
        )}
      </div>
    </MobileShell>
  );
}
