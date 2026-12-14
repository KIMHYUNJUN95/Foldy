import "server-only";

import { nationalityName } from "@/lib/identity-names";
import { loadCurrentIdDocument, loadIdDocumentBadges, type IdDocumentBadge, type IdDocumentView } from "@/lib/staff-documents/server";
import type { OrganizationRole } from "@/config/roles";
import { DEFAULT_ENABLED_FEATURES } from "@/config/features";
import { asOrgTier } from "@/lib/capabilities-server";
import { buildTierPermissionView, type TierPermissionView } from "@/lib/tier-permission-view";
import { getDictionary } from "@/lib/i18n";
import { findLockedEmails } from "@/lib/auth-attempt-limit";
import { readActorRankInOrg, readLastAdminInput } from "@/lib/user-management-access";
import { loadMemberHistory, type MemberHistoryItem } from "@/lib/user-audit";
import type { AppSession } from "@/lib/session";
import { listInvitesForActor } from "@/lib/invite-codes-server";
import { readActiveOperatorIds } from "@/lib/platform-operator-flags";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getOrgTeams, type TeamRow } from "@/lib/teams";
import { resolveEmploymentWithSince } from "@/lib/employment-type";
import { EmploymentHistoryReadError, loadEmploymentHistoryByUser, type EmploymentHistoryUserRow } from "@/lib/employment-type-server";
import type { EmploymentType } from "@/lib/attendance";
import { tokyoToday } from "@/lib/tokyo-date";
import { canChangeTarget, removesLastOwner, targetLock } from "@/lib/user-management-guard";
import { isOrgAdminTier, rolesAssignableBy } from "@/lib/user-management-gate";
import { tierControlFor, type TierControl } from "@/lib/member-tier";
import type { Database } from "@/types/database";

