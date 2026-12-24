import { navTerms } from "@/lib/navigation-terms";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { AddChannelButton } from "@/components/integrations/add-channel-flow";
import { IntegrationsList } from "@/components/integrations/integrations-list";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { addWebhookConfig, channelRowsDisplay, loadWebhookScreen, targetRowsDisplay, webhookListDisplay } from "@/components/integrations/screen-display";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { SupportAccessRow } from "@/components/support-access/support-access-row";
import { canManageSupportAccess } from "@/lib/support-access";
import { loadSupportAccessView } from "@/lib/support-access-server";

import { requireIntegrationsSession } from "./gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결(PMS 0-C-3, 문서 56) — 목록 한 화면. 줄을 누르면 알림 채널 / Slack / Beds24 상세(알림 채널 = 0-I ①).
// 태블릿은 SplitList 로 목록 + 오른쪽 상세 칸(`integrations` 패턴), 폴드는 `wide` + integrations.css 폴드 규칙(가운데 640px 읽기 칸).
export default async function MobileIntegrationsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession("/mobile/settings/integrations");
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const showSupportAccess = canManageSupportAccess(session);
  const [navBadges, data, support] = await Promise.all([
    navBadgesPromise,
    loadIntegrationsScreen(session.organization.id),
    showSupportAccess ? loadSupportAccessView(session) : Promise.resolve(null),
  ]);
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  // 웹훅(0-I D) — 알림 채널 묶음의 줄 · 「채널 추가」의 웹훅 길.
  const webhookData = await loadWebhookScreen(session, channelData);
  const canManage = session.capabilities.includes("integrations.manage");
  const supportPending = support?.ok ? support.view.pending.length : 0;

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={navTerms.mobile.integrations[session.user.preferredLanguage]} split wide>
      <SplitList detail="integrations">
        <div className="itg itg-m">
          <h1 className="itg-title" data-large-title="">{navTerms.mobile.integrations[session.user.preferredLanguage]}</h1>
          <p className="itg-note">{copy.intro}</p>
          {data.slackFailed || data.beds24Failed ? <p className="itg-alert" role="status">{data.slackFailed && data.beds24Failed ? copy.loadFailed : copy.loadPartial}</p> : null}
          <IntegrationsList
            copy={copy}
            slack={data.slack}
            beds24={data.beds24}
            slackFailed={data.slackFailed}
            beds24Failed={data.beds24Failed}
            automationTargetNames={data.automationTargets}
            hrefFor={{ slack: "/mobile/settings/integrations/slack", beds24: "/mobile/settings/integrations/beds24" }}
            channels={{
              rows: channelRowsDisplay(channelData),
              needsChannelQuery: canManage ? "?change=1" : undefined,
              hrefBase: "/mobile/settings/integrations/channels/",
              failed: channelData.settings === null,
              webhooks: webhookListDisplay(webhookData, channelData),
              addSlot:
                canManage && channelData.settings ? (
                  <AddChannelButton
                    targets={targetRowsDisplay(channelData)}
                    takenSlackIds={channelData.takenSlackIds}
                    bundles={channelData.settings.bundles}
                    copy={copy}
                    detailBase="/mobile/settings/integrations/channels/"
                    eventTitles={channelData.eventTitles}
                    slackHref="/mobile/settings/integrations/slack"
                    slackLive={channelData.slackLive}
                    webhook={addWebhookConfig(webhookData, channelData)}
                  />
                ) : null,
            }}
          />
          {/* Foldy 지원 접근(0-G G5) — 어드민 단계에게만. 대시보드로 가는 링크 없음. */}
          {showSupportAccess ? (
            <SupportAccessRow copy={getDictionary(session.user.preferredLanguage).supportAccess} href="/mobile/settings/integrations/support-access" pendingCount={supportPending} />
          ) : null}
        </div>
      </SplitList>
    </MobileShell>
  );
}
