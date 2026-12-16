"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useAutomationDraft } from "@/components/admin/ops/use-automation-live";
import { MobileConfirm } from "@/components/mobile/mobile-confirm";
import { useRouter } from "next/navigation";
import { Check, ChevronRight } from "lucide-react";
import { saveAutomationJob } from "@/actions/ops-automation";
import { actionResult } from "@/lib/action-result";
import type { AutomationJobView, AutomationPageData } from "@/lib/automation/console-data";
import {
  AUTOMATION_LOCALES,
  DAILY_REPORT_CHANNELS,
  type AutomationDestination,
  type AutomationLocale,
  type AutomationSettings,
} from "@/lib/automation/jobs";
import { canEnableAutomation, orphanDestinations } from "@/lib/automation/enable-guard";
import { nextSaveNotice, saveBarOf, type SaveNoticeEvent } from "@/lib/automation/live-view";
import { isScheduledSendDue, tokyoClock } from "@/lib/automation/schedule";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import "./mobile-automation-form.css";

export { MobileConfirm };

/**
 * 모바일 자동화 — 설정 칸(시안 AutoMSettings-Phone, 2026-10-15). PC `SettingsPane`(automation-console.tsx)와 같은 동작 ·
 * 같은 서버 액션(`saveAutomationJob`)을 폰 손에 맞게 옮겼다: 시각은 기기 시각 휠(투명 `<input type="time">` 이 줄 전체를 덮음),
 * 확인 간격 · 하루 최대는 −/+ , 저장 줄은 바뀐 게 있을 때만 아래에서 올라온다(폰은 탭바 위, 폴드 · 태블릿은 칸 아래).
 *
 * 도메인 계약: docs/product/36-automation-control.md 「화이트 리디자인」 · 「모바일」
 * 잠금(보기 전용)은 편의다 — 저장은 서버 액션이 `automation.manage` 를 다시 본다.
 */

type Copy = Dictionary["automation"];

export const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), template);

/** `*굵게*` 표시(PC 와 같은 규칙). */
export function Rich({ text }: { text: string }) {
  return (
    <>
      {text.split("*").map((part, index) => (index % 2 === 1 ? <b key={index}>{part}</b> : <span key={index}>{part}</span>))}
    </>
  );
}

export const errorTextOf = (copy: Copy, code: string) => (copy.errors as Record<string, string>)[code] ?? copy.errors.save_failed;

const pad = (n: number) => String(n).padStart(2, "0");
const hhmmOf = (iso: string) => {
  const minutes = tokyoClock(new Date(iso)).minutes;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
};
const mdOf = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** 언어 이름은 그 언어로(번역하지 않는 고유 이름 — PC `LANG_LABEL` 과 같은 성격). */
const LANG_SHORT: Record<AutomationLocale, string> = { en: "EN", ja: "日本語", ko: "한국어" };
const LANG_FULL: Record<AutomationLocale, string> = { en: "English", ja: "日本語", ko: "한국어" };

type Draft = {
  sendTime: string;
  retryUntil: string;
  weekdays: number[];
  settings: AutomationSettings;
  destinations: AutomationDestination[];
};

function draftOf(job: AutomationJobView): Draft {
  return {
    destinations: job.destinations.map((item) => ({ ...item, locales: [...item.locales] })),
    retryUntil: job.retryUntil,
    sendTime: job.sendTime,
    settings: JSON.parse(JSON.stringify(job.settings)) as AutomationSettings,
    weekdays: [...job.weekdays],
  };
}

/** 성공 체크 — 선이 그려진다(동작 줄이기면 바로 보임). */
export function DrawCheck({ size = 16 }: { size?: number }) {
  return (
    <svg aria-hidden="true" className="maf-draw" fill="none" height={size} viewBox="0 0 24 24" width={size}>
      <path d="M5 12.5l4.2 4.2L19 7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" />
    </svg>
  );
}

