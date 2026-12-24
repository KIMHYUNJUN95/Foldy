import { handleGuestConversation } from "@/lib/app-api/guest-messages";

export const dynamic = "force-dynamic";

/** 대화 한 건(R2-3). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestConversation(request, (await context.params).id);
}
