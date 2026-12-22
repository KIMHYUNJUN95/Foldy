// Run with Node 22.23+ and a dedicated test project DSN. Never output the DSN.
import { reportMobileError } from "../../src/lib/mobile-sentry.ts";

if (!process.env.FOLDY_MOBILE_SENTRY_DSN || process.argv[2] !== "--send-test") {
  console.error("시험 프로젝트의 FOLDY_MOBILE_SENTRY_DSN 설정과 --send-test 옵션이 필요합니다.");
  process.exitCode = 2;
} else {
  const result = await reportMobileError({
    source: "window-error", platform: "ios", message: "TypeError: synthetic",
    path: "/mobile/messages/local", appBuild: null,
  });
  if (result?.eventId) {
    console.log("Sentry 수집 서버 접수", result.status, result.eventId);
  } else {
    console.error("Sentry 접수 실패", result?.status ?? "연결 주소 또는 네트워크 확인");
    process.exitCode = 1;
  }
}
