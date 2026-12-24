import { handleGuestStall } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 받는 통로 멈춤 경고 줄 재료(R2-4). */
export async function GET(request: Request) {
  return handleGuestStall(request);
}
