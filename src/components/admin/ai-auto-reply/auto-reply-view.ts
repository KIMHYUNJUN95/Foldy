import {
  AUTO_REPLY_COMPARE_FILTERS,
  AUTO_REPLY_DAYS,
  AUTO_REPLY_LIMITS,
  type AutoReplyBuilding,
  type AutoReplyBuildingInput,
  type AutoReplyChannel,
  type AutoReplyCompareFilter,
  type AutoReplyComparisonPage,
  type AutoReplyConditions,
  type AutoReplyDay,
  type AutoReplyDayHours,
  type AutoReplyMode,
  type AutoReplySchedule,
  type AutoReplyStage,
  type AutoReplyTopic,
  type AutoReplyView,
} from "@/lib/ai/auto-reply-types";
import { mergeBuildingConditions, qualityChecks, qualityPercents } from "@/lib/ai/auto-reply-model";
import type { AiAutoReplyCopy } from "@/lib/ai-auto-reply-i18n";
import type { Locale } from "@/lib/i18n";

/** 자동 응답 화면 전용 규칙(순수) — docs/product/51d. 서버 규칙은 `src/lib/ai/auto-reply-model.ts` 가 가진다. */

export const AUTO_REPLY_PATH = "/admin/ai-replies/auto";
export const AUTO_REPLY_TABS = ["topics", "buildings", "conditions"] as const;
export type AutoReplyTab = (typeof AUTO_REPLY_TABS)[number];

export function tabFromQuery(value: unknown): AutoReplyTab {
  return AUTO_REPLY_TABS.find((tab) => tab === value) ?? "topics";
}

/** 주제가 기본 보기 — 주소를 깨끗하게 두려고 `?view=` 를 뺀다. */
export function tabHref(tab: AutoReplyTab): string {
  return tab === "topics" ? AUTO_REPLY_PATH : `${AUTO_REPLY_PATH}?view=${tab}`;
}

/** 비교 보기 주소 — `?topic=wifi&show=same`. 다른 답이 기본이라 뺀다. 새로 고침 · 뒤로 가기에도 같은 곳이 열린다. */
export type CompareTarget = { topicKey: string; filter: AutoReplyCompareFilter };

export function compareFromQuery(topic: unknown, show: unknown): CompareTarget | null {
  if (typeof topic !== "string" || !topic) return null;
  return { topicKey: topic, filter: AUTO_REPLY_COMPARE_FILTERS.find((filter) => filter === show) ?? "different" };
}

export function compareHref({ topicKey, filter }: CompareTarget): string {
  return `${AUTO_REPLY_PATH}?topic=${encodeURIComponent(topicKey)}${filter === "different" ? "" : `&show=${filter}`}`;
}

/** 「비교 보기」의 id — 돌아왔을 때 초점이 갈 곳. */
export const compareLinkId = (topicKey: string): string => `ar-compare-${topicKey}`;

/** 볼 비교가 있나 — 비교했거나(점수에서 뺀 것도) 다시 물음이 셀 만큼 AI 가 보냈거나. */
export function hasComparisons(topic: Pick<AutoReplyTopic, "samples" | "excluded" | "reaskPct">): boolean {
  return topic.samples > 0 || topic.excluded > 0 || (topic.reaskPct ?? 0) > 0;
}

