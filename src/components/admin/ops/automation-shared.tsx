import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ChevronDown } from "lucide-react";
import { automationReceiverNameByKey } from "@/components/integrations/display-rules";
import { effectiveDestinations, effectiveMessageCount } from "@/lib/automation/enable-guard";
import { previewAutomationMessage } from "@/actions/ops-automation";
import { actionResult } from "@/lib/action-result";
import type { AutomationJobView, AutomationPageData, AutomationRunView } from "@/lib/automation/console-data";
import type { AutomationJobKey, AutomationLocale } from "@/lib/automation/jobs";
import { previewStamp } from "@/lib/automation/preview-stamp";
import { nextScheduledSend } from "@/lib/automation/schedule";
import { AUTOMATION_WEEK, weekdayLineOf } from "@/lib/automation/weekday-line";
import type { Dictionary } from "@/lib/i18n";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedClock } from "@/lib/zoned-date";

/**
 * 자동화 화면 공용 조각 — PC 관제실(`automation-console.tsx`)과 모바일(`mobile/ops/mobile-automation.tsx`)이 같이 쓴다.
 *
 * 도메인 계약: docs/product/36-automation-control.md 「화이트 리디자인」 · 「모바일 자동화」
 *
 * **모양(클래스)은 여기 두지 않는다** — 문구 만들기 · 시각 계산 · 타임라인 묶기 · 미리보기 읽기처럼 두 화면이 같은 답을 내야
 * 하는 것만. 그래서 PC 와 모바일의 「오늘 발송」 묶는 규칙 · 「다음 발송」 · 「정정본으로 나감」 판정이 어긋나지 않는다.
 */

export type AutomationCopy = Dictionary["automation"];
export type AutomationWhiteCopy = AutomationCopy["white"];
export type RunStatus = AutomationRunView["status"];

export const fill = (template: string, values: Record<string, string | number>) =>
  Object.entries(values).reduce((out, [key, value]) => out.split(`{${key}}`).join(String(value)), template);

export const LANG_LABEL: Record<AutomationLocale, string> = { en: "English", ja: "日本語", ko: "한국어" };

/** `*굵게*` 표시를 나눈다(Slack mrkdwn 과 같은 규칙 — 화면 문구의 강조에도 쓴다). */
export function segments(line: string) {
  return line.split("*").map((text, index) => ({ bold: index % 2 === 1, text }));
}

export function Rich({ text }: { text: string }) {
  return (
    <>
      {segments(text).map((part, index) => (part.bold ? <b key={index}>{part.text}</b> : <span key={index}>{part.text}</span>))}
    </>
  );
}

const pad = (n: number) => String(n).padStart(2, "0");
/**
 * 회사 시간대의 "HH:MM". 시간대는 **서버가 내려 준 회사 값**만 쓴다(`data.timezone` · `job.timeZone`) — 브라우저 시간대로 추측하지 않는다.
 */
export function hhmmOf(iso: string | Date, timeZone: string) {
  const minutes = zonedClock(typeof iso === "string" ? new Date(iso) : iso, timeZone).minutes;
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}
/** 그 순간의 회사 시간대 날짜(YYYY-MM-DD). */
export const zonedDayOf = (iso: string | Date, timeZone: string) => zonedClock(typeof iso === "string" ? new Date(iso) : iso, timeZone).date;
/** "2026-10-09" → "10/9" */
export const mdOf = (ymd: string) => `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}`;

/** 날짜 단추 글자 — 10월 14일 (수) · 10月14日(水) · Wed, Oct 14. 달력 날짜 그대로 적는다(시간대 계산 없음 — UTC 정오로 고정). */
export function dayLabel(ymd: string, localeTag: string) {
  return new Intl.DateTimeFormat(localeTag, { day: "numeric", month: "long", timeZone: "UTC", weekday: "short" }).format(new Date(`${ymd}T12:00:00Z`));
}