/**
 * 저장 줄을 화면 맨 아래에 붙인다. 셸 스크롤 칸(`[data-shell-scroll]`)은 아래 패딩(폰 124 · 폴드 40 · 칸 32)이 있어 sticky 가
 * 그만큼 위에 서므로 그 값을 읽어 음수 bottom 으로 되돌린다. 폰에서 탭바가 보이면(셸이 스크롤에 따라 내렸다 올림 — 인라인 transform)
 * 탭바 + 가운데 단추 위로 들어 올리고, 탭바가 내려가면 같이 내려온다.
 */
function useStickyBar(active: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bar = ref.current;
    if (!active || !bar) return;
    const scroller = bar.closest<HTMLElement>("[data-shell-scroll]");
    const nav = document.querySelector<HTMLElement>("nav.tabbar");
    const update = () => {
      if (scroller) bar.style.setProperty("--maf-pad", getComputedStyle(scroller).paddingBottom);
      const shown = !!nav && getComputedStyle(nav).display !== "none" && (nav.style.transform === "" || /translateY\(0(px)?\)/.test(nav.style.transform));
      if (shown && nav) {
        const barPad = parseFloat(getComputedStyle(bar).paddingBottom) || 0;
        // 단추 아랫변이 탭바 윗변보다 24px 위(가운데 + 단추가 14px 솟는다).
        bar.style.setProperty("--maf-lift", `${Math.max(0, nav.offsetHeight + 24 - barPad)}px`);
      }
      // className 은 React 가 그리므로(실패 때 has-error) 손으로 붙인 클래스는 다시 그릴 때 지워진다 — data 속성에 둔다.
      bar.toggleAttribute("data-lifted", shown);
    };
    update();
    const observer = nav ? new MutationObserver(update) : null;
    observer?.observe(nav as HTMLElement, { attributeFilter: ["style", "class"], attributes: true });
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [active]);
  return ref;
}

/** 시각 줄 — 줄 전체를 투명한 기기 시각 입력이 덮는다(iOS · Android 는 휠, 데스크톱은 `showPicker`). */
function TimeRow({
  label,
  value,
  display,
  note,
  view,
  sub,
  onChange,
}: {
  label: string;
  value: string;
  display: string;
  note?: string;
  view: boolean;
  sub?: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className={`maf-time${sub ? " is-sub" : ""}${view ? " is-off" : ""}`}>
      <span className="maf-time__top">
        <span className={sub ? "maf-sl" : "maf-l"}>{label}</span>
        <b className="maf-v" key={value}>
          {display}
        </b>
        {view ? null : <ChevronRight aria-hidden="true" className="maf-chev" size={14} strokeWidth={2} />}
      </span>
      {note ? <span className="maf-note">{note}</span> : null}
      {view ? null : (
        <input
          aria-label={label}
          className="maf-time__in"
          onChange={(event) => {
            // iOS 「지우기」는 빈 값 — 시각이 없는 자동화는 없으니 무시한다.
            if (/^\d{2}:\d{2}/.test(event.target.value)) onChange(event.target.value.slice(0, 5));
          }}
          onClick={(event) => {
            try {
              event.currentTarget.showPicker?.();
            } catch {
              /* 사용자 동작 밖 · 지원 안 함 — 기기 기본 동작에 맡긴다 */
            }
          }}
          step={60}
          type="time"
          value={value}
        />
      )}
    </label>
  );
}

/** −/+ 숫자 — 버튼 36px(줄은 44px). 바뀌면 숫자가 누른 쪽으로 살짝 굴러 들어온다. */
function Stepper({
  label,
  value,
  display,
  min,
  max,
  view,
  copy,
  onChange,
}: {
  label: string;
  value: number;
  display: string;
  min: number;
  max: number;
  view: boolean;
  copy: Copy["mobileForm"];
  onChange: (value: number) => void;
}) {
  const [dir, setDir] = useState<"up" | "down" | null>(null);
  const step = (delta: number) => {
    const next = Math.min(max, Math.max(min, value + delta));
    if (next === value) return;
    setDir(delta > 0 ? "up" : "down");
    onChange(next);
  };
  return (
    <div className="maf-step">
      <span className="maf-sl">{label}</span>
      <div aria-label={label} className="maf-step__ctl" role="group">
        <button aria-label={`${label} ${copy.decrease}`} className="maf-step__b" disabled={view || value <= min} onClick={() => step(-1)} type="button">
          −
        </button>
        <output aria-live="polite" className="maf-step__v">
          <span className={dir ? `is-${dir}` : ""} key={value}>
            {display}
          </span>
        </output>
        <button aria-label={`${label} ${copy.increase}`} className="maf-step__b" disabled={view || value >= max} onClick={() => step(1)} type="button">
          +
        </button>
      </div>
    </div>
  );
}

