import { ChevronLeft, Plus } from "lucide-react";
import Link from "next/link";
import { redirect } from "next/navigation";

import { AdminShell } from "@/components/shell/admin-shell";
import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import { AddChannelFlow } from "@/components/integrations/add-channel-flow";
import { Beds24Panel } from "@/components/integrations/beds24-panel";
import { ChannelPanel } from "@/components/integrations/channel-panel";
import { IntegrationsList } from "@/components/integrations/integrations-list";
import { SlackPanel } from "@/components/integrations/slack-panel";
import "@/components/admin/settings/settings-white.css";
import "@/components/integrations/integrations.css";
import { requireAdminSession } from "@/lib/admin-session";
import { getDictionary } from "@/lib/i18n";
import {
  addWebhookConfig,
  channelPanelDisplay,
  loadWebhookScreen,
  serviceListDisplay,
  slackHubDisplay,
  targetRowsDisplay,
  type ServiceKey,
  webhookHubDisplay,
  webhookPanelDisplay,
  webhookMissText,
} from "@/components/integrations/screen-display";
import { WebhookListPanel } from "@/components/integrations/webhook-list-panel";
import { WebhookPanel } from "@/components/integrations/webhook-panel";
import { loadChannelScreen } from "@/lib/integrations/channel-screen";
import { loadIntegrationsScreen } from "@/lib/integrations/screen-data";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { parseSlackFocus } from "@/lib/integrations/status-rules";
import { addCancelHref, addView, pcSelectedService } from "@/lib/integrations/add-entry";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { hasOrganizationContext } from "@/lib/session";
import { sessionHasFeature } from "@/config/features";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

