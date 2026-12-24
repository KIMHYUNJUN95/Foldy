import { handleGuestAssist } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** AI 추천 — 문구 · 비슷한 과거 대화 · 한도(R2-4). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAssist(request, (await context.params).id);
}
