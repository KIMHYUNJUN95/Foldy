"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useOptimistic, useRef, useState, useTransition, type ReactNode } from "react";
import { ChevronDown, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";

import {
  enableChannelEvent,
  removeNotificationChannel,
  saveChannelEventOptions,
  saveChannelOptions,
  setChannelEvent,
  setNotificationChannelIncludeBooking,
  type ChannelEventGroupView,
  type ChannelEventOption,
  type ChannelSubscriptionView,
  type NotificationChannelView,
} from "@/actions/notification-channels";
import { recheckSlackTarget, setSlackTargetChannel, testSlackTarget } from "@/actions/slack-integration";
import { MultiPick } from "@/components/admin/ops/automation-shared";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import type { Locale } from "@/lib/i18n";
import type { ChannelMeta } from "@/lib/integrations/channel-screen";
import {
  channelErrorText,
  commonBuildingScope,
  commonLocale,
  conditionParts,
  conditionRowsOf,
  conditionsOfRows,
  enabledEventCount,
  groupSummary,
  serverSubsSync,
  unusedConditionFields,
  type ConditionField,
  type ConditionRow,
} from "@/lib/integrations/channel-view";
import { RESERVATION_ALERT_EVENTS } from "@/lib/notification-channels/message-preview";
import { MAX_CONDITION_AMOUNT, MAX_CONDITION_NIGHTS, hasChannelConditions, type ChannelConditions } from "@/lib/notification-channels/model";
import type { ReservationChannel } from "@/lib/notifications/settings-model";
import { notifyPaneMutated } from "@/lib/split-pane";
import { formatMoney } from "@/lib/zoned-date";

import { ChannelMessagePreview, LANG_NAME } from "./channel-preview";
import { channelDisplayTone } from "./display-rules";
import { ConfirmModal, ServiceLogo, ToneLabel, useResultToast, type IntegrationsCopy } from "./shared";
import { ChannelPicker, InviteLine, errorText as slackErrorText } from "./slack-panel";

/**
 * 설정 › 외부 서비스 연동 › 알림 채널 하나(0-I ① 「알림 채널 = 받는 사람」) — PC 오른쪽 패널 · 모바일 상세 · 모바일 「받을 알림」 공용.
 *
 * - 체크는 바로 저장한다(화면 먼저 바꾸고, 실패하면 그 줄만 되돌린다). 저장 단추는 조건 편집에만 있다.
 * - 건물 범위 · 발송 언어는 화면에서 채널 한 값으로 보이지만 저장은 구독마다다 — 채널 단위 액션 하나로 한 번에 바꾼다.
 * - 저장 요청은 한 줄로 세워 보낸다(같은 칸을 빠르게 두 번 눌러도 순서가 뒤집히지 않게).
 * - 「예약 정보 포함」 스위치도 바로 저장한다 — 켤 때만 먼저 확인한다(채널 구성원 모두에게 손님 이름 · 예약번호가 보인다).
 * 막는 것은 서버 액션이 다시 한다(integrations.manage).
 */

// 예약 알림 키 — 이 알림이 든 묶음 머리 바로 아래에 「예약 정보 포함」 스위치를 둔다.
const RESERVATION_EVENT_KEYS = new Set<string>(RESERVATION_ALERT_EVENTS);
const LOCALES: readonly Locale[] = ["ko", "ja", "en"];

/**
 * 웹훅(0-I D · 56b)이 같은 화면을 쓸 때 바꿔 끼우는 자리 — 받을 알림 · 건물 범위 · 조건은 Slack 채널과 **같은 코드**다.
 * 바뀌는 것은 머리(로고 · 상태), Slack 전용 조작(채널 고르기 · 초대), 미리보기(메시지 대신 발송 데이터), 발송 언어(웹훅에는 없다)뿐.
 */
export type ChannelPanelWebhook = {
  head: ReactNode;
  /** 머리 바로 아래 — 중지 안내 · 테스트 발송 · 변경. */
  top?: ReactNode;
  /** 모바일 상세의 「받을 알림 N개 ›」 바로 아래 — 같은 카드 모양의 「발송 기록 ›」. */
  afterEvents?: ReactNode;
  /** 건물 범위 아래 — 서명 키 · 삭제. */
  bottom?: ReactNode;
  eventsHint: string;
  includeHint: string;
  includeConfirmBody: string;
  preview: (input: { eventKey: string; id: string; includeBooking: boolean; checked: boolean }) => ReactNode;
};

export type ChannelPanelProps = {
  copy: IntegrationsCopy;
  channel: NotificationChannelView;
  /** 보는 사람 언어로 정한 채널 이름(자리 키는 화면에 내지 않는다). */
  name: string;
  /** 연결된 Slack 워크스페이스 이름 — 없으면 그 줄을 숨긴다. */
  workspaceName: string | null;
  /** 다른 알림 채널 · 연결된 채널이 이미 쓰는 Slack 채널 id — 「변경」 목록에서 뺀다. */
  takenSlackIds: string[];
  meta: ChannelMeta;
  eventGroups: ChannelEventGroupView[];
  eventTitles: Record<string, string>;
  groupTitles: Record<string, string>;
  buildings: Array<{ id: string; label: string }>;
  bookingSources: ReservationChannel[];
  defaultLocale: Locale;
  canManage: boolean;
  currencyCode: string;
  localeTag: string;
  /** pc = 한 패널에 전부 · mobile = 줄인 상세(받을 알림은 다음 화면) · mobile-events = 「받을 알림」 화면. */
  /** embed-events = 다른 화면(채널 추가의 마지막 단계) 안에 「받을 알림」 영역만. */
  variant: "pc" | "mobile" | "mobile-events" | "embed-events";
  /** 연결 해제 뒤 돌아갈 목록 주소. */
  listHref: string;
  /** 모바일 상세의 「받을 알림 N개 ›」 가 여는 주소. */
  eventsHref?: string;
  /** 목록의 「채널 선택 필요」 줄에서 왔을 때 — 채널 고르기를 편 채로 연다. */
  openPicker?: boolean;
  webhook?: ChannelPanelWebhook;
  /**
   * 결과 한 줄을 바깥(웹훅 상세 · 채널 추가)이 대신 띄울 때 — 넘기면 이 화면은 자기 것을 그리지 않는다.
   * 한 화면에 결과 줄이 둘 겹치지 않게(「복사 실패」 위에 「저장했습니다」).
   */
  onToast?: (text: string, bad?: boolean) => void;
};

type Sub = ChannelSubscriptionView;
type Result = { ok: true } | { ok: false; error: string };

function freshSub(eventKey: string): Sub {
  return { eventKey, buildingIds: [], scopeLost: false, locale: null, conditions: {} };
}

export function ChannelPanel(props: ChannelPanelProps) {
  const { copy, channel, name, meta, eventGroups, eventTitles, groupTitles, buildings, canManage, variant, listHref, eventsHref, webhook } = props;
  const centred = variant === "pc" || variant === "embed-events";
  const includeConfirmBody = webhook?.includeConfirmBody ?? copy.channels.includeBookingConfirmBody;
  const ch = copy.channels;
  const router = useRouter();
  const ownToast = useResultToast();
  const toast = props.onToast ? { show: props.onToast, node: null } : ownToast;
  const [subs, setSubs] = useState<Sub[]>(channel.subscriptions);
  const [busy, setBusy] = useState(0);
  // 서버가 새 구독 값을 보내면(router.refresh 다시 읽기) 화면 값도 맞춘다(2026-12-25). 같은 주소를 다시 열면 SW 가
  // 저장해 둔 옛 화면(구독 0개)을 먼저 내주고, 30초가 지난 저장본이면 sw-nav-fresh → router.refresh 로 새 값이 온다.
  // 처음 값만 쥐고 있으면 목록은 1개로 바뀌는데 상세는 「받을 알림 0개」로 남았다. 저장이 줄에 남아 있으면 그 값은 버린다.
  const [seenSubs, setSeenSubs] = useState<Sub[]>(channel.subscriptions);
  const sync = serverSubsSync(seenSubs, channel.subscriptions, busy);
  if (sync !== "same") {
    setSeenSubs(channel.subscriptions);
    if (sync === "apply") setSubs(channel.subscriptions);
  }
  const [editing, setEditing] = useState<string | null>(null);
  const tone = channelDisplayTone(meta.tone, Boolean(meta.slackChannelId));
  // 주소의 `change=1` 만 믿지 않는다 — 새로 고침 · 뒤로 가기로 다시 와도 채널을 이미 골랐으면 열지 않는다.
  const [picking, setPicking] = useState(Boolean(props.openPicker && canManage && tone === "needs_channel"));
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [pending, startTransition] = useTransition();
  // 스위치는 누르는 즉시 움직이고, 서버가 거절하면 React 가 원래 값으로 되돌린다.
  const [includeBooking, setIncludeBookingNow] = useOptimistic(channel.includeBookingDetails);
  const [includePending, startInclude] = useTransition();
  const [confirmInclude, setConfirmInclude] = useState(false);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const options = useMemo(() => new Map(eventGroups.flatMap((group) => group.events.map((event) => [event.key, event] as const))), [eventGroups]);
  const scopedKeys = useMemo(() => new Set([...options.values()].filter((event) => event.buildingScoped).map((event) => event.key)), [options]);
  const byKey = useMemo(() => new Map(subs.map((sub) => [sub.eventKey, sub] as const)), [subs]);
  const live = useMemo(() => subs.filter((sub) => options.has(sub.eventKey)), [subs, options]);
  const count = enabledEventCount(subs, eventGroups);
  const scope = commonBuildingScope(live, scopedKeys);
  const language = commonLocale(live);
  const anyLost = live.some((sub) => sub.scopeLost);
  // 「건물 선택」을 눌렀지만 아직 하나도 안 골랐을 때도 목록을 펴 둔다 — 고르기 전에는 저장하지 않는다(전체 건물 그대로).
  const [pickingScope, setPickingScope] = useState(false);
  const scopeMode: "all" | "pick" | null = scope.ids.length > 0 || pickingScope ? "pick" : scope.mixed || anyLost ? null : "all";
  const money = useCallback((amount: number) => formatMoney(amount, props.currencyCode, props.localeTag), [props.currencyCode, props.localeTag]);

  const errText = (code: string) => channelErrorText(ch.errors, code);

  /** 저장 한 건 — 줄 세워 보내고, 실패하면 `revert` 로 그 변화만 되돌린다. */
  const enqueue = (job: () => Promise<Result>, revert: () => void, okText: string = ch.saved) => {
    setBusy((n) => n + 1);
    queue.current = queue.current.then(async () => {
      let result: Result;
      try {
        result = await job();
      } catch {
        result = { ok: false, error: "save_failed" };
      }
      setBusy((n) => n - 1);
      if (result.ok) {
        haptic("success");
        toast.show(okText);
        notifyPaneMutated();
        router.refresh();
      } else {
        haptic("error");
        revert();
        toast.show(errText(result.error), true);
      }
    });
  };

  const putSub = (next: Sub) => setSubs((prev) => (prev.some((sub) => sub.eventKey === next.eventKey) ? prev.map((sub) => (sub.eventKey === next.eventKey ? next : sub)) : [...prev, next]));
  const dropSub = (eventKey: string) => setSubs((prev) => prev.filter((sub) => sub.eventKey !== eventKey));

  const toggle = (event: ChannelEventOption, on: boolean) => {
    const before = byKey.get(event.key) ?? null;
    if (on) {
      // 채널에 건물 범위 · 언어가 정해져 있으면 새로 켠 알림도 같은 값으로 시작한다.
      const buildingIds = event.buildingScoped && !scope.mixed ? scope.ids : [];
      const locale = language.mixed ? null : (language.locale as Locale | null);
      const next: Sub = { ...freshSub(event.key), buildingIds, locale };
      putSub(next);
      // 켜기 + 범위 · 언어를 서버가 한 번에 한다 — 실패하면 구독이 생기지 않으므로 이 줄만 되돌리면 된다.
      enqueue(
        () => enableChannelEvent({ buildingIds, channelId: channel.id, eventKey: event.key, locale }),
        () => dropSub(event.key),
      );
      return;
    }
    dropSub(event.key);
    enqueue(
      () => setChannelEvent({ channelId: channel.id, enabled: false, eventKey: event.key }),
      () => (before ? putSub(before) : undefined),
    );
  };

  /** 켜진 구독 여러 줄에 같은 값을 차례로 적용 — 중간에 실패하면 아직 안 바뀐 줄만 되돌린다. */
  const applyToMany = (targets: Sub[], change: (sub: Sub) => Sub) => {
    if (targets.length === 0) return;
    const before = new Map(targets.map((sub) => [sub.eventKey, sub] as const));
    setSubs((prev) => prev.map((sub) => (before.has(sub.eventKey) ? change(sub) : sub)));
    const done = new Set<string>();
    enqueue(
      async () => {
        for (const sub of targets) {
          const next = change(sub);
          const result = await saveChannelEventOptions({
            buildingIds: next.buildingIds,
            channelId: channel.id,
            conditions: next.conditions,
            eventKey: next.eventKey,
            locale: next.locale,
          });
          if (!result.ok) return result;
          done.add(sub.eventKey);
        }
        return { ok: true };
      },
      () => setSubs((prev) => prev.map((sub) => (before.has(sub.eventKey) && !done.has(sub.eventKey) ? (before.get(sub.eventKey) as Sub) : sub))),
    );
  };

  /**
   * 채널의 건물 범위 · 언어를 한 번에 저장한다(서버가 그 채널 구독 전부를 한꺼번에 바꾼다).
   * 다른 쪽 값이 알림마다 다르면(섞임) 그 값을 덮어쓰지 않도록 구독마다 저장하는 길로 돌린다.
   */
  const saveOptions = (next: { ids?: string[]; locale?: Locale | null }) => {
    const ids = next.ids ?? scope.ids;
    const locale = next.locale !== undefined ? next.locale : (language.locale as Locale | null);
    const otherMixed = next.ids !== undefined ? language.mixed : scope.mixed || anyLost;
    if (otherMixed) {
      if (next.ids !== undefined) {
        applyToMany(
          live.filter((sub) => scopedKeys.has(sub.eventKey)),
          (sub) => ({ ...sub, buildingIds: ids, scopeLost: false }),
        );
      } else {
        applyToMany(live, (sub) => ({ ...sub, locale }));
      }
      return;
    }
    const before = new Map(live.map((sub) => [sub.eventKey, sub] as const));
    setSubs((prev) => prev.map((sub) => (before.has(sub.eventKey) ? { ...sub, buildingIds: scopedKeys.has(sub.eventKey) ? ids : [], locale, scopeLost: false } : sub)));
    enqueue(
      () => saveChannelOptions(channel.id, { buildingIds: ids, locale }),
      () => setSubs((prev) => prev.map((sub) => before.get(sub.eventKey) ?? sub)),
    );
  };

  const chooseScopeMode = (mode: "all" | "pick") => {
    setPickingScope(mode === "pick");
    if (mode === "all" && (scope.ids.length > 0 || scope.mixed || anyLost)) saveOptions({ ids: [] });
  };

  const toggleBuilding = (buildingId: string) => {
    const ids = scope.ids.includes(buildingId) ? scope.ids.filter((id) => id !== buildingId) : [...scope.ids, buildingId];
    // 마지막 하나는 풀지 않는다 — 빈 값은 「전체 건물」이라 조용히 넓어진다. 전체로 바꾸려면 위에서 고른다.
    if (ids.length === 0) return;
    saveOptions({ ids });
  };

  const changeLanguage = (value: string) => {
    if (!(LOCALES as readonly string[]).includes(value)) return;
    saveOptions({ locale: value as Locale });
  };

  const saveConditions = (eventKey: string, conditions: ChannelConditions) => {
    const before = byKey.get(eventKey);
    if (!before) return;
    putSub({ ...before, conditions });
    setEditing(null);
    enqueue(
      () => saveChannelEventOptions({ buildingIds: before.buildingIds, channelId: channel.id, conditions, eventKey, locale: before.locale }),
      () => putSub(before),
    );
  };

  const runSlack = (job: () => Promise<{ ok: boolean; error?: string }>, okText: string) => {
    startTransition(async () => {
      try {
        const result = await job();
        if (result.ok) {
          haptic("success");
          toast.show(okText);
          notifyPaneMutated();
          router.refresh();
        } else {
          haptic("error");
          toast.show(slackErrorText(copy, result.error ?? "failed"), true);
        }
      } catch {
        haptic("error");
        toast.show(copy.resultUnavailable, true);
      }
    });
  };

  const remove = () => {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof removeNotificationChannel>> | { ok: false; error: "save_failed" };
      try {
        result = await removeNotificationChannel(channel.id);
      } catch {
        result = { ok: false, error: "save_failed" };
      }
      if (!result.ok) {
        haptic("error");
        setConfirmRemove(false);
        toast.show(errText(result.error), true);
        return;
      }
      haptic("success");
      notifyPaneMutated();
      router.replace(listHref);
      router.refresh();
    });
  };

  const saveIncludeBooking = (value: boolean) => {
    setConfirmInclude(false);
    startInclude(async () => {
      setIncludeBookingNow(value);
      let result: Awaited<ReturnType<typeof setNotificationChannelIncludeBooking>> | { ok: false; error: "failed" };
      try {
        result = await setNotificationChannelIncludeBooking(channel.id, value);
      } catch {
        result = { ok: false, error: "failed" };
      }
      if (!result.ok) {
        haptic("error");
        toast.show(errText(result.error), true);
        return;
      }
      haptic("success");
      toast.show(value ? ch.includeBookingOnDone : ch.includeBookingOffDone);
      notifyPaneMutated();
      router.refresh();
    });
  };

  // 켤 때만 확인한다 — 끄는 쪽은 정보를 줄이는 일이라 바로 한다.
  const onIncludeBooking = (value: boolean) => (value ? setConfirmInclude(true) : saveIncludeBooking(false));

  const includeItems = (
    <span className="itg-items">
      {Object.values(ch.includeBookingItems).map((item) => (
        <span key={item}>{item}</span>
      ))}
    </span>
  );
  // PC 는 가운데 확인 창, 모바일은 공용 바텀 시트.
  const includeConfirm =
    centred ? (
      <ConfirmModal
        body={
          <>
            <span className="itg-modal__lead">{includeConfirmBody}</span>
            {includeItems}
          </>
        }
        cancelLabel={copy.cancel}
        okLabel={ch.includeBookingConfirmOk}
        onCancel={() => setConfirmInclude(false)}
        onConfirm={() => saveIncludeBooking(true)}
        open={confirmInclude}
        title={ch.includeBookingConfirmTitle}
      />
    ) : confirmInclude ? (
      <BottomSheet ariaLabel={ch.includeBookingConfirmTitle} className="itg" onClose={() => setConfirmInclude(false)}>
        <div className="itg-sheet">
          <h2 className="itg-sheet__h">{ch.includeBookingConfirmTitle}</h2>
          <p className="itg-sheet__p">{includeConfirmBody}</p>
          {includeItems}
          <div className="itg-actions">
            <button className="itg-btn" onClick={() => setConfirmInclude(false)} type="button">
              {copy.cancel}
            </button>
            <button className="itg-btn is-pri" onClick={() => saveIncludeBooking(true)} type="button">
              {ch.includeBookingConfirmOk}
            </button>
          </div>
        </div>
      </BottomSheet>
    ) : null;

  const conditionLine = (sub: Sub) => {
    const parts = conditionParts(sub.conditions, { ...ch.summary, sources: ch.sources }, money);
    return parts.length === 0 ? ch.condAlways : `${ch.condCount.replace("{n}", String(parts.length))} · ${parts.join(", ")}`;
  };

  const editingSub = editing ? byKey.get(editing) ?? null : null;
  const editor = editingSub ? (
    <ConditionEditor
      bookingSources={props.bookingSources}
      copy={copy}
      initial={editingSub.conditions}
      key={editingSub.eventKey}
      money={money}
      onCancel={() => setEditing(null)}
      onSave={(conditions) => saveConditions(editingSub.eventKey, conditions)}
      title={eventTitles[editingSub.eventKey] ?? ch.eventUnnamed}
      withBack={centred}
    />
  ) : null;

  const events = (
    <section className="itg-sec">
      <h3>{ch.eventsTitle.replace("{n}", String(count))}</h3>
      <p>{webhook?.eventsHint ?? ch.eventsHint}</p>
      <div className="itg-evg">
        {eventGroups.map((group) => (
          <EventGroup
            canManage={canManage}
            channelName={name}
            conditionLine={conditionLine}
            copy={copy}
            currency={props.currencyCode}
            events={group.events}
            includeBooking={includeBooking}
            includeHint={webhook?.includeHint ?? ch.includeBookingHint}
            includePending={includePending}
            renderPreview={webhook?.preview}
            key={group.group}
            onIncludeBooking={onIncludeBooking}
            previewLocale={(sub) => (sub?.locale as Locale | null | undefined) ?? (language.mixed ? null : (language.locale as Locale | null)) ?? props.defaultLocale}
            onEdit={setEditing}
            onToggle={toggle}
            subs={byKey}
            groupKey={group.group}
            title={groupTitles[group.group] ?? ch.eventUnnamed}
            titles={eventTitles}
          />
        ))}
      </div>
    </section>
  );

  if (variant === "mobile-events") {
    return (
      <div className="itg-detail">
        {/* 태블릿 오른쪽 칸에는 뒤로 갈 길이 없다(밀어서 뒤로 · 셸 머리줄이 없다) — 칸 안에서만 보이는 한 줄. */}
        <Link className="itg-paneback" href={listHref} replace>
          <ChevronLeft aria-hidden="true" size={20} />
          {ch.backToChannel}
        </Link>
        <div>
          <h1 className="itg-title" data-large-title="">
            {ch.eventsScreenTitle}
          </h1>
          <p className="itg-note" style={{ marginTop: 4 }}>
            {name}
          </p>
        </div>
        {!canManage ? <p className="itg-note">{ch.readOnly}</p> : null}
        {events}
        {editor ? (
          <BottomSheet ariaLabel={ch.condEdit} className="itg" onClose={() => setEditing(null)}>
            <div className="itg-sheet">{editor}</div>
          </BottomSheet>
        ) : null}
        {includeConfirm}
        {toast.node}
      </div>
    );
  }

  if (variant === "embed-events") {
    return (
      <>
        {!canManage ? <p className="itg-note">{ch.readOnly}</p> : null}
        {editor ?? events}
        {includeConfirm}
        {toast.node}
      </>
    );
  }

  if (variant === "pc" && editor) {
    return (
      <div className="itg-detail">
        {editor}
        {toast.node}
      </div>
    );
  }

  const picker = picking ? (
    <ChannelPicker
      allowNone={false}
      copy={copy}
      currentId={meta.slackChannelId}
      excludeIds={props.takenSlackIds}
      onChoose={(channelId) => {
        setPicking(false);
        if (!channelId) return;
        runSlack(async () => {
          const result = await setSlackTargetChannel(channel.providerRef, channelId);
          return result.ok ? { ok: true } : { ok: false, error: result.error };
        }, ch.saved);
      }}
      onToast={toast.show}
    />
  ) : null;

  return (
    <div className="itg-detail">
      {webhook ? webhook.head : (
      <div className="itg-hd">
        <ServiceLogo kind="slack" size="head" />
        <div>
          <h2 data-large-title="">{name}</h2>
          <p className="itg-hd__st">
            {tone === "needs_channel" && canManage ? (
              <button className="itg-tonebtn" disabled={pending} onClick={() => setPicking(true)} type="button">
                <ToneLabel copy={copy} tone={tone} />
              </button>
            ) : (
              <ToneLabel copy={copy} tone={tone} />
            )}
            <span>{meta.lastSent ? ch.lastSent.replace("{when}", meta.lastSent) : ch.neverSent}</span>
          </p>
          {props.workspaceName ? <p className="itg-hd__ws">{ch.workspace.replace("{name}", props.workspaceName)}</p> : null}
        </div>
      </div>
      )}

      {!canManage ? <p className="itg-note">{ch.readOnly}</p> : null}

      {webhook ? (webhook.top ?? null) : (
      <>
      {meta.problem === "not_in_channel" ? (
        <div className="itg-alert is-info">
          <span>{copy.stateNotInChannel.replace("{channel}", name)}</span>
          <InviteLine copy={copy} onToast={toast.show} />
          {canManage ? (
            <div className="itg-actions">
              <button className="itg-btn is-sm is-pri" disabled={pending} onClick={() => runSlack(async () => recheckSlackTarget(channel.providerRef), copy.recheckOk)} type="button">
                {copy.stateInvitedRecheck}
              </button>
            </div>
          ) : null}
        </div>
      ) : tone === "needs_channel" ? (
        <div className="itg-alert is-warn" role="status">
          <span>{ch.needsChannelBody}</span>
          {canManage ? (
            <div className="itg-actions">
              <button className="itg-btn is-sm is-pri" disabled={pending} onClick={() => setPicking(true)} type="button">
                {ch.needsChannelAction}
              </button>
            </div>
          ) : null}
        </div>
      ) : meta.tone !== "connected" && meta.tone !== "load_failed" ? (
        <p className="itg-alert" role="status">
          {ch.notConnected}
        </p>
      ) : null}

      {canManage ? (
        <div className="itg-actions">
          <button
            className="itg-btn is-sm"
            disabled={pending}
            onClick={() =>
              runSlack(async () => {
                const result = await testSlackTarget(channel.providerRef);
                return result.ok ? { ok: true } : { ok: false, error: "failed" };
              }, ch.testOk)
            }
            type="button"
          >
            {ch.test}
          </button>
          <button aria-expanded={variant === "pc" ? picking : undefined} className="itg-btn is-sm" disabled={pending} onClick={() => setPicking((value) => !value)} type="button">
            {ch.change}
          </button>
        </div>
      ) : null}
      {variant === "pc" ? picker : null}
      {variant === "mobile" && picking ? (
        <BottomSheet ariaLabel={copy.pickerTitle} className="itg" onClose={() => setPicking(false)}>
          <div className="itg-sheet">
            <h2 className="itg-sheet__h">{copy.pickerTitle}</h2>
            {picker}
          </div>
        </BottomSheet>
      ) : null}
      </>
      )}

      {variant === "pc" ? (
        events
      ) : (
        <>
          <Link className="itg-nav" href={eventsHref ?? listHref}>
            <span>{ch.eventsTitle.replace("{n}", String(count))}</span>
            <ChevronRight aria-hidden="true" size={18} />
          </Link>
          {webhook?.afterEvents ?? null}
        </>
      )}

      <section className="itg-sec">
        {anyLost ? (
          <p className="itg-alert" role="status">
            {ch.scopeLost}
          </p>
        ) : null}
        {live.length === 0 ? <p className="itg-note">{ch.optionsNeedEvents}</p> : null}
        <fieldset aria-busy={busy > 0 || undefined} className="itg-opt" disabled={!canManage || live.length === 0 || buildings.length === 0}>
          <legend>{ch.scope}</legend>
          <div className="itg-opt__row">
            <label className="itg-opt__c">
              <input checked={scopeMode === "all"} className="itg-rb" name={`itg-scope-${channel.id}`} onChange={() => chooseScopeMode("all")} type="radio" />
              <span>{ch.scopeAll}</span>
            </label>
            <label className="itg-opt__c">
              <input checked={scopeMode === "pick"} className="itg-rb" name={`itg-scope-${channel.id}`} onChange={() => chooseScopeMode("pick")} type="radio" />
              <span>{ch.scopePick}</span>
            </label>
          </div>
          {scope.mixed && !pickingScope ? <p className="itg-note">{ch.scopeMixed}</p> : null}
          <p className="itg-note">{ch.scopeNote}</p>
          {scopeMode === "pick" ? (
            <>
              <div aria-label={ch.scopePick} className="itg-opt__list" role="group">
                {buildings.map((building) => (
                  <label className="itg-opt__c" key={building.id}>
                    <input checked={scope.ids.includes(building.id)} className="itg-cb" onChange={() => toggleBuilding(building.id)} type="checkbox" />
                    <span>{building.label}</span>
                  </label>
                ))}
              </div>
              {scope.ids.length <= 1 ? <p className="itg-note">{ch.scopePickHint}</p> : null}
            </>
          ) : null}
        </fieldset>
        {webhook ? null : (
        <fieldset aria-busy={busy > 0 || undefined} className="itg-opt" disabled={!canManage || live.length === 0}>
          <legend>{ch.language}</legend>
          <div className="itg-opt__row">
            {LOCALES.map((locale) => (
              <label className="itg-opt__c" key={locale}>
                <input
                  checked={!language.mixed && (language.locale ?? props.defaultLocale) === locale}
                  className="itg-rb"
                  name={`itg-lang-${channel.id}`}
                  onChange={() => changeLanguage(locale)}
                  type="radio"
                />
                <span lang={locale}>{LANG_NAME[locale]}</span>
              </label>
            ))}
          </div>
          {language.mixed ? <p className="itg-note">{ch.languageMixed}</p> : null}
        </fieldset>
        )}
      </section>

      {webhook ? (webhook.bottom ?? null) : (
      <>
      {canManage ? (
        <div className="itg-actions">
          <button className="itg-btn is-sm is-danger" disabled={pending} onClick={() => setConfirmRemove(true)} type="button">
            {ch.remove}
          </button>
        </div>
      ) : null}

      <ConfirmModal
        body={ch.removeBody}
        cancelLabel={copy.cancel}
        danger
        okLabel={ch.remove}
        onCancel={() => setConfirmRemove(false)}
        onConfirm={remove}
        open={confirmRemove}
        pending={pending}
        title={ch.removeTitle}
      />
      </>
      )}
      {variant === "pc" ? includeConfirm : null}
      {toast.node}
    </div>
  );
}

