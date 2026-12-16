import { NextResponse, type NextRequest } from "next/server";
import type { PriceJobOutcome } from "@/lib/beds24/price-job-worker";
import { planPriceJobOrganizations, runNextScopedPriceJob, scopedPriceJobDeps } from "@/lib/beds24/price-job-targets";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { refreshDeferredBeds24Properties, type DeferredRefreshRow } from "@/lib/beds24/tick-deferred";
import { acquireBeds24Lock, releaseBeds24Lock } from "@/lib/beds24/sync-locks";
import {
  BEDS24_TICK_LOCK,
  DEFERRED_REFRESH_MAX_ATTEMPTS,
  decideBeds24Tick,
} from "@/lib/beds24/tick-plan";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { KB_IMPORTS_PER_TICK, defaultKbImportDeps, loadDueKbImports, runDueKbImports } from "@/lib/ai/kb-import-server";
import {
  REFERENCE_REFRESHES_PER_TICK,
  REFERENCE_REMASKS_PER_TICK,
  REFERENCE_SWEEPS_PER_TICK,
  defaultReferenceDeps,
  loadDueReferenceRefreshes,
  loadDueReferenceRemasks,
  loadDueReferenceSweeps,
  runDueReferenceRefreshes,
  runDueReferenceRemasks,
  runDueReferenceSweeps,
} from "@/lib/ai/reference-server";
import { safeEqualSecret } from "@/lib/api-secret";

/**
 * Beds24 틱 — 쿨다운이 풀리면 멈춘 일을 이어받는다.
 *
 * 도메인 계약: docs/product/33-calendar-write-features.md 「쿨다운이 풀리면 1분 안에 이어서 보낸다 ·
 * 미뤄 둔 웹훅 재조회」
 *
 * Supabase pg_cron 이 매 분 `beds24_tick_if_needed()` 를 돌리고, **할 일이 있을 때만** pg_net 으로
 * 여기를 부른다(`supabase/migrations/202609300004_beds24_tick_cron.sql`). 토큰은 Vault 에 있고
 * `beds24_tick_token_ok()` 로 대조만 한다 — 새 환경변수가 없다. 사람이 손으로 부를 때는 `CRON_SECRET`.
 * `BEDS24_WEBHOOK_SECRET` 은 받지 않는다(2026-11-13) — Beds24 웹훅 설정 화면에 보이는 값이라.
 *
 * 한 번에 한 가지만 한다(`decideBeds24Tick`) — 가격 작업이 남았으면 작업, 없으면 미뤄 둔 건물
 * 재조회. 남은 것은 다음 틱(1분 뒤)이 이어받는다.
 *
 * PMS 0-C-2b-2 수정 A: 「가격 작업이 남았다」는 **돌 수 있는 회사**(쓸 연결이 있고 그 연결이 쿨다운이 아닌)의 작업만 센다
 * (`planPriceJobOrganizations` — 연결이 아예 없는 회사 작업은 거기서 큐에서 뺀다). 쿨다운도 회사 연결 범위에서 본다.
 * 가격 작업을 골랐는데 하나도 안 돌았으면(잠금 · 방금 쿨다운) 같은 틱에서 미룬 재조회로 넘어간다.
 *
 * 묶음 E1: 할 일이 둘 다 없으면 지식베이스 매일 가져오기(회사 시간대 06:00 이 지나고 오늘 아직 안 돈 회사, 51a §10-11).
 * 새 cron 은 없다 — SQL 이 같은 판정으로 이 라우트를 부른다.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_JOBS_PER_RUN = 5;
const MAX_RUNTIME_MS = 45_000;
const MAX_REFRESHES_PER_RUN = 10;
/** 라우트 수명(60초)과 같다 — 도는 동안 SQL 이 「busy」로 건너뛴다. */
const TICK_LOCK_TTL_MS = 60_000;

/** 토큰은 `Authorization: Bearer` 로만 받는다 — 쿼리에 실으면 접근 로그에 남는다. */
async function authorize(
  request: NextRequest,
  supabase: ReturnType<typeof getSupabaseServiceClient>,
): Promise<boolean> {
  const provided = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim();
  if (!provided) return false;

  const cronSecret = process.env.CRON_SECRET?.trim();
  if (cronSecret && safeEqualSecret(provided, cronSecret)) return true;

  const checked = await supabase.rpc("beds24_tick_token_ok", { p_token: provided });
  if (checked.error) {
    console.error("[beds24/tick] token check failed", { code: checked.error.code });
    return false;
  }
  return checked.data === true;
}

