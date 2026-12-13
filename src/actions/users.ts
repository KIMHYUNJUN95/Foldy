"use server";

import { revalidatePath } from "next/cache";
import type { OrganizationRole, Role } from "@/config/roles";
import { organizationRoles } from "@/config/roles";
import { defaultTierForRole } from "@/config/capabilities";
import { rolesAssignableBy } from "@/lib/user-management-gate";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getCurrentAppSession } from "@/lib/session";
import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import type { MemberOverride } from "@/lib/permission-overrides-server";
import type { CapabilityEffect } from "@/config/capabilities";
import {
  actorCanManageUsersInOrg,
  actorIsAdminTierInOrg,
  readActorRankInOrg,
  readLastAdminInput,
} from "@/lib/user-management-access";
import {
  authBanAction,
  canChangeTarget,
  deleteScope,
  removesLastOwner,
  targetLock,
} from "@/lib/user-management-guard";
import { logUserAudit } from "@/lib/user-audit";
import { unlockAccount } from "@/lib/auth-attempt-limit";
import type { Database } from "@/types/database";

type MembershipRow = Database["public"]["Tables"]["memberships"]["Row"];
type MembershipStatus = Database["public"]["Enums"]["membership_status"];

type ActionResult = { ok: boolean; error?: string };

// 'invited' 는 수동으로 고를 수 없다(2026-11-11) — 활성이 아닌 상태라 로그인 잠금이 걸리는데, 잠긴 사람은 초대 코드 가입(활성화)
// 화면에 들어올 수 없어 관리자가 다시 「활성」으로 바꾸기 전까지 영영 잠긴다. 화면도 활성 · 정지만 고른다.
const membershipStatuses = ["active", "removed", "suspended"] as const satisfies readonly MembershipStatus[];

/** DB 마지막 어드민 막기 트리거(`enforce_last_active_owner`, 202612150101 J3c 본문)가 내는 오류 — 앱 확인과 같은 키로 돌려준다. */
function isLastOwnerDbError(error: { message?: string } | null | undefined): boolean {
  return Boolean(error?.message && error.message.includes("last_owner"));
}

type TargetMembership = Pick<MembershipRow, "id" | "organization_id" | "user_id" | "role" | "status"> & { tier: string | null };

/**
 * 대상 멤버십 — **세션 조직 안에서만** 찾는다(PMS 0-F, 2026-12-07). 두 회사에 속한 사람도 지금 고른 회사의 화면에서는 그 회사
 * 멤버만 바꾼다(다른 회사 멤버는 회사를 바꾼 뒤). 세션 회사 id 가 비어 있으면 찾지 않는다(0-G G1 — 예전 「조직 없는 플랫폼
 * 세션은 조직 조건 없이」 갈래 없앰).
 */
async function getMembership(membershipId: string, organizationId: OrganizationId | null): Promise<TargetMembership | null> {
  if (!organizationId) return null;
  const { data } = await getSupabaseServiceClient()
    .from("memberships")
    .select("id, organization_id, user_id, role, status, tier")
    .eq("organization_id", organizationId)
    .eq("id", membershipId)
    .maybeSingle();
  return (data as TargetMembership | null) ?? null;
}

/**
 * 이 조직의 어드민 전용 권한을 쓰나 — 그 조직의 활성 멤버십 단계가 어드민이고 활성 플랫폼 운영자가 아님(0-J J3c `isOrgAdminTier` — 순서 ≠ 권한).
 * **그 조직의 멤버십만** 본다(2026-11-11) — 세션 · 첫 멤버십은 다른 조직 것일 수 있다. 운영자 여부는 서버가 다시 읽는다(`readActorInOrg`).
 */
async function isAdminTierInOrg(actorUserId: string, organizationId: string) {
  return actorIsAdminTierInOrg(actorUserId, organizationId);
}

