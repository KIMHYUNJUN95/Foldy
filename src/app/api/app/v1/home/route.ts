import { handleHome } from "@/lib/app-api/home";

export const dynamic = "force-dynamic";

/** 앱 홈 — 웹 모바일 홈과 같은 읽기 · 같은 권한. 구역마다 ok · empty · error. */
export function GET(request: Request) {
  return handleHome(request);
}
