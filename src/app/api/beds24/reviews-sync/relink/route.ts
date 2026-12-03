import { NextResponse, type NextRequest } from "next/server";

import { relinkReviewRooms } from "@/lib/beds24/review-room-relink";
import { withBeds24OrganizationCredential } from "@/lib/beds24/sync-targets-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { requestMatchesSecret } from "@/lib/api-secret";

/**
 * 객실이 비어 있는 외부 리뷰를 **일회성으로 전량 재연결**한다.
 *
 * 상시 경로는 `syncOrganizationReviews` 안에서 매 주기 자동으로 돈다(45일 이내만 Beds24 조회).
 * 이 라우트는 그 나이 제한 없이 **과거 전량**을 한 번 훑기 위한 것이다 — 2026-08-07 기준
 * Booking 리뷰 165/253 이 객실 미연결이었고, 그중 128건은 체크인 2026-04-22 이전이라
 * `reservations` 백필 창 밖에 있었다.
 *
 * **같은 함수를 부른다.** 백필용 로직을 따로 만들지 않는 이유는 두 벌이 되는 순간 한쪽만
 * 고쳐지기 때문이다. 차이는 인자 두 개(`lookupMaxAgeDays: null`, 요청 상한)뿐이다.
 *
 * 크레딧: `apiReference` 40개를 한 요청에 실을 수 있어 실측 128건 = 4요청 = 4크레딧이었다.
 *
 * 인증은 `CRON_SECRET` 만 — 아래 `authorize`.
 */

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** 일회성 백필의 요청 상한. 40건/요청이라 1,600건까지 한 번에 덮는다. */
const MAX_LOOKUP_REQUESTS = 40;

/**
 * `CRON_SECRET`(`Authorization: Bearer`)만 받는다. 정기 호출자가 없는 일회성 라우트라 Beds24 웹훅 비밀값은
 * 받지 않는다(2026-11-13) — 그 값은 Beds24 웹훅 설정 화면에 보인다. 쿼리로도 받지 않는다(접속 기록에 남는다).
 */
function authorize(request: NextRequest): { ok: true } | { ok: false; status: number } {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return { ok: false, status: 404 };
  return requestMatchesSecret(request, [cronSecret]) ? { ok: true } : { ok: false, status: 403 };
}

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function handle(request: NextRequest) {
  const auth = authorize(request);
  if (!auth.ok) {
    return NextResponse.json(
      { ok: false, error: auth.status === 404 ? "not_found" : "forbidden" },
      { status: auth.status },
    );
  }

  const organizationIdParam = request.nextUrl.searchParams.get("organizationId");
  if (organizationIdParam && !isUuid(organizationIdParam)) {
    return NextResponse.json({ ok: false, error: "invalid_organization_id" }, { status: 400 });
  }

  // `skipLookup=1` 이면 Beds24 를 부르지 않는다 — 크레딧 0으로 DB 안에서만 재연결한다.
  //
  // **`dryRun` 이라 부르지 않는다.** 이 경로도 DB 는 쓴다(예약 인덱스로 채울 수 있는 건 채운다).
  // `dryRun` 이라고 이름 붙이면 «아무것도 안 바뀐다»로 읽혀서, 미리보기인 줄 알고 눌렀다가
  // 실제로 데이터가 바뀌는 사고가 난다. 이름은 하는 일 그대로여야 한다.
  const skipLookup = /^(1|true|yes|on)$/i.test(request.nextUrl.searchParams.get("skipLookup") ?? "");

  let organizationIds: string[];
  if (organizationIdParam) {
    organizationIds = [organizationIdParam];
  } else {
    const supabase = getSupabaseServiceClient();
    const { data, error } = await supabase
      .from("organizations")
      .select("id")
      .eq("status", "active")
      .order("created_at", { ascending: true });
    if (error) {
      console.error("[beds24/reviews-sync/relink] organization lookup failed", error.message);
      return NextResponse.json({ ok: false, error: "organization_lookup_failed" }, { status: 500 });
    }
    organizationIds = ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  }

  const results = [];
  for (const organizationId of organizationIds) {
    const run = (allowLookup: boolean) =>
      relinkReviewRooms({
        organizationId,
        // 나이 제한 없음 — 이 라우트의 존재 이유가 «과거 전량»이다.
        lookupMaxAgeDays: null,
        allowLookup,
        maxLookupRequests: MAX_LOOKUP_REQUESTS,
      });
    if (skipLookup) {
      results.push({ organizationId, ...(await run(false)) });
      continue;
    }
    // Beds24 조회는 그 회사 자격 범위 안에서만(PMS 0-C-2b-2 ⑨). 연결이 없으면 DB 안 재연결만.
    const scoped = await withBeds24OrganizationCredential(getSupabaseServiceClient(), organizationId, () => run(true));
    if (scoped.ok) results.push({ organizationId, ...scoped.value });
    else results.push({ organizationId, lookupSkipped: scoped.reason, ...(await run(false)) });
  }

  return NextResponse.json({ ok: true, skipLookup, results });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
