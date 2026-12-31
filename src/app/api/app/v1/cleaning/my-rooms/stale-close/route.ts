import { handleMyRoomStaleClose } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 지난 날 끝내지 못한 내 청소 닫기. */
export function POST(request: Request) {
  return handleMyRoomStaleClose(request);
}
