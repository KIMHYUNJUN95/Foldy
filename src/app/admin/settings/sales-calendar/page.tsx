import { redirect } from "next/navigation";
import { TriangleAlert } from "lucide-react";

import { SalesCalendarRules, type SalesRulesProperty } from "@/components/admin/settings/sales-calendar-rules";
import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import "@/components/admin/settings/settings-white.css";
import { AdminShell } from "@/components/shell/admin-shell";
import { requireAdminSession } from "@/lib/admin-session";
import { getDictionary } from "@/lib/i18n";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canWriteOpsCalendar } from "@/lib/ops-admin";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { buildLargeRoomRows, readOrgBuildingRules } from "@/lib/org-building-rules";
import { compareRoomLabel } from "@/lib/room-label-normalization";
import { getSessionBuildingCatalog } from "@/lib/buildings/catalog";
import { buildingSortIndex } from "@/lib/buildings/catalog-model";
import { fetchRoomCatalogRows } from "@/lib/rooms";
import { hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// Admin · 설정 › 판매 캘린더(2026-12-07) — 회사마다 건물 · 방 규칙(임박 빈방에서 빼기 · 매출 합계에서 빼기 · 큰방).
// 도메인 계약: docs/product/33-calendar-write-features.md 「회사별 건물 · 방 규칙」.
// 보기 · 바꾸기 모두 `ops_calendar.write`(`canWriteOpsCalendar`) — 없으면 설정 첫 화면으로. 저장 액션도 같은 키를 다시 본다.
// 읽기는 로그인 사용자 클라이언트(RLS: 조직 구성원 읽기) + 이 회사 거름. 새 회사(건물 없음)는 빈 화면 안내.
type PageProps = { searchParams?: Promise<Record<string, string | string[] | undefined>> };

function firstParam(value: string | string[] | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

export default async function AdminSalesCalendarSettingsPage({ searchParams }: PageProps) {
  const session = await requireAdminSession();
  if (!hasOrganizationContext(session) || !canWriteOpsCalendar(session)) {
    redirect("/admin/settings?error=forbidden");
  }

  const locale = session.user.preferredLanguage;
  const settings = getDictionary(locale).admin.settings;
  const copy = settings.salesRules;
  const organizationId = session.organization.id;
  // 설정 랜딩이 넘긴 `?error=` — 다른 설정 탭과 같은 빨간 한 줄.
  const errorKey = firstParam(((await searchParams) ?? {}).error);
  const errorMessage = errorKey ? (settings.errors[errorKey] ?? settings.errors.save_failed) : "";

  const supabase = await getSupabaseServerClient();
  // 큰방 줄은 판매 캘린더 행과 같다 — 같은 `rooms` 읽기(`fetchRoomCatalogRows`) · 같은 운영 판정 · 같은 행 키(`buildLargeRoomRows`).
  const [propertiesResult, roomRowsResult, buildingRules] = await Promise.all([
    supabase
      .from("properties")
      .select("id, name, exclude_from_urgent_vacant, exclude_from_sales_total")
      .eq("organization_id", organizationId)
      .neq("status", "archived"),
    fetchRoomCatalogRows(organizationId, supabase),
    readOrgBuildingRules(supabase, organizationId),
  ]);
  const loadFailed = Boolean(propertiesResult.error || roomRowsResult.error);
  if (loadFailed) {
    console.error("[settings/sales-calendar] read failed", propertiesResult.error?.code, roomRowsResult.error?.message);
  }
  const roomsByProperty = loadFailed ? new Map() : buildLargeRoomRows(roomRowsResult.data, buildingRules.largeRoomIds);
  // 건물 순서는 판매 캘린더와 같게(운영 순서, 모르는 건물은 뒤에 이름순).
  const buildingCatalog = await getSessionBuildingCatalog(session);
  const order = (name: string) => buildingSortIndex(buildingCatalog, name);
  const properties: SalesRulesProperty[] = loadFailed
    ? []
    : (propertiesResult.data ?? [])
        .map((property) => ({
          excludeFromSalesTotal: property.exclude_from_sales_total,
          excludeFromUrgentVacant: property.exclude_from_urgent_vacant,
          id: property.id,
          name: property.name,
          rooms: roomsByProperty.get(property.id) ?? [],
        }))
        .sort((a, b) => order(a.name) - order(b.name) || compareRoomLabel(a.name, b.name));

  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        <SettingsSubnav
          {...supportAccessTabProps(session)}
          active="sales-calendar"
          settings={settings}
          showOrganization={session.user.platformOperator}
          showPayroll={session.capabilities.includes("payroll.manage")}
          showAttendance={session.capabilities.includes("attendance.settings")}
          showIntegrations={canOpenIntegrationsSettings(session)}
          showSalesCalendar
          showProperties={hasOrganizationContext(session)}
          showNotifications={hasOrganizationContext(session)}
          payrollLabel={getPayrollSettingsCopy(locale).tab}
        />
        {errorMessage ? (
          <p className="stw-flash is-red" role="status">
            <TriangleAlert aria-hidden="true" />
            {errorMessage}
          </p>
        ) : null}
        {loadFailed ? (
          <div className="stw-empty" role="alert">
            {copy.loadFailed}
          </div>
        ) : (
          <SalesCalendarRules copy={copy} initialProperties={properties} />
        )}
      </div>
    </AdminShell>
  );
}
