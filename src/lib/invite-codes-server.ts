import "server-only";

import type { OrganizationRole, Role } from "@/config/roles";
import { ORG_TIERS, defaultTierForRole, type OrgTier } from "@/config/capabilities";
import { EMPLOYMENT_TYPES } from "@/lib/announcement-target";
import type { EmploymentType } from "@/lib/attendance";
import { actorRankInOrg, rolesAssignableBy, type ActorRank } from "@/lib/user-management-gate";
import { asOrgTier } from "@/lib/capabilities-server";
import { inviteState, inviteTiersFor, issuerCanStillIssue, type InviteState } from "@/lib/invite-list";
import { getDictionary, isLocale, type Locale } from "@/lib/i18n";
import { DEFAULT_INVITE_MAX_USES, buildInviteName, defaultInviteExpiry, generateInviteCode } from "@/lib/invite-code-gen";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { isYmd, tokyoDayEndExclusive, tokyoToday } from "@/lib/tokyo-date";
import { INVITE_AUDIT_TARGET, logUserAudit } from "@/lib/user-audit";
import { actorCanManageUsersInOrg, readActorRankInOrg } from "@/lib/user-management-access";
import type { Database } from "@/types/database";

/**
 * 초대코드 만들기 · 끄기 · 켜기 · 삭제 — **결과를 돌려주는** 서버 공용 본체(2026-10-20).
 *
 * 대시보드(`/admin/settings/actions.ts` 의 폼 액션 — 결과를 주소 쿼리로 바꿔 넘긴다)와 모바일(`/mobile/users/actions.ts`
 * — 결과를 그대로 화면에 돌려준다)이 같은 판정 · 같은 쓰기를 쓰게 여기로 모았다. 권한 판정은 `/admin/users` 와 같다
 * (개발자이거나 그 조직에서 `user.manage` 를 받음). docs/product/17-user-profile-directory.md
 */

// owner 와 cs_staff 는 초대 코드 셀프 생성에서 일부러 뺐다(2026-07-09):
// owner 는 아직 만들지 않은 별도 1회용 흐름이 필요하고, cs_staff 는 초대 분류 자체가 없다
// (관리자 지정 전용, src/config/roles.ts).
export const INVITE_DEFAULT_ROLES = [
  "staff",
  "part_time_staff",
  "office_admin",
  "field_manager",
] as const satisfies readonly OrganizationRole[];

/**
 * `sessionOrganizationId` — 지금 세션의 조직(플랫폼 전용 세션이면 null). PMS 0-F 3단계: 초대 만들기 · 켜기/끄기 · 삭제는 **세션 조직에만**
 * — 여러 회사를 관리하는 사람도 지금 고른 회사 밖의 코드는 만들거나 건드리지 못한다(폼 값 `organizationId` 를 믿지 않음).
 * 조직 없는 플랫폼(개발자) 세션만 고른 조직으로 할 수 있고, 그때도 `actorCanManageUsersInOrg` 를 다시 거친다.
 */
export type InviteActor = { userId: string; role: Role; sessionOrganizationId: string | null };
/** `invalid_code` — 직접 넣은 코드가 형식(6~32자 · 영문 대문자 · 숫자 · 하이픈)에 맞지 않음(2026-11-11). */
/** `employment_admin_only` — 고용 형태가 든 코드를 켜기 · 다시 켜기는 어드민 단계만(J5 ⑦ — 매니저에게 따로 알린다). */
export type InviteError =
  | "forbidden"
  | "invalid_invite"
  | "invalid_code"
  | "duplicate_code"
  | "employment_admin_only"
  | "save_failed";
export type InviteResult = { ok: true } | { ok: false; error: InviteError };

type InviteInsert = Database["public"]["Tables"]["invite_codes"]["Insert"];

/**
 * 지금 세션 조직의 코드만 만들기 · 켜기/끄기 · 삭제(PMS 0-F 3단계). 조직 없는 세션은 셋 다 거절 —
 * 화면도 그 세션엔 목록 · 만들기를 비우고 「회사를 고른 뒤 관리」 안내만 보인다(만들 수만 있고 끄기 · 지우기를
 * 못 하는 반쪽 상태를 막는다). 개발자는 회사를 골라 들어간 뒤 그 회사 세션으로 관리한다.
 */
