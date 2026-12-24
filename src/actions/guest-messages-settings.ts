"use server";

/**
 * 손님 메시지 「받는 통로」 확인 — PC 설정 탭 · PC/모바일 목록 위 「받는 통로 멈춤」 줄이 같이 쓴다(공용 액션, 문서 CLAUDE.md `src/actions`).
 * docs/product/47-guest-messaging.md §6-2
 *
 * - 권한: `guest_messages.manage` 만(아니면 redirect 없이 `forbidden`). 조직은 세션에서.
 * - `checkGuestMessagesNow()`: 보정 조회 **한 번**(계정 한 번 읽기). 크레딧 · 쿨다운 · 멈춤 판단은 보정 조회가 그대로 한다.
 *   누르기 간격 1분 — 마지막으로 누른 시각을 `settings.lastManualCheckAt` 에 남긴다(조회가 실패해도 남아 연타로 크레딧이 나가지 않게).
 *   확인 + 기록은 DB 함수 `guest_message_claim_manual_check` 한 번(줄 잠금) — 동시에 눌러도 조회는 한 번.
 */

// 몸통은 `src/lib/guest-messages/manual-check-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import {
  checkGuestMessagesNowCore,
  type CheckNowErrorKey as CoreCheckNowErrorKey,
  type CheckNowResult as CoreCheckNowResult,
} from "@/lib/guest-messages/manual-check-core";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export type CheckNowErrorKey = CoreCheckNowErrorKey;
export type CheckNowResult = CoreCheckNowResult;

export async function checkGuestMessagesNow(): Promise<CheckNowResult> {
  return checkGuestMessagesNowCore(await viewer());
}