/** 머리글 한 줄 — 최근 90일 결과 + 자동 발송까지 남은 것 하나(횟수 › 같은 답 › 다시 물음). % 는 판정과 같은 내림. */
export function compareSummary(
  stats: NonNullable<AutoReplyComparisonPage["stats"]>,
  thresholds: AutoReplyView["thresholds"],
  copy: AiAutoReplyCopy["compare"],
): string {
  const { excluded } = stats;
  // 점수에서 뺀 답이 있으면 끝에 까닭과 함께 — 목록에 보이는 수와 점수의 수가 다른 이유다.
  const withExcluded = (base: string) =>
    excluded > 0 ? fill(copy.summary.join, { base: base.replace(/[.。]$/u, ""), need: fill(excluded === 1 ? copy.summary.excludedOne : copy.summary.excluded, { n: excluded }) }) : base;
  if (stats.samples === 0) return withExcluded(excluded > 0 ? copy.summary.noneCounted : copy.summary.none);
  const { samples: n, same: s } = stats;
  const base = fill(n === s && n > 1 ? copy.summary.all : copy.summary.some, { days: AUTO_REPLY_LIMITS.qualityDays, n, s, pct: qualityPercents(stats).matchPct ?? 0 });
  const checks = qualityChecks(stats, thresholds);
  const left = thresholds.minSamples - n;
  const need = !checks.enough
    ? fill(left === 1 ? copy.summary.needMoreOne : copy.summary.needMore, { n: left })
    : !checks.matchOk
      ? fill(copy.summary.needMatch, { pct: thresholds.minMatchPct })
      : !checks.reaskOk
        ? fill(copy.summary.needReask, { pct: thresholds.maxReaskPct })
        : null;
  return withExcluded(need ? fill(copy.summary.join, { base, need }) : base);
}

/** 「12월 24일」 · 「Dec 24」 — 회사 시간대 날짜. */
export function compareDate(iso: string, locale: Locale, timeZone: string): string {
  return new Intl.DateTimeFormat(locale, { timeZone, month: locale === "en" ? "short" : "long", day: "numeric" }).format(new Date(iso));
}

export function fill(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole));
}

// ── 주제 ─────────────────────────────────────────────────────────────────────

export type TopicGroups = { ready: AutoReplyTopic[]; preparing: AutoReplyTopic[]; noAnswer: AutoReplyTopic[]; staffOnly: AutoReplyTopic[] };

export function groupTopics(topics: readonly AutoReplyTopic[]): TopicGroups {
  const groups: TopicGroups = { ready: [], preparing: [], noAnswer: [], staffOnly: [] };
  for (const topic of topics) {
    if (topic.state === "ready") groups.ready.push(topic);
    else if (topic.state === "no_answer") groups.noAnswer.push(topic);
    else if (topic.state === "staff_only") groups.staffOnly.push(topic);
    else groups.preparing.push(topic);
  }
  return groups;
}

/** 머리글 숫자 — 지금 고객에게 자동으로 나가는 주제(확인 후 발송은 직원이 눌러야 나가서 세지 않는다). */
export function autoTopicCount(topics: readonly AutoReplyTopic[]): number {
  return topics.filter((topic) => topic.mode === "auto" && topic.state !== "staff_only").length;
}

/** 자동 발송 주제가 있어도 실제로는 아무것도 나가지 않는 이유. null = 나갈 수 있다. */
export type SendingBlock = "ai_off" | "no_building" | "no_target";

export function sendingBlock(view: Pick<AutoReplyView, "aiOn" | "buildings" | "conditions">): SendingBlock | null {
  if (!view.aiOn) return "ai_off";
  const on = view.buildings.filter((building) => building.enabled);
  if (on.length === 0) return "no_building";
  const sends = on.some(
    (building) => (building.channels ?? view.conditions.channels).length > 0 && (building.stages ?? view.conditions.stages).length > 0,
  );
  return sends ? null : "no_target";
}

/** 머리글 — 「자동으로 답하고 있어요」는 실제로 나갈 수 있을 때만 말한다. */
export function headTitle(view: Pick<AutoReplyView, "pausedAt" | "topics" | "aiOn" | "sendingOn" | "buildings" | "conditions">, copy: AiAutoReplyCopy["head"]): string {
  if (view.pausedAt) return copy.titlePaused;
  const block = sendingBlock(view);
  if (block === "ai_off") return copy.titleAiOff;
  const n = autoTopicCount(view.topics);
  if (n === 0) return copy.titleNone;
  if (!view.sendingOn) return copy.titleCompareOnly;
  if (block === "no_building") return copy.titleNoBuilding;
  if (block === "no_target") return copy.titleNoTarget;
  return fill(n === 1 ? copy.titleAutoOne : copy.titleAuto, { n });
}

