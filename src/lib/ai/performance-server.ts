import "server-only";

/**
 * AI 응대 관리 › 성과 읽기 — docs/product/51e-ai-performance.md.
 *
 * - 모든 읽기에 조직 id. 조직 · 언어 · 권한은 호출부(페이지 · 내보내기 액션)가 세션에서 넘긴다.
 * - 줄을 앱으로 읽어 세지 않는다(API 1000줄 상한) — DB 함수가 센 수만 받는다. 고객 글은 읽지 않는다.
 * - 하나라도 못 읽으면 던진다. 0 으로 보이면 성과가 없는 것과 구별되지 않는다.
 */

import { autoTopicCount, sendingBlock } from "@/components/admin/ai-auto-reply/auto-reply-view";
import { canDoAutoReplyAction } from "@/lib/ai/auto-reply-model";
import { loadAutoReplyView } from "@/lib/ai/auto-reply-server";
import { AUTO_REPLY_LIMITS, type AutoReplyView } from "@/lib/ai/auto-reply-types";
import {
  countOutcomes,
  defaultPeriod,
  finishedWeeks,
  periodBounds,
  readPeriod,
  replyWeeks,
  startPosition,
  summarizeMatch,
  topicPercents,
  weekBounds,
  type OutcomeGroup,
  type PerformanceSending,
  type PerformanceView,
  type TopicScore,
} from "@/lib/ai/performance-model";
import type { Locale } from "@/lib/i18n";
import { getOrgLocale } from "@/lib/org-locale";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

/** 응답은 믿지 않고 아래 읽기 함수가 모양을 확인한다. */
async function call(name: string, query: PromiseLike<{ data: unknown; error: { code?: string } | null }>): Promise<unknown> {
  const { data, error } = await query;
  if (error) throw new Error(`${name}: ${error.code ?? "unknown"}`);
  return data;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

function count(value: unknown): number {
  const n = typeof value === "string" ? Number(value) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0) throw new Error("performance: bad number");
  return n;
}

function rows(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value) || !value.every(isRecord)) throw new Error("performance: bad rows");
  return value;
}

export function readOutcomes(data: unknown): OutcomeGroup[] {
  return rows(data).map((row) => {
    if (typeof row.status !== "string" || typeof row.by_staff !== "boolean" || typeof row.has_body !== "boolean" || !Array.isArray(row.reasons)) throw new Error("performance: bad outcome");
    return {
      status: row.status,
      byStaff: row.by_staff,
      hasBody: row.has_body,
      topicKey: typeof row.topic_key === "string" ? row.topic_key : null,
      reasons: row.reasons.map(String),
      n: count(row.n),
    };
  });
}

export function readFacts(data: unknown): { differences: Record<string, number>; firstAutoAt: string | null; hasRows: boolean } {
  if (!isRecord(data) || !isRecord(data.differences) || typeof data.has_rows !== "boolean") throw new Error("performance: bad facts");
  return {
    differences: Object.fromEntries(Object.entries(data.differences).map(([code, n]) => [code, count(n)])),
    firstAutoAt: typeof data.first_auto_at === "string" ? data.first_auto_at : null,
    hasRows: data.has_rows,
  };
}

const readTimes = (data: unknown) => rows(data).map((row) => ({ weekNo: count(row.week_no), minutes: count(row.median_minutes), answers: count(row.answers) }));

/**
 * 지금 고객에게 저절로 나가나 — 「보낸 답변은 없어요」는 한 번도 보낸 적이 없을 때만 말한다.
 * 직원 확인 후 발송은 자동 발송 스위치(`view.sendingOn`)와 상관없이 회사의 메시지 발송만 켜져 있으면 나간다(auto-reply-run 의 CONFIRM_OK).
 */
export function sendingState(view: AutoReplyView, sent: { everAuto: boolean; reviewed: number; staffSendOn: boolean }): PerformanceSending {
  if (!view.startedAt || view.pausedAt || !view.aiOn) return "stopped";
  const open = sendingBlock(view) === null;
  if (open && view.sendingOn && autoTopicCount(view.topics) > 0) return "sending";
  if (open && sent.staffSendOn && view.topics.some((topic) => topic.mode === "confirm" && topic.state !== "staff_only")) return "reviewing";
  return sent.everAuto || sent.reviewed > 0 ? "comparing" : "comparing_never_sent";
}

