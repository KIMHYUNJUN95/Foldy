import { redirect } from "next/navigation";

import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import "@/components/admin/settings/settings-white.css";
import { AdminShell } from "@/components/shell/admin-shell";
import { SupportAccessScreen } from "@/components/support-access/support-access-screen";
import { requireAdminSession } from "@/lib/admin-session";
import { getDictionary } from "@/lib/i18n";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { hasOrganizationContext } from "@/lib/session";
import { canManageSupportAccess } from "@/lib/support-access";
import { loadSupportAccessView } from "@/lib/support-access-server";

export const dynamic = "force-dynamic";

// Admin · 설정 › Foldy 지원 접근(0-G G5, 17e §6-4) — 어드민 단계만. 서버가 여기서 한 번, 액션 · DB 함수가 다시 막는다.
// 대시보드 → 모바일 링크는 두지 않는다(모바일은 자기 설정 › 연결에서).
export default async function AdminSupportAccessPage() {
  const session = await requireAdminSession();
  if (!hasOrganizationContext(session) || !canManageSupportAccess(session)) {
    redirect("/admin/settings?error=forbidden");
  }
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const copy = dictionary.supportAccess;
  const loaded = await loadSupportAccessView(session);

  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        <SettingsSubnav
          {...supportAccessTabProps(session)}
          active="support-access"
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
        {loaded.ok ? (
          <SupportAccessScreen copy={copy} language={locale} variant="admin" view={loaded.view} />
        ) : (
          <div className="stw-empty" role="alert">
            {loaded.reason === "forbidden" ? settings.errors.forbidden : copy.loadFailed}
          </div>
        )}
      </div>
    </AdminShell>
  );
}
