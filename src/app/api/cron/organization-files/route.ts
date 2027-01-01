import { NextResponse, type NextRequest } from "next/server";
import { requestMatchesSecret } from "@/lib/api-secret";
import { purgePendingOrganizationFiles } from "@/lib/organization-files/purge";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// 지운 회사의 저장소 파일 정리 — 하루 한 번(vercel.json) 남은 작업을 이어서 한다. 규칙은 src/lib/organization-files/purge.ts.
// CRON_SECRET 으로 인증한다 — 익명 호출자가 돌릴 수 없다.

export const dynamic = "force-dynamic";
export const maxDuration = 300;
const BUDGET_MS = 240_000;

async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return NextResponse.json({ error: "not_found", ok: false }, { status: 404 });
  if (!requestMatchesSecret(request, [cronSecret])) return NextResponse.json({ error: "forbidden", ok: false }, { status: 403 });

  const totals = await purgePendingOrganizationFiles(getSupabaseServiceClient(), Date.now() + BUDGET_MS);
  if (!totals) return NextResponse.json({ error: "purge_failed", ok: false }, { status: 500 });
  const ok = totals.failed === 0;
  return NextResponse.json({ ...totals, ok }, { status: ok ? 200 : 500 });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
