import { handleGuestConversationMore } from "@/lib/app-api/guest-messages";

export const dynamic = "force-dynamic";

/** 처리 끝 다음 쪽(R2-3). */
export function GET(request: Request) {
  return handleGuestConversationMore(request);
}
