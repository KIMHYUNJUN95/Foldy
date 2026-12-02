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
