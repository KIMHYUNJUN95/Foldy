import { handleGuestAccessCodes } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 출입 번호 보기(R2-4) — 번호가 주소에 실리지 않게 POST. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  return handleGuestAccessCodes(request, (await context.params).id);
}