// ── 묶음 하나(접기 · 펴기) ────────────────────────────────────────────────

function EventGroup({
  copy,
  groupKey,
  title,
  events,
  subs,
  titles,
  canManage,
  conditionLine,
  onToggle,
  onEdit,
  channelName,
  currency,
  includeBooking,
  includeHint,
  includePending,
  onIncludeBooking,
  previewLocale,
  renderPreview,
}: {
  copy: IntegrationsCopy;
  groupKey: string;
  title: string;
  events: ChannelEventOption[];
  subs: Map<string, Sub>;
  titles: Record<string, string>;
  canManage: boolean;
  conditionLine: (sub: Sub) => string;
  onToggle: (event: ChannelEventOption, on: boolean) => void;
  onEdit: (eventKey: string) => void;
  channelName: string;
  currency: string;
  includeBooking: boolean;
  includePending: boolean;
  onIncludeBooking: (value: boolean) => void;
  /** 그 알림이 나가는 언어 — 알림마다 다르면 그 값, 아니면 채널 언어, 없으면 회사 기본 언어. */
  previewLocale: (sub: Sub | undefined) => Locale;
  includeHint: string;
  /** 웹훅 — 메시지 미리보기 대신 발송 데이터 예시를 그린다. */
  renderPreview?: ChannelPanelWebhook["preview"];
}) {
  const ch = copy.channels;
  const [previewing, setPreviewing] = useState<string | null>(null);
  const hasReservationAlerts = events.some((event) => RESERVATION_EVENT_KEYS.has(event.key));
  const summary = groupSummary(events, new Set(subs.keys()), titles);
  // 처음엔 받는 알림이 있는 묶음만 펴 둔다 — 그 뒤로는 사용자가 연 대로.
  const [open, setOpen] = useState(summary.count > 0);
  const id = `itg-evg-${groupKey}`;
  return (
    <div className={`itg-evgroup${open ? " is-open" : ""}`}>
      <button aria-controls={id} aria-expanded={open} className="itg-evgroup__h" onClick={() => setOpen((value) => !value)} type="button">
        <span className="itg-evgroup__t">
          <b>{title}</b>
          <span className={summary.count === 0 ? "is-off" : undefined}>
            {summary.count === 0 ? ch.groupOff : [ch.groupOn.replace("{n}", String(summary.count)), summary.names.join(", ")].filter(Boolean).join(" · ")}
          </span>
        </span>
        <ChevronDown aria-hidden="true" size={18} />
      </button>
      {open ? (
        <div className="itg-evlist" id={id}>
          {hasReservationAlerts ? (
            <div className="itg-sw">
              <span className="itg-sw__t" id={`${id}-include`}>
                <b>{ch.includeBooking}</b>
                <span>{includeHint}</span>
              </span>
              <button
                aria-busy={includePending || undefined}
                aria-checked={includeBooking}
                aria-labelledby={`${id}-include`}
                className="itg-switch"
                disabled={!canManage || includePending}
                onClick={() => onIncludeBooking(!includeBooking)}
                role="switch"
                type="button"
              >
                <i aria-hidden="true" />
              </button>
            </div>
          ) : null}
          {events.map((event) => {
            const sub = subs.get(event.key);
            const checkId = `${id}-${event.key}`;
            const previewId = `${checkId}-pv`;
            const title = titles[event.key] ?? ch.eventUnnamed;
            const open = previewing === event.key;
            return (
              <div className="itg-evitem" key={event.key}>
                <div className="itg-ev">
                  <input checked={Boolean(sub)} className="itg-cb" disabled={!canManage} id={checkId} onChange={(e) => onToggle(event, e.target.checked)} type="checkbox" />
                  <label className="itg-ev__t" htmlFor={checkId}>
                    <b>{title}</b>
                    {sub && event.supportsConditions ? <span>{conditionLine(sub)}</span> : null}
                  </label>
                  <span className="itg-ev__a">
                    {sub && event.supportsConditions && canManage && !sub.scopeLost ? (
                      <button className="itg-btn is-sm is-quiet" onClick={() => onEdit(event.key)} type="button">
                        {hasChannelConditions(sub.conditions) ? ch.condEdit : ch.condAdd}
                      </button>
                    ) : null}
                    <button
                      aria-controls={open ? previewId : undefined}
                      aria-expanded={open}
                      aria-label={ch.previewRegion.replace("{name}", title)}
                      className="itg-btn is-sm is-quiet"
                      onClick={() => setPreviewing(open ? null : event.key)}
                      type="button"
                    >
                      {ch.preview}
                    </button>
                  </span>
                </div>
                {open && renderPreview ? (
                  renderPreview({ eventKey: event.key, id: previewId, includeBooking, checked: Boolean(sub) })
                ) : open ? (
                  <ChannelMessagePreview
                    channelName={channelName}
                    checked={Boolean(sub)}
                    copy={copy}
                    currency={currency}
                    eventKey={event.key}
                    eventTitle={title}
                    id={previewId}
                    includeBookingDetails={includeBooking}
                    locale={previewLocale(sub)}
                  />
                ) : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}

// ── 조건 편집(이 영역에만 저장 단추) ───────────────────────────────────────────

function ConditionEditor({
  copy,
  title,
  initial,
  bookingSources,
  money,
  withBack,
  onSave,
  onCancel,
}: {
  copy: IntegrationsCopy;
  title: string;
  initial: ChannelConditions;
  bookingSources: ReservationChannel[];
  money: (amount: number) => string;
  withBack: boolean;
  onSave: (conditions: ChannelConditions) => void;
  onCancel: () => void;
}) {
  const ch = copy.channels;
  const [rows, setRows] = useState<ConditionRow[]>(() => conditionRowsOf(initial));
  const unused = unusedConditionFields(rows);
  const result = conditionsOfRows(rows, { maxAmount: MAX_CONDITION_AMOUNT, maxNights: MAX_CONDITION_NIGHTS });

  const patch = (index: number, next: Partial<ConditionRow>) => setRows((prev) => prev.map((row, i) => (i === index ? { ...row, ...next } : row)));

  return (
    <div className="itg-cond">
      {withBack ? (
        <button className="itg-back" onClick={onCancel} type="button">
          <ChevronLeft aria-hidden="true" size={18} />
          {ch.condBack}
        </button>
      ) : null}
      <h2 className="itg-cond__h">{title}</h2>
      <div className="itg-cond__rows">
        {rows.map((row, index) => {
          const amount = row.field === "minAmount" || row.field === "maxAmount";
          const numeric = /^\d{1,13}$/.test(row.value.trim()) ? Number(row.value.trim()) : null;
          return (
            <div className="itg-cond__row" key={row.field}>
              <span className="itg-selwrap">
                <select
                  aria-label={ch.condField}
                  className="itg-select"
                  onChange={(event) => patch(index, { channels: [], field: event.target.value as ConditionField, value: "" })}
                  value={row.field}
                >
                  {[row.field, ...unused].map((field) => (
                    <option key={field} value={field}>
                      {ch.fields[field]}
                    </option>
                  ))}
                </select>
                <ChevronDown aria-hidden="true" size={16} />
              </span>
              {row.field === "channels" ? (
                <MultiPick
                  ariaLabel={ch.fields.channels}
                  cls="itg-msel"
                  emptyLabel={ch.sourcePick}
                  onToggle={(value) => {
                    const source = value as ReservationChannel;
                    patch(index, { channels: row.channels.includes(source) ? row.channels.filter((item) => item !== source) : bookingSources.filter((item) => item === source || row.channels.includes(item)) });
                  }}
                  options={bookingSources.map((source) => ({ label: ch.sources[source], value: source }))}
                  selected={row.channels}
                />
              ) : (
                <span className="itg-num">
                  <input
                    aria-label={`${ch.fields[row.field]} ${ch.condValue}`}
                    inputMode="numeric"
                    maxLength={13}
                    onChange={(event) => patch(index, { value: event.target.value.replace(/[^\d]/g, "") })}
                    type="text"
                    value={row.value}
                  />
                  <span className="num">{amount ? (numeric !== null ? money(numeric) : "") : numeric === 1 ? ch.nightsUnitOne : ch.nightsUnit}</span>
                </span>
              )}
              <button aria-label={ch.condRemove} className="itg-x" onClick={() => setRows((prev) => prev.filter((_, i) => i !== index))} type="button">
                <X aria-hidden="true" size={16} />
              </button>
            </div>
          );
        })}
      </div>
      <button
        className="itg-btn is-sm is-quiet itg-cond__add"
        disabled={unused.length === 0}
        onClick={() => setRows((prev) => [...prev, { channels: [], field: unused[0], value: "" }])}
        type="button"
      >
        <Plus aria-hidden="true" />
        {ch.condAdd}
      </button>
      <p className="itg-note">{result === null ? ch.condInvalid : ch.condNote}</p>
      <div className="itg-actions">
        <button className="itg-btn is-pri" disabled={result === null} onClick={() => (result ? onSave(result) : undefined)} type="button">
          {ch.save}
        </button>
        <button className="itg-btn" onClick={onCancel} type="button">
          {copy.cancel}
        </button>
      </div>
    </div>
  );
}
