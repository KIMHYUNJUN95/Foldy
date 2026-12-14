import { NextResponse } from "next/server";
import { getServicePauseState } from "@/lib/service-pause/state";

/**
 * 서비스 점검 상태 — 로그인 없이 열린다(점검 화면 · Capacitor 앱 · 앞으로 RN 앱). 공개 칸만(누가 켰는지 없음).
 * 미들웨어 면제 주소라 점검 중에도 답한다. 계약: `ServicePauseState`(src/lib/service-pause/types.ts).
 */
export const dynamic = "force-dynamic";

export async function GET() {
  const state = await getServicePauseState();
  return NextResponse.json(state, { headers: { "Cache-Control": "no-store" } });
}
