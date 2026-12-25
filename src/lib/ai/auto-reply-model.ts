/**
 * AI 자동 응답(묶음 G) 순수 규칙 — docs/product/51d-ai-auto-reply.md §3 · §4.
 * 서버 · 클라이언트 모두 import 한다(DB · 세션을 읽지 않는다). 글 원문을 남기지 않는다.
 */

import type { Capability } from "@/config/capabilities";
import {
  AUTO_REPLY_CHANNELS,
  AUTO_REPLY_DAYS,
  AUTO_REPLY_LIMITS,
  AUTO_REPLY_MODES,
  AUTO_REPLY_PRESETS,
  AUTO_REPLY_STAGES,
  type AutoReplyBuilding,
  type AutoReplyBuildingInput,
  type AutoReplyChannel,
  type AutoReplyConditions,
  type AutoReplyDay,
  type AutoReplyDayHours,
  type AutoReplyMode,
  type AutoReplyPreset,
  type AutoReplySchedule,
  type AutoReplyStage,
  type AutoReplyTopicState,
} from "@/lib/ai/auto-reply-types";
import { zonedClock } from "@/lib/zoned-date";

// ── 권한 ────────────────────────────────────────────────────────

/** 보기 · 설정 · 「모두 멈추기」(답장하는 사람도) · 다시 켜기(관리만) — 51d §1-11. 지원 보기(운영자)는 읽기만. */
export const AUTO_REPLY_ACTION_CAPABILITY = {
  read: "guest_messages.view",
  manage: "guest_messages.manage",
  pause: "guest_messages.reply",
  /** 답 하나 보내기 · 취소(G-2). */
  reply: "guest_messages.reply",
  resume: "guest_messages.manage",
} as const satisfies Record<string, Capability>;
export type AutoReplyAction = keyof typeof AUTO_REPLY_ACTION_CAPABILITY;

export function canDoAutoReplyAction(action: AutoReplyAction, capabilities: readonly string[], supportMode: unknown): boolean {
  if (action !== "read" && supportMode) return false;
  return capabilities.includes(AUTO_REPLY_ACTION_CAPABILITY.read) && capabilities.includes(AUTO_REPLY_ACTION_CAPABILITY[action]);
}

// ── 제품 기본값 · 기준 ──────────────────────────────────────────

/** 회사는 이 기준보다 더 엄하게만 정할 수 있다(51d §1-4). DB check 와 같은 값. */
export const AUTO_REPLY_THRESHOLD_FLOOR = { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 } as const;
export type AutoReplyThresholds = { minSamples: number; minMatchPct: number; maxReaskPct: number };

export const AUTO_REPLY_DEFAULT_SCHEDULE: AutoReplySchedule = { mode: "always" };

/** 설정 줄이 없는 회사(첫날)도 이 값으로 보인다 — DB 기본값과 같다. */
export const AUTO_REPLY_DEFAULT_CONDITIONS: AutoReplyConditions = {
  schedule: AUTO_REPLY_DEFAULT_SCHEDULE,
  waitMinutes: 15,
  channels: ["airbnb", "booking"],
  stages: ["before_checkin", "staying"],
};

/**
 * 제품이 정한 「항상 직원」 주제 — 회사가 풀 수 없다(51 §3-1 금지 목록과 겹치는 기본 주제: 취소 · 환불, 그날 사정에 달린 요청).
 * 짐은 여기 없다 — 정해진 보관 규칙을 묻는 글만 답하고 나머지는 판정이 넘긴다(`isGeneralLuggageQuestion`, 2026-12-25).
 * 회사가 정하는 것은 `knowledge_topics_custom.never_auto`.
 */
export const AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS: readonly string[] = ["cancellation", "early_checkin", "late_checkout"];

export function isProductStaffOnlyTopic(topicKey: string): boolean {
  return AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS.includes(topicKey);
}

// ── 고르는 값 검사 ──────────────────────────────────────────────

export const TOPIC_KEY = /^[a-z0-9_.]{2,64}$/;