function inviteOrgAllowed(actor: InviteActor, organizationId: string): boolean {
  return actor.sessionOrganizationId !== null && actor.sessionOrganizationId === organizationId;
}

/**
 * 이 사람이 초대코드 기본 역할로 줄 수 있는 역할 — 역할 바꾸기와 **같은 판정**(`rolesAssignableBy(actorRankInOrg)`, 0-J J3c): 어드민 단계(그 회사
 * 활성 멤버인 운영자 포함)는 전부, 매니저 단계는 스태프 단계 역할만(J-D3). 「대표 역할 없음 — 맨 위 = 어드민 단계」(2026-12-10). 초대 코드가 단계를
 * 고르는 건 J5 — 지금은 역할 → 단계 규칙.
 */
export function selectableInviteRoles(actor: ActorRank | null): OrganizationRole[] {
  const allowed = rolesAssignableBy(actor);
  return INVITE_DEFAULT_ROLES.filter((candidate) => allowed.includes(candidate));
}

/**
 * 0-J J5 ⑦ — 초대는 **단계**를 고른다(역할 대신). 단계 고르기는 단계 바꾸기와 같은 순서 규칙(DB `tier_change_allowed(rank, 'staff', tier)`):
 * 어드민 단계(그 회사 활성 멤버인 운영자 포함)는 세 단계 모두, 매니저 단계는 스태프만(J-D3 · E3), 그 밖은 없음.
 */
export function selectableInviteTiers(actor: ActorRank | null): OrgTier[] {
  return inviteTiersFor(actor);
}

/** 고용 형태는 어드민 단계만 정한다(J5 결정 5 — DB `can_change_employment_type` 와 같은 기준: 어드민 단계 또는 활성 운영자 멤버). */
export function canSetInviteEmployment(actor: ActorRank | null): boolean {
  return actor === "admin";
}

/**
 * 단계 → 가입할 때 붙는 표시 역할(서버만 정함). 역할은 이제 표시 · 기본 단계의 입력일 뿐이라(17f §3-1) 단계마다 대표 역할 하나:
 * 어드민 → 오피스 관리자, 매니저 → 현장 매니저, 스태프 → 고용 형태가 아르바이트면 파트타임, 아니면 스태프.
 * 가입 RPC 는 코드의 `tier` 를 그대로 멤버십 단계로 쓴다(역할 규칙으로 다시 계산하지 않음).
 */
export function inviteRoleForTier(tier: OrgTier, employmentType: EmploymentType | null): OrganizationRole {
  if (tier === "admin") return "office_admin";
  if (tier === "manager") return "field_manager";
  return employmentType === "hourly" ? "part_time_staff" : "staff";
}

/** 코드의 실제 단계 — 예전 코드(tier 비어 있음)는 역할의 기본 단계(결정 B, DB 와 같은 `coalesce(tier, default_tier_for_role(default_role))`). */
export function effectiveInviteTier(row: { tier: OrgTier | null; default_role: OrganizationRole }): OrgTier {
  return row.tier ?? defaultTierForRole(row.default_role);
}

/**
 * 만들기 폼이 보일 선택지 — 그 **조직의** 멤버십 단계로 서버 판정과 같은 함수(세션 역할은 다른 조직 것일 수 있다, 2026-10-26 버그 수정).
 * 골랐다가 서버에서 거절되게 두지 않고 고를 수 없는 단계 · 고용 형태는 처음부터 숨긴다.
 */
export async function inviteFormOptionsInOrg(
  actor: InviteActor,
  organizationId: string,
): Promise<{ tiers: OrgTier[]; canSetEmployment: boolean }> {
  const rank = await readActorRankInOrg(actor.userId, organizationId);
  return { tiers: selectableInviteTiers(rank), canSetEmployment: canSetInviteEmployment(rank) };
}

function isOrgTier(value: string): value is OrgTier {
  return (ORG_TIERS as readonly string[]).includes(value);
}

function isEmploymentType(value: string): value is EmploymentType {
  return (EMPLOYMENT_TYPES as readonly string[]).includes(value);
}

function normalizeInviteCode(value: string) {
  return value.trim().toUpperCase().replace(/\s+/g, "-");
}

/**
 * 직접 넣는 코드의 형식(2026-11-11) — 자동 코드(`HARU-K7M2QP`, 영문 대문자 · 숫자 · 하이픈)와 같은 글자만, 6~32자.
 * 짧은 코드는 맞혀 보기 쉽고, 한글 · 기호는 말로 불러 주거나 옮겨 적을 때 틀린다. 정리(`normalizeInviteCode`) 뒤에 본다.
 */
