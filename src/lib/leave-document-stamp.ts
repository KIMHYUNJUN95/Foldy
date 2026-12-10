// 휴가계(休暇届) 도장 글자 — 「本人」 · 「承認」 칸이 **같은 함수 하나**를 쓴다(0-J J3c, 2026-12-10 사용자 결정).
// 도장 = 그 칸 사람 이름의 첫 글자. 「承認」은 실제로 승인한 사람(`approved_by_user_id`)의 이름에서 — 역할 · 특정 사람 글자를 박지 않는다.
// 사람마다 도장 글자를 따로 정하는 설정은 J5. 순수 함수(서버 · 화면 · 시험이 같이 쓴다).

/**
 * 이름을 모를 때(승인자 계정이 지워져 `approved_by_user_id` 가 비었거나 이름이 빈 값) 찍는 글자 — 일본 서식의 일반 날인 표시 「印」.
 * 칸을 비우면 승인이 안 된 문서처럼 보이고, 다른 사람 글자를 쓰면 가짜 도장이 된다. 휴가계는 고정된 일본 서식이라 세 언어 사전에 두지 않는다.
 */
export const LEAVE_STAMP_FALLBACK = "印";

/** 도장 글자 — 이름(앞뒤 공백 뺌)의 첫 글자(서로게이트 쌍도 한 글자), 없으면 `LEAVE_STAMP_FALLBACK`. */
export function leaveStampChar(name: string | null | undefined): string {
  const trimmed = (name ?? "").trim();
  return Array.from(trimmed)[0] ?? LEAVE_STAMP_FALLBACK;
}