/** 자동 발송을 고를 수 없는 이유. null = 고를 수 있다. */
export type AutoLock =
  | { kind: "collecting"; left: number }
  | { kind: "low_match"; pct: number }
  | { kind: "high_reask"; pct: number }
  | { kind: "no_answer" }
  | { kind: "staff_only" };

export function autoLock(topic: Pick<AutoReplyTopic, "state" | "samples">, thresholds: AutoReplyView["thresholds"]): AutoLock | null {
  switch (topic.state) {
    case "ready":
      return null;
    case "collecting":
      return { kind: "collecting", left: Math.max(1, thresholds.minSamples - topic.samples) };
    case "low_match":
      return { kind: "low_match", pct: thresholds.minMatchPct };
    case "high_reask":
      return { kind: "high_reask", pct: thresholds.maxReaskPct };
    default:
      return { kind: topic.state };
  }
}

export function autoLockText(lock: AutoLock, copy: AiAutoReplyCopy["topics"]): string {
  if (lock.kind === "collecting") return fill(lock.left === 1 ? copy.lockCollectingOne : copy.lockCollecting, { n: lock.left });
  if (lock.kind === "low_match") return fill(copy.lockLowMatch, { pct: lock.pct });
  if (lock.kind === "high_reask") return fill(copy.lockHighReask, { pct: lock.pct });
  return lock.kind === "no_answer" ? copy.noAnswerTitle : copy.staffTitle;
}

/** 준비 중 줄의 막대 — 실제 비교 횟수만(기준을 넘으면 꽉 찬다). */
export function compareProgress(samples: number, minSamples: number): { shown: number; total: number; pct: number } {
  const total = Math.max(1, minSamples);
  const shown = Math.min(Math.max(0, samples), total);
  return { shown, total, pct: Math.round((shown / total) * 100) };
}

/** 방식 메뉴 버튼의 id — 동의 창을 닫은 뒤 초점이 돌아갈 곳. */
export const modeButtonId = (topicKey: string): string => `ar-mode-${topicKey}`;

/**
 * 자동 발송이 멈춘 이유 한 줄 — 사람이 다시 켰으면(auto) 없다. 날짜는 회사 시간대로 오늘이면 「오늘」.
 * 숫자는 **지금** 최근 90일 값이라, 기준 안으로 돌아왔으면 「3%로 늘어」가 되지 않게 숫자 없는 문장을 쓴다.
 */
export function stoppedText(
  topic: Pick<AutoReplyTopic, "stopped" | "mode" | "matchPct" | "reaskPct">,
  { thresholds, timeZone, locale, now }: { thresholds: AutoReplyView["thresholds"]; timeZone: string; locale: string; now: Date },
  copy: AiAutoReplyCopy["topics"],
): string | null {
  const { stopped } = topic;
  if (!stopped || topic.mode === "auto") return null;
  const at = new Date(stopped.at);
  const dayKey = (date: Date) => new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
  const day =
    dayKey(at) === dayKey(now)
      ? copy.stoppedToday
      : fill(copy.stoppedDay, { date: new Intl.DateTimeFormat(locale, { timeZone, month: "long", day: "numeric" }).format(at) });
  if (stopped.reason === "low_match") {
    const over = topic.matchPct !== null && topic.matchPct < thresholds.minMatchPct;
    return over ? fill(copy.stoppedLow, { pct: 100 - (topic.matchPct ?? 0), day }) : fill(copy.stoppedLowNoPct, { day });
  }
  const over = topic.reaskPct !== null && topic.reaskPct > thresholds.maxReaskPct;
  return over ? fill(copy.stoppedReask, { pct: topic.reaskPct ?? 0, day }) : fill(copy.stoppedReaskNoPct, { day });
}

// ── 건물 ─────────────────────────────────────────────────────────────────────

/** 건물 표 · 패널에 나오는 주제 — 고객에게 나갈 수 있는 방식(확인 후 발송 · 자동 발송)만. */
export function buildingTopics(topics: readonly AutoReplyTopic[]): AutoReplyTopic[] {
  return topics.filter((topic) => (topic.mode === "confirm" || topic.mode === "auto") && topic.state !== "staff_only");
}

