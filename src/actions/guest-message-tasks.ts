"use server";

/**
 * 손님 메시지 → 업무 한 번에(6단계, 2026-11-13) — PC `/admin/messages` · 모바일 `/mobile/messages` 공용(CLAUDE.md `src/actions`).
 * docs/product/47-guest-messaging.md §6-4 · §5-7
 *
 * - 권한: 대화를 읽어야 하니 `guest_messages.view`, 그리고 **그 업무의 기존 권한 그대로**(`creatableKinds` — 수리 · 분실물 · 할 일 =
 *   조직 구성원, 게스트 피드백 = `complaint.write`). 새 권한 키는 없다. 거부는 redirect 없이 `forbidden`.
 * - 저장은 각 기능의 공용 만들기 함수를 그대로 부른다(`createMaintenanceRecord` · `createLostItemRecord` · `createTaskRecord` ·
 *   `createComplaint`) — 검사 · 권한 · 사진 규칙 · RLS 를 우회하지 않는다.
 * - 건물 · 방 · 예약 · 손님 이름은 **서버가 대화에서** 다시 읽는다(화면이 보낸 id 를 믿지 않는다). 수리 · 분실물은 직원이 고른 건물 · 방
 *   (활성 방 카탈로그로 다시 검사)이 예약의 자리와 같을 때만 예약을 잇는다.
 * - 손님 사진은 복사하지 않는다 — 1단계부터 첨부는 정보만 저장한다(파일은 Beds24 에). 화면이 「사진은 Beds24 에 있어요」로 알린다.
 * - 만든 뒤 `guest_message_links` 에 한 줄(service_role, 조직 필터). 링크만 실패하면 업무는 남기고 `linkFailed`.
 */

// 몸통은 `src/lib/guest-messages/task-core.ts`(직원 앱 API 와 한 벌 — R2-4). 여기는 쿠키 세션을 얻어 넘기는 껍데기다.
import {
  createTaskFromGuestMessageCore,
  getGuestMessageLinkForTargetCore,
  getTaskFormContextCore,
  type CreateTaskFromMessageInput as CoreCreateTaskFromMessageInput,
  type CreateTaskFromMessageResult as CoreCreateTaskFromMessageResult,
  type GuestMessageBackLinkResult as CoreGuestMessageBackLinkResult,
  type TaskFormContext as CoreTaskFormContext,
  type TaskFormContextResult as CoreTaskFormContextResult,
  type TaskFromMessageErrorKey as CoreTaskFromMessageErrorKey,
  type TaskPlaceOption as CoreTaskPlaceOption,
} from "@/lib/guest-messages/task-core";
import { getCurrentAppSession } from "@/lib/session";

const viewer = () => getCurrentAppSession().catch(() => null);

export type TaskFromMessageErrorKey = CoreTaskFromMessageErrorKey;
export type TaskPlaceOption = CoreTaskPlaceOption;
export type TaskFormContext = CoreTaskFormContext;
export type TaskFormContextResult = CoreTaskFormContextResult;
export type CreateTaskFromMessageInput = CoreCreateTaskFromMessageInput;
export type CreateTaskFromMessageResult = CoreCreateTaskFromMessageResult;
export type GuestMessageBackLinkResult = CoreGuestMessageBackLinkResult;

/** 만들기 칸을 열 때 — 종류(권한) · 방 카탈로그 · 대화의 자리. */
export async function getTaskFormContext(conversationId: string): Promise<TaskFormContextResult> {
  return getTaskFormContextCore(await viewer(), conversationId);
}

export async function createTaskFromGuestMessage(input: CreateTaskFromMessageInput): Promise<CreateTaskFromMessageResult> {
  return createTaskFromGuestMessageCore(await viewer(), input);
}

/** 업무 상세의 「손님 메시지에서」 — 메시지함을 볼 수 있는 사람에게만 대화를 알려 준다. */
export async function getGuestMessageLinkForTarget(targetType: string, targetId: string): Promise<GuestMessageBackLinkResult> {
  return getGuestMessageLinkForTargetCore(await viewer(), targetType, targetId);
}
