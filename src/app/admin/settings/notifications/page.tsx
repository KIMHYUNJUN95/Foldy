import { redirect } from "next/navigation";

import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import "@/components/admin/settings/settings-white.css";
import { NotificationSettingsScreen } from "@/components/notification-settings/notification-settings-screen";
import "@/components/notification-settings/notification-settings.css";
import { AdminShell } from "@/components/shell/admin-shell";
import { requireAdminSession } from "@/lib/admin-session";
import { notificationSettingsCopy } from "@/lib/notifications/terms";
import { getDictionary } from "@/lib/i18n";
import { readNativeNotificationSettingsForSession } from "@/lib/notifications/native-settings-core";
import { loadNotificationSettingsView } from "@/lib/notifications/settings-view";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { hasOrganizationContext } from "@/lib/session";

export const dynamic = "force-dynamic";

// Admin · 설정 › 알림(N4 · B1, 문서 24a · 24b) — 왼쪽 목차 · 오른쪽 내용(모바일과 같은 항목). 회사 알림은 목차 마지막 줄 → `?view=company`
// (왼쪽 = 묶음 줄 · 오른쪽 = 고른 묶음 편집 + 「저장하지 않은 변경 N곳」 막대).
// 내 알림은 회사가 있는 관리자 누구나. 회사 알림 칸은 `automation.manage` 일 때만 데이터가 오고(화면) 저장 액션이 다시 막는다.
// 대시보드 → 모바일 링크는 두지 않는다(「따라가는 것」은 개수만).
export default async function AdminNotificationSettingsPage() {
  const session = await requireAdminSession();
  if (!hasOrganizationContext(session)) {
    redirect("/admin/settings?error=forbidden");
  }
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const [view, native] = await Promise.all([loadNotificationSettingsView(session), readNativeNotificationSettingsForSession(session)]);
  if (!native.ok) throw new Error(`notification native settings: ${native.errorKey}`);

  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        <SettingsSubnav
          {...supportAccessTabProps(session)}
          active="notifications"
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
        <NotificationSettingsScreen copy={notificationSettingsCopy(dictionary, session.user.preferredLanguage)} locale={locale} native={native.settings} variant="admin" view={view} />
      </div>
    </AdminShell>
  );
}
