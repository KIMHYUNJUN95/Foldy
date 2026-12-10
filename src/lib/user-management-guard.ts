// 사용자 콘솔 변경 판정 — 순수 함수(서버 액션 · 화면이 같이 쓴다). DB 를 읽지 않는다.
// 설계: docs/product/17-user-profile-directory.md → 「보호 대상 · 마지막 어드민 · 삭제/비활성 범위」

import type { OrgTier } from "@/config/capabilities";
import type { ActorRank } from "@/lib/user-management-gate";

/** 대상 계정의 보호 — 어드민 · 매니저 단계(또는 단계를 못 읽음)면 `"tier"`, 스태프 단계면 잠금 없음. */
export type TargetLock = "tier" | null;

/**
 * 대상 계정의 보호 등급(0-J J3c — 역할 이름은 보지 않는다, 「대표 역할 없음」 2026-12-10). 운영자도 회사 안에서는 멤버십 하나(0-G G-D1).
 * tier 가 비어 있거나 모르는 값이면(J3 전 · 읽기 누락) 닫는 쪽 — 어드민만 바꾼다.
 */
export function targetLock(target: { tier?: string | null }): TargetLock {
  return target.tier === "staff" ? null : "tier";
}

/**
 * 보호 대상을 바꿀 수 있는가(행위자 순서 `actorRankInOrg`, 0-J J3c · J-D3). 어드민 · 매니저 단계 대상은 **어드민 단계만**(어드민은 다른
 * 어드민도 바꾼다, 매니저는 같은 매니저도 못 바꾼다). 스태프 단계는 잠금 없음(`user.manage` 는 따로 본다).
 * 매니저가 어드민을 정지 · 강등 · 삭제할 수 있으면 권한 상승이 된다.
 */
export function canChangeTarget(actor: ActorRank | null, lock: TargetLock): boolean {
  if (lock === "tier") return actor === "admin";
  return true;
}

/**
 * 이 변경이 조직의 마지막 **실제** 어드민을 없애는가 — DB 트리거 `enforce_last_active_owner`(202612150101 J3c)와 같은 규칙.
 * 남은 활성 어드민 단계 멤버 가운데 활성 플랫폼 운영자가 아닌 사람이 0 이 되면 막는다(운영자는 회사 안에서 멤버십 하나 — G-D1, 수에 넣지 않는다).
 * 「변경」 = 단계가 어드민에서 내려감(역할을 바꾸면 새 역할의 기본 단계) · 활성이 아닌 상태로 바꿈(정지 · 제외) · 삭제(탈퇴 포함).
 * `activeNonOperatorAdminCount` 는 대상 자신을 포함한(대상이 운영자가 아니면) 그 조직의 활성 · 운영자 아닌 어드민 단계 수.
 * 이름의 「owner」는 DB 오류 코드 `last_owner` 와 맞춘 옛 이름이다(화면 문구는 「마지막 어드민」).
 */
export function removesLastOwner(input: {
  target: { tier: string | null; status: string; platformOperator: boolean };
  change: { tier?: OrgTier; status?: string; delete?: boolean };
  activeNonOperatorAdminCount: number;
}): boolean {
  if (input.target.tier !== "admin" || input.target.status !== "active") return false;
  const { change } = input;
  const staysAdmin = !change.delete && (change.tier ?? "admin") === "admin" && (change.status ?? "active") === "active";
  if (staysAdmin) return false;
  const remaining = input.activeNonOperatorAdminCount - (input.target.platformOperator ? 0 : 1);
  return remaining <= 0;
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
