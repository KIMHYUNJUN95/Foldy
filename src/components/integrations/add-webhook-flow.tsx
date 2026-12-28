"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Check } from "lucide-react";

import type { ChannelEventGroupView } from "@/actions/notification-channels";
import {
  activateNotificationWebhook,
  createNotificationWebhook,
  removeNotificationWebhook,
  type NotificationWebhookView,
} from "@/actions/notification-webhooks";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import type { ChannelMeta } from "@/lib/integrations/channel-screen";
import type { ReservationChannel } from "@/lib/notifications/settings-model";
import type { WebhookDictionary } from "@/lib/webhook-i18n";

import { ChannelPanel } from "./channel-panel";
import { useResultToast, type IntegrationsCopy } from "./shared";
import { activateFailureText, finishWebhookDraft } from "./webhook-display";
import { WebhookLogo } from "./webhook-logo";
import { SecretValue, WebhookField, urlFailureText, useWebhookEventSlots, webhookAsChannel } from "./webhook-panel";

/**
 * 「채널 추가」의 웹훅 길(0-I D · 문서 56b §6) — ② URL 붙여넣기(이름 + URL, 저장하면 테스트 발송) → 서명 키 한 번 보기 → ③ 받을 알림.
 * 테스트가 2xx 로 돌아와야 다음으로 간다. 「완료」 전까지는 초안이라 목록에 없고, 그만두면(이전 · 닫기 · 화면 떠나기) 초안을 지운다.
 * 받을 알림 · 조건 · 「예약 정보 포함」은 Slack 채널과 같은 화면(`ChannelPanel`)을 그대로 쓴다.
 */

export type AddWebhookConfig = {
  wh: WebhookDictionary;
  /** 서버가 읽어 준 웹훅 전부(초안 포함) — 초안의 받는 알림을 새로 읽어 그릴 때 쓴다. */
  hooks: NotificationWebhookView[];
  limit: number;
  /** 웹훅을 못 읽었다 — 서비스 선택에서 웹훅 줄을 막고 까닭을 적는다(줄을 숨기지 않는다). */
  failed: boolean;
  eventGroups: ChannelEventGroupView[];
  groupTitles: Record<string, string>;
  buildings: Array<{ id: string; label: string }>;
  bookingSources: ReservationChannel[];
  defaultLocale: Locale;
  currencyCode: string;
  localeTag: string;
  timezone: string;
};

const NO_META: ChannelMeta = { tone: "connected", lastSent: null, problem: null, slackChannelId: null };
const NAME_MAX = 60;

