import type { YuraActionLimit } from "./types";

/**
 * 유라가 **일부만** 할 수 있는 서버 액션(문서 51c §4 표 · §5-5 · §5-6 · §5-7). 열쇠 = `파일 경로#함수 이름`.
 *
 * 통째로 안 하는 것은 `excluded-actions.ts` 에 둔다. 여기 있는 것은 예정 목록 또는 도구에 함께 있어야 하고,
 * 도구가 되면 `limitHandled` 에 어떻게 지키는지 적어야 등록 테스트를 통과한다.
 */
export const YURA_ACTION_LIMITS: Readonly<Record<string, YuraActionLimit>> = {
  "src/actions/ai-setup.ts#setAiPaused": { note: "멈춤만 — 다시 켜기는 사람이 직접(§5-7)" },
  "src/actions/payroll-settings.ts#saveOrgPayrollSettings": { note: "결재자 칸은 바꾸지 않는다(§5-7)" },
  "src/app/mobile/users/actions.ts#createMobileInviteCode": { note: "스태프 단계 코드만(§5-7) · 회사 번호 입력은 세션 값으로만 채운다(§5-5)" },
  "src/app/mobile/users/actions.ts#deleteMobileInviteCode": { note: "회사 번호 입력은 세션 값으로만 채운다(§5-5)" },
  "src/app/mobile/users/actions.ts#setMobileInviteActive": { note: "켜기는 스태프 단계 코드만(§5-7) · 회사 번호 입력은 세션 값으로만 채운다(§5-5)" },

  "src/actions/checkin/stays.ts#getCheckinStayDetail": { note: "서류 칸을 뺀다(§5-6)", secretOutput: true },
  "src/actions/guest-messages-compose.ts#getComposerInserts": { note: "출입 코드 칸을 뺀다(§5-6)", secretOutput: true },
  "src/actions/room-access-codes.ts#listRoomAccessCodes": { note: "있음 · 없음 · 끝 2자리만(§4)", secretOutput: true },
  "src/app/admin/attendance/actions.ts#loadAdminTransportDetail": { note: "영수증 사진 주소를 뺀다(§5-6)", secretOutput: true },
};