/** 줄 수 있는 역할인가 — 어드민 단계는 모두, 매니저는 스태프 단계 역할만(0-J J-D3 · J3c `rolesAssignableBy`). */
async function canAssignRole(actorUserId: string, organizationId: string, nextRole: OrganizationRole) {
  return rolesAssignableBy(await readActorRankInOrg(actorUserId, organizationId)).includes(nextRole);
}

type ResolvedActor = {
  actorUserId: string;
  actorRole: Role;
  membership: TargetMembership;
};

/**
 * 보호 대상 변경 게이트 — 사용자 콘솔의 모든 변경 액션이 부른다(판정: `targetLock` · `canChangeTarget`).
 * - 어드민 · 매니저 단계 대상: 어드민 단계(또는 그 회사 활성 멤버인 운영자)만(0-J J-D3 — 매니저 단계는 `user.manage` 가 있어도
 *   스태프 단계만 바꾼다). 역할 이름(대표 · 전무)은 보지 않는다(J3c, 「대표 역할 없음」).
 * 대상 쪽은 운영자도 멤버십 단계로만 보호된다.
 */
async function guardProtectedTarget(ctx: ResolvedActor): Promise<"protected_member" | null> {
  const lock = targetLock({ tier: ctx.membership.tier });
  if (!lock) return null;
  const actorRank = await readActorRankInOrg(ctx.actorUserId, ctx.membership.organization_id);
  return canChangeTarget(actorRank, lock) ? null : "protected_member";
}

/**
 * 마지막 실제 어드민 막기(0-J J3c) — 그 조직에 활성 · 운영자 아닌 어드민 단계가 0 이 되는 변경(단계 내림 · 정지 · 제외 · 삭제)을 막는다.
 * 역할을 바꾸면 새 역할의 기본 단계가 된다(`apply_membership_change` 와 같은 규칙). 활성 플랫폼 운영자는 수에 넣지 않는다(DB 트리거와 같은 규칙,
 * `removesLastOwner`). 읽기 실패는 닫는다(막음). 경합은 DB 트리거가 마지막으로 막는다.
 */
async function guardLastOwner(
  membership: TargetMembership,
  change: { role?: OrganizationRole; status?: string; delete?: boolean },
): Promise<"last_owner" | null> {
  if (membership.tier !== "admin" || membership.status !== "active") return null;
  const admins = await readLastAdminInput(membership.organization_id, membership.user_id);
  if (!admins) return "last_owner";
  return removesLastOwner({
    target: { tier: membership.tier, status: membership.status, platformOperator: admins.targetPlatformOperator },
    change: {
      tier: change.role === undefined || change.role === membership.role ? undefined : defaultTierForRole(change.role),
      status: change.status,
      delete: change.delete,
    },
    activeNonOperatorAdminCount: admins.activeNonOperatorAdminCount,
  })
    ? "last_owner"
    : null;
}

/** 다른 조직에서의 이 사용자의 멤버십 — 인증 차단 판단에는 `activeOnly`, 삭제에는 모든 상태. */
async function countOtherOrgMemberships(membership: TargetMembership, activeOnly: boolean): Promise<number | null> {
  let query = getSupabaseServiceClient()
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("user_id", membership.user_id)
    .neq("organization_id", membership.organization_id);
  if (activeOnly) query = query.eq("status", "active");
  const { count, error } = await query;
  if (error) return null;
  return count ?? 0;
}

const LIST_PATH = "/admin/users";

/**
 * 행위자 + 대상 멤버십을 확인하고 재검증한다. 모든 액션이 공유한다.
 * 행위자 역할은 **세션 조직** 소속 역할(0-G G-D1 — 플랫폼 역할이 덮어쓰지 않는다).
 * 실제 권한 판단은 대상 조직의 소속 역할로 다시 한다(`actorCanManageUsersInOrg` · `isTopAdminInOrg`).
 */
