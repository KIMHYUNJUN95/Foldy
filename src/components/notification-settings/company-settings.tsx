"use client";

import { ChevronRight } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useMemo, useState, useTransition, type ReactNode } from "react";

import {
  saveNotificationCompanySettings,
  saveNotificationOffHoursRecipients,
  type CompanyEventPatch,
  type CompanyWidePatch,
  type NotificationSettingsResult,
} from "@/actions/notification-settings";
import { MultiSelectMenu } from "@/components/shared/multi-select-menu";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import { alertLevelOptions, companyPreviewUi, osLevelPatch } from "@/lib/notifications/b1-screen";
import type { NotificationOsLevel } from "@/lib/notifications/catalog";
import type { PreviewLevel } from "@/lib/notifications/native-settings";
import {
  DEFAULT_RETENTION_DAYS,
  MAX_ESCALATION_MINUTES,
  RETENTION_DAY_OPTIONS,
  SETTING_GROUPS,
  type RetentionDays,
  type CompanyEventView,
  type CompanySettingsView,
  type CompanyWideView,
  type OffHoursCallView,
  type OrgUrgency,
  type SettingGroup,
  triggerPatch,
} from "@/lib/notifications/settings-model";

import { NsConfirm, NsSwitch, NsTimeField, TIME_RE, errorText, fill, useAfterPending, type NsCopy } from "./ns-shared";
import { eventName } from "./personal-settings";

type ShowToast = (text: string, opts?: { tone?: "ok" | "error"; undo?: () => void }) => void;
type Panel = SettingGroup | "wide";

type EventDraft = { urgency?: OrgUrgency; locked?: boolean; first?: string; final?: string; referenceTime?: string; osLevel?: NotificationOsLevel; trigger?: number };
type WideDraft = { offHoursUrgent?: "digest" | "push"; workDayStart?: string; workDayEnd?: string; morningSummaryTime?: string; retentionDays?: RetentionDays };

const DEFAULT_WORK_START = "09:00";
const DEFAULT_WORK_END = "18:00";
const MINUTES_RE = /^\d{1,4}$/;
// 상한은 서버 검사와 같은 상수(MAX_ESCALATION_MINUTES = 1440).
const validMinutes = (value: string) => MINUTES_RE.test(value) && Number(value) >= 1 && Number(value) <= MAX_ESCALATION_MINUTES;

/** 지금 보이는 값(바꾼 칸이 있으면 그것). */
function eventValues(view: CompanyEventView, draft: EventDraft | undefined) {
  const locked = draft?.locked ?? view.locked;
  // 잠그면 「아침에 한 번에」는 쓸 수 없다 → 보통으로 보인다(서버도 같은 판정).
  const digestAllowed = !locked && view.escalation === null;
  let urgency = draft?.urgency ?? view.urgency;
  if (urgency === "digest" && !digestAllowed) urgency = "normal";
  // 앱 안 알림만인 사건은 「급해요」(푸시)가 없다 → 보통으로 보인다(서버도 거절).
  if (urgency === "urgent" && !view.urgentAllowed) urgency = "normal";
  return {
    locked,
    urgency,
    digestAllowed,
    first: draft?.first ?? String(view.escalation?.first ?? ""),
    final: draft?.final ?? String(view.escalation?.final ?? ""),
    referenceTime: draft?.referenceTime ?? view.referenceTime ?? view.defaultReferenceTime ?? "",
    osLevel: draft?.osLevel ?? view.osLevel,
    trigger: draft?.trigger ?? view.trigger?.minutes ?? null,
  };
}

/** 「언제부터 알릴까요」 칸 이름 — 시간 단위 사건은 딱 떨어지면 시간, 아니면 분(옛 값). */
function triggerLabel(copy: NsCopy, unit: "minutes" | "hours", minutes: number): string {
  if (unit === "hours" && minutes % 60 === 0) return fill(copy.trigger.hours, { n: String(minutes / 60) });
  return fill(copy.trigger.minutes, { n: String(minutes) });
}

