import { handleCleaningBoardAssign } from "@/lib/app-api/cleaning";

export const dynamic = "force-dynamic";

/** 방에 사람 넣기 — 확인 · 저장은 웹 액션과 같은 함수. 두 번 보내면 already_recorded. */
export function POST(request: Request) {
  return handleCleaningBoardAssign(request);
}
