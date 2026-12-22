import { NextResponse, type NextRequest } from "next/server";
import { requestMatchesSecret } from "@/lib/api-secret";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

// 「유라에게 묻기」 — 회사에서 빠진 사람의 대화 정리(docs/product/51b-yura-chat-design.md §8 결정 3).
// 하루 한 번(vercel.json): 빠진 것을 처음 본 날을 남기고(`orphaned_at`), 다시 들어온 사람은 표시를 지우고,
// 30일이 지난 대화 · 글 · 기억을 지운다. 판정 · 삭제는 DB 함수 `yura_cleanup_orphans` 한 곳에서 한다(모든 회사 공통).
// CRON_SECRET 으로 인증한다 — 익명 호출자가 돌릴 수 없다.

export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  if (!cronSecret) return NextResponse.json({ error: "not_found", ok: false }, { status: 404 });
  if (!requestMatchesSecret(request, [cronSecret])) return NextResponse.json({ error: "forbidden", ok: false }, { status: 403 });

  const { data, error } = await getSupabaseServiceClient().rpc("yura_cleanup_orphans", {});
  if (error || !data || typeof data !== "object") {
    console.error("[yura-cleanup] failed", error?.code ?? "no_result");
    return NextResponse.json({ error: "cleanup_failed", ok: false }, { status: 500 });
  }
  const counts = data as Record<string, unknown>;
  const count = (key: string) => (typeof counts[key] === "number" ? (counts[key] as number) : 0);
  return NextResponse.json({ cleared: count("cleared"), deleted: count("deleted"), marked: count("marked"), ok: true });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