async function resolveActor(
  membershipId: string,
): Promise<ResolvedActor | { error: "unauthenticated" | "forbidden" | "invalid_member" }> {
  const session = await getCurrentAppSession();
  if (!session) return { error: "unauthenticated" as const };
  const actorUserId = session.user.id;
  const actorRole = session.user.role;
  if (!actorRole) return { error: "forbidden" as const };
  const membership = await getMembership(membershipId, sessionOrganizationId(session));
  if (!membership) return { error: "invalid_member" as const };
  return { actorUserId, actorRole, membership };
}

/** 모바일 사용자 관리(2026-10-20)도 같은 액션을 쓴다 — 두 화면을 같이 새로 그린다. */
const MOBILE_LIST_PATH = "/mobile/users";

function revalidateMember(membershipId: string) {
  revalidatePath(LIST_PATH);
  revalidatePath(`${LIST_PATH}/${membershipId}`);
  revalidatePath(MOBILE_LIST_PATH);
  revalidatePath(`${MOBILE_LIST_PATH}/${membershipId}`);
}

// 202611110003 의 한 거래 함수들. database.ts 에 Relationships 가 없어 service.rpc() 에 타입이 붙지 않는다 — 필요한 만큼만 준다.
type MembershipTxResult = {
  /** `forbidden`: 0-J J5 — 단계가 바뀌는데 행위자 단계 규칙(J-D3)에 안 맞음(DB 가 판정). */
  result: "ok" | "stale" | "not_found" | "last_owner" | "forbidden";
  revoked?: string[];
  /** 0-J J3: 바뀐 뒤 단계(`apply_membership_change` 가 돌려준다). */
  tier?: string | null;
  profile_deleted?: boolean;
};
type MembershipRpcClient = {
  rpc(fn: string, args: Record<string, unknown>): Promise<{ data: MembershipTxResult | null; error: { message: string } | null }>;
};

/**
 * 멤버십 변경(역할 · 상태 · 단계)을 **한 거래로** 한다(`apply_membership_change`). 거래 안에서 멤버십 줄을 잠그고 읽은
 * 역할(`expectedRole`)과 같은지 본다 — 다르면 `stale`. 0-J J3(202612140101): 단계 = 준 값 → 역할이 바뀌면 새 역할의 기본 단계 →
 * 그대로(다시 활성화해도 단계 유지, R-J10). 개인 부여 · 차단은 더 판정에 들지 않아 회수하지 않는다(`revoked` 는 늘 빈 목록).
 * 0-J J5(202612220101): 단계가 바뀌면 DB 가 행위자의 단계로 J-D3 규칙을 다시 본다 — 어긋나면 `forbidden`(서비스 키여도).
 */
async function applyMembershipChange(input: {
  membershipId: string;
  actorUserId: string;
  expectedRole: string;
  role?: OrganizationRole;
  status?: MembershipStatus;
}): Promise<
  | { ok: true; revoked: string[]; tier: string | null }
  | { ok: false; error: "stale" | "last_owner" | "forbidden" | "invalid_member" | "save_failed" }
> {
  const { data, error } = await (getSupabaseServiceClient() as unknown as MembershipRpcClient).rpc("apply_membership_change", {
    p_membership_id: input.membershipId,
    p_actor_user_id: input.actorUserId,
    p_expected_role: input.expectedRole,
    p_role: input.role ?? null,
    p_status: input.status ?? null,
  });
  if (error || !data) {
    if (error) console.error("[users] apply_membership_change failed", error.message);
    return { ok: false, error: isLastOwnerDbError(error) ? "last_owner" : "save_failed" };
  }
  if (data.result === "ok") return { ok: true, revoked: data.revoked ?? [], tier: data.tier ?? null };
  if (data.result === "not_found") return { ok: false, error: "invalid_member" };
  if (data.result === "stale" || data.result === "last_owner" || data.result === "forbidden") return { ok: false, error: data.result };
  return { ok: false, error: "save_failed" };
}

