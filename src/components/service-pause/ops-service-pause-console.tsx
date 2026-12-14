"use client";

import "@/components/admin/admin-console.css";
import "@/app/ops/service-pause/service-pause-console.css";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type ReactNode } from "react";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import { SegmentedControl } from "@/components/shared/segmented-control";
import { useMinuteNow } from "@/components/shared/use-minute-now";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useToastMotion } from "@/components/shell/use-toast-motion";
import { endServicePause, startServicePause, updateServicePauseMessage } from "@/app/ops/service-pause/actions";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import type { ServicePauseMessages, ServicePauseState } from "@/lib/service-pause/types";
import { servicePauseScreenCopy } from "./copy";
import {
  SERVICE_PAUSE_LOCALES,
  SERVICE_PAUSE_PRESET_IDS,
  dayKeyIn,
  describeTimeZone,
  formatServicePauseClock,
  intlLocaleOf,
  isoToLocalParts,
  localDateTimeToIso,
  presetNeedsOverwriteConfirm,
  type ServicePauseLocale,
  type ServicePausePresetId,
} from "./format";
import { ServicePauseScreen } from "./service-pause-screen";

type FullCopy = Dictionary["servicePause"];

type Props = {
  locale: ServicePauseLocale;
  /** 화면 문구(운영자 언어). */
  copy: FullCopy;
  /** 미리 보기 · 추천 문구 채우기용 세 언어 사전. */
  copies: Record<ServicePauseLocale, FullCopy>;
  crumb: string;
  crumbHref: string;
  initial: ServicePauseState;
  startedByName: string | null;
};

const WIDE_QUERY = "(min-width: 600px)";
function subscribeWide(listener: () => void) {
  const query = window.matchMedia(WIDE_QUERY);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
}
/** 폰 폭이면 시트, 넓으면 가운데 창 · 드롭다운(시안 결정 5 · 10). 운영자 관리(`/ops/operators`)도 같이 쓴다. */
export function useIsWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(WIDE_QUERY).matches, () => true);
}

const noop = () => () => {};

type Toast = { id: number; text: string };
type Dialog = { kind: "start" } | { kind: "overwrite"; preset: ServicePausePresetId } | null;

function emptyToNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === "" ? null : trimmed;
}

