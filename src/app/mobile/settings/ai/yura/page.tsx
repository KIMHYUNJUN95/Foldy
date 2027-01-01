import { redirect } from "next/navigation";

import { getYuraBundleLevelsAction } from "@/actions/yura-actions";
import { pickYuraLevels } from "@/components/ai-settings/ai-settings-pick";
import { YuraLevelsScreen } from "@/components/ai-settings/yura-levels-screen";
import { MobileShell } from "@/components/shell/mobile-shell";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";
import { getYuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";

import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/ai-setup/ai-setup.css";
import "@/components/ai-settings/ai-settings.css";

import { requireAiSettingsSession } from "../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › AI › 유라가 할 수 있는 일(51b §11-5) — 폰 · 폴드에서 한 줄을 누르면 오는 화면. 태블릿은 설정 › AI 에 바로 펼쳐져 있고,
// 이 주소로 들어와도(회전 · 링크) 같은 줄들이 두 칸으로 나온다.
export default async function MobileYuraLevelsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireAiSettingsSession("/mobile/settings/ai/yura");
  const locale = session.user.preferredLanguage;
  const copy = getYuraLevelsCopy(locale);
  const [navBadges, loaded] = await Promise.all([navBadgesPromise, getYuraBundleLevelsAction().catch(() => null)]);
  const data = pickYuraLevels(loaded);
  // 볼 수 없는 세션(Foldy 운영팀 지원 보기)에는 이 화면이 없다.
  if (!data) redirect("/mobile/settings/ai");

  return (
    <MobileShell activeItem="ai-settings" badges={navBadges} title={copy.title} wide>
      <div className="ais-m">
        <h1 className="ais-m__title" data-large-title="">
          {copy.title}
        </h1>
        <YuraLevelsScreen copy={copy} data={data} errors={getDictionary(locale).aiSetup.errors} managerNote={getYuraMemorySettingsCopy(locale).managerNote} />
      </div>
    </MobileShell>
  );
}
