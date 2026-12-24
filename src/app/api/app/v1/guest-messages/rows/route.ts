import { handleGuestRows } from "@/lib/app-api/guest-messages";

export const dynamic = "force-dynamic";

/** 줄 다시 읽기 — 실시간 신호가 가리킨 대화만(R2-3). 바꾸는 것은 없다. */
export function POST(request: Request) {
  return handleGuestRows(request);
}
