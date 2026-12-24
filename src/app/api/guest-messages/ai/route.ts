import { NextResponse, type NextRequest } from "next/server";
import { runAutoReplies } from "@/lib/ai/auto-reply-run";
import { authorizeGuestMessagesCron } from "@/lib/guest-messages/cron-auth";
import {
  autoPlanDeadlineFrom,
  isGuestMessageSendEnabled,
  outboxDeadlineFrom,
  rotateOrganizations,
  runGuestOutbox,
} from "@/lib/guest-messages/outbox-runner";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// AI 자동 응답 한 바퀴 — docs/product/51d-ai-auto-reply.md §5.
//
// 자동 응답을 시작한 회사마다: 새 고객 글 고르기 → 답 만들기 → 나누기 → 때 된 답을 큐에 넣기 → 직원 답과 비교 → 하루 한 번 내리기
// (`runAutoReplies`). 큐에 넣은 답이 있으면 기존 발송 작업 한 바퀴(직원 답장 · 자동 안내 다음에 AI 답). Beds24 는 그 발송 작업만 부른다.
// 플랫폼 스위치 `GUEST_AI_AUTO_SEND_ENABLED=1` 이 아니면 비교만 하고 큐에 넣지 않는다.
// 정기 실행은 Supabase pg_cron 1분(`202702080102_ai_auto_reply_run.sql`, 할 일이 있는 회사가 있을 때만 부름).
// 인가: `Authorization: Bearer <CRON_SECRET 또는 pg_cron 토큰>`(`authorizeGuestMessagesCron`). 둘 다 없으면 닫힌 채(404), 틀리면 403.
// `?organizationId=` 를 주면 그 조직만. 여러 조직은 실행마다 시작 회사를 바꾸고, 마감이 지나면 남은 조직은 건너뛴다(응답 `skipped`).

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handle(request: NextRequest) {
  const startMs = Date.now();
  const deadlineMs = outboxDeadlineFrom(startMs);
  // 새 회사 · 새 답을 시작하지 않는 시각 — 남은 일은 다음 실행(1분)이 집는다.
  const workDeadlineMs = autoPlanDeadlineFrom(startMs);
  const auth = await authorizeGuestMessagesCron(request, getSupabaseServiceClient);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });

  const only = request.nextUrl.searchParams.get("organizationId");
  if (only !== null && !UUID_RE.test(only)) return NextResponse.json({ ok: false, error: "invalid_organization" }, { status: 400 });

  const supabase = getSupabaseServiceClient();
  let organizationIds: string[];
  if (only) {
    organizationIds = [only];
  } else {
    // 시작한 회사만(시작 전 회사는 읽지도 않는다) — 그 가운데 쓰는 중인 회사. 회사 전부를 보는 읽기는 DB 함수 하나로.
    const started = await supabase.rpc("ai_auto_reply_started_orgs");
    if (started.error || !Array.isArray(started.data)) {
      console.error("[guest-messages/ai] organization lookup failed", started.error?.code ?? "unknown");
      return NextResponse.json({ ok: false, error: "organization_lookup_failed" }, { status: 500 });
    }
    organizationIds = rotateOrganizations(
      (started.data as unknown[]).filter((id): id is string => typeof id === "string" && UUID_RE.test(id)),
      startMs,
      // 이 작업은 1분마다 돈다 — 시작 회사도 1분마다 바꾼다(뒤쪽 회사가 계속 밀리지 않게).
      60_000,
    );
  }

  const sendEnabled = isGuestMessageSendEnabled();
  const results: Array<Record<string, unknown>> = [];
  let skipped = 0;
  for (const organizationId of organizationIds) {
    if (Date.now() >= workDeadlineMs) {
      skipped += 1;
      results.push({ organizationId, skipped: "time_budget" });
      continue;
    }
    try {
      const run = await runAutoReplies(supabase, organizationId, { deadlineMs: workDeadlineMs });
      let outbox: unknown = null;
      if (run.queued > 0) {
        const orgSendEnabled = sendEnabled && (await isGuestMessageSendEnabledForOrg(supabase, organizationId));
        if (!orgSendEnabled) outbox = "send_disabled";
        else if (Date.now() >= deadlineMs) outbox = "time_budget";
        else {
          const sent = await runGuestOutbox(supabase, organizationId, { deadlineMs, enabled: orgSendEnabled });
          outbox = sent.ran ? sent : sent.reason;
        }
      }
      results.push({ organizationId, ...run, outbox });
    } catch (error) {
      console.error("[guest-messages/ai] run failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
      results.push({ organizationId, error: "run_failed" });
    }
  }
  if (skipped > 0) console.warn("[guest-messages/ai] organizations skipped — time budget", { skipped });
  const failed = results.some((row) => row.error || (typeof row.failed === "number" && row.failed > 0));
  return NextResponse.json({ ok: !failed, sendEnabled, skipped, results }, { status: failed ? 207 : 200 });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