export function isAutoReplyMode(value: unknown): value is AutoReplyMode {
  return typeof value === "string" && (AUTO_REPLY_MODES as readonly string[]).includes(value);
}

export function isAutoReplyPreset(value: unknown): value is AutoReplyPreset {
  return typeof value === "string" && (AUTO_REPLY_PRESETS as readonly string[]).includes(value);
}

/** 목록 값(채널 · 단계)을 정해진 순서 · 겹침 없이. 모르는 값 · 배열 아님 = null(잘못된 입력). 빈 목록은 받는다(= 어디에도 자동 응답하지 않음). */
function pickKnown<T extends string>(value: unknown, known: readonly T[]): T[] | null {
  if (!Array.isArray(value)) return null;
  if (value.some((item) => typeof item !== "string" || !(known as readonly string[]).includes(item))) return null;
  return known.filter((item) => value.includes(item));
}

export function normalizeChannels(value: unknown): AutoReplyChannel[] | null {
  return pickKnown(value, AUTO_REPLY_CHANNELS);
}

export function normalizeStages(value: unknown): AutoReplyStage[] | null {
  return pickKnown(value, AUTO_REPLY_STAGES);
}

export function isValidWaitMinutes(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= AUTO_REPLY_LIMITS.waitMinutesMax;
}

// ── 시간표 ──────────────────────────────────────────────────────

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function minutesOf(hhmm: string): number {
  return Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseDayHours(value: unknown): AutoReplyDayHours | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (value.kind === "all" || value.kind === "off") return keys.length === 1 ? { kind: value.kind } : null;
  if (value.kind !== "range" || keys.length !== 3) return null;
  const { from, to } = value;
  if (typeof from !== "string" || typeof to !== "string" || !HHMM.test(from) || !HHMM.test(to) || from === to) return null;
  return { kind: "range", from, to };
}

/**
 * 저장된 값 · 화면 입력 → 시간표. 꼴이 틀리면 null.
 * `{}` = 항상(예전 줄). 요일 7개가 모두 있어야 하고, `from = to` 는 받지 않는다(종일은 `all`). DB 의 `ai_auto_schedule_ok` 와 같은 규칙.
 */
export function parseSchedule(value: unknown): AutoReplySchedule | null {
  if (!isRecord(value)) return null;
  const keys = Object.keys(value);
  if (keys.length === 0) return { mode: "always" };
  if (value.mode === "always") return keys.length === 1 ? { mode: "always" } : null;
  if (value.mode !== "weekly" || keys.length !== 2 || !isRecord(value.days)) return null;
  if (Object.keys(value.days).length !== AUTO_REPLY_DAYS.length) return null;
  const days = {} as Record<AutoReplyDay, AutoReplyDayHours>;
  for (const day of AUTO_REPLY_DAYS) {
    const hours = parseDayHours(value.days[day]);
    if (!hours) return null;
    days[day] = hours;
  }
  return { mode: "weekly", days };
}

/** 설정 화면용 — 줄이 없거나 꼴이 틀린 값은 제품 기본(항상)으로 보인다. 저장은 DB check 가 꼴을 지킨다. */
export function scheduleOrDefault(value: unknown): AutoReplySchedule {
  return parseSchedule(value) ?? AUTO_REPLY_DEFAULT_SCHEDULE;
}

/** ISO 요일(1 = 월 … 7 = 일) → 요일 키. */
function dayKey(weekday: number): AutoReplyDay {
  return AUTO_REPLY_DAYS[(weekday + 6) % 7];
}

/**
 * 지금 자동 응답 시간인가 — 회사 시간대 벽시계 기준.
 * 자정을 넘는 구간(`from > to`, 예 20:00~08:00)은 **시작한 요일**의 것이다: 월요일 20:00~08:00 은 화요일 08:00 전까지 열려 있다.
 * 끝 시각은 포함하지 않는다(08:00 정각은 닫힘).
 */