/**
 * 사용자 관리 화면 데이터 — 대시보드 `/admin/users` 와 모바일 `/mobile/users` 가 같이 읽는다(2026-10-20 모바일 추가 때 페이지에서 뺐다).
 * 판정(보호 대상 · 마지막 어드민 · 권한 줄)은 서버 액션과 같은 식이다 — 화면은 막힌 이유를 보여 주기만 하고 최종 판단은 액션이 한다.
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
  /** 멤버십 단계(admin · manager · staff, 0-J) — J5 목록 「단계」 칸 · 거르기. */
  tier: "admin" | "manager" | "staff" | null;
  /** 활성 플랫폼 운영자(0-J J-D7) — 단계 대신 「개발자」로만 보인다(표시 전용 · 거르기 · 권한은 `tier`). 못 읽었으면 false. */
  isDeveloper: boolean;
  /** 소속 팀(`memberships.team_id`) — 이름은 화면이 `resolveTeamName()` 으로. */
  teamId: string | null;
  /** 오늘(도쿄) 고용 형태 · 시작일 — 이력 읽기 실패면 null(「—」). */
  employment: { type: EmploymentType; since: string | null } | null;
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
    /** 멤버십 단계(admin · manager · staff, 0-J) — 권한은 이것으로 정해진다. 역할은 직책 표시. */
    tier: string | null;
    /** 활성 플랫폼 운영자(0-J J-D7) — 머리 · 요약 · 단계 줄에 단계 대신 「개발자」. 단계 바꾸기 · 권한 보기는 `tier` 그대로. */
    isDeveloper: boolean;
    status: string;
    joinedAt: string | null;
    isSelf: boolean;
    teamId: string | null;
    loginLocked: boolean;
    /** 오늘(도쿄) 고용 형태 · 시작일(J5) — 읽기 실패면 null. */
    employment: { type: EmploymentType; since: string | null } | null;
  };
  teams: TeamRow[];
  /** 고용 형태 줄을 보일지 — 목록과 같은 판정(`payroll.view`). false 면 `member.employment` 는 늘 null. */
  canViewEmployment: boolean;
  /** 고용 형태 「바꾸기」를 보일지 — 실제 어드민 단계만(J5 결정 5, 서버 `apply_employment_type_change` 도 어드민만). */
  canChangeEmployment: boolean;
  /**
   * 단계별 권한 보기(J5 ④ · 읽기 전용) — 세 단계 표. 이 회사의 켜진 기능(D11)을 서버가 적용해 보낸다(`buildTierPermissionView`).
   * 패널을 열 수 있는 사람(사람 관리 문을 지난 사람)이면 누구나 본다 — 사람 정보가 아니라 제품 공통 단계 표다. 다른 회사 멤버십이면 null.
   */
  tierView: TierPermissionView | null;
  /**
   * 역할 고르기에 보일 역할 — 서버 `canAssignRole` 과 같은 판정(`rolesAssignableBy`, 0-G G2). 운영자 여부는 서버가 읽은 세션 값으로만
   * (화면이 actorRole 로 따로 계산하지 않는다).
   */
  assignableRoles: readonly OrganizationRole[];
  /** 이 사람을 바꿀 수 없는 이유 — `"tier"` 어드민 · 매니저 단계를 어드민이 아닌 사람이 볼 때(J-D3 · J3c). 바꿀 수 있으면 null. */
  lock: "tier" | null;
  /** 조직의 마지막 활성 · 운영자 아닌 어드민 단계 — 단계 내림 · 비활성 · 삭제가 막힌다(J3c). */
  lastOwner: boolean;
  /**
   * 단계 칸(J5 ③) — 서버가 정한다(`tierControlFor`, J-D3 · DB `tier_change_allowed` 와 같은 규칙). 어드민: 자기 말고 누구나 세 단계 중 하나로 ·
   * 매니저 · 스태프: 글자만. 내 단계 · 마지막 어드민은 잠금(`locked`). 화면은 이 값대로 그리기만 하고 최종 판정은 RPC 가 한다.
   */
  tierControl: TierControl;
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
  /**
   * 이 보는 사람이 고용 형태를 읽을 수 있는가 — 그 회사 `payroll.view` 가 있을 때만(RLS `employment_type_history` = 본인 또는 `can_view_payroll`).
   * 없으면 서버가 고용 형태를 아예 안 읽고 `employment = null`, 화면은 열 · 거르기 · 줄을 숨긴다(본인 줄도 숨김 — 단순하게).
   */
  canViewEmployment: boolean;
  /** 회사 팀(J5 목록 「팀」 칸 · 거르기). 빈 회사면 []. */
  teams: TeamRow[];
};

/** 멤버 목록 — 지금 세션 회사만(0-G G1: 예전 플랫폼 세션의 「모든 회사」 갈래 없앰). */
export async function loadUserDirectory(session: AppSession): Promise<UserDirectory> {
  const service = getSupabaseServiceClient();
  const membershipQuery = service
    .from("memberships")
    .select("id, organization_id, user_id, role, tier, status, joined_at, created_at, updated_at, team_id")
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

  // 0-J J-D7 — 활성 플랫폼 운영자는 단계 대신 「개발자」로만 보인다(표시만 · 권한은 멤버십 단계 그대로). 운영자 표는 service role 로
  // user_id 목록만 읽고 boolean 만 내린다(platform_admins RLS 는 열지 않는다). 읽기 실패면 모두 false — 단계 이름으로(닫힘).
  // 서류 상태는 권한이 있을 때만 읽는다(없으면 데이터 자체가 화면으로 안 간다).
  const canViewIdDocs = session.capabilities.includes("staff_documents.view");
  const canViewEmployment = session.capabilities.includes("payroll.view");
  const [idDocByUser, lockedEmails, teams, employmentByUser, developerIds] = await Promise.all([
    canViewIdDocs ? loadIdDocumentBadges(session.organization.id) : Promise.resolve(new Map<string, IdDocumentBadge>()),
    findLockedEmails([...emailMap.values()]),
    getOrgTeams(session.organization.id),
    canViewEmployment ? readEmploymentHistory(session.organization.id, userIds) : Promise.resolve(null),
    readActiveOperatorIds(service, userIds),
  ]);
  const today = tokyoToday();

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
      tier: asOrgTier(membership.tier),
      isDeveloper: developerIds.has(membership.user_id),
      teamId: membership.team_id ?? null,
      employment: employmentByUser
        ? resolveEmploymentWithSince(employmentByUser.get(membership.user_id) ?? [], membership.role, today)
        : null,
    };
  });
  return { members, memberships, profileMap, emailMap, canViewIdDocs, canViewEmployment, teams };
}

