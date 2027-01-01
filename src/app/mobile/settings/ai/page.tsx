import { getAiSettingsPage } from "@/actions/ai-setup";
import { getYuraBundleLevelsAction } from "@/actions/yura-actions";
import { getYuraMemoryEnabledAction } from "@/actions/yura-chat";
import { pickAiSettingsState, pickYuraLevels } from "@/components/ai-settings/ai-settings-pick";
import { AiSettingsScreen } from "@/components/ai-settings/ai-settings-screen";
import { MobileShell } from "@/components/shell/mobile-shell";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import {
  aiSettingsAccess,
  aiUsageMonth,
  aiUsageResetMonth,
} from "@/lib/ai/ai-settings-model";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOrgLocale } from "@/lib/org-locale";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";
import { getYuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";

import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/ai-setup/ai-setup.css";
import "@/components/ai-settings/ai-settings.css";

import { requireAiSettingsSession } from "./gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › AI(51a §12-1, 2026-12-18) — PC 와 같은 내용 · 같은 조작(멈추기 · 다시 켜기 · 동의 거두기).
// 폰은 한 줄(머리 · 멈추기 · 사용량 · 쓰는 곳 · 동의), 태블릿은 두 칸. 세팅 마법사는 PC 만 — 대시보드로 가는 링크는 두지 않는다.
export default async function MobileAiSettingsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireAiSettingsSession("/mobile/settings/ai");
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const copy = dictionary.aiSettings;
  const setup = dictionary.aiSetup;
  const [navBadges, page, orgLocale, memory, levels] = await Promise.all([
    navBadgesPromise,
    getAiSettingsPage().catch(() => null),
    getOrgLocale(session.organization.id).catch(() => null),
    // 회사 설정 「유라 기억」(51b §11-2) — 못 읽으면 그 줄만 빠진다.
    getYuraMemoryEnabledAction().catch(() => null),
    getYuraBundleLevelsAction().catch(() => null),
  ]);
  const now = new Date();

  return (
    <MobileShell
      activeItem="ai-settings"
      badges={navBadges}
      title={copy.title}
      wide
    >
      <div className="ais-m">
        <h1 className="ais-m__title" data-large-title="">
          {copy.title}
        </h1>
        {page?.ok ? (
          <AiSettingsScreen
            copy={{
              s: copy,
              setup: {
                on: setup.on,
                ask: setup.ask,
                consent: setup.consent,
                band: setup.band,
              },
              errors: setup.errors,
              yura: getYuraMemorySettingsCopy(locale),
              levels: getYuraLevelsCopy(locale),
            }}
            state={pickAiSettingsState(page.state)}
            usage={page.usage}
            access={aiSettingsAccess(session.capabilities, session.supportMode)}
            yura={
              memory?.ok
                ? {
                    memoryEnabled: memory.data.enabled,
                    canManage: memory.data.canManage,
                  }
                : null
            }
            yuraLevels={pickYuraLevels(levels)}
            variant="mobile"
            localeTag={adminLocaleTag(locale)}
            timeZone={orgLocale?.timezone ?? null}
            month={aiUsageMonth(now)}
            resetMonth={aiUsageResetMonth(now)}
            resumeHref=""
          />
        ) : (
          <p className="ais-loadfail" role="alert">
            {copy.loadFailed}
          </p>
        )}
      </div>
    </MobileShell>
  );
}
