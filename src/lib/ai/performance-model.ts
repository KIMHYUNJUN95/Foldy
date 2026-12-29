/**
 * AI 응대 관리 › 성과 — 순수 계산(서버 import 없음). 숫자의 뜻은 docs/product/51e-ai-performance.md.
 *
 * - 고객 메시지 한 건 = 자동 응답 기록 한 줄. 서로 겹치지 않는 칸으로 나누고 **합계는 언제나 칸의 합**이다.
 * - 이유 코드가 어느 칸인지는 `REASON_PART` 한 곳에서 정한다. 모르는 코드는 「그 밖」으로 센다(사라지지 않는다).
 * - 주 · 기간은 회사 시간대의 날짜로 셈한다.
 */

import type { DecisionReason } from "@/lib/ai/decide";
import type { AUTO_REPLY_RUN_REASONS } from "@/lib/ai/auto-reply-run";
import { qualityPercents, type AutoReplyThresholds } from "@/lib/ai/auto-reply-model";
import { AUTO_REPLY_DIFFERENCES, type AutoReplyDifference, type AutoReplyMode } from "@/lib/ai/auto-reply-types";
import { isYmd, ymdShift } from "@/lib/tokyo-date";
import { zonedDateOf, zonedDayEndExclusive, zonedDayStart, zonedToday } from "@/lib/zoned-date";

// ── 기간 ────────────────────────────────────────────────────────

export const PERFORMANCE_DEFAULT_DAYS = 7;
export const PERFORMANCE_MAX_DAYS = 90;
export const PERFORMANCE_WEEKS = 5;

export type PerformancePeriod = { from: string; to: string };

const DAY_MS = 86_400_000;
const dayNumber = (ymd: string) => Date.parse(`${ymd}T00:00:00Z`) / DAY_MS;
const realDate = (value: unknown): value is string => typeof value === "string" && isYmd(value) && value >= "2000-01-01" && value < "2100-01-01" && ymdShift(value, 0) === value;

/** 양 끝을 포함한 날 수. */
export const periodDays = (period: PerformancePeriod): number => dayNumber(period.to) - dayNumber(period.from) + 1;

export function defaultPeriod(timezone: string, now: Date): PerformancePeriod {
  const to = zonedToday(timezone, now);
  return { from: ymdShift(to, 1 - PERFORMANCE_DEFAULT_DAYS), to };
}

/** 주소 · 액션으로 받은 기간 — 없는 날짜 · 거꾸로 · 90일 넘음 · 아직 오지 않은 시작이면 null. */
export function readPeriod(from: unknown, to: unknown, timezone: string, now: Date): PerformancePeriod | null {
  if (!realDate(from) || !realDate(to) || from > to || from > zonedToday(timezone, now)) return null;
  const period = { from, to };
  return periodDays(period) <= PERFORMANCE_MAX_DAYS ? period : null;
}

/** 읽을 순간 — [시작, 끝). */
export function periodBounds(period: PerformancePeriod, timezone: string): { from: string; to: string } {
  return { from: zonedDayStart(period.from, timezone), to: zonedDayEndExclusive(period.to, timezone) };
}

/** 기간 끝까지 **끝난** 최근 5주의 월요일(오래된 것부터). 오늘이 든 주는 아직 끝나지 않아 뺀다. */
export function finishedWeeks(period: PerformancePeriod, timezone: string, now: Date): string[] {
  const today = zonedToday(timezone, now);
  const after = ymdShift(period.to, 1);
  const limit = after < today ? after : today;
  const sinceMonday = (new Date(`${limit}T00:00:00Z`).getUTCDay() + 6) % 7;
  const end = ymdShift(limit, -sinceMonday);
  return Array.from({ length: PERFORMANCE_WEEKS }, (_, index) => ymdShift(end, (index - PERFORMANCE_WEEKS) * 7));
}

/** 주 경계 순간 — 주 수보다 하나 많다(마지막은 끝). */
export function weekBounds(weeks: readonly string[], timezone: string): string[] {
  return [...weeks, ymdShift(weeks[weeks.length - 1], 7)].map((monday) => zonedDayStart(monday, timezone));
}

// ── 칸 나누기 ───────────────────────────────────────────────────

/** 화면에 놓는 순서. */
export const PERFORMANCE_PARTS = ["auto", "prepared", "staff", "nokb", "unknown", "other"] as const;
export type PerformancePart = (typeof PERFORMANCE_PARTS)[number];

/** 큐에 넣기 · 보내기 직전 확인(DB 함수)과 한도가 남기는 이유 — 시험이 SQL 과 맞춰 본다. */
type SqlReason =
  | "switch_off" | "ai_off" | "not_started" | "consent_required" | "auto_paused" | "conversation_paused" | "new_guest_message"
  | "staff_replied" | "stale" | "no_reply_row" | "no_body" | "failed" | "cap_reached" | "cap_zero";
