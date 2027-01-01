import { NextResponse, type NextRequest } from "next/server";
import { runAttendanceReminders } from "@/lib/notifications/attendance-reminders";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { authorizeCronSecretOrVaultToken } from "@/lib/cron-token-auth";

// 예약 실행 근태 알림/이상 평가기(Step 14): 근무자 퇴근 미등록 알림(회사 시간대 · 회사 기준 시각, 기본 18:30 · 그 회사
// 날짜당 1회) + 관리자용 미완료/오래된 세션 경고. 시간 기반이라 사용자 동작이 트리거하지 않는다.
//
// N1(2026-12-10): pg_cron `attendance_reminders_tick`(30분마다, `202612200101_n1_notification_engine.sql`)이 Vault 토큰으로
// 부른다 — 알림 보내기와 같은 `notification_dispatch_cron_token_ok`. 사람 · 외부 크론은 `CRON_SECRET`. 둘 다
// `Authorization: Bearer` 헤더만(주소의 `?secret=` 은 기록에 남아 받지 않는다, 2026-11-11).
//
// 열린 근무 읽기에 실패하면 500(`reminders_failed`) — 「정상, 0건」으로 끝내지 않는다. 다음 틱이 같은 dedupe 키로 다시 한다.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function isUuid(value: string | null) {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

async function handle(request: NextRequest) {
  const auth = await authorizeCronSecretOrVaultToken(
    request,
    () => getSupabaseServiceClient(),
    "notification_dispatch_cron_token_ok",
    "attendance/reminders",
  );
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

  try {
    const result = await runAttendanceReminders(getSupabaseServiceClient(), {
      organizationId: organizationIdParam ?? undefined,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    // 오류 객체를 통째로 남기지 않는다(DB 오류 글에 줄 값이 섞일 수 있다) — 글만. 열린 근무 읽기 실패는 코드만 담아 던진다.
    console.error("[attendance/reminders] failed", error instanceof Error ? error.message : "unknown");
    return NextResponse.json({ ok: false, error: "reminders_failed" }, { status: 500 });
  }
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
