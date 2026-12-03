import { NextResponse, type NextRequest } from "next/server";
import { backfillBeds24Reservations } from "@/lib/beds24/reservations-backfill";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { syncBeds24RoomBlocks, type RoomBlockSyncResult } from "@/lib/beds24/room-blocks-sync";
import {
  recheckUnverifiedBeds24Reservations,
  UNVERIFIED_RECHECK_ROUTE_DEADLINE_MS,
  unverifiedRecheckBudgetUntilMs,
  type UnverifiedRecheckResult,
} from "@/lib/beds24/unverified-recheck";
import type { Beds24ReservationsBackfillResult } from "@/lib/beds24/reservations-backfill";
import { countReconcileTimeBudgetStreak, recordBeds24ReconciliationEvent } from "@/lib/beds24/webhook-events";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";
import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { runAsBeds24Env } from "@/lib/beds24/credit-ledger";
import { getBeds24Cooldown } from "@/lib/beds24/sync-locks";
import {
  beds24RotationOffset,
  rotateBeds24Targets,
  runBeds24Targets,
  type Beds24ReservationTarget,
  type Beds24TargetSkipReason,
  type Beds24TargetSlot,
} from "@/lib/beds24/sync-targets";
import {
  beds24IntegrationCredential,
  recheckBeds24TargetProperties,
  resolveBeds24ReservationTargets,
} from "@/lib/beds24/sync-targets-server";

// Beds24 예약 수집의 운영 보정(안전망).
//
// 웹훅이 여전히 주 갱신 경로다(docs/planning/01-decision-log.md
// "Beds24 Webhook Strategy" 참고). 이 엔드포인트는 저빈도 보정용으로, 운영 구간(이번 달 + 다음 달)을
// Beds24 /bookings API 에서 직접 다시 가져와
// 빠진 것을 upsert 한다. 그래서 누락되었거나 전달되지 않은 웹훅이
// 캘린더에서 보이지 않게 남지 않고 다음 실행 때 복구된다.
//
// 트리거 셋(2026-12-02): ① Supabase pg_cron 6시간마다(주 경로 — `202612020001_beds24_reconcile_cron.sql`,
// 최근 5시간 안에 성공한 보정이 있으면 건너뛴다) ② GitHub Actions 6시간마다(`.github/workflows/beds24-reconcile.yml`)
// ③ Vercel Cron 하루 한 번(vercel.json). GitHub 스케줄이 늦거나 몇 번씩 건너뛰어(2026-12-01 세 번 연속) pg_cron 을 더했다.
// 개발 전용 backfill 라우트가 아니며 운영에서 실행해도 안전하고 의도적으로 멱등이다(순수 upsert).

export const dynamic = "force-dynamic";
// 한 구간에 수백 행을 보충하면 기본 서버리스 타임아웃을 넘을 수 있어
// 최대 60초까지 허용한다(Vercel Hobby 에서 가능한 상한).
export const maxDuration = 60;

/**
 * 보정 호출 인증 — `Authorization: Bearer` 만(쿼리 `?secret=` 은 안 받는다).
 *  - `CRON_SECRET` — Vercel Cron 자동 · GitHub Actions · 수동.
 *  - pg_cron Vault 토큰 — `beds24_reconcile_cron_token_ok()` 로 맞는지만 묻는다(값은 앱이 모른다).
 * `BEDS24_WEBHOOK_SECRET` 은 받지 않는다(2026-11-13) — Beds24 웹훅 설정 화면에 보이는 값이라.
 * `CRON_SECRET` 이 서버에 없고 토큰도 아니면 닫혀 있다(404). 틀린 값은 403.
 */
function authorize(request: NextRequest) {
  return authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "beds24_reconcile_cron_token_ok",
    "beds24/reconcile",
  );
}

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

type ReconcileRun = { status: number; body: Record<string, unknown> };

/** 6시간마다 도는 크론 한 번에 회전 한 칸(PMS 0-C-2b-2). */
const RECONCILE_ROTATION_PERIOD_MS = 6 * 60 * 60 * 1000;

