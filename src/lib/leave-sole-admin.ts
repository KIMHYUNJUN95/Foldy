// 어드민 혼자인 회사의 연차 본인 승인(0-J J3c, 2026-12-10 사용자 결정 — 추천안).
// 판정(신청자 말고 `leave.approve` 를 가진 활성 · 운영자 아닌 멤버 수 세기)은 DB 함수
// `approve_annual_leave_request_sole_admin`(마이그레이션 202612150101) 이 승인 쓰기와 같은 거래 안에서 한다.
// 여기 있는 건 결과를 고르고 보여 주는 순수 함수뿐이다 — 회사 · 사람 값은 없다.

/** `annual_leave_requests.approval_kind` 값 — null 은 보통 승인(다른 결재자). */
export const LEAVE_APPROVAL_KIND_SOLE_ADMIN = "sole_admin_self" as const;

export type LeaveApprovalKind = typeof LEAVE_APPROVAL_KIND_SOLE_ADMIN | null;

/** 저장된 칸 값을 좁힌다 — 모르는 값은 보통 승인으로 본다(표시만 바뀜). */
export function parseLeaveApprovalKind(value: unknown): LeaveApprovalKind {
  return value === LEAVE_APPROVAL_KIND_SOLE_ADMIN ? LEAVE_APPROVAL_KIND_SOLE_ADMIN : null;
}

/** 승인 버튼이 어느 길로 가나 — 자기 신청은 「어드민 혼자」 규칙(DB 가 판정), 남의 신청은 보통 승인. */
export function leaveApprovalRoute(actorUserId: string, applicantUserId: string): "sole_admin_self" | "approver" {
  return actorUserId === applicantUserId ? "sole_admin_self" : "approver";
}

/**
 * 제출 직후 「어드민 혼자 본인 승인」을 시도하나(수정 1차 2026-12-10) — **본인이 낸 본인 신청만**. 대신 신청(남의 이름 · 관리자 대리)은
 * 신청자가 혼자인 어드민이어도 대기로 둔다(본인이 직접 확정해야 본인 승인이다). 활성 플랫폼 운영자의 신청은 시도하지 않는다
 * (DB 함수도 운영자를 신청자로 보지 않는다 — 두 겹).
 */
export function shouldTrySoleAdminSelfApproval(input: {
  actorUserId: string;
  applicantUserId: string;
  actorPlatformOperator: boolean;
}): boolean {
  return input.actorUserId === input.applicantUserId && !input.actorPlatformOperator;
}

/**
 * DB 함수 결과 → 승인 버튼의 오류 글자. 다른 결재자가 있거나(`not_sole`) 신청자에게 승인 권한이 없으면(`not_approver`)
 * 예전과 같은 `self_approval` — 자기 승인 금지는 그대로다. 나머지(겹침 · 상태)는 그대로 넘긴다.
 */
export function soleAdminResultToError(result: string): string {
  if (result === "not_sole" || result === "not_approver") return "self_approval";
  if (result === "not_self") return "forbidden";
  return result;
}