export function OpsServicePauseConsole({ locale, copy, copies, crumb, crumbHref, initial, startedByName }: Props) {
  const router = useRouter();
  const isWide = useIsWide();
  const hydrated = useSyncExternalStore(noop, () => true, () => false);
  const now = useMinuteNow();
  const [pending, startTransition] = useTransition();
  const [state, setState] = useState(initial);
  const [texts, setTexts] = useState<Record<ServicePauseLocale, string>>({
    ko: initial.messages.ko ?? "",
    ja: initial.messages.ja ?? "",
    en: initial.messages.en ?? "",
  });
  const initialEnd = isoToLocalParts(initial.endsAt);
  const [endDate, setEndDate] = useState(initialEnd.date);
  const [endTime, setEndTime] = useState(initialEnd.time);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [presetOpen, setPresetOpen] = useState(false);
  const [previewLocale, setPreviewLocale] = useState<ServicePauseLocale>(locale);
  const ids = useId();

  // 서버에서 새 상태가 오면(router.refresh) 상태줄만 맞춘다 — 입력 중인 문구는 건드리지 않는다.
  const [seenInitial, setSeenInitial] = useState(initial);
  if (seenInitial !== initial) {
    setSeenInitial(initial);
    setState(initial);
  }

  const messages: ServicePauseMessages = {
    ko: emptyToNull(texts.ko),
    ja: emptyToNull(texts.ja),
    en: emptyToNull(texts.en),
  };
  const endsAtIso = endDate || endTime ? localDateTimeToIso(endDate, endTime) : null;
  const endIncomplete = (endDate !== "" || endTime !== "") && endsAtIso === null;

  const errorText = useCallback(
    (code: string) => {
      switch (code) {
        case "forbidden":
          return copy.errorForbidden;
        case "not_active":
          return copy.errorNotActive;
        case "message_too_long":
          return copy.errorMessageTooLong;
        case "ends_at_invalid":
          return copy.errorEndsAtInvalid;
        case "ends_at_past":
          return copy.errorEndsAtPast;
        case "ends_at_too_far":
          return copy.errorEndsAtTooFar;
        default:
          return copy.errorFailed;
      }
    },
    [copy],
  );

  const run = (kind: "start" | "end" | "save") => {
    if (kind !== "end" && endIncomplete) {
      setError(copy.errorEndsAtInvalid);
      return;
    }
    setError(null);
    startTransition(async () => {
      const input = { messages, endsAt: endsAtIso };
      const result =
        kind === "start"
          ? await startServicePause(input)
          : kind === "end"
            ? await endServicePause()
            : await updateServicePauseMessage(input);
      if (!result.ok) {
        setError(errorText(result.error));
        haptic("error");
        return;
      }
      setState(result.state);
      setDialog(null);
      // 결정 8 — 성공 진동은 「다시 열림」 한 곳만(감시기). 운영자 화면은 알림 글로 충분하다.
      setToast({
        id: Date.now(),
        text: kind === "start" ? copy.toastStarted : kind === "end" ? copy.toastEnded : copy.toastSaved,
      });
      router.refresh();
    });
  };

  const applyPreset = (id: ServicePausePresetId) => {
    setTexts({
      ko: copies.ko.presets[id].body,
      ja: copies.ja.presets[id].body,
      en: copies.en.presets[id].body,
    });
  };
  const choosePreset = (id: ServicePausePresetId) => {
    setPresetOpen(false);
    const preset: ServicePauseMessages = {
      ko: copies.ko.presets[id].body,
      ja: copies.ja.presets[id].body,
      en: copies.en.presets[id].body,
    };
    if (presetNeedsOverwriteConfirm(messages, preset)) {
      setDialog({ kind: "overwrite", preset: id });
      return;
    }
    applyPreset(id);
  };

  const clockTemplates = { clockHm: copy.clockHm, clockH: copy.clockH };
  const since = hydrated ? formatServicePauseClock(state.startedAt, clockTemplates) : null;
  const statusMeta = state.active
    ? since
      ? startedByName
        ? copy.statusOnMetaBy.replace("{time}", since).replace("{name}", startedByName)
        : copy.statusOnMeta.replace("{time}", since)
      : null
    : copy.statusOffMeta;
  // 끝 시각은 보는 사람 기기 시간대 — 달력 「오늘」도 기기 날짜로(공용 피커 기본은 도쿄 오늘).
  const deviceTodayKey = hydrated && now ? dayKeyIn(now) : undefined;
  const deviceZone = hydrated && now ? describeTimeZone(Intl.DateTimeFormat().resolvedOptions().timeZone, now) : null;
  const langLabel = (l: ServicePauseLocale) =>
    l === "ko" ? copies.en.langKo : l === "ja" ? copies.en.langJa : copies.en.langEn;

  const presetList = (
    <>
      {SERVICE_PAUSE_PRESET_IDS.map((id) => (
        <button className="spo__option" key={id} onClick={() => choosePreset(id)} type="button">
          <span className="spo__option-name">{copy.presets[id].name}</span>
          <span className="spo__option-body">{copy.presets[id].body}</span>
        </button>
      ))}
    </>
  );

  const previewCopy = copies[previewLocale];

  return (
    <main className="spo" lang={locale}>
      <div className="spo__wrap">
        <section aria-labelledby={`${ids}-h1`}>
          <Link className="spo__crumb" href={crumbHref}>
            {crumb}
          </Link>
          <h1 className="spo__h1" id={`${ids}-h1`}>
            {copy.title}
          </h1>
          <p className="spo__lede">{copy.description}</p>

          <div aria-live="polite" className="spo__status">
            <span className="spo__status-label">{copy.statusLabel}</span>
            <span className="spo__status-value">
              <span aria-hidden="true" className="spo__dot" data-on={state.active} />
              <b>{state.active ? copy.statusOn : copy.statusOff}</b>
              {statusMeta ? (
                <>
                  <span aria-hidden="true" className="spo__sep-dot">
                    ·
                  </span>
                  <span className="spo__meta">{statusMeta}</span>
                </>
              ) : null}
            </span>
          </div>

          <div className="spo__rule" />

          <h2 className="spo__h2">{copy.messageTitle}</h2>
          <p className="spo__help">{copy.messageHelp}</p>

          <PresetPicker
            buttonLabel={copy.presetButton}
            isWide={isWide}
            lang={locale}
            list={presetList}
            onOpenChange={setPresetOpen}
            open={presetOpen}
            sheetHelp={copy.presetHelp}
            sheetTitle={copy.presetTitle}
          />

          {SERVICE_PAUSE_LOCALES.map((l) => (
            <div className="spo__field" key={l}>
              <label htmlFor={`${ids}-msg-${l}`}>{langLabel(l)}</label>
              <textarea
                id={`${ids}-msg-${l}`}
                lang={l}
                maxLength={500}
                onChange={(event) => {
                  const value = event.target.value;
                  setTexts((prev) => ({ ...prev, [l]: value }));
                }}
                placeholder={copies[l].defaultBody}
                rows={2}
                value={texts[l]}
              />
            </div>
          ))}

          <div className="spo__rule" />

          <h2 className="spo__h2">{copy.endTitle}</h2>
          <p className="spo__help">{copy.endHelp}</p>
          <div className="adm spo__when">
            <AdminDatePicker
              ariaLabel={copy.endDateLabel}
              labels={{ prevMonth: copy.prevMonth, nextMonth: copy.nextMonth, today: copy.today }}
              localeTag={intlLocaleOf(locale)}
              min={deviceTodayKey}
              onChange={setEndDate}
              todayKey={deviceTodayKey}
              value={endDate}
            />
            <AdminTimePicker ariaLabel={copy.endTimeLabel} onChange={setEndTime} value={endTime} />
            {endDate || endTime ? (
              <button
                className="spo__clear"
                onClick={() => {
                  setEndDate("");
                  setEndTime("");
                }}
                type="button"
              >
                {copy.endClear}
              </button>
            ) : null}
          </div>
          {deviceZone ? (
            <p className="spo__tz">
              {deviceZone} · {copy.timeZoneSuffix}
            </p>
          ) : null}

          <div className="spo__rule" />
          <p className="spo__keep">{copy.keepRunning}</p>

          {error ? (
            <p className="spo__error" role="alert">
              {error}
            </p>
          ) : null}

          <div className="spo__actions">
            {state.active ? (
              <>
                <button className="spo-btn spo-btn--pri" disabled={pending} onClick={() => run("end")} type="button">
                  {copy.end}
                </button>
                <button className="spo-btn spo-btn--gray" disabled={pending} onClick={() => run("save")} type="button">
                  {copy.save}
                </button>
              </>
            ) : (
              <button
                className="spo-btn spo-btn--pri"
                disabled={pending}
                onClick={() => {
                  if (endIncomplete) {
                    setError(copy.errorEndsAtInvalid);
                    return;
                  }
                  setError(null);
                  setDialog({ kind: "start" });
                }}
                type="button"
              >
                {copy.start}
              </button>
            )}
          </div>
        </section>

        <aside aria-labelledby={`${ids}-pv`} className="spo__preview">
          <p className="spo__preview-title" id={`${ids}-pv`}>
            {copy.previewTitle}
          </p>
          <SegmentedControl
            aria-label={copy.previewLanguage}
            fullWidth
            onChange={setPreviewLocale}
            options={SERVICE_PAUSE_LOCALES.map((l) => ({ value: l, label: langLabel(l) }))}
            size="sm"
            value={previewLocale}
          />
          <div className="spo__preview-frame">
            <div className="spo__preview-screen" lang={previewLocale}>
              <ServicePauseScreen
                copy={servicePauseScreenCopy(previewCopy)}
                endsAt={endsAtIso}
                locale={previewLocale}
                messages={messages}
                preview
                signOut="preview"
              />
            </div>
          </div>
        </aside>
      </div>

      {dialog ? (
        <ConfirmDialog
          actionLabel={dialog.kind === "start" ? copy.startConfirmAction : copy.overwriteAction}
          body={
            dialog.kind === "start"
              ? copy.startConfirmBody
              : copy.overwriteBody.replace("{name}", copy.presets[dialog.preset].name)
          }
          cancelLabel={copy.cancel}
          isWide={isWide}
          lang={locale}
          notice={dialog.kind === "start" ? copy.startConfirmNotice : null}
          onCancel={() => setDialog(null)}
          onConfirm={() => {
            if (dialog.kind === "start") {
              run("start");
              return;
            }
            applyPreset(dialog.preset);
            setDialog(null);
          }}
          pending={pending}
          title={dialog.kind === "start" ? copy.startConfirmTitle : copy.overwriteTitle}
        />
      ) : null}

      {toast ? <ResultToast key={toast.id} onDismiss={() => setToast(null)} text={toast.text} /> : null}
    </main>
  );
}

