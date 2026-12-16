"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useId, useMemo, useState, useTransition, type ReactNode } from "react";

import {
  saveNotificationDeliveryStyle,
  saveNotificationPreference,
  saveNotificationQuietHours,
  saveNotificationReservationFilter,
} from "@/actions/notification-settings";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { MultiSelectMenu } from "@/components/shared/multi-select-menu";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { haptic } from "@/lib/haptics";
import { DELIVERY_STYLES, type DeliveryStyle } from "@/lib/notifications/recipients";
import {
  RESERVATION_CHANNELS,
  RESERVATION_FILTER_EVENT,
  RESERVATION_MIN_NIGHT_OPTIONS,
  SETTING_GROUPS,
  personalDefaultMode,
  storedModeFor,
  type PersonalMode,
  type PersonalSettingsView,
  type ReservationChannel,
  type ReservationFilter,
} from "@/lib/notifications/settings-model";

import { NsTimeField, TIME_RE, errorText, fill, type NsCopy } from "./ns-shared";

type ShowToast = (text: string, opts?: { tone?: "ok" | "error"; undo?: () => void }) => void;

/**
 * 「내 알림」 — 누구나. (B1) 상태 카드 · 잠깐 끄기 → 큰 선택 3개(바로 저장 · 되돌리기) → 방해 금지 시간 → 알림마다 정하기 → (모바일) 자세히
 * → 항상 받는 알림 · 따라가는 것. 「이 기기」 줄은 B1 상태 카드가 대신한다.
 * 모바일은 「알림마다 정하기」를 시트로, 대시보드는 그 자리에서 펼친다. 저장은 서버가 확인한 뒤에만 토스트 · 햅틱.
 */