export function isScheduleOpen(schedule: AutoReplySchedule, now: Date | number, timezone: string): boolean {
  if (schedule.mode === "always") return true;
  const clock = zonedClock(now, timezone);
  const today = schedule.days[dayKey(clock.weekday)];
  if (today.kind === "all") return true;
  if (today.kind === "range") {
    const from = minutesOf(today.from);
    const to = minutesOf(today.to);
    if (from < to ? clock.minutes >= from && clock.minutes < to : clock.minutes >= from) return true;
  }
  // 어제 시작해 오늘 아침까지 이어지는 구간.
  const yesterday = schedule.days[dayKey(clock.weekday === 1 ? 7 : clock.weekday - 1)];
  if (yesterday.kind === "range") {
    const from = minutesOf(yesterday.from);
    const to = minutesOf(yesterday.to);
    if (from > to && clock.minutes < to) return true;
  }
  return false;
}

// ── 시작 고르기 3개 ─────────────────────────────────────────────

const everyDay = (hours: AutoReplyDayHours): AutoReplySchedule => ({
  mode: "weekly",
  days: Object.fromEntries(AUTO_REPLY_DAYS.map((day) => [day, hours])) as Record<AutoReplyDay, AutoReplyDayHours>,
});

/**
 * 시작할 때 고르는 값(51d §1-2). 채널 · 단계 등 나머지는 기본값 그대로.
 *   late   직원 답변이 늦을 때 — 항상 · 15분 기다림
 *   night  밤에만 — 매일 20:00~08:00 · 바로
 *   always 항상 — 항상 · 바로
 */
export const AUTO_REPLY_PRESET_VALUES: Record<AutoReplyPreset, { schedule: AutoReplySchedule; waitMinutes: number }> = {
  late: { schedule: { mode: "always" }, waitMinutes: 15 },
  night: { schedule: everyDay({ kind: "range", from: "20:00", to: "08:00" }), waitMinutes: 0 },
  always: { schedule: { mode: "always" }, waitMinutes: 0 },
};

// ── 예약 단계 ───────────────────────────────────────────────────

/**
 * 이 대화가 지금 어느 단계인가 — 날짜는 그 숙소 달력의 날짜 키(YYYY-MM-DD), `today` 는 회사 시간대 오늘.
 * 확정 예약이 아니거나 체크인 날짜를 모르면 예약 전 문의. 체크인 당일부터 체크아웃 당일까지 숙박 중(체크아웃 날짜를 모르면 계속 숙박 중).
 */
export function resolveStage(input: { confirmed: boolean; checkInDate: string | null; checkOutDate: string | null; today: string }): AutoReplyStage {
  if (!input.confirmed || !input.checkInDate) return "inquiry";
  if (input.today < input.checkInDate) return "before_checkin";
  if (input.checkOutDate && input.today > input.checkOutDate) return "after_checkout";
  return "staying";
}

// ── 회사 기본 + 건물 설정 ───────────────────────────────────────

export type AutoReplyBuildingRow = {
  enabled: boolean;
  excludedTopics: readonly string[];
  schedule: AutoReplySchedule | null;
  waitMinutes: number | null;
  channels: readonly AutoReplyChannel[] | null;
  stages: readonly AutoReplyStage[] | null;
};

export type EffectiveAutoReply = AutoReplyConditions & { enabled: boolean; excludedTopics: string[] };

/** 건물 설정에서 비운 칸(null)은 회사 기본을 쓴다. 줄이 없는 건물(null) = 꺼짐(새 건물 규칙). 빈 목록은 「비움」이 아니라 「없음」이다. */
export function mergeBuildingConditions(org: AutoReplyConditions, building: AutoReplyBuildingRow | null): EffectiveAutoReply {
  return {
    enabled: building?.enabled === true,
    excludedTopics: [...(building?.excludedTopics ?? [])],
    schedule: building?.schedule ?? org.schedule,
    waitMinutes: building?.waitMinutes ?? org.waitMinutes,
    channels: [...(building?.channels ?? org.channels)],
    stages: [...(building?.stages ?? org.stages)],
  };
}

const BUILDING_FIELDS: readonly (keyof AutoReplyBuildingInput)[] = ["enabled", "excludedTopics", "schedule", "waitMinutes", "channels", "stages"];
const CONDITION_FIELDS: readonly (keyof AutoReplyConditions)[] = ["schedule", "waitMinutes", "channels", "stages"];

