import { handleLostItemDetail } from "@/lib/app-api/requests-read";

export const dynamic = "force-dynamic";

// 앱 「업무 요청」 분실물 상세 — 몸통은 `src/lib/app-api/requests-read.ts`(docs/planning/23a §7-31).
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  return handleLostItemDetail(request, id);
}