function emptyBackfillResult(skipped: string[]): Beds24ReservationsBackfillResult {
  return {
    attempted: false,
    incremental: false,
    endpointTried: null,
    from: "",
    toExclusive: "",
    partial: false,
    failedPageUrl: null,
    fetchedRows: 0,
    upsertedRows: 0,
    cancelledUpsertedRows: 0,
    skippedRows: 0,
    recoveredRows: 0,
    skipped,
    skippedReasons: [],
  };
}

/**
 * 대상 하나 — env(범위 밖) 또는 연결(범위 안)에서 예약 보정 · 막힌 날 · 「확인 못 함」 다시 읽기 · 기록. 오류는 여기서 받아 500 몸으로.
 * `slot` = 이 대상의 시간 몫(PMS 0-C-2b-2). 보정 뒤 몫이 지났으면 막힌 날 · 다시 읽기를 건너뛰고 기록에 `timed_out` 을 남긴다.
 */
/**
 * 연결 대상의 숙소 범위(PMS 0-C-2b-2 ⑦). `allowed` = 지금 토큰이 보는 숙소(null = 좁히지 않음 · env 대상),
 * `missing` = 연결 때 봤는데 지금 안 보이는 숙소 — 있으면 「확인 못 함」 다시 읽기를 건너뛴다(못 봐서 「없음」→ 취소 방지).
 */
type PropertyScope = { allowed: string[] | null; missing: string[] };

/** 이만큼 연속으로 시간 몫에 끊기면 `console.error`(Vercel 로그 경보) — 15분 크론이면 45분 동안 커서가 멈춘 것. */
const TIME_BUDGET_STREAK_ALERT = 3;

