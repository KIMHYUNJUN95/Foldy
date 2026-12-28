import { Plus } from "lucide-react";
import { redirect } from "next/navigation";

import { MobileShell } from "@/components/shell/mobile-shell";
import { AddChannelButton } from "@/components/integrations/add-channel-flow";
import { SlackPanel, type SlackPanelView } from "@/components/integrations/slack-panel";
import "@/components/integrations/integrations.css";
import { addWebhookConfig, loadWebhookScreen, slackHubDisplay, targetRowsDisplay } from "@/components/integrations/screen-display";
import { sessionHasFeature } from "@/config/features";
import { getDictionary } from "@/lib/i18n";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { slackSubViewFallsBack } from "@/lib/integrations/report-slots";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import type { SlackRowFocus } from "@/lib/integrations/status-rules";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../gate";

const BASE = "/mobile/settings/integrations";

// 모바일 Slack 세 화면(상세 · 리포트 채널 하나 · 예비 웹훅 URL)이 같은 자료로 같은 SlackPanel 을 그린다 — 어느 화면인지만 `view` 로 다르다.
export async function MobileSlackScreen({ path, view, focus }: { path: string; view: SlackPanelView; focus: SlackRowFocus | null }) {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession(path);
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false })]);
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const webhookData = await loadWebhookScreen(session, channelData);
  const canManage = session.capabilities.includes("integrations.manage");
  const hub = slackHubDisplay({
    copy,
    slack: data.slack,
    automationTargetNames: data.automationTargets,
    channelData,
    timezone: webhookData.timezone,
    dailyReportOn: sessionHasFeature(session, "work_report"),
    canManage,
    channelHref: (id, openPicker) => `${BASE}/channels/${id}${openPicker ? "?change=1" : ""}`,
  });
  // 열 수 없는 하위 화면(모르는 리포트 자리 · 바꿀 권한 없는 예비 웹훅)은 Slack 상세로 — 같은 화면이 두 번 쌓이지 않게.
  // Slack 상태를 못 읽었으면 옮기지 않는다 — SlackPanel 이 그 자리에서 「불러오지 못함」을 보인다.
  if (slackSubViewFallsBack({ view, reportSlots: hub.reportSlots, canManage, slackFailed: data.slackFailed })) {
    redirect(`${BASE}/slack`);
  }

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={copy.slackName} wide>
      <div className="itg itg-m">
        <SlackPanel
          copy={copy}
          status={data.slack}
          automationTargetNames={data.automationTargets}
          canManage={canManage}
          variant="mobile"
          focus={focus}
          hub={hub}
          hrefs={{ slack: `${BASE}/slack`, report: `${BASE}/slack/reports/`, backup: `${BASE}/slack/backup` }}
          view={view}
          // 채널 설정을 못 읽어도 단추를 꺼서 남긴다 — 이미 열린 시트(고른 채널 · 단계)가 새로 고침에 내려가 만든 자리를 지우지 않게.
          addSlot={
            canManage ? (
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
                slackDirect
                triggerClassName="itg-btn is-sm"
                triggerDisabled={channelData.settings === null}
                triggerDescribedBy="itg-slack-alerts-failed"
              >
                <Plus aria-hidden="true" />
                {copy.channels.add}
              </AddChannelButton>
            ) : null
          }
        />
      </div>
    </MobileShell>
  );
}