/** 오늘 06:30 · 어제 06:30 · 10/7 06:30 */
export function relWhen(iso: string | Date, today: string, w: AutomationWhiteCopy, timeZone: string) {
  const day = zonedDayOf(iso, timeZone);
  const time = hhmmOf(iso, timeZone);
  if (day === today) return fill(w.todayAt, { time });
  if (day === ymdShift(today, -1)) return fill(w.yesterdayAt, { time });
  return fill(w.dateAt, { date: mdOf(day), time });
}
/** 앞으로의 시각 — 오늘이면 시각만, 내일 06:30, 10/17 06:30 */
export function aheadWhen(at: Date, today: string, w: AutomationWhiteCopy, timeZone: string) {
  const day = zonedDayOf(at, timeZone);
  const time = hhmmOf(at, timeZone);
  if (day === today) return time;
  if (day === ymdShift(today, 1)) return fill(w.tomorrowAt, { time });
  return fill(w.dateAt, { date: mdOf(day), time });
}

// 지금(분 단위) — 서버에선 null(시각에 기대는 표시는 붙은 뒤에만 그린다 · 하이드레이션 어긋남 방지).
function subscribeMinute(onChange: () => void) {
  const id = window.setInterval(onChange, 15_000);
  return () => window.clearInterval(id);
}
const minuteNow = () => Math.floor(Date.now() / 60_000);
const minuteServer = () => null;
export function useNowMinute(): number | null {
  return useSyncExternalStore<number | null>(subscribeMinute, minuteNow, minuteServer);
}
// 붙었나 — 서버와 브라우저의 Intl(ICU) 결과가 달라(「AM 7:00」 vs 「오전 7:00」) 날짜 · 시각 글자는 붙은 뒤에 Intl 로 바꾼다.
const noopSubscribe = () => () => {};
export function useHydrated(): boolean {
  return useSyncExternalStore(noopSubscribe, () => true, () => false);
}

export function statusClass(status: RunStatus) {
  return status === "sent" ? "is-ok" : status === "failed" ? "is-bad" : "is-warn";
}

export function errorTextOf(copy: AutomationCopy, code: string) {
  return (copy.errors as Record<string, string>)[code] ?? copy.errors.save_failed;
}

export function FoldyMark({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" height={size} viewBox="0 0 100 100" width={size}>
      <rect fill="#5B2BD6" height="17" rx="8.5" width="64" x="18" y="62" />
      <rect fill="#8A63F0" height="17" rx="8.5" width="50" x="25" y="43" />
      <rect fill="#B9A0FA" height="17" rx="8.5" width="36" x="32" y="24" />
    </svg>
  );
}

// ── 상태 줄 · 목록 줄 ─────────────────────────────────────────────────────

/** 위 상태 줄 첫 칸 — 예약 데이터가 얼마나 새것인가. */
export function gateLine(data: AutomationPageData, w: AutomationWhiteCopy): { cls: string; text: string } {
  return data.gate.ok
    ? { cls: "is-ok", text: fill(w.dataOk, { n: data.gate.ageMinutes ?? 0 }) }
    : data.gate.ageMinutes === null
      ? { cls: "is-warn", text: w.dataUnknown }
      : { cls: "is-bad", text: fill(w.dataStale, { h: Math.round((data.gate.ageMinutes ?? 0) / 60) }) };
}

/**
 * 「보내는 요일 + 시각」 한 줄 — 매일 06:30 / 월~금 06:30 / 월, 수, 금 06:30 / 보내는 요일 없음.
 * 요일 묶음 모양은 `weekdayLineOf`(순수) 한 곳이 정하고, 글자는 사전(`settings.weekdayShort` · `weekdayRange` · `weekdaySeparator`)에서 붙인다.
 * `confirm` 은 켜기 확인 문장 안에 들어가는 꼴(「매일 06:30 에」 / 「월~금 06:30 에」). 목록 · 상세 머리 · 확인 창(PC · 모바일)이 같은 함수를 쓴다.
 */
