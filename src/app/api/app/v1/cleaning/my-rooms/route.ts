import { handleMyRooms } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 앱 「오늘 내 방」 — 웹 화면과 같은 값. 구역마다 ok · empty · error, 출입 번호는 싣지 않는다. */
export function GET(request: Request) {
  return handleMyRooms(request);
}