export function AddWebhookFlow({
  copy,
  config,
  eventTitles,
  direct = false,
  onBack,
  onDone,
}: {
  copy: IntegrationsCopy;
  config: AddWebhookConfig;
  eventTitles: Record<string, string>;
  /** 웹훅 목록 안에서 열었다 — 서비스 단계 없이 2단계(URL → 받을 알림), 첫 단계 단추는 「취소」. */
  direct?: boolean;
  /** 서비스 선택으로 돌아가기 — `direct` 면 취소(웹훅 목록으로 · 시트 닫기). */
  onBack: () => void;
  /** 켜진 뒤 — 시트를 닫고 새 웹훅 상세를 연다. */
  onDone: (id: string) => void;
}) {
  const { wh } = config;
  const ch = copy.channels;
  const router = useRouter();
  const toast = useResultToast();
  const [step, setStep] = useState<"url" | "key" | "events">("url");
  const [name, setName] = useState("");
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; secret: string | null; host: string } | null>(null);
  const [pending, startTransition] = useTransition();
  /** 이 흐름이 만든 초안 — 켜기 전에 그만두면 지운다. */
  const draftId = useRef<string | null>(null);
  /** 화면에 있는지 — 「완료」가 끝났을 때 이미 닫았으면 옮기지 않는다. */
  const mounted = useRef(true);
  /** 「완료」에서 한도에 걸렸을 때 — 단추 위에 남는 줄(토스트가 아니다). */
  const [limitError, setLimitError] = useState<string | null>(null);
  const slots = useWebhookEventSlots(wh, { timezone: config.timezone, currencyCode: config.currencyCode });

  const discard = (id: string) => {
    void removeNotificationWebhook(id)
      .then(() => router.refresh())
      .catch(() => null);
  };

  useEffect(
    () => {
      mounted.current = true;
      return () => {
        mounted.current = false;
        if (draftId.current) discard(draftId.current);
      };
    },
    // 떠날 때 한 번만 — discard 는 router 만 쓴다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const save = () => {
    const value = url.trim();
    if (!value || pending) return;
    startTransition(async () => {
      try {
        const result = await createNotificationWebhook({ url: value, displayName: name.trim() || null });
        if (!result.ok) {
          haptic("error");
          return setError(result.error === "limit" ? wh.limitReason.replace("{n}", String(config.limit)) : urlFailureText(wh, result));
        }
        draftId.current = result.id;
        let host = "";
        try {
          host = new URL(value).host;
        } catch {
          host = "";
        }
        setDraft({ id: result.id, secret: result.secret, host });
        setError(null);
        setStep("key");
        haptic("success");
        router.refresh();
      } catch {
        haptic("error");
        setError(wh.errors.failed);
      }
    });
  };

  const backToUrl = () => {
    if (draftId.current) discard(draftId.current);
    draftId.current = null;
    setDraft(null);
    setStep("url");
  };

  const finish = () => {
    if (!draft || pending) return;
    setLimitError(null);
    startTransition(async () => {
      const result = await finishWebhookDraft({
        id: draft.id,
        claim: draftId,
        activate: activateNotificationWebhook,
        mounted: () => mounted.current,
        discard,
      });
      // 켜는 동안 화면을 닫았다 — 다음 화면으로 옮기지 않는다.
      if (result.kind === "left") return;
      if (result.kind === "done") return onDone(draft.id);
      haptic("error");
      // 한도는 「완료」 위에 남는 줄로, 그 밖의 오류는 토스트로.
      if (result.error === "limit") setLimitError(activateFailureText(wh, result.error, config.limit));
      else toast.show(activateFailureText(wh, result.error, config.limit), true);
    });
  };

  /** 서명 키 단계를 떠나면 값을 화면 상태에서 지운다 — 돌아와도 다시 보이지 않는다(한 번만 보이는 값). */
  const leaveKey = () => {
    setDraft((prev) => (prev ? { ...prev, secret: null } : prev));
    setStep("events");
  };

  const saved = draft ? config.hooks.find((hook) => hook.id === draft.id) : undefined;
  // 서명 키 화면은 URL 단계 안에 든다(번호를 따로 두지 않는다).
  const labels = direct ? [wh.stepUrl, wh.stepEvents] : [wh.stepService, wh.stepUrl, wh.stepEvents];
  const stepIndex = labels.length - (step === "events" ? 1 : 2);
  const title = direct ? copy.webhookHub.add : ch.add;

  return (
    <div className="itg-detail itg-add">
      <div className="itg-hd">
        <WebhookLogo kind="generic" size="head" />
        <div>
          <h2>{title}</h2>
          <p className="itg-hd__st">
            <span>{wh.name}</span>
          </p>
        </div>
      </div>

      <ol className="itg-steps" aria-label={title}>
        {labels.map((label, index) => (
          <li aria-current={index === stepIndex ? "step" : undefined} className={index < stepIndex ? "done" : index === stepIndex ? "on" : undefined} key={label}>
            <i>{index < stepIndex ? <Check aria-hidden="true" size={12} /> : index + 1}</i>
            {label}
          </li>
        ))}
      </ol>

      {step === "url" ? (
        <form
          className="itg-detail"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <div className="whk-form">
            <WebhookField disabled={pending} id="whk-add-name" label={wh.fieldName} maxLength={NAME_MAX} onChange={setName} value={name} />
            <WebhookField
              disabled={pending}
              error={error}
              hint={wh.urlHint}
              id="whk-add-url"
              label={wh.fieldUrl}
              onChange={(value) => {
                setUrl(value);
                setError(null);
              }}
              type="url"
              value={url}
            />
          </div>
          <div className="whk-tip">
            <b>{wh.zapTitle}</b>
            <span>{wh.zapBody}</span>
          </div>
          <div className="itg-actions">
            <button className="itg-btn is-pri" disabled={pending || !url.trim()} type="submit">
              {pending ? wh.sending : wh.sendTest}
            </button>
            <button className="itg-btn" disabled={pending} onClick={onBack} type="button">
              {direct ? copy.cancel : wh.back}
            </button>
          </div>
        </form>
      ) : step === "key" && draft ? (
        <>
          <div className="itg-alert is-ok" role="status">
            <b>{wh.okTitle}</b>
            <span>{wh.okBody.replace("{host}", draft.host)}</span>
          </div>
          <section className="itg-sec">
            <h3>{wh.keyTitle}</h3>
            {draft.secret ? (
              <>
                <SecretValue onToast={toast.show} value={draft.secret} wh={wh} />
                <p style={{ wordBreak: "keep-all" }}>{wh.keyBody}</p>
              </>
            ) : (
              <p style={{ wordBreak: "keep-all" }}>{wh.keyGone}</p>
            )}
          </section>
          <div className="itg-actions">
            <button className="itg-btn is-pri" onClick={leaveKey} type="button">
              {wh.next}
            </button>
            <button className="itg-btn" onClick={backToUrl} type="button">
              {wh.back}
            </button>
          </div>
        </>
      ) : draft ? (
        <>
          <ChannelPanel
            bookingSources={config.bookingSources}
            buildings={config.buildings}
            canManage
            channel={webhookAsChannel(saved ?? { id: draft.id, displayName: name.trim(), includeBookingDetails: false, subscriptions: [] })}
            copy={copy}
            currencyCode={config.currencyCode}
            defaultLocale={config.defaultLocale}
            eventGroups={config.eventGroups}
            eventTitles={eventTitles}
            groupTitles={config.groupTitles}
            listHref=""
            localeTag={config.localeTag}
            meta={NO_META}
            name={name.trim() || draft.host}
            onToast={toast.show}
            takenSlackIds={[]}
            variant="embed-events"
            webhook={{ ...slots, head: null }}
            workspaceName={null}
          />
          {limitError ? (
            <p className="whk-h is-bad whk-limit" role="alert">
              {limitError}
            </p>
          ) : null}
          <div className="itg-actions">
            <button className="itg-btn is-pri" disabled={pending} onClick={finish} type="button">
              {wh.finish}
            </button>
            <button className="itg-btn" disabled={pending} onClick={() => setStep("key")} type="button">
              {wh.back}
            </button>
          </div>
        </>
      ) : null}
      {toast.node}
    </div>
  );
}
