import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import type { Beds24TargetSkip, GuestMessagesTarget } from "@/lib/beds24/sync-targets";
import { beds24RotationOffset, rotateBeds24Targets, runBeds24Targets } from "@/lib/beds24/sync-targets";
import { beds24IntegrationCredential, resolveGuestMessagesTargets } from "@/lib/beds24/sync-targets-server";
import { reconcileGuestMessages, type ReconcileResult } from "@/lib/guest-messages/reconcile";
import type { Database } from "@/types/database";

/**
 * 손님 메시지 보정 조회를 대상마다(PMS 0-C-2b-1) — env(기본 회사) 한 번 + 회사 연결마다 한 번, 차례로.
 * 연결 대상은 `withBeds24Credential` 안에서 그 연결의 토큰 · 쿨다운 · 계정 크레딧으로 돌고, 못 정한 예약은 그 연결 회사로.
 * 하나가 던져도 나머지는 돈다. 결과는 한 모양으로 합친다(회사 칸은 겹치지 않는다 — 회사마다 대상은 하나).
 */

export type GuestMessagesReconcileRun = {
  result: ReconcileResult;
  /** 던진 대상 수(오류 메시지는 서버 로그에만). */
  failedTargets: number;
  /** 연결 · env 가 없어 돌지 않은 회사. */
  skipped: Beds24TargetSkip[];
  /** 시간 몫이 모자라 이번에 돌지 못한 대상의 회사(PMS 0-C-2b-2) — 실패로 세지 않는다. 다음 실행에서 순서가 돌아 앞에 온다. */
  timeBudgetSkipped: string[];
};

/** 한 실행(라우트 상한 60초)에서 대상들이 나눠 쓰는 시간. */
export const GUEST_MESSAGES_RECONCILE_BUDGET_MS = 45_000;
/** 15분 크론 한 번에 회전 한 칸. */
const ROTATION_PERIOD_MS = 15 * 60 * 1000;

function emptyResult(organizationIds: readonly string[]): ReconcileResult {
  return {
    attempted: false,
    skipped: null,
    pages: 0,
    fetched: 0,
    stoppedEarly: null,
    creditsRemaining: null,
    organizations: Object.fromEntries(organizationIds.map((id) => [id, { inserted: 0, merged: 0 }])),
    otherOrganization: 0,
    noOrganization: 0,
    organizationMismatch: 0,
    failedBookings: 0,
    assumedUtcTimes: 0,
  };
}

export function mergeReconcileResults(organizationIds: readonly string[], results: readonly ReconcileResult[]): ReconcileResult {
  const merged = emptyResult(organizationIds);
  if (results.length === 0) {
    merged.skipped = "missing_env";
    return merged;
  }
  for (const r of results) {
    merged.attempted ||= r.attempted;
    merged.pages += r.pages;
    merged.fetched += r.fetched;
    merged.stoppedEarly ??= r.stoppedEarly;
    if (r.creditsRemaining !== null) {
      merged.creditsRemaining = merged.creditsRemaining === null ? r.creditsRemaining : Math.min(merged.creditsRemaining, r.creditsRemaining);
    }
    for (const [id, bucket] of Object.entries(r.organizations)) {
      const into = (merged.organizations[id] ??= { inserted: 0, merged: 0 });
      into.inserted += bucket.inserted;
      into.merged += bucket.merged;
    }
    merged.otherOrganization += r.otherOrganization;
    merged.noOrganization += r.noOrganization;
    merged.organizationMismatch += r.organizationMismatch;
    merged.failedBookings += r.failedBookings;
    merged.assumedUtcTimes += r.assumedUtcTimes;
  }
  // 건너뜀은 모든 대상이 건너뛰었을 때만(하나라도 돌았으면 null). 토큰 실패는 다른 대상이 돌았어도 남긴다(라우트가 실패로 봄).
  const skips = results.map((r) => r.skipped);
  merged.skipped = skips.includes("token") ? "token" : skips.every((s) => s !== null) ? skips[0] : null;
  return merged;
}

export async function reconcileGuestMessagesByTarget(
  organizationIds: readonly string[],
  options: { supabase: SupabaseClient<Database>; trigger?: "cron" | "manual" },
): Promise<GuestMessagesReconcileRun> {
  const { supabase } = options;
  const plan = await resolveGuestMessagesTargets(supabase, organizationIds);
  const startedAt = performance.now();
  const ordered = rotateBeds24Targets(plan.targets, beds24RotationOffset(Date.now(), ROTATION_PERIOD_MS, options.trigger === "manual" ? "manual" : undefined));
  const runs = await runBeds24Targets<GuestMessagesTarget, ReconcileResult>(
    ordered,
    (target, slot) => {
      if (target.kind === "env") {
        return runAsBeds24Env(target.fallbackOrganizationId, () =>
          reconcileGuestMessages(target.organizationIds, {
            supabase,
            deadlineMs: slot.deadlineMs,
          }),
        );
      }
      const credential = beds24IntegrationCredential(target.organizationId, target.integrationId, { deadlineMs: slot.deadlineMs });
      return withBeds24Credential(credential, () =>
        reconcileGuestMessages([target.organizationId], {
          supabase,
          baseUrl: credential.baseUrl,
          deadlineMs: slot.deadlineMs,
        }),
      );
    },
    { deadlineMs: startedAt + GUEST_MESSAGES_RECONCILE_BUDGET_MS, now: () => performance.now() },
  );
  const results = runs.flatMap((run) => (run.ok ? [run.value] : []));
  return {
    result: mergeReconcileResults(organizationIds, results),
    failedTargets: runs.filter((run) => !run.ok && !run.skipped).length,
    skipped: plan.skipped,
    timeBudgetSkipped: runs.flatMap((run) =>
      !run.ok && run.skipped ? (run.target.kind === "env" ? [...run.target.organizationIds] : [run.target.organizationId]) : [],
    ),
  };
}
