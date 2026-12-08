import { MobileShell } from "@/components/shell/mobile-shell";
import { SlackPanel } from "@/components/integrations/slack-panel";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { parseSlackFocus } from "@/lib/integrations/status-rules";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › Slack(PMS 0-C-3, 문서 56) — PC 오른쪽 패널과 같은 SlackPanel(채널 고르기는 BottomSheet).
export default async function MobileSlackIntegrationPage({ searchParams }: { searchParams?: Promise<Record<string, string | string[] | undefined>> }) {
  const focus = parseSlackFocus(((await searchParams) ?? {}).focus);
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession("/mobile/settings/integrations/slack");
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([
    navBadgesPromise,
    loadIntegrationsScreen(session.organization.id, { slack: true, beds24: false }),
  ]);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={copy.slackName} wide>
      <div className="itg itg-m">
        <SlackPanel
          copy={copy}
          status={data.slack}
          automationTargetNames={data.automationTargets}
          canManage={session.capabilities.includes("integrations.manage")}
          variant="mobile"
          focus={focus}
        />
      </div>
    </MobileShell>
  );
}