/** 바꾼 칸 → 서버로 보낼 묶음. 바뀐 게 없으면 null, 값이 틀리면 "invalid". */
function eventPatch(view: CompanyEventView, draft: EventDraft | undefined, canChangeLock: boolean): CompanyEventPatch | "invalid" | null {
  if (!draft) return null;
  const v = eventValues(view, draft);
  const patch: CompanyEventPatch = { eventKey: view.key };
  let changed = false;
  if (canChangeLock && v.locked !== view.locked) {
    patch.locked = v.locked;
    changed = true;
  }
  if (v.urgency !== view.urgency) {
    patch.urgency = v.urgency;
    changed = true;
  }
  // 「울림」(B1 결정 ⑥) — 추천과 같으면 null(추천 따라가기). 추천보다 높이기는 화면이 막고 서버도 invalid.
  const os = osLevelPatch(view.osLevel, view.recommendedOsLevel, v.osLevel);
  if (os !== undefined) {
    patch.osLevel = os;
    changed = true;
  }
  if (view.escalation && v.urgency === "urgent") {
    if (v.first !== String(view.escalation.first)) {
      if (!validMinutes(v.first)) return "invalid";
      patch.escalationMinutes = Number(v.first);
      changed = true;
    }
    if (v.final !== String(view.escalation.final)) {
      if (!validMinutes(v.final)) return "invalid";
      patch.escalationMinutesFinal = Number(v.final);
      changed = true;
    }
  }
  // 「언제부터 알릴까요」 — 추천(제품 기본)과 같으면 null(기본 따라가기).
  const trigger = triggerPatch(view.trigger, v.trigger);
  if (trigger !== undefined) {
    patch.triggerMinutes = trigger;
    changed = true;
  }
  const currentRef = view.referenceTime ?? view.defaultReferenceTime ?? "";
  if (view.defaultReferenceTime && v.referenceTime !== currentRef) {
    if (!TIME_RE.test(v.referenceTime)) return "invalid";
    patch.referenceTime = v.referenceTime;
    changed = true;
  }
  return changed ? patch : null;
}

/** 근무 외 받는 사람 — 고른 값이 지금 저장된 값과 다른가(순서 무관). 받을 수 없게 된 옛 줄이 있으면 저장으로 정리한다. */
function onCallChanged(view: OffHoursCallView | null, draft: string[] | null): boolean {
  if (!view || draft === null) return false;
  if (view.staleCount > 0) return true;
  if (draft.length !== view.selected.length) return true;
  const saved = new Set(view.selected);
  return draft.some((id) => !saved.has(id));
}

function wideValues(view: CompanyWideView, draft: WideDraft) {
  return {
    offHoursUrgent: draft.offHoursUrgent ?? view.offHoursUrgent,
    workDayStart: draft.workDayStart ?? view.workDayStart ?? DEFAULT_WORK_START,
    workDayEnd: draft.workDayEnd ?? view.workDayEnd ?? DEFAULT_WORK_END,
    morningSummaryTime: draft.morningSummaryTime ?? view.morningSummaryTime,
    retentionDays: draft.retentionDays ?? view.retentionDays,
  };
}

function widePatch(view: CompanyWideView, draft: WideDraft): CompanyWidePatch | "invalid" | null {
  const v = wideValues(view, draft);
  const patch: CompanyWidePatch = {};
  let changed = false;
  if (v.offHoursUrgent !== view.offHoursUrgent) {
    patch.offHoursUrgent = v.offHoursUrgent;
    changed = true;
  }
  const curStart = view.workDayStart ?? DEFAULT_WORK_START;
  const curEnd = view.workDayEnd ?? DEFAULT_WORK_END;
  if (v.workDayStart !== curStart || v.workDayEnd !== curEnd) {
    if (!TIME_RE.test(v.workDayStart) || !TIME_RE.test(v.workDayEnd) || v.workDayStart === v.workDayEnd) return "invalid";
    // 추천(9:00~18:00)과 같으면 칸을 비운다 — 회사 값이 아니라 기본을 따라간다.
    const isDefault = v.workDayStart === DEFAULT_WORK_START && v.workDayEnd === DEFAULT_WORK_END;
    patch.workDayStart = isDefault ? null : v.workDayStart;
    patch.workDayEnd = isDefault ? null : v.workDayEnd;
    changed = true;
  }
  if (v.morningSummaryTime !== view.morningSummaryTime) {
    if (!TIME_RE.test(v.morningSummaryTime)) return "invalid";
    patch.morningSummaryTime = v.morningSummaryTime;
    changed = true;
  }
  // 보관 기간(묶음 4-b) — 칸을 못 읽은 DB(null)면 보내지 않는다.
  if (v.retentionDays !== null && v.retentionDays !== view.retentionDays) {
    patch.retentionDays = v.retentionDays;
    changed = true;
  }
  return changed ? patch : null;
}

/**
 * 「회사 알림」 — `automation.manage` 가 있는 사람만(페이지가 데이터를 줄 때만 그린다 · 저장 액션이 다시 막는다).
 * 묶음 줄 → 묶음 편집(모바일 = 시트 「완료」로 한 번에 저장, 대시보드 = 오른쪽 칸 + 「저장하지 않은 변경 N곳」 막대).
 * 잠금(직원이 끌 수 있는지)은 어드민 단계만 바꾼다. 「모두 추천으로 되돌리기」는 가운데 확인 창.
 */
