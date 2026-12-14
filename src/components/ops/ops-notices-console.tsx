"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { createPlatformNotice, deletePlatformNotice, updatePlatformNotice, type PlatformNoticeActionError } from "@/app/ops/notice-actions";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDatePicker } from "@/components/admin/shared/admin-date-picker";
import { AdminTimePicker } from "@/components/admin/shared/admin-time-picker";
import { opsErrorText, useOpsToast } from "@/components/ops/ops-console-parts";
import type { OpsConsoleCopy } from "@/components/ops/ops-shell";
import { dayKeyIn, isoToLocalParts, localDateTimeToIso } from "@/components/service-pause/format";
import { ConfirmDialog, ResultToast } from "@/components/service-pause/ops-service-pause-console";
import { useMinuteNow } from "@/components/shared/use-minute-now";
import { formatOpsDateRange, opsLocaleTag, opsNoticePhase, type OpsLocale } from "@/lib/ops-console";
import type { PlatformNoticeRow } from "@/lib/platform-notices";

const SEVERITIES = ["info", "warning", "critical"] as const;
type Severity = (typeof SEVERITIES)[number];
const SEVERITY_TONE: Record<Severity, string> = { info: "info", warning: "warn", critical: "danger" };
const PHASE_TONE = { active: "done", scheduled: "info", ended: "muted" } as const;
const LANGS = ["ko", "ja", "en"] as const;
type Lang = (typeof LANGS)[number];

type Draft = {
  id: string | null;
  title: Record<Lang, string>;
  body: Record<Lang, string>;
  severity: Severity;
  startDate: string;
  startTime: string;
  endDate: string;
  endTime: string;
};

function severityOf(value: string): Severity {
  return (SEVERITIES as readonly string[]).includes(value) ? (value as Severity) : "info";
}

function draftOf(row: PlatformNoticeRow | null): Draft {
  const start = isoToLocalParts(row?.starts_at ?? null);
  const end = isoToLocalParts(row?.ends_at ?? null);
  return {
    id: row?.id ?? null,
    title: { ko: row?.title_ko ?? "", ja: row?.title_ja ?? "", en: row?.title_en ?? "" },
    body: { ko: row?.body_ko ?? "", ja: row?.body_ja ?? "", en: row?.body_en ?? "" },
    severity: severityOf(row?.severity ?? "info"),
    startDate: start.date,
    startTime: start.time,
    endDate: end.date,
    endTime: end.time,
  };
}

