import { MobileShell } from "@/components/shell/mobile-shell";
import { Beds24Panel } from "@/components/integrations/beds24-panel";
import "@/components/integrations/integrations.css";
import { getDictionary } from "@/lib/i18n";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getMobileNavBadges } from "@/lib/nav-badges";

import { requireIntegrationsSession } from "../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › Beds24(PMS 0-C-3, 문서 56) — PC 오른쪽 패널과 같은 Beds24Panel(① 코드 넣기 → ② 확인 → ③ 끝).
export default async function MobileBeds24IntegrationPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireIntegrationsSession("/mobile/settings/integrations/beds24");
  const copy = getDictionary(session.user.preferredLanguage).integrations;
  const [navBadges, data] = await Promise.all([
    navBadgesPromise,
    loadIntegrationsScreen(session.organization.id, { slack: false, beds24: true }),
  ]);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={copy.beds24Name} wide>
      <div className="itg itg-m">
        <Beds24Panel copy={copy} status={data.beds24} />
      </div>
    </MobileShell>
  );
}
