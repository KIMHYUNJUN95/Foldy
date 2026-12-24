import { handleGuestConversationList } from "@/lib/app-api/guest-messages";

export const dynamic = "force-dynamic";

/** 손님 메시지 목록 — 웹 메시지함과 같은 권한 · 같은 읽기(R2-3). */
export function GET(request: Request) {
  return handleGuestConversationList(request);
}
