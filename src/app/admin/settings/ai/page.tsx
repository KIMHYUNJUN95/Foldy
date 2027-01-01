import { redirect } from "next/navigation";

import { getAiSettingsPage } from "@/actions/ai-setup";
import { getYuraBundleLevelsAction } from "@/actions/yura-actions";
import { getYuraMemoryEnabledAction } from "@/actions/yura-chat";
import {
  AI_SETUP_PATH,
  resumeStep,
} from "@/components/admin/ai-setup/ai-setup-view";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import {
  SettingsSubnav,
  supportAccessTabProps,
} from "@/components/admin/settings/settings-subnav";
import { AiSettingsScreen } from "@/components/ai-settings/ai-settings-screen";
import { AdminShell } from "@/components/shell/admin-shell";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { requireAdminSession } from "@/lib/admin-session";
import {
  aiSettingsAccess,
  aiUsageMonth,
  aiUsageResetMonth,
} from "@/lib/ai/ai-settings-model";
import { pickAiSettingsState, pickYuraLevels } from "@/components/ai-settings/ai-settings-pick";
import { getDictionary } from "@/lib/i18n";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { getOrgLocale } from "@/lib/org-locale";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { hasOrganizationContext } from "@/lib/session";
import { getYuraLevelsCopy } from "@/lib/yura-levels-i18n";
import { getYuraMemorySettingsCopy } from "@/lib/yura-memory-settings-i18n";

import "@/components/admin/settings/settings-white.css";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/ai-setup/ai-setup.css";
import "@/components/ai-settings/ai-settings.css";

export const dynamic = "force-dynamic";

// Admin · 설정 › AI(51a §12-1, 2026-12-18) — 회사 AI 켜고 멈추기 · AI를 쓰는 곳 · 동의 · 이번 달 사용량(%와 횟수, 돈 없음).
// 어드민 · 매니저(보기 · 멈추기)만. 다시 켜기 · 동의 거두기는 어드민만이고 서버 액션이 다시 거른다. 스태프는 탭도 없다.
export default async function AdminAiSettingsPage() {
  const session = await requireAdminSession();
  if (!hasOrganizationContext(session)) {
    redirect("/admin/settings?error=forbidden");
  }
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const access = aiSettingsAccess(session.capabilities, session.supportMode);

  const subnav = (
    <SettingsSubnav
      {...supportAccessTabProps(session)}
      active="ai"
      settings={settings}
      showOrganization={session.user.platformOperator}
      showPayroll={session.capabilities.includes("payroll.manage")}
      showAttendance={session.capabilities.includes("attendance.settings")}
      showIntegrations={canOpenIntegrationsSettings(session)}
      showSalesCalendar={canWriteOpsCalendar(session)}
      showProperties
      showNotifications
      payrollLabel={getPayrollSettingsCopy(locale).tab}
    />
  );

  if (!access.view) {
    return (
      <AdminShell activeItem="settings" title={settings.settingsTitle}>
        <div className="stw">
          {subnav}
          <AdminNoAccess
            title={dictionary.admin.shared.noAccessTitle}
            body={dictionary.admin.shared.noAccessBody}
          />
        </div>
      </AdminShell>
    );
  }

  const [page, orgLocale, memory, levels] = await Promise.all([
    getAiSettingsPage().catch(() => null),
    getOrgLocale(session.organization.id).catch(() => null),
    // 회사 설정 「유라 기억」(51b §11-2) — 못 읽으면 그 줄만 빠진다.
    getYuraMemoryEnabledAction().catch(() => null),
    getYuraBundleLevelsAction().catch(() => null),
  ]);
  const now = new Date();
  const copy = dictionary.aiSetup;

  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        {subnav}
        {page?.ok ? (
          <AiSettingsScreen
            copy={{
              s: dictionary.aiSettings,
              setup: {
                on: copy.on,
                ask: copy.ask,
                consent: copy.consent,
                band: copy.band,
              },
              errors: copy.errors,
              yura: getYuraMemorySettingsCopy(locale),
              levels: getYuraLevelsCopy(locale),
            }}
            state={pickAiSettingsState(page.state)}
            usage={page.usage}
            access={access}
            yura={
              memory?.ok
                ? {
                    memoryEnabled: memory.data.enabled,
                    canManage: memory.data.canManage,
                  }
                : null
            }
            yuraLevels={pickYuraLevels(levels)}
            variant="pc"
            localeTag={adminLocaleTag(locale)}
            timeZone={orgLocale?.timezone ?? null}
            month={aiUsageMonth(now)}
            resetMonth={aiUsageResetMonth(now)}
            resumeHref={`${AI_SETUP_PATH}?step=${resumeStep(page.state)}`}
          />
        ) : (
          <div className="stw-empty" role="alert">
            {dictionary.aiSettings.loadFailed}
          </div>
        )}
      </div>
    </AdminShell>
  );
}
