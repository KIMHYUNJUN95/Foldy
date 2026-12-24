"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";

import type { ChannelEventGroupView, NotificationChannelView } from "@/actions/notification-channels";
import {
  changeNotificationWebhookUrl,
  listNotificationWebhookDeliveries,
  removeNotificationWebhook,
  resendNotificationWebhookDelivery,
  resumeNotificationWebhookAfterTest,
  rotateNotificationWebhookSecret,
  sendNotificationWebhookTest,
  type NotificationWebhookView,
  type WebhookDeliveryCursor,
  type WebhookDeliveryView,
} from "@/actions/notification-webhooks";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import type { ChannelMeta } from "@/lib/integrations/channel-screen";
import type { ReservationChannel } from "@/lib/notifications/settings-model";
import { notifyPaneMutated } from "@/lib/split-pane";
import type { WebhookDictionary } from "@/lib/webhook-i18n";
import { zonedDateOf } from "@/lib/zoned-date";

import { ChannelPanel, type ChannelPanelWebhook } from "./channel-panel";
import { ConfirmModal, useResultToast, type IntegrationsCopy } from "./shared";
import {
  EMPTY_LOG,
  createLogTracker,
  logLoadFailed,
  logReloadFailed,
  logLoaded,
  nextTryWhen,
  type WebhookLogFilter,
  type WebhookLogState,
  deliveryCanResend,
  deliveryEventTitle,
  deliveryParts,
  deliveryStatusLabel,
  deliveryTone,
  failedFilterLabel,
  recentLine,
  rejectedTodayLine,
  testResultText,
  webhookErrorText,
  webhookIsStopped,
  webhookLogoKind,
  webhookPreviewJson,
  webhookStopNotice,
  webhookTone,
} from "./webhook-display";
import { WebhookLogo, WebhookName } from "./webhook-logo";

/**
 * 설정 › 연결 › 웹훅 하나(0-I D · 문서 56b) — PC 오른쪽 패널 · 모바일 상세 · 모바일 「받을 알림」 공용.
 * 받을 알림 · 건물 범위 · 조건은 Slack 채널 화면(`ChannelPanel`) 그대로 — 여기는 웹훅만의 것(머리 · 중지 안내 · 테스트 발송 ·
 * URL 변경 · 발송 기록 · 서명 키 · 삭제)을 끼운다. 직접 멈추는 단추는 두지 않는다(멈춤은 자동으로만 — 3일 실패 · 410).
 * 바꾸는 조작은 integrations.manage 가 있을 때만 그린다(서버 액션이 다시 막는다).
 */

export type WebhookPanelProps = {
  copy: IntegrationsCopy;
  wh: WebhookDictionary;
  hook: NotificationWebhookView;
  /** 화면에 적을 이름(이름이 비면 주소의 호스트). */
  name: string;
  /** 마지막 발송 성공 시각 · 멈춘 시각 — 서버가 회사 시간대 · 보는 사람 언어로 적어 넘긴다. */
  lastSent: string | null;
  pausedWhen: string | null;
  eventGroups: ChannelEventGroupView[];
  eventTitles: Record<string, string>;
  groupTitles: Record<string, string>;
  buildings: Array<{ id: string; label: string }>;
  bookingSources: ReservationChannel[];
  defaultLocale: Locale;
  canManage: boolean;
  currencyCode: string;
  localeTag: string;
  timezone: string;
  variant: "pc" | "mobile" | "mobile-events";
  listHref: string;
  eventsHref?: string;
  /** 모바일 발송 기록 화면 주소 — 「받을 알림」 카드 바로 아래 줄이 여기로 간다. */
  logHref?: string;
};

const NO_META: ChannelMeta = { tone: "connected", lastSent: null, problem: null, slackChannelId: null };