async function reconcileOne(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  organizationId: string | undefined,
  slot: Beds24TargetSlot,
  scope: PropertyScope = { allowed: null, missing: [] },
): Promise<ReconcileRun> {
  const overDeadline = () => performance.now() > slot.deadlineMs;
  try {
    const result = await backfillBeds24Reservations(supabase, {
      organizationId,
      deadlineMs: slot.deadlineMs,
      ...(scope.allowed ? { allowedExternalPropertyIds: scope.allowed } : {}),
    });

    let roomBlocks: RoomBlockSyncResult | null = null;
    // 보이는 숙소가 하나도 없으면 부르지 않는다 — 빈 목록은 막힌 날 동기화에서 「전 건물」로 읽힌다.
    if (!overDeadline() && scope.allowed?.length !== 0) {
      try {
        roomBlocks = await syncBeds24RoomBlocks(supabase, {
          organizationId,
          ...(scope.allowed ? { externalPropertyIds: scope.allowed } : {}),
        });
      } catch (error) {
        console.error("[beds24/reconcile] room block sync failed", error);
        roomBlocks = null;
      }
    }

    let unverifiedRecheck: UnverifiedRecheckResult | null = null;
    try {
      const budgetMs = unverifiedRecheckBudgetUntilMs(performance.now(), slot.deadlineMs);
      const skipReason = scope.missing.length > 0 ? "skipped_properties" : budgetMs === null ? "skipped_time" : null;
      unverifiedRecheck =
        skipReason !== null || budgetMs === null
          ? { candidates: 0, cleared: 0, cancelled: 0, unavailable: 0, leftoverMarked: 0, unknownProperty: 0, stoppedReason: skipReason ?? "skipped_time" }
          : await recheckUnverifiedBeds24Reservations(supabase, {
              organizationId,
              budgetMs,
              ...(scope.allowed ? { allowedExternalPropertyIds: scope.allowed } : {}),
            });
    } catch (error) {
      console.error("[beds24/reconcile] unverified recheck failed", error instanceof Error ? error.message : "unknown");
    }

    const httpStatus = result.partial ? 207 : 200;
    const extraModes = [...(overDeadline() ? ["timed_out"] : []), ...(scope.missing.length > 0 ? ["properties_missing"] : [])];
    await recordBeds24ReconciliationEvent({
      supabase,
      httpStatus,
      result,
      organizationId: organizationId ?? null,
      ...(extraModes.length > 0 ? { extraModes } : {}),
    });

    // 시간 몫으로 끊긴 보정은 커서를 올리지 않는다 — 연속 횟수를 보정 기록에서 세어 응답 · 로그에 남긴다(마지막 수정 작은 4).
    const timeBudgetStreak =
      result.partial && result.skipped.includes("reservations:partial-time-budget")
        ? await countReconcileTimeBudgetStreak(supabase, organizationId ?? null)
        : null;
    if (timeBudgetStreak !== null && timeBudgetStreak >= TIME_BUDGET_STREAK_ALERT) {
      console.error("[beds24/reconcile] time budget streak — reservations cursor not advancing", { organizationId: organizationId ?? null, streak: timeBudgetStreak });
    }

    return {
      status: httpStatus,
      body: {
        ok: !result.partial,
        mode: result.partial
          ? "partial_failure"
          : result.fetchedRows > 0
            ? "success"
            : result.incremental
              ? "no_changes"
              : "no_data",
        ...result,
        roomBlocks,
        unverifiedRecheck,
        ...(scope.missing.length > 0 ? { missingPropertyIds: scope.missing } : {}),
        ...(timeBudgetStreak !== null ? { timeBudgetStreak } : {}),
      },
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "reconcile_failed";
    console.error("[beds24/reconcile] failed", message);
    await recordBeds24ReconciliationEvent({
      supabase,
      httpStatus: 500,
      result: { ...emptyBackfillResult(["reconcile_failed"]), attempted: true, partial: true },
      organizationId: organizationId ?? null,
      errorMessage: message,
    });
    return { status: 500, body: { ok: false, error: "reconcile_failed" } };
  }
}

/**
 * 돌리지 못한 대상(시간 몫 부족 · 그 연결 쿨다운)도 보정 기록에 한 줄 — 「성공」으로 세지 않게 400 이상(시간 503 · 쿨다운 429).
 * 자동화 관제실 · pg_cron 은 http_status < 400 을 성공으로 본다.
 */
async function recordSkippedTarget(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  target: Beds24ReservationTarget,
  reason: Beds24TargetSkipReason,
): Promise<void> {
  await recordBeds24ReconciliationEvent({
    supabase,
    httpStatus: reason === "cooldown" ? 429 : 503,
    result: emptyBackfillResult([`target_skipped:${reason}`]),
    organizationId: target.organizationId,
    errorMessage: `target_skipped:${reason}`,
    extraModes: ["target_skipped", reason],
  });
}

/**
 * 연결 대상 하나 — 그 연결 범위 안에서 숙소를 다시 보고(⑦) 보이는 숙소로만 보정한다. 숙소 목록을 못 읽으면 이번엔 쓰지 않는다
 * (503 기록 · 다음 실행에서 다시).
 */
async function reconcileIntegration(
  supabase: ReturnType<typeof getSupabaseServiceClient>,
  target: Extract<Beds24ReservationTarget, { kind: "integration" }>,
  slot: Beds24TargetSlot,
): Promise<ReconcileRun> {
  let recheck: Awaited<ReturnType<typeof recheckBeds24TargetProperties>>;
  try {
    recheck = await recheckBeds24TargetProperties(target.organizationId, target.integrationId, slot.deadlineMs);
  } catch (error) {
    console.error("[beds24/reconcile] property recheck failed", error instanceof Error ? error.message : "unknown");
    recheck = { ok: false, error: "properties_unavailable" };
  }
  if (!recheck.ok) {
    await recordBeds24ReconciliationEvent({
      supabase,
      httpStatus: 503,
      result: emptyBackfillResult([`property_recheck:${recheck.error}`]),
      organizationId: target.organizationId,
      errorMessage: `property_recheck_failed:${recheck.error}`,
      extraModes: ["property_recheck_failed"],
    });
    return { status: 503, body: { ok: false, error: "property_recheck_failed", reason: recheck.error } };
  }
  return reconcileOne(supabase, target.organizationId, slot, {
    allowed: recheck.allowedPropertyIds,
    missing: recheck.missingPropertyIds,
  });
}

/** 대상의 자격 범위 안에서 돈다 — env 는 바깥 범위를 비우고 기본 회사 이름으로, 연결은 그 연결 범위. */
function inTargetScope<V>(target: Beds24ReservationTarget, fn: () => Promise<V>, deadlineMs?: number): Promise<V> {
  return target.kind === "env"
    ? runAsBeds24Env(target.organizationId, fn)
    : withBeds24Credential(beds24IntegrationCredential(target.organizationId, target.integrationId, { deadlineMs }), fn);
}

async function handle(request: NextRequest) {
  const routeStartedAt = performance.now();
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }

  const auth = await authorize(request);
  if (!auth.ok) {
    return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ ok: false, error: "invalid_organization_id" }, { status: 400 });
  }

  const supabase = getSupabaseServiceClient();

  let plan: Awaited<ReturnType<typeof resolveBeds24ReservationTargets>>;
  try {
    plan = await resolveBeds24ReservationTargets(supabase, organizationIdParam);
  } catch (error) {
    console.error("[beds24/reconcile] target lookup failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "target_lookup_failed" }, { status: 500 });
  }
  // 건너뛴 대상(다시 연결 필요 · env 없음 · 기본 회사 미설정)이 있으면 초록으로 끝내지 않는다 — 크론 감시가 잡게.
  const hasSkips = plan.skipped.length > 0;
  if (plan.targets.length === 0) {
    return NextResponse.json(
      { ok: !hasSkips, mode: "no_targets", skippedTargets: plan.skipped },
      { status: hasSkips ? 207 : 200 },
    );
  }

  // 대상마다 차례로 — env 는 기본 회사 하나로 회사 범위(회사 없이 돌면 다른 회사 예약을 env 토큰으로 다시 읽어 취소할 수 있다),
  // 연결은 그 연결 범위 · 그 회사로 고정. 시간은 대상마다 몫으로 나누고(0-C-2b-2), 순서는 실행마다 한 칸씩 돌린다.
  // 트리거(pg_cron = Vault 토큰 · Vercel Cron · 그 밖 CRON_SECRET)를 회전에 섞는다 — 같은 6시간 안의 세 크론이 같은 회사부터 시작하지 않게.
  const trigger =
    auth.via === "vault_token"
      ? "pg_cron"
      : (request.headers.get("user-agent") ?? "").startsWith("vercel-cron")
        ? "vercel_cron"
        : undefined;
  const ordered = rotateBeds24Targets(plan.targets, beds24RotationOffset(Date.now(), RECONCILE_ROTATION_PERIOD_MS, trigger));
  const runs = await runBeds24Targets(
    ordered,
    (target, slot) =>
      inTargetScope(
        target,
        () =>
          target.kind === "env"
            ? reconcileOne(supabase, target.organizationId, slot)
            : reconcileIntegration(supabase, target, slot),
        slot.deadlineMs,
      ),
    {
      deadlineMs: routeStartedAt + UNVERIFIED_RECHECK_ROUTE_DEADLINE_MS,
      now: () => performance.now(),
      // 그 연결이 쿨다운 중이면 돌리지 않는다 — 바쁜 회사 하나가 남은 시간을 429 로 쓰지 않게. 확인 실패는 돈다(보정은 안전망).
      skip: async (target) => {
        try {
          return (await inTargetScope(target, () => getBeds24Cooldown(supabase))).active ? "cooldown" : null;
        } catch {
          return null;
        }
      },
    },
  );
  for (const run of runs) {
    if (!run.ok && run.skipped) await recordSkippedTarget(supabase, run.target, run.skipped);
  }
  const outcomes: ReconcileRun[] = runs.map((run) =>
    run.ok
      ? run.value
      : run.skipped
        ? { status: 207, body: { ok: false, skipped: run.skipped } }
        : { status: 500, body: { ok: false, error: "reconcile_failed" } },
  );

  if (outcomes.length === 1) {
    const [only] = outcomes;
    const status = hasSkips && only.status === 200 ? 207 : only.status;
    return NextResponse.json(
      { ...only.body, ...(hasSkips ? { ok: false } : {}), skippedTargets: plan.skipped },
      { status },
    );
  }
  const allOk = !hasSkips && outcomes.every((o) => o.status === 200);
  return NextResponse.json(
    {
      ok: allOk,
      mode: "multi_target",
      targets: runs.map((run, i) => ({
        kind: run.target.kind,
        organizationId: run.target.organizationId,
        integrationId: run.target.kind === "integration" ? run.target.integrationId : null,
        status: outcomes[i].status,
        ...(run.ok && run.timedOut ? { timedOut: true } : {}),
        ...outcomes[i].body,
      })),
      skippedTargets: plan.skipped,
    },
    { status: allOk ? 200 : 207 },
  );
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
