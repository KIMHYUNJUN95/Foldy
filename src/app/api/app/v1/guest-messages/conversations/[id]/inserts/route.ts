import { handleGuestInserts } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 답장 칸 넣기 목록 — 정해 둔 문구 · 건물 정보(R2-4). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestInserts(request, (await context.params).id);
}
