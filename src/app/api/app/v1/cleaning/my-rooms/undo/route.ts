import { handleMyRoomUndo } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 끝내기 되돌리기(2분 안). */
export function POST(request: Request) {
  return handleMyRoomUndo(request);
}
