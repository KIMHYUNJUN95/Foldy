"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { Check, ChevronRight, Plus } from "lucide-react";

import { applyChannelBundle, discardChannelSlot, registerNotificationChannel } from "@/actions/notification-channels";
import { recheckSlackTarget, setSlackTargetChannel } from "@/actions/slack-integration";
import { BottomSheet, useBottomSheetClose } from "@/components/shell/bottom-sheet";
import { useSplitPush } from "@/components/shell/split-list";
import { haptic } from "@/lib/haptics";
import { channelErrorText, slackSlotForChannel, usableBundles } from "@/lib/integrations/channel-view";
import type { ChannelTargetRow } from "@/lib/integrations/channel-screen";
import type { ChannelBundle } from "@/lib/notification-channels/model";
import { notifyPaneMutated } from "@/lib/split-pane";

import { AddWebhookFlow, type AddWebhookConfig } from "./add-webhook-flow";
import { ServiceLogo, useResultToast, type IntegrationsCopy } from "./shared";
import { ChannelPicker, InviteLine, errorText as slackErrorText } from "./slack-panel";
import { listedWebhooks, webhookAddState } from "./webhook-display";
import { WebhookLogo } from "./webhook-logo";

/**
 * 설정 › 연결 › 「채널 추가」(0-I ①) — PC 오른쪽 패널 · 모바일 시트 공용.
 * 서비스(Slack · 웹훅) → Slack 이면 채널 → 추천 묶음, 웹훅이면 URL → 받을 알림(`AddWebhookFlow`). 묶음은 추가할 때 한 번만 적용하고, 그 뒤로는 받을 알림을 자유롭게 바꾼다.
 * Slack 채널을 새로 고르면 그 채널 전용 자리(`automation.ch_<id>`)에 먼저 연결한 뒤 알림 채널로 올린다.
 * 올리지 않고 그만두면(닫기 · 다른 채널 고르기 · 화면 떠나기) 그 자리를 다시 지운다 — 남겨 두면 주인 없는 연결이 쌓인다.
 */

export type AddChannelFlowProps = {
  copy: IntegrationsCopy;
  slackLive: boolean;
  /** 이미 연결돼 있어 바로 올릴 수 있는 자리 — 이름은 서버에서 보는 사람 언어로 정해 온다. */
  targets: ChannelTargetRow[];
  /** 이미 쓰이는 Slack 채널 id — 채널 고르기 목록에서 뺀다. */
  takenSlackIds: string[];
  bundles: Array<{ key: ChannelBundle; eventKeys: string[] }>;
  eventTitles: Record<string, string>;
  /** Slack 연결 화면 주소(워크스페이스가 아직 없을 때 안내). */
  slackHref: string;
  /** 추가 뒤 열 채널 상세 주소의 앞부분 — 뒤에 채널 id 를 붙인다. */
  detailBase: string;
  /** 웹훅 길에 필요한 것 — 없으면(채널 설정을 못 읽음) 서비스 선택 없이 Slack 길만 연다. 웹훅만 못 읽었으면 `failed` 로 온다(줄은 보이고 막힌다). */
  webhook?: AddWebhookConfig;
};

