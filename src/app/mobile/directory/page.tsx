import { redirect } from "next/navigation";
import { MobileShell } from "@/components/shell/mobile-shell";
import { DirectoryView, type DirectoryPerson } from "@/components/directory/directory-view";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import {
  directoryDetailLabel,
  directoryGroupOf,
  directoryNameTag,
  directoryTierRank,
} from "@/lib/directory-role-tag";
import {
  EMPTY_MEMBER_DESCRIPTOR,
  memberEmploymentLabel,
  memberTeamLabel,
  memberTierLabel,
} from "@/lib/member-descriptor";
import { loadMemberDescriptors } from "@/lib/member-descriptor-server";
import { tokyoToday } from "@/lib/tokyo-date";
import type { Database } from "@/types/database";

type MembershipRow = Database["public"]["Tables"]["memberships"]["Row"];
type ProfileRow = Database["public"]["Tables"]["profiles"]["Row"];

export default async function MobileDirectoryPage() {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);

  if (state.status === "unauthenticated") {
    redirect("/auth/login?next=/mobile/directory");
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const copy = dictionary.mobile.directory;
  const labels = dictionary.admin.users.console;

  const service = getSupabaseServiceClient();
  const { data: membershipData } = await service
    .from("memberships")
    .select("id, user_id, status, joined_at")
    .eq("organization_id", session.organization.id)
    .in("status", ["active", "invited"]);

  const memberships = (membershipData ?? []) as Pick<MembershipRow, "id" | "user_id" | "status" | "joined_at">[];
  const userIds = memberships.map((m) => m.user_id);

  // 단계 · 팀 종류 · 오늘(도쿄) 고용 형태 · 개발자 표시(0-J J6c · 17g §7-1). 개발자는 글자만(J-D7) — 묶음은 팀 · 고용 형태 그대로.
  const [{ data: profileData }, descriptors] = await Promise.all([
    userIds.length > 0 ? service.from("profiles").select("id, name, phone_number").in("id", userIds) : Promise.resolve({ data: [] }),
    loadMemberDescriptors(service, session.organization.id, userIds, { employmentOn: tokyoToday() }),
  ]);

  const profileMap = new Map(((profileData ?? []) as Pick<ProfileRow, "id" | "name" | "phone_number">[]).map((p) => [p.id, p]));

  const people: DirectoryPerson[] = memberships
    .map((m) => {
      const profile = profileMap.get(m.user_id);
      const d = descriptors.get(m.user_id) ?? EMPTY_MEMBER_DESCRIPTOR;
      const isSelf = m.user_id === session.user.id;
      return {
        membershipId: m.id,
        name: profile?.name ?? "—",
        group: directoryGroupOf(d),
        rank: isSelf ? -1 : directoryTierRank(d),
        nameTag: directoryNameTag(d, labels),
        detailLabel: directoryDetailLabel(d, labels),
        searchText: [memberTierLabel(d, labels), memberTeamLabel(d, labels), memberEmploymentLabel(d, labels)].join(" "),
        phone: profile?.phone_number ?? "",
        joinedAt: m.joined_at,
        isSelf,
      };
    })
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name, locale));

  const navBadges = await navBadgesPromise;

  return (
    // 화이트 리디자인(2026-10-14): 폰 = 팀 · 고용 형태 묶음 목록, 폴드 = 한 줄에 번호까지, 태블릿 가로 = 목록 + 프로필 칸.
    <MobileShell activeItem="directory" badges={navBadges} split title={copy.title}>
      <DirectoryView
        people={people}
        orgName={session.organization.name}
        locale={locale}
        copy={{
          title: copy.title,
          searchPlaceholder: copy.searchPlaceholder,
          empty: copy.empty,
          call: copy.call,
          noPhoneLong: copy.noPhoneLong,
          groupOffice: copy.groupOffice,
          groupField: copy.groupField,
          groupPart: copy.groupPart,
          groupNoTeam: copy.groupNoTeam,
          me: copy.me,
          copyNumber: copy.copyNumber,
          copied: copy.copied,
          copyFailed: copy.copyFailed,
          labelJoined: copy.labelJoined,
          pickHint: copy.pickHint,
          clear: copy.clear,
          countUnit: copy.countUnit,
        }}
      />
    </MobileShell>
  );
}
