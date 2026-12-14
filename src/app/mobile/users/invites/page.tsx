import { MobileInvites, type MobileInviteRow } from "@/components/mobile/users/mobile-invites";
import { MobileShell } from "@/components/shell/mobile-shell";
import { getDictionary } from "@/lib/i18n";
import { inviteFormDefaults } from "@/lib/invite-code-gen";
import { inviteDaysLeft, inviteDaysLeftText } from "@/lib/invite-list";
import { dotDateOfIso } from "@/lib/users-display";
import { inviteFormOptionsInOrg, listInvitesForActor, listManageableOrganizations } from "@/lib/invite-codes-server";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { loadStaffDocumentRoster } from "@/lib/staff-documents/roster-server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { tokyoToday } from "@/lib/tokyo-date";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { requireMobileUserManagement } from "../gate";

/** 렌더 밖에서 읽는 지금 시각 — 코드 상태(만료) 판정용. */
function nowMs() {
  return Date.now();
}

/**
 * 모바일 사용자 관리 — 초대코드(2026-10-20, 시안 ⑪ ~ ⑬). 대시보드 「멤버 초대」와 같은 데이터 · 같은 서버 본체.
 * 태블릿 가로도 한 단(만들기 위 · 목록 아래) — 상세 주소가 없는 화면이라 2분할하지 않는다.
 */
export default async function MobileInvitesPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireMobileUserManagement("/mobile/users/invites");
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const c = dict.admin.users.console;
  const service = getSupabaseServiceClient();

  const manageable = await listManageableOrganizations(session.user.id, session.user.role);
  // 만들기 폼 · 목록은 지금 세션 조직만(PMS 0-F 3단계) — 서버(`createInviteCodeAs`)도 세션 조직 밖은 거절한다.
  const organizations = manageable.filter((organization) => organization.id === session.organization.id);
  const organizationIds = organizations.map((organization) => organization.id);
  // 지금 세션 조직의 코드만 — 다른 조직 코드를 한 목록에 섞지 않는다(PMS 0-F, 17d).
  const sessionOrgId = sessionOrganizationId(session);
  const now = nowMs();
  // 이 사람이 줄 수 있는 단계의 코드만 · 책임자 판정(멈춤) 포함 — 서버가 거른다(J5 ⑦ 고치기 1 A · i35 ②).
  const [listRows, memberCountResult, navBadges] = await Promise.all([
    sessionOrgId && organizationIds.includes(sessionOrgId)
      ? listInvitesForActor(session.user.id, sessionOrgId, now)
      : Promise.resolve([]),
    service.from("memberships").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id),
    navBadgesPromise,
  ]);
  // 「서류」 탭(R4) — 권한이 있을 때만, 숫자는 서류 목록과 같은 기준.
  const docsCount = session.capabilities.includes("staff_documents.view")
    ? (await loadStaffDocumentRoster(session)).length
    : null;

  const today = tokyoToday();
  // 날짜는 사용자 관리 전체가 한 모양 — 「2026.11.19」(src/lib/users-display.ts).
  const dayText = (iso: string) => dotDateOfIso(iso);
  // 초대 폼 처음 값(조직 = 지금 보고 있는 조직)은 PC 와 같은 함수(2026-11-19 — 예전엔 목록 첫 조직이었다).
  const formDefaults = inviteFormDefaults(organizations, session.organization.id, today);
  const rows: MobileInviteRow[] = listRows.map(({ invite, tier, state, issuerName, canActivate }) => {
    const daysLeft = state === "live" ? inviteDaysLeft(invite.expires_at, today) : null;
    const until =
      state === "off"
        ? c.wInvOff
        : state === "stopped"
          ? c.wInvStopped
          : state === "used"
          ? c.wInvUsedUp
          : state === "expired"
            ? c.wInvExpired.replace("{date}", dayText(invite.expires_at as string))
            : daysLeft !== null
              ? inviteDaysLeftText(daysLeft, { daysLeft: c.wInvDaysLeft, today: c.wInvDaysLeftToday })
              : "—";
    return {
      id: invite.id,
      code: invite.code,
      name: invite.name,
      organizationId: invite.organization_id,
      tier,
      employmentType: invite.employment_type === "hourly" || invite.employment_type === "salaried" ? invite.employment_type : null,
      used: invite.used_count,
      max: invite.max_uses,
      state,
      issuerName,
      canActivate,
      until,
      createdAt: invite.created_at,
    };
  });

  // 고를 수 있는 단계 · 고용 형태 — 그 회사 멤버십 단계로 서버 판정과 같은 함수(0-J J5 ⑦, J-D3 · 결정 5).
  const formOptions = await inviteFormOptionsInOrg(
    { userId: session.user.id, role: session.user.role, sessionOrganizationId: session.organization.id },
    session.organization.id,
  );

  return (
    <MobileShell activeItem="users" badges={navBadges} title={dict.admin.users.title}>
      {/* 회사가 바뀌면 폼을 새로 — 고른 단계 · 고용 형태가 다른 회사 판정으로 남지 않게(J5 ⑦ D). */}
      <MobileInvites
        key={session.organization.id}
        rows={rows}
        organizations={organizations.map((organization) => ({
          id: organization.id,
          name: organization.name,
          codeSource: organization.slug || organization.name,
        }))}
        tiers={formOptions.tiers}
        canSetEmployment={formOptions.canSetEmployment}
        today={today}
        // 초대코드의 첫 랜덤값은 서버가 정한다 — 클라이언트 첫 렌더에서 뽑으면 SSR 결과와 어긋난다.
        defaultCode={formDefaults.code}
        defaultOrganizationId={formDefaults.organizationId}
        defaultExpiresAt={formDefaults.expiresAt}
        defaultMaxUses={formDefaults.maxUses}
        memberCount={memberCountResult.count ?? null}
        docsCount={docsCount}
        locale={locale}
      />
    </MobileShell>
  );
}
