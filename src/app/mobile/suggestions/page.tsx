import { navTerms } from "@/lib/navigation-terms";
import { redirect } from "next/navigation";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { SuggestionsList } from "@/components/suggestions/suggestions-list";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { sessionHasFeature } from "@/config/features";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSuggestionListData } from "@/lib/suggestions-queries";

// 직원 건의 / 의견함 — Frame 1(메인 목록). Step 3(2026-06-16): 실제
// 보낸 / 받은 / 참조된 데이터에 연결. docs/product/22-staff-suggestions-workflow.md 참고.
export default async function MobileSuggestionsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
  ]);

  if (state.status === "unauthenticated") {
    redirect(`/auth/login?next=${encodeURIComponent("/mobile/suggestions")}`);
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
  const copy = { ...getDictionary(locale).mobile.suggestions, listTitle: navTerms.mobile.suggestions[locale] };

  const [data, navBadges] = await Promise.all([
    getSuggestionListData(session),
    navBadgesPromise,
  ]);

  return (
    <MobileShell activeItem="suggestions" badges={navBadges} title={copy.listTitle} split>
      <SplitList detail="suggestions">
        <SuggestionsList copy={copy} data={data} locale={locale} />
      </SplitList>
    </MobileShell>
  );
}
