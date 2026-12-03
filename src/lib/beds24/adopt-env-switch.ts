/**
 * POST /api/beds24/adopt-env 코드 스위치. 0-C-2b-1 에서는 꺼 두었다가 0-C-2b-2 에서 켰다 — 크론 · 웹훅 두 주소 · 판매 캘린더 쓰기 ·
 * 손님 메시지 · 후기가 모두 회사 연결 범위(잠금 · 쿨다운 · 커서 · 토큰)로 돌게 된 뒤라, env 토큰을 연결 줄로 옮겨도 경로마다 잠금이
 * 갈라지지 않는다. 운영 순서: 배포 → 마이그레이션 → PLATFORM_HOME_ORGANIZATION_ID → adopt 한 번(문서 17b-0C 「0-C-2b-2 구현」 · 07).
 */
export function beds24AdoptEnvReady(): boolean {
  return true;
}