export function CompanySettings({
  copy,
  view,
  variant,
  showToast,
  personal,
}: {
  copy: NsCopy;
  view: CompanySettingsView;
  variant: "mobile" | "admin";
  showToast: ShowToast;
  /** 대시보드: 왼쪽 칸 위에 그릴 「내 알림」. */
  personal?: ReactNode;
}) {
  const router = useRouter();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [drafts, setDrafts] = useState<Record<string, EventDraft>>({});
  const [wideDraft, setWideDraft] = useState<WideDraft>({});
  // 근무 외 직원 호출 받는 사람(대시보드만) — null = 안 바꿈.
  const [onCallDraft, setOnCallDraft] = useState<string[] | null>(null);
  const onCallView = variant === "admin" ? view.offHoursCall : null;
  const onCallDirty = onCallChanged(onCallView, onCallDraft);
  const [confirmReset, setConfirmReset] = useState(false);
  const [pending, startTransition] = useTransition();

  const groups = useMemo(
    () => SETTING_GROUPS.map((group) => ({ group, events: view.events.filter((e) => e.group === group) })).filter((g) => g.events.length),
    [view.events],
  );

  const patches = useMemo(() => {
    const events: CompanyEventPatch[] = [];
    const invalid = new Set<string>();
    for (const event of view.events) {
      const p = eventPatch(event, drafts[event.key], view.canChangeLock);
      if (p === "invalid") invalid.add(event.key);
      else if (p) events.push(p);
    }
    const wide = widePatch(view.wide, wideDraft);
    if (wide === "invalid") invalid.add("*");
    return { events, wide: wide === "invalid" ? null : wide, invalid };
  }, [drafts, view.events, view.canChangeLock, view.wide, wideDraft]);
  const unsaved = patches.events.length + (patches.wide ? 1 : 0) + patches.invalid.size + (onCallDirty ? 1 : 0);
  const changedCount = view.events.filter((e) => e.changed).length + (view.wide.changed ? 1 : 0);

  const discard = () => {
    setDrafts({});
    setWideDraft({});
    setOnCallDraft(null);
  };

  const afterSave = useAfterPending(pending);
  // 회사 표 저장 → (바꿨으면) 근무 외 받는 사람 저장. 앞이 실패하면 뒤는 보내지 않는다 · 뒤가 실패해도 다시 저장하면 같은 값으로 맞춰진다.
  const run = (input: Parameters<typeof saveNotificationCompanySettings>[0] | null, after?: () => void, onCall?: string[] | null) => {
    startTransition(async () => {
      let result: NotificationSettingsResult = { ok: true };
      if (input) result = await saveNotificationCompanySettings(input);
      if (onCall && result.ok) result = await saveNotificationOffHoursRecipients({ userIds: onCall });
      if (!result.ok) {
        const failed = result;
        haptic("error");
        showToast(errorText(copy, failed), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(copy.saved);
      discard();
      // 닫기 같은 뒷일은 저장이 끝난 다음에 — 전환 안에서 부르면 dismissDisabled={pending} 에 막힌다.
      if (after) afterSave(after);
      router.refresh();
    });
  };

  const save = (after?: () => void) => {
    if (pending) return;
    if (patches.invalid.size) {
      haptic("warning");
      showToast(copy.errors.invalid, { tone: "error" });
      return;
    }
    // 받을 수 없게 된 옛 줄은 다른 칸을 저장할 때도 함께 정리한다(안내 「저장하면 빠져요」).
    const staleCleanup = onCallView && onCallView.staleCount > 0 && (patches.events.length > 0 || patches.wide) ? onCallView.selected : null;
    const onCall = onCallDirty ? onCallDraft : staleCleanup;
    if (!patches.events.length && !patches.wide && !onCall) {
      after?.();
      return;
    }
    run(
      patches.events.length || patches.wide ? { events: patches.events, ...(patches.wide ? { wide: patches.wide } : {}) } : null,
      after,
      onCall,
    );
  };

  const resetAll = () => {
    const reset = view.events.filter((e) => e.changed && (!e.catalogLocked || view.canChangeLock)).map((e) => e.key);
    const wide: CompanyWidePatch | undefined = view.wide.changed
      ? {
          offHoursUrgent: "digest",
          workDayStart: null,
          workDayEnd: null,
          morningSummaryTime: null,
          ...(view.wide.retentionDays !== null ? { retentionDays: DEFAULT_RETENTION_DAYS } : {}),
        }
      : undefined;
    if (!reset.length && !wide) {
      setConfirmReset(false);
      return;
    }
    run({ reset, ...(wide ? { wide } : {}) }, () => setConfirmReset(false));
  };

  const resetOne = (key: string) => {
    if (pending) return;
    setDrafts((d) => {
      const next = { ...d };
      delete next[key];
      return next;
    });
    run({ reset: [key] });
  };

  // 잠금 화면 미리보기(B1 결정 ⑦) — 바로 저장(편집 묶음과 따로). 잠겼으면 어드민만 값을 바꾸고, 잠그기는 어드민만 — 서버가 다시 막는다(forbidden).
  const [preview, setPreview] = useState({ level: view.wide.previewLevel as PreviewLevel, locked: view.wide.previewLocked });
  const previewUi = companyPreviewUi({ locked: preview.locked, isAdmin: view.canChangeLock });
  const savePreview = (next: { level: PreviewLevel; locked: boolean }) => {
    if (pending) return;
    const previous = preview;
    setPreview(next);
    const wide: CompanyWidePatch =
      next.locked !== previous.locked ? { previewLocked: next.locked } : { previewLevel: next.level === "safe" ? null : next.level };
    startTransition(async () => {
      const result = await saveNotificationCompanySettings({ wide });
      if (!result.ok) {
        setPreview(previous);
        haptic("error");
        showToast(errorText(copy, result), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(copy.saved);
      router.refresh();
    });
  };

  const setDraft = (key: string, patch: EventDraft) => setDrafts((d) => ({ ...d, [key]: { ...d[key], ...patch } }));

  const editor = (target: Panel) =>
    target === "wide" ? (
      <WideEditor copy={copy} draft={wideDraft} variant={variant} invalid={patches.invalid.has("*")} onChange={(p) => setWideDraft((d) => ({ ...d, ...p }))} view={view.wide} />
    ) : (
      <div className="ns-events">
        {(groups.find((g) => g.group === target)?.events ?? []).map((event) => (
          <EventEditor
            canChangeLock={view.canChangeLock}
            copy={copy}
            draft={drafts[event.key]}
            invalid={patches.invalid.has(event.key)}
            key={event.key}
            onCall={
              onCallView && event.key === onCallView.eventKey
                ? { view: onCallView, value: onCallDraft ?? onCallView.selected, onChange: setOnCallDraft, pending }
                : undefined
            }
            onChange={(p) => setDraft(event.key, p)}
            onReset={() => resetOne(event.key)}
            pending={pending}
            variant={variant}
            view={event}
          />
        ))}
      </div>
    );

  const panelTitle = (target: Panel) => (target === "wide" ? copy.wideTitle : copy.groups[target]);

  const list = (
    <section aria-labelledby="ns-company-title" className="ns-sec">
      <header>
        <h2 id="ns-company-title">{copy.companyTitle}</h2>
        <p>{copy.companyHint}</p>
      </header>

      <div className={changedCount ? "ns-banner is-changed" : "ns-banner"}>
        <b>{changedCount ? fill(copy.bannerChanged, { n: changedCount }) : copy.bannerRecommended}</b>
        {changedCount ? (
          <button className="ns-btn is-quiet" onClick={() => setConfirmReset(true)} type="button">
            {copy.resetAll}
          </button>
        ) : null}
      </div>

      <div className="ns-rows">
        {groups.map(({ group, events }) => (
          <GroupRow
            active={variant === "admin" && panel === group}
            copy={copy}
            events={events}
            key={group}
            label={copy.groups[group]}
            onOpen={() => setPanel(group)}
            showChevron={variant === "mobile"}
          />
        ))}
        <button aria-haspopup={variant === "mobile" ? "dialog" : undefined} className={variant === "admin" && panel === "wide" ? "ns-row is-on" : "ns-row"} onClick={() => setPanel("wide")} type="button">
          <span className="ns-row__t">
            <b>{copy.wideTitle}</b>
            <span>
              {copy.offHoursTitle} · {copy.offHours[wideValues(view.wide, {}).offHoursUrgent]}
            </span>
          </span>
          <span className="ns-row__v">
            {view.wide.changed ? <span className="ns-tag is-grey">{copy.changedBadge}</span> : null}
            {variant === "mobile" ? <ChevronRight aria-hidden="true" /> : null}
          </span>
        </button>
      </div>
      {view.hiddenOptional ? <p className="ns-hint">{copy.hiddenOptional}</p> : null}

      <CompanyPreviewBlock
        copy={copy}
        isAdmin={view.canChangeLock}
        level={preview.level}
        locked={preview.locked}
        onChange={savePreview}
        pending={pending}
        ui={previewUi}
      />
    </section>
  );

  const confirm = confirmReset ? (
    <NsConfirm
      body={copy.resetAllBody}
      cancelLabel={copy.cancel}
      confirmLabel={copy.resetAll}
      onCancel={() => setConfirmReset(false)}
      onConfirm={resetAll}
      pending={pending}
      title={copy.resetAllTitle}
    />
  ) : null;

  if (variant === "admin") {
    return (
      <div className="ns-admin-cols">
        <div className="ns-admin-left">
          {personal}
          {list}
        </div>
        <aside aria-labelledby={panel ? "ns-panel-title" : undefined}>
          {panel ? (
            <>
              <header>
                <h2 id="ns-panel-title">{panelTitle(panel)}</h2>
                {panel !== "wide" ? <p>{copy.companyHint}</p> : null}
              </header>
              {editor(panel)}
            </>
          ) : (
            <p className="ns-admin-empty">{copy.selectGroup}</p>
          )}
          {unsaved ? (
            <div className="ns-savebar" role="region" aria-label={fill(copy.unsaved, { n: unsaved })}>
              <span aria-live="polite">{fill(copy.unsaved, { n: unsaved })}</span>
              <button className="ns-btn" disabled={pending} onClick={discard} type="button">
                {copy.cancel}
              </button>
              <button aria-disabled={pending} className="ns-btn is-pri" onClick={() => save()} type="button">
                {pending ? copy.saving : copy.save}
              </button>
            </div>
          ) : null}
        </aside>
        {confirm}
      </div>
    );
  }

  return (
    <>
      {list}
      {panel ? (
        <BottomSheet
          ariaLabelledBy="ns-sheet-title"
          dismissDisabled={pending}
          onClose={() => {
            discard();
            setPanel(null);
          }}
        >
          {({ close }) => (
            <div className="ns-sheet">
              <header>
                <h2 id="ns-sheet-title">{panelTitle(panel)}</h2>
                {panel !== "wide" ? <p>{copy.companyHint}</p> : null}
              </header>
              {editor(panel)}
              <div className="ns-sheet__foot">
                <span aria-live="polite">{unsaved ? fill(copy.unsaved, { n: unsaved }) : ""}</span>
                <button aria-disabled={pending} className="ns-btn is-pri" onClick={() => save(close)} type="button">
                  {pending ? copy.saving : unsaved ? copy.save : copy.done}
                </button>
              </div>
            </div>
          )}
        </BottomSheet>
      ) : null}
      {confirm}
    </>
  );
}

function GroupRow({
  copy,
  label,
  events,
  active,
  showChevron,
  onOpen,
}: {
  copy: NsCopy;
  label: string;
  events: CompanyEventView[];
  active: boolean;
  showChevron: boolean;
  onOpen: () => void;
}) {
  const counts = { urgent: 0, normal: 0, digest: 0 } as Record<OrgUrgency, number>;
  // 3순위(알리기 시작만 고르는 줄)는 「받기」가 없어 세지 않는다.
  for (const e of events) if (e.priority !== 3) counts[e.urgency] += 1;
  const kinds = (Object.keys(counts) as OrgUrgency[]).filter((k) => counts[k] > 0);
  const names = events.slice(0, 2).map((e) => eventName(copy, e.key));
  const rest = events.length - names.length;
  const desc = rest > 0 ? `${names.join(copy.listSep)} ${fill(copy.more, { n: rest })}` : names.join(copy.listSep);
  const changed = events.some((e) => e.changed);
  const countKey = { urgent: copy.countUrgent, normal: copy.countNormal, digest: copy.countDigest } as const;
  return (
    <button aria-haspopup={showChevron ? "dialog" : undefined} className={active ? "ns-row is-on" : "ns-row"} onClick={onOpen} type="button">
      <span className="ns-row__t">
        <b>{label}</b>
        <span>{desc}</span>
      </span>
      <span className="ns-row__v">
        {changed ? <span className="ns-tag is-grey">{copy.changedBadge}</span> : null}
        <span className="ns-counts">
          {kinds.length === 1 ? (
            <span className={kinds[0] === "urgent" ? "ns-count is-urgent" : "ns-count"}>{copy.urgencies[kinds[0]].label}</span>
          ) : (
            kinds.map((k) => (
              <span className={k === "urgent" ? "ns-count is-urgent num" : "ns-count num"} key={k}>
                {fill(countKey[k], { n: counts[k] })}
              </span>
            ))
          )}
        </span>
        {showChevron ? <ChevronRight aria-hidden="true" /> : null}
      </span>
    </button>
  );
}

function whoText(copy: NsCopy, view: CompanyEventView): string {
  const { kind, count } = view.who;
  switch (kind) {
    case "holders":
      return count ? fill(copy.who.holders, { n: count }) : copy.who.none;
    case "self_and_holders":
      return count ? fill(copy.who.self_and_holders, { n: count }) : copy.who.self;
    case "admins":
      return count ? fill(copy.who.admins, { n: count }) : copy.who.none;
    case "self":
      return copy.who.self;
    case "audience":
      return copy.who.audience;
  }
}

function EventEditor({
  copy,
  view,
  draft,
  invalid,
  canChangeLock,
  pending,
  variant,
  onCall,
  onChange,
  onReset,
}: {
  copy: NsCopy;
  view: CompanyEventView;
  draft: EventDraft | undefined;
  invalid: boolean;
  canChangeLock: boolean;
  pending: boolean;
  variant: "mobile" | "admin";
  /** 근무 외 받는 사람 고르기 — 대시보드의 직원 호출 줄에만. */
  onCall?: { view: OffHoursCallView; value: string[]; onChange: (next: string[]) => void; pending: boolean };
  onChange: (patch: EventDraft) => void;
  onReset: () => void;
}) {
  const v = eventValues(view, draft);
  const name = eventName(copy, view.key);
  const id = useId();
  const showReference = Boolean(view.defaultReferenceTime) && view.key !== "summary.morning";
  // 3순위 사건은 받는 사람이 각자 정한다 — 회사는 「알리기 시작」만(서버도 다른 칸은 거절).
  const triggerOnly = view.priority === 3;
  const canReset = view.changed && (!view.catalogLocked || canChangeLock);
  const firstBad = invalid && !validMinutes(v.first);
  const finalBad = invalid && !validMinutes(v.final);
  return (
    <div className="ns-event">
      <div className="ns-event__hd">
        <b id={`${id}-n`}>{name}</b>
        {view.changed ? <span className="ns-tag is-grey">{copy.changedBadge}</span> : null}
        {canReset ? (
          <button aria-disabled={pending} className="ns-btn is-quiet" onClick={() => !pending && onReset()} type="button">
            {copy.resetOne}
          </button>
        ) : null}
      </div>
      {triggerOnly ? <p className="ns-event__who">{copy.b4.triggerOnlyNote}</p> : null}
      {triggerOnly ? null : (
        <>
          <span className="ns-sublabel" id={`${id}-r`}>
            {copy.b1.receiveTitle}
          </span>
          <SegmentedControl<OrgUrgency>
            aria-labelledby={`${id}-n ${id}-r`}
            fullWidth
            onChange={(urgency) => onChange({ urgency })}
            options={[
              { value: "urgent", label: copy.urgencies.urgent.label, disabled: !view.urgentAllowed },
              { value: "normal", label: copy.urgencies.normal.label },
              { value: "digest", label: copy.urgencies.digest.label, disabled: !v.digestAllowed },
            ]}
            size="sm"
            value={v.urgency}
          />
          <p className="ns-event__who">
            {copy.urgencies[v.urgency].desc} · {whoText(copy, view)}
            {!v.digestAllowed && v.urgency !== "urgent" ? ` · ${copy.digestBlocked}` : ""}
            {!view.urgentAllowed ? ` · ${copy.inAppOnlyNote}` : ""}
          </p>

          <span className="ns-sublabel" id={`${id}-a`}>
            {copy.b1.alertTitle}
          </span>
          <SegmentedControl<NotificationOsLevel>
            aria-describedby={`${id}-ah`}
            aria-labelledby={`${id}-n ${id}-a`}
            fullWidth
            onChange={(osLevel) => onChange({ osLevel })}
            options={alertLevelOptions(view.recommendedOsLevel, view.lowerOsLevels).map((o) => ({
              value: o.value,
              label: copy.b1.osLevels[o.value].label,
              disabled: o.disabled,
            }))}
            size="sm"
            value={v.osLevel}
          />
          <p className="ns-event__who" id={`${id}-ah`}>
            {copy.b1.osLevels[v.osLevel].desc}
            {v.osLevel === view.recommendedOsLevel ? ` · ${copy.recommended}` : ""}
            {view.recommendedOsLevel !== "urgent" || view.lowerOsLevels.length ? ` · ${copy.b1.osLevelHint}` : ""}
          </p>
        </>
      )}

      {view.trigger && v.trigger !== null ? (
        <>
          <span className="ns-sublabel" id={`${id}-t`}>
            {copy.trigger.title}
          </span>
          <SegmentedControl<string>
            aria-describedby={`${id}-th`}
            aria-labelledby={`${id}-n ${id}-t`}
            fullWidth
            onChange={(next) => onChange({ trigger: Number(next) })}
            options={view.trigger.options.map((minutes) => ({
              value: String(minutes),
              label: triggerLabel(copy, view.trigger!.unit, minutes),
            }))}
            size="sm"
            value={String(v.trigger)}
          />
          <p className="ns-event__who" id={`${id}-th`}>
            {fill(
              view.key === "guest_message.stalled"
                ? copy.trigger.stalledHint
                : view.key === "attendance.late"
                  ? copy.b4.lateHint
                  : copy.trigger.inventoryHint,
              {
              n: triggerLabel(copy, view.trigger.unit, v.trigger),
            })}
            {v.trigger === view.trigger.defaultMinutes ? ` · ${copy.recommended}` : ""}
          </p>
        </>
      ) : null}

      {view.escalation && v.urgency === "urgent" ? (
        <div className="ns-block">
          <h3>{copy.escalationTitle}</h3>
          <ol className="ns-steps">
            <li>
              <i aria-hidden="true">1</i>
              <div>{copy.escalationStep1}</div>
            </li>
            <li>
              <i aria-hidden="true">2</i>
              <div>
                <span>{fill(copy.escalationStep2, { n: validMinutes(v.first) ? v.first : "—" })}</span>
              </div>
            </li>
            <li>
              <i aria-hidden="true">3</i>
              <div>
                <span>{fill(copy.escalationStep3, { n: validMinutes(v.final) ? v.final : "—" })}</span>
              </div>
            </li>
          </ol>
          <div className="ns-times" style={{ padding: "4px 0 0" }}>
            <label className="ns-field">
              <span>{copy.escalationFirstLabel}</span>
              <span className="ns-min">
                <input aria-invalid={firstBad} className="ns-input is-min" inputMode="numeric" onChange={(e) => onChange({ first: e.target.value.trim() })} value={v.first} />
                {copy.minutesUnit}
              </span>
            </label>
            <label className="ns-field">
              <span>{copy.escalationFinalLabel}</span>
              <span className="ns-min">
                <input aria-invalid={finalBad} className="ns-input is-min" inputMode="numeric" onChange={(e) => onChange({ final: e.target.value.trim() })} value={v.final} />
                {copy.minutesUnit}
              </span>
            </label>
          </div>
          {firstBad || finalBad ? (
            <p className="ns-err" role="alert">
              {copy.minutesInvalid}
            </p>
          ) : null}
        </div>
      ) : null}

      {onCall ? <OnCallPicker copy={copy} {...onCall} /> : null}

      {showReference ? (
        <NsTimeField
          invalid={invalid && !TIME_RE.test(v.referenceTime)}
          label={copy.referenceTitle}
          onChange={(referenceTime) => onChange({ referenceTime })}
          value={v.referenceTime}
          variant={variant}
        />
      ) : null}

      {triggerOnly ? null : (
        <NsSwitch
          checked={!v.locked}
          disabled={!canChangeLock}
          hint={canChangeLock ? copy.lockHint : copy.lockReadonly}
          label={copy.lockLabel}
          onChange={(canTurnOff) => onChange({ locked: !canTurnOff })}
        />
      )}
    </div>
  );
}

/** 근무 외 직원 호출 받는 사람 — 공용 여러 개 고르기 메뉴. 비우면 어드민 전원(엔진). 저장은 오른쪽 칸 저장 막대로 함께. */
function OnCallPicker({
  copy,
  view,
  value,
  pending,
  onChange,
}: {
  copy: NsCopy;
  view: OffHoursCallView;
  value: string[];
  pending: boolean;
  onChange: (next: string[]) => void;
}) {
  const id = useId();
  const c = copy.onCall;
  const options = view.options.map((o) => ({ value: o.userId, label: o.name, tag: c.tiers[o.tier] }));
  return (
    <div aria-describedby={`${id}-h`} aria-labelledby={`${id}-t`} className="ns-block" role="group">
      <h3 id={`${id}-t`}>{c.title}</h3>
      <p className="ns-hint" id={`${id}-h`}>
        {c.hint}
      </p>
      <MultiSelectMenu
        ariaLabel={c.aria}
        disabled={pending}
        emptyLabel={c.empty}
        joiner={copy.listSep}
        onChange={onChange}
        options={options}
        value={value}
      />
      {view.staleCount > 0 ? <p className="ns-hint">{fill(c.stale, { n: view.staleCount })}</p> : null}
    </div>
  );
}

function WideEditor({
  copy,
  view,
  draft,
  invalid,
  variant,
  onChange,
}: {
  copy: NsCopy;
  view: CompanyWideView;
  draft: WideDraft;
  invalid: boolean;
  variant: "mobile" | "admin";
  onChange: (patch: WideDraft) => void;
}) {
  const v = wideValues(view, draft);
  const id = useId();
  const hoursBad = invalid && (!TIME_RE.test(v.workDayStart) || !TIME_RE.test(v.workDayEnd) || v.workDayStart === v.workDayEnd);
  return (
    <div className="ns-events">
      <div className="ns-event">
        <div className="ns-event__hd">
          <b id={`${id}-off`}>{copy.offHoursTitle}</b>
        </div>
        <SegmentedControl<"digest" | "push">
          aria-labelledby={`${id}-off`}
          fullWidth
          onChange={(offHoursUrgent) => onChange({ offHoursUrgent })}
          options={[
            { value: "digest", label: copy.offHours.digest },
            { value: "push", label: copy.offHours.push },
          ]}
          size="sm"
          value={v.offHoursUrgent}
        />
      </div>
      <div className="ns-event">
        <div className="ns-event__hd">
          <b>{copy.workHoursTitle}</b>
        </div>
        <div className="ns-times" style={{ padding: 0 }}>
          <NsTimeField invalid={hoursBad} label={copy.quietStart} onChange={(workDayStart) => onChange({ workDayStart })} value={v.workDayStart} variant={variant} />
          <NsTimeField invalid={hoursBad} label={copy.quietEnd} onChange={(workDayEnd) => onChange({ workDayEnd })} value={v.workDayEnd} variant={variant} />
        </div>
        {hoursBad ? (
          <p className="ns-err" role="alert">
            {copy.timeInvalid}
          </p>
        ) : (
          <p className="ns-event__who">{copy.workHoursHint}</p>
        )}
      </div>
      <div className="ns-event">
        <NsTimeField
          invalid={invalid && !TIME_RE.test(v.morningSummaryTime)}
          label={copy.morningTitle}
          onChange={(morningSummaryTime) => onChange({ morningSummaryTime })}
          value={v.morningSummaryTime}
          variant={variant}
        />
      </div>
      {v.retentionDays !== null ? (
        <div className="ns-event">
          <div className="ns-event__hd">
            <b id={`${id}-ret`}>{copy.b4.retention.title}</b>
          </div>
          <SegmentedControl<string>
            aria-describedby={`${id}-reth`}
            aria-labelledby={`${id}-ret`}
            fullWidth
            onChange={(next) => onChange({ retentionDays: Number(next) as RetentionDays })}
            options={RETENTION_DAY_OPTIONS.map((days) => ({ value: String(days), label: fill(copy.b4.retention.days, { n: days }) }))}
            size="sm"
            value={String(v.retentionDays)}
          />
          <p className="ns-event__who" id={`${id}-reth`}>
            {copy.b4.retention.hint}
            {v.retentionDays === DEFAULT_RETENTION_DAYS ? ` · ${copy.recommended}` : ""}
          </p>
        </div>
      ) : null}
    </div>
  );
}

/** 회사 「알림 미리 보기」 — 단계 셋 + 「모두에게 고정」(어드민만). 매니저는 잠겼으면 값도 못 바꾼다(결정 ⑦). */
function CompanyPreviewBlock({
  copy,
  level,
  locked,
  isAdmin,
  ui,
  pending,
  onChange,
}: {
  copy: NsCopy;
  level: PreviewLevel;
  locked: boolean;
  isAdmin: boolean;
  ui: { canEditLevel: boolean; canToggleLock: boolean };
  pending: boolean;
  onChange: (next: { level: PreviewLevel; locked: boolean }) => void;
}) {
  const id = useId();
  const b1 = copy.b1;
  return (
    <div className="ns-block" id="ns-sec-company-preview">
      <h3 id={`${id}-t`}>{b1.companyPreviewTitle}</h3>
      <p className="ns-hint" id={`${id}-h`}>
        {b1.companyPreviewHint}
      </p>
      <SegmentedControl<PreviewLevel>
        aria-describedby={!ui.canEditLevel ? `${id}-lk` : `${id}-h`}
        aria-labelledby={`${id}-t`}
        fullWidth
        onChange={(next) => onChange({ level: next, locked })}
        options={(["title_only", "safe", "full"] as const).map((value) => ({
          value,
          label: b1.previewLevels[value].label,
          disabled: !ui.canEditLevel || pending,
        }))}
        size="sm"
        value={level}
      />
      <p className="ns-event__who">{b1.previewLevels[level].desc}</p>
      <NsSwitch
        checked={locked}
        disabled={!ui.canToggleLock || pending}
        hint={isAdmin ? b1.companyPreviewLockHint : copy.lockReadonly}
        label={b1.companyPreviewLock}
        onChange={(next) => onChange({ level, locked: next })}
      />
      {!ui.canEditLevel ? (
        <p className="ns-hint" id={`${id}-lk`}>
          {b1.companyPreviewLockedManager}
        </p>
      ) : null}
    </div>
  );
}