function PresetPicker({
  lang,
  isWide,
  open,
  onOpenChange,
  buttonLabel,
  sheetTitle,
  sheetHelp,
  list,
}: {
  lang: ServicePauseLocale;
  isWide: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  buttonLabel: string;
  sheetTitle: string;
  sheetHelp: string;
  list: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popId = useId();

  useEffect(() => {
    if (!open || !isWide) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) onOpenChange(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      onOpenChange(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, isWide, onOpenChange]);

  return (
    <div className="spo__preset" ref={wrapRef}>
      <button
        aria-controls={isWide && open ? popId : undefined}
        aria-expanded={open}
        aria-haspopup={isWide ? "true" : "dialog"}
        className="spo__preset-btn"
        onClick={() => onOpenChange(!open)}
        ref={buttonRef}
        type="button"
      >
        <span>
          <span aria-hidden="true" className="spo__preset-ic">
            <svg fill="none" height="16" viewBox="0 0 16 16" width="16">
              <path d="M3 4h10M3 8h10M3 12h6" stroke="currentColor" strokeLinecap="round" strokeWidth="1.6" />
            </svg>
          </span>
          {buttonLabel}
        </span>
        <span aria-hidden="true" className="spo__chev">
          <svg fill="none" height="14" viewBox="0 0 14 14" width="14">
            <path d="m4 5.5 3 3 3-3" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.6" />
          </svg>
        </span>
      </button>
      {open && isWide ? (
        <div aria-label={sheetTitle} className="spo__pop" id={popId} role="group">
          {list}
        </div>
      ) : null}
      {open && !isWide ? (
        <BottomSheet ariaLabel={sheetTitle} onClose={() => onOpenChange(false)}>
          <div className="spo-sheet" lang={lang}>
            <p className="spo-dialog__title">{sheetTitle}</p>
            <p className="spo__help">{sheetHelp}</p>
            <div className="spo__sheet-list">{list}</div>
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
}

type ConfirmProps = {
  lang: ServicePauseLocale;
  /** 되돌리기 어려운 동작(운영자 해제 등)이면 빨간 단추. */
  tone?: "danger";
  isWide: boolean;
  title: string;
  body: string;
  notice: string | null;
  /** 본문 아래 추가 칸(입력 등) — 회사 쪽 지원 접근 거절 이유가 쓴다. */
  children?: ReactNode;
  actionLabel: string;
  cancelLabel: string;
  pending: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};

/** 확인 창 — 넓으면 가운데 창, 폰이면 공용 시트. `/ops` 화면끼리 같이 쓴다. */
export function ConfirmDialog(props: ConfirmProps) {
  return props.isWide ? <CenteredConfirm {...props} /> : <SheetConfirm {...props} />;
}

function CenteredConfirm({ lang, tone, title, body, notice, children, actionLabel, cancelLabel, pending, onConfirm, onCancel }: ConfirmProps) {
  const ref = useAdminPanelA11y<HTMLDivElement>(onCancel, { trapFocus: true, disabled: pending });
  const titleId = useId();
  return (
    <>
      <div aria-hidden="true" className="spo-scrim" onClick={pending ? undefined : onCancel} />
      <div aria-labelledby={titleId} aria-modal="true" className="spo-modal" lang={lang} ref={ref} role="alertdialog" tabIndex={-1}>
        <h2 className="spo-dialog__title" id={titleId}>
          {title}
        </h2>
        <p className="spo-dialog__body">{body}</p>
        {children}
        {notice ? <p className="spo-dialog__notice">{notice}</p> : null}
        <div className="spo-modal__f">
          <button className="spo-btn spo-btn--gray" disabled={pending} onClick={onCancel} type="button">
            {cancelLabel}
          </button>
          <button className={tone === "danger" ? "spo-btn spo-btn--danger" : "spo-btn spo-btn--pri"} disabled={pending} onClick={onConfirm} type="button">
            {actionLabel}
          </button>
        </div>
      </div>
    </>
  );
}

function SheetConfirm({ lang, tone, title, body, notice, children, actionLabel, cancelLabel, pending, onConfirm, onCancel }: ConfirmProps) {
  return (
    <BottomSheet ariaLabel={title} dismissDisabled={pending} onClose={onCancel}>
      {({ close }) => (
        <div className="spo-sheet" lang={lang}>
          <p className="spo-dialog__title">{title}</p>
          <p className="spo-dialog__body">{body}</p>
          {children}
          {notice ? <p className="spo-dialog__notice">{notice}</p> : null}
          <div className="spo-sheet__actions">
            <button className={tone === "danger" ? "spo-btn spo-btn--danger" : "spo-btn spo-btn--pri"} disabled={pending} onClick={onConfirm} type="button">
              {actionLabel}
            </button>
            <button className="spo-btn spo-btn--text" disabled={pending} onClick={close} type="button">
              {cancelLabel}
            </button>
          </div>
        </div>
      )}
    </BottomSheet>
  );
}

export function ResultToast({ text, onDismiss }: { text: string; onDismiss: () => void }) {
  const ref = useToastMotion<HTMLSpanElement>(onDismiss);
  return (
    <div className="spo-toast" role="status">
      <span ref={ref}>{text}</span>
    </div>
  );
}
