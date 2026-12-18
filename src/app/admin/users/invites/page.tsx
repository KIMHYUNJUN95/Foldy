import { redirect } from "next/navigation";
import { Ban, RotateCcw } from "lucide-react";
import {
  activateInviteCode,
  createInviteCode,
  deactivateInviteCode,
} from "@/app/admin/settings/actions";
import { InviteCopyButton } from "@/components/admin/users/invite-copy-button";
import { InviteDeleteButton } from "@/components/admin/users/invite-delete-button";
import { AdminShell } from "@/components/shell/admin-shell";
import { InviteCreateForm } from "@/components/admin/users/invite-create-form";
import { UsersSectionTabs } from "@/components/admin/users/users-section-tabs";
import "@/components/admin/users/users-white.css";
import { loadStaffDocumentRoster } from "@/lib/staff-documents/roster-server";
import { inviteFormOptionsInOrg, listInvitesForActor, listManageableOrganizations } from "@/lib/invite-codes-server";
import { getDictionary } from "@/lib/i18n";
import { inviteFormDefaults } from "@/lib/invite-code-gen";
import { inviteDaysLeft, inviteDaysLeftText, splitInvitesByState } from "@/lib/invite-list";
import { tokyoToday } from "@/lib/tokyo-date";
import { dotDateOfIso } from "@/lib/users-display";
import { requireAdminSession } from "@/lib/admin-session";
import { actorCanManageUsersInOrg } from "@/lib/user-management-access";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";

type PageProps = {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
};