/**
 * 역할 바꾸기. `expectedRole` 을 주면 지금 역할이 그것일 때만 바꾼다 — 두 관리자가 같은 사람을 동시에 고칠 때 나중 것이 먼저 것을
 * 조용히 덮지 않게(2026-11-11). 다르면 `stale`. 거래 안에서도 「읽은 역할 그대로일 때만」 바꿔 읽기 ~ 쓰기 사이 경합도 `stale`.
 */
export async function setMemberRole(membershipId: string, role: string, expectedRole?: string): Promise<ActionResult> {
  const ctx = await resolveActor(membershipId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!(organizationRoles as readonly string[]).includes(role)) return { ok: false, error: "invalid_member" };
  if (ctx.membership.user_id === ctx.actorUserId) return { ok: false, error: "self_update_blocked" };
  if (!(await actorCanManageUsersInOrg(ctx.actorUserId, ctx.actorRole, ctx.membership.organization_id))) {
    return { ok: false, error: "forbidden" };
  }
  if (expectedRole !== undefined && expectedRole !== ctx.membership.role) return { ok: false, error: "stale" };
  if (!(await canAssignRole(ctx.actorUserId, ctx.membership.organization_id, role as OrganizationRole))) {
    return { ok: false, error: "forbidden" };
  }
  const blocked = (await guardProtectedTarget(ctx)) ?? (await guardLastOwner(ctx.membership, { role: role as OrganizationRole }));
  if (blocked) return { ok: false, error: blocked };
  // 역할이 바뀌면 단계도 새 역할의 기본 단계로 바뀐다(0-J J2 · J3 — 직책은 표시용, 권한은 단계). 역할 · 단계 저장이 한 거래다.
  const changed = await applyMembershipChange({
    membershipId,
    actorUserId: ctx.actorUserId,
    expectedRole: ctx.membership.role,
    role: role as OrganizationRole,
  });
  if (!changed.ok) return { ok: false, error: changed.error };
  const audit = { organizationId: ctx.membership.organization_id, actorUserId: ctx.actorUserId, targetId: membershipId };
  await logUserAudit({
    ...audit,
    action: "member.role",
    metadata: { from: ctx.membership.role, to: role, tier_from: ctx.membership.tier, tier_to: changed.tier },
  });
  if (changed.revoked.length > 0) {
    await logUserAudit({ ...audit, action: "member.permissions_auto_revoke", metadata: { keys: changed.revoked } });
  }
  revalidateMember(membershipId);
  return { ok: true };
}

/**
 * 로그인 잠금 풀기(2026-12-02) — 같은 계정 10번 틀려 잠긴 사람(`auth_account_locks`). 사용자 관리 권한(`user.manage`) + 대상
 * 조직 확인 + 보호 대상 게이트는 다른 변경과 같다. 대상은 활성 · 정지 멤버만, 다른 조직에도 속한 사람은 이 조직 어드민 단계만(J3c).
 * 잠금은 이메일(해시) 기준이라 인증 이메일을 읽어 푼다. 누가 풀었는지는
 * `auth_account_locks.unlocked_by` 와 사용자 변경 기록(`member.login_unlock`)에 남는다. 잠겨 있지 않았으면 `not_locked`.
 */