export type BuildingCell = "hidden" | "no_answer" | "on" | "excluded";

export function buildingCell(building: Pick<AutoReplyBuilding, "id" | "enabled" | "excludedTopics">, topic: Pick<AutoReplyTopic, "key" | "answeredBuildings">): BuildingCell {
  if (!building.enabled) return "hidden";
  if (topic.answeredBuildings !== "all" && !topic.answeredBuildings.includes(building.id)) return "no_answer";
  return building.excludedTopics.includes(topic.key) ? "excluded" : "on";
}

export function withTopic<T extends Pick<AutoReplyBuilding, "excludedTopics">>(building: T, topicKey: string, included: boolean): T {
  const rest = building.excludedTopics.filter((key) => key !== topicKey);
  return { ...building, excludedTopics: included ? rest : [...rest, topicKey] };
}

export function buildingInput(building: AutoReplyBuilding): AutoReplyBuildingInput {
  return {
    enabled: building.enabled,
    excludedTopics: building.excludedTopics,
    schedule: building.schedule,
    waitMinutes: building.waitMinutes,
    channels: building.channels,
    stages: building.stages,
  };
}

export function sameInput(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** 목록은 순서와 상관없이 같은 값으로 본다(뺀 주제 목록은 누른 순서대로 쌓인다). */
function sameValue(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return sameInput([...a].sort(), [...b].sort());
  return sameInput(a, b);
}

/** 바뀐 칸만 남긴다 — 서버에는 고친 칸만 보낸다. 빈 결과면 보낼 것이 없다. */
export function changedPatch<T extends object>(current: T, patch: Partial<T>): Partial<T> {
  const changed: Partial<T> = {};
  for (const key of Object.keys(patch) as Array<keyof T>) {
    if (patch[key] !== undefined && !sameValue(current[key], patch[key])) changed[key] = patch[key];
  }
  return changed;
}

export const isEmptyPatch = (patch: object): boolean => Object.keys(patch).length === 0;

/**
 * 건물 패널의 초안 — 사용자가 고친 칸만 든다. 주제는 누른 주제만(key → 넣음/뺌) 들어서,
 * 표에서 다른 주제나 스위치를 바꿔도 초안과 부딪히지 않는다.
 */
export type BuildingDraft = Partial<Omit<AutoReplyBuildingInput, "excludedTopics">> & { topics?: Record<string, boolean> };

/** 패널이 보여 줄 값 = 최신 서버 값 위에 초안을 얹은 것. */
export function draftedInput(saved: AutoReplyBuildingInput, draft: BuildingDraft): AutoReplyBuildingInput {
  const { topics, ...fields } = draft;
  let excludedTopics = saved.excludedTopics;
  for (const [key, included] of Object.entries(topics ?? {})) {
    if (excludedTopics.includes(key) === included) excludedTopics = withTopic({ excludedTopics }, key, included).excludedTopics;
  }
  return { ...saved, ...fields, excludedTopics };
}

/** 초안에서 실제로 달라진 칸만 — 저장할 patch. */
export function draftPatch(saved: AutoReplyBuildingInput, draft: BuildingDraft): Partial<AutoReplyBuildingInput> {
  const { topics, ...fields } = draft;
  const patch: Partial<AutoReplyBuildingInput> = { ...fields };
  if (topics) patch.excludedTopics = draftedInput(saved, { topics }).excludedTopics;
  return changedPatch(saved, patch);
}

/** 고른 순서가 아니라 정해진 순서로 — 같은 선택이 늘 같은 값이 되게. */
export function toggleIn<T extends string>(all: readonly T[], current: readonly T[], value: T, on: boolean): T[] {
  return all.filter((item) => (item === value ? on : current.includes(item)));
}

/** 이름을 한 줄로 잇는다 — 사이 글자는 언어마다 달라 사전(`format.list`)이 가진다. */
export function joinList(items: readonly string[], format: AiAutoReplyCopy["format"]): string {
  return items.reduce((a, b) => fill(format.list, { a, b }));
}

export function listText<T extends string>(all: readonly T[], picked: readonly T[], names: Record<T, string>, copy: AiAutoReplyCopy): string {
  const shown = all.filter((item) => picked.includes(item)).map((item) => names[item]);
  return shown.length > 0 ? joinList(shown, copy.format) : copy.panel.none;
}

export const channelText = (all: readonly AutoReplyChannel[], picked: readonly AutoReplyChannel[], copy: AiAutoReplyCopy) =>
  listText(all, picked, copy.channels, copy);
export const stageText = (all: readonly AutoReplyStage[], picked: readonly AutoReplyStage[], copy: AiAutoReplyCopy) =>
  listText(all, picked, copy.stages, copy);

// ── 시간 ─────────────────────────────────────────────────────────────────────

/** 「시간 정하기」를 처음 고를 때 넣는 값 — 「밤에만」 시작 선택과 같은 시간. */
export const DEFAULT_RANGE: AutoReplyDayHours = { kind: "range", from: "20:00", to: "08:00" };

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function weeklyDays(schedule: AutoReplySchedule): Record<AutoReplyDay, AutoReplyDayHours> {
  if (schedule.mode === "weekly") return schedule.days;
  return Object.fromEntries(AUTO_REPLY_DAYS.map((day) => [day, { kind: "all" }])) as Record<AutoReplyDay, AutoReplyDayHours>;
}

export function withDay(schedule: AutoReplySchedule, day: AutoReplyDay, hours: AutoReplyDayHours): AutoReplySchedule {
  return { mode: "weekly", days: { ...weeklyDays(schedule), [day]: hours } };
}

/** 모든 요일을 월요일과 같게 — 요일마다 고치는 수고를 던다. */
export function allLikeMonday(schedule: AutoReplySchedule): AutoReplySchedule {
  const { mon } = weeklyDays(schedule);
  return { mode: "weekly", days: { mon, tue: mon, wed: mon, thu: mon, fri: mon, sat: mon, sun: mon } };
}

/** 저장을 막는 문제 — 시작과 끝이 같으면 「하루 종일」인지 「0분」인지 알 수 없다. */
export function scheduleProblem(schedule: AutoReplySchedule): "same" | "invalid" | null {
  if (schedule.mode === "always") return null;
  for (const day of AUTO_REPLY_DAYS) {
    const hours = schedule.days[day];
    if (!hours) return "invalid";
    if (hours.kind !== "range") continue;
    if (!TIME_RE.test(hours.from) || !TIME_RE.test(hours.to)) return "invalid";
    if (hours.from === hours.to) return "same";
  }
  return null;
}

export const crossesMidnight = (hours: AutoReplyDayHours): boolean => hours.kind === "range" && hours.from > hours.to;

export function dayHoursText(hours: AutoReplyDayHours, copy: AiAutoReplyCopy["schedule"]): string {
  if (hours.kind === "all") return copy.allDay;
  if (hours.kind === "off") return copy.off;
  return fill(copy.rangeText, { from: hours.from, to: hours.to });
}

/** 표 · 버튼에 쓰는 한 줄 요약 — 요일이 모두 같으면 그 값, 아니면 「요일마다 다름」. */
export function scheduleText(schedule: AutoReplySchedule, copy: AiAutoReplyCopy["schedule"]): string {
  if (schedule.mode === "always") return copy.always;
  const texts = AUTO_REPLY_DAYS.map((day) => dayHoursText(schedule.days[day] ?? { kind: "all" }, copy));
  return texts.every((text) => text === texts[0]) ? texts[0] : copy.mixed;
}

/** 회사 시간대의 읽는 이름(「일본 표준시」). 못 만들면 시간대 값 그대로. */
export function timezoneName(timeZone: string, locale: string): string {
  try {
    const part = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "long" }).formatToParts(new Date(0)).find((p) => p.type === "timeZoneName");
    return part?.value || timeZone;
  } catch {
    return timeZone;
  }
}

