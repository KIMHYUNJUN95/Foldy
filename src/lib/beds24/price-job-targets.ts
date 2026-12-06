import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { PRICE_JOB_STALE_WAIT_MS } from "@/lib/beds24/price-job-stale";
import { runNextPriceJob, STUCK_JOB_MS, type PriceJobOutcome } from "@/lib/beds24/price-job-worker";
import { getBeds24Cooldown } from "@/lib/beds24/sync-locks";
import { withBeds24OrganizationCredential } from "@/lib/beds24/sync-targets-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

/**
 * 가격 · 최소숙박 작업을 **작업의 회사 자격 범위 안에서** 하나 보낸다(PMS 0-C-2b-2 ⑨). 문서 17b-0C 「0-C-2b-2 구현」.
 * 크론 · 킥은 대기 작업이 있는 회사를 오래된 순으로 돈다 — 한 회사가 쿨다운 · 잠금이면 다음 회사로. 연결이 없는 회사 작업은
 * 보내지 않는다(env 토큰은 기본 회사만).
 *
 * 수정 A: 돌기 전에 회사마다 상태를 본다(`planPriceJobOrganizations`) — 연결이 아예 없는 회사 작업은 큐에서 빼고(`failed` ·
 * `no_connection`), 「다시 연결 필요」 · 쿨다운 회사 작업은 남기되 「할 일」로 세지 않는다. 그래야 못 돌 작업 때문에 틱이
 * 매분 가격 작업만 고르다 미룬 새로 읽기로 넘어가지 못하는 일이 없다.
 */

type Client = SupabaseClient<Database>;

export type PriceJobOrganizationState = { kind: "ready" } | { kind: "cooldown" } | { kind: "none"; reason: string };

export type ScopedPriceJobDeps = {
  queuedOrganizations: () => Promise<string[]>;
  /** 그 회사 자격 범위에서 본 상태 — 쓸 연결 · 그 연결의 쿨다운. */
  organizationState: (organizationId: string) => Promise<PriceJobOrganizationState>;
  /** 그 회사의 대기 작업을 끝냄(`failed`, 오류 = 이유). */
  dropJobs: (organizationId: string, reason: string) => Promise<void>;
  /** 기다리는 회사(다시 연결 필요 등)의 오래된 대기 작업만 끝냄(`failed`, 오류 = `stale:<이유>`). 끝낸 수. */
  expireStaleJobs: (organizationId: string, reason: string) => Promise<number>;
  withOrganization: <T>(organizationId: string, fn: () => Promise<T>) => Promise<{ ok: true; value: T } | { ok: false; reason: string }>;
  runForOrganization: (organizationId: string) => Promise<PriceJobOutcome>;
};

/**
 * 큐에서 뺄 이유 — 연결이 아예 없음. 「다시 연결 필요」 · 설정 빠짐(`missing_env` · `home_not_configured`)은 고치면 돌 수 있어
 * 남긴다(SQL 틱 판단은 이 둘을 세지만 일부러 둔 차이 — 202612030402 머리말 · 17b-0C 「세 번째 수정」). 7일 넘으면 stale 로 끝.
 */
const DROP_REASONS = new Set(["no_connection"]);

/** 나이 기준은 `price-job-stale.ts` 하나 — 보내는 순간 · 다시 연결 때도 같은 값으로 끝낸다. */
export { PRICE_JOB_STALE_WAIT_MS };

const QUEUED_SCAN_LIMIT = 200;
/** 회사 찾기 반복 상한 — 한 번에 앞 200줄, 찾은 회사는 빼고 다시. */
const QUEUED_SCAN_ROUNDS = 10;

/** 대기 + 멈춘(15분 넘은 processing — 그 회사 차례에 워커가 되돌린다) 작업. DB 틱 판단(`beds24_tick_if_needed`)과 같은 조건. */
function pendingFilter(): string {
  return `status.eq.queued,and(status.eq.processing,started_at.lt.${new Date(Date.now() - STUCK_JOB_MS).toISOString()})`;
}

/** 대기 작업이 있는 회사(오래된 순) — 회사마다 고른다. 한 회사가 앞 200줄을 다 차지해도 다른 회사가 굶지 않게. */
export async function queuedPriceJobOrganizations(db: Client): Promise<string[]> {
  const found: string[] = [];
  for (let round = 0; round < QUEUED_SCAN_ROUNDS; round += 1) {
    let query = db.from("beds24_price_jobs").select("organization_id").or(pendingFilter());
    if (found.length > 0) query = query.not("organization_id", "in", `(${found.join(",")})`);
    const { data, error } = await query.order("created_at", { ascending: true }).limit(QUEUED_SCAN_LIMIT);
    if (error) throw new Error(`[beds24/price-job] queued lookup failed: ${error.message}`);
    const rows = (data ?? []) as Array<{ organization_id: string }>;
    const fresh = [...new Set(rows.map((row) => row.organization_id))].filter((id) => !found.includes(id));
    found.push(...fresh);
    if (fresh.length === 0 || rows.length < QUEUED_SCAN_LIMIT) break;
  }
  return found;
}

