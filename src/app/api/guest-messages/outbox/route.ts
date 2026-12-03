import { NextResponse, type NextRequest } from "next/server";
import { authorizeGuestMessagesCron } from "@/lib/guest-messages/cron-auth";
import { isGuestMessageSendEnabled, outboxDeadlineFrom, rotateOrganizations, runGuestOutbox } from "@/lib/guest-messages/outbox-runner";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// 손님 메시지 발송 큐 한 바퀴 — docs/product/47-guest-messaging.md §4-1 · 2단계.
//
// 답장은 보내기 직후 `after()` 에서 바로 보낸다. 이 라우트는 **밀린 줄**(429 · 보내기 전 실패 뒤 다시 시도 시각이 된 줄)을 보내는 자리다.
// 정기 실행은 Supabase pg_cron 5분(`202611130006_guest_messages_cron.sql`, **운영 미적용** — 보낼 줄이 있을 때만 부름). vercel.json 에는 없다.
// 인가: `Authorization: Bearer <CRON_SECRET 또는 pg_cron 토큰>`(`authorizeGuestMessagesCron`). 둘 다 없으면 닫힌 채(404). 발송이 꺼져 있으면 아무것도 안 한다.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: NextRequest) {
  // 마감은 함수 시작부터 잰다 — 조직마다 다시 세면 60초를 넘긴다(`outboxDeadlineFrom`).
  const deadlineMs = outboxDeadlineFrom(Date.now());
  const auth = await authorizeGuestMessagesCron(request, getSupabaseServiceClient);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });
  if (!isGuestMessageSendEnabled()) return NextResponse.json({ ok: true, disabled: true }, { status: 202 });

  const supabase = getSupabaseServiceClient();
  const orgs = await supabase.from("organizations").select("id").eq("status", "active");
  if (orgs.error) {
    console.error("[guest-messages/outbox] organization lookup failed", orgs.error.message);
    return NextResponse.json({ ok: false, error: "organization_lookup_failed" }, { status: 500 });
  }
  const results: Array<{ organizationId: string; ran: boolean; reason?: string; error?: string }> = [];
  // 실행마다 시작 회사를 바꾼다 — 시간 한도에 걸려도 늘 같은 회사가 밀리지 않게.
  const organizationIds = rotateOrganizations(((orgs.data ?? []) as Array<{ id: string }>).map((row) => row.id), Date.now());
  for (const id of organizationIds) {
    if (Date.now() >= deadlineMs) {
      // 남은 조직은 다음 실행(5분)이 집는다.
      results.push({ organizationId: id, ran: false, reason: "time_budget" });
      continue;
    }
    try {
      const result = await runGuestOutbox(supabase, id, { deadlineMs });
      results.push({ organizationId: id, ran: result.ran, ...(result.ran ? {} : { reason: result.reason }) });
    } catch (error) {
      console.error("[guest-messages/outbox] run failed", error instanceof Error ? error.message : "unknown");
      results.push({ organizationId: id, ran: false, error: "run_failed" });
    }
  }
  const failed = results.some((row) => row.error);
  const skipped = results.filter((row) => row.reason === "time_budget").length;
  return NextResponse.json({ ok: !failed, skipped, results }, { status: failed ? 207 : 200 });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