// ── 기다리는 시간 ────────────────────────────────────────────────────────────

const WAIT_CHOICES = [0, 5, 10, 15, 30, 60, 120, AUTO_REPLY_LIMITS.waitMinutesMax];

/** 고를 수 있는 값 + 지금 값(목록에 없는 값으로 저장돼 있어도 사라지지 않게). */
export function waitChoices(current: number | null): number[] {
  const all = new Set(WAIT_CHOICES);
  if (current !== null && current >= 0 && current <= AUTO_REPLY_LIMITS.waitMinutesMax) all.add(current);
  return [...all].sort((a, b) => a - b);
}

export function waitText(minutes: number, copy: AiAutoReplyCopy["wait"]): string {
  if (minutes <= 0) return copy.none;
  if (minutes % 60 === 0) return fill(copy.hours, { n: minutes / 60 });
  return fill(copy.minutes, { n: minutes });
}

/** 동의 창의 「보내는 때」 — 회사가 정한 기다리는 시간을 문장으로. */
export function waitSentence(minutes: number, copy: AiAutoReplyCopy["consent"]): string {
  if (minutes <= 0) return copy.whenNow;
  const whole = minutes % 60 === 0;
  const n = whole ? minutes / 60 : minutes;
  const unit = whole ? (n === 1 ? copy.hoursOne : copy.hours) : n === 1 ? copy.minutesOne : copy.minutes;
  return fill(copy.whenWait, { time: fill(unit, { n }) });
}