export function MobileAutomationSettings({
  job,
  data,
  copy,
  view,
  flash,
}: {
  job: AutomationJobView;
  data: AutomationPageData;
  copy: Copy;
  view: boolean;
  flash: (text: string) => void;
}) {
  const router = useRouter();
  const m = copy.mobileForm;
  const s = copy.settings;
  const original = useMemo(() => draftOf(job), [job]);
  // 실시간 갱신 · 저장 뒤 refresh 로 서버 값이 바뀌어도 손대던 초안은 덮지 않는다(`reconcileDraft`).
  const { draft, setDraft: setDraftRaw, dirty, submit, settle, release } = useAutomationDraft<Draft>(original, job.version);
  const [saving, startSave] = useTransition();
  const [confirming, setConfirming] = useState(false);
  const [justSaved, setJustSaved] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const notice = (event: SaveNoticeEvent) => setSaveError(nextSaveNotice(event));
  // 사용자가 칸을 고칠 때만 지나는 길 — 실시간 갱신 · conflict 뒤 새로 읽은 값은 여기를 지나지 않아 안내가 남는다.
  const setDraft = (update: Draft | ((current: Draft) => Draft)) => {
    notice({ type: "edit" });
    setDraftRaw(update);
  };

  useEffect(() => {
    if (!justSaved) return;
    const timer = window.setTimeout(() => setJustSaved(false), 1600);
    return () => window.clearTimeout(timer);
  }, [justSaved]);

  const weekdayLabels = s.weekdayShort.split(",");
  const timed = job.kind === "scheduled";

  const destinationFor = (channelKey: string) => draft.destinations.find((item) => item.channelKey === channelKey);
  const toggleLocale = (channelKey: string, itemLocale: AutomationLocale) => {
    setDraft((current) => {
      const existing = current.destinations.find((item) => item.channelKey === channelKey);
      const locales = existing
        ? existing.locales.includes(itemLocale)
          ? existing.locales.filter((value) => value !== itemLocale)
          : [...existing.locales, itemLocale]
        : [itemLocale];
      const ordered = AUTOMATION_LOCALES.filter((value) => locales.includes(value));
      const rest = current.destinations.filter((item) => item.channelKey !== channelKey);
      return { ...current, destinations: ordered.length > 0 ? [...rest, { channelKey, locales: ordered }] : rest };
    });
  };
  const toggleWeekday = (day: number) =>
    setDraft((current) => ({
      ...current,
      weekdays: current.weekdays.includes(day) ? current.weekdays.filter((value) => value !== day) : [...current.weekdays, day].sort(),
    }));
  const toggleExcluded = (name: string) =>
    setDraft((current) => {
      const list = current.settings.excludedProperties;
      return {
        ...current,
        settings: { ...current.settings, excludedProperties: list.includes(name) ? list.filter((value) => value !== name) : [...list, name] },
      };
    });
  const toggleChannel = (channel: (typeof DAILY_REPORT_CHANNELS)[number]) =>
    setDraft((current) => {
      const list = current.settings.channels;
      const next = list.includes(channel) ? list.filter((value) => value !== channel) : [...list, channel];
      return next.length === 0 ? current : { ...current, settings: { ...current.settings, channels: next } };
    });
  const setResend = (patch: Partial<AutomationSettings["resend"]>) =>
    setDraft((current) => ({ ...current, settings: { ...current.settings, resend: { ...current.settings.resend, ...patch } } }));

  const doSave = () => {
    const ticket = submit();
    startSave(async () => {
      const result = await actionResult(() => saveAutomationJob({ ...draft, base: JSON.parse(ticket.base) as Draft, jobKey: job.jobKey }), "save_failed");
      setConfirming(false);
      if (!result.ok) {
        release();
        haptic("error");
        // 다른 사람이 방금 바꾼 시각과 겹쳤다 — 그 시각이 바로 보이게 한 번 새로 읽는다(안내 문구와 화면이 맞게).
        if (result.error === "conflict") router.refresh();
        // 실패 안내는 저장 줄 위 전체 폭 한 곳에만 — 같은 긴 문구를 한 줄 토스트에 또 띄우면 「…」로 잘린다.
        notice({ type: "blocked", message: errorTextOf(copy, result.error) });
        return;
      }
      settle(ticket, result.version, result.saved);
      haptic("success");
      flash(s.saved);
      setJustSaved(true);
      router.refresh();
    });
  };
  const channelKeys = useMemo(() => data.channels.map((channel) => channel.key), [data.channels]);
  const draftGuard = canEnableAutomation(draft.destinations, channelKeys);
  const save = () => {
    notice({ type: "retry" });
    // 연결 안 된 채널 줄이 남아 있으면 서버가 invalid 로 돌려보낸다 — 이유가 보이게 먼저 알린다.
    if (orphanDestinations(draft.destinations, channelKeys).length > 0) {
      haptic("error");
      notice({ type: "blocked", message: s.orphanSaveBlocked });
      return;
    }
    // 켜져 있는데 실제로 나갈 곳이 0곳이면 저장하지 않는다(서버도 같은 판정으로 막는다) — 저장 줄에 이유를 적는다.
    if (job.enabled && !draftGuard.ok) {
      haptic("error");
      notice({ type: "blocked", message: copy.errors.no_destination });
      return;
    }
    // 켜져 있고 바꾼 시각 · 받는 곳으로 지금이 발송 시간대면, 저장 직후 틱이 바로 보낸다 — 한 번 묻는다(PC 와 같은 조건).
    const sendsNow =
      timed && job.enabled && draftGuard.ok && isScheduledSendDue({ ...draft, enabled: true, lastDoneOn: job.lastDoneOn }, new Date());
    if (sendsNow) return setConfirming(true);
    doSave();
  };

  const changeCount = [
    draft.sendTime !== original.sendTime,
    draft.retryUntil !== original.retryUntil,
    JSON.stringify(draft.weekdays) !== JSON.stringify(original.weekdays),
    JSON.stringify(draft.destinations) !== JSON.stringify(original.destinations),
    JSON.stringify(draft.settings) !== JSON.stringify(original.settings),
  ].filter(Boolean).length;

  // 변경 이력 글자 — PC 와 같은 규칙.
  const fieldLabel = (key: string) => {
    if (key.startsWith("assignee:")) return s.fields.assignee;
    if (key.startsWith("extra:")) return copy.assign.addRoom;
    return (s.fields as Record<string, string>)[key] ?? s.fields.other;
  };
  const scalar = (value: unknown) =>
    typeof value === "boolean" ? (value ? copy.on : copy.off) : typeof value === "string" || typeof value === "number" ? String(value) : null;
  const changeText = (key: string, change: { before: unknown; after: unknown }) => {
    const before = scalar(change?.before);
    const after = scalar(change?.after);
    if ((key === "sendTime" || key === "retryUntil" || key === "enabled") && before !== null && after !== null) {
      return fill(copy.white.logChange, { after, before, field: fieldLabel(key) });
    }
    return fieldLabel(key);
  };
  const logAt = (iso: string) => `${mdOf(tokyoClock(new Date(iso)).date)} ${hhmmOf(iso)}`;

  const resendBlock = (label: string, body: string) => (
    <div className="maf-row maf-resend">
      <div className="maf-sw-row">
        <span className="maf-sw-row__t">
          <span className="maf-l">{label}</span>
          <span className="maf-note">{body}</span>
        </span>
        <button
          aria-checked={draft.settings.resend.enabled}
          aria-label={label}
          className={`maf-switch${draft.settings.resend.enabled ? " is-on" : ""}`}
          disabled={view}
          onClick={() => setResend({ enabled: !draft.settings.resend.enabled })}
          role="switch"
          type="button"
        >
          <i />
        </button>
      </div>
      <Stepper
        copy={m}
        display={String(draft.settings.resend.debounceMinutes)}
        label={s.debounce}
        max={120}
        min={1}
        onChange={(value) => setResend({ debounceMinutes: value })}
        value={draft.settings.resend.debounceMinutes}
        view={view}
      />
      <Stepper
        copy={m}
        display={fill(m.timesPerDay, { n: draft.settings.resend.maxPerDay })}
        label={s.max}
        max={20}
        min={0}
        onChange={(value) => setResend({ maxPerDay: value })}
        value={draft.settings.resend.maxPerDay}
        view={view}
      />
      <TimeRow
        display={draft.settings.resend.until}
        label={m.untilRow}
        onChange={(value) => setResend({ until: value })}
        sub
        value={draft.settings.resend.until}
        view={view}
      />
    </div>
  );

  const bar = saveBarOf({ dirty, justSaved, notice: saveError, saving, view });
  const barRef = useStickyBar(bar.shown);

  return (
    <div className={`maf maf-settings${view ? " is-view" : ""}`} data-unsaved-draft={dirty || undefined}>
      {view ? <div className="maf-ro">{s.viewOnly}</div> : null}

      {timed ? (
        <>
          <TimeRow
            display={draft.sendTime}
            label={s.sendTime}
            note={`${s.tokyo} · ${s.sendTimeNote}`}
            onChange={(value) => setDraft((current) => ({ ...current, sendTime: value }))}
            value={draft.sendTime}
            view={view}
          />
          <div className="maf-row">
            <span className="maf-l">{s.weekdays}</span>
            <div className="maf-days">
              {[1, 2, 3, 4, 5, 6, 7].map((day) => {
                const on = draft.weekdays.includes(day);
                return (
                  <button
                    aria-pressed={on}
                    className={`maf-day${on ? " is-on" : ""}`}
                    disabled={view}
                    key={day}
                    onClick={() => toggleWeekday(day)}
                    type="button"
                  >
                    {weekdayLabels[day - 1] ?? day}
                  </button>
                );
              })}
            </div>
          </div>
          <TimeRow
            display={fill(m.untilAt, { time: draft.retryUntil })}
            label={s.retryUntil}
            note={s.retryNote}
            onChange={(value) => setDraft((current) => ({ ...current, retryUntil: value }))}
            value={draft.retryUntil}
            view={view}
          />
        </>
      ) : (
        <div className="maf-row">
          <span className="maf-l">{s.eventWhen}</span>
          <span className="maf-txt">{fill(s.eventNote, { trigger: copy.triggers[job.jobKey as keyof Copy["triggers"]] ?? "" })}</span>
        </div>
      )}

      {job.jobKey === "cleaning_list" ? resendBlock(s.resendCleaningLabel, s.resendCleaning) : null}

      {job.jobKey === "daily_report" ? (
        <div className="maf-row">
          <span className="maf-l">{s.channelsRule}</span>
          <div className="maf-pills">
            {DAILY_REPORT_CHANNELS.map((channel) => {
              const on = draft.settings.channels.includes(channel);
              return (
                <button aria-pressed={on} className={`maf-pill${on ? " is-on" : ""}`} disabled={view} key={channel} onClick={() => toggleChannel(channel)} type="button">
                  {s.channelNames[channel]}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {job.jobKey !== "failure_alert" && job.jobKey !== "cancel_alert" ? (
        <div className="maf-row">
          <span className="maf-l">{s.excluded}</span>
          <div className="maf-pills">
            {data.buildings.map((building) => {
              const on = draft.settings.excludedProperties.includes(building.name);
              return (
                <button
                  aria-pressed={on}
                  className={`maf-pill${on ? " is-on" : ""}`}
                  disabled={view}
                  key={building.name}
                  onClick={() => toggleExcluded(building.name)}
                  type="button"
                >
                  {building.label}
                </button>
              );
            })}
          </div>
        </div>
      ) : null}

      {job.jobKey === "daily_report" ? resendBlock(s.resendDailyLabel, s.resendDaily) : null}

      {job.jobKey === "cancel_alert" || job.jobKey === "same_day_alert" || job.jobKey === "failure_alert" ? (
        <div className="maf-row">
          <span className="maf-l">{s.scopeLabel}</span>
          <span className="maf-txt">{s.scope[job.jobKey]}</span>
        </div>
      ) : null}
      {job.jobKey === "cleaning_list" ? (
        <div className="maf-row">
          <span className="maf-l">{s.roomCodesLabel}</span>
          <span className="maf-note">{s.roomCodes}</span>
        </div>
      ) : null}

      <span className="maf-h">
        {s.dest} · {s.destNote}
      </span>
      {data.channels.length === 0 ? (
        <div className="maf-row maf-muted">{s.noChannels}</div>
      ) : (
        data.channels.map((channel) => {
          const destination = destinationFor(channel.key);
          return (
            <div className="maf-row maf-dest" key={channel.key}>
              <span className="maf-dest__n">
                <b>{channel.key}</b>
                <span className={channel.valid ? "is-ok" : "is-bad"}>
                  {channel.valid ? s.connected : s.invalid} · …{channel.last4}
                </span>
              </span>
              <div className="maf-langs">
                {AUTOMATION_LOCALES.map((item) => {
                  const on = destination?.locales.includes(item) ?? false;
                  return (
                    <button
                      aria-label={`${channel.key} ${LANG_FULL[item]}`}
                      aria-pressed={on}
                      className={`maf-lang${on ? " is-on" : ""}`}
                      disabled={view || !channel.valid}
                      key={item}
                      onClick={() => toggleLocale(channel.key, item)}
                      type="button"
                    >
                      <i>{on ? <Check size={11} strokeWidth={3.4} /> : null}</i>
                      {LANG_SHORT[item]}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })
      )}
      {orphanDestinations(draft.destinations, channelKeys).map((orphan) => (
        <div className="maf-row maf-dest" key={orphan.channelKey}>
          <span className="maf-dest__n">
            <b>{orphan.channelKey}</b>
            <span className="is-bad">
              {s.orphanChannel} · {s.orphanHint}
            </span>
          </span>
          <button
            aria-label={`${orphan.channelKey} ${s.orphanRemove}`}
            className="maf-btn is-gray"
            disabled={view}
            onClick={() => setDraft((current) => ({ ...current, destinations: current.destinations.filter((item) => item.channelKey !== orphan.channelKey) }))}
            type="button"
          >
            {s.orphanRemove}
          </button>
        </div>
      ))}
      {data.envChannelsAllowed ? <span className="maf-note maf-hint">{s.channelHint}</span> : null}

      <span className="maf-h">{s.history}</span>
      {job.logs.length === 0 ? (
        <span className="maf-log maf-muted">{s.noLogs}</span>
      ) : (
        job.logs.map((log) => (
          <span className="maf-log" key={log.id}>
            {logAt(log.createdAt)} · {log.actorName ?? "—"} ·{" "}
            {Object.entries(log.changes)
              .map(([key, change]) => changeText(key, change))
              .join(" · ")}
          </span>
        ))
      )}

      {bar.shown ? (
        <div className={`maf-save${saveError ? " has-error" : ""}`} ref={barRef}>
          <span className={`maf-save__t${saveError ? " is-bad" : ""}`} role={saveError ? "alert" : undefined}>
            {saveError ?? (dirty ? <Rich text={fill(m.changedShort, { n: changeCount })} /> : null)}
          </span>
          <button
            className="maf-btn is-gray"
            disabled={!bar.canRevert}
            onClick={() => {
              notice({ type: "revert" });
              setDraftRaw(original);
            }}
            type="button"
          >
            {s.revert}
          </button>
          <button className={`maf-btn is-primary${justSaved && !dirty ? " is-done" : ""}`} disabled={!bar.canSave} onClick={save} type="button">
            {justSaved && !dirty ? (
              <>
                <DrawCheck />
                {m.saved}
              </>
            ) : (
              copy.white.saveSettings
            )}
          </button>
        </div>
      ) : null}

      {confirming ? (
        <MobileConfirm
          body={fill(copy.sendsNowWarning, { until: draft.retryUntil })}
          busy={saving}
          keepLabel={m.keep}
          okLabel={m.saveAnyway}
          onKeep={() => setConfirming(false)}
          onOk={doSave}
          title={m.saveNowTitle}
        />
      ) : null}
    </div>
  );
}
