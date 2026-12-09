/**
 * 관리자가 수동 정정 · 수기 입력으로 기록을 고쳤을 때 대기 중 정정 요청을 「승인」으로 닫을지 「반려」로 닫을지(2026-10-27).
 * 서버 액션 `closePendingCorrectionsAfterManualFix`(src/app/admin/attendance/actions.ts)가 쓴다. docs/product/24 「수동 정정과 정정 요청」.
 */

/** 같은 순간인가 — timestamptz 문자열은 표기(자릿수 · 오프셋)가 달라도 같은 순간일 수 있다. */
function sameMoment(a: string, b: string): boolean {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return Number.isFinite(x) && Number.isFinite(y) ? x === y : a === b;
}

/** 직원이 바란 시각(적은 것만)이 고친 결과와 모두 같은가 — 바란 시각이 하나도 없으면 같다고 보지 않는다. */
export function correctionMatchesFix(
  row: { desired_clock_in_at: string | null; desired_clock_out_at: string | null },
  clockInAt: string | null,
  clockOutAt: string | null,
): boolean {
  if (!row.desired_clock_in_at && !row.desired_clock_out_at) return false;
  if (row.desired_clock_in_at && !(clockInAt && sameMoment(row.desired_clock_in_at, clockInAt))) return false;
  if (row.desired_clock_out_at && !(clockOutAt && sameMoment(row.desired_clock_out_at, clockOutAt))) return false;
  return true;
}

/**
 * 정정 요청을 이 사람이 지금 처리(승인 · 반려 · 넘겨받기 · 수동 정정 자동 닫기)할 수 있는가 — 한 곳에서만 판정한다
 * (0-G G1 D2, 2026-12-09). 승인 · 반려 액션과 `closePendingCorrectionsAfterManualFix` 가 같이 쓴다.
 * - 대기(requested · in_review)가 아니면 `not_pending`.
 * - 자기 요청은 키와 상관없이 `own_request`(자기 승인 없앰).
 * - 다른 검토자가 잡은 in_review 는 `attendance.correction_takeover` 가 있어야 넘겨받는다(`takeover: true`).
 */
export type CorrectionReviewInput = {
  requestedBy: string;
  actorId: string;
  status: string;
  /** 요청을 잡은 검토자(`reviewed_by_user_id`). */
  reviewerId: string | null;
  hasTakeover: boolean;
};

export type CorrectionReviewDecision =
  | { ok: true; takeover: boolean }
  | { ok: false; reason: "not_pending" | "own_request" | "held_by_other" };

/** 다른 검토자가 잡은 요청인가 — 넘겨받기 키를 읽어야 하는지 미리 알 때 쓴다. */
export function correctionHeldByOther(input: { status: string; reviewerId: string | null; actorId: string }): boolean {
  return input.status === "in_review" && !!input.reviewerId && input.reviewerId !== input.actorId;
}

export function decideCorrectionReview(input: CorrectionReviewInput): CorrectionReviewDecision {
  if (input.status !== "requested" && input.status !== "in_review") return { ok: false, reason: "not_pending" };
  if (input.requestedBy === input.actorId) return { ok: false, reason: "own_request" };
  if (correctionHeldByOther(input)) {
    return input.hasTakeover ? { ok: true, takeover: true } : { ok: false, reason: "held_by_other" };
  }
  return { ok: true, takeover: false };
}
