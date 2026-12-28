import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import { MobileShell } from "@/components/shell/mobile-shell";
import { ChannelPanel } from "@/components/integrations/channel-panel";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { channelPanelDisplay, loadWebhookScreen, webhookMissText, webhookPanelDisplay } from "@/components/integrations/screen-display";
import { WebhookPanel } from "@/components/integrations/webhook-panel";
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
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const panel = channelPanelDisplay(channelData, id);
  // 웹훅(0-I D)도 같은 주소 — Slack 채널이 아니면 웹훅에서 찾는다. 발송 기록은 다음 화면(`/log`), URL 변경은 BottomSheet.
  const webhookData = panel ? null : await loadWebhookScreen(session, channelData);
  const webhook = webhookData ? webhookPanelDisplay(webhookData, channelData, id) : null;

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={panel?.name ?? webhook?.name ?? copy.channels.group} wide>
      <div className="itg itg-m">
        {panel ? (
          <>
            {/* 태블릿 오른쪽 칸에서만 보이는 「‹ Slack」(폰은 스와이프 뒤로) */}
            <Link className="itg-paneback" href={`${base}/slack`} replace>
              <ChevronLeft aria-hidden="true" size={20} />
              {copy.slackName}
            </Link>
            <ChannelPanel {...panel} workspaceName={null} copy={copy} eventsHref={`${base}/channels/${panel.channel.id}/events`} listHref={`${base}/slack`} openPicker={openPicker} variant="mobile" />
          </>
        ) : webhook ? (
          <>
            {/* 태블릿 오른쪽 칸에서만 보이는 「‹ 웹훅」(폰은 스와이프 뒤로) */}
            <Link className="itg-paneback" href={`${base}/webhooks`} replace>
              <ChevronLeft aria-hidden="true" size={20} />
              {webhook.wh.name}
            </Link>
            <WebhookPanel {...webhook} copy={copy} eventsHref={`${base}/channels/${webhook.hook.id}/events`} listHref={`${base}/webhooks`} logHref={`${base}/channels/${webhook.hook.id}/log`} variant="mobile" />
          </>
        ) : (
          <p className="itg-note">{webhookData ? webhookMissText(webhookData, copy.channels.notFound, channelData) : copy.channels.notFound}</p>
        )}
      </div>
    </MobileShell>
  );
}