export function whenLineOf(weekdays: readonly number[], time: string, copy: AutomationCopy, mode: "line" | "confirm" = "line") {
  const line = weekdayLineOf(weekdays);
  if (line.kind === "none") return copy.whenNoDays;
  if (line.kind === "daily") return fill(mode === "confirm" ? copy.confirmWhenDaily : copy.whenDaily, { time });
  const labels = copy.settings.weekdayShort.split(",");
  const label = (day: number) => labels[AUTOMATION_WEEK.indexOf(day)] ?? String(day);
  const days =
    line.kind === "range"
      ? fill(copy.weekdayRange, { from: label(line.from), to: label(line.to) })
      : line.days.map(label).join(copy.weekdaySeparator);
  return fill(mode === "confirm" ? copy.confirmWhenDays : copy.whenDays, { days, time });
}

/** 목록 둘째 줄 — 매일 06:30 · 다음 내일 06:30 / 월~금 07:00 · 정정본 18:00까지. */
export function scheduleLineOf(item: AutomationJobView, copy: AutomationCopy, today: string, now: Date | null) {
  const w = copy.white;
  const base = whenLineOf(item.weekdays, item.sendTime, copy);
  if (!item.enabled) return base;
  if (item.jobKey === "cleaning_list" && item.settings.resend.enabled) {
    return `${base} · ${fill(w.correctionUntil, { time: item.settings.resend.until })}`;
  }
  const next = now ? nextScheduledSend(item, now) : null;
  return next ? `${base} · ${fill(w.nextAt, { at: relWhen(next, today, w, item.timeZone) })}` : base;
}

/** 목록 셋째 줄 — 마지막 결과. */
export function lastLineOf(item: AutomationJobView, copy: AutomationCopy, today: string): { text: string; status: RunStatus | null } {
  const w = copy.white;
  const last = item.runs[0];
  if (!last) return { status: null, text: copy.noRuns };
  return { status: last.status, text: relWhen(last.createdAt, today, w, item.timeZone) };
}

export const messageCountOf = (job: AutomationJobView, channelKeys: readonly string[]) => effectiveMessageCount(job.destinations, channelKeys);

/**
 * 받는 채널 이름 — `#채널` → 자리 이름(「일일 운영 리포트 채널」) → 「자동화 채널」. 저장 키(`DAILY_REPORT`)는 화면에 내지 않는다.
 * 규칙은 `integrations/display-rules.ts` 한 곳 — PC · 모바일의 설정 · 미리보기 · 이력이 같은 이름을 쓴다.
 */
export const receiverNameOf = (key: string, channels: AutomationPageData["channels"], copy: AutomationCopy) =>
  automationReceiverNameByKey(key, channels, { names: copy.settings.receiverNames, other: copy.settings.receiverOther });

/** 상세 머리 둘째 줄의 받는 채널 — 받는 채널 #ops-report (한국어) / 받는 채널 2곳 · 메시지 3통 / 받는 채널 없음. 연결된 채널만 센다(확인 창 숫자와 같은 기준). */
export function destLineOf(job: AutomationJobView, w: AutomationWhiteCopy, channelKeys: readonly string[], receiverName: (key: string) => string) {
  const sent = effectiveDestinations(job.destinations, channelKeys);
  return sent.length === 0
    ? w.destNone
    : sent.length === 1
      ? fill(w.destOne, {
          name: `${receiverName(sent[0].channelKey)} (${sent[0].locales.map((item) => LANG_LABEL[item]).join(" · ")})`,
        })
      : fill(w.destMany, { m: messageCountOf(job, channelKeys), n: sent.length });
}

// ── 오늘 발송 타임라인 ─────────────────────────────────────────────────────

export const MAX_PAST_POINTS = 6;
export const MAX_NEXT_POINTS = 3;

export type TodayPoint = { jobKey: AutomationJobKey; time: string; ts: number; status: RunStatus };

