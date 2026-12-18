import { navTerms } from "@/lib/navigation-terms";
import { Suspense, type ComponentProps } from "react";
import { redirect } from "next/navigation";
import { MobileCountries } from "@/components/mobile/ops/mobile-countries";
import type { CountriesServerFilters } from "@/components/ops/use-countries-pick";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { MobileShell } from "@/components/shell/mobile-shell";
import { hasAdminWebAccess } from "@/config/capabilities";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import { lastTwelveFullMonths } from "@/lib/ops-countries";
import { getOpsCountriesBase, resolveCountriesFilters } from "@/lib/ops-countries-server";
import type { CountriesBase } from "@/lib/ops-countries-view";
import { getOrgLocale } from "@/lib/org-locale";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { zonedToday } from "@/lib/zoned-date";

/**
 * 모바일 손님 나라 — 데스크톱 `/admin/ops/countries` 의 요약판(2026-12-17).
 *
 * 도메인 계약: docs/product/59-guest-country.md §5 · docs/product/16-mobile-navigation.md
 *
 * 숫자는 데스크톱과 같은 읽기(`getOpsCountriesBase`) · **기본 최근 12개월**(`?mode=` · `from` · `to` · `ym`). 나라 · 건물을 누르면 바텀시트로 자세히.
 * 대시보드로 가는 링크는 없다(모바일과 대시보드는 완전히 분리). 권한은 데스크톱과 같은 두 조건.
 */
export const dynamic = "force-dynamic";

const BASE_PATH = "/mobile/ops/countries";
const LIVE_KINDS = ["reservations"] as const;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type ViewProps = Omit<ComponentProps<typeof MobileCountries>, "base" | "loading">;

/** 숫자는 따로 읽어 채운다 — 제목과 도구 줄이 읽기를 기다리지 않게. 읽기 실패는 오류 화면(`base` 없음). */
async function CountriesNumbers({ failed, session, view }: { failed: boolean; session: Parameters<typeof getOpsCountriesBase>[0]; view: ViewProps }) {
  let base: CountriesBase | null = null;
  if (!failed) {
    try {
      base = await getOpsCountriesBase(session, view.filters);
    } catch {
      base = null;
    }
  }
  return <MobileCountries {...view} base={base} />;
}

export default async function MobileCountriesPage({ searchParams }: { searchParams: SearchParams }) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, params] = await Promise.all([getOnboardingState(), getCurrentAppSession(), searchParams]);
  if (state.status === "unauthenticated") redirect(`/auth/login?next=${encodeURIComponent(BASE_PATH)}`);
  if (state.status !== "ready" || !session) redirect("/onboarding");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  if (!canAccessOpsAdmin(session) || !hasAdminWebAccess(session)) redirect("/mobile");

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  // 오늘은 회사 시간대로 서버에서 — 읽기가 실패해도 「오늘」이 기간 끝으로 바뀌지 않게 따로 구한다.
  const { timezone } = await getOrgLocale(session.organization.id);
  const today = zonedToday(timezone);
  let filters: CountriesServerFilters = { basis: "checkin", mode: "custom", range: lastTwelveFullMonths(today) };
  let failed = false;
  try {
    const { basis, mode, range } = await resolveCountriesFilters(session, params);
    filters = { basis, mode, range };
  } catch {
    failed = true;
  }
  const badges = await navBadgesPromise;
  const view: ViewProps = {
    buildingLabels: buildingNames,
    copy: { ...dictionary.opsCountries, title: navTerms.mobile.opsCountries[locale] },
    filters,
    localeTag: adminLocaleTag(locale),
    today,
  };

  return (
    <MobileShell activeItem="ops-countries" badges={badges} split title={navTerms.mobile.opsCountries[locale]}>
      <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={session.organization.id} />
      <Suspense fallback={<MobileCountries {...view} base={null} loading />}>
        <CountriesNumbers failed={failed} session={session} view={view} />
      </Suspense>
    </MobileShell>
  );
}