/** 바뀐 칸만 받는 저장의 공통 문 — 객체가 아님 · 빈 저장 · 모르는 칸 · `undefined` 값은 받지 않는다. */
function patchKeys<K extends string>(input: unknown, known: readonly K[]): { record: Record<string, unknown>; has: (key: K) => boolean } | null {
  if (!isRecord(input)) return null;
  const keys = Object.keys(input);
  if (keys.length === 0 || keys.some((key) => !(known as readonly string[]).includes(key) || input[key] === undefined)) return null;
  return { record: input, has: (key) => Object.hasOwn(input, key) };
}

/**
 * 화면에서 온 건물 설정(바뀐 칸만) 다듬기 — 보낸 칸만 돌려준다. 잘못된 값이 하나라도 있으면 null.
 * 뺀 주제는 겹침 없이, 키 꼴만 본다(있는 주제인지는 서버가 본다). `null` = 회사 기본으로 비움(시간 · 기다림 · 채널 · 단계만).
 */
export function normalizeBuildingPatch(input: unknown): Partial<AutoReplyBuildingInput> | null {
  const patch = patchKeys(input, BUILDING_FIELDS);
  if (!patch) return null;
  const { record, has } = patch;
  const out: Partial<AutoReplyBuildingInput> = {};
  if (has("enabled")) {
    if (typeof record.enabled !== "boolean") return null;
    out.enabled = record.enabled;
  }
  if (has("excludedTopics")) {
    const topics = record.excludedTopics;
    if (!Array.isArray(topics) || topics.length > 200 || topics.some((key) => typeof key !== "string" || !TOPIC_KEY.test(key))) return null;
    out.excludedTopics = [...new Set(topics as string[])];
  }
  if (has("schedule")) {
    const schedule = record.schedule === null ? null : parseSchedule(record.schedule);
    if (record.schedule !== null && !schedule) return null;
    out.schedule = schedule;
  }
  if (has("waitMinutes")) {
    if (record.waitMinutes !== null && !isValidWaitMinutes(record.waitMinutes)) return null;
    out.waitMinutes = record.waitMinutes as number | null;
  }
  if (has("channels")) {
    const channels = record.channels === null ? null : normalizeChannels(record.channels);
    if (record.channels !== null && !channels) return null;
    out.channels = channels;
  }
  if (has("stages")) {
    const stages = record.stages === null ? null : normalizeStages(record.stages);
    if (record.stages !== null && !stages) return null;
    out.stages = stages;
  }
  return out;
}

/** 회사 조건(바뀐 칸만) 다듬기 — 보낸 칸만 돌려준다. 회사 조건에는 「비움」(null)이 없다. */
export function normalizeConditionsPatch(input: unknown): Partial<AutoReplyConditions> | null {
  const patch = patchKeys(input, CONDITION_FIELDS);
  if (!patch) return null;
  const { record, has } = patch;
  const out: Partial<AutoReplyConditions> = {};
  if (has("schedule")) {
    const schedule = parseSchedule(record.schedule);
    if (!schedule) return null;
    out.schedule = schedule;
  }
  if (has("waitMinutes")) {
    if (!isValidWaitMinutes(record.waitMinutes)) return null;
    out.waitMinutes = record.waitMinutes;
  }
  if (has("channels")) {
    const channels = normalizeChannels(record.channels);
    if (!channels) return null;
    out.channels = channels;
  }
  if (has("stages")) {
    const stages = normalizeStages(record.stages);
    if (!stages) return null;
    out.stages = stages;
  }
  return out;
}

/** 저장된 건물 줄 → 화면 값. 꼴이 틀린 저장 값은 「회사 기본」으로 읽는다. */
export function buildingViewOf(
  id: string,
  name: string,
  row: { enabled: boolean; excluded_topics: string[]; schedule: unknown; wait_minutes: number | null; channels: string[] | null; stages: string[] | null } | null,
): AutoReplyBuilding {
  return {
    id,
    name,
    enabled: row?.enabled === true,
    excludedTopics: row?.excluded_topics ?? [],
    schedule: row?.schedule == null ? null : parseSchedule(row.schedule),
    waitMinutes: row?.wait_minutes ?? null,
    channels: row?.channels == null ? null : normalizeChannels(row.channels),
    stages: row?.stages == null ? null : normalizeStages(row.stages),
  };
}

