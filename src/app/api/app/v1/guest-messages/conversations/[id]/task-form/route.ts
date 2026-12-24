import { handleGuestTaskForm } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 대화에서 업무 만들기 — 양식 재료(R2-4). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestTaskForm(request, (await context.params).id);
}
