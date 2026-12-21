"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, useTransition } from "react";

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
import { automationTargetLabel, automationTargets, slackFocusTarget, slackTargetTone, type SlackRowFocus } from "@/lib/integrations/status-rules";
import type { SlackChannelInfo, SlackIntegrationStatusView } from "@/lib/slack/integration";
import { dotDateOfIso } from "@/lib/users-display";

import { ConfirmModal, ServiceHead, ToneLabel, useResultToast, type IntegrationsCopy } from "./shared";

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

export function SlackPanel({
  copy,
  status,
  automationTargetNames,
  canManage,
  flashCode,
  variant,
  focus = null,
}: {
  copy: IntegrationsCopy;
  status: Status | null;
  automationTargetNames: string[];
  canManage: boolean;
  flashCode?: string | null;
  variant: "pc" | "mobile";
  /** 목록에서 누른 알림 줄 — 열릴 때 그 알림의 채널 줄로 스크롤하고 옅게 강조한다. */
  focus?: SlackRowFocus | null;
}) {
  const router = useRouter();
  const toast = useResultToast();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [disconnecting, startDisconnect] = useTransition();
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);

  const focusTarget = status ? slackFocusTarget(focus, ["daily_report", ...automationTargets(status, automationTargetNames), "ops_alert"]) : null;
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

  if (!status) {
    return (
      <div className="itg-detail">
        <ServiceHead kind="slack" name={copy.slackName} tone={null} detail={null} copy={copy} />
        <p className="itg-alert">{copy.loadFailed}</p>
      </div>
    );
  }

  const connection = status.connection;
  const live = connection?.status === "connected";
  const broken = connection?.status === "needs_reconnect" || connection?.status === "error";
  const flash = isSlackFlashCode(flashCode) ? flashCode : null;
  const targets = ["daily_report", ...automationTargets(status, automationTargetNames), "ops_alert"];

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

  return (
    <div className="itg-detail">
      <ServiceHead
        kind="slack"
        name={copy.slackName}
        tone={live ? "connected" : broken ? "reconnect" : "off"}
        detail={
          live && connection
            ? [connection.teamName ? copy.slackWorkspace.replace("{team}", connection.teamName) : null, connection.connectedAt ? copy.connectedOn.replace("{date}", dotDateOfIso(connection.connectedAt)) : null]
                .filter(Boolean)
                .join(" · ")
            : null
        }
        copy={copy}
      />

      {flash ? (
        <p className={`itg-alert${flash === "connected" ? " is-ok" : ""}`} role="status">
          {copy.slackFlash[flash]}
        </p>
      ) : null}

      {!canManage ? <p className="itg-note">{copy.readOnly}</p> : null}

      {broken ? (
        <div className="itg-alert" role="status">
          <b>{copy.appRemovedTitle}</b>
          <span>{copy.appRemovedBody}</span>
          <span>{copy.appRemovedKeep}</span>
          {canManage && status.oauthAvailable ? (
            <div className="itg-actions">
              <a className="itg-btn is-pri" href={INSTALL_HREF} target="_top">
                {copy.reconnectSlack}
              </a>
            </div>
          ) : null}
        </div>
      ) : null}

      {!live && !broken ? (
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

      {live || broken ? (
        <section className="itg-sec" aria-labelledby="itg-slack-channels">
          <h3 id="itg-slack-channels">{copy.slackChannelsTitle}</h3>
          <p>{copy.slackChannelHint}</p>
          <div className="itg-targets">
            {targets.map((target) => (
              <TargetItem
                key={target}
                ordinal={targets.filter((t) => t.startsWith("automation.")).indexOf(target) + 1}
                copy={copy}
                status={status}
                target={target}
                row={status.targets.find((t) => t.target === target) ?? null}
                canManage={canManage && live}
                variant={variant}
                onToast={toast.show}
              />
            ))}
          </div>
        </section>
      ) : null}

      <WebhookSection copy={copy} status={status} canManage={canManage} onToast={toast.show} />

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
        body={copy.slackDisconnectBody}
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

function targetTitle(copy: IntegrationsCopy, target: string, ordinal = 1): string {
  if (target === "daily_report") return copy.slackDaily;
  if (target === "ops_alert") return copy.slackOps;
  return `${copy.slackAutomation} · ${automationTargetLabel(target, ordinal, copy.slackAutomationNames, copy.slackAutomationChannelN)}`;
}

function TargetItem({
  ordinal,
  copy,
  status,
  target,
  row,
  canManage,
  variant,
  onToast,
}: {
  ordinal: number;
  copy: IntegrationsCopy;
  status: Status;
  target: string;
  row: TargetRow | null;
  canManage: boolean;
  variant: "pc" | "mobile";
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [picking, setPicking] = useState(false);
  const [pending, startTransition] = useTransition();
  const tone = slackTargetTone(status, target);
  const channel = row?.channelId ? row.channelName ?? row.channelId : null;
  const problem = row?.channelId && row.enabled ? row.status : null;
  const hasWebhook = status.webhooks.some((w) => w.target === target && w.last4);
  const channelLabel = channel ? `#${channel}` : hasWebhook ? copy.viaWebhook : copy.webhookNone;

  const run = (job: () => Promise<{ ok: boolean; error?: string }>, okText: string) => {
    startTransition(async () => {
      try {
        const result = await job();
        if (result.ok) {
          haptic("success");
          onToast(okText);
          router.refresh();
        } else {
          haptic("error");
          onToast(errorText(copy, result.error ?? "failed"), true);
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
    <div className="itg-target" data-slack-target={target}>
      <div className="itg-target__top">
        <span className="itg-target__t">
          <b>{targetTitle(copy, target, ordinal)}</b>
          <span className="itg-target__ch">{channelLabel}</span>
        </span>
        <ToneLabel tone={tone} copy={copy} />
      </div>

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
          <button type="button" className="itg-btn is-sm" disabled={pending} onClick={() => setPicking((v) => !v)} aria-expanded={variant === "pc" ? picking : undefined}>
            {channel ? copy.changeChannel : copy.pickChannel}
          </button>
          {channel ? (
            <button
              type="button"
              className="itg-btn is-sm is-quiet"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const result = await testSlackTarget(target);
                  return result.ok ? { ok: true } : { ok: false, error: "failed" };
                }, copy.slackTestOk)
              }
            >
              {copy.slackTest}
            </button>
          ) : null}
        </div>
      ) : null}

      {variant === "pc" ? picker : null}
      {variant === "mobile" && picking ? (
        <BottomSheet onClose={() => setPicking(false)} ariaLabel={copy.pickerTitle}>
          <div className="itg" style={{ padding: "4px 20px 24px" }}>
            <h2 style={{ margin: "0 0 12px", fontSize: 17, fontWeight: 600 }}>{copy.pickerTitle}</h2>
            {picker}
          </div>
        </BottomSheet>
      ) : null}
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
  canManage,
  onToast,
}: {
  copy: IntegrationsCopy;
  status: Status;
  canManage: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const targets = ["daily_report", "ops_alert"];
  return (
    <section className="itg-sec" aria-labelledby="itg-slack-webhook">
      <h3 id="itg-slack-webhook">{copy.webhookTitle}</h3>
      <p>{copy.webhookHint}</p>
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
    </section>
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
          <b>{targetTitle(copy, target)}</b>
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
            <span className="sr-only">{copy.webhookTitle}</span>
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
