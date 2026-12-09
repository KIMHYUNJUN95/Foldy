// 직원 건의 / 피드백함 — 공용 타입 + 상수 (1단계, 스키마 인접 부분만).
//
// 이 모듈은 아직 의도적으로 쿼리, 서버 액션, UI 연결을 두지 않는다. 이후
// 단계(목록 / 상세 / 댓글 / 상태)가 행 타입, 상태 유니온, 이미지 상한을
// 다시 도출하지 않고 공유할 수 있게 하려는 것이다. docs/engineering/12-staff-suggestions-technical-design.md 참고.

import type { Database } from "@/types/database";

export type StaffSuggestionRow = Database["public"]["Tables"]["staff_suggestions"]["Row"];
export type StaffSuggestionReferenceRow =
  Database["public"]["Tables"]["staff_suggestion_references"]["Row"];
export type StaffSuggestionCommentRow =
  Database["public"]["Tables"]["staff_suggestion_comments"]["Row"];

/** 건의 수명 주기. 수신자만 이들 사이를 옮길 수 있다 (나중에 서버에서 강제). */
export type StaffSuggestionStatus = "submitted" | "reviewing" | "on_hold" | "completed";

export const STAFF_SUGGESTION_STATUSES: readonly StaffSuggestionStatus[] = [
  "submitted",
  "reviewing",
  "on_hold",
  "completed",
];

/** 건의 행과 각 댓글 행의 최대 사진 수 — DB CHECK 제약과 같다. */
export const STAFF_SUGGESTION_MAX_IMAGES = 5;

/** `on_hold` 는 보류 사유가, `completed` 는 완료 메모가 필요하다 (DB CHECK 와 같음). */
export function suggestionStatusRequiresNote(status: StaffSuggestionStatus): boolean {
  return status === "on_hold" || status === "completed";
}

/**
 * 글자 수 상한 — 서버 액션이 저장 전에 확인한다(2026-12-02 제안함 점검). DB 에는 CHECK 를 두지 않았다(화면 · 서버 한 곳에서만).
 * 넘으면 `too_long` 오류. 화면 입력칸에도 같은 값을 `maxLength` 로 건다.
 */
export const STAFF_SUGGESTION_TITLE_MAX = 120;
export const STAFF_SUGGESTION_BODY_MAX = 5000;
export const STAFF_SUGGESTION_COMMENT_MAX = 2000;
export const STAFF_SUGGESTION_NOTE_MAX = 1000;

/** 상한을 넘는지 — 입력 칸 maxLength 와 같은 UTF-16 길이 기준(그림 문자 하나 = 2). */
export function exceedsSuggestionLimit(value: string, max: number): boolean {
  // 입력 칸 maxLength 와 같은 UTF-16 길이로 센다(그림 문자는 2칸) — 화면이 막는 곳과 서버가 막는 곳을 같게.
  return value.length > max;
}

// ── 0-G G1(2026-12-08): 예전 「플랫폼 개발자」 갈래 → 회사 권한 키 `suggestion.manage_any`(대표 · 전무 기본 · 개인 부여). 17e §5-1.
type SuggestionViewer = { user: { id: string }; capabilities: readonly string[] };

/** 회사의 모든 건의를 받는 사람 자리에서 보고 상태를 바꿀 수 있는지. */
export function canManageAnySuggestion(session: Pick<SuggestionViewer, "capabilities">): boolean {
  return session.capabilities.includes("suggestion.manage_any");
}

/** 지금 이 제안의 참여자(작성자 · 받는 사람 · 참조)이거나 `suggestion.manage_any` 를 가졌는지. */
export function isSuggestionParticipant(
  session: SuggestionViewer,
  participants: { authorId: string; recipientId: string; referenceIds: readonly string[] },
): boolean {
  const uid = session.user.id;
  return (
    uid === participants.authorId ||
    uid === participants.recipientId ||
    participants.referenceIds.includes(uid) ||
    canManageAnySuggestion(session)
  );
}

/** 상태 변경 — 받는 사람만, 또는 `suggestion.manage_any`. */
export function canChangeSuggestionStatus(session: SuggestionViewer, recipientUserId: string | null): boolean {
  return canManageAnySuggestion(session) || (!!recipientUserId && recipientUserId === session.user.id);
}
