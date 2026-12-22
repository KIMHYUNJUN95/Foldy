import { MobileShell } from "@/components/shell/mobile-shell";
import { ChannelPanel } from "@/components/integrations/channel-panel";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { channelPanelDisplay } from "@/components/integrations/screen-display";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › 알림 채널 하나(0-I ①, 문서 56) — 줄인 상세: 상태 · 「받을 알림 N개 ›」 · 건물 범위 · 발송 언어 · 연결 해제.
// 받을 알림 고르기는 다음 화면(`/events`), 채널 바꾸기는 BottomSheet.
export default async function MobileChannelPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  // 목록의 「채널 선택 필요」 줄에서 오면 채널 고르기 시트를 편 채로 연다.
  const openPicker = (await searchParams)?.change === "1";
  const base = "/mobile/settings/integrations";
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession(`${base}/channels/${id}`);
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false })]);
  const panel = channelPanelDisplay(await loadChannelScreen(session, data.slack, data.slackFailed), id);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={panel ? panel.name : copy.channels.group} wide>
      <div className="itg itg-m">
        {panel ? (
          <ChannelPanel {...panel} copy={copy} eventsHref={`${base}/channels/${panel.channel.id}/events`} listHref={base} openPicker={openPicker} variant="mobile" />
        ) : (
          <p className="itg-note">{copy.channels.notFound}</p>
        )}
      </div>
    </MobileShell>
  );
}
