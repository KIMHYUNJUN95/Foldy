"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition, type ReactNode } from "react";

import {
  createSlackChannel,
  disconnectSlack,
  listSlackChannels,
  recheckSlackTarget,
  saveSlackWebhook,
  setSlackTargetChannel,
  testSlackTarget,
} from "@/actions/slack-integration";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import { automationTargetLabel, automationTargets, slackTargetTone, type SlackRowFocus } from "@/lib/integrations/status-rules";
import type { SlackChannelInfo, SlackIntegrationStatusView } from "@/lib/slack/integration";
import { dotDateOfIso } from "@/lib/users-display";

import type { ChannelDisplayTone } from "./display-rules";
import { backupTargets, isReportSlot, slackAddTriggerShown, slackBrokenNotice, slackHasActiveBackup, slackHeadSubline, slackHubFocusTarget, slackPanelMode, slackReportRowTone } from "@/lib/integrations/report-slots";
import type { SlackHubData } from "./screen-display";
import { ConfirmModal, PaneSubLink, ServiceHead, ToneLabel, useResultToast, type IntegrationsCopy } from "./shared";

/**
 * Slack 상세(PMS 0-C-3) — PC 오른쪽 패널 · 모바일 상세 화면 공용. 문서 56 「Slack」.
 * - 연결(설치 시작 = GET /api/integrations/slack/install) · 알림마다 채널 고르기 · 시험 · 다시 확인 · 끊기 · 웹훅(끝 4자리만).
 * - 채널 고르기: PC 는 줄 아래 펼침, 모바일은 공용 BottomSheet.
 * - 바꾸기 버튼은 canManage 일 때만(서버 액션이 다시 확인한다). 비밀값은 화면에 오지 않는다.
 */

type Status = SlackIntegrationStatusView;
type TargetRow = Status["targets"][number];

const INSTALL_HREF = "/api/integrations/slack/install";
const SLACK_FLASH_CODES = [
  "connected",
  "forbidden",
  "oauth_off",
  "denied",
  "exchange_failed",
  "enterprise_unsupported",
  "state_cookie",
  "state_expired",
  "state_invalid",
  "state_org",
  "state_user",
  "workspace_in_use",
  "secret_failed",
  "save_failed",
  "install_conflict",
] as const;
type SlackFlashCode = (typeof SLACK_FLASH_CODES)[number];

export function isSlackFlashCode(value: unknown): value is SlackFlashCode {
  return typeof value === "string" && (SLACK_FLASH_CODES as readonly string[]).includes(value);
}

export function errorText(copy: IntegrationsCopy, code: string): string {
  const map = copy.slackErrors as Record<string, string>;
  return map[code] ?? copy.slackErrors.failed;
}

/** Slack 상세 안에서 연 화면 — null 이면 첫 화면(알림 채널 · 리포트 채널 · 연결 설정). */
export type SlackPanelView = { kind: "report"; slot: string } | { kind: "backup" } | null;

