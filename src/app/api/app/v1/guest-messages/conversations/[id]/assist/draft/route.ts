import { handleGuestAssistDraft } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** AI 초안 만들기(R2-4) — 자동 재시도 금지. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAssistDraft(request, (await context.params).id);
}
