import "server-only";

import { nationalityName } from "@/lib/identity-names";
import { loadCurrentIdDocument, loadIdDocumentBadges, type IdDocumentBadge, type IdDocumentView } from "@/lib/staff-documents/server";
import type { OrganizationRole, Role } from "@/config/roles";
import { CAPABILITY_KEYS, canBeDenied, capabilityPolicy, evaluateCapability } from "@/config/capabilities";
import { HIDDEN_CAPABILITIES } from "@/config/capability-groups";
import { resolveCapabilities } from "@/lib/capabilities-server";
import { getDictionary } from "@/lib/i18n";
import { findLockedEmails } from "@/lib/auth-attempt-limit";
import { listMemberOverrides } from "@/lib/permission-overrides-server";
import { loadMemberHistory, type MemberHistoryItem } from "@/lib/user-audit";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getOrgTeams } from "@/lib/teams";
import { canChangeTarget, removesLastOwner, targetLock } from "@/lib/user-management-guard";
import { actsAsOrgTopAdmin, canDelegateOwnerOnlyKeys, rolesAssignableBy } from "@/lib/user-management-gate";
import type { Database } from "@/types/database";

/**
 * 사용자 관리 화면 데이터 — 대시보드 `/admin/users` 와 모바일 `/mobile/users` 가 같이 읽는다(2026-10-20 모바일 추가 때 페이지에서 뺐다).
 * 판정(보호 대상 · 마지막 대표 · 권한 줄)은 서버 액션과 같은 식이다 — 화면은 막힌 이유를 보여 주기만 하고 최종 판단은 액션이 한다.
 * docs/product/17-user-profile-directory.md
 */

type MembershipRow = Database["public"]["Tables"]["memberships"]["Row"];
type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

export type DirectoryMemberVM = {
  membershipId: string;
  userId: string;
  name: string;
  email: string;
  phone: string;
  role: string;
  status: string;
  joinedAt: string | null;
  isSelf: boolean;
  /** 신분 서류 상태(칩용) — `staff_documents.view` 가 없으면 항상 null, 서류가 없어도 null. */
  idDoc: IdDocumentBadge | null;
  /** 로그인 잠김(같은 계정 10번 틀림, `auth_account_locks`) — 「잠김」 표시 · 「잠금 풀기」. */
  loginLocked: boolean;
};

export type PermRowVM = {
  kind: "cap";
  key: string;
  label: string;
  /** 서버가 계산한 최종값(역할 + 부여 − 차단). */
  on: boolean;
  source: "role" | "grant" | "deny" | "off";
  expires: string | null;
  overrideId: string | null;
  canToggle: boolean;
  /** 켤 때 기한을 묻는다(`asksExpiry` — 무기한도 고를 수 있다). */
  needsExpiry: boolean;
};

export type MemberPanelVM = {
  member: {
    membershipId: string;
    name: string;
    email: string;
    phone: string;
    /** 국적 + 이름 세 가지(docs/product/41 §2) — 화면 언어로 만든 표시용 줄. 빈 값은 「—」. */
    identityRows: { label: string; value: string }[];
    role: string;
    status: string;
    joinedAt: string | null;
    isSelf: boolean;
    teamId: string | null;
    loginLocked: boolean;
  };
  teams: { id: string; name: string; kind: string }[];
  perms: PermRowVM[];
  canManagePermissions: boolean;
  /**
   * 역할 고르기에 보일 역할 — 서버 `canAssignRole` 과 같은 판정(`rolesAssignableBy`, 0-G G2). 운영자 여부는 서버가 읽은 세션 값으로만
   * (화면이 actorRole 로 따로 계산하지 않는다).
   */
  assignableRoles: readonly OrganizationRole[];
  /** 이 사람을 바꿀 수 없는 이유 — 대표급(owner·전무). 바꿀 수 있으면 null. */
  lock: "top" | null;
  /** 조직의 마지막 활성 owner — 역할 변경 · 비활성 · 삭제가 막힌다. */
  lastOwner: boolean;
  /** 다른 조직 멤버십이 있다(상태 무관) — 삭제해도 로그인 계정은 남는다. */
  otherOrgs: boolean;
  /** 다른 조직에 활성 멤버십이 있다 — 비활성으로 바꿔도 로그인은 막히지 않는다. */
  otherOrgsActive: boolean;
  /** 최근 변경(audit_logs, 최신 10개) — 2026-10-20 권한 정리 ④. */
  history: MemberHistoryItem[];
  /** 신분 서류(재류카드 · 마이넘버 카드 앞면, docs/product/41 R2) — `staff_documents.view` 가 없으면 canView=false 로 아예 읽지 않는다. */
  /** `printHref` = A4 인쇄 화면(R3, 서류가 있을 때만). */
  /** canReview: 확인 · 다시 요청 버튼. 자기 서류는 누구도 안 된다(0-G G1 — 예전 개발자 예외 없앰). */
  idDocument: { canView: boolean; canReview: boolean; doc: IdDocumentView | null; printHref: string | null };
};

