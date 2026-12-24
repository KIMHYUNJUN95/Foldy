import { handleGuestCheckNow } from "@/lib/app-api/guest-assist";

export const dynamic = "force-dynamic";

/** 지금 확인하기(R2-4) — 회사마다 1분에 한 번. */
export async function POST(request: Request) {
  return handleGuestCheckNow(request);
}