/** 웹훅 → `ChannelPanel` 이 읽는 채널 꼴. 받는 알림 · 예약 정보 포함은 같은 표 · 같은 액션을 쓴다. */
export function webhookAsChannel(hook: Pick<NotificationWebhookView, "id" | "displayName" | "includeBookingDetails" | "subscriptions">): NotificationChannelView {
  return {
    id: hook.id,
    provider: "webhook",
    providerRef: "",
    presetKey: null,
    displayName: hook.displayName,
    channelName: null,
    connected: true,
    includeBookingDetails: hook.includeBookingDetails,
    subscriptions: hook.subscriptions,
    // 채널 화면의 제공자 타입은 아직 Slack 하나 — 웹훅 자리에서는 제공자를 읽지 않는다(머리 · 조작을 웹훅 것이 대신한다).
  } as unknown as NotificationChannelView;
}

/** `ChannelPanel` 의 웹훅 자리 가운데 화면마다 같은 것 — 안내 글 · 발송 데이터 예시. */
export function useWebhookEventSlots(wh: WebhookDictionary, org: { timezone: string; currencyCode: string }): Pick<ChannelPanelWebhook, "eventsHint" | "includeHint" | "includeConfirmBody" | "preview"> {
  const { timezone, currencyCode } = org;
  return useMemo(
    () => ({
      eventsHint: wh.eventsHint,
      includeHint: wh.includeHint,
      includeConfirmBody: wh.includeConfirmBody,
      preview: ({ eventKey, id, includeBooking }) => (
        <div className="whk-pv" id={id}>
          <p className="itg-note">{wh.previewHint}</p>
          <pre className="whk-json">{webhookPreviewJson(eventKey, { timezone, currencyCode }, includeBooking)}</pre>
        </div>
      ),
    }),
    [wh, timezone, currencyCode],
  );
}

