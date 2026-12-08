import { redirect } from "next/navigation";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { AdminShell } from "@/components/shell/admin-shell";
import { AssignDayBoard } from "@/components/admin/cleaning-assign/assign-day-board";
import { AssignMonthBoard } from "@/components/admin/cleaning-assign/assign-month-board";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { loadCleaningRoomOptions } from "@/lib/automation/data";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { isDateKey, isMonthKey, monthOf } from "@/lib/cleaning-assign/day-state";
import { loadDayBoard, loadMonthBoard } from "@/lib/cleaning-assign/data";
import { getDictionary } from "@/lib/i18n";
import { localizePropertyName } from "@/lib/room-label-normalization";
import { buildingOrderOf } from "@/lib/buildings/catalog-model";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { attendanceCan } from "@/lib/attendance-review";
import { loadExpiredResidenceCardUserIds } from "@/lib/staff-documents/server";
import { getSessionBuildingCatalog, getSessionBuildingNames } from "@/lib/buildings/catalog";

/** 배정 · 신청이 바뀌면 새로고침 없이 다시 읽는다(PC ↔ 모바일 실시간, `src/lib/cleaning-assign/live.ts`). */
const LIVE_KINDS = ["cleaning_assign"] as const;

/**
 * 청소 배정 — PC(하루 보기 · 월 보기). 배정 담당(`cleaning.assign`)만.
 * `?date=YYYY-MM-DD`(하루) · `?view=month&ym=YYYY-MM`(월). 형식이 어긋나면 오늘 · 이번 달로 떨어진다.
 * docs/product/37-cleaning-shift-assignment.md 「4-2」
 */
export default async function AdminCleaningAssignPage({
  searchParams,
}: {
  searchParams: Promise<{ date?: string; view?: string; ym?: string }>;
}) {
  const [session, params] = await Promise.all([requireAdminPageSession({ nextPath: "/admin/cleaning-assign" }), searchParams]);
  if (!session.capabilities.includes("cleaning.assign")) redirect("/admin");

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const copy = getCleaningAssignCopy(locale);
  const shared = dictionary.admin.shared;
  const today = getCleaningOperatingDateKey();
  const supabase = getSupabaseServiceClient();
  const organizationId = session.organization.id;
  const buildingLabels = buildingNames;
  // 회사 활성 건물(sort_order 순) → 보는 사람 언어 이름(0-D ②).
  const propertyLabels = Object.fromEntries(
    buildingOrderOf(await getSessionBuildingCatalog(session)).map((name) => [name, localizePropertyName(name, buildingLabels)]),
  );
  // 월 비교표는 급여가 보이므로 급여를 볼 수 있는 사람만(근태 · 급여 화면과 같은 기준).
  // 재류카드 만료 칩(docs/product/41 「만료 표시」) — 사람 id 만, 카드 내용은 싣지 않는다. 배정을 막지 않는다.
  const [canCompare, expiredCardUserIds] = await Promise.all([
    attendanceCan(supabase, organizationId, session.user.id, "payroll.view"),
    loadExpiredResidenceCardUserIds(organizationId),
  ]);

  if (params.view === "month") {
    const ym = isMonthKey(params.ym) ? params.ym! : monthOf(today);
    const board = await loadMonthBoard(supabase, organizationId, ym, session.user.id);
    return (
      <AdminShell activeItem="cleaning-assign" title={copy.title}>
        <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={organizationId} />
        <AssignMonthBoard board={board} expiredCardUserIds={expiredCardUserIds} copy={copy} locale={locale} today={today} shared={shared} canCompare={canCompare} buildingLabels={buildingLabels} />
      </AdminShell>
    );
  }

  const date = isDateKey(params.date) ? params.date! : today;
  const [board, roomOptions] = await Promise.all([
    loadDayBoard(supabase, organizationId, date, session.user.id),
    loadCleaningRoomOptions(supabase, organizationId),
  ]);
  return (
    <AdminShell activeItem="cleaning-assign" title={copy.title}>
      <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={organizationId} />
      <AssignDayBoard
        board={board}
        copy={copy}
        locale={locale}
        today={today}
        shared={shared}
        propertyLabels={{ ...propertyLabels, ...Object.fromEntries(board.properties.map((name) => [name, propertyLabels[name] ?? localizePropertyName(name, buildingLabels)])) }}
        roomOptions={roomOptions.map((option) => ({ label: option.roomLabel, propertyName: option.propertyName, roomKey: option.roomKey }))}
        canCompare={canCompare}
        canSwap={session.capabilities.includes("cleaning.assign_swap")}
        expiredCardUserIds={expiredCardUserIds}
      />
    </AdminShell>
  );
}
