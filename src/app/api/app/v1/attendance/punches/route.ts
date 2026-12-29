import { handleAttendancePunch } from "@/lib/app-api/attendance";

export const dynamic = "force-dynamic";

/** 출퇴근 찍기 — 웹과 같은 본체. 거절도 200(kind: refused). */
export function POST(request: Request) {
  return handleAttendancePunch(request);
}
