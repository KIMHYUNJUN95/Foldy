import type { LegacyRoleKey } from "@/lib/legacy-role-names";

/**
 * @deprecated J6c-3 — 옛 역할 키 타입. 사람은 단계(admin · manager · staff) · 팀 종류 · 고용 형태로만 정한다(0-J J6c).
 * 아직 이 타입을 쓰는 화면(셸 회사 바꾸기 · 설정 액션 · 공지)이 단계로 옮겨지면 지운다. 키 목록은 `src/lib/legacy-role-names.ts` 한 곳.
 */
export type Role = LegacyRoleKey;

/**
 * 게시판 글 고정 · 고정 해제 — 게시판 관리 권한(`board.manage`)만(2026-11-25 사용자 결정: 알바 작성자는 자기 글도 고정 못 한다).
 * 글쓰기 · 글 수정 · 고정 버튼 · 화면 표시가 모두 이 판정 하나를 쓴다.
 * 0-J J3(2026-12-10): 역할이 아니라 단계 권한 키로 — 어드민 · 매니저 단계(17f §3-1 「공지 · 게시판」). 서버가 세션
 * `capabilities` 를 넘긴다.
 */
export function canPinBoardPosts(capabilities: readonly string[] | null | undefined): boolean {
  return capabilities?.includes("board.manage") ?? false;
}

/**
 * 「주인(작성자 · 제보자 · 담당자)만」 게이트 — 주인 본인이거나, 그 기능의 「남의 것도」 회사 권한 키
 * (`task.manage_any` · `suggestion.manage_any` 등)를 가졌으면 통과.
 * 0-G G1(2026-12-08)에서 `isOwnerOrPlatformDeveloper` 를 대신한다 — 세션 역할이 더는 개발자가 아니라서(17e §5-1).
 * `canManageAny` 는 서버가 `session.capabilities` 로 정한 값을 넘긴다.
 */
export function isOwnerOrCanManageAny(
  viewerId: string,
  ownerUserId: string | null | undefined,
  canManageAny: boolean,
): boolean {
  if (canManageAny) return true;
  return !!ownerUserId && ownerUserId === viewerId;
}

/**
 * 모든 조직 멤버는 근태 현황(오늘 근무 중인 사람)을 볼 수 있다.
 * `cleaning.read_all` 과는 별개 — 현황은 권한이 필요한 뷰가 아니다.
 */
export function canViewRoster(): boolean {
  return true;
}
