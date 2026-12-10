import { redirect } from "next/navigation";
import { AdminShell } from "@/components/shell/admin-shell";
import { AssignSettingsView } from "@/components/admin/cleaning-assign/assign-settings";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { loadCleaningRoomOptions } from "@/lib/automation/data";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { loadSettingsView } from "@/lib/cleaning-assign/data";
import { localizePropertyName } from "@/lib/room-label-normalization";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { localizeAttendanceSiteName } from "@/lib/attendance-site-display";

/**
 * 청소 배정 설정 — 제안 규칙(켜기 · 끄기 · 순서) · 건물별 고정 인력(1 · 2 · 3순위 …) · 사람별 · 큰 방 보통 인원. `cleaning.assign` 만.
 * 사람별 탭 위 「근무 조건」 표 · 사람별 「소속 지점」 고르기(0-J J3e)는 `work_conditions.manage` 가 있을 때만(서버 액션도 다시 본다).
 * docs/product/37-cleaning-shift-assignment.md 「4-5」
 */
export default async function AdminCleaningAssignSettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const [session, params] = await Promise.all([requireAdminPageSession({ nextPath: "/admin/cleaning-assign/settings" }), searchParams]);
  if (!session.capabilities.includes("cleaning.assign")) redirect("/admin");
  const locale = session.user.preferredLanguage;
  const buildingNames = await getSessionBuildingNames(session, locale);
  const supabase = getSupabaseServiceClient();
  const today = getCleaningOperatingDateKey();
  const roomOptions = await loadCleaningRoomOptions(supabase, session.organization.id);
  const view = await loadSettingsView(
    supabase,
    session.organization.id,
    today,
    roomOptions.map((option) => ({ propertyName: option.propertyName, roomKey: option.roomKey, roomLabel: option.roomLabel })),
    session.user.id,
  );
  const propertyLabels = Object.fromEntries(view.properties.map((name) => [name, localizePropertyName(name, buildingNames)]));
  const siteLabels = Object.fromEntries(view.sites.map((site) => [site.id, localizeAttendanceSiteName(site, locale, buildingNames)]));
  const tab = params.tab === "fixed" || params.tab === "people" || params.tab === "rooms" ? params.tab : "rules";
  const copy = getCleaningAssignCopy(locale);
  return (
    <AdminShell activeItem="cleaning-assign" title={copy.settingsTitle}>
      <AssignSettingsView
        view={view}
        copy={copy}
        propertyLabels={propertyLabels}
        initialTab={tab}
        canManageWorkConditions={session.capabilities.includes("work_conditions.manage")}
        siteLabels={siteLabels}
      />
    </AdminShell>
  );
}
