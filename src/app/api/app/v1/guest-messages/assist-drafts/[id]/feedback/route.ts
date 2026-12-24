import { handleGuestAssistFeedback } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** AI 초안 평가 — 틀렸어요 · 버림(R2-4). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAssistFeedback(request, (await context.params).id);
}
