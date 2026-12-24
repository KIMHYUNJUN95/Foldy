import "server-only";

/**
 * 모델을 부르기 전 한도 예약 · 끝나면 실제 값으로 정산(문서 51a §12-3). 초안 예약과 같은 잠금 · 같은 합을 쓴다(`ai_run_reserve`) —
 * 회사 한도 · 플랫폼 한도 둘 다 안에 있을 때만 줄이 생기고, 그 줄이 곧 비용 기록이다.
 */

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { ModelUsage } from "@/lib/ai/providers/text-model";
import { assistCapReached, guestAiCapsFor } from "@/lib/guest-messages/ai-assist-server";
import { tokyoMonthBounds } from "@/lib/guest-messages/ai-assist-model";
import { PLATFORM_BUDGET_TIMEZONE, isValidTimezone } from "@/lib/notifications/org-month";
import { zonedDayStart, zonedToday } from "@/lib/zoned-date";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export type RunReservation = { ok: true; runId: string } | { ok: false; reason: "cap_reached" | "cap_zero" | "failed" };

export async function reserveAiRun(
  service: Service,
  input: { organizationId: string; kind: "kb_extract" | "test_chat" | "auto_send"; reserveMicroUsd: number; now: Date },
): Promise<RunReservation> {
  try {
    const caps = await guestAiCapsFor(service, input.organizationId);
    // 한도 0 은 다음 달에도 풀리지 않는다 — 다 쓴 것과 가른다.
    if (caps.orgCapMicroUsd <= 0) return { ok: false, reason: "cap_zero" };
    const { data, error } = await service.rpc("ai_run_reserve", {
      p_organization_id: input.organizationId,
      p_kind: input.kind,
      p_since: tokyoMonthBounds(input.now).start,
      p_org_cap_micro_usd: caps.orgCapMicroUsd,
      p_platform_cap_micro_usd: caps.platformCapMicroUsd,
      p_reserve_micro_usd: input.reserveMicroUsd,
    });
    if (error) {
      console.error("[ai-run] reserve failed", error.code ?? "unknown");
      return { ok: false, reason: "failed" };
    }
    return data ? { ok: true, runId: data } : { ok: false, reason: "cap_reached" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

const YURA_REFUSALS = ["cap_reached", "yura_guard_reached", "yura_daily_reached", "not_member"] as const;
const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type YuraRunReservation =
  | { ok: true; runId: string }
  | {
      ok: false;
      /**
       * yura_guard_reached = 손님 답장 몫을 지키는 보호선(회사 한도의 N%)에 닿았다 · yura_daily_reached = 이 사람의 오늘 질문 수가 다 찼다 ·
       * not_member = 이 회사의 활성 멤버가 아니다. 나머지는 `RunReservation` 과 같다.
       */
      reason: "cap_reached" | "cap_zero" | "yura_guard_reached" | "yura_daily_reached" | "not_member" | "failed";
    };

/** 회사의 「오늘」이 시작한 순간(UTC ISO). 회사 시간대를 읽지 못하거나 값이 이상하면 플랫폼 기본 시간대. */
async function orgDayStart(service: Service, organizationId: string, now: Date): Promise<string> {
  let timezone = PLATFORM_BUDGET_TIMEZONE;
  try {
    const { data, error } = await service.from("organizations").select("timezone").eq("id", organizationId).maybeSingle();
    if (!error && data?.timezone && isValidTimezone(data.timezone)) timezone = data.timezone;
  } catch {
    // 기본 시간대로 센다.
  }
  return new Date(zonedDayStart(zonedToday(timezone, now), timezone)).toISOString();
}

/**
 * 유라(직원 질문) 예약 — 문서 51b §5-1 · §8 결정 A. 손님 답장 예약(`reserveAiRun`)과 같은 잠금 · 같은 달 합을 쓰되,
 * 유라만 보호선과 한 사람 하루 한도에서 먼저 멈춘다(`yura_run_reserve`). 손님 답장 쪽 예약은 이 규칙의 영향을 받지 않는다.
 * 회사 · 사람 id 는 세션에서 온 값만 넘긴다.
 */
export async function reserveYuraRun(
  service: Service,
  input: { organizationId: string; userId: string; kind: "yura_chat" | "yura_memory"; reserveMicroUsd: number; now: Date },
): Promise<YuraRunReservation> {
  try {
    const caps = await guestAiCapsFor(service, input.organizationId);
    if (caps.orgCapMicroUsd <= 0) return { ok: false, reason: "cap_zero" };
    const dayStart = await orgDayStart(service, input.organizationId, input.now);
    const { data, error } = await service.rpc("yura_run_reserve", {
      p_organization_id: input.organizationId,
      p_user_id: input.userId,
      p_kind: input.kind,
      p_since: tokyoMonthBounds(input.now).start,
      p_day_start: dayStart,
      p_org_cap_micro_usd: caps.orgCapMicroUsd,
      p_platform_cap_micro_usd: caps.platformCapMicroUsd,
      p_reserve_micro_usd: input.reserveMicroUsd,
    });
    if (error) {
      console.error("[ai-run] yura reserve failed", error.code ?? "unknown");
      return { ok: false, reason: "failed" };
    }
    const answer = data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
    if (typeof answer.run_id === "string" && RUN_ID.test(answer.run_id)) return { ok: true, runId: answer.run_id };
    const reason = YURA_REFUSALS.find((item) => item === answer.reason);
    return { ok: false, reason: reason ?? "failed" };
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/**
 * 지금 AI 를 더 쓸 수 있나(읽기만 — 실행 줄을 만들지 않는다). 예약과 같은 규칙: 한도 0 = zero, 초안 한 건도 예약할 수 없으면 reached.
 * 확인 실패는 null — 실제로 막는 일은 예약이 한다.
 */
export async function aiCapBlocked(service: Service, organizationId: string, now: Date): Promise<"zero" | "reached" | null> {
  try {
    if ((await guestAiCapsFor(service, organizationId)).orgCapMicroUsd <= 0) return "zero";
    return (await assistCapReached(service, organizationId, now)) ? "reached" : null;
  } catch {
    return null;
  }
}

/** 실제로 쓴 값으로 — 실패하면 예약 금액이 그대로 남는다(적게 세는 쪽으로 틀리지 않게). */
export async function settleAiRun(
  service: Service,
  organizationId: string,
  runId: string,
  usage: ModelUsage,
  extra: { promptVersion: string; durationMs?: number; reasons?: string[] },
): Promise<void> {
  const { error } = await service
    .from("ai_runs")
    .update({
      provider: "anthropic",
      model: usage.model,
      input_tokens: usage.inputTokens,
      output_tokens: usage.outputTokens,
      cost_micro_usd: usage.costMicroUsd,
      prompt_version: extra.promptVersion,
      ...(extra.durationMs === undefined ? {} : { duration_ms: extra.durationMs }),
      ...(extra.reasons ? { decision_reasons: extra.reasons } : {}),
    })
    .eq("organization_id", organizationId)
    .eq("id", runId);
  if (error) console.error("[ai-run] settle failed", error.code ?? "unknown");
}
