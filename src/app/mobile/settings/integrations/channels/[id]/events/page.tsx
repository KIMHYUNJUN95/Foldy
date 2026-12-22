import { MobileShell } from "@/components/shell/mobile-shell";
import { ChannelPanel } from "@/components/integrations/channel-panel";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { channelPanelDisplay } from "@/components/integrations/screen-display";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../../../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › 알림 채널 › 받을 알림(0-I ①, 문서 56) — 묶음별 체크(바로 저장), 조건은 BottomSheet.
export default async function MobileChannelEventsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const base = "/mobile/settings/integrations";
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession(`${base}/channels/${id}/events`);
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false })]);
  const panel = channelPanelDisplay(await loadChannelScreen(session, data.slack, data.slackFailed), id);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={panel ? copy.channels.eventsScreenTitle : copy.channels.group} wide>
      <div className="itg itg-m">
        {panel ? (
          <ChannelPanel {...panel} copy={copy} listHref={`${base}/channels/${panel.channel.id}`} variant="mobile-events" />
        ) : (
          <p className="itg-note">{copy.channels.notFound}</p>
        )}
      </div>
    </MobileShell>
  );
}
