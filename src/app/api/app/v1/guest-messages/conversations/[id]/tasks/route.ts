import { handleGuestTaskCreate } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 대화에서 업무 만들기(R2-4). */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestTaskCreate(request, (await context.params).id);
}