/** 켜진 건물 중 회사와 다른 시간을 기다리는 곳이 있나 — 실제로 보내는 쪽과 같은 함수로 합친다. */
export function hasOwnWait(view: Pick<AutoReplyView, "buildings" | "conditions">): boolean {
  return view.buildings.some((building) => {
    const merged = mergeBuildingConditions(view.conditions, building);
    return merged.enabled && merged.waitMinutes !== view.conditions.waitMinutes;
  });
}

// ── 넘길 단어 ────────────────────────────────────────────────────────────────

export type AddWordResult = { ok: true; words: string[] } | { ok: false; reason: "empty" | "duplicate" | "full" };

export function addHandoffWord(words: readonly string[], raw: string): AddWordResult {
  const word = raw.trim().replace(/\s+/g, " ").slice(0, AUTO_REPLY_LIMITS.handoffWordLength);
  if (!word) return { ok: false, reason: "empty" };
  const key = word.toLocaleLowerCase();
  if (words.some((w) => w.toLocaleLowerCase() === key)) return { ok: false, reason: "duplicate" };
  if (words.length >= AUTO_REPLY_LIMITS.handoffWords) return { ok: false, reason: "full" };
  return { ok: true, words: [...words, word] };
}

/** 한글 · 일본어 조합을 끝내는 Enter 는 단어를 넣지 않는다(Safari 는 isComposing 대신 keyCode 229). */
export function isComposingKey(event: { nativeEvent: { isComposing?: boolean; keyCode?: number } }): boolean {
  return Boolean(event.nativeEvent.isComposing) || event.nativeEvent.keyCode === 229;
}

// ── 낙관적 표시 ──────────────────────────────────────────────────────────────

export const withTopicMode = (view: AutoReplyView, topicKey: string, mode: AutoReplyMode): AutoReplyView => ({
  ...view,
  topics: view.topics.map((topic) => (topic.key === topicKey ? { ...topic, mode } : topic)),
});

/** 사람이 방식을 다시 정하면 멈춘 기록은 끝난다 — 서버도 같이 지운다. */
export const withoutStopped = (view: AutoReplyView, topicKey: string): AutoReplyView => ({
  ...view,
  topics: view.topics.map((topic) => (topic.key === topicKey ? { ...topic, stopped: null } : topic)),
});

export const withBuilding = (view: AutoReplyView, buildingId: string, patch: Partial<AutoReplyBuildingInput>): AutoReplyView => ({
  ...view,
  buildings: view.buildings.map((building) => (building.id === buildingId ? { ...building, ...patch } : building)),
});