// ── 넘길 단어 ───────────────────────────────────────────────────

const foldSpaces = (value: string) => value.normalize("NFC").replace(/\s+/g, " ").trim();
/** 맞출 때의 꼴 — 전각/반각 · 대소문자 · 공백 차이를 없앤다. */
const matchForm = (value: string) => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/**
 * 화면에서 온 넘길 단어 다듬기 — 앞뒤 공백 · 겹친 공백 정리, 빈 값 버림, 같은 단어(대소문자 · 전각 무시)는 처음 것만.
 * 배열이 아님 · 글자가 아닌 값 · 40자 넘는 단어 · 50개 초과 = null(잘못된 입력 — 조용히 자르지 않는다).
 */
export function normalizeHandoffWords(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const words: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    const word = foldSpaces(item);
    if (!word) continue;
    if ([...word].length > AUTO_REPLY_LIMITS.handoffWordLength) return null;
    const key = matchForm(word);
    if (seen.has(key)) continue;
    seen.add(key);
    words.push(word);
  }
  return words.length > AUTO_REPLY_LIMITS.handoffWords ? null : words;
}

/** 고객 글에 들어 있는 넘길 단어(등록한 꼴 그대로). 부분 일치 — 하나라도 있으면 바로 직원에게(51d §1-8). */
export function matchHandoffWords(text: string, words: readonly string[]): string[] {
  const haystack = matchForm(text);
  if (!haystack) return [];
  return words.filter((word) => {
    const needle = matchForm(word);
    return needle.length > 0 && haystack.includes(needle);
  });
}

// ── 주제 상태 ───────────────────────────────────────────────────

/** samples = 직원 답과 비교한 횟수, same = 그중 같음, reask = 다시 물은 횟수, answered = 답한 횟수(다시 물음의 분모 — AI 가 보낸 답도 센다. 없으면 samples). */
export type TopicQuality = { samples: number; same: number; reask: number; answered?: number };

const answeredOf = (quality: TopicQuality): number => Math.max(quality.answered ?? quality.samples, quality.samples);

/**
 * **켤 때** 기준을 넘는지 — DB 함수 `ai_auto_set_topic_mode` 와 **같은 정수 계산**(반올림한 % 로 판정하지 않는다).
 * 같음 = same/samples ≥ minMatchPct%, 다시 물음 = reask/answered ≤ maxReaskPct%.
 */
export function qualityChecks(quality: TopicQuality, thresholds: AutoReplyThresholds): { enough: boolean; matchOk: boolean; reaskOk: boolean } {
  return {
    enough: quality.samples >= thresholds.minSamples,
    matchOk: quality.same * 100 >= thresholds.minMatchPct * quality.samples,
    reaskOk: quality.reask * 100 <= thresholds.maxReaskPct * answeredOf(quality),
  };
}

/** 내릴 때 숫자를 믿으려면 최근 이만큼은 있어야 한다(51d §5-3). */
export const AUTO_REPLY_DEMOTE_MIN = 10;

/**
 * **이미 켠 주제를 내릴** 이유(51d §5-3) — 판정(`auto_quality_low`) · 화면(`effectiveTopicMode`) · 하루 한 번 내리기가 모두 이 함수를 쓴다.
 * 비교 횟수가 줄었다는 이유로는 내리지 않는다(자동 발송을 켜면 직원 답이 줄어 비교도 준다).
 * 비교가 10번 이상인데 같음이 기준 아래 = low_match, 답이 10번 이상인데 다시 물음이 기준 위 = high_reask.
 */
