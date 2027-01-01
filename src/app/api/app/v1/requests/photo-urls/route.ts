import { handleRequestPhotoUrls } from "@/lib/app-api/requests";

export const dynamic = "force-dynamic";

/** 요청 사진 보기 주소 — 버킷 경로 → 5분 서명 주소. 판정은 웹 사진 라우트와 같은 함수. */
export function POST(request: Request) {
  return handleRequestPhotoUrls(request);
}
