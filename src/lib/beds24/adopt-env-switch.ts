/**
 * POST /api/beds24/adopt-env 코드 스위치(PMS 0-C-2b-1). **0-C-2b-1 에서는 꺼 둔다** — 연결 경로 앱(0-C-2b-2)이 배포되기 전에
 * env 토큰을 연결 줄로 옮기면 기본 회사 env 대상이 멈추고 연결 대상으로 넘어간다. 0-C-2b-2 에서 true 로 바꾸며 문서 17b-0C · 07 도 함께.
 */
export function beds24AdoptEnvReady(): boolean {
  return false;
}
