import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus } from "lucide-react";

import { AdminShell } from "@/components/shell/admin-shell";
import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import { AddChannelFlow } from "@/components/integrations/add-channel-flow";
import { Beds24Panel } from "@/components/integrations/beds24-panel";
import { ChannelPanel } from "@/components/integrations/channel-panel";
import { IntegrationsList, type IntegrationItem } from "@/components/integrations/integrations-list";
import { SlackPanel } from "@/components/integrations/slack-panel";
import "@/components/admin/settings/settings-white.css";
import "@/components/integrations/integrations.css";
import { requireAdminSession } from "@/lib/admin-session";
import { getDictionary } from "@/lib/i18n";
import {
  addWebhookConfig,
  channelPanelDisplay,
  channelRowsDisplay,
  loadWebhookScreen,
  targetRowsDisplay,
  webhookPanelDisplay,
  webhookListDisplay,
  webhookMissText,
} from "@/components/integrations/screen-display";
import { WebhookPanel } from "@/components/integrations/webhook-panel";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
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

// Admin · 설정 › 외부 서비스 연동(PMS 0-C-3, 문서 56) — 왼쪽 목록(알림 보내기 · 예약 · 가격) + 오른쪽 패널(Slack / Beds24 상세).
// 보기 = integrations.read(없으면 설정 첫 화면으로), 바꾸기 = integrations.manage(없으면 단추 없이 읽기만 — 액션도 다시 막는다).
// 알림 채널(0-I ①): `?item=channel&id=<채널>` = 채널 상세(받을 알림 · 조건 · 범위 · 언어), `?item=add` = 채널 추가.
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
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const channelId = itemParam === "channel" ? firstParam(params.id) ?? null : null;
  const panel = channelPanelDisplay(channelData, channelId);
  // 웹훅(0-I D)도 알림 채널 — 같은 주소(`?item=channel&id=`)로 열고, Slack 채널이 아니면 웹훅에서 찾는다.
  const webhookData = await loadWebhookScreen(session, channelData);
  const webhookPanel = panel ? null : webhookPanelDisplay(webhookData, channelData, channelId);
  const adding = itemParam === "add" && canManage && channelData.settings !== null;
  const BASE = "/admin/settings/integrations";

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
              channels={{
                rows: channelRowsDisplay(channelData),
                needsChannelQuery: canManage ? "&change=1" : undefined,
                hrefBase: `${BASE}?item=channel&id=`,
                selectedId: panel?.channel.id ?? webhookPanel?.hook.id ?? null,
                webhooks: webhookListDisplay(webhookData, channelData),
                failed: channelData.settings === null,
                addSlot:
                  canManage && channelData.settings ? (
                    <Link className="itg-btn is-pri" href={`${BASE}?item=add`} aria-current={adding ? "true" : undefined}>
                      <Plus aria-hidden="true" />
                      {copy.channels.add}
                    </Link>
                  ) : null,
              }}
            />
          </div>
          <aside className="stw-panel" key={`${selected ?? itemParam ?? "none"}:${focus ?? ""}:${channelId ?? ""}:${firstParam(params.change) ?? ""}`}>
            {panel ? (
              <ChannelPanel {...panel} copy={copy} listHref={BASE} openPicker={firstParam(params.change) === "1"} variant="pc" />
            ) : webhookPanel ? (
              <WebhookPanel {...webhookPanel} copy={copy} listHref={BASE} variant="pc" />
            ) : channelId ? (
              <p className="itg-note">{webhookMissText(webhookData, copy.channels.notFound, channelData)}</p>
            ) : adding && channelData.settings ? (
              <AddChannelFlow
                targets={targetRowsDisplay(channelData)}
                takenSlackIds={channelData.takenSlackIds}
                bundles={channelData.settings.bundles}
                copy={copy}
                detailBase={`${BASE}?item=channel&id=`}
                eventTitles={channelData.eventTitles}
                slackHref={`${BASE}?item=slack`}
                slackLive={channelData.slackLive}
                webhook={addWebhookConfig(webhookData, channelData)}
              />
            ) : selected === "slack" ? (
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