export function scopedPriceJobDeps(db: Client): ScopedPriceJobDeps {
  return {
    queuedOrganizations: () => queuedPriceJobOrganizations(db),
    organizationState: async (organizationId) => {
      const scoped = await withBeds24OrganizationCredential(db, organizationId, () => getBeds24Cooldown(db));
      if (!scoped.ok) return { kind: "none", reason: scoped.reason };
      return scoped.value.active ? { kind: "cooldown" } : { kind: "ready" };
    },
    dropJobs: async (organizationId, reason) => {
      const now = new Date().toISOString();
      const { error } = await db
        .from("beds24_price_jobs")
        .update({ status: "failed", error: reason, completed_at: now, updated_at: now })
        .eq("organization_id", organizationId)
        .or(pendingFilter());
      if (error) throw new Error(`[beds24/price-job] drop failed: ${error.message}`);
    },
    expireStaleJobs: async (organizationId, reason) => {
      const now = new Date();
      const { data, error } = await db
        .from("beds24_price_jobs")
        .update({ status: "failed", error: `stale:${reason}`, completed_at: now.toISOString(), updated_at: now.toISOString() })
        .eq("organization_id", organizationId)
        .or(pendingFilter())
        .lt("created_at", new Date(now.getTime() - PRICE_JOB_STALE_WAIT_MS).toISOString())
        .select("id");
      if (error) throw new Error(`[beds24/price-job] stale expire failed: ${error.message}`);
      return (data ?? []).length;
    },
    withOrganization: (organizationId, fn) => withBeds24OrganizationCredential(db, organizationId, fn),
    runForOrganization: (organizationId) => runNextPriceJob(db, { organizationId }),
  };
}

export type PriceJobOrganizationPlan = {
  ready: string[];
  cooling: string[];
  waiting: Array<{ organizationId: string; reason: string }>;
  dropped: string[];
};

export async function planPriceJobOrganizations(deps: ScopedPriceJobDeps): Promise<PriceJobOrganizationPlan> {
  const plan: PriceJobOrganizationPlan = { ready: [], cooling: [], waiting: [], dropped: [] };
  for (const organizationId of await deps.queuedOrganizations()) {
    const state = await deps.organizationState(organizationId);
    if (state.kind === "ready") plan.ready.push(organizationId);
    else if (state.kind === "cooldown") plan.cooling.push(organizationId);
    else if (DROP_REASONS.has(state.reason)) {
      await deps.dropJobs(organizationId, state.reason);
      plan.dropped.push(organizationId);
    } else {
      plan.waiting.push({ organizationId, reason: state.reason });
      const expired = await deps.expireStaleJobs(organizationId, state.reason);
      if (expired > 0) console.warn("[beds24/price-job] 오래 기다린 작업을 끝냄(stale)", { reason: state.reason, jobs: expired });
    }
  }
  // 한 번 빼면 다음 틱에는 없다 — 로그는 뺄 때 한 줄만(대기 · 쿨다운 회사는 매분 남기지 않는다).
  if (plan.dropped.length > 0) console.warn("[beds24/price-job] 연결 없는 회사 대기 작업을 끝냄(no_connection)", { organizations: plan.dropped.length });
  return plan;
}

export async function runNextScopedPriceJob(
  options: { organizationId?: string; organizations?: readonly string[] } = {},
  deps: ScopedPriceJobDeps = scopedPriceJobDeps(getSupabaseServiceClient()),
): Promise<PriceJobOutcome> {
  let organizations: readonly string[];
  let last: PriceJobOutcome = { ran: false, reason: "empty" };
  if (options.organizationId) organizations = [options.organizationId];
  else if (options.organizations) organizations = options.organizations;
  else {
    const plan = await planPriceJobOrganizations(deps);
    organizations = plan.ready;
    if (plan.cooling.length > 0) last = { ran: false, reason: "cooldown" };
    else if (plan.waiting.length > 0 || plan.dropped.length > 0) last = { ran: false, reason: "no_connection" };
  }
  // 한 회사의 오류(읽기 실패 등)가 그 뒤 회사들을 막지 않게 회사마다 따로 받는다(2026-12-07). 아무 회사도 못 돌았을 때만
  // 첫 오류를 다시 던진다 — 「지금 보내기」 · 크론이 실패를 알아야 한다.
  let firstError: unknown = null;
  for (const organizationId of organizations) {
    let scoped: { ok: true; value: PriceJobOutcome } | { ok: false; reason: string };
    try {
      scoped = await deps.withOrganization(organizationId, () => deps.runForOrganization(organizationId));
    } catch (error) {
      console.error("[beds24/price-job] organization run failed", {
        error: error instanceof Error ? error.message : String(error),
        organizationId,
      });
      firstError ??= error;
      continue;
    }
    if (!scoped.ok) {
      if (last.ran === false && last.reason === "empty") last = { ran: false, reason: "no_connection" };
      continue;
    }
    if (scoped.value.ran) return scoped.value;
    if (scoped.value.reason !== "empty") last = scoped.value;
  }
  if (firstError !== null) throw firstError;
  return last;
}
