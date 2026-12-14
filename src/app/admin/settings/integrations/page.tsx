import { redirect } from "next/navigation";

import { AdminShell } from "@/components/shell/admin-shell";
import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import { Beds24Panel } from "@/components/integrations/beds24-panel";
import { IntegrationsList, type IntegrationItem } from "@/components/integrations/integrations-list";
import { SlackPanel } from "@/components/integrations/slack-panel";
import "@/components/admin/settings/settings-white.css";
import "@/components/integrations/integrations.css";
import { requireAdminSession } from "@/lib/admin-session";
import { getDictionary } from "@/lib/i18n";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { parseSlackFocus } from "@/lib/integrations/status-rules";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { hasOrganizationContext } from "@/lib/session";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// Admin · 설정 › 연결(PMS 0-C-3, 문서 56) — 왼쪽 목록(알림 보내기 · 예약 · 가격) + 오른쪽 패널(Slack / Beds24 상세).
// 보기 = integrations.read(없으면 설정 첫 화면으로), 바꾸기 = integrations.manage(없으면 단추 없이 읽기만 — 액션도 다시 막는다).
// Slack 설치가 끝나면 콜백이 `?slack=<code>` 로 돌려보낸다 → Slack 패널을 열고 그 결과 한 줄을 보인다.
export default async function AdminIntegrationsSettingsPage({ searchParams }: PageProps) {
  const session = await requireAdminSession();
  if (!canOpenIntegrationsSettings(session)) {
    redirect("/admin/settings?error=forbidden");
  }

  const params = (await searchParams) ?? {};
  const slackFlash = firstParam(params.slack) ?? null;
  const itemParam = firstParam(params.item);
  const selected: IntegrationItem | null = itemParam === "slack" || itemParam === "beds24" ? itemParam : slackFlash ? "slack" : null;

  const focus = parseSlackFocus(params.focus);

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const copy = dictionary.integrations;
  const canManage = session.capabilities.includes("integrations.manage");

  const data = await loadIntegrationsScreen(session.organization.id);

  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        <SettingsSubnav
          {...supportAccessTabProps(session)}
          active="integrations"
          settings={settings}
          showOrganization={session.user.platformOperator}
          showPayroll={session.capabilities.includes("payroll.manage")}
          showAttendance={session.capabilities.includes("attendance.settings")}
          showIntegrations
          showSalesCalendar={canWriteOpsCalendar(session)}
          showProperties={hasOrganizationContext(session)}
          showNotifications={hasOrganizationContext(session)}
          payrollLabel={getPayrollSettingsCopy(locale).tab}
        />
        <div className="stw-split itg">
          <div>
            <p className="itg-note" style={{ margin: "0 2px 14px" }}>
              {copy.intro}
            </p>
            {data.slackFailed || data.beds24Failed ? <p className="itg-alert" role="status">{data.slackFailed && data.beds24Failed ? copy.loadFailed : copy.loadPartial}</p> : null}
            <IntegrationsList
              copy={copy}
              slack={data.slack}
              beds24={data.beds24}
              slackFailed={data.slackFailed}
              beds24Failed={data.beds24Failed}
              automationTargetNames={data.automationTargets}
              hrefFor={{ slack: "/admin/settings/integrations?item=slack", beds24: "/admin/settings/integrations?item=beds24" }}
              selected={selected}
              focus={focus}
            />
          </div>
          <aside className="stw-panel" key={`${selected ?? "none"}:${focus ?? ""}`}>
            {selected === "slack" ? (
              <SlackPanel
                copy={copy}
                status={data.slack}
                automationTargetNames={data.automationTargets}
                canManage={canManage}
                flashCode={slackFlash}
                focus={focus}
                variant="pc"
              />
            ) : selected === "beds24" ? (
              <Beds24Panel copy={copy} status={data.beds24} />
            ) : (
              <p className="itg-note">{copy.selectHint}</p>
            )}
          </aside>
        </div>
      </div>
    </AdminShell>
  );
}