/** Foldy 안내 — 목록(기간 · 상태) + 오른쪽 편집(세 언어 · 단계 · 기간). 기간은 운영자 기기 시간대, 올해면 연도 생략. */
export function OpsNoticesConsole({ copy, locale, notices }: { copy: OpsConsoleCopy; locale: OpsLocale; notices: PlatformNoticeRow[] }) {
  const router = useRouter();
  const minute = useMinuteNow();
  const now = minute?.getTime() ?? null;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [pending, startTransition] = useTransition();
  const { toast, show, dismiss } = useOpsToast();
  const todayKey = minute ? dayKeyIn(minute) : undefined;

  const titleOf = (row: PlatformNoticeRow) => (locale === "ja" ? row.title_ja : locale === "en" ? row.title_en : row.title_ko);
  const errorText = (code: PlatformNoticeActionError) =>
    code in copy.noticeErrors ? copy.noticeErrors[code as keyof OpsConsoleCopy["noticeErrors"]] : opsErrorText(copy, code === "forbidden" || code === "not_found" ? code : "failed");

  const open = (next: Draft | null) => {
    setError(null);
    setConfirmDelete(false);
    setDraft(next);
  };

  const save = () => {
    if (!draft) return;
    setError(null);
    const input = {
      titleKo: draft.title.ko,
      titleJa: draft.title.ja,
      titleEn: draft.title.en,
      bodyKo: draft.body.ko,
      bodyJa: draft.body.ja,
      bodyEn: draft.body.en,
      severity: draft.severity,
      startsAt: localDateTimeToIso(draft.startDate, draft.startTime) ?? "",
      endsAt: localDateTimeToIso(draft.endDate, draft.endTime) ?? "",
    };
    startTransition(async () => {
      const result = draft.id ? await updatePlatformNotice(draft.id, input) : await createPlatformNotice(input);
      if (result.ok) {
        show(copy.noticeSavedToast);
        open(null);
        router.refresh();
      } else {
        setError(errorText(result.error));
      }
    });
  };

  const remove = () => {
    if (!draft?.id) return;
    const id = draft.id;
    startTransition(async () => {
      const result = await deletePlatformNotice(id);
      if (result.ok) {
        show(copy.noticeDeletedToast);
        open(null);
        router.refresh();
      } else {
        setConfirmDelete(false);
        setError(errorText(result.error));
      }
    });
  };

  const datePicker = (value: string, onChange: (v: string) => void, ariaLabel: string) => (
    <AdminDatePicker
      ariaLabel={ariaLabel}
      labels={{ prevMonth: copy.prevMonth, nextMonth: copy.nextMonth, today: copy.today }}
      localeTag={opsLocaleTag(locale)}
      onChange={onChange}
      todayKey={todayKey}
      value={value}
    />
  );

  return (
    <div className="opc" lang={locale}>
      <div className="opc__bar">
        <p className="opc__lede">{copy.noticesHelp}</p>
        <span className="opc__bar-gap" />
        <button className="btn btn--pri" onClick={() => open(draftOf(null))} type="button">
          <Plus aria-hidden="true" className="ic" />
          {copy.newNotice}
        </button>
      </div>
      <p className="opc__note">{copy.deviceTimeNote}</p>

      <div className={`opc__split${draft ? "" : " opc__split--solo"}`}>
        {notices.length === 0 ? (
          <p className="opc__empty">{copy.noticesEmpty}</p>
        ) : (
          <table className="qtbl">
            <thead>
              <tr>
                <th>{copy.noticeTitleLabel}</th>
                <th>{copy.severityLabel}</th>
                <th>{copy.startLabel}</th>
                <th>{copy.colStatus}</th>
              </tr>
            </thead>
            <tbody>
              {notices.map((row) => {
                const phase = now === null ? null : opsNoticePhase(row.starts_at, row.ends_at, now);
                const severity = severityOf(row.severity);
                const on = draft?.id === row.id;
                return (
                  <tr
                    aria-selected={on}
                    className={on ? "sel" : undefined}
                    key={row.id}
                    onClick={() => open(draftOf(row))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        open(draftOf(row));
                      }
                    }}
                    tabIndex={0}
                  >
                    <td className="opc__strong wrap">{titleOf(row)}</td>
                    <td>
                      <span className={`pill pill--${SEVERITY_TONE[severity]}`}>{copy.severity[severity]}</span>
                    </td>
                    <td className="muted">{now === null ? copy.none : (formatOpsDateRange(row.starts_at, row.ends_at, { locale, now }) ?? copy.none)}</td>
                    <td>{phase ? <span className={`pill pill--${PHASE_TONE[phase]}`}>{copy.noticePhase[phase]}</span> : null}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {draft ? (
          <form
            className="opc__pane"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <h2 className="opc__pane-h">{draft.id ? copy.editNotice : copy.newNotice}</h2>
            {LANGS.map((lang) => (
              <fieldset className="opc__lang" key={lang} style={{ border: 0, margin: 0, padding: 0 }}>
                <legend className="opc__label">{lang === "ko" ? copy.langKo : lang === "ja" ? copy.langJa : copy.langEn}</legend>
                <input
                  aria-label={`${copy.noticeTitleLabel} · ${lang}`}
                  className="opc__input"
                  lang={lang}
                  onChange={(e) => setDraft({ ...draft, title: { ...draft.title, [lang]: e.target.value } })}
                  placeholder={copy.noticeTitleLabel}
                  value={draft.title[lang]}
                />
                <textarea
                  aria-label={`${copy.noticeBodyLabel} · ${lang}`}
                  className="opc__textarea"
                  lang={lang}
                  onChange={(e) => setDraft({ ...draft, body: { ...draft.body, [lang]: e.target.value } })}
                  placeholder={copy.noticeBodyLabel}
                  value={draft.body[lang]}
                />
              </fieldset>
            ))}
            <div className="opc__lang">
              <span className="opc__label">{copy.severityLabel}</span>
              <AdmDropdown
                ariaLabel={copy.severityLabel}
                onChange={(v) => setDraft({ ...draft, severity: severityOf(v) })}
                options={SEVERITIES.map((s) => ({ value: s, label: copy.severity[s] }))}
                value={draft.severity}
              />
            </div>
            <div className="opc__lang">
              <span className="opc__label">{copy.startLabel}</span>
              <div className="opc__when">
                {datePicker(draft.startDate, (v) => setDraft({ ...draft, startDate: v }), copy.startDateAria)}
                <AdminTimePicker ariaLabel={copy.startTimeAria} onChange={(v) => setDraft({ ...draft, startTime: v })} value={draft.startTime} />
              </div>
            </div>
            <div className="opc__lang">
              <span className="opc__label">{copy.endLabel}</span>
              <div className="opc__when">
                {datePicker(draft.endDate, (v) => setDraft({ ...draft, endDate: v }), copy.endDateAria)}
                <AdminTimePicker ariaLabel={copy.endTimeAria} onChange={(v) => setDraft({ ...draft, endTime: v })} value={draft.endTime} />
              </div>
            </div>
            {error ? (
              <p className="opc__err" role="alert">
                {error}
              </p>
            ) : null}
            <div className="opc__pane-foot">
              {draft.id ? (
                <button className="btn btn--danger-ghost" disabled={pending} onClick={() => setConfirmDelete(true)} type="button">
                  {copy.deleteNotice}
                </button>
              ) : null}
              <span className="opc__bar-gap" />
              <button className="btn btn--ghost" disabled={pending} onClick={() => open(null)} type="button">
                {copy.cancel}
              </button>
              <button className="btn btn--pri" disabled={pending} type="submit">
                {draft.id ? copy.saveNotice : copy.postNotice}
              </button>
            </div>
          </form>
        ) : null}
      </div>

      {confirmDelete ? (
        <ConfirmDialog
          actionLabel={copy.deleteNotice}
          body={copy.deleteNoticeBody}
          cancelLabel={copy.cancel}
          isWide
          lang={locale}
          notice={null}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={remove}
          pending={pending}
          title={copy.deleteNoticeTitle}
          tone="danger"
        />
      ) : null}
      {toast ? <ResultToast key={toast.id} onDismiss={dismiss} text={toast.text} /> : null}
    </div>
  );
}