/** 지금 쓸 수 있는 초대코드 수(켜져 있고 · 기한 전 · 남은 횟수 있음) — 탭 숫자. */
export function countUsableInvites(rows: { expires_at: string | null; max_uses: number; used_count: number; is_active: boolean }[]): number {
  const now = Date.now();
  return rows.filter(
    (invite) => invite.is_active && invite.used_count < invite.max_uses && (!invite.expires_at || new Date(invite.expires_at).getTime() > now),
  ).length;
}

/** 이메일은 auth.admin.listUsers 에서(페이지를 다 돈다 — 빠지는 이메일이 없게). */
async function fetchAllEmails(ids: string[]): Promise<Map<string, string>> {
  const service = getSupabaseServiceClient();
  const map = new Map<string, string>();
  if (ids.length === 0) return map;
  const PAGE_SIZE = 50;
  let page = 1;
  while (true) {
    const { data } = await service.auth.admin.listUsers({ page, perPage: PAGE_SIZE });
    for (const user of data.users ?? []) {
      if (ids.includes(user.id)) map.set(user.id, user.email ?? "");
    }
    if ((data.users ?? []).length < PAGE_SIZE) break;
    page += 1;
  }
  return map;
}

export type UserDirectory = {
  members: DirectoryMemberVM[];
  memberships: MembershipRow[];
  profileMap: Map<string, Pick<ProfileRow, "id" | "name" | "phone_number" | "can_generate_report" | "nationality" | "name_ko" | "name_ja" | "name_en" | "name_katakana">>;
  emailMap: Map<string, string>;
  /** 이 보는 사람이 서류 상태를 읽을 수 있는가 — 「확인 대기」 거르기 칸을 그릴지 정한다. */
  canViewIdDocs: boolean;
};

/** 멤버 목록 — 지금 세션 회사만(0-G G1: 예전 플랫폼 세션의 「모든 회사」 갈래 없앰). */
export async function loadUserDirectory(session: AppSession): Promise<UserDirectory> {
  const service = getSupabaseServiceClient();
  const membershipQuery = service
    .from("memberships")
    .select("id, organization_id, user_id, role, status, joined_at, created_at, updated_at, team_id")
    .order("created_at", { ascending: false });
  const { data: membershipData } = await membershipQuery.eq("organization_id", session.organization.id);
  const memberships = (membershipData ?? []) as MembershipRow[];
  const userIds = [...new Set(memberships.map((membership) => membership.user_id))];

  const [{ data: profileData }, emailMap] = await Promise.all([
    userIds.length > 0
      ? service.from("profiles").select("id, name, phone_number, can_generate_report, nationality, name_ko, name_ja, name_en, name_katakana").in("id", userIds)
      : Promise.resolve({ data: [] }),
    fetchAllEmails(userIds),
  ]);
  const profileMap = new Map(
    ((profileData ?? []) as Pick<ProfileRow, "id" | "name" | "phone_number" | "can_generate_report" | "nationality" | "name_ko" | "name_ja" | "name_en" | "name_katakana">[]).map((profile) => [profile.id, profile]),
  );

  // 운영자도 회사 안에서는 멤버십 역할로 보인다(0-G G-D1 — 예전 「개발자」 표시 없앰).
  // 서류 상태는 권한이 있을 때만 읽는다(없으면 데이터 자체가 화면으로 안 간다).
  const canViewIdDocs = session.capabilities.includes("staff_documents.view");
  const [idDocByUser, lockedEmails] = await Promise.all([
    canViewIdDocs ? loadIdDocumentBadges(session.organization.id) : Promise.resolve(new Map<string, IdDocumentBadge>()),
    findLockedEmails([...emailMap.values()]),
  ]);

  const members: DirectoryMemberVM[] = memberships.map((membership) => {
    const profile = profileMap.get(membership.user_id);
    return {
      membershipId: membership.id,
      userId: membership.user_id,
      name: profile?.name ?? "",
      email: emailMap.get(membership.user_id) ?? "",
      phone: profile?.phone_number ?? "",
      role: membership.role,
      status: membership.status,
      joinedAt: membership.joined_at,
      isSelf: membership.user_id === session.user.id,
      idDoc: idDocByUser.get(membership.user_id) ?? null,
      loginLocked: lockedEmails.has((emailMap.get(membership.user_id) ?? "").trim().toLowerCase()),
    };
  });
  return { members, memberships, profileMap, emailMap, canViewIdDocs };
}

