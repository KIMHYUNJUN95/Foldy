"use server";

/**
 * 예약 패널 「출입 번호」 — PC 오른쪽 예약 패널 · 모바일 예약 정보 시트 공용(CLAUDE.md `src/actions`). docs/product/47 §5-14 · §6-3 · Q9
 *
 * - 권한: 메시지 보기(`guest_messages.view`) **와** 번호 볼 사람(`guest_messages.manage` 또는 `property_info.edit`). 아니면 `forbidden`
 *   (redirect 하지 않는다 — 폰 사용자를 관리자 화면으로 보내지 않게).
 * - 「번호 보기」를 누를 때만 부른다 — 화면 처음 데이터에는 번호가 없다(볼 수 있는지 참/거짓만).
 * - 조직 id 는 세션에서. 대화는 이 조직 것만 읽고(`loadConversationRow`), 건물 번호도 이 조직 줄만.
 * - 라벨은 보는 사람 언어. 실패 로그 · 결과에 번호 값을 넣지 않는다.
 * - 방 번호는 저장소(Vault)에서 이 대화 방 것만 꺼낸다(이유 `staff_conversation` — DB 가 권한 · 대화 방을 다시 보고 기록, 51a §10-9).
 *   지원 보기는 꺼내지 않는다. 못 꺼내면 공용 번호만 보이고 실패는 로그로 남긴다.
 */

// 몸통은 `src/lib/guest-messages/access-codes-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import type { ConversationAccessCodesResult } from "@/lib/guest-messages/access-codes";
import { getConversationAccessCodesCore } from "@/lib/guest-messages/access-codes-core";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export async function getConversationAccessCodes(conversationId: string): Promise<ConversationAccessCodesResult> {
  return getConversationAccessCodesCore(await viewer(), conversationId);
}