export async function unlockMemberLogin(membershipId: string): Promise<ActionResult> {
  const ctx = await resolveActor(membershipId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!(await actorCanManageUsersInOrg(ctx.actorUserId, ctx.actorRole, ctx.membership.organization_id))) {
    return { ok: false, error: "forbidden" };
  }
  // 제외된 멤버(이 조직과 더는 관계없음)는 풀지 않는다 — 활성 · 정지만.
  if (ctx.membership.status !== "active" && ctx.membership.status !== "suspended") return { ok: false, error: "invalid_member" };
  const blocked = await guardProtectedTarget(ctx);
  if (blocked) return { ok: false, error: blocked };
  // 잠금은 계정(이메일) 하나라 다른 조직에도 걸린다 — 다른 조직에도 속한 사람은 이 조직 어드민 단계만 푼다(J3c).
  const otherOrgs = await countOtherOrgMemberships(ctx.membership, false);
  if (otherOrgs === null) return { ok: false, error: "save_failed" };
  if (otherOrgs > 0 && !(await isAdminTierInOrg(ctx.actorUserId, ctx.membership.organization_id))) {
    return { ok: false, error: "protected_member" };
  }

  const { data, error } = await getSupabaseServiceClient().auth.admin.getUserById(ctx.membership.user_id);
  const email = data?.user?.email;
  if (error || !email) return { ok: false, error: "save_failed" };

  const result = await unlockAccount({
    email,
    method: "admin",
    userId: ctx.membership.user_id,
    actorUserId: ctx.actorUserId,
  });
  if (!result.ok) return { ok: false, error: "save_failed" };
  if (!result.unlocked) return { ok: false, error: "not_locked" };

  await logUserAudit({
    organizationId: ctx.membership.organization_id,
    actorUserId: ctx.actorUserId,
    targetId: membershipId,
    action: "member.login_unlock",
  });
  revalidateMember(membershipId);
  return { ok: true };
}

/**
 * 상태 바꾸기. 순서(2026-11-11) — **어떤 실패에서도 「활성인데 차단(deny)이 사라진」 상태가 남지 않게**:
 * - 정지 · 제외: ① DB 거래(상태 + 개인 부여 · 차단 회수, `apply_membership_change`) → ② 로그인 잠금. ① 이 실패하면 아무것도 바뀌지
 *   않는다. ② 가 실패하면 `save_failed` 를 돌려주지만 DB 는 「정지 + 회수」로 맞게 남는다 — 로그인은 되더라도 세션 문
 *   (`getCurrentAppSession` 은 활성 멤버십이 없으면 세션 없음, 온보딩은 `suspended` 화면)이 막는다. 다시 누르면 잠금만 다시 한다.
 * - 활성화: ① 로그인 잠금 풀기 → ② DB 거래(회수 없음). ② 가 실패하면 잠금을 되돌린다. 풀린 채 남아도 정지 멤버라 세션 문이 막는다.
 * 인증 로그인은 조직끼리 공유된다 — 바뀐 뒤 어느 조직에도 활성 멤버십이 없을 때만 잠근다(`authBanAction`). 본인 상태 변경은 위에서
 * 막혀 있어 행위자가 자기 자신을 잠글 수 없다.
 */