async function handle(request: NextRequest) {
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }

  const supabase = getSupabaseServiceClient();
  if (!(await authorize(request, supabase))) {
    return NextResponse.json({ error: "forbidden", ok: false }, { status: 403 });
  }

  const tickLock = await acquireBeds24Lock(supabase, BEDS24_TICK_LOCK, "beds24-tick", TICK_LOCK_TTL_MS);
  if (!tickLock.acquired) {
    return NextResponse.json({ action: "busy", ok: true, reason: tickLock.reason });
  }

  const startedAt = Date.now();
  try {
    const [plan, deferredResult, kbDue, referenceDue, sweepDue, remaskDue] = await Promise.all([
      // 회사 고르기 DB 오류는 「지금 못 봄」 — 500 대신 503 으로 끝내고 다음 틱(1분 뒤)이 다시 본다(마지막 수정 작은 1).
      planPriceJobOrganizations(scopedPriceJobDeps(supabase)).catch((error: unknown) => {
        console.error("[beds24/tick] price job plan failed", { message: error instanceof Error ? error.message : "unknown" });
        return null;
      }),
      supabase
        .from("beds24_deferred_refreshes")
        .select("external_property_id, organization_id, attempts")
        .lt("attempts", DEFERRED_REFRESH_MAX_ATTEMPTS)
        .order("requested_at", { ascending: true })
        .limit(MAX_REFRESHES_PER_RUN),
      loadDueKbImports(supabase, KB_IMPORTS_PER_TICK),
      loadDueReferenceRefreshes(supabase, REFERENCE_REFRESHES_PER_TICK),
      loadDueReferenceSweeps(supabase, REFERENCE_SWEEPS_PER_TICK),
      loadDueReferenceRemasks(supabase, REFERENCE_REMASKS_PER_TICK),
    ]);
    if (!plan) return NextResponse.json({ action: "unavailable", ok: false }, { status: 503 });
    if (deferredResult.error) {
      console.error("[beds24/tick] deferred refresh read failed", { code: deferredResult.error.code });
    }
    const deferredRows = (deferredResult.data ?? []) as DeferredRefreshRow[];

    const decide = (remasksDue: number) =>
      decideBeds24Tick({
        // 남은 가격 작업 회사가 모두 그 연결 쿨다운이고 다른 할 일이 없을 때만 「쿨다운」.
        cooldownActive: plan.ready.length === 0 && plan.cooling.length > 0 && deferredRows.length === 0 && kbDue.length === 0 && referenceDue.length === 0 && sweepDue.length === 0 && remasksDue === 0,
        deferredRefreshes: deferredRows.length,
        kbImportsDue: kbDue.length,
        referenceRefreshesDue: referenceDue.length,
        referenceSweepsDue: sweepDue.length,
        referenceRemasksDue: remasksDue,
        pendingPriceJobs: plan.ready.length > 0,
      });
    let action = decide(remaskDue.length);

    if (action === "reference_remask") {
      const remasks = await runDueReferenceRemasks(defaultReferenceDeps(supabase), remaskDue, startedAt + MAX_RUNTIME_MS);
      if (remasks.some((row) => row.sources > 0)) return NextResponse.json({ action, ok: true, remasks: remasks.length });
      // 하나도 못 잡았으면(모두 쿨다운 · 처리 중 · 목록 읽기 실패) 요청이 남아 있어도 이번 틱을 붙잡지 않고 다음 갈래로.
      action = decide(0);
    }

    if (action === "run_price_jobs") {
      const outcomes: PriceJobOutcome[] = [];
      for (let index = 0; index < MAX_JOBS_PER_RUN; index += 1) {
        if (Date.now() - startedAt > MAX_RUNTIME_MS) break;
        const outcome = await runNextScopedPriceJob({ organizations: plan.ready }, scopedPriceJobDeps(supabase));
        outcomes.push(outcome);
        // 비었거나 · 락 · 쿨다운이면 멈춘다. 쿨다운으로 되돌린 작업(`requeued`)도 — 다음 틱이
        // 쿨다운이 끝난 뒤 이어받는다.
        if (!outcome.ran || outcome.status === "requeued") break;
      }
      // 하나도 못 보냈으면 이번 틱을 비우지 않는다 — 미룬 재조회는 회사마다 쿨다운 · 가격 작업을 보고 스스로 물러난다.
      if (!outcomes.some((outcome) => outcome.ran) && deferredRows.length > 0) {
        const refreshes = await refreshDeferredBeds24Properties(supabase, deferredRows, startedAt);
        return NextResponse.json({ action, ok: true, outcomes, refreshes });
      }
      return NextResponse.json({ action, ok: true, outcomes });
    }

    if (action === "refresh_deferred") {
      const refreshes = await refreshDeferredBeds24Properties(supabase, deferredRows, startedAt);
      return NextResponse.json({ action, ok: true, refreshes });
    }

    if (action === "kb_import") {
      const imports = await runDueKbImports(defaultKbImportDeps(supabase), kbDue, startedAt + MAX_RUNTIME_MS);
      return NextResponse.json({ action, ok: true, imports: imports.length });
    }

    if (action === "reference_refresh") {
      const refreshes = await runDueReferenceRefreshes(defaultReferenceDeps(supabase), referenceDue, startedAt + MAX_RUNTIME_MS);
      return NextResponse.json({ action, ok: true, refreshes: refreshes.length });
    }

    if (action === "reference_sweep") {
      const sweeps = await runDueReferenceSweeps(supabase, sweepDue, startedAt + MAX_RUNTIME_MS);
      return NextResponse.json({ action, ok: true, sweeps: sweeps.length });
    }

    return NextResponse.json({
      action,
      ok: true,
      ...(action === "cooldown" ? { cooling: plan.cooling.length } : {}),
    });
  } catch (error) {
    console.error("[beds24/tick] failed", error);
    return NextResponse.json({ error: "tick_failed", ok: false }, { status: 500 });
  } finally {
    await releaseBeds24Lock(supabase, BEDS24_TICK_LOCK, tickLock.lockId);
  }
}

export async function POST(request: NextRequest) {
  return handle(request);
}
