import { Suspense, type ComponentProps } from "react";
import { OpsCountriesConsole } from "@/components/admin/ops/ops-countries-console";
import type { CountriesServerFilters } from "@/components/ops/use-countries-pick";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { AdminShell } from "@/components/shell/admin-shell";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { getDictionary } from "@/lib/i18n";
import { opsNavId } from "@/lib/ops-admin";
import { lastTwelveFullMonths } from "@/lib/ops-countries";
import { getOpsCountriesBase, resolveCountriesFilters } from "@/lib/ops-countries-server";
import type { CountriesBase } from "@/lib/ops-countries-view";
import { getOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";
import { requireOpsAdminPage } from "../ops-page-session";

/**
 * 손님 나라 — 나라별 예약 · 건물별 분포 · 달마다 비중 (2026-12-17).
 *
 * 도메인 계약: docs/product/59-guest-country.md §4 · §5
 *
 * 읽기는 가동률과 같은 판정에 나라 칸만 더한 합계다(`getOpsCountriesBase`). 손님 이름 · 전화번호는 이 화면에 오지 않는다.
 * 기간 · 필터는 주소에 있다(`?mode=…&ym=…&basis=…&channel=…&building=…`), 주소 값은 서버가 바로잡는다.
 */
export const dynamic = "force-dynamic";

const LIVE_KINDS = ["reservations"] as const;

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

type ViewProps = Omit<ComponentProps<typeof OpsCountriesConsole>, "base" | "loading">;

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
  return <OpsCountriesConsole {...view} base={base} />;
}

export default async function OpsCountriesPage({ searchParams }: { searchParams: SearchParams }) {
  const session = await requireOpsAdminPage("countries");
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const params = await searchParams;
  // 오늘은 회사 시간대로 서버에서 — 읽기가 실패해도 「오늘」이 기간 끝으로 바뀌지 않게 따로 구한다.
  const { timezone } = await getOrgLocale(session.organization.id);
  const today = zonedToday(timezone);
  // 필터 읽기도 오류 처리 안에서 — 실패하면 기본(최근 12개월)으로 두고 오류 화면을 보인다.
  let filters: CountriesServerFilters = { basis: "checkin", mode: "custom", range: lastTwelveFullMonths(today) };
  let failed = false;
  try {
    const { basis, mode, range } = await resolveCountriesFilters(session, params);
    filters = { basis, mode, range };
  } catch {
    failed = true;
  }
  const view: ViewProps = {
    copy: dictionary.opsCountries,
    filters,
    localeTag: adminLocaleTag(locale),
    rcopy: dictionary.opsRevenue,
    shared: dictionary.admin.shared,
    today,
  };

  return (
    <AdminShell activeItem={opsNavId("countries")} title={dictionary.opsCountries.title}>
      <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={session.organization.id} />
      <Suspense fallback={<OpsCountriesConsole {...view} base={null} loading />}>
        <CountriesNumbers failed={failed} session={session} view={view} />
      </Suspense>
    </AdminShell>
  );
}