/** 오늘(회사 시간대) 실제 실행 기록 — 같은 자동화 · 같은 분은 한 점(받는 곳 · 언어마다 한 줄씩 쌓이므로). */
export function todayRunPoints(jobs: AutomationJobView[], today: string, timeZone: string) {
  const groups = new Map<string, { jobKey: AutomationJobKey; time: string; ts: number; statuses: RunStatus[] }>();
  let sent = 0;
  let failed = 0;
  for (const item of jobs) {
    for (const run of item.runs) {
      if (zonedDayOf(run.createdAt, timeZone) !== today) continue;
      if (run.status === "sent") sent += 1;
      if (run.status === "failed") failed += 1;
      const time = hhmmOf(run.createdAt, timeZone);
      const key = `${item.jobKey}|${time}`;
      const ts = new Date(run.createdAt).getTime();
      const group = groups.get(key) ?? { jobKey: item.jobKey, statuses: [], time, ts };
      group.statuses.push(run.status);
      group.ts = Math.min(group.ts, ts);
      groups.set(key, group);
    }
  }
  const points: TodayPoint[] = [...groups.values()]
    .sort((a, b) => a.ts - b.ts)
    .map((group) => ({
      jobKey: group.jobKey,
      status: (group.statuses.includes("sent") ? "sent" : group.statuses.includes("failed") ? "failed" : "skipped") as RunStatus,
      time: group.time,
      ts: group.ts,
    }));
  return { failed, points, sent };
}

/** 켜진 정시 발송의 다음 시각 — 가까운 순으로 몇 개. */
export function upcomingSends(jobs: AutomationJobView[], now: Date | null) {
  if (!now) return [];
  return jobs
    .map((item) => ({ at: nextScheduledSend(item, now), jobKey: item.jobKey }))
    .filter((item): item is { at: Date; jobKey: AutomationJobKey } => item.at !== null)
    .sort((a, b) => a.at.getTime() - b.at.getTime())
    .slice(0, MAX_NEXT_POINTS);
}

// ── 미리보기 ─────────────────────────────────────────────────────────────

/** 미리보기 처음 날짜 — 일일 리포트는 어제 몫, 나머지는 오늘. */
export const previewDefaultDate = (job: AutomationJobView, data: AutomationPageData) =>
  job.jobKey === "daily_report" ? data.yesterday : data.today;

/**
 * 이 날짜 몫을 이미 보냈나(정시 · 재시도 · 손 · 정정본 무엇이든 「보냄」 한 줄) · 지금 보내면 정정본인가.
 * 청소 명단은 이미 보냈으면 정정본으로(서버 `correction` — 담당자 탭의 정정본 보내기와 같은 길).
 */
export function previewSendState(job: AutomationJobView, date: string) {
  const sentRun = job.runs.find((run) => run.targetDate === date && run.status === "sent") ?? null;
  return { asCorrection: job.jobKey === "cleaning_list" && !!sentRun, sentRun };
}

/** 미리보기 아래 한 줄 — 오늘 06:30에 보냄 · 지금 보내면 *정정본*으로 나가요 / 아직 안 보냄 …. */
export function previewFootText(job: AutomationJobView, date: string, copy: AutomationCopy, today: string) {
  const w = copy.white;
  const { sentRun, asCorrection } = previewSendState(job, date);
  return sentRun ? `${fill(w.sentAt, { when: relWhen(sentRun.createdAt, today, w, job.timeZone) })} · ${asCorrection ? w.sendsCorrection : w.sendsAgain}` : w.notSent;
}

/** 미리보기 메시지 읽기 — 조건(자동화 · 날짜 · 언어)이 바뀌면 다시. 결과가 지금 조건의 것이 아니면 「만드는 중」. */
export function useAutomationPreview(
  jobKey: AutomationJobKey,
  date: string,
  lang: AutomationLocale,
  onError: (code: string) => void,
): { loading: boolean; text: string | null } {
  const [preview, setPreview] = useState<{ key: string; text: string | null } | null>(null);
  const requestKey = `${jobKey}|${date}|${lang}`;
  // effect 안에서 상태를 미리 비우지 않는다 — 키가 다르면 「만드는 중」으로 본다.
  const loading = preview?.key !== requestKey;

  useEffect(() => {
    let alive = true;
    // 네트워크 끊김 · 서버 오류로 던져도 「만드는 중」에 멈추지 않게 실패 결과로 받는다.
    actionResult(() => previewAutomationMessage({ date, jobKey, locale: lang }), "save_failed").then((result) => {
      if (!alive) return;
      setPreview({ key: requestKey, text: result.ok ? result.text : null });
      if (!result.ok) onError(result.error);
    });
    return () => {
      alive = false;
    };
  }, [date, jobKey, lang, onError, requestKey]);

  return { loading, text: loading ? null : (preview?.text ?? null) };
}