export function WebhookPanel(props: WebhookPanelProps) {
  const { copy, wh, hook, name, canManage, variant, listHref } = props;
  const router = useRouter();
  /** 이 화면의 토스트는 하나 — `ChannelPanel` 도 `onToast` 로 여기에 적는다(두 개가 겹쳐 뜨지 않게). */
  const toast = useResultToast();
  /** PC 패널 안에서만 바꾸는 화면 — 모바일은 발송 기록이 다음 화면(`logHref`), URL 변경이 시트다(뒤로 단추 없음 · 밀어서 뒤로). */
  const [view, setView] = useState<"main" | "log" | "url">("main");
  const [urlSheet, setUrlSheet] = useState(false);
  const [pending, startTransition] = useTransition();
  /** 테스트 발송 중일 때만 단추 글을 「발송 중」으로 — 재발급 · 삭제 중에는 바꾸지 않는다. */
  const [testing, setTesting] = useState(false);
  const [confirm, setConfirm] = useState<"remove" | "overlap" | null>(null);
  /** 방금 다시 발급한 서명 키 — 「확인했습니다」를 누르면 상태에서 지운다(다시 볼 수 없다). */
  const [newKey, setNewKey] = useState<string | null>(null);
  const slots = useWebhookEventSlots(wh, { timezone: props.timezone, currencyCode: props.currencyCode });

  const kind = webhookLogoKind(hook.service);
  const stopped = webhookIsStopped(hook.status);
  const notice = webhookStopNotice(wh, hook, props.pausedWhen);
  const recent = recentLine(wh, hook.recent7d);
  const onPhone = variant !== "pc";

  const fail = (text: string) => {
    haptic("error");
    toast.show(text, true);
  };
  const done = (text: string) => {
    haptic("success");
    toast.show(text);
    notifyPaneMutated();
    router.refresh();
  };
  const run = (work: () => Promise<void>) =>
    startTransition(async () => {
      try {
        await work();
      } catch {
        fail(wh.errors.failed);
      }
    });

  const sendTest = () => {
    setTesting(true);
    run(async () => {
      try {
        const result = await sendNotificationWebhookTest(hook.id);
        if (!result.ok) return fail(webhookErrorText(wh, result.error));
        if (!result.test.sent) return fail(testResultText(wh, result.test, "toast"));
        done(testResultText(wh, result.test, "toast"));
      } finally {
        setTesting(false);
      }
    });
  };

  const resume = () =>
    run(async () => {
      const result = await resumeNotificationWebhookAfterTest(hook.id);
      if (!result.ok) return fail(webhookErrorText(wh, result.error));
      if (!result.resumed) return fail(testResultText(wh, result.test, "toast"));
      done(wh.resumed);
    });

  const rotate = (confirmOverlap: boolean) =>
    run(async () => {
      const result = await rotateNotificationWebhookSecret(hook.id, confirmOverlap ? { confirmOverlap: true } : undefined);
      if (!result.ok) {
        if (result.error === "overlap_active") return setConfirm("overlap");
        setConfirm(null);
        return fail(webhookErrorText(wh, result.error));
      }
      setConfirm(null);
      setNewKey(result.secret);
      done(wh.keyReissued);
    });

  const remove = () =>
    run(async () => {
      const result = await removeNotificationWebhook(hook.id);
      setConfirm(null);
      if (!result.ok) return fail(webhookErrorText(wh, result.error));
      haptic("success");
      notifyPaneMutated();
      router.replace(listHref);
      router.refresh();
    });

  const openUrl = () => (onPhone ? setUrlSheet(true) : setView("url"));

  if (view === "log") {
    return (
      <WebhookLog
        back={{ kind: "button", label: name, onBack: () => setView("main") }}
        canManage={canManage}
        channelId={hook.id}
        eventTitles={props.eventTitles}
        localeTag={props.localeTag}
        timezone={props.timezone}
        wh={wh}
      />
    );
  }

  if (view === "url") {
    return (
      <WebhookUrlChange
        backLabel={name}
        channelId={hook.id}
        onBack={() => setView("main")}
        onChanged={() => {
          setView("main");
          done(wh.urlChanged);
        }}
        wh={wh}
      />
    );
  }

  const head = (
    <div className="itg-hd">
      <WebhookLogo kind={kind} size="head" />
      <div>
        <WebhookName as="h2" kind={kind} name={name} />
        <p className={`itg-hd__st${stopped ? " whk-nodot" : ""}`}>
          <span className={`itg-tone is-${webhookTone(hook.status)}`}>{stopped ? wh.stopped : wh.connected}</span>
          <span>{props.lastSent ? wh.lastSent.replace("{when}", props.lastSent) : wh.neverSent}</span>
        </p>
        <p className="itg-hd__ws">
          {hook.urlHost} …{hook.urlLast4}
        </p>
      </div>
    </div>
  );

  const logText = (
    <span>
      <b>{wh.logTitle}</b>
      {recent ? <small>{recent}</small> : null}
    </span>
  );

  const top: ReactNode = (
    <>
      {notice ? (
        <div className="itg-alert" role="status">
          <b>{wh.stopTitle}</b>
          <div className="whk-ps">
            <span>{notice.body}</span>
            <span>{wh.stopNote}</span>
          </div>
          {canManage ? (
            <div className="itg-actions">
              <button className="itg-btn is-sm is-pri" disabled={pending} onClick={resume} type="button">
                {wh.resume}
              </button>
              <button className="itg-btn is-sm whk-onalert" disabled={pending} onClick={openUrl} type="button">
                {wh.changeUrl}
              </button>
            </div>
          ) : null}
        </div>
      ) : canManage ? (
        <div className="itg-actions">
          <button className="itg-btn is-sm" disabled={pending} onClick={sendTest} type="button">
            {testing ? wh.sending : wh.test}
          </button>
          <button className="itg-btn is-sm" disabled={pending} onClick={openUrl} type="button">
            {wh.change}
          </button>
        </div>
      ) : null}
      {/* PC: 「테스트 발송 / 변경」 바로 아래 · 「받을 알림」 위. 모바일은 「받을 알림」 카드 바로 아래(`afterEvents`). */}
      {onPhone ? null : (
        <div className="whk-lines">
          <button className="whk-line" onClick={() => setView("log")} type="button">
            {logText}
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );

  const afterEvents: ReactNode = props.logHref ? (
    <Link className="itg-nav whk-nav" href={props.logHref}>
      {logText}
      <ChevronRight aria-hidden="true" size={18} />
    </Link>
  ) : null;

  const bottom: ReactNode = (
    <>
      <div className="whk-lines">
        <div className="whk-line">
          <span>
            <b>{wh.keyTitle}</b>
            {hook.secretLast4 ? (
              <small>
                <code>whsec_…{hook.secretLast4}</code>
              </small>
            ) : null}
            <small>{wh.keyRotateHint}</small>
          </span>
          {canManage ? (
            <button className="itg-btn is-sm" disabled={pending} onClick={() => rotate(false)} type="button">
              {wh.reissue}
            </button>
          ) : null}
        </div>
      </div>
      {newKey ? (
        <div className="itg-alert is-ok" role="status">
          <b>{wh.newKeyTitle}</b>
          <span>{wh.newKeyBody}</span>
          <SecretValue onToast={toast.show} value={newKey} wh={wh} />
          <div className="itg-actions">
            <button className="itg-btn is-sm whk-onalert" onClick={() => setNewKey(null)} type="button">
              {wh.newKeyDone}
            </button>
          </div>
        </div>
      ) : null}
      {canManage ? (
        <button className="whk-del" disabled={pending} onClick={() => setConfirm("remove")} type="button">
          <Trash2 aria-hidden="true" />
          {wh.remove}
        </button>
      ) : null}
    </>
  );

  return (
    <>
      <ChannelPanel
        bookingSources={props.bookingSources}
        buildings={props.buildings}
        canManage={canManage}
        channel={webhookAsChannel(hook)}
        copy={copy}
        currencyCode={props.currencyCode}
        defaultLocale={props.defaultLocale}
        eventGroups={props.eventGroups}
        eventTitles={props.eventTitles}
        eventsHref={props.eventsHref}
        groupTitles={props.groupTitles}
        listHref={listHref}
        localeTag={props.localeTag}
        meta={NO_META}
        name={name}
        onToast={toast.show}
        takenSlackIds={[]}
        variant={variant}
        webhook={{ ...slots, head, top, bottom, afterEvents }}
        workspaceName={null}
      />
      {urlSheet ? (
        <BottomSheet ariaLabel={wh.changeTitle} className="itg" onClose={() => setUrlSheet(false)}>
          {({ close }) => (
            <div className="itg-sheet">
              <WebhookUrlChange
                channelId={hook.id}
                onBack={close}
                onChanged={() => {
                  close();
                  done(wh.urlChanged);
                }}
                wh={wh}
              />
            </div>
          )}
        </BottomSheet>
      ) : null}
      <ConfirmModal
        body={wh.removeBody}
        cancelLabel={wh.cancel}
        danger
        okLabel={wh.remove}
        onCancel={() => setConfirm(null)}
        onConfirm={remove}
        open={confirm === "remove"}
        pending={pending}
        title={wh.removeTitle.replace("{name}", name)}
      />
      <ConfirmModal
        body={wh.overlapBody}
        cancelLabel={wh.cancel}
        okLabel={wh.reissue}
        onCancel={() => setConfirm(null)}
        onConfirm={() => rotate(true)}
        open={confirm === "overlap"}
        pending={pending}
        title={wh.overlapTitle}
      />
      {toast.node}
    </>
  );
}

/** 한 번만 보이는 서명 키 — 값 + 「복사」. 복사는 서버가 아니라 기기 일이라 가벼운 햅틱만. */
export function SecretValue({ value, wh, onToast }: { value: string; wh: WebhookDictionary; onToast: (text: string, bad?: boolean) => void }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      haptic("error");
      onToast(wh.copyFailed, true);
      return;
    }
    haptic("light");
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div className="wh-val">
      <code>{value}</code>
      <button aria-label={wh.copyAria} className={`wh-copy${copied ? " is-done" : ""}`} onClick={onClick} type="button">
        {copied ? (
          <svg aria-hidden="true" className="wh-check" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 20 20">
            <path d="M4.5 10.5l3.5 3.5 7.5-8" pathLength={1} />
          </svg>
        ) : (
          <svg aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" viewBox="0 0 20 20">
            <rect height="10" rx="2.2" width="10" x="6.5" y="6.5" />
            <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
          </svg>
        )}
        <span aria-live="polite">{copied ? wh.copied : wh.copy}</span>
      </button>
    </div>
  );
}

