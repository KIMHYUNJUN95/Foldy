"use server";

/**
 * 답장 칸 「정해 둔 문구」 · 「건물 정보 넣기」 목록 — PC 팝오버 · 모바일 시트 공용(문서 CLAUDE.md `src/actions`).
 * docs/product/47-guest-messaging.md §6-3
 *
 * - 권한: 메시지 보기 **와** 답장(`guest_messages.view` + `guest_messages.reply`) — 답장 칸을 쓰는 사람만. 아니면 `forbidden`.
 * - 언어마다(ko · ja · en) 넣을 글을 서버가 다 만들어 돌려준다(손님 언어 사전 · 건물 이름 · 날짜 꼴). 화면은 지금 보낼 언어
 *   (`insertLanguageFor`)로 고르기만 한다 — 번역 대상을 바꿔도 다시 부르지 않는다.
 * - 출입 코드는 손님용 목록과 **따로**(`staffCodes`) — 화면이 자물쇠 · 「직원용」으로 보인다.
 *   **임시 결정(2026-11-13, 47 §6-3 · Q9)**: 출입 코드는 `guest_messages.manage` 또는 `property_info.edit` 가 있는 사람에게만 준다
 *   (답장 권한만 개인으로 받은 알바 · 야간 직원에게는 빈 목록).
 * - 조직 id 는 세션에서. 대화도 이 조직 것만 읽는다.
 */

// 몸통은 `src/lib/guest-messages/compose-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import {
  getComposerInsertsCore,
  type ComposerInserts as CoreComposerInserts,
  type ComposerInsertsResult as CoreComposerInsertsResult,
} from "@/lib/guest-messages/compose-core";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export type ComposerInserts = CoreComposerInserts;
export type ComposerInsertsResult = CoreComposerInsertsResult;

export async function getComposerInserts(conversationId: string): Promise<ComposerInsertsResult> {
  return getComposerInsertsCore(await viewer(), conversationId);
}
