import { handleAttendanceReminder } from "@/lib/app-api/attendance";

export const dynamic = "force-dynamic";

/** 「아직 근무 중인가요」 답 — 웹과 같은 본체. */
export function PUT(request: Request) {
  return handleAttendanceReminder(request);
}