/** URL 칸 — 떠 있는 이름표 + 아래 한 줄(안내 또는 오류). 추가 흐름과 「URL 변경」이 같이 쓴다. */
export function WebhookField({
  id,
  label,
  value,
  onChange,
  hint,
  error,
  type = "text",
  disabled,
  autoFocus,
  maxLength,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  hint?: string;
  error?: string | null;
  type?: "text" | "url";
  disabled?: boolean;
  autoFocus?: boolean;
  maxLength?: number;
}) {
  const noteId = `${id}-note`;
  return (
    <div>
      <div className={`whk-f${error ? " is-bad" : ""}`}>
        <label htmlFor={id}>{label}</label>
        <input
          aria-describedby={error || hint ? noteId : undefined}
          aria-invalid={error ? true : undefined}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          autoFocus={autoFocus}
          disabled={disabled}
          id={id}
          inputMode={type === "url" ? "url" : undefined}
          maxLength={maxLength}
          onChange={(event) => onChange(event.target.value)}
          spellCheck={false}
          type={type}
          value={value}
        />
      </div>
      {error ? (
        <p className="whk-h is-bad" id={noteId} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className="whk-h" id={noteId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/** 주소 저장 · 변경이 실패했을 때 칸 아래에 적을 한 줄 — 테스트 실패는 응답 · 사유까지. */
export function urlFailureText(wh: WebhookDictionary, result: { error: string; test?: { sent: boolean; responseCode: number | null; errorCode: string | null } }): string {
  return result.error === "test_failed" && result.test ? testResultText(wh, result.test, "field") : webhookErrorText(wh, result.error);
}

/** URL 변경 — PC 는 패널 안 화면(`backLabel` 이 있으면 「‹ 이름」), 모바일은 시트 안(뒤로 단추 없음 · 「취소」가 시트를 닫는다). */
function WebhookUrlChange({
  wh,
  channelId,
  backLabel,
  onBack,
  onChanged,
}: {
  wh: WebhookDictionary;
  channelId: string;
  backLabel?: string;
  onBack: () => void;
  onChanged: () => void;
}) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    if (!url.trim() || pending) return;
    startTransition(async () => {
      try {
        const result = await changeNotificationWebhookUrl(channelId, url.trim());
        if (!result.ok) {
          haptic("error");
          return setError(urlFailureText(wh, result));
        }
        onChanged();
      } catch {
        haptic("error");
        setError(wh.errors.failed);
      }
    });
  };

  return (
    <form
      className="itg-detail"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      {backLabel ? (
        <button className="itg-back" onClick={onBack} type="button">
          <ChevronLeft aria-hidden="true" size={18} />
          {backLabel}
        </button>
      ) : null}
      <div>
        <h2 className="itg-cond__h">{wh.changeTitle}</h2>
        <p className="itg-note" style={{ marginTop: 4 }}>
          {wh.changeHint}
        </p>
      </div>
      <div className="whk-form">
        <WebhookField
          autoFocus={Boolean(backLabel)}
          disabled={pending}
          error={error}
          hint={wh.urlHint}
          id="whk-change-url"
          label={wh.fieldUrl}
          onChange={(value) => {
            setUrl(value);
            setError(null);
          }}
          type="url"
          value={url}
        />
      </div>
      <div className="itg-actions">
        <button className="itg-btn is-pri" disabled={pending || !url.trim()} type="submit">
          {pending ? wh.sending : wh.sendTest}
        </button>
        <button className="itg-btn" disabled={pending} onClick={onBack} type="button">
          {wh.cancel}
        </button>
      </div>
    </form>
  );
}

export type WebhookLogBack =
  /** PC 패널 안 — 「‹ 이름」 단추로 상세로 돌아간다. */
  | { kind: "button"; label: string; onBack: () => void }
  /** 모바일 다음 화면 — 뒤로 단추 없음(밀어서 뒤로 · Android 뒤로). 태블릿 오른쪽 칸에서만 보이는 한 줄. */
  | { kind: "pane"; label: string; href: string };

/**
 * 발송 기록 — PC 는 패널 안 화면, 모바일은 따로 난 화면(`…/channels/<id>/log`).
 * 「더 보기」가 실패해도 받은 줄은 그대로 두고 아래에 다시 시도 한 줄만 둔다. 재발송 뒤에는 「지금 필터」로 다시 읽는다.
 */
export function WebhookLog({
  wh,
  channelId,
  canManage,
  eventTitles,
  localeTag,
  timezone,
  back,
  name,
}: {
  wh: WebhookDictionary;
  channelId: string;
  canManage: boolean;
  eventTitles: Record<string, string>;
  localeTag: string;
  timezone: string;
  back: WebhookLogBack;
  /** 모바일 화면 제목 아래에 적을 웹훅 이름. */
  name?: string;
}) {
  const toast = useResultToast();
  const [state, setState] = useState<WebhookLogState>(EMPTY_LOG);
  const [pending, startTransition] = useTransition();
  /** 「오늘 · 어제」 기준 시각 — 목록을 받을 때마다 다시 잰다(그리는 중에 시계를 읽지 않는다). */
  const [now, setNow] = useState(() => Date.now());
  /** 요청 차례 · 지금 필터 — 늦게 온 앞 응답을 버리고, 재발송 뒤에는 그사이 바뀐 필터로 다시 읽는다. */
  const [tracker] = useState(() => createLogTracker());

  /** `reload` = 재발송 뒤 다시 읽기 — 실패해도 보이던 줄은 그대로 두고 토스트로만 알린다. */
  const load = async (filter: WebhookLogFilter, before: WebhookDeliveryCursor | null, reload = false) => {
    const token = tracker.begin(filter);
    const more = before !== null;
    const fail = (text: string) => {
      if (!reload) return setState((prev) => logLoadFailed(prev, filter, more, text));
      setState((prev) => logReloadFailed(prev, filter, text));
      toast.show(text, true);
    };
    try {
      const result = await listNotificationWebhookDeliveries({ channelId, filter, before });
      if (!tracker.isCurrent(token)) return;
      setNow(Date.now());
      if (!result.ok) return fail(webhookErrorText(wh, result.error));
      setState((prev) => logLoaded(prev, filter, more, result));
    } catch {
      if (tracker.isCurrent(token)) fail(wh.errors.load_failed);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 서버에서 발송 기록을 받아 오는 동기화(열릴 때 한 번)
    void load("all", null);
    // 처음 열 때 한 번 — 그 뒤로는 필터 · 「더 보기」 · 재발송이 직접 부른다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  const choose = (filter: WebhookLogFilter) => {
    if (filter === state.filter && state.status !== "error") return;
    setState((prev) => ({ ...prev, filter, rows: [], cursor: null, status: "loading", error: null, moreError: null }));
    startTransition(() => load(filter, null));
  };

  const resend = (delivery: WebhookDeliveryView) =>
    startTransition(async () => {
      try {
        const result = await resendNotificationWebhookDelivery(delivery.id);
        if (!result.ok) {
          haptic("error");
          return toast.show(webhookErrorText(wh, result.error), true);
        }
        if (result.test && !result.test.sent) {
          haptic("error");
          toast.show(testResultText(wh, result.test, "toast"), true);
        } else {
          haptic("success");
          toast.show(result.test ? wh.resent : wh.resendQueued);
        }
        // 누를 때의 필터가 아니라 지금 필터 — 기다리는 동안 필터를 바꿨으면 그 목록을 덮지 않는다.
        await load(tracker.filter(), null, true);
      } catch {
        haptic("error");
        toast.show(wh.errors.failed, true);
      }
    });

  const fmt = useMemo(() => {
    const time = new Intl.DateTimeFormat(localeTag, { hour: "numeric", minute: "2-digit", timeZone: timezone });
    const day = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", weekday: "short", timeZone: timezone });
    const dayTime = new Intl.DateTimeFormat(localeTag, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: timezone });
    return { time, day, dayTime, next: { time: (at: Date) => time.format(at), dayTime: (at: Date) => dayTime.format(at) } };
  }, [localeTag, timezone]);

  const groups = useMemo(() => {
    const today = zonedDateOf(now, timezone);
    const yesterday = zonedDateOf(now - 86_400_000, timezone);
    const out: Array<{ key: string; label: string; rows: WebhookDeliveryView[] }> = [];
    for (const row of state.rows) {
      const key = zonedDateOf(row.createdAt, timezone) ?? "";
      const last = out[out.length - 1];
      if (last && last.key === key) last.rows.push(row);
      else out.push({ key, label: key === today ? wh.today : key === yesterday ? wh.yesterday : fmt.day.format(new Date(row.createdAt)), rows: [row] });
    }
    return out;
  }, [state.rows, timezone, wh, fmt, now]);

  const rejected = rejectedTodayLine(wh, state.rejectedToday);

  return (
    <div className="itg-detail" style={{ gap: 14 }}>
      {back.kind === "button" ? (
        <button className="itg-back" onClick={back.onBack} type="button">
          <ChevronLeft aria-hidden="true" size={18} />
          {back.label}
        </button>
      ) : (
        <Link className="itg-paneback" href={back.href} replace>
          <ChevronLeft aria-hidden="true" size={20} />
          {back.label}
        </Link>
      )}
      <div>
        {back.kind === "button" ? (
          <h2 className="itg-cond__h">{wh.logTitle}</h2>
        ) : (
          <h1 className="itg-title" data-large-title="">
            {wh.logTitle}
          </h1>
        )}
        {name ? (
          <p className="itg-note" style={{ marginTop: 4 }}>
            {name}
          </p>
        ) : null}
        <p className="itg-note" style={{ marginTop: 4 }}>
          {wh.logKeep}
        </p>
      </div>
      <div className="whk-seg">
        <button aria-pressed={state.filter === "all"} className={state.filter === "all" ? "on" : undefined} onClick={() => choose("all")} type="button">
          {wh.filterAll}
        </button>
        {/* 실패 수는 「전체」를 보는 중에도 적는다 — 수를 모르면(null) 숫자 없이. */}
        <button aria-pressed={state.filter === "failed"} className={state.filter === "failed" ? "on" : undefined} onClick={() => choose("failed")} type="button">
          {failedFilterLabel(wh, state.failedCount)}
        </button>
      </div>
      {rejected ? (
        <p className="itg-note" role="status">
          {rejected}
        </p>
      ) : null}
      <div aria-busy={state.status === "loading" || pending || undefined} className="whk-log">
        {state.status === "loading" ? (
          <p className="itg-note" role="status">
            {wh.loading}
          </p>
        ) : state.status === "error" ? (
          <p className="itg-alert" role="alert">
            {state.error}
          </p>
        ) : state.rows.length === 0 ? (
          <div className="itg-empty">
            <b>{state.filter === "failed" ? wh.logEmptyFailed : wh.logEmpty}</b>
          </div>
        ) : (
          groups.map((group) => (
            <section key={group.key}>
              <h3 className="whk-day">{group.label}</h3>
              {group.rows.map((row) => {
                const tone = deliveryTone(row.status);
                const parts = deliveryParts(wh, row, {
                  time: fmt.time.format(new Date(row.createdAt)),
                  nextTry: nextTryWhen(row.nextAttemptAt, now, timezone, fmt.next),
                });
                return (
                  <div className="whk-d" key={row.id}>
                    <span>
                      <b>{deliveryEventTitle(wh, row.eventKey, eventTitles)}</b>
                      <small>{parts.join(" · ")}</small>
                    </span>
                    <span className={`whk-r${tone === "failed" ? " is-bad" : tone === "wait" ? " is-wait" : ""}`}>
                      <i>{deliveryStatusLabel(wh, tone)}</i>
                      {deliveryCanResend(row, canManage) ? (
                        <button className="itg-btn is-sm" disabled={pending} onClick={() => resend(row)} type="button">
                          {wh.resend}
                        </button>
                      ) : null}
                    </span>
                  </div>
                );
              })}
            </section>
          ))
        )}
      </div>
      {state.status === "ready" && state.cursor ? (
        <div className="itg-actions whk-more">
          {state.moreError ? (
            <span className="whk-h is-bad" role="alert">
              {state.moreError}
            </span>
          ) : null}
          <button className="itg-btn is-sm" disabled={pending} onClick={() => startTransition(() => load(state.filter, state.cursor))} type="button">
            {state.moreError ? wh.moreRetry : wh.more}
          </button>
        </div>
      ) : null}
      {toast.node}
    </div>
  );
}