/** 「직원 서류」 탭 숫자 — 서류 목록과 같은 기준(이 조직 활성 멤버). */
export function countDocsPeople(members: DirectoryMemberVM[]): number {
  return members.filter((m) => m.status === "active").length;
}

/** 고른 사람의 상세(패널) — 목록에 없는 멤버십이면 null. */
export async function loadMemberPanel(session: AppSession, directory: UserDirectory, membershipId: string): Promise<MemberPanelVM | null> {
  const selected = directory.memberships.find((membership) => membership.id === membershipId);
  if (!selected) return null;
  const service = getSupabaseServiceClient();
  const dictionary = getDictionary(session.user.preferredLanguage);
  const { profileMap, emailMap } = directory;

  // 권한 표 · 보호 대상 변경은 그 회사 대표 · 전무 또는 그 회사 활성 멤버인 운영자(액션 `canManagePermissions` 와 같은 순수 판정
  // `actsAsOrgTopAdmin` — 0-G G2). 세션은 늘 활성 멤버 회사 하나라 `session.user.role` · `platformOperator` 가 그 회사 기준이다.
  const actorTopAdmin = actsAsOrgTopAdmin({ orgRole: session.user.role, platformOperator: session.user.platformOperator });
  const canManagePermissions = actorTopAdmin && selected.organization_id === session.organization.id;
  const profile = profileMap.get(selected.user_id);
  const isSelf = selected.user_id === session.user.id;
  const keys = dictionary.admin.users.console.keys;

  const targetLevel = targetLock({ role: selected.role });
  const topAdminInOrg = canManagePermissions;
  const lock = canChangeTarget({ topAdminInOrg }, targetLevel) ? null : targetLevel;

  const [teams, overrides, effective, ownerCount, otherOrgCounts, history] = await Promise.all([
    getOrgTeams(selected.organization_id),
    canManagePermissions && !isSelf ? listMemberOverrides(selected.organization_id, selected.user_id) : Promise.resolve([]),
    canManagePermissions && !isSelf
      ? resolveCapabilities({ organizationId: selected.organization_id, userId: selected.user_id, role: selected.role })
      : Promise.resolve([]),
    selected.role === "owner" && selected.status === "active"
      ? service
          .from("memberships")
          .select("id", { count: "exact", head: true })
          .eq("organization_id", selected.organization_id)
          .eq("role", "owner")
          .eq("status", "active")
          .then(({ count }) => count ?? 0)
      : Promise.resolve(0),
    service
      .from("memberships")
      .select("status")
      .eq("user_id", selected.user_id)
      .neq("organization_id", selected.organization_id)
      .then(({ data }) => {
        const rows = (data ?? []) as { status: string }[];
        return { any: rows.length, active: rows.filter((row) => row.status === "active").length };
      }),
    loadMemberHistory(selected.organization_id, selected.id),
  ]);
  const canViewDocuments =
    session.capabilities.includes("staff_documents.view") && selected.organization_id === session.organization.id;
  const idDocument = canViewDocuments
    ? await loadCurrentIdDocument(selected.organization_id, selected.user_id, { withPhotos: true })
    : null;
  const lastOwner = removesLastOwner({ target: selected, change: { delete: true }, activeOwnerCount: ownerCount });

  // 한 목록 안에서 「역할로 받음 · 개인 부여 · 개인 차단 · 꺼짐」을 줄마다 한 줄 글로 보여 준다. 판정식(역할 + 부여 − 차단)은
  // 서버가 계산한 최종값(`resolveCapabilities`)을 그대로 쓴다 — 화면이 따로 계산하면 언젠가 어긋난다.
  const perms: PermRowVM[] = [];
  // 대표만 주고 거두는 키(`developerOnly` 표시)를 그릴 수 있나 — 액션과 같은 순수 판정(`canDelegateOwnerOnlyKeys`): 세션 회사의
  // 대표 또는 그 회사 활성 멤버인 운영자, 그리고 대상이 그 회사 멤버일 때만(0-G G1 항목 9).
  const canDelegateOwnerKeys =
    selected.organization_id === session.organization.id &&
    canDelegateOwnerOnlyKeys({ orgRole: session.user.role, platformOperator: session.user.platformOperator });
  if (canManagePermissions && !isSelf && !lock) {
    for (const key of CAPABILITY_KEYS) {
      const policy = capabilityPolicy(key);
      if (policy.systemOnly) continue;
      // 쓰는 화면이 없는 키는 그리지 않는다(`HIDDEN_CAPABILITIES`, 2026-10-22).
      if (HIDDEN_CAPABILITIES.includes(key)) continue;
      // 위임 자체가 권한 상승인 키(`developerOnly` 표시 — user.manage)는 위 판정이 참일 때만 그린다(액션과 같은 함수).
      if (policy.developerOnly && !canDelegateOwnerKeys) continue;
      const fromRole = evaluateCapability({ capability: key, role: selected.role, granted: false, denied: false });
      const grant = overrides.find((override) => override.key === key && override.effect === "grant");
      const deny = overrides.find((override) => override.key === key && override.effect === "deny");
      const on = effective.includes(key);
      // 역할이 더는 받지 않는 키의 차단은 「꺼짐」으로 보인다(쓸모없는 차단 — 켜면 부여가 차단을 회수한다, 2026-10-22).
      const source: PermRowVM["source"] = deny && fromRole ? "deny" : grant ? "grant" : fromRole ? "role" : "off";
      // 대표 · 전무는 키의 개인 지정 허용 여부와 무관하게 전부 켜고 끈다(2026-10-21 「역할 = 기본 틀, 나머지는 사람마다」).
      const canToggle =
        source === "grant" || source === "deny"
          ? true
          : source === "role"
            ? (topAdminInOrg || policy.individualDeny) && canBeDenied(selected.role as Role)
            : topAdminInOrg || policy.individualGrant;
      if (source === "off" && !canToggle) continue;
      perms.push({
        kind: "cap",
        key,
        label: keys[key]?.label ?? key,
        on,
        source,
        expires: (deny ?? grant)?.expires ?? null,
        overrideId: (deny ?? grant)?.id ?? null,
        canToggle,
        needsExpiry: policy.asksExpiry,
      });
    }
  }

  return {
    member: {
      membershipId: selected.id,
      name: profile?.name ?? "",
      email: emailMap.get(selected.user_id) ?? "",
      phone: profile?.phone_number ?? "",
      identityRows: [
        {
          label: dictionary.onboarding.identity.nationalityLabel,
          value: profile?.nationality ? nationalityName(profile.nationality, session.user.preferredLanguage) : "",
        },
        profile?.nationality === "JP"
          ? { label: dictionary.onboarding.identity.nameJaLabel, value: profile?.name_ja ?? "" }
          : { label: dictionary.onboarding.identity.nameKoLabel, value: profile?.name_ko ?? "" },
        { label: dictionary.onboarding.identity.nameEnLabel, value: profile?.name_en ?? "" },
        { label: dictionary.onboarding.identity.nameKatakanaLabel, value: profile?.name_katakana ?? "" },
      ],
      role: selected.role,
      status: selected.status,
      joinedAt: selected.joined_at,
      isSelf,
      teamId: selected.team_id ?? null,
      loginLocked: directory.members.find((member) => member.membershipId === selected.id)?.loginLocked ?? false,
    },
    teams,
    perms,
    canManagePermissions,
    assignableRoles: rolesAssignableBy(topAdminInOrg),
    lock,
    lastOwner,
    otherOrgs: otherOrgCounts.any > 0,
    otherOrgsActive: otherOrgCounts.active > 0,
    history,
    idDocument: {
      canView: canViewDocuments,
      canReview: !isSelf,
      doc: idDocument,
      printHref: idDocument ? `/account/id-card/print?u=${selected.user_id}` : null,
    },
  };
}

/** 탭 숫자 — 이 조직에서 지금 쓸 수 있는 초대코드 수. */
export async function loadUsableInviteCount(session: AppSession): Promise<number | null> {
  const { data } = await getSupabaseServiceClient()
    .from("invite_codes")
    .select("expires_at, max_uses, used_count, is_active")
    .eq("organization_id", session.organization.id);
  return countUsableInvites((data ?? []) as { expires_at: string | null; max_uses: number; used_count: number; is_active: boolean }[]);
}