type KnownReason = Exclude<DecisionReason, `forbidden.${string}`> | (typeof AUTO_REPLY_RUN_REASONS)[number] | SqlReason;

/**
 * 답 본문이 없는 줄의 이유가 가리키는 칸. staff = 항상 직원이 답하는 글, unanswered = 답을 못 찾음 · 확신 없음, no_topic = 주제를 못 고름,
 * other = 그 밖. 새 이유 코드를 더하면 여기서 타입 오류가 난다. `forbidden.*` 은 모두 staff 다(아래 `reasonPart`).
 */
export const REASON_PART: Record<KnownReason, "staff" | "unanswered" | "no_topic" | "other"> = {
  booking_self_service: "staff", topic_never_auto: "staff", access_info_inquiry: "staff", handoff_word: "staff", topic_off: "staff", prompt_injection: "staff",
  no_answer: "unanswered", no_evidence: "unanswered", model_not_confident: "unanswered", model_checks: "unanswered",
  topic_unknown: "no_topic",
  // 답할 수 없던 글 · 실패 · 멈춤 · 때를 놓침
  channel_not_replyable: "other", channel_window_closed: "other", no_model_output: "other", failed: "other", no_guest_text: "other", guest_text_long: "other",
  guest_attachment: "other", secret_unfilled: "other", too_long: "other", answer_changed: "other", staff_replied: "other", stale: "other", new_guest_message: "other",
  no_reply_row: "other", no_body: "other", human_active: "other", conversation_paused: "other", consecutive_auto_limit: "other",
  airbnb_inquiry_link: "other", booking_link: "other", contact_requested: "other", access_info_too_early: "other",
  org_ai_off: "other", org_paused: "other", org_send_off: "other", platform_switch_off: "other", switch_off: "other", ai_off: "other", not_started: "other",
  consent_required: "other", budget_exhausted: "other", cap_reached: "other", cap_zero: "other", policy_not_auto: "other",
  auto_not_started: "other", auto_paused: "other", auto_building_off: "other", auto_topic_excluded: "other", auto_outside_hours: "other",
  auto_channel_off: "other", auto_stage_off: "other", auto_quality_low: "other",
  reference_not_auto: "other", reference_only: "other", reference_conflict: "other",
};

function reasonPart(code: string) {
  if (code.startsWith("forbidden.")) return "staff";
  return Object.hasOwn(REASON_PART, code) ? REASON_PART[code as KnownReason] : "other";
}

/** 같은 줄 묶음. `byStaff` = 직원이 확인하거나 「지금 보내기」를 눌렀다. */
export type OutcomeGroup = { status: string; byStaff: boolean; hasBody: boolean; topicKey: string | null; reasons: readonly string[]; n: number };

/**
 * 한 줄이 들어갈 칸 — 차례: 자동으로 보냄 › 본문 있음 › 직원 › 답하지 못함(주제를 앎) › 주제를 찾지 못함 › 그 밖.
 * 답이 아예 없는 주제의 질문은 `topic_unknown` 과 함께 **주제도** 적힌다(answer-core 의 recordGapTopic) — 주제를 아는 글이라 「답변 필요」와 같이 답하지 못함으로 센다.
 */
export function partOf(row: Omit<OutcomeGroup, "n">): PerformancePart {
  if (row.status === "sent" && !row.byStaff) return "auto";
  if (row.hasBody) return "prepared";
  const parts = new Set(row.reasons.map(reasonPart));
  if (parts.has("staff")) return "staff";
  if (parts.has("unanswered")) return row.topicKey ? "nokb" : "unknown";
  return parts.has("no_topic") ? "unknown" : "other";
}

export type PartCounts = Record<PerformancePart, number>;
export type TopicCount = { key: string | null; made: number; unanswered: number };

export function countOutcomes(groups: readonly OutcomeGroup[]): { total: number; parts: PartCounts; reviewed: number; topics: TopicCount[] } {
  const parts: PartCounts = { auto: 0, prepared: 0, staff: 0, nokb: 0, unknown: 0, other: 0 };
  const topics = new Map<string | null, TopicCount>();
  let total = 0;
  let reviewed = 0;
  for (const group of groups) {
    const part = partOf(group);
    total += group.n;
    parts[part] += group.n;
    if (group.status === "confirmed" || (group.status === "sent" && group.byStaff)) reviewed += group.n;
    if (part !== "auto" && part !== "prepared" && part !== "nokb") continue;
    const topic: TopicCount = topics.get(group.topicKey) ?? { key: group.topicKey, made: 0, unanswered: 0 };
    if (part === "nokb") topic.unanswered += group.n;
    else topic.made += group.n;
    topics.set(group.topicKey, topic);
  }
  const size = (topic: TopicCount) => topic.made + topic.unanswered;
  return { total, parts, reviewed, topics: [...topics.values()].sort((a, b) => size(b) - size(a) || b.made - a.made || (a.key ?? "~").localeCompare(b.key ?? "~")) };
}

