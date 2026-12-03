import { describe, expect, it } from "vitest";

import { beds24AdoptEnvReady } from "@/lib/beds24/adopt-env-switch";

/**
 * PMS 0-C-2b-2 ⑩ — 연결 경로 앱(크론 · 웹훅 두 주소 · 판매 캘린더 쓰기 · 손님 메시지 · 후기)이 모두 회사 연결 범위로 돌게 된 뒤 켠다.
 * 운영 순서: 배포 → 마이그레이션 → PLATFORM_HOME_ORGANIZATION_ID → adopt 한 번(docs/engineering/17-appendix/17b-0C.md 「0-C-2b-2 구현」).
 */
describe("adopt-env 코드 스위치", () => {
  it("0-C-2b-2 부터 켜져 있다", () => {
    expect(beds24AdoptEnvReady()).toBe(true);
  });
});