export const withConditions = (view: AutoReplyView, patch: Partial<AutoReplyConditions>): AutoReplyView => ({
  ...view,
  conditions: { ...view.conditions, ...patch },
});

/** 항상 직원으로 돌린 주제 — 다시 받기 전에도(못 받아도) 저장된 값대로 보이게. 푸는 쪽은 원래 상태를 서버만 안다. */
export const withStaffOnly = (view: AutoReplyView, topicKey: string): AutoReplyView => ({
  ...view,
  topics: view.topics.map((topic) => (topic.key === topicKey ? { ...topic, state: "staff_only", companyRule: true } : topic)),
});

// ── 저장 줄 세우기 ───────────────────────────────────────────────────────────

export type SaveJob<R> = {
  send: () => Promise<R>;
  /** `result` null = 요청이 던졌다. `last` false = 같은 칸의 더 새 저장이 기다리고 있다(화면을 건드리지 않는다). */
  settle: (result: R | null, last: boolean) => void;
  /** 줄 서 있던 같은 칸의 저장을 밀어내지 않고 합친다(patch 저장). 없으면 새 저장이 줄 선 저장을 대신한다. */
  join?: (waiting: SaveJob<R>) => SaveJob<R>;
};

export type PatchJob<P, R> = SaveJob<R> & { patch: P; after: ReadonlyArray<(ok: boolean) => void> };

/**
 * 바뀐 칸만 보내는 저장 — 줄 서 있는 patch 는 덮지 않고 합쳐서(나중 값이 이김) 한 번에 보낸다.
 * `settle` 은 합친 patch 로 한 번, `after` 는 저장을 부탁한 곳마다 한 번씩 불린다(말없이 버려지는 저장이 없다).
 */
export function patchJob<P extends object, R>(
  patch: P,
  after: ReadonlyArray<(ok: boolean) => void>,
  io: { send: (patch: P) => Promise<R>; settle: (patch: P, result: R | null, last: boolean) => boolean },
): PatchJob<P, R> {
  return {
    patch,
    after,
    send: () => io.send(patch),
    settle(result, last) {
      const ok = io.settle(patch, result, last);
      for (const done of after) done(ok);
    },
    join(waiting) {
      const older = waiting as PatchJob<P, R>;
      return patchJob({ ...older.patch, ...patch }, [...older.after, ...after], io);
    },
  };
}

/**
 * 같은 칸(key)의 저장을 한 줄로 세운다 — 보내는 중에 또 바꾸면 가장 새 값 하나만 남겨 이어서 보낸다.
 * 응답이 겹치지 않으니 늦게 온 옛 응답이 새 값을 덮을 수 없고, 서버에 남는 값도 마지막에 고른 값이다.
 */
export function createLatestSaver() {
  const busy = new Set<string>();
  const waiting = new Map<string, SaveJob<unknown>>();

  async function run(key: string, job: SaveJob<unknown>): Promise<void> {
    let result: unknown = null;
    try {
      result = await job.send();
    } catch {
      result = null;
    }
    const next = waiting.get(key);
    waiting.delete(key);
    if (!next) busy.delete(key);
    job.settle(result, !next);
    if (next) await run(key, next);
  }

  return {
    save<R>(key: string, job: SaveJob<R>): void {
      if (busy.has(key)) {
        const older = waiting.get(key);
        if (older && job.join) {
          waiting.set(key, job.join(older as SaveJob<R>) as SaveJob<unknown>);
          return;
        }
        // 밀려난 저장도 끝은 알려 준다(패널이 「저장하는 중」에 멈추지 않게).
        older?.settle(null, false);
        waiting.set(key, job as SaveJob<unknown>);
        return;
      }
      busy.add(key);
      void run(key, job as SaveJob<unknown>);
    },
    idle: (): boolean => busy.size === 0,
  };
}

export type LatestSaver = ReturnType<typeof createLatestSaver>;