export async function setMemberStatus(membershipId: string, status: string): Promise<ActionResult> {
  const ctx = await resolveActor(membershipId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!(membershipStatuses as readonly string[]).includes(status)) return { ok: false, error: "invalid_member" };
  if (ctx.membership.user_id === ctx.actorUserId) return { ok: false, error: "self_update_blocked" };
  if (!(await actorCanManageUsersInOrg(ctx.actorUserId, ctx.actorRole, ctx.membership.organization_id))) {
    return { ok: false, error: "forbidden" };
  }
  const blocked = (await guardProtectedTarget(ctx)) ?? (await guardLastOwner(ctx.membership, { status }));
  if (blocked) return { ok: false, error: blocked };
  const otherActive = await countOtherOrgMemberships(ctx.membership, true);
  if (otherActive === null) return { ok: false, error: "save_failed" };

  const service = getSupabaseServiceClient();
  const audit = { organizationId: ctx.membership.organization_id, actorUserId: ctx.actorUserId, targetId: membershipId };
  const ban = authBanAction(status, otherActive);
  const setBan = async (locked: boolean) =>
    (await service.auth.admin.updateUserById(ctx.membership.user_id, { ban_duration: locked ? "876000h" : "none" })).error;
  const tx = () =>
    applyMembershipChange({
      membershipId,
      actorUserId: ctx.actorUserId,
      expectedRole: ctx.membership.role,
      status: status as MembershipStatus,
    });
  const logged = async (revoked: string[], tier: string | null) => {
    // 다시 활성화해도 단계는 그대로(R-J10) — 기록에 남겨 「무슨 단계로 돌아왔나」를 볼 수 있게.
    await logUserAudit({ ...audit, action: "member.status", metadata: { from: ctx.membership.status, to: status, tier } });
    if (revoked.length > 0) {
      await logUserAudit({ ...audit, action: "member.permissions_auto_revoke", metadata: { keys: revoked } });
    }
    revalidateMember(membershipId);
  };

  if (status === "active") {
    if (ban === "unban") {
      const banError = await setBan(false);
      if (banError) return { ok: false, error: "save_failed" };
    }
    const changed = await tx();
    if (!changed.ok) {
      // 바꾸기 전에 잠겨 있던 사람만 다시 잠근다.
      if (ban === "unban" && authBanAction(ctx.membership.status, otherActive) === "ban") {
        const revertError = await setBan(true);
        if (revertError) console.error("[users] ban revert failed after status save error", revertError);
      }
      return { ok: false, error: changed.error };
    }
    await logged(changed.revoked, changed.tier);
    return { ok: true };
  }

  const changed = await tx();
  if (!changed.ok) return { ok: false, error: changed.error };
  await logged(changed.revoked, changed.tier);
  if (ban === "ban") {
    const banError = await setBan(true);
    if (banError) {
      console.error("[users] login lock failed after status change — membership is already inactive", banError);
      return { ok: false, error: "save_failed" };
    }
  }
  return { ok: true };
}

// 소속 팀 바꾸기(`setMemberTeam`)는 2026-10-28 지웠다 — 소속(현장 · 사무실)은 역할로 이미 정해져 화면에서 뺐다.
// `memberships.team_id` 값과 지난 이력(`member.team`)은 그대로 남는다.

// 개인 부여 · 차단은 0-J J3 부터 판정에 들지 않는다(권한 = 멤버십 단계, 17f §3-1 J-D10). 화면은 읽기 전용이고, 두 액션은 옛
// 화면 · 직접 호출에도 바꾸지 않게 늘 `forbidden` 을 돌려준다. 예전 값은 `membership_permission_overrides` · 보관표에 남아 있다.

export async function grantPermissionOverrideAction(_input: {
  membershipId: string;
  permissionKey: string;
  effect?: CapabilityEffect;
  expiresAt?: string | null;
  reason: string;
}): Promise<{ ok: boolean; error?: string; override?: MemberOverride }> {
  void _input; // 옛 화면 · 직접 호출과 모양을 맞추려고 받기만 한다.
  return { ok: false, error: "forbidden" };
}

export async function revokePermissionOverrideAction(_input: {
  membershipId: string;
  overrideId: string;
}): Promise<ActionResult> {
  void _input; // 옛 화면 · 직접 호출과 모양을 맞추려고 받기만 한다.
  return { ok: false, error: "forbidden" };
}

/**
 * 멤버 하드 삭제 가드(2026-07-13 모델 개편). 기본은 비활성화이고, 하드 삭제는
 * 잘못 만들었거나 한 번도 활성화되지 않은 계정에만 쓴다. 운영 또는
 * 재무 이력(근태 / 청소 / 연차)이 **이 조직에** 있으면 삭제를 막는다 — 삭제하면 그 기록이 연쇄 삭제되기 때문이다.
 * 허용되면 이 조직의 멤버십을 지우고, 다른 조직에 멤버십도 이력도 전혀 없을 때만 프로필 + 인증 로그인도 지운다(PMS 0-F).
 * 개발자 / manage_users 권한 필요. 보호 대상(owner/전무 ·
 * 개발자)과 마지막 활성 owner 는 지킨다. 자기 자신은 삭제할 수 없다.
 */
