import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { IntegrationsList } from "@/components/integrations/integrations-list";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "./gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결(PMS 0-C-3, 문서 56) — 목록 한 화면. 줄을 누르면 Slack / Beds24 상세.
// 태블릿은 SplitList 로 목록 + 오른쪽 상세 칸(`integrations` 패턴), 폴드는 `wide` + integrations.css 폴드 규칙(가운데 640px 읽기 칸).
export default async function MobileIntegrationsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession("/mobile/settings/integrations");
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([navBadgesPromise, loadIntegrationsScreen(session.organization.id)]);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={copy.title} split wide>
      <SplitList detail="integrations">
        <div className="itg itg-m">
          <h1 className="itg-title" data-large-title="">{copy.title}</h1>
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
          />
        </div>
      </SplitList>
    </MobileShell>
  );
}