const MANUAL_INVITE_CODE = /^[A-Z0-9](?:[A-Z0-9-]{4,30})[A-Z0-9]$/;
export function isValidManualInviteCode(code: string): boolean {
  return MANUAL_INVITE_CODE.test(code);
}

/** 만료 = 고른 날의 **도쿄** 23:59:59(2026-11-11). 전에는 UTC 23:59:59 라 도쿄로는 다음 날 오전 8:59 까지 쓰였다. */
function dateToExpiry(value: string) {
  return new Date(Date.parse(tokyoDayEndExclusive(value)) - 1000).toISOString();
}

/** 자동 생성되는 초대코드 이름을 만든 사람의 표시 언어로 쓰기 위한 조회. */
async function getActorLocale(userId: string): Promise<Locale> {
  const { data } = await getSupabaseServiceClient()
    .from("profiles")
    .select("preferred_language")
    .eq("id", userId)
    .maybeSingle();
  const preferred = (data as { preferred_language: string } | null)?.preferred_language;
  return isLocale(preferred) ? preferred : "ko";
}

export async function createInviteCodeAs(
  actor: InviteActor,
  input: {
    organizationId: string;
    tier: string;
    /** 비우면 「나중에」(null). 어드민 단계만 정할 수 있다. */
    employmentType?: string | null;
    code?: string;
    name?: string;
    expiresAt?: string;
    maxUses?: string | number;
  },
): Promise<InviteResult> {
  const organizationId = input.organizationId;
  const rawTier = String(input.tier ?? "").trim();
  const rawEmployment = String(input.employmentType ?? "").trim();
  // 이름 / 코드 / 만료일 / 최대 사용 횟수는 비워 보낼 수 있다. 비면 여기서 자동으로 채운다(2026-09-09).
  const rawCode = String(input.code ?? "").trim();
  const rawName = String(input.name ?? "").trim();
  const rawExpiresAt = String(input.expiresAt ?? "").trim();
  const rawMaxUses = String(input.maxUses ?? "").trim();

  if (!organizationId || !isOrgTier(rawTier) || (rawEmployment !== "" && !isEmploymentType(rawEmployment))) {
    return { ok: false, error: "invalid_invite" };
  }
  const tier: OrgTier = rawTier;
  const employmentType: EmploymentType | null = rawEmployment === "" ? null : (rawEmployment as EmploymentType);
  if (!inviteOrgAllowed(actor, organizationId)) return { ok: false, error: "forbidden" };
  if (!(await actorCanManageUsersInOrg(actor.userId, actor.role, organizationId))) {
    return { ok: false, error: "forbidden" };
  }
  // 판정은 **그 조직의 멤버십 단계**로(세션 역할 아님). DB 트리거(invite_codes_tier_guard)가 같은 규칙을 한 번 더 본다.
  const rank = await readActorRankInOrg(actor.userId, organizationId);
  if (!selectableInviteTiers(rank).includes(tier)) return { ok: false, error: "invalid_invite" };
  if (employmentType !== null && !canSetInviteEmployment(rank)) return { ok: false, error: "forbidden" };
  const defaultRole = inviteRoleForTier(tier, employmentType);

  const service = getSupabaseServiceClient();
  const { data: organizationResult } = await service.from("organizations").select("name, slug").eq("id", organizationId).maybeSingle();
  const organization = organizationResult as { name: string; slug: string | null } | null;
  if (!organization) return { ok: false, error: "invalid_invite" };

  const today = tokyoToday();
  const expiresAt = isYmd(rawExpiresAt) ? rawExpiresAt : defaultInviteExpiry(today);
  const parsedMaxUses = Number(rawMaxUses);
  const maxUses = Number.isInteger(parsedMaxUses) && parsedMaxUses >= 1 ? parsedMaxUses : DEFAULT_INVITE_MAX_USES;

  const dictionary = getDictionary(await getActorLocale(actor.userId));
  const tierCopy = dictionary.admin.users.console;
  const tierName = tier === "admin" ? tierCopy.wTierAdmin : tier === "manager" ? tierCopy.wTierManager : tierCopy.wTierStaff;
  const name = rawName || buildInviteName(dictionary.admin.settings.inviteAutoName, tierName, today);

  const codeSource = organization.slug || organization.name;
  const isAutoCode = !rawCode;
  if (!isAutoCode && !isValidManualInviteCode(normalizeInviteCode(rawCode))) return { ok: false, error: "invalid_code" };

  // `invite_codes.code` 는 전역 unique 다. 자동 생성 코드가 부딪히면 조용히 다시 뽑고, 사용자가
  // 직접 넣은 코드가 부딪히면 그 사실을 알려준다 — 말없이 다른 코드로 바꿔치기하면 안 된다.
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const code = isAutoCode ? generateInviteCode(codeSource) : normalizeInviteCode(rawCode);
    const invite: InviteInsert = {
      code,
      created_by_user_id: actor.userId,
      default_role: defaultRole,
      tier,
      employment_type: employmentType,
      expires_at: dateToExpiry(expiresAt),
      max_uses: maxUses,
      name,
      organization_id: organizationId,
    };
    const { data: created, error } = await service.from("invite_codes").insert(invite).select("id").single();
    if (!error) {
      await logUserAudit({
        organizationId,
        actorUserId: actor.userId,
        action: "invite.create",
        targetType: INVITE_AUDIT_TARGET,
        targetId: (created as { id: string } | null)?.id ?? null,
        metadata: { code, role: defaultRole, tier, employment: employmentType, expires: expiresAt, max_uses: maxUses },
      });
      return { ok: true };
    }
    // DB 단계 가드가 거절(42501) — 앱 판정과 DB 사이에 단계가 바뀐 경우.
    if (error.code === "42501") return { ok: false, error: "forbidden" };
    if (error.code === "23505") {
      if (isAutoCode) continue;
      return { ok: false, error: "duplicate_code" };
    }
    return { ok: false, error: "save_failed" };
  }
  return { ok: false, error: "save_failed" };
}

