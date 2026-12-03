import { NextResponse, type NextRequest } from "next/server";
import { runAutoMessagePlanner } from "@/lib/guest-messages/auto-scheduler";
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

// 손님 메시지 자동 안내 한 바퀴 — docs/product/47-guest-messaging.md §5-6.
//
// 조직마다: 계획(실행 줄 만들기 · 고치기) → 발송이 켜져 있으면(env GUEST_MESSAGES_SEND_ENABLED=1 AND 회사 칸 guest_messages_send_enabled) 보낼 시각이 된 줄을 큐에 넣고 →
// 기존 발송 작업 한 바퀴(직원 답장 먼저 · 자동 안내는 같은 POST 로 묶음 · 크레딧 선). Beds24 는 그 발송 작업만 부른다.
// 정기 실행은 Supabase pg_cron 5분(`202611130006_guest_messages_cron.sql`, **운영 미적용** — 켜 둔 규칙이 있을 때만 부름). vercel.json 에는 없다.
// 인가: `Authorization: Bearer <CRON_SECRET 또는 pg_cron 토큰>`(`authorizeGuestMessagesCron`). 둘 다 없으면 닫힌 채(404), 틀리면 403.
// `?organizationId=` 를 주면 그 조직만. 여러 조직은 실행마다 시작 회사를 바꾸고(`rotateOrganizations`), 계획 마감(`autoPlanDeadlineFrom`)이
// 지나면 남은 조직은 건너뛴다(응답 `skipped` — 다음 실행이 집는다). 회사마다 계획에 걸린 시간은 `planMs`, 가장 긴 값은 `maxPlanMs`
// (건너뛴 회사가 있으면 경고 로그에도) — 어느 회사가 시간을 먹는지 보이게.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function handle(request: NextRequest) {
  // 보내기 마감은 함수 시작부터 잰다(`outboxDeadlineFrom`). 지나면 큐에 넣기만 하고, 보내기는 발송 라우트 다음 실행이 한다.
  const startMs = Date.now();
  const deadlineMs = outboxDeadlineFrom(startMs);
  // 새 조직의 계획을 시작하지 않는 시각 — 남은 조직은 다음 실행(5분)이 집는다(응답에 skipped 수).
  const planDeadlineMs = autoPlanDeadlineFrom(startMs);
  const auth = await authorizeGuestMessagesCron(request, getSupabaseServiceClient);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.status === 404 ? "not_found" : "forbidden" }, { status: auth.status });

  const only = request.nextUrl.searchParams.get("organizationId");
  if (only !== null && !UUID_RE.test(only)) return NextResponse.json({ ok: false, error: "invalid_organization" }, { status: 400 });

  const supabase = getSupabaseServiceClient();
  let organizationIds: string[];
  if (only) {
    organizationIds = [only];
  } else {
    const orgs = await supabase.from("organizations").select("id").eq("status", "active");
    if (orgs.error) {
      console.error("[guest-messages/auto] organization lookup failed", orgs.error.message);
      return NextResponse.json({ ok: false, error: "organization_lookup_failed" }, { status: 500 });
    }
    // 실행마다 시작 회사를 바꾼다 — 시간 한도에 걸려도 늘 같은 회사가 밀리지 않게.
    organizationIds = rotateOrganizations(((orgs.data ?? []) as Array<{ id: string }>).map((row) => row.id), startMs);
  }

  // 플랫폼 스위치(env) AND 회사 칸(organization_settings.guest_messages_send_enabled) — PMS 0-A-1 ④.
  const sendEnabled = isGuestMessageSendEnabled();
  const results: Array<Record<string, unknown>> = [];
  let skipped = 0;
  let maxPlanMs = 0;
  for (const organizationId of organizationIds) {
    if (Date.now() >= planDeadlineMs) {
      skipped += 1;
      results.push({ organizationId, skipped: "time_budget" });
      continue;
    }
    try {
      const orgSendEnabled = sendEnabled && (await isGuestMessageSendEnabledForOrg(supabase, organizationId));
      const planStartedMs = Date.now();
      const plan = await runAutoMessagePlanner(supabase, organizationId, { enqueue: orgSendEnabled });
      const planMs = Date.now() - planStartedMs;
      maxPlanMs = Math.max(maxPlanMs, planMs);
      const outbox =
        orgSendEnabled && plan.enqueued > 0
          ? Date.now() >= deadlineMs
            ? ({ ran: false, reason: "time_budget" } as const)
            : await runGuestOutbox(supabase, organizationId, { deadlineMs, enabled: orgSendEnabled })
          : null;
      results.push({ organizationId, sendEnabled: orgSendEnabled, ...plan, planMs, outbox: outbox?.ran ? outbox : (outbox?.reason ?? null) });
    } catch (error) {
      console.error("[guest-messages/auto] run failed", error instanceof Error ? error.message : "unknown");
      results.push({ organizationId, error: "run_failed" });
    }
  }
  if (skipped > 0) console.warn("[guest-messages/auto] organizations skipped — time budget", { skipped, maxPlanMs });
  const failed = results.some((row) => row.error || (typeof row.writeErrors === "number" && row.writeErrors > 0));
  return NextResponse.json({ ok: !failed, sendEnabled, skipped, maxPlanMs, results }, { status: failed ? 207 : 200 });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