export const percentOf = (n: number, total: number): number => (total > 0 ? Math.round((n * 100) / total) : 0);

// ── 직원 답변과 일치(자동 응답 화면과 같은 점수) ────────────────

export type TopicScore = { samples: number; same: number; reask: number; answered: number };

export type MatchSummary = {
  samples: number;
  same: number;
  /** 기준 횟수를 채운 주제가 하나도 없으면 null — % 대신 횟수를 보인다. */
  matchPct: number | null;
  reaskPct: number | null;
  differences: Array<{ code: AutoReplyDifference; n: number }>;
};

/** 이 주제의 % 를 보여도 되나 — 회사 기준 횟수를 채웠을 때만. */
export function topicPercents(score: TopicScore | null, thresholds: AutoReplyThresholds): { matchPct: number | null; reaskPct: number | null } {
  return score && score.samples >= thresholds.minSamples ? qualityPercents(score) : { matchPct: null, reaskPct: null };
}

export function summarizeMatch(scores: readonly TopicScore[], differences: Readonly<Record<string, number>>, thresholds: AutoReplyThresholds): MatchSummary {
  const sum: TopicScore = { samples: 0, same: 0, reask: 0, answered: 0 };
  for (const score of scores) {
    sum.samples += score.samples;
    sum.same += score.same;
    sum.reask += score.reask;
    sum.answered += score.answered;
  }
  const enough = scores.some((score) => score.samples >= thresholds.minSamples);
  const known = new Map<AutoReplyDifference, number>();
  for (const [raw, n] of Object.entries(differences)) {
    const code = AUTO_REPLY_DIFFERENCES.find((each) => each === raw) ?? "other";
    known.set(code, (known.get(code) ?? 0) + n);
  }
  return {
    samples: sum.samples,
    same: sum.same,
    ...(enough ? qualityPercents(sum) : { matchPct: null, reaskPct: null }),
    // 많은 순, 같으면 정해 둔 순서. 「기타」는 맨 끝.
    differences: AUTO_REPLY_DIFFERENCES.filter((code) => (known.get(code) ?? 0) > 0)
      .map((code) => ({ code, n: known.get(code) ?? 0 }))
      .sort((a, b) => Number(a.code === "other") - Number(b.code === "other") || b.n - a.n),
  };
}

// ── 첫 답변 시간 ────────────────────────────────────────────────

/** `minutes` null = 그 주에 셀 답이 없음(점을 찍지 않는다). */
export type ReplyWeek = { monday: string; minutes: number | null; answers: number };

export function replyWeeks(weeks: readonly string[], rows: ReadonlyArray<{ weekNo: number; minutes: number; answers: number }>): ReplyWeek[] {
  const byWeek = new Map(rows.map((row) => [row.weekNo, row]));
  return weeks.map((monday, index) => {
    const row = byWeek.get(index + 1);
    return row && row.answers > 0 ? { monday, minutes: row.minutes, answers: row.answers } : { monday, minutes: null, answers: 0 };
  });
}

/** 첫 자동 발송이 그래프의 어디인가 — 한 점이 한 주(월 0시 = 점의 반 칸 앞). 그래프 밖이면 null. */
export function startPosition(firstAutoAt: string | null, weeks: readonly string[], timezone: string): number | null {
  if (!firstAutoAt || weeks.length === 0) return null;
  const date = zonedDateOf(firstAutoAt, timezone);
  if (!date) return null;
  const days = dayNumber(date) - dayNumber(weeks[0]);
  return days < 0 || days >= weeks.length * 7 ? null : days / 7 - 0.5;
}

// ── 화면이 받는 값 ──────────────────────────────────────────────

/** 지금 자동 응답이 어떤가 — 머리글 아래 한 줄. sending 만 고객에게 저절로 나간다. */
export type PerformanceSending = "sending" | "stopped" | "reviewing" | "comparing" | "comparing_never_sent";

export type PerformanceTopicRow = {
  /** null = 주제 없이 만든 답. */
  key: string | null;
  /** null = 주제가 없거나 지운 주제 — 화면이 그렇게 적는다. */
  name: string | null;
  made: number;
  unanswered: number;
  comparisons: number;
  matchPct: number | null;
  reaskPct: number | null;
  /** null = 지금 목록에 없는 주제. staff = 항상 직원. */
  mode: AutoReplyMode | "staff" | null;
};

export type PerformanceView = {
  period: PerformancePeriod;
  defaultPeriod: PerformancePeriod;
  /** 시작한 적도 기록도 없는 회사. */
  neverStarted: boolean;
  canStart: boolean;
  sending: PerformanceSending;
  autoTopics: number;
  total: number;
  parts: PartCounts;
  topics: PerformanceTopicRow[];
  match: MatchSummary & { minSamples: number; compareTopicKey: string | null };
  weeks: ReplyWeek[];
  startAt: number | null;
};
