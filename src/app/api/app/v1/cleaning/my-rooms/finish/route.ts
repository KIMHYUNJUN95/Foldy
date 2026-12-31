import { handleMyRoomFinish } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 청소 끝내기. */
export function POST(request: Request) {
  return handleMyRoomFinish(request);
}
