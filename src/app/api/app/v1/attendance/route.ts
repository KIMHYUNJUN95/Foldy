import { handleAttendance } from "@/lib/app-api/attendance";

export const dynamic = "force-dynamic";

/** 앱 근태 홈 — 웹 근태 화면과 같은 값. 구역마다 ok · empty · error. */
export function GET(request: Request) {
  return handleAttendance(request);
}
