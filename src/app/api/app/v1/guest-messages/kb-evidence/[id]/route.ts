import { handleGuestEvidenceText } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 근거 칩의 글(R2-4). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestEvidenceText(request, (await context.params).id);
}
