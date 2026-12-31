import { handleMyRoomCode } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 방 하나의 출입 번호 — 지금도 오늘 내 배정 방일 때만. */
export function GET(request: Request) {
  return handleMyRoomCode(request);
}
