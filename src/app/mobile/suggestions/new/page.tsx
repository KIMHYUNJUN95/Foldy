import { redirect } from "next/navigation";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SuggestionsCompose } from "@/components/suggestions/suggestions-compose";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { sessionHasFeature } from "@/config/features";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getShareableUsers } from "@/lib/tasks";
import { withDisplayRoles } from "@/lib/platform-developers";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

type PageProps = {
  searchParams: Promise<{ error?: string }>;
};

// 직원 건의 / 의견함 — Frame 2(작성). Step 2(2026-06-16): createStaffSuggestion 으로 실제 생성
// 흐름에 연결했다. docs/product/22-staff-suggestions-workflow.md 참고.
export default async function MobileSuggestionsNewPage({ searchParams }: PageProps) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, params] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
    searchParams,
  ]);

  if (state.status === "unauthenticated") {
    redirect(`/auth/login?next=${encodeURIComponent("/mobile/suggestions/new")}`);
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }
  // 회사별 기능 스위치(D11) — 이 회사에서 꺼진 기능이면 모바일 홈으로(메뉴에도 없다).
  if (!sessionHasFeature(session, "suggestions")) {
    redirect("/mobile");
  }

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);

  const [users, navBadges] = await Promise.all([
    getShareableUsers(session).then(withDisplayRoles),
    navBadgesPromise,
  ]);

  return (
    <MobileShell
      activeItem="suggestions"
      badges={navBadges}
      title={dict.mobile.suggestions.composeTitle}
      hideBottomNav
    >
      <SuggestionsCompose
        buildingLabels={buildingNames}
        copy={dict.mobile.suggestions}
        organizationId={session.organization.id}
        pickerCopy={dict.tasks}
        roleLabels={dict.roles}
        serverError={params.error ?? null}
        users={users}
      />
    </MobileShell>
  );
}