export async function setInviteCodeActiveAs(
  actor: InviteActor,
  input: { inviteCodeId: string; organizationId: string; active: boolean },
): Promise<InviteResult> {
  if (!input.inviteCodeId || !input.organizationId) return { ok: false, error: "forbidden" };
  if (!inviteOrgAllowed(actor, input.organizationId)) return { ok: false, error: "forbidden" };
  if (!(await actorCanManageUsersInOrg(actor.userId, actor.role, input.organizationId))) {
    return { ok: false, error: "forbidden" };
  }
  const service = getSupabaseServiceClient();
  // 켜기 · 끄기 모두 **줄 수 있는 단계의 코드만**(J5 ⑦ 고치기 1 A) — 매니저는 어드민 · 매니저 코드를 켜지도 끄지도 못한다(목록에도 안 보인다).
  // 켜기(이미 켜진 코드의 「다시 켜기」 포함)는 책임자를 하는 사람으로 바꾸는 보증이라, 고용 형태가 든 코드는 어드민 단계만(결정 5).
  // 같은 판정을 DB(`set_invite_code_active` → 트리거 invite_codes_tier_guard)가 다시 본다 — 여기는 먼저 알려 주는 자리.
  const { data: invite, error: readError } = await service
    .from("invite_codes")
    .select("default_role, tier, employment_type")
    .eq("id", input.inviteCodeId)
    .eq("organization_id", input.organizationId)
    .maybeSingle();
  if (readError) return { ok: false, error: "save_failed" };
  const row = invite as { default_role: OrganizationRole; tier: OrgTier | null; employment_type: string | null } | null;
  if (!row?.default_role) return { ok: false, error: "invalid_invite" };
  const rank = await readActorRankInOrg(actor.userId, input.organizationId);
  if (!selectableInviteTiers(rank).includes(effectiveInviteTier(row))) return { ok: false, error: "forbidden" };
  if (input.active && row.employment_type !== null && !canSetInviteEmployment(rank)) {
    return { ok: false, error: "employment_admin_only" };
  }
  // 쓰기는 조직 범위 RPC 로 — 행위자를 DB 에 넘겨 단계 가드가 판정하게 한다. 다른 조직 · 없는 코드는 not_found.
  const { data: rpcData, error } = await service.rpc("set_invite_code_active", {
    p_actor_user_id: actor.userId,
    p_invite_code_id: input.inviteCodeId,
    p_organization_id: input.organizationId,
    p_active: input.active,
  });
  if (error) return { ok: false, error: "save_failed" };
  const result = (rpcData as { result?: string } | null)?.result;
  if (result === "forbidden") return { ok: false, error: "forbidden" };
  if (result === "employment_admin_only") return { ok: false, error: "employment_admin_only" };
  // 바뀐 줄이 없으면(없는 코드 · 다른 조직 코드) 기록하지 않는다.
  if (result !== "ok") return { ok: false, error: "invalid_invite" };
  await logUserAudit({
    organizationId: input.organizationId,
    actorUserId: actor.userId,
    action: "invite.active",
    targetType: INVITE_AUDIT_TARGET,
    targetId: input.inviteCodeId,
    // 켜기는 하는 사람을 책임자로 바꾼다(DB set_invite_code_active) — 누가 보증을 넘겨받았는지 기록에 남긴다.
    metadata: input.active ? { to: true, issuer: actor.userId } : { to: false },
  });
  return { ok: true };
}