export async function deleteMember(membershipId: string): Promise<ActionResult> {
  const ctx = await resolveActor(membershipId);
  if ("error" in ctx) return { ok: false, error: ctx.error };
  if (!(await actorCanManageUsersInOrg(ctx.actorUserId, ctx.actorRole, ctx.membership.organization_id))) {
    return { ok: false, error: "forbidden" };
  }
  if (ctx.membership.user_id === ctx.actorUserId) return { ok: false, error: "cannot_delete_self" };
  const blocked = (await guardProtectedTarget(ctx)) ?? (await guardLastOwner(ctx.membership, { delete: true }));
  if (blocked) return { ok: false, error: blocked };

  const service = getSupabaseServiceClient();
  const userId = ctx.membership.user_id;

  const organizationId = ctx.membership.organization_id;

  // 활동 가드: **이 조직의** 근태 / 청소 / 휴가 이력이 하나라도 있으면 하드 삭제를 막고 기록을 그대로 둔다. 그런 멤버는
  // 비활성화한다. 다른 조직 이력은 세지 않는다(PMS 0-F, 2026-12-07) — 전에는 다른 회사 이력까지 세어 「이력 있음」이 떠서
  // 그 사람이 다른 회사에도 있다는 것이 드러났다. 다른 회사 기록은 아래 「계정 전체 삭제」 판단에서 따로 지킨다.
  const [att, clean, leave] = await Promise.all([
    service.from("attendance_sessions").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", userId),
    service.from("cleaning_sessions").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("staff_user_id", userId),
    service.from("annual_leave_requests").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("user_id", userId),
  ]);
  // 개수 조회가 실패하면 0 으로 보지 않는다(2026-11-11) — 「이력 없음」으로 흘리면 이력이 있는 사람이 지워지고 기록이 연쇄 삭제된다.
  if (att.error || clean.error || leave.error) return { ok: false, error: "delete_failed" };
  if ((att.count ?? 0) > 0 || (clean.count ?? 0) > 0 || (leave.count ?? 0) > 0) {
    return { ok: false, error: "has_activity" };
  }
  // 신분 서류(재류카드 · 마이넘버 카드 앞면)가 있으면 완전 삭제 대신 정지 — 퇴사 후 3년 보관 규칙(docs/product/41 §6, 2026-10-23 사용자).
  // 완전 삭제하면 프로필과 함께 서류 행이 바로 지워지고 사진만 저장소에 남았다. 정지하면 떠난 시각이 남아 3년 뒤 자동 정리된다.
  const { count: idDocs, error: idDocsError } = await service
    .from("staff_id_documents")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", ctx.membership.organization_id)
    .eq("user_id", userId);
  if (idDocsError) return { ok: false, error: "delete_failed" };
  if ((idDocs ?? 0) > 0) return { ok: false, error: "has_id_documents" };

  // 프로필 + 인증 로그인은 조직끼리 공유된다: 사용자가 다른 조직(어떤 상태든)에 속해 있으면
  // 이 조직의 멤버십만 지운다. 아니면 계정 전체를 지운다.
  const otherOrgs = await countOtherOrgMemberships(ctx.membership, false);
  if (otherOrgs === null) return { ok: false, error: "delete_failed" };
  let wholeAccount = deleteScope(otherOrgs) !== "membership";
  // 계정 전체를 지우면 프로필에 묶인 기록이 **모든 조직에서** 연쇄 삭제된다. 소속은 없지만 다른 조직에 **근태 · 청소 · 연차**
  // 이력이 남아 있으면(예전 회사 기록) 계정은 남기고 이 조직 멤버십만 지운다 — 화면 결과는 같은 「삭제됨」이라 다른 회사가
  // 드러나지 않는다. 남은 로그인은 어느 회사 화면에도 못 들어가고, 초대 코드로 다시 합류할 수 있다.
  // ⚠ 이 세 표만 본다. 프로필에 연쇄 삭제로 묶인 다른 표(교통비 · 급여 설정 · 게시판 등)에만 다른 회사 기록이 있으면 여전히
  //   계정 전체가 지워지고 그 기록도 사라진다(PMS 0-F 이전부터 같음 — 그대로 둠).
  // 이 확인만 조직 조건을 일부러 두지 않는다(사람 단위 — 프로필 삭제가 모든 조직 기록을 지우기 때문). 결과는 화면에 나가지 않는다.
  if (wholeAccount) {
    const [anyAtt, anyClean, anyLeave] = await Promise.all([
      service.from("attendance_sessions").select("id", { count: "exact", head: true }).eq("user_id", userId),
      service.from("cleaning_sessions").select("id", { count: "exact", head: true }).eq("staff_user_id", userId),
      service.from("annual_leave_requests").select("id", { count: "exact", head: true }).eq("user_id", userId),
    ]);
    // 조회가 실패하면 「없음」으로 보지 않는다.
    if (anyAtt.error || anyClean.error || anyLeave.error) return { ok: false, error: "delete_failed" };
    if ((anyAtt.count ?? 0) > 0 || (anyClean.count ?? 0) > 0 || (anyLeave.count ?? 0) > 0) wholeAccount = false;
  }

  // 순서(2026-11-11): ① DB 거래(개인 부여 · 차단 회수 → 멤버십 삭제 → 계정 전체면 프로필 삭제, `delete_membership_atomic`) →
  // ② 로그인 계정(auth) 삭제. auth 삭제는 거래에 넣을 수 없다. 전에는 auth 를 먼저 지워, 뒤의 멤버십 · 프로필 삭제가 실패하면
  // 로그인 없는 멤버십 · 프로필이 명단에 남았다. 이제 ① 이 실패하면 아무것도 안 지운다. ② 가 실패하면 프로필 · 멤버십 없는 빈 로그인만
  // 남는다 — 그 로그인을 잠가(쓸 수 없게) 두고 성공으로 돌려준다(이 조직에서 할 일은 끝났다). 잠금도 실패하면 로그만 남긴다.
  const { data: tx, error: txError } = await (service as unknown as MembershipRpcClient).rpc("delete_membership_atomic", {
    p_membership_id: membershipId,
    p_actor_user_id: ctx.actorUserId,
    p_delete_profile: wholeAccount,
  });
  if (txError || !tx) {
    if (txError) console.error("[users] delete_membership_atomic failed", txError.message);
    return { ok: false, error: isLastOwnerDbError(txError) ? "last_owner" : "delete_failed" };
  }
  if (tx.result === "last_owner") return { ok: false, error: "last_owner" };
  if (tx.result !== "ok") return { ok: false, error: "delete_failed" };

  if (wholeAccount && tx.profile_deleted) {
    const { error: authError } = await service.auth.admin.deleteUser(userId);
    if (authError) {
      console.error("[users] auth delete failed after membership/profile delete — locking the empty login", authError);
      const { error: banError } = await service.auth.admin.updateUserById(userId, { ban_duration: "876000h" });
      if (banError) console.error("[users] lock of the empty login also failed", banError);
    }
  }
  if ((tx.revoked ?? []).length > 0) {
    await logUserAudit({
      organizationId: ctx.membership.organization_id,
      actorUserId: ctx.actorUserId,
      action: "member.permissions_auto_revoke",
      targetId: membershipId,
      metadata: { keys: tx.revoked ?? [] },
    });
  }
  await logUserAudit({
    organizationId: ctx.membership.organization_id,
    actorUserId: ctx.actorUserId,
    action: "member.delete",
    targetId: membershipId,
    metadata: { user_id: userId, role: ctx.membership.role },
  });

  revalidatePath(LIST_PATH);
  revalidatePath(MOBILE_LIST_PATH);
  return { ok: true };
}
