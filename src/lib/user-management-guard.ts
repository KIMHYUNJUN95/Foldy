// 사용자 콘솔 변경 판정 — 순수 함수(서버 액션 · 화면이 같이 쓴다). DB 를 읽지 않는다.
// 설계: docs/product/17-user-profile-directory.md → 「보호 대상 · 마지막 대표 · 삭제/비활성 범위」

import { isOrgTopAdmin, type Role } from "@/config/roles";

export type TargetLock = "top" | "tier" | null;

/**
 * 대상 계정의 보호 등급 — 운영자도 회사 안에서는 멤버십 하나(0-G G-D1).
 * - `"top"`: 대표 · 전무(멤버십 역할) — 그 회사 대표급만 바꾼다(J-D1 「맨 위 한 사람」 표시가 생길 때까지 역할로 본다, J5).
 * - `"tier"`: 어드민 · 매니저 단계(0-J J-D3 순서 규칙) — 어드민 단계(또는 대표급)만 바꾼다. 매니저는 스태프 단계까지만.
 */
export function targetLock(target: { role: string; tier?: string | null }): TargetLock {
  if (isOrgTopAdmin(target.role as Role)) return "top";
  // tier 가 비어 있으면(J3 전 · 읽기 누락) 닫는 쪽 — 어드민만 바꾼다.
  return target.tier === "staff" ? null : "tier";
}

/**
 * 보호 대상을 바꿀 수 있는가. 대표급은 그 조직의 대표급만(0-G G-D4), 어드민 · 매니저 단계는 어드민 단계 이상만(0-J J-D3).
 * `user.manage` 만으로는 안 된다 — 매니저가 어드민을 정지 · 강등 · 삭제할 수 있으면 권한 상승이 된다.
 */
export function canChangeTarget(actor: { topAdminInOrg: boolean; adminTier?: boolean }, lock: TargetLock): boolean {
  if (lock === "top") return actor.topAdminInOrg;
  if (lock === "tier") return actor.topAdminInOrg || Boolean(actor.adminTier);
  return true;
}

/**
 * 이 변경이 조직의 마지막 활성 owner 를 없애는가. `activeOwnerCount` 는 대상 자신을 포함한 그 조직의 활성 owner 수.
 * 역할을 owner 가 아닌 것으로 바꾸거나, 활성이 아닌 상태로 바꾸거나, 삭제하면 owner 가 하나 줄어든다.
 */
export function removesLastOwner(input: {
  target: { role: string; status: string };
  change: { role?: string; status?: string; delete?: boolean };
  activeOwnerCount: number;
}): boolean {
  if (input.target.role !== "owner" || input.target.status !== "active") return false;
  const { change } = input;
  const staysOwner = !change.delete && (change.role ?? "owner") === "owner" && (change.status ?? "active") === "active";
  if (staysOwner) return false;
  return input.activeOwnerCount <= 1;
}

/**
 * 삭제 범위. 다른 조직 멤버십이 하나라도(상태 무관) 남으면 이 조직 멤버십만 지운다 — profile · 로그인 계정은
 * 다른 조직의 것이기도 하다. 다른 조직 멤버십이 없을 때만 계정 전체를 지운다.
 */
export function deleteScope(otherOrgMembershipCount: number): "membership" | "account" {
  return otherOrgMembershipCount > 0 ? "membership" : "account";
}

/**
 * 로그인 차단(auth ban) 처리. 기준은 하나 — 「바뀐 뒤 어느 조직에도 활성 멤버십이 없으면 차단」.
 * 활성으로 바꾸면 활성 멤버십이 생기므로 항상 해제, 비활성으로 바꾸면 다른 조직에 활성 멤버십이 있을 때는
 * 로그인을 막지 않고(그 조직 일은 계속 해야 한다) 이 조직 멤버십 상태만 바꾼다.
 */
export function authBanAction(nextStatus: string, otherOrgActiveCount: number): "ban" | "unban" | "keep" {
  if (nextStatus === "active") return "unban";
  return otherOrgActiveCount > 0 ? "keep" : "ban";
}