/** 첫 단계 — 서비스 선택. 웹훅이 회사 한도에 닿으면 웹훅 줄을 막고 까닭을 적는다. */
export function AddChannelFlow(props: AddChannelFlowProps) {
  const { copy, webhook, detailBase } = props;
  const router = useRouter();
  const open = useSplitPush();
  const closeSheet = useBottomSheetClose();
  const [service, setService] = useState<"slack" | "webhook" | null>(webhook ? null : "slack");

  if (!webhook) return <SlackAddFlow {...props} />;
  if (service === "slack") return <SlackAddFlow {...props} onBack={() => setService(null)} />;
  if (service === "webhook") {
    return (
      <AddWebhookFlow
        config={webhook}
        copy={copy}
        eventTitles={props.eventTitles}
        onBack={() => setService(null)}
        onDone={(id) => {
          haptic("success");
          notifyPaneMutated();
          closeSheet();
          router.refresh();
          open(`${detailBase}${id}`);
        }}
      />
    );
  }

  const wh = webhook.wh;
  const blocked = webhookAddState(listedWebhooks(webhook.hooks).length, webhook.limit, webhook.failed);
  const full = blocked.disabled;
  return (
    <div className="itg-detail itg-add">
      <div>
        <h2 className="itg-cond__h" style={{ fontSize: 20 }}>
          {copy.channels.add}
        </h2>
        <p className="itg-note" style={{ marginTop: 4 }}>
          {wh.serviceHint}
        </p>
      </div>
      <div className="whk-svc">
        <button className="itg-row" onClick={() => setService("slack")} type="button">
          <ServiceLogo kind="slack" />
          <span className="itg-row__t">
            <b>{copy.slackName}</b>
            <span>{wh.slackDesc}</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
        <button aria-describedby={full ? "whk-limit" : undefined} className="itg-row" disabled={full} onClick={() => setService("webhook")} type="button">
          <WebhookLogo kind="generic" />
          <span className="itg-row__t">
            <b>{wh.name}</b>
            <span>{wh.webhookDesc}</span>
          </span>
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
      {full ? (
        <p className="itg-note" id="whk-limit">
          {blocked.reason === "load_failed" ? wh.errors.load_failed : wh.limitReason.replace("{n}", String(webhook.limit))}
        </p>
      ) : null}
    </div>
  );
}