// Admin · 설정 › 외부 서비스 연동(PMS 0-C-3, 문서 56) — 왼쪽 목록(서비스마다 한 줄: 알림 · 자동화 / 예약 · 가격) + 오른쪽 패널.
// 보기 = integrations.read(없으면 설정 첫 화면으로), 바꾸기 = integrations.manage(없으면 단추 없이 읽기만 — 액션도 다시 막는다).
// 알림 채널(0-I ①): `?item=channel&id=<채널>` = 채널 상세(받을 알림 · 조건 · 범위 · 언어), `?item=add` = 채널 추가(`&service=webhook` = 웹훅 길부터).
// 웹훅 목록(연동 목록 개편 ③): `?item=webhooks` = 웹훅마다 한 줄 → 기존 상세(`?item=channel&id=`). `?item=add&service=slack` = Slack 안 2단계 추가.
// Slack 상세(연동 목록 개편 ②): `?item=slack&report=<자리>` = 리포트 채널 상세, `?item=slack&backup=1` = 예비 웹훅 URL, `&focus=` = 그 자리 줄 강조.
// Slack 설치가 끝나면 콜백이 `?slack=<code>` 로 돌려보낸다 → Slack 패널을 열고 그 결과 한 줄을 보인다.
export default async function AdminIntegrationsSettingsPage({ searchParams }: PageProps) {
  const session = await requireAdminSession();
  if (!canOpenIntegrationsSettings(session)) {
    redirect("/admin/settings?error=forbidden");
  }

  const params = (await searchParams) ?? {};
  const slackFlash = firstParam(params.slack) ?? null;
  const itemParam = firstParam(params.item);
  const selected: "slack" | "beds24" | null = itemParam === "slack" || itemParam === "beds24" ? itemParam : slackFlash ? "slack" : null;

  const focus = parseSlackFocus(params.focus);

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const settings = dictionary.admin.settings;
  const copy = dictionary.integrations;
  const canManage = session.capabilities.includes("integrations.manage");

  const data = await loadIntegrationsScreen(session.organization.id);
  const channelData = await loadChannelScreen(session, data.slack, data.slackFailed);
  const channelId = itemParam === "channel" ? (firstParam(params.id) ?? null) : null;
  const panel = channelPanelDisplay(channelData, channelId);
  // 웹훅(0-I D)도 알림 채널 — 같은 주소(`?item=channel&id=`)로 열고, Slack 채널이 아니면 웹훅에서 찾는다.
  const webhookData = await loadWebhookScreen(session, channelData);
  const webhookPanel = panel ? null : webhookPanelDisplay(webhookData, channelData, channelId);
  const serviceParam = firstParam(params.service);
  // 한도 · 못 읽음은 흐름이 처음 열릴 때 한 번만 본다 — 새로 고침에 막힘으로 바뀌어도 열린 흐름(서명 키 · 초안)을 내리지 않는다. 규칙은 `addView`.
  const view =
    itemParam === "add" ? addView({ service: serviceParam, canManage, settingsLoaded: channelData.settings !== null }) : null;
  const adding = view !== null && view !== "webhook-list" && view !== "slack-hub";
  // 오른쪽에 열린 것이 속한 서비스 줄을 칠한다 — Slack 채널 · Slack 추가 → Slack, 웹훅 · 웹훅 추가(막혀도) → 웹훅.
  const webhookList = itemParam === "webhooks" || view === "webhook-list";
  const selectedService: ServiceKey | null = pcSelectedService({ webhookOpen: Boolean(webhookPanel) || webhookList, slackChannelOpen: Boolean(panel), view, selected });
  const BASE = "/admin/settings/integrations";
  const reportParam = firstParam(params.report) ?? null;
  const slackView = reportParam ? ({ kind: "report", slot: reportParam } as const) : firstParam(params.backup) === "1" ? ({ kind: "backup" } as const) : null;
  const hub = slackHubDisplay({
    copy,
    slack: data.slack,
    automationTargetNames: data.automationTargets,
    channelData,
    timezone: webhookData.timezone,
    dailyReportOn: sessionHasFeature(session, "work_report"),
    canManage,
    channelHref: (id, openPicker) => `${BASE}?item=channel&id=${id}${openPicker ? "&change=1" : ""}`,
  });
  const webhookHub = webhookList ? webhookHubDisplay({ copy, webhookData, channelData, canManage, href: (id) => `${BASE}?item=channel&id=${id}` }) : null;
  const webhookBack = (
    <Link className="itg-back" href={`${BASE}?item=webhooks`}>
      <ChevronLeft aria-hidden="true" size={16} />
      {webhookData.wh.name}
    </Link>
  );
  const slackBack = (
    <Link className="itg-back" href={`${BASE}?item=slack`}>
      <ChevronLeft aria-hidden="true" size={16} />
      {copy.slackName}
    </Link>
  );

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
            {data.slackFailed || data.beds24Failed ? (
              <p className="itg-alert itg-list-alert" role="status">
                {data.slackFailed && data.beds24Failed ? copy.loadFailed : copy.loadPartial}
              </p>
            ) : null}
            <IntegrationsList
              copy={copy}
              selected={selectedService}
              rows={serviceListDisplay({
                copy,
                data,
                channelData,
                webhookData,
                canManage,
                hrefs: {
                  slack: `${BASE}?item=slack`,
                  beds24: `${BASE}?item=beds24`,
                  webhooks: `${BASE}?item=webhooks`,
                },
              })}
            />
          </div>
          <aside
            className="stw-panel"
            key={`${selected ?? itemParam ?? "none"}:${focus ?? ""}:${channelId ?? ""}:${firstParam(params.change) ?? ""}:${view ?? ""}:${reportParam ?? ""}:${slackView?.kind ?? ""}`}
          >
            {panel ? (
              <>
                {slackBack}
                <ChannelPanel {...panel} workspaceName={null} copy={copy} listHref={`${BASE}?item=slack`} openPicker={firstParam(params.change) === "1"} variant="pc" />
              </>
            ) : webhookPanel ? (
              <>
                {webhookBack}
                <WebhookPanel {...webhookPanel} copy={copy} listHref={`${BASE}?item=webhooks`} variant="pc" />
              </>
            ) : channelId ? (
              <p className="itg-note">{webhookMissText(webhookData, copy.channels.notFound, channelData)}</p>
            ) : adding && view ? (
              <AddChannelFlow
                targets={targetRowsDisplay(channelData)}
                takenSlackIds={channelData.takenSlackIds}
                bundles={channelData.settings?.bundles ?? []}
                copy={copy}
                detailBase={`${BASE}?item=channel&id=`}
                eventTitles={channelData.eventTitles}
                settingsLoaded={channelData.settings !== null}
                slackHref={`${BASE}?item=slack`}
                slackLive={channelData.slackLive}
                webhook={addWebhookConfig(webhookData, channelData)}
                slackBack={slackBack}
                slackDirect={view === "slack"}
                webhookDirect={view === "webhook"}
                webhookBack={webhookBack}
                cancelHref={addCancelHref(BASE, view)}
              />
            ) : webhookHub ? (
              <WebhookListPanel
                copy={copy}
                name={webhookData.wh.name}
                data={webhookHub}
                addSlot={
                  <Link className="itg-btn is-sm" href={`${BASE}?item=add&service=webhook`}>
                    <Plus aria-hidden="true" />
                    {copy.webhookHub.add}
                  </Link>
                }
              />
            ) : selected === "slack" || view === "slack-hub" ? (
              <SlackPanel
                copy={copy}
                status={data.slack}
                automationTargetNames={data.automationTargets}
                canManage={canManage}
                flashCode={slackFlash}
                focus={focus}
                variant="pc"
                hub={hub}
                hrefs={{
                  slack: `${BASE}?item=slack`,
                  report: `${BASE}?item=slack&report=`,
                  backup: `${BASE}?item=slack&backup=1`,
                }}
                view={slackView}
                addSlot={
                  canManage && channelData.settings ? (
                    <Link className="itg-btn is-sm" href={`${BASE}?item=add&service=slack`}>
                      <Plus aria-hidden="true" />
                      {copy.channels.add}
                    </Link>
                  ) : null
                }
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
