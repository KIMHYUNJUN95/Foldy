import { handleGuestSearch } from "@/lib/app-api/guest-messages";

export const dynamic = "force-dynamic";

/** 손님 메시지 검색(R2-3). 바꾸는 것은 없다 — 검색어가 주소 · 접속 기록에 남지 않게 POST 몸통으로 받는다(GET 없음 → 405). */
export function POST(request: Request) {
  return handleGuestSearch(request);
}
