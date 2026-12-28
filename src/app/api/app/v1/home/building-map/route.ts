import { handleHomeBuildingMap } from "@/lib/app-api/home";

export const dynamic = "force-dynamic";

/** 앱 홈의 건물 지도 — `admin_web.access` 가 없으면 403. */
export function GET(request: Request) {
  return handleHomeBuildingMap(request);
}
