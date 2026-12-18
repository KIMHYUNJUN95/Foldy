import { navTerms } from "@/lib/navigation-terms";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { resolveAdminSectionTabs } from "@/config/navigation";
import { LinenReturnConsole } from "@/components/admin/linen-return/linen-console";
import {
  defaultRangeTokyo,
  getAdminLinenReturns,
} from "@/lib/admin-linen-returns";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { clampLinenRange } from "@/lib/linen-return-rules";
import { isValidIsoDate } from "@/lib/linen-returns";
import { getLocalizedText } from "@/lib/i18n";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

// Admin · 리넨 반품 — 사이드바 「비품 · 리넨」 줄의 두 번째 탭(0-H 3/4, 주소 그대로) — 사무실 기록 관리 콘솔. 현장(모바일)에서 등록된 반품 기록을 확인하고
// 수정 · 삭제한다. 신규 등록은 모바일 전용이므로 이 화면에는 등록 경로가 없다.
// 조회 기간은 URL 로 받아 서버에서 조직 스코프 쿼리로 좁힌다(기본 = 이번 달 Tokyo).
// 참고: docs/product/19-linen-defect-workflow.md → "Admin Dashboard — Linen Return Record Management".
export default async function AdminLinenReturnPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const [session, params] = await Promise.all([
    requireAdminPageSession({ nextPath: "/admin/linen-return" }),
    searchParams,
  ]);

  const locale = session.user.preferredLanguage;
  const fallback = defaultRangeTokyo();
  // 거꾸로면 바로잡고 366일을 넘으면 끝 날짜 기준으로 자른다 — 데이터 층(getAdminLinenReturns)과 같은 함수라 화면 기간과 조회 기간이 같다.
  const { from, to } = clampLinenRange(
    typeof params.from === "string" && isValidIsoDate(params.from) ? params.from : fallback.from,
    typeof params.to === "string" && isValidIsoDate(params.to) ? params.to : fallback.to,
  );

  // 건물 표기는 청소·분실물·수리 콘솔과 같은 사전을 쓴다(모바일 리넨 화면과도 동일).
  const data = await getAdminLinenReturns(
    session,
    from,
    to,
    (await getSessionBuildingNames(session, locale)),
  );

  const title = getLocalizedText(navTerms.admin.orders, locale);

  return (
    <AdminShell activeItem="orders" title={title}>
      <AdminSectionTabs ariaLabel={title} currentId="linen-return" tabs={resolveAdminSectionTabs("orders", session, locale)} />
      <LinenReturnConsole
        data={data}
        defaultFrom={fallback.from}
        defaultTo={fallback.to}
        from={from}
        locale={locale}
        organizationId={session.organization.id}
        to={to}
      />
    </AdminShell>
  );
}