/** 미리보기 메시지 머리의 시각 — 보낸 시각, 아직이면 그날 발송 시각. */
export function previewStampAt(job: AutomationJobView, date: string, today: string, timezone: string): Date | null {
  const { sentRun } = previewSendState(job, date);
  return previewStamp(sentRun?.createdAt ?? null, job.sendTime, today, timezone);
}

// ── 여러 개 고르기(예약 채널 · 빼는 건물) ────────────────────────────────────

/**
 * 고른 것을 한 줄로 보여 주고, 누르면 체크 목록이 열리는 선택 칸(0-I ① — 칩 줄 대신). 모양은 `cls`(PC `atw-msel` · 모바일 `maf-msel`)가 정한다.
 */
export function MultiPick({
  ariaLabel,
  cls,
  disabled,
  emptyLabel,
  onToggle,
  options,
  selected,
}: {
  ariaLabel: string;
  cls: string;
  disabled?: boolean;
  emptyLabel: string;
  onToggle: (value: string) => void;
  options: Array<{ value: string; label: string }>;
  selected: readonly string[];
}) {
  const ref = useRef<HTMLDetailsElement | null>(null);
  useEffect(() => {
    const close = (event: PointerEvent) => {
      const el = ref.current;
      if (el?.open && event.target instanceof Node && !el.contains(event.target)) el.open = false;
    };
    document.addEventListener("pointerdown", close);
    return () => document.removeEventListener("pointerdown", close);
  }, []);
  const picked = options.filter((option) => selected.includes(option.value));
  const value = picked.length === 0 ? emptyLabel : picked.map((option) => option.label).join(" · ");
  return (
    <details aria-disabled={disabled || undefined} className={disabled ? `${cls} is-disabled` : cls} ref={ref}>
      {/* 이름표와 고른 값을 함께 읽게 한다 — aria-label 만 두면 고른 값이 가려진다. 막힌 칸은 열리지 않는다. */}
      <summary
        aria-disabled={disabled || undefined}
        aria-label={`${ariaLabel}: ${value}`}
        data-press="off"
        onClick={disabled ? (event) => event.preventDefault() : undefined}
        tabIndex={disabled ? -1 : undefined}
      >
        <span className={picked.length === 0 ? "is-empty" : undefined}>{value}</span>
        <ChevronDown aria-hidden size={16} strokeWidth={2} />
      </summary>
      <div aria-label={ariaLabel} className={`${cls}__menu`} role="group">
        {options.map((option) => (
          <label className={`${cls}__opt`} key={option.value}>
            <input checked={selected.includes(option.value)} disabled={disabled} onChange={() => onToggle(option.value)} type="checkbox" />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

// ── 실행 기록 ─────────────────────────────────────────────────────────────

export function runReasonText(reason: string | null, copy: AutomationCopy) {
  if (!reason) return "—";
  if (reason.startsWith("http_")) return fill(copy.history.reasons.http, { code: reason.slice(5) });
  return (copy.history.reasons as Record<string, string>)[reason] ?? reason;
}

export const runTriggerText = (trigger: string, copy: AutomationCopy) =>
  (copy.history.triggers as Record<string, string>)[trigger] ?? trigger;

/** 10/9 06:30 — 회사 시간대. */
export const runAtText = (iso: string, timeZone: string) => `${mdOf(zonedDayOf(iso, timeZone))} ${hhmmOf(iso, timeZone)}`;