export function PersonalSettings({
  copy,
  view,
  variant,
  top,
  more,
  followHref,
  showToast,
}: {
  copy: NsCopy;
  view: PersonalSettingsView;
  variant: "mobile" | "admin";
  /** B1 — 맨 위 상태 카드 · 잠깐 끄기(문서 24b §4). */
  top?: ReactNode;
  /** B1 — 모바일 「자세히」 묶음(소리 · 미리보기 · 내 기기), 「알림마다 정하기」 다음 자리. */
  more?: ReactNode;
  followHref?: string | null;
  showToast: ShowToast;
}) {
  const [style, setStyle] = useState<DeliveryStyle>(view.style);
  const [modes, setModes] = useState<Record<string, PersonalMode>>(() => Object.fromEntries(view.events.map((e) => [e.key, e.mode])));
  const [quiet, setQuiet] = useState({ start: view.quietStart, end: view.quietEnd });
  const [quietOpen, setQuietOpen] = useState(false);
  const [detailOpen, setDetailOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const styleName = useId();

  const changedModes = view.events.filter((e) => (modes[e.key] ?? defaultMode(e)) !== defaultMode(e)).length;

  const saveStyle = (next: DeliveryStyle, previous: DeliveryStyle, withUndo: boolean) => {
    setStyle(next);
    startTransition(async () => {
      const result = await saveNotificationDeliveryStyle({ style: next === view.recommendedStyle ? null : next });
      if (!result.ok) {
        setStyle(previous);
        haptic("error");
        showToast(errorText(copy, result), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(
        fill(copy.savedWith, { label: copy.styles[next].label }),
        withUndo ? { undo: () => saveStyle(previous, next, false) } : undefined,
      );
    });
  };

  const saveMode = (key: string, next: PersonalMode) => {
    const event = view.events.find((e) => e.key === key);
    const followDefault = event?.followDefault ?? false;
    const previous = modes[key] ?? (event ? defaultMode(event) : "instant");
    if (next === previous) return;
    setModes((m) => ({ ...m, [key]: next }));
    startTransition(async () => {
      const result = await saveNotificationPreference({ eventKey: key, mode: storedModeFor(next, followDefault) });
      if (!result.ok) {
        setModes((m) => ({ ...m, [key]: previous }));
        haptic("error");
        showToast(errorText(copy, result), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(copy.saved);
    });
  };

  const quietLabel = quiet.start && quiet.end ? fill(copy.quietOn, { start: quiet.start, end: quiet.end }) : copy.quietOff;

  const reservationFilter =
    view.reservationFilter && (modes[RESERVATION_FILTER_EVENT] ?? "follow") !== "off" ? (
      <ReservationFilterEditor copy={copy} initial={view.reservationFilter} showToast={showToast} />
    ) : null;
  const detailList = (
    <PersonalEventList copy={copy} extraFor={{ [RESERVATION_FILTER_EVENT]: reservationFilter }} modes={modes} onChange={saveMode} pending={pending} view={view} />
  );

  return (
    <section aria-labelledby="ns-personal-title" className="ns-sec">
      <header>
        <h2 id="ns-personal-title">{copy.personalTitle}</h2>
      </header>

      {top}

      <div className="ns-block" id="ns-personal" role="radiogroup" aria-labelledby={`${styleName}-t`}>
        <h3 id={`${styleName}-t`}>{copy.styleTitle}</h3>
        <div className="ns-choices">
          {DELIVERY_STYLES.map((value) => (
            <label className={value === style ? "ns-choice is-on" : "ns-choice"} key={value}>
              <input
                checked={value === style}
                name={styleName}
                onChange={() => {
                  if (pending || value === style) return;
                  saveStyle(value, style, true);
                }}
                type="radio"
                value={value}
              />
              <span aria-hidden="true" className="ns-radio" />
              <span className="ns-choice__t">
                <b>
                  {copy.styles[value].label}
                  {value === view.recommendedStyle ? <span className="ns-tag">{copy.recommended}</span> : null}
                </b>
                <span>{copy.styles[value].desc}</span>
              </span>
            </label>
          ))}
        </div>
      </div>

      <div className="ns-block">
        <div className="ns-rows">
          <button aria-expanded={quietOpen} className="ns-row" onClick={() => setQuietOpen((o) => !o)} type="button">
            <span className="ns-row__t">
              <b>{copy.quietTitle}</b>
              <span>{copy.quietHint}</span>
            </span>
            <span className={quiet.start ? "ns-row__v num" : "ns-row__v is-quiet"}>
              <span>{quietLabel}</span>
            </span>
          </button>
        </div>
        {quietOpen ? (
          <QuietEditor
            copy={copy}
            initialEnd={quiet.end}
            initialStart={quiet.start}
            onSaved={(start, end) => {
              setQuiet({ start, end });
              setQuietOpen(false);
            }}
            showToast={showToast}
            variant={variant}
          />
        ) : null}
      </div>

      <div className="ns-block">
        <div className="ns-rows">
          <button aria-expanded={detailOpen} className={detailOpen && variant === "admin" ? "ns-row is-on" : "ns-row"} onClick={() => setDetailOpen((o) => !o)} type="button">
            <span className="ns-row__t">
              <b>{copy.detailTitle}</b>
              <span>{copy.detailHint}</span>
            </span>
            <span className="ns-row__v">
              <span className="num">{changedModes ? fill(copy.detailChanged, { n: changedModes }) : fill(copy.detailCount, { n: view.events.length })}</span>
              {variant === "mobile" ? <ChevronRight aria-hidden="true" /> : null}
            </span>
          </button>
          {followHref ? (
            <Link className="ns-row" href={followHref}>
              <span className="ns-row__t">
                <b>{copy.followTitle}</b>
                <span>{copy.followHint}</span>
              </span>
              <span className={view.followCount ? "ns-row__v" : "ns-row__v is-quiet"}>
                <span className="num ns-row__wrap">{view.followCount ? fill(copy.followCount, { n: view.followCount }) : copy.followNone}</span>
                <ChevronRight aria-hidden="true" />
              </span>
            </Link>
          ) : (
            <div className="ns-row">
              <span className="ns-row__t">
                <b>{copy.followTitle}</b>
                <span>{copy.followHint}</span>
              </span>
              <span className={view.followCount ? "ns-row__v num" : "ns-row__v num is-quiet"}>
                <span className="ns-row__wrap">{view.followCount ? fill(copy.followCount, { n: view.followCount }) : copy.followNone}</span>
              </span>
            </div>
          )}
        </div>
        {detailOpen && variant === "admin" ? <div className="ns-detail-inline">{detailList}</div> : null}
      </div>

      {more}

      <div className="ns-block">
        <h3>{copy.alwaysOnTitle}</h3>
        {view.alwaysOn.length ? (
          <>
            <ul className="ns-plain">
              {view.alwaysOn.map((key) => (
                <li key={key}>{eventName(copy, key)}</li>
              ))}
            </ul>
            <p className="ns-hint">{copy.alwaysOnHint}</p>
          </>
        ) : (
          <p className="ns-hint">{copy.alwaysOnEmpty}</p>
        )}
      </div>

      {detailOpen && variant === "mobile" ? (
        <BottomSheet ariaLabelledBy="ns-detail-title" onClose={() => setDetailOpen(false)}>
          <div className="ns-sheet">
            <header>
              <h2 id="ns-detail-title">{copy.detailTitle}</h2>
              <p>{copy.detailHint}</p>
            </header>
            {detailList}
          </div>
        </BottomSheet>
      ) : null}
    </section>
  );
}

export function eventName(copy: NsCopy, key: string): string {
  return (copy.events as Record<string, string>)[key] ?? (copy.b4.events as Record<string, string>)[key] ?? key;
}

function defaultMode(event: { followDefault: boolean }): PersonalMode {
  return personalDefaultMode(event.followDefault);
}

function PersonalEventList({
  copy,
  view,
  modes,
  pending,
  onChange,
  extraFor,
}: {
  copy: NsCopy;
  view: PersonalSettingsView;
  /** 줄 아래에 붙는 사건별 칸(새 예약 개인 조건). */
  extraFor?: Record<string, ReactNode>;
  modes: Record<string, PersonalMode>;
  pending: boolean;
  onChange: (key: string, mode: PersonalMode) => void;
}) {
  const groups = useMemo(
    () =>
      SETTING_GROUPS.map((group) => ({ group, events: view.events.filter((e) => e.group === group && !e.followDefault) })).filter(
        (g) => g.events.length,
      ),
    [view.events],
  );
  const followRows = useMemo(() => view.events.filter((e) => e.followDefault), [view.events]);
  if (!groups.length && !followRows.length) return <p className="ns-hint">{copy.noEvents}</p>;
  const anyBlocked = view.events.some((e) => !e.digestAllowed && !e.followDefault);
  const row = (event: PersonalSettingsView["events"][number]) => (
    <div className="ns-pevent" key={event.key}>
      <b>
        {eventName(copy, event.key)}
        {event.inAppOnly ? <small className="ns-pevent__note">{copy.inAppOnlyNote}</small> : null}
        {event.subjectAuto ? <small className="ns-pevent__note">{copy.subjectAutoNote}</small> : null}
      </b>
      <SegmentedControl<PersonalMode>
        activation="manual"
        aria-label={eventName(copy, event.key)}
        onChange={(mode) => onChange(event.key, mode)}
        // 3순위 줄은 바로(on) · 따라갈 때만(비움, 기본) · 받지 않기(off) — 아침 요약은 엔진이 3순위에 쓰지 않는다.
        options={
          event.followDefault
            ? [
                { value: "instant", label: copy.modes.instant },
                { value: "follow", label: copy.modes.followShort },
                { value: "off", label: copy.modes.off },
              ]
            : [
                { value: "instant", label: copy.modes.instant },
                { value: "digest", label: copy.modes.digestShort, disabled: !event.digestAllowed },
                { value: "off", label: copy.modes.off },
              ]
        }
        pending={pending}
        size="sm"
        value={modes[event.key] ?? defaultMode(event)}
      />
      {extraFor?.[event.key] ?? null}
    </div>
  );
  return (
    <div>
      {groups.map(({ group, events }) => (
        <div className="ns-pgroup" key={group}>
          <h4>{copy.groups[group]}</h4>
          {events.map(row)}
        </div>
      ))}
      {anyBlocked ? <p className="ns-hint" style={{ marginTop: 12 }}>{copy.modeDigestBlocked}</p> : null}
      {followRows.length ? (
        <div className="ns-pgroup">
          <h4>{copy.followRowsTitle}</h4>
          <p className="ns-hint">{copy.followRowsHint}</p>
          {followRows.map(row)}
        </div>
      ) : null}
    </div>
  );
}

function QuietEditor({
  copy,
  initialStart,
  initialEnd,
  onSaved,
  showToast,
  variant,
}: {
  copy: NsCopy;
  initialStart: string | null;
  initialEnd: string | null;
  onSaved: (start: string | null, end: string | null) => void;
  showToast: ShowToast;
  variant: "mobile" | "admin";
}) {
  const [start, setStart] = useState(initialStart ?? "22:00");
  const [end, setEnd] = useState(initialEnd ?? "07:00");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const valid = TIME_RE.test(start) && TIME_RE.test(end) && start !== end;
  const errorId = useId();

  const save = (nextStart: string | null, nextEnd: string | null) => {
    startTransition(async () => {
      const result = await saveNotificationQuietHours({ quietStart: nextStart, quietEnd: nextEnd });
      if (!result.ok) {
        haptic("error");
        showToast(errorText(copy, result), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(copy.saved);
      onSaved(nextStart, nextEnd);
    });
  };

  return (
    <div>
      <div className="ns-times">
        <NsTimeField
          describedBy={error ? errorId : undefined}
          invalid={Boolean(error)}
          label={copy.quietStart}
          onChange={(value) => {
            setStart(value);
            setError(null);
          }}
          value={start}
          variant={variant}
        />
        <NsTimeField
          describedBy={error ? errorId : undefined}
          invalid={Boolean(error)}
          label={copy.quietEnd}
          onChange={(value) => {
            setEnd(value);
            setError(null);
          }}
          value={end}
          variant={variant}
        />
        <div className="ns-actions">
          <button
            aria-disabled={pending}
            className="ns-btn is-pri"
            onClick={() => {
              if (pending) return;
              if (!valid) {
                setError(copy.timeInvalid);
                return;
              }
              save(start, end);
            }}
            type="button"
          >
            {pending ? copy.saving : copy.quietSet}
          </button>
          {initialStart ? (
            <button aria-disabled={pending} className="ns-btn" onClick={() => !pending && save(null, null)} type="button">
              {copy.quietClear}
            </button>
          ) : null}
        </div>
      </div>
      {error ? (
        <p className="ns-err" id={errorId} role="alert" style={{ padding: "0 12px" }}>
          {error}
        </p>
      ) : null}
    </div>
  );
}

/**
 * 새 예약 개인 조건(묶음 4-b) — 채널 여러 개 + 최소 숙박 수. 아무것도 안 고르면 모두 받는다.
 * 바꿀 때마다 바로 저장, 서버가 확인한 뒤에만 토스트 · 햅틱. 실패하면 앞 값으로 되돌린다.
 */
function ReservationFilterEditor({ copy, initial, showToast }: { copy: NsCopy; initial: ReservationFilter; showToast: ShowToast }) {
  const f = copy.b4.reservationFilter;
  const [filter, setFilter] = useState<ReservationFilter>(initial);
  const [pending, startTransition] = useTransition();
  const titleId = useId();

  const save = (next: ReservationFilter) => {
    const previous = filter;
    setFilter(next);
    startTransition(async () => {
      const result = await saveNotificationReservationFilter({ channels: [...next.channels], minNights: next.minNights });
      if (!result.ok) {
        setFilter(previous);
        haptic("error");
        showToast(errorText(copy, result), { tone: "error" });
        return;
      }
      haptic("success");
      showToast(f.saved);
    });
  };

  return (
    <div aria-labelledby={titleId} className="ns-pfilter" role="group">
      <p className="ns-pevent__note" id={titleId}>
        {f.title} · {f.hint}
      </p>
      <div className="ns-pfilter__row">
        <MultiSelectMenu
          ariaLabel={f.channelsLabel}
          disabled={pending}
          emptyLabel={f.channelsAll}
          joiner={copy.listSep}
          onChange={(channels) =>
            save({ ...filter, channels: RESERVATION_CHANNELS.filter((c) => channels.includes(c)) as ReservationChannel[] })
          }
          options={RESERVATION_CHANNELS.map((c) => ({ value: c, label: f.channels[c] }))}
          value={[...filter.channels]}
        />
        <AdmDropdown
          ariaLabel={f.minNightsLabel}
          disabled={pending}
          onChange={(value) => save({ ...filter, minNights: value ? Number(value) : null })}
          options={[
            { value: "", label: f.minNightsAny },
            ...RESERVATION_MIN_NIGHT_OPTIONS.map((n) => ({ value: String(n), label: fill(f.minNightsN, { n }) })),
          ]}
          size="sm"
          value={filter.minNights ? String(filter.minNights) : ""}
        />
      </div>
    </div>
  );
}
