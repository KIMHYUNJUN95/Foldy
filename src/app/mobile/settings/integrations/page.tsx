import { navTerms } from "@/lib/navigation-terms";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { IntegrationsList } from "@/components/integrations/integrations-list";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { loadWebhookScreen, serviceListDisplay } from "@/components/integrations/screen-display";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { SupportAccessRow } from "@/components/support-access/support-access-row";
import { canManageSupportAccess } from "@/lib/support-access";
import { loadSupportAccessView } from "@/lib/support-access-server";

import { requireIntegrationsSession } from "./gate";

export const dynamic = "force-dynamic";

const BASE = "/mobile/settings/integrations";

// 모바일 설정 › 연결(PMS 0-C-3, 문서 56) — 목록 한 화면(서비스마다 한 줄). 줄을 누르면 Slack / 웹훅 / Beds24 상세.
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
  // 웹훅(0-I D) — 웹훅 줄의 상태(가장 나쁜 것 한 칸). 줄은 웹훅 목록 화면으로.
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
            rows={serviceListDisplay({
              copy,
              data,
              channelData,
              webhookData,
              canManage,
              hrefs: {
                slack: `${BASE}/slack`,
                beds24: `${BASE}/beds24`,
                webhooks: `${BASE}/webhooks`,
              },
            })}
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
