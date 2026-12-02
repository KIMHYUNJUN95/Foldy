import { NextResponse, type NextRequest } from "next/server";
import { backfillBeds24Reservations } from "@/lib/beds24/reservations-backfill";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { syncBeds24RoomBlocks, type RoomBlockSyncResult } from "@/lib/beds24/room-blocks-sync";
import {
  recheckUnverifiedBeds24Reservations,
  unverifiedRecheckBudgetMs,
  type UnverifiedRecheckResult,
} from "@/lib/beds24/unverified-recheck";
import { recordBeds24ReconciliationEvent } from "@/lib/beds24/webhook-events";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";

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

  try {
    const result = await backfillBeds24Reservations(supabase, {
      organizationId: organizationIdParam ?? undefined,
    });

    // 캘린더 블락도 같은 주기로 맞춘다. 블락은 웹훅이 아예 없어서(예약이 아니라 인벤토리
    // 오버라이드다) **이 경로가 유일한 입구다** — 예약처럼 「웹훅이 주 경로, 여기는 안전망」이
    // 아니라 여기서 안 가져오면 영영 안 들어온다.
    //
    // 예약 정합성과 성패를 묶지 않는다. 블락을 못 읽었다고 예약 결과까지 실패로 보고하면
    // 워크플로가 빨간불이 되어 「예약이 안 들어온다」는 진짜 신호가 묻힌다.
    let roomBlocks: RoomBlockSyncResult | null = null;
    try {
      roomBlocks = await syncBeds24RoomBlocks(supabase, {
        organizationId: organizationIdParam ?? undefined,
      });
    } catch (error) {
      console.error("[beds24/reconcile] room block sync failed", error);
      roomBlocks = null;
    }

    // 「확인 못 함」 표시 예약 다시 읽기 — 증분(`modifiedFrom`)은 Beds24 에서 안 바뀐 예약(지어낸 배달)을 다시 읽지 않아
    // 표시가 영영 남는다. 블락 뒤에 둔다(블락은 이 경로가 유일한 입구라 먼저). 실패해도 정합 결과와 묶지 않는다.
    // 예산은 라우트가 쓴 시간에 맞춘다(`min(15초, 45초 − 지난 시간)`) — 8초가 안 남으면 건너뛰고 `skipped_time`.
    let unverifiedRecheck: UnverifiedRecheckResult | null = null;
    try {
      const budgetMs = unverifiedRecheckBudgetMs(performance.now() - routeStartedAt);
      unverifiedRecheck =
        budgetMs === null
          ? { candidates: 0, cleared: 0, cancelled: 0, unavailable: 0, leftoverMarked: 0, stoppedReason: "skipped_time" }
          : await recheckUnverifiedBeds24Reservations(supabase, {
              organizationId: organizationIdParam ?? undefined,
              budgetMs,
            });
    } catch (error) {
      console.error("[beds24/reconcile] unverified recheck failed", error instanceof Error ? error.message : "unknown");
    }

    const httpStatus = result.partial ? 207 : 200;
    await recordBeds24ReconciliationEvent({
      supabase,
      httpStatus,
      result,
      organizationId: organizationIdParam ?? null,
    });

    return NextResponse.json(
      {
        ok: !result.partial,
        // 증분에서 0건은 **정상**이다(바뀐 게 없는 날). 창 훑기에서 0건이라야 이상 신호다.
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
      },
      { status: httpStatus },
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "reconcile_failed";
    console.error("[beds24/reconcile] failed", error);
    await recordBeds24ReconciliationEvent({
      supabase,
      httpStatus: 500,
      result: {
        attempted: true,
        incremental: false,
        endpointTried: null,
        from: "",
        toExclusive: "",
        partial: true,
        failedPageUrl: null,
        fetchedRows: 0,
        upsertedRows: 0,
        cancelledUpsertedRows: 0,
        skippedRows: 0,
        recoveredRows: 0,
        skipped: ["reconcile_failed"],
        skippedReasons: [],
      },
      organizationId: organizationIdParam ?? null,
      errorMessage: message,
    });
    return NextResponse.json({ ok: false, error: "reconcile_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