export function qualityDemotes(quality: TopicQuality, thresholds: AutoReplyThresholds): "low_match" | "high_reask" | null {
  if (quality.samples >= AUTO_REPLY_DEMOTE_MIN && quality.same * 100 < thresholds.minMatchPct * quality.samples) return "low_match";
  const answered = answeredOf(quality);
  if (answered >= AUTO_REPLY_DEMOTE_MIN && quality.reask * 100 > thresholds.maxReaskPct * answered) return "high_reask";
  return null;
}

/**
 * 화면에 보이는 % — 판정과 어긋나지 않게 같음은 내림, 다시 물음은 올림(84.9% 를 85% 로 보여 주고 「기준 미달」이라 하지 않는다).
 * 비교가 0번이면 null.
 */
export function qualityPercents(quality: TopicQuality): { matchPct: number | null; reaskPct: number | null } {
  const answered = answeredOf(quality);
  return {
    matchPct: quality.samples > 0 ? Math.floor((quality.same * 100) / quality.samples) : null,
    reaskPct: answered > 0 ? Math.ceil((quality.reask * 100) / answered) : null,
  };
}

/** 주제가 어디까지 왔나 — 차례: 항상 직원 › 승인된 답변 없음 › 비교 모자람 › 다른 답 많음 › 다시 물음 많음 › 준비됨. */
export function resolveTopicState(input: { staffOnly: boolean; hasAnswer: boolean; quality: TopicQuality; thresholds: AutoReplyThresholds }): AutoReplyTopicState {
  if (input.staffOnly) return "staff_only";
  if (!input.hasAnswer) return "no_answer";
  const checks = qualityChecks(input.quality, input.thresholds);
  if (!checks.enough) return "collecting";
  if (!checks.matchOk) return "low_match";
  if (!checks.reaskOk) return "high_reask";
  return "ready";
}

/**
 * 화면 · 실행이 쓰는 방식 — 저장된 값을 상태로 한 번 더 누른다.
 * 항상 직원 주제는 초안만까지(끄기는 그대로). 이미 켠 자동 발송은 **내릴 때 기준**(`qualityDemotes`)에 걸리거나 승인된 답변이
 * 없어졌을 때만 직원 확인 후 발송으로 본다 — 비교 횟수가 줄어 「모으는 중」이 된 것만으로는 내리지 않는다(51d §5-3).
 */
export function effectiveTopicMode(
  stored: AutoReplyMode | null,
  state: AutoReplyTopicState,
  quality?: { quality: TopicQuality; thresholds: AutoReplyThresholds },
): AutoReplyMode {
  const mode = stored ?? "draft";
  if (state === "staff_only") return mode === "off" ? "off" : "draft";
  if (mode !== "auto" || state === "ready") return mode;
  if (state === "no_answer") return "confirm";
  if (!quality) return "confirm";
  return qualityDemotes(quality.quality, quality.thresholds) ? "confirm" : "auto";
}

/** 저장된 회사 기준 읽기 — 제품 기준보다 느슨한 값은 제품 기준으로 당긴다(DB check 가 막지만 읽는 쪽도 믿지 않는다). */
export function thresholdsOf(row: { auto_min_samples?: number | null; auto_min_match_pct?: number | null; auto_max_reask_pct?: number | null } | null): AutoReplyThresholds {
  const floor = AUTO_REPLY_THRESHOLD_FLOOR;
  return {
    minSamples: Math.max(floor.minSamples, row?.auto_min_samples ?? floor.minSamples),
    minMatchPct: Math.min(100, Math.max(floor.minMatchPct, row?.auto_min_match_pct ?? floor.minMatchPct)),
    maxReaskPct: Math.max(0, Math.min(floor.maxReaskPct, row?.auto_max_reask_pct ?? floor.maxReaskPct)),
  };
}

/**
 * 플랫폼 스위치 — AI 가 고객에게 스스로 보내도 되나(env `GUEST_AI_AUTO_SEND_ENABLED=1`, 기본 꺼짐). 꺼져 있으면 비교만 한다.
 * 서버에서만 뜻이 있다(브라우저에서는 늘 꺼짐으로 읽힌다).
 */
export function autoSendEnvOn(flag: string | undefined = process.env.GUEST_AI_AUTO_SEND_ENABLED): boolean {
  return flag?.trim() === "1";
}