/** 렌더 밖에서 읽는 지금 시각 — 코드 상태(만료) 판정용. */
function nowMs() {
  return Date.now();
}

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminUsersInvitesPage({ searchParams }: PageProps) {
  const session = await requireAdminSession();
  // /admin/users 와 같은 게이트 — 보여 줄 코드의 조직(세션 조직) 기준(2026-11-11). 「어느 조직에서든」이면 다른 조직 코드가 보였다.
  if (!(await actorCanManageUsersInOrg(session.user.id, session.organization.id))) {
    redirect("/admin");
  }

  const params = (await searchParams) ?? {};
  const dictionary = getDictionary(session.user.preferredLanguage);
  const settings = dictionary.admin.settings;
  const tabs = dictionary.admin.users.console;

  // 고를 수 있는 단계 · 고용 형태(0-J J5 ⑦) — 매니저는 스태프만, 고용 형태는 어드민만. 골랐다가 서버에서 거절되게 두지 않고 숨긴다.
  const formOptions = await inviteFormOptionsInOrg(
    { userId: session.user.id, sessionOrganizationId: session.organization.id },
    session.organization.id,
  );

  const manageable = await listManageableOrganizations(session.user.id);
  // 만들기 폼 · 목록은 지금 세션 조직만(PMS 0-F 3단계) — 서버(`createInviteCodeAs`)도 세션 조직 밖은 거절한다.
  const organizations = manageable.filter((organization) => organization.id === session.organization.id);
  const organizationIds = organizations.map((organization) => organization.id);
  const organizationNames = new Map(
    organizations.map((organization) => [organization.id, organization.name]),
  );

  // 지금 세션 조직의 코드 중 **이 사람이 줄 수 있는 단계의 코드만**(J5 ⑦ 고치기 1 A) — 여러 조직을 관리해도 다른 조직 코드를 섞지 않는다(PMS 0-F, 17d).
  // 상태에는 책임자 판정(i35 ② — 책임자가 더는 줄 수 없으면 멈춤)이 들어간다. 서버가 거르고 계산한다.
  const sessionOrgId = sessionOrganizationId(session);
  const now = nowMs();
  const listRows =
    sessionOrgId && organizationIds.includes(sessionOrgId) ? await listInvitesForActor(session.user.id, sessionOrgId, now) : [];

  // 초대코드의 첫 랜덤값은 서버가 정한다 — 클라이언트가 첫 렌더에서 새로 뽑으면 SSR 결과와
  // 어긋나 하이드레이션이 깨진다. 이후 재생성은 사용자가 조직을 바꾸거나 ↻ 를 누를 때만 일어난다.
  const today = tokyoToday();
  // 처음 값(조직 = 지금 보고 있는 조직)은 모바일과 같은 함수(2026-11-19 — 예전엔 목록 첫 조직이라 다른 조직 코드를 만들 뻔했다).
  const formDefaults = inviteFormDefaults(organizations, session.organization.id, today);

  const created = firstParam(params.created) === "1";
  const deactivated = firstParam(params.deactivated) === "1";
  const activated = firstParam(params.activated) === "1";
  const deleted = firstParam(params.deleted) === "1";
  const errorKey = firstParam(params.error);

  const localeTag = session.user.preferredLanguage;
  // 날짜는 사용자 관리 전체가 한 모양 — 「2026.11.19」(연도까지 늘 보여 내년 · 지난해가 헷갈리지 않는다).
  const dayText = (iso: string) => dotDateOfIso(iso);
  // 코드 하나의 상태 — 쓸 수 있음 / 꺼 둠 / 다 씀 / 만료. 끝난 코드는 회색 줄로 내린다.
  const rows = listRows.map(({ invite, tier, state, issuerName, canActivate }) => {
    const until =
      state === "off"
        ? tabs.wInvOff
        : state === "stopped"
          ? tabs.wInvStopped
          : state === "used"
          ? tabs.wInvUsedUp
          : state === "expired"
            ? tabs.wInvExpired.replace("{date}", dayText(invite.expires_at as string))
            : invite.expires_at
              ? tabs.wInvUntil.replace("{date}", dayText(invite.expires_at))
              : "—";
    const daysLeft = state === "live" ? inviteDaysLeft(invite.expires_at, today) : null;
    const leftText =
      daysLeft === null ? null : inviteDaysLeftText(daysLeft, { daysLeft: tabs.wInvDaysLeft, today: tabs.wInvDaysLeftToday });
    return { invite, tier, state, issuerName, canActivate, until, leftText };
  });
  const { live: liveRows, ended: endedRows } = splitInvitesByState(rows);
  const liveCount = liveRows.length;
  // 탭 숫자 — 멤버 목록 탭과 같은 기준(이 조직의 멤버십 수).
  const { count: memberCount } = await getSupabaseServiceClient()
    .from("memberships")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", session.organization.id);
  // 「직원 서류」 탭(R4) — 권한이 있을 때만 그리고, 숫자는 서류 목록과 같은 기준.
  const canViewDocs = session.capabilities.includes("staff_documents.view");
  const docsCount = canViewDocs ? (await loadStaffDocumentRoster(session)).length : null;
  const flash = created
    ? settings.success.inviteCreated
    : deactivated
      ? settings.success.inviteDeactivated
      : activated
        ? settings.success.inviteActivated
        : deleted
          ? settings.success.inviteDeleted
          : null;

  // 단계 없는 옛 코드(사용 불가 · 어드민에게만 보임)는 단계 칸을 비운다 — 어떤 단계로도 짐작하지 않는다(0-J J6c).
  const tierText = (tier: "admin" | "manager" | "staff" | null) =>
    tier === null ? "—" : tier === "admin" ? tabs.wTierAdmin : tier === "manager" ? tabs.wTierManager : tabs.wTierStaff;

  const renderRow = ({ invite, tier, state, issuerName, canActivate, until, leftText }: (typeof rows)[number]) => {
    // 꺼 둠 · 멈춤은 켜기(= 내가 책임자가 되는 보증). 멈췄어도 내가 켤 수 없는 코드(고용 형태 — 어드민만)는 끄기만.
    const turnOn = (state === "off" || state === "stopped") && canActivate;
    return (
    <div key={invite.id} className={`usi-tr${state === "live" ? "" : " is-dead"}`}>
      <span className="usi-code">{invite.code}</span>
      <span title={organizationNames.size > 1 ? organizationNames.get(invite.organization_id) : undefined}>
        {invite.name}
        {issuerName ? (
          <small className="usi-issuer" title={tabs.wInvIssuer.replace("{name}", issuerName)}>
            {tabs.wInvIssuer.replace("{name}", issuerName)}
          </small>
        ) : null}
      </span>
      <span>
        {tierText(tier)}
        {invite.employment_type === "hourly" || invite.employment_type === "salaried" ? (
          <small className="usi-emp">{invite.employment_type === "hourly" ? tabs.empHourly : tabs.empSalaried}</small>
        ) : null}
      </span>
      <span className="usi-use">
        <span className="usi-bar">
          <i style={{ width: `${Math.min(100, Math.round((invite.used_count / Math.max(invite.max_uses, 1)) * 100))}%` }} />
        </span>
        <small className="num">
          {invite.used_count} / {invite.max_uses}
        </small>
      </span>
      <span className={`num usi-until${state === "stopped" ? " is-stopped" : ""}`} title={state === "stopped" ? (canActivate ? tabs.wInvStoppedHint : tabs.wInvStoppedAdminHint) : undefined}>
        {until}
        {leftText ? <em className="usi-left">{leftText}</em> : null}
      </span>
      <span className="usi-acts">
        {state === "live" ? (
          <InviteCopyButton
            code={invite.code}
            labels={{ copy: tabs.wInvCopy, copied: tabs.wInvCopied, failed: tabs.wInvCopyFailed }}
          />
        ) : null}
        {state === "live" || state === "off" || state === "stopped" ? (
          <form action={turnOn ? activateInviteCode : deactivateInviteCode}>
            <input name="inviteCodeId" type="hidden" value={invite.id} />
            <input name="organizationId" type="hidden" value={invite.organization_id} />
            <button
              type="submit"
              className="usi-ib"
              aria-label={turnOn ? tabs.wInvTurnOn : tabs.wInvTurnOff}
              title={turnOn ? tabs.wInvTurnOn : tabs.wInvTurnOff}
            >
              {turnOn ? <RotateCcw aria-hidden="true" /> : <Ban aria-hidden="true" />}
            </button>
          </form>
        ) : null}
        <InviteDeleteButton
          inviteCodeId={invite.id}
          organizationId={invite.organization_id}
          labels={{
            aria: tabs.wInvDelete,
            title: tabs.wInvDeleteTitle,
            summary: `${invite.code} · ${invite.name}`,
            body: tabs.wInvDeleteBody,
            keep: tabs.wKeep,
            confirm: tabs.deleteBtn,
          }}
        />
      </span>
    </div>
    );
  };

  return (
    <AdminShell activeItem="users" title={dictionary.admin.users.title}>
      {/* 화이트 리디자인(2026-10-14, 시안 Invite-PC): 상자 없이 왼쪽 새 코드 폼 · 오른쪽 코드 표. */}
      <div className="usi">
        <UsersSectionTabs
          active="invites"
          labels={{ members: tabs.tabMembers, invites: tabs.tabInvites, documents: canViewDocs ? tabs.mTabDocs : null }}
          counts={{ members: memberCount ?? undefined, invites: liveCount, documents: docsCount ?? undefined }}
        />
        <div className="usi-grid">
          <section aria-labelledby="usi-new">
            <div className="usi-h">
              <b id="usi-new">{tabs.wInvNew}</b>
              <span>{tabs.mInvNewHint}</span>
            </div>
            {flash || errorKey ? (
              <p className={`usi-msg${errorKey ? " is-bad" : ""}`} role="status">
                {errorKey ? (settings.errors[errorKey] ?? settings.errors.save_failed) : flash}
              </p>
            ) : null}
            {/* 회사가 바뀌면 폼을 새로 — 고른 단계 · 고용 형태가 다른 회사 판정으로 남지 않게(J5 ⑦ D). */}
            <InviteCreateForm
              key={session.organization.id}
              action={createInviteCode}
              organizations={organizations.map((organization) => ({
                id: organization.id,
                name: organization.name,
                codeSource: organization.slug || organization.name,
              }))}
              tiers={formOptions.tiers.map((tier) => ({ value: tier, label: tierText(tier) }))}
              canSetEmployment={formOptions.canSetEmployment}
              today={today}
              defaultExpiresAt={formDefaults.expiresAt}
              defaultCode={formDefaults.code}
              defaultOrganizationId={formDefaults.organizationId}
              defaultMaxUses={formDefaults.maxUses}
              localeTag={localeTag}
              copy={{
                organization: settings.organization,
                tier: tabs.colTier,
                employment: tabs.colEmployment,
                employmentLater: tabs.wEmpLater,
                employmentHourly: tabs.empHourly,
                employmentSalaried: tabs.empSalaried,
                advanced: tabs.wInvAdvanced,
                advancedClose: tabs.wInvAdvancedClose,
                regenerate: settings.inviteRegenerate,
                autoName: settings.inviteAutoName,
                nameLabel: tabs.wInvColName,
                codeLabel: tabs.wInvColCode,
                expiresLabel: settings.expiresAt,
                maxUsesLabel: settings.maxUses,
                submit: tabs.wInvCreate,
                datePlaceholder: tabs.datePlaceholder,
                datePrev: tabs.datePrev,
                dateNext: tabs.dateNext,
                dateToday: tabs.dateToday,
                days: tabs.wInvDays,
                times: tabs.wInvTimes,
              }}
            />
          </section>

          <section aria-labelledby="usi-codes">
            <div className="usi-h" style={{ flexDirection: "row", alignItems: "baseline", gap: 10, padding: "0 12px" }}>
              <b id="usi-codes">{tabs.wInvCodes}</b>
              <span className="num">
                {tabs.wInvSummary.replace("{a}", String(liveCount)).replace("{b}", String(rows.length - liveCount))}
              </span>
            </div>
            <div className="usi-th" aria-hidden="true">
              <span>{tabs.wInvColCode}</span>
              <span>{tabs.wInvColName}</span>
              <span>{tabs.wInvColTier}</span>
              <span>{tabs.wInvColUse}</span>
              <span>{tabs.wInvColUntil}</span>
              <span />
            </div>
            {rows.length === 0 ? <p className="usi-empty">{tabs.wInvEmpty}</p> : null}
            <div className="usi-rows">
              {liveRows.map(renderRow)}
              {endedRows.length > 0 ? (
                <p className="usi-sub">
                  {tabs.wInvEnded} <span className="num">{endedRows.length}</span>
                </p>
              ) : null}
              {endedRows.map(renderRow)}
            </div>
          </section>
        </div>
      </div>
    </AdminShell>
  );
}