export function SlackPanel({
  copy,
  status,
  automationTargetNames,
  canManage,
  flashCode,
  variant,
  focus = null,
  hub,
  addSlot = null,
  hrefs,
  view = null,
}: {
  copy: IntegrationsCopy;
  status: Status | null;
  automationTargetNames: string[];
  canManage: boolean;
  flashCode?: string | null;
  variant: "pc" | "mobile";
  /** 목록 · 자동화 화면에서 누른 알림 — 열릴 때 그 자리의 줄로 스크롤하고 옅게 강조한다. */
  focus?: SlackRowFocus | null;
  hub: SlackHubData;
  /** 「채널 추가」 단추 — PC 는 주소 링크, 모바일은 시트. 바꿀 권한이 없거나 열 수 없으면 null. */
  addSlot?: ReactNode;
  /** slack = Slack 첫 화면, report = 리포트 상세 주소 앞부분(자리 이름을 붙인다), backup = 예비 웹훅 화면. */
  hrefs: { slack: string; report: string; backup: string };
  view?: SlackPanelView;
}) {
  const router = useRouter();
  const toast = useResultToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, startDisconnect] = useTransition();
  const [retrying, startRetry] = useTransition();
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);

  const targets = status ? ["daily_report", ...automationTargets(status, automationTargetNames), "ops_alert"] : [];
  // 번호는 리포트 자리 안에서만 센다 — 알림 채널 자리를 건너뛰어 「자동화 채널 3」처럼 띄엄띄엄 되지 않게.
  const automationOnly = hub.reportSlots.filter((t) => t.startsWith("automation."));
  const focusTarget = view ? null : slackHubFocusTarget(focus, targets, hub.reportSlots);
  const connected = status?.connection != null;
  useEffect(() => {
    if (!focusTarget || !connected) return;
    const el = document.querySelector<HTMLElement>(`[data-slack-target="${focusTarget}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "nearest" });
    el.classList.add("is-focus");
    const timer = window.setTimeout(() => el.classList.remove("is-focus"), 1800);
    return () => {
      window.clearTimeout(timer);
      el.classList.remove("is-focus");
    };
  }, [focusTarget, connected]);

  const mode = slackPanelMode(status);
  const connection = status?.connection ?? null;
  const live = mode === "live";
  const broken = mode === "broken";
  const flash = isSlackFlashCode(flashCode) ? flashCode : null;
  const ordinalOf = (target: string) => automationOnly.indexOf(target) + 1;
  const back = <BackLink copy={copy} href={hrefs.slack} variant={variant} />;
  const savedBackups = status ? status.webhooks.filter((w) => Boolean(w.last4)).map((w) => w.target) : [];
  const backupSlots = backupTargets({ dailyReportOn: hub.dailyReportOn, savedTargets: savedBackups });

  if (status && view?.kind === "report" && isReportSlot(view.slot, hub.reportSlots)) {
    return (
      <>
        <ReportDetail
          key={view.slot}
          back={back}
          copy={copy}
          status={status}
          target={view.slot}
          ordinal={ordinalOf(view.slot)}
          canManage={canManage && live}
          variant={variant}
          onToast={toast.show}
        />
        {toast.node}
      </>
    );
  }

  if (status && view?.kind === "backup" && canManage) {
    return (
      <div className="itg-detail">
        {back}
        <ServiceHead kind="slack" name={copy.slackHub.backupTitle} tone={null} detail={null} copy={copy} />
        <p className="itg-note">{copy.webhookHint}</p>
        <WebhookSection copy={copy} status={status} targets={backupSlots} canManage={canManage} onToast={toast.show} />
        {toast.node}
      </div>
    );
  }

  const onDisconnect = () => {
    startDisconnect(async () => {
      let result: Awaited<ReturnType<typeof disconnectSlack>>;
      try {
        result = await disconnectSlack();
      } catch {
        setConfirmOpen(false);
        haptic("error");
        toast.show(copy.resultUnavailable, true);
        return;
      }
      setConfirmOpen(false);
      if (result.ok) {
        haptic("success");
        toast.show(copy.slackDisconnected);
        router.refresh();
      } else {
        haptic("error");
        toast.show(errorText(copy, result.error), true);
      }
    });
  };

  const alertRows = hub.alertRows;
  // 봇이 끊겨도 예비 웹훅을 저장한 자리는 destination.ts 순서대로 웹훅으로 계속 간다(업무일지는 기능이 켜졌을 때만).
  const hasBackup = status ? slackHasActiveBackup({ webhooks: status.webhooks, dailyReportOn: hub.dailyReportOn }) : false;

  // 상태 · 연결이 바뀌어도(못 읽음 · 끊김) 같은 트리를 그린다 — 「알림 채널」 칸과 「채널 추가」(모바일 시트)는 늘 같은 자리에 붙어 있고 숨기기만 한다.
  return (
    <div className="itg-detail">
      <ServiceHead
        kind="slack"
        name={copy.slackName}
        tone={mode === "load_failed" ? "load_failed" : live ? "connected" : broken ? "reconnect" : "off"}
        detail={null}
        sub={slackHeadSubline(connection, copy.connectedOn, dotDateOfIso)}
        copy={copy}
      />

      {mode === "load_failed" ? (
        <div className="itg-alert" role="status">
          <span>{copy.slackStatusFailed}</span>
          <div className="itg-actions">
            <button type="button" className="itg-btn is-pri" disabled={retrying} onClick={() => startRetry(() => router.refresh())}>
              {copy.retry}
            </button>
          </div>
        </div>
      ) : null}

      {flash && status ? (
        <p className={`itg-alert${flash === "connected" ? " is-ok" : ""}`} role="status">
          {copy.slackFlash[flash]}
        </p>
      ) : null}

      {status && !canManage ? <p className="itg-note">{copy.readOnly}</p> : null}

      {broken && status ? (
        <div className="itg-alert" role="status">
          <b>{copy.appRemovedTitle}</b>
          <span>{slackBrokenNotice(copy, hasBackup)}</span>
          {canManage && status.oauthAvailable ? (
            <div className="itg-actions">
              <a className="itg-btn is-pri" href={INSTALL_HREF} target="_top">
                {copy.reconnectSlack}
              </a>
            </div>
          ) : null}
        </div>
      ) : null}

      {status && mode === "off" ? (
        <section className="itg-sec" aria-labelledby="itg-slack-connect">
          <h3 id="itg-slack-connect">{copy.slackConnectTitle}</h3>
          <p>{status.oauthAvailable ? copy.slackConnectBody : copy.slackOauthOff}</p>
          {canManage && status.oauthAvailable ? (
            <div className="itg-actions">
              <a className="itg-btn is-pri" href={INSTALL_HREF} target="_top">
                {copy.slackConnect}
              </a>
            </div>
          ) : null}
        </section>
      ) : null}

      <section className="itg-hub" aria-labelledby="itg-slack-alerts" hidden={!live && !broken}>
        <div className="itg-hub__hd">
          <h3 id="itg-slack-alerts">{alertRows ? copy.slackHub.alertsTitle.replace("{n}", String(alertRows.length)) : copy.channels.group}</h3>
          <span className="itg-hub__add" hidden={!slackAddTriggerShown(mode)}>
            {addSlot}
          </span>
        </div>
        {!live && !broken ? null : alertRows === null ? (
            // 모바일 「채널 추가」 단추가 꺼졌을 때(채널 설정을 못 읽음) 이 줄이 단추의 설명이 된다.
            <p className="itg-note" id="itg-slack-alerts-failed">
              {copy.channels.loadFailed}
            </p>
          ) : alertRows.length === 0 ? <p className="itg-note">{copy.channels.empty}</p> : null}
        {live || broken
          ? alertRows?.map((row) => <HubRow key={row.id} title={row.name} hint={row.hint} tone={row.tone} href={row.href} slot={row.slot} copy={copy} />)
          : null}
      </section>

      {status && (live || broken) && hub.reportSlots.length > 0 ? (
        <section className="itg-hub" aria-labelledby="itg-slack-reports">
          <div className="itg-hub__hd">
            <h3 id="itg-slack-reports">{copy.slackHub.reportsTitle}</h3>
          </div>
          {hub.reportSlots.map((target) => (
            <HubRow
              key={target}
              title={reportTitle(copy, target, ordinalOf(target))}
              hint={reportChannelText(copy, status, target)}
              tone={slackReportRowTone(status, target)}
              // 보기 권한만이면 상세에서 할 일이 없다 — 줄만 보인다.
              href={canManage ? `${hrefs.report}${encodeURIComponent(target)}` : null}
              slot={target}
              copy={copy}
            />
          ))}
        </section>
      ) : null}

      {status ? (
        <section className="itg-hub" aria-labelledby="itg-slack-settings">
          <div className="itg-hub__hd">
            <h3 id="itg-slack-settings">{copy.slackHub.settingsTitle}</h3>
          </div>
          {/* 보기 권한만이면 누르지 못하는 줄 — 예비 웹훅이 있는지(끝자리)만 보인다. */}
          <HubRow title={copy.slackHub.backupTitle} hint={canManage ? copy.slackHub.backupHint : backupStateText(copy, status, backupSlots)} tone={null} href={canManage ? hrefs.backup : null} copy={copy} />
        </section>
      ) : null}

      {canManage && connection && connection.status !== "disconnected" ? (
        <div className="itg-actions">
          <button type="button" className="itg-btn is-danger" onClick={() => setConfirmOpen(true)}>
            {copy.slackDisconnect}
          </button>
        </div>
      ) : null}

      <ConfirmModal
        open={confirmOpen}
        title={copy.slackDisconnectTitle}
        body={hasBackup ? `${copy.slackDisconnectBody} ${copy.slackDisconnectBackup}` : copy.slackDisconnectBody}
        cancelLabel={copy.cancel}
        okLabel={copy.slackDisconnect}
        danger
        pending={disconnecting}
        onCancel={closeConfirm}
        onConfirm={onDisconnect}
      />
      {toast.node}
    </div>
  );
}

/** PC 상세는 「‹ Slack」 링크, 모바일은 태블릿 오른쪽 칸에서만 보이는 한 줄(폰 · 폴드는 밀어서 뒤로). */
function BackLink({ copy, href, variant }: { copy: IntegrationsCopy; href: string; variant: "pc" | "mobile" }) {
  return (
    <Link className={variant === "pc" ? "itg-back" : "itg-paneback"} href={href} replace={variant === "mobile"}>
      <ChevronLeft aria-hidden="true" size={variant === "pc" ? 16 : 20} />
      {copy.slackName}
    </Link>
  );
}

/** Slack 상세의 줄 하나 — 연결됨 · 다시 연결 필요는 머리줄이 이미 말하므로 줄에는 그 밖의 상태만 적는다. */
function HubRow({
  title,
  hint,
  tone,
  href,
  slot,
  copy,
}: {
  title: string;
  hint: string;
  tone: ChannelDisplayTone | null;
  href: string | null;
  slot?: string;
  copy: IntegrationsCopy;
}) {
  const body = (
    <>
      <span className="itg-row__t">
        <b>{title}</b>
        <span>{hint}</span>
      </span>
      {tone && tone !== "connected" && tone !== "reconnect" ? <ToneLabel tone={tone} copy={copy} /> : null}
      {href ? <ChevronRight aria-hidden="true" /> : null}
    </>
  );
  return href ? (
    <PaneSubLink className="itg-hub-row" href={href} data-slack-target={slot}>
      {body}
    </PaneSubLink>
  ) : (
    <div className="itg-hub-row is-static" data-slack-target={slot}>
      {body}
    </div>
  );
}

function backupStateText(copy: IntegrationsCopy, status: Status, targets: readonly string[]): string {
  return targets.map((target) => {
    const last4 = status.webhooks.find((w) => w.target === target)?.last4 ?? null;
    return `${reportTitle(copy, target, 1)} ${last4 ? copy.webhookEnding.replace("{last4}", last4) : copy.webhookNone}`;
  }).join(" · ");
}

function reportTitle(copy: IntegrationsCopy, target: string, ordinal: number): string {
  if (target === "daily_report") return copy.slackDaily;
  if (target === "ops_alert") return copy.slackOps;
  return automationTargetLabel(target, ordinal, copy.slackAutomationNames, copy.slackAutomationChannelN);
}

function reportChannelText(copy: IntegrationsCopy, status: Status, target: string): string {
  const row = status.targets.find((t) => t.target === target) ?? null;
  const channel = row?.channelId ? row.channelName ?? row.channelId : null;
  if (channel) return `#${channel}`;
  return status.webhooks.some((w) => w.target === target && w.last4) ? copy.viaWebhook : copy.slackHub.noChannel;
}

/** 리포트 채널 상세 — 채널 바꾸기 · 시험 발송 · 문제 안내. 바꾸기 단추는 canManage(연결이 살아 있을 때)만. */
function ReportDetail({
  back,
  ordinal,
  copy,
  status,
  target,
  canManage,
  variant,
  onToast,
}: {
  back: ReactNode;
  ordinal: number;
  copy: IntegrationsCopy;
  status: Status;
  target: string;
  canManage: boolean;
  variant: "pc" | "mobile";
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [pending, startTransition] = useTransition();
  const row: TargetRow | null = status.targets.find((t) => t.target === target) ?? null;
  const tone = slackTargetTone(status, target);
  const channel = row?.channelId ? row.channelName ?? row.channelId : null;
  const problem = row?.channelId && row.enabled ? row.status : null;

  const run = (job: () => Promise<{ ok: boolean; error?: string }>, okText: string, failText?: string) => {
    startTransition(async () => {
      try {
        const result = await job();
        if (result.ok) {
          haptic("success");
          onToast(okText);
          router.refresh();
        } else {
          haptic("error");
          onToast(failText ?? errorText(copy, result.error ?? "failed"), true);
        }
      } catch {
        haptic("error");
        onToast(copy.resultUnavailable, true);
      }
    });
  };

  const choose = (channelId: string | null) => {
    setPicking(false);
    run(async () => {
      const result = await setSlackTargetChannel(target, channelId);
      return result.ok ? { ok: true } : { ok: false, error: result.error };
    }, copy.saved);
  };

  const picker = picking ? (
    <ChannelPicker copy={copy} currentId={row?.channelId ?? null} onChoose={choose} onToast={onToast} />
  ) : null;

  return (
    <div className="itg-detail" data-slack-target={target}>
      {back}
      <ServiceHead kind="slack" name={reportTitle(copy, target, ordinal)} tone={tone} detail={reportChannelText(copy, status, target)} copy={copy} />

      {problem === "not_in_channel" && channel ? (
        <div className="itg-alert is-info">
          <span>{copy.stateNotInChannel.replace("{channel}", channel)}</span>
          <InviteLine copy={copy} onToast={onToast} />
          {canManage ? (
            <div className="itg-actions">
              <button type="button" className="itg-btn is-sm is-pri" disabled={pending} onClick={() => run(async () => recheckSlackTarget(target), copy.recheckOk)}>
                {copy.stateInvitedRecheck}
              </button>
              <button type="button" className="itg-btn is-sm" disabled={pending} onClick={() => setPicking(true)}>
                {copy.otherChannel}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {(problem === "archived" || problem === "channel_not_found") && channel ? (
        <div className="itg-alert">
          <span>{(problem === "archived" ? copy.stateArchived : copy.stateNotFound).replace("{channel}", channel)}</span>
          {canManage ? (
            <div className="itg-actions">
              <button type="button" className="itg-btn is-sm is-pri" disabled={pending} onClick={() => setPicking(true)}>
                {copy.pickOtherChannel}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {problem === "error" && channel ? (
        <div className="itg-alert">
          <span>{copy.stateError.replace("{channel}", channel)}</span>
          {canManage ? (
            <div className="itg-actions">
              <button type="button" className="itg-btn is-sm is-pri" disabled={pending} onClick={() => run(async () => recheckSlackTarget(target), copy.recheckOk)}>
                {copy.recheck}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {canManage ? (
        <div className="itg-actions">
          {channel ? (
            <button
              type="button"
              className="itg-btn is-sm"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const result = await testSlackTarget(target);
                  return result.ok ? { ok: true } : { ok: false, error: "failed" };
                }, copy.slackTestOk, copy.slackTestFailed)
              }
            >
              {copy.slackTest}
            </button>
          ) : null}
          <button type="button" className="itg-btn is-sm" disabled={pending} onClick={() => setPicking((v) => !v)} aria-expanded={variant === "pc" ? picking : undefined}>
            {channel ? copy.changeChannel : copy.pickChannel}
          </button>
        </div>
      ) : null}

      {variant === "pc" ? picker : null}
      {variant === "mobile" && picking ? (
        <BottomSheet className="itg" onClose={() => setPicking(false)} ariaLabel={copy.pickerTitle}>
          <div className="itg" style={{ padding: "4px 20px 24px" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 17, fontWeight: 600 }}>{copy.pickerTitle}</h2>
            {picker}
          </div>
        </BottomSheet>
      ) : null}

      {target.startsWith("automation.") ? <p className="itg-note">{copy.slackHub.reportNote}</p> : null}
    </div>
  );
}

export function InviteLine({ copy, onToast }: { copy: IntegrationsCopy; onToast: (text: string, bad?: boolean) => void }) {
  const line = "/invite @Foldy";
  return (
    <div className="itg-invite">
      <code>{line}</code>
      <button
        type="button"
        className="itg-btn is-sm is-quiet"
        onClick={() => {
          void navigator.clipboard?.writeText(line).then(
            () => onToast(copy.copied),
            () => undefined,
          );
        }}
      >
        {copy.copy}
      </button>
    </div>
  );
}

export function ChannelPicker({
  copy,
  currentId,
  onChoose,
  onToast,
  allowNone = true,
  excludeIds,
}: {
  copy: IntegrationsCopy;
  /** 이미 다른 자리가 쓰는 Slack 채널 id — 목록에서 뺀다(같은 채널을 두 자리에 올리지 않는다). 지금 고른 채널은 남긴다. */
  excludeIds?: readonly string[];
  /** false 면 「고르지 않음」 줄을 뺀다 — 알림 채널은 비울 수 없다(지우려면 연결 해제). */
  allowNone?: boolean;
  currentId: string | null;
  /** 둘째 값 = 고른 채널 이름(있을 때) — 부르는 쪽이 목록을 다시 읽기 전에도 이름을 보일 수 있게. */
  onChoose: (channelId: string | null, channelName?: string) => void;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const [channels, setChannels] = useState<SlackChannelInfo[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newPrivate, setNewPrivate] = useState(false);
  const [pending, startTransition] = useTransition();

  // 처음 한 쪽은 붙을 때 한 번 읽는다(결과를 기다린 뒤에만 상태를 바꾼다). 「더 보기」는 누를 때 이어 읽는다.
  const [loadError, setLoadError] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void listSlackChannels(null).then(
      (result) => {
        if (!alive) return;
        setLoading(false);
        if (!result.ok) {
          setLoadError(result.error);
          return;
        }
        setChannels(result.channels);
        setCursor(result.nextCursor);
      },
      () => {
        if (!alive) return;
        setLoading(false);
        setLoadError("failed");
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  const loadMore = async (from: string) => {
    setLoading(true);
    let result: Awaited<ReturnType<typeof listSlackChannels>>;
    try {
      result = await listSlackChannels(from);
    } catch {
      setLoading(false);
      onToast(copy.resultUnavailable, true);
      return;
    }
    setLoading(false);
    if (!result.ok) {
      onToast(errorText(copy, result.error), true);
      return;
    }
    setChannels((prev) => [...prev, ...result.channels]);
    setCursor(result.nextCursor);
  };

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/^#/, "");
    const taken = new Set(excludeIds ?? []);
    return channels.filter((c) => !c.isArchived && (c.id === currentId || !taken.has(c.id)) && (!q || c.name.toLowerCase().includes(q)));
  }, [channels, query, excludeIds, currentId]);

  const create = () => {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof createSlackChannel>>;
      try {
        result = await createSlackChannel(newName, newPrivate);
      } catch {
        haptic("error");
        onToast(copy.resultUnavailable, true);
        return;
      }
      if (!result.ok) {
        haptic("error");
        onToast(errorText(copy, result.error), true);
        return;
      }
      onChoose(result.channel.id, result.channel.name);
    });
  };

  return (
    <div className="itg-picker">
      <input
        className="itg-search"
        type="search"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        placeholder={copy.pickerSearch}
        aria-label={copy.pickerSearch}
      />
      <div className="itg-ch-list" role="listbox" aria-label={copy.pickerTitle}>
        {allowNone ? (
          <button type="button" role="option" aria-selected={currentId === null} className={`itg-ch is-none${currentId === null ? " on" : ""}`} onClick={() => onChoose(null)}>
            {copy.pickerNone}
          </button>
        ) : null}
        {visible.map((c) => (
          <button type="button" role="option" aria-selected={c.id === currentId} key={c.id} className={`itg-ch${c.id === currentId ? " on" : ""}`} onClick={() => onChoose(c.id, c.name)}>
            #{c.name}
            {c.isPrivate ? <small>{copy.pickerPrivate}</small> : null}
          </button>
        ))}
        {loading ? <p className="itg-note">{copy.pickerLoading}</p> : null}
        {loadError ? <p className="itg-note">{errorText(copy, loadError)}</p> : null}
        {!loading && !loadError && visible.length === 0 ? <p className="itg-note">{copy.pickerEmpty}</p> : null}
      </div>
      {cursor && !loading ? (
        <button type="button" className="itg-btn is-sm" onClick={() => void loadMore(cursor)}>
          {copy.pickerMore}
        </button>
      ) : null}

      {creating ? (
        <div className="itg-sec">
          <label className="itg-field">
            <span>{copy.pickerCreateName}</span>
            <input type="text" value={newName} onChange={(event) => setNewName(event.target.value)} maxLength={80} autoCapitalize="off" autoCorrect="off" spellCheck={false} />
          </label>
          <label className="itg-check">
            <input type="checkbox" checked={newPrivate} onChange={(event) => setNewPrivate(event.target.checked)} />
            {copy.pickerCreatePrivate}
          </label>
          <div className="itg-actions">
            <button type="button" className="itg-btn is-sm" onClick={() => setCreating(false)} disabled={pending}>
              {copy.cancel}
            </button>
            <button type="button" className="itg-btn is-sm is-pri" onClick={create} disabled={pending || !newName.trim()}>
              {copy.pickerCreateSubmit}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="itg-btn is-sm is-quiet" onClick={() => setCreating(true)}>
          {copy.pickerCreate}
        </button>
      )}
    </div>
  );
}

function WebhookSection({
  copy,
  status,
  targets,
  canManage,
  onToast,
}: {
  copy: IntegrationsCopy;
  status: Status;
  /** 보일 자리 — 업무일지는 기능을 켰거나 이미 저장한 URL 이 있을 때만(`backupTargets`). */
  targets: readonly string[];
  canManage: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  return (
    <div className="itg-targets">
      {targets.map((target) => (
        <WebhookRow
          key={target}
          copy={copy}
          target={target}
          last4={status.webhooks.find((w) => w.target === target)?.last4 ?? null}
          canManage={canManage}
          onToast={onToast}
        />
      ))}
    </div>
  );
}

function WebhookRow({
  copy,
  target,
  last4,
  canManage,
  onToast,
}: {
  copy: IntegrationsCopy;
  target: string;
  last4: string | null;
  canManage: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [pending, startTransition] = useTransition();

  const save = (url: string) => {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof saveSlackWebhook>>;
      try {
        result = await saveSlackWebhook(target, url);
      } catch {
        haptic("error");
        onToast(copy.resultUnavailable, true);
        return;
      }
      if (result.ok) {
        haptic("success");
        setValue("");
        onToast(copy.saved);
        router.refresh();
      } else {
        haptic("error");
        onToast(errorText(copy, result.error === "invalid_url" ? "invalid_url" : result.error === "forbidden" ? "forbidden" : "failed"), true);
      }
    });
  };

  return (
    <div className="itg-target">
      <div className="itg-target__top">
        <span className="itg-target__t">
          <b>{reportTitle(copy, target, 1)}</b>
          <span>{last4 ? copy.webhookEnding.replace("{last4}", last4) : copy.webhookNone}</span>
        </span>
      </div>
      {canManage ? (
        <form
          className="itg-sec"
          onSubmit={(event) => {
            event.preventDefault();
            if (value.trim()) save(value);
          }}
        >
          <label className="itg-field">
            <span className="sr-only">{copy.slackHub.backupTitle}</span>
            <input
              type="url"
              inputMode="url"
              value={value}
              onChange={(event) => setValue(event.target.value)}
              placeholder={copy.webhookPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="mono"
            />
          </label>
          <div className="itg-actions">
            <button type="submit" className="itg-btn is-sm is-pri" disabled={pending || !value.trim()}>
              {copy.webhookSave}
            </button>
            {last4 ? (
              <button type="button" className="itg-btn is-sm is-quiet" disabled={pending} onClick={() => save("")}>
                {copy.webhookClear}
              </button>
            ) : null}
          </div>
        </form>
      ) : null}
    </div>
  );
}