export async function deleteInviteCodeAs(
  actor: InviteActor,
  input: { inviteCodeId: string; organizationId: string },
): Promise<InviteResult> {
  if (!input.inviteCodeId || !input.organizationId) return { ok: false, error: "forbidden" };
  if (!inviteOrgAllowed(actor, input.organizationId)) return { ok: false, error: "forbidden" };
  if (!(await actorCanManageUsersInOrg(actor.userId, actor.role, input.organizationId))) {
    return { ok: false, error: "forbidden" };
  }
  // 완전 삭제(MVP 삭제 정책). 조직 범위. 이 코드로 이미 가입한 구성원은 멤버십을 그대로 유지하며, 코드 레코드만 지워진다.
  // 줄 수 있는 단계의 코드만(J5 ⑦ 고치기 1 A) — 판정은 DB(`delete_invite_code` → 트리거)가 한다: 하는 사람을 넘겨 지우고,
  // 단계가 안 맞으면 forbidden, 없는 코드 · 다른 조직은 not_found.
  const { data: rpcData, error } = await getSupabaseServiceClient().rpc("delete_invite_code", {
    p_actor_user_id: actor.userId,
    p_invite_code_id: input.inviteCodeId,
    p_organization_id: input.organizationId,
  });
  if (error) return { ok: false, error: "save_failed" };
  const result = (rpcData as { result?: string } | null)?.result;
  if (result === "forbidden") return { ok: false, error: "forbidden" };
  if (result !== "ok") return { ok: false, error: "invalid_invite" };
  await logUserAudit({
    organizationId: input.organizationId,
    actorUserId: actor.userId,
    action: "invite.delete",
    targetType: INVITE_AUDIT_TARGET,
    targetId: input.inviteCodeId,
  });
  return { ok: true };
}

type InviteCodeRow = Database["public"]["Tables"]["invite_codes"]["Row"];

/** 목록 한 줄 — 코드 + 실제 단계 · 상태 · 책임자 이름 · 이 사람이 켜기/끄기 할 수 있는지(서버가 정함). */
export type InviteListRow = {
  invite: InviteCodeRow;
  tier: OrgTier;
  state: InviteState;
  issuerName: string | null;
  /** 켜기(다시 켜기 · 보증) 가능 — 고용 형태가 든 코드는 어드민 단계만. 끄기 · 지우기는 목록에 보이면 늘 가능(단계 거르기 뒤라). */
  canActivate: boolean;
};

/**
 * 책임자들의 그 회사 순위 — 활성 멤버십 단계 + 활성 운영자면 어드민(`actorRankInOrg`, DB `member_management_rank` 와 같은 기준).
 * 읽기 실패는 닫는다(빈 Map → 모두 멈춤으로 보인다).
 */
export async function readIssuerRanks(organizationId: string, userIds: string[]): Promise<Map<string, ActorRank>> {
  const ranks = new Map<string, ActorRank>();
  const ids = [...new Set(userIds)];
  if (ids.length === 0) return ranks;
  const service = getSupabaseServiceClient();
  const [membership, platform] = await Promise.all([
    service.from("memberships").select("user_id, tier").eq("organization_id", organizationId).eq("status", "active").in("user_id", ids),
    service.from("platform_admins").select("user_id").eq("is_active", true).in("user_id", ids),
  ]);
  if (membership.error || platform.error) return ranks;
  const operators = new Set(((platform.data ?? []) as { user_id: string }[]).map((row) => row.user_id));
  for (const row of (membership.data ?? []) as { user_id: string; tier: string | null }[]) {
    const rank = actorRankInOrg({ orgTier: asOrgTier(row.tier), platformOperator: operators.has(row.user_id) });
    if (rank) ranks.set(row.user_id, rank);
  }
  return ranks;
}