function SlackAddFlow({
  copy,
  slackLive,
  targets,
  takenSlackIds,
  bundles,
  eventTitles,
  slackHref,
  detailBase,
  onBack,
}: AddChannelFlowProps & { onBack?: () => void }) {
  const ch = copy.channels;
  const router = useRouter();
  const open = useSplitPush();
  const toast = useResultToast();
  // 시트 안이면 공용 닫힘 움직임으로 닫는다. 시트 밖(PC 패널)에서는 아무 일도 하지 않는다.
  const closeSheet = useBottomSheetClose();
  const offered = usableBundles(bundles);
  const [ref, setRef] = useState<string | null>(null);
  const [step, setStep] = useState<"channel" | "bundle">("channel");
  const [bundle, setBundle] = useState<ChannelBundle | "custom" | null>(offered[0]?.key ?? null);
  const [browsing, setBrowsing] = useState(targets.length === 0);
  const [needInvite, setNeedInvite] = useState(false);
  /** 채널은 만들어졌는데 추천 묶음 적용이 실패한 상태 — 다시 적용하거나 채널을 열게 한다. */
  const [made, setMade] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  /** 이 흐름이 만든 자리 — 알림 채널로 올리기 전에 그만두면 지운다. */
  const madeSlot = useRef<string | null>(null);

  const picked = ref ? targets.find((target) => target.providerRef === ref) ?? null : null;
  // 추가하고 나면 그 자리는 목록에서 빠진다 — 고를 때 본 이름을 들고 있는다.
  const [seenName, setSeenName] = useState<string | null>(null);
  const pickedName = picked?.name ?? seenName;

  const discard = (slot: string) => {
    // 서버가 한 번 더 본다 — 이미 알림 채널이거나 다른 곳이 쓰는 자리는 지우지 않는다(in_use).
    void discardChannelSlot(slot)
      .then((result) => {
        if (result.ok && result.removed) router.refresh();
      })
      .catch(() => null);
  };

  useEffect(
    () => () => {
      if (madeSlot.current) discard(madeSlot.current);
    },
    // 떠날 때 한 번만 — discard 는 router 만 쓴다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const fail = (text: string) => {
    haptic("error");
    toast.show(text, true);
  };

  const finish = (channelId: string) => {
    haptic("success");
    notifyPaneMutated();
    closeSheet();
    router.refresh();
    open(`${detailBase}${channelId}`);
  };

  const chooseSlackChannel = (channelId: string | null, channelName?: string) => {
    if (!channelId) return;
    const slot = slackSlotForChannel(channelId);
    if (!slot) return fail(ch.errors.invalid);
    startTransition(async () => {
      try {
        const result = await setSlackTargetChannel(slot, channelId);
        if (!result.ok) return fail(slackErrorText(copy, result.error));
      } catch {
        return fail(copy.resultUnavailable);
      }
      if (madeSlot.current && madeSlot.current !== slot) discard(madeSlot.current);
      madeSlot.current = slot;
      setSeenName(channelName ? `#${channelName}` : null);
      setRef(slot);
      setBrowsing(false);
      setStep("bundle");
      router.refresh();
    });
  };

  const applyBundle = async (channelId: string, key: ChannelBundle): Promise<boolean> => {
    try {
      return (await applyChannelBundle({ bundle: key, channelId })).ok;
    } catch {
      return false;
    }
  };

  const submit = () => {
    if (!ref || !bundle) return;
    startTransition(async () => {
      try {
        if (needInvite) await recheckSlackTarget(ref);
        const result = await registerNotificationChannel({ provider: "slack", providerRef: ref });
        if (!result.ok) {
          if (result.error === "not_connected") setNeedInvite(true);
          return fail(channelErrorText(ch.errors, result.error));
        }
        if (madeSlot.current === ref) madeSlot.current = null;
        if (bundle !== "custom" && !(await applyBundle(result.channelId, bundle))) {
          // 채널은 만들어졌고 알림만 안 켜졌다 — 저장된 그대로 다시 읽고, 여기서 다시 적용하거나 채널을 열게 한다.
          setMade(result.channelId);
          notifyPaneMutated();
          router.refresh();
          return fail(ch.bundleFailed);
        }
        finish(result.channelId);
      } catch {
        fail(ch.errors.save_failed);
      }
    });
  };

  const retryBundle = () => {
    if (!made || !bundle || bundle === "custom") return;
    startTransition(async () => {
      if (await applyBundle(made, bundle)) finish(made);
      else fail(ch.bundleFailed);
    });
  };

  if (made) {
    return (
      <div className="itg-detail itg-add">
        <div className="itg-hd">
          <ServiceLogo kind="slack" size="head" />
          <div>
            <h2>{pickedName ?? ch.unnamed}</h2>
            <p className="itg-hd__st">
              <span>{copy.slackName}</span>
            </p>
          </div>
        </div>
        <div className="itg-alert is-info" role="alert">
          <span>{ch.bundleFailed}</span>
          <div className="itg-actions">
            <button className="itg-btn is-pri" disabled={pending} onClick={retryBundle} type="button">
              {ch.bundleRetry}
            </button>
            <button className="itg-btn" disabled={pending} onClick={() => finish(made)} type="button">
              {ch.openChannel}
            </button>
          </div>
        </div>
        {toast.node}
      </div>
    );
  }

  return (
    <div className="itg-detail itg-add">
      <div className="itg-hd">
        <ServiceLogo kind="slack" size="head" />
        <div>
          <h2>{ch.add}</h2>
          <p className="itg-hd__st">
            <span>{copy.slackName}</span>
          </p>
        </div>
      </div>

      <ol className="itg-steps" aria-label={ch.add}>
        <li className="done">
          <i>
            <Check aria-hidden="true" size={12} />
          </i>
          {ch.addStepService}
        </li>
        <li className={step === "channel" ? "on" : "done"}>
          <i>{step === "channel" ? 2 : <Check aria-hidden="true" size={12} />}</i>
          {ch.addStepChannel}
        </li>
        <li className={step === "bundle" ? "on" : undefined}>
          <i>3</i>
          {ch.addStepBundle}
        </li>
      </ol>

      {!slackLive ? (
        <div className="itg-alert is-info">
          <span>{ch.addNeedSlack}</span>
          <div className="itg-actions">
            <Link className="itg-btn is-sm is-pri" href={slackHref}>
              {ch.addOpenSlack}
            </Link>
            {onBack ? (
              <button className="itg-btn is-sm" onClick={onBack} type="button">
                {ch.back}
              </button>
            ) : null}
          </div>
        </div>
      ) : step === "channel" ? (
        <>
          {targets.length > 0 ? (
            <section className="itg-sec">
              <h3>{ch.addReady}</h3>
              <div className="itg-ch-list" role="listbox" aria-label={ch.addReady}>
                {targets.map((target) => (
                  <button
                    aria-selected={ref === target.providerRef}
                    className={`itg-ch${ref === target.providerRef ? " on" : ""}`}
                    key={target.providerRef}
                    onClick={() => {
                      setRef(target.providerRef);
                      setSeenName(target.name);
                      setBrowsing(false);
                    }}
                    role="option"
                    type="button"
                  >
                    {target.name}
                  </button>
                ))}
              </div>
            </section>
          ) : null}
          <section className="itg-sec">
            {targets.length > 0 ? (
              <div className="itg-actions">
                <button aria-expanded={browsing} className="itg-btn is-sm is-quiet" onClick={() => setBrowsing((value) => !value)} type="button">
                  <Plus aria-hidden="true" />
                  {ch.addPickSlack}
                </button>
              </div>
            ) : (
              <h3>{ch.addPickSlack}</h3>
            )}
            {browsing ? (
              <ChannelPicker allowNone={false} copy={copy} currentId={null} excludeIds={takenSlackIds} onChoose={chooseSlackChannel} onToast={toast.show} />
            ) : null}
          </section>
          <div className="itg-actions">
            <button className="itg-btn is-pri" disabled={!ref || pending} onClick={() => setStep("bundle")} type="button">
              {ch.next}
            </button>
            {onBack ? (
              <button className="itg-btn" disabled={pending} onClick={onBack} type="button">
                {ch.back}
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <>
          <section className="itg-sec">
            <h3>{pickedName ?? ch.addStepBundle}</h3>
            <div className="itg-bundles" role="radiogroup" aria-label={ch.addStepBundle}>
              {offered.map((item) => (
                <label className={`itg-bundle${bundle === item.key ? " on" : ""}`} key={item.key}>
                  <input checked={bundle === item.key} className="itg-rb" name="itg-bundle" onChange={() => setBundle(item.key)} type="radio" />
                  <span className="itg-bundle__t">
                    <b>
                      {ch.bundles[item.key].name}
                      <span className="num">{ch.bundleCount.replace("{n}", String(item.eventKeys.length))}</span>
                    </b>
                    <span>
                      {item.eventKeys
                        .map((key) => eventTitles[key])
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                </label>
              ))}
              <label className={`itg-bundle${bundle === "custom" ? " on" : ""}`}>
                <input checked={bundle === "custom"} className="itg-rb" name="itg-bundle" onChange={() => setBundle("custom")} type="radio" />
                <span className="itg-bundle__t">
                  <b>{ch.bundleCustom}</b>
                  <span>{ch.bundleCustomHint}</span>
                </span>
              </label>
            </div>
            <p className="itg-note">{ch.bundleNote}</p>
          </section>
          {needInvite ? (
            <div className="itg-alert is-info">
              <span>{ch.addInvite.replace("{channel}", pickedName ?? ch.unnamed)}</span>
              <InviteLine copy={copy} onToast={toast.show} />
            </div>
          ) : null}
          <div className="itg-actions">
            <button className="itg-btn is-pri" disabled={pending || !bundle} onClick={submit} type="button">
              {needInvite ? copy.stateInvitedRecheck : ch.addSubmit}
            </button>
            <button className="itg-btn" disabled={pending} onClick={() => setStep("channel")} type="button">
              {ch.back}
            </button>
          </div>
        </>
      )}
      {toast.node}
    </div>
  );
}

/** 모바일 목록의 「채널 추가」 — 표준 BottomSheet 에 같은 흐름을 띄운다. */
export function AddChannelButton(props: AddChannelFlowProps) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="itg-btn is-pri" onClick={() => setOpen(true)} type="button">
        <Plus aria-hidden="true" />
        {props.copy.channels.add}
      </button>
      {open ? (
        <BottomSheet ariaLabel={props.copy.channels.add} className="itg" onClose={() => setOpen(false)}>
          <div className="itg-sheet">
            <AddChannelFlow {...props} />
          </div>
        </BottomSheet>
      ) : null}
    </>
  );
}
