import { handleAttendanceBreak } from "@/lib/app-api/attendance";

export const dynamic = "force-dynamic";

/** 휴게 시작 · 끝 — 웹과 같은 본체. */
export function POST(request: Request) {
  return handleAttendanceBreak(request);
}