/**
 * 초대 목록(PC · 모바일 · 탭 숫자 공용, J5 ⑦ 고치기 1 A) — 그 회사 코드 중 **이 사람이 줄 수 있는 단계의 코드만** 서버에서 거른다
 * (매니저에게 어드민 · 매니저 코드의 코드 글자가 내려가지 않게). 상태에는 책임자 판정(②, `issuerCanStillIssue`)이 들어간다.
 */
export async function listInvitesForActor(actorUserId: string, organizationId: string, nowMs: number): Promise<InviteListRow[]> {
  const service = getSupabaseServiceClient();
  const rank = await readActorRankInOrg(actorUserId, organizationId);
  const allowed = selectableInviteTiers(rank);
  if (allowed.length === 0) return [];
  const { data, error } = await service
    .from("invite_codes")
    .select(
      "id, code, name, organization_id, default_role, tier, employment_type, expires_at, max_uses, used_count, is_active, created_by_user_id, issued_by_user_id, created_at, updated_at",
    )
    .eq("organization_id", organizationId)
    .order("created_at", { ascending: false });
  if (error) return [];
  const invites = ((data ?? []) as InviteCodeRow[]).filter((invite) => allowed.includes(effectiveInviteTier(invite)));
  const issuerIds = invites.map((invite) => invite.issued_by_user_id).filter((id): id is string => Boolean(id));
  const [issuerRanks, names] = await Promise.all([
    readIssuerRanks(organizationId, issuerIds),
    issuerIds.length
      ? service.from("profiles").select("id, name").in("id", [...new Set(issuerIds)])
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const nameById = new Map(((names.data ?? []) as { id: string; name: string }[]).map((row) => [row.id, row.name]));
  return invites.map((invite) => {
    const tier = effectiveInviteTier(invite);
    const issuerRank = invite.issued_by_user_id ? (issuerRanks.get(invite.issued_by_user_id) ?? null) : null;
    return {
      invite,
      tier,
      state: inviteState(invite, nowMs, issuerCanStillIssue(issuerRank, tier, invite.employment_type)),
      issuerName: invite.issued_by_user_id ? (nameById.get(invite.issued_by_user_id) ?? null) : null,
      canActivate: invite.employment_type === null || canSetInviteEmployment(rank),
    };
  });
}

type OrganizationRow = Database["public"]["Tables"]["organizations"]["Row"];

/**
 * 초대를 만들 수 있는 조직 — 내가 **활성 멤버인 회사** 중 사용자를 관리할 수 있는 곳만: 그 회사 단계에 `user.manage` 가 있는 곳(어드민 · 매니저 단계), `user.manage` 를
 * 위임받은 곳, 또는 그 회사 활성 멤버인 플랫폼 운영자(0-G G1 재검토 3 — 예전 운영자 「모든 회사」 갈래 없앰, G-D1 고침).
 * 판정은 `actorCanManageUsersInOrg`(멤버십 · `platform_admins` 를 서버에서 읽어 `canManageUsersInOrg`) — 메뉴 · 페이지 문 ·
 * 서버 액션과 같은 함수라 서로 어긋나지 않는다. 멤버십 없는 운영자는 빈 목록.
 */
export async function listManageableOrganizations(userId: string, role: string): Promise<OrganizationRow[]> {
  const service = getSupabaseServiceClient();
  const { data: membershipData } = await service.from("memberships").select("organization_id").eq("user_id", userId).eq("status", "active");
  const organizationIds: string[] = [];
  for (const membership of (membershipData ?? []) as { organization_id: string }[]) {
    if (await actorCanManageUsersInOrg(userId, role as Role, membership.organization_id)) organizationIds.push(membership.organization_id);
  }
  if (organizationIds.length === 0) return [];
  const { data } = await service
    .from("organizations")
    .select("id, name, slug, status, created_at, updated_at")
    .in("id", organizationIds)
    .order("created_at", { ascending: false });
  return (data ?? []) as OrganizationRow[];
}
