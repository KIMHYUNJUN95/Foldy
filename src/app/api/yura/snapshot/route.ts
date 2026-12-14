import { NextResponse } from "next/server";
import { readYuraSnapshot } from "@/lib/ai-yura/yura-server";

/**
 * 떠 있는 유라 한 장(GET) — 60초 폴링용. 서버 액션은 한 줄로 이어져 사용자 저장을 늦추고 새로고침을 부를 수 있어 읽기 전용 GET 으로.
 * 권한 · 회사 AI 판정은 `readYuraSnapshot()` 안에서, 안 되면 숨김 JSON(200 · redirect 없음). 51a §8.
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const snapshot = await readYuraSnapshot();
  return NextResponse.json(snapshot, { headers: { "Cache-Control": "private, no-store" } });
}
