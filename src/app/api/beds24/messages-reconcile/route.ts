import { after, NextResponse, type NextRequest } from "next/server";
import { withGuestMessagesOrganizationCredential } from "@/lib/beds24/sync-targets-server";
import { isBeds24SyncPaused } from "@/lib/beds24/sync-control";
import { authorizeGuestMessagesCron } from "@/lib/guest-messages/cron-auth";
import { isReconcileFailure } from "@/lib/guest-messages/reconcile";
import { reconcileGuestMessagesByTarget } from "@/lib/guest-messages/reconcile-targets";
import { EMOJI_REPAIR_DEFAULT_BOOKINGS, EMOJI_REPAIR_MAX_BOOKINGS, repairEmojiDamagedMessages } from "@/lib/guest-messages/emoji-repair";
import { isEmojiRepairFailure, parseEmojiRepairSince } from "@/lib/guest-messages/emoji-heal";
import { copyGuestMessageMediaForOrganizations } from "@/lib/guest-messages/media-copy-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// 손님 메시지 보정 조회 트리거 — docs/product/47-guest-messaging.md §4-0-1.
//
// 한 번 부르면 대상마다(기본 회사 env 한 번 + 회사 연결마다 한 번 — 0-C-2b-1 `reconcileGuestMessagesByTarget`) 그 계정을
// 읽어 예약마다 조직을 정해 넣는다. 연결 대상은 그 연결의 회사로만 넣는다.
// 정기 실행은 Supabase pg_cron 15분(`202611130006_guest_messages_cron.sql`, **운영 미적용**). vercel.json 에는 없다.
// 인가: `Authorization: Bearer <CRON_SECRET 또는 pg_cron 토큰>`(`authorizeGuestMessagesCron`) — Beds24 웹훅 시크릿은 받지 않는다
// (웹훅 주소에 실려 다니는 값이라). 둘 다 없으면 닫힌 채(404).
//
// 되살리기 모드(47 §4-0-3): `?mode=repair&organizationId=<uuid>&since=<YYYY-MM-DD 도쿄 날짜 | 앞 응답의 nextCursor>&limit=<1~50>` —
// 이모지가 「?」로 가려진 옛 줄을 예약마다 API 로 다시 읽어 고친다(맞을 때만 쓴다 — 다시 돌려도 같다). 응답의 `nextCursor` 가 null 이면 끝.
// 한 번에 45초 예산 — 넘으면 `stoppedEarly: "time_budget"` + 커서. 없는 · 활성이 아닌 조직은 404.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isUuid(value: string | null) {
  return !!value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function handle(request: NextRequest) {
  // 인가가 먼저 — 멈춤 상태도 인가된 호출에만 알려 준다(2026-12-03 점검 수정).
  const auth = await authorizeGuestMessagesCron(request, getSupabaseServiceClient);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.status === 404 ? "not_found" : "forbidden" },
      { status: auth.status },
    );
  }
  if (isBeds24SyncPaused()) {
    return NextResponse.json({ ok: true, paused: true }, { status: 202 });
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ ok: false, error: "invalid_organization_id" }, { status: 400 });
  }

  if (request.nextUrl.searchParams.get("mode") === "repair") {
    if (!organizationIdParam) return NextResponse.json({ ok: false, error: "organization_id_required" }, { status: 400 });
    const since = parseEmojiRepairSince(request.nextUrl.searchParams.get("since"));
    if (!since) return NextResponse.json({ ok: false, error: "invalid_since" }, { status: 400 });
    const sinceId = request.nextUrl.searchParams.get("sinceId");
    if (sinceId !== null && !isUuid(sinceId)) return NextResponse.json({ ok: false, error: "invalid_since_id" }, { status: 400 });
    const limitParam = request.nextUrl.searchParams.get("limit");
    const limit = limitParam === null ? EMOJI_REPAIR_DEFAULT_BOOKINGS : Number(limitParam);
    if (!Number.isInteger(limit) || limit < 1 || limit > EMOJI_REPAIR_MAX_BOOKINGS) {
      return NextResponse.json({ ok: false, error: "invalid_limit" }, { status: 400 });
    }
    try {
      // 그 회사 손님 메시지 자격 범위 안에서(PMS 0-C-2b-2 ⑨).
      const scoped = await withGuestMessagesOrganizationCredential(organizationIdParam, () =>
        repairEmojiDamagedMessages(organizationIdParam, { since, sinceId, maxBookings: limit }),
      );
      if (!scoped.ok) return NextResponse.json({ ok: false, error: "no_connection", reason: scoped.reason }, { status: 409 });
      const result = scoped.value;
      if (result.skipped === "organization") {
        return NextResponse.json({ ok: false, error: "organization_not_found" }, { status: 404 });
      }
      // 시간 · 요청 예산으로 멈춘 것만 정상(200) — `nextCursor` · `nextCursorId` 로 이어 부른다. 207 이면 반복을 멈춘다.
      const failed = isEmojiRepairFailure(result);
      return NextResponse.json({ ok: !failed, mode: "repair", result }, { status: failed ? 207 : 200 });
    } catch (error) {
      console.error("[guest-messages/emoji-repair] run failed", error instanceof Error ? error.message : "unknown");
      return NextResponse.json({ ok: false, error: "repair_failed" }, { status: 500 });
    }
  }

  let organizationIds: string[];
  if (organizationIdParam) {
    organizationIds = [organizationIdParam];
  } else {
    const orgs = await getSupabaseServiceClient()
      .from("organizations")
      .select("id")
      .eq("status", "active")
      .order("created_at", { ascending: true });
    if (orgs.error) {
      console.error("[guest-messages/reconcile] organization lookup failed", orgs.error.message);
      return NextResponse.json({ ok: false, error: "organization_lookup_failed" }, { status: 500 });
    }
    organizationIds = ((orgs.data ?? []) as Array<{ id: string }>).map((row) => row.id);
  }

  try {
    const { result, failedTargets, skipped, timeBudgetSkipped } = await reconcileGuestMessagesByTarget(organizationIds, {
      supabase: getSupabaseServiceClient(),
    });
    const failed = isReconcileFailure(result) || failedTargets > 0;
    // 새로 들어온 Airbnb 사진 복사(47 §5-8) — 응답 뒤, 작게. 밀린 것은 사진 가져오기 라우트가 맡는다.
    const mediaOrgs = Object.entries(result.organizations)
      .filter(([, bucket]) => bucket.inserted > 0)
      .map(([id]) => id);
    if (mediaOrgs.length > 0) {
      after(() =>
        copyGuestMessageMediaForOrganizations(getSupabaseServiceClient(), mediaOrgs, { limit: 10, budgetMs: 30_000 }),
      );
    }
    // 시간 몫이 모자라 돌지 못한 대상(timeBudgetSkipped)은 실패가 아니다 — 다음 15분 실행이 순서를 돌려 먼저 돈다.
    return NextResponse.json(
      { ok: !failed, result, failedTargets, skipped, timeBudgetSkipped },
      { status: failed ? 207 : 200 },
    );
  } catch (error) {
    // 자세한 오류는 서버 로그에만 — 응답에는 정해진 코드만.
    console.error("[guest-messages/reconcile] run failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "reconcile_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