export type PerformanceViewer = { organizationId: string; locale: Locale; capabilities: readonly string[]; supportMode: unknown };

export async function loadPerformance(service: Service, viewer: PerformanceViewer, input: { from?: unknown; to?: unknown }, now: Date = new Date()): Promise<PerformanceView> {
  const { organizationId } = viewer;
  const { timezone } = await getOrgLocale(organizationId);
  const fallback = defaultPeriod(timezone, now);
  const period = readPeriod(input.from, input.to, timezone, now) ?? fallback;
  const bounds = periodBounds(period, timezone);
  const mondays = finishedWeeks(period, timezone, now);
  // 자동 응답 화면(loadAutoReplyView)과 똑같은 90일 — 두 화면의 숫자가 같아야 한다.
  const since = new Date(now.getTime() - AUTO_REPLY_LIMITS.qualityDays * 86_400_000).toISOString();
  const canStart = canDoAutoReplyAction("manage", viewer.capabilities, viewer.supportMode);

  const [view, staffSendOn, quality, outcomeData, timeData, factData] = await Promise.all([
    loadAutoReplyView(service, { organizationId, locale: viewer.locale, canManage: canStart, canPause: false }, now),
    isGuestMessageSendEnabledForOrg(service, organizationId),
    service.rpc("ai_auto_quality", { p_organization_id: organizationId, p_since: since }),
    call("ai_performance_outcomes", service.rpc("ai_performance_outcomes", { p_organization_id: organizationId, p_from: bounds.from, p_to: bounds.to })),
    call("ai_performance_reply_times", service.rpc("ai_performance_reply_times", { p_organization_id: organizationId, p_bounds: weekBounds(mondays, timezone) })),
    call("ai_performance_facts", service.rpc("ai_performance_facts", { p_organization_id: organizationId, p_since: since })),
  ]);
  if (quality.error) throw new Error(`performance quality: ${quality.error.code ?? "unknown"}`);

  const outcomes = countOutcomes(readOutcomes(outcomeData));
  const facts = readFacts(factData);
  const scores = new Map<string, TopicScore>(
    rows(quality.data ?? []).map((row) => [
      String(row.topic_key),
      { samples: count(row.samples), same: count(row.same_count), reask: count(row.reask_count), answered: count(row.answered ?? row.samples) },
    ]),
  );
  const topicOf = new Map(view.topics.map((topic) => [topic.key, topic]));
  const compared = [...scores].filter(([, score]) => score.samples > 0);

  return {
    period,
    defaultPeriod: fallback,
    neverStarted: !view.startedAt && !facts.hasRows,
    canStart,
    sending: sendingState(view, { everAuto: facts.firstAutoAt !== null, reviewed: outcomes.reviewed, staffSendOn }),
    autoTopics: autoTopicCount(view.topics),
    total: outcomes.total,
    parts: outcomes.parts,
    topics: outcomes.topics.map((row) => {
      const topic = row.key ? topicOf.get(row.key) : undefined;
      const score = (row.key && scores.get(row.key)) || null;
      return {
        ...row,
        name: topic?.name ?? null,
        comparisons: score?.samples ?? 0,
        ...topicPercents(score, view.thresholds),
        mode: topic ? (topic.state === "staff_only" ? ("staff" as const) : topic.mode) : null,
      };
    }),
    match: {
      ...summarizeMatch([...scores.values()], facts.differences, view.thresholds),
      minSamples: view.thresholds.minSamples,
      // 비교한 주제가 하나면 그 비교 보기로, 여럿이면 화면이 자동 응답의 주제 목록으로 잇는다.
      compareTopicKey: compared.length === 1 && topicOf.has(compared[0][0]) ? compared[0][0] : null,
    },
    weeks: replyWeeks(mondays, readTimes(timeData)),
    startAt: startPosition(facts.firstAutoAt, mondays, timezone),
  };
}