/** 고용 형태 이력(회사 한 번 읽기) — 읽기 실패는 null(화면은 「—」, 목록 전체는 그대로 뜬다). */
async function readEmploymentHistory(organizationId: string, userIds: string[]): Promise<Map<string, EmploymentHistoryUserRow[]> | null> {
  try {
    return await loadEmploymentHistoryByUser(getSupabaseServiceClient(), organizationId, userIds);
  } catch (error) {
    if (error instanceof EmploymentHistoryReadError) return null;
    throw error;
  }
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

  const profile = profileMap.get(selected.user_id);
  const isSelf = selected.user_id === session.user.id;

  // 바꿀 수 있는 대상 — 액션 `guardProtectedTarget` 과 같은 판정(단계 순서 J-D3 · J3c).
  // 순서는 서버가 그 회사 멤버십 · 운영자 여부를 다시 읽어 정한다(`actorRankInOrg`, 0-J J3c) — 다른 회사 사람이면 순서 없음.
  const targetLevel = targetLock({ tier: selected.tier });
  const actorRank =
    selected.organization_id === session.organization.id ? await readActorRankInOrg(session.user.id, session.organization.id) : null;
  const lock = canChangeTarget(actorRank, targetLevel) ? null : targetLevel;
  const targetTier = asOrgTier(selected.tier);

  const [teams, ownerInput, otherOrgCounts, history] = await Promise.all([
    // 목록이 이미 읽은 같은 회사 팀(J5 — 한 번만 읽는다).
    Promise.resolve(directory.teams),
    // 마지막 실제 어드민(0-J J3c — 어드민 단계 · 활성 운영자는 세지 않는다).
    selected.tier === "admin" && selected.status === "active"
      ? readLastAdminInput(selected.organization_id, selected.user_id)
      : Promise.resolve(null),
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
  const lastOwner = removesLastOwner({
    target: { tier: selected.tier, status: selected.status, platformOperator: ownerInput?.targetPlatformOperator ?? false },
    change: { delete: true },
    // 읽기 실패(null)면 닫는 쪽 — 마지막 어드민으로 보여 지우기 단추를 막는다(액션도 같은 실패에서 막는다).
    activeNonOperatorAdminCount: ownerInput?.activeNonOperatorAdminCount ?? 0,
  });

  // 단계별 권한 보기(J5 ④) — 회사 기능 스위치는 세션 회사 기준이라 같은 회사 멤버십일 때만 만든다.
  const tierView = selected.organization_id === session.organization.id ? buildTierPermissionView(session.enabledFeatures ?? DEFAULT_ENABLED_FEATURES) : null;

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
      tier: targetTier,
      isDeveloper: directory.members.find((m) => m.membershipId === selected.id)?.isDeveloper ?? false,
      status: selected.status,
      joinedAt: selected.joined_at,
      isSelf,
      teamId: selected.team_id ?? null,
      loginLocked: directory.members.find((member) => member.membershipId === selected.id)?.loginLocked ?? false,
      employment: directory.members.find((member) => member.membershipId === selected.id)?.employment ?? null,
    },
    teams,
    tierView,
    canViewEmployment: directory.canViewEmployment,
    canChangeEmployment: directory.canViewEmployment && isOrgAdminTier(session.user) && selected.organization_id === session.organization.id,
    assignableRoles: rolesAssignableBy(actorRank),
    lock,
    lastOwner,
    tierControl: tierControlFor({ actorRank, targetTier, isSelf, lastOwner }),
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
  // 초대 목록과 같은 기준(J5 ⑦) — 이 사람이 줄 수 있는 단계의 코드만, 책임자 권한이 없어 멈춘 코드는 빼고 센다.
  const rows = await listInvitesForActor(session.user.id, session.organization.id, Date.now());
  return rows.filter((row) => row.state === "live").length;
}
