import { handleCleaningBoard } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 청소 현황(현황판) — 배정하는 사람(`cleaning.assign`)만. 웹 현황판과 같은 조립. 손님 이름 · 전화번호는 없다. */
export function GET(request: Request) {
  return handleCleaningBoard(request);
}
