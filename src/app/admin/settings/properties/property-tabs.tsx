import Link from "next/link";
import type { ReactNode } from "react";

import { SettingsSubnav, supportAccessTabProps } from "@/components/admin/settings/settings-subnav";
import { AdminShell } from "@/components/shell/admin-shell";
import type { AppSession } from "@/lib/session";
import type { Dictionary, Locale } from "@/lib/i18n";
import { canDoKbAction } from "@/config/ai-guest-policy";
import { kbEquipmentDictionary } from "@/lib/kb-equipment-i18n";
import { canOpenIntegrationsSettings } from "@/lib/integrations/access";
import { canAccessRoomLinks, canWriteOpsCalendar } from "@/lib/ops-admin";
import { getPayrollSettingsCopy } from "@/lib/payroll-settings-i18n";
import { hasOrganizationContext } from "@/lib/session";

/**
 * 설정 › 숙소 정보 공통 틀 — 설정 탭 + 안쪽 탭(건물 | 편의시설 | 방 링크). 편의시설 탭은 `guest_messages.view`(표 읽기 권한), 방 링크 탭은 `room_links.access` 가 있을 때만.
 * 문서: docs/product/05-admin-web-ia.md 「설정 › 숙소 정보」.
 */
export function PropertyTabsFrame({
  session,
  locale,
  settings,
  active,
  aside,
  children,
}: {
  session: AppSession;
  locale: Locale;
  settings: Dictionary["admin"]["settings"];
  active: "buildings" | "amenities" | "room-links";
  /** 안쪽 탭 줄 오른쪽 한 줄(「목록 순서가 캘린더 순서예요」 · 「보기 전용」) — 시안대로 탭과 같은 줄. */
  aside?: ReactNode;
  children: ReactNode;
}) {
  const copy = settings.properties;
  const showRoomLinks = canAccessRoomLinks(session);
  const showAmenities = hasOrganizationContext(session) && canDoKbAction("read", session.capabilities, session.supportMode);
  const showTabs = showRoomLinks || showAmenities;
  return (
    <AdminShell activeItem="settings" title={settings.settingsTitle}>
      <div className="stw">
        <SettingsSubnav
          {...supportAccessTabProps(session)}
          active="properties"
          settings={settings}
          showOrganization={session.user.platformOperator}
          showPayroll={session.capabilities.includes("payroll.manage")}
          showAttendance={session.capabilities.includes("attendance.settings")}
          showIntegrations={canOpenIntegrationsSettings(session)}
          showSalesCalendar={canWriteOpsCalendar(session)}
          showProperties={hasOrganizationContext(session)}
          showNotifications={hasOrganizationContext(session)}
          payrollLabel={getPayrollSettingsCopy(locale).tab}
        />
        {showTabs || aside ? (
          <div className="pp-tabrow">
            {showTabs ? (
              <nav className="pp-tabs" aria-label={settings.white.tabProperties}>
                <Link className="pp-tab" href="/admin/settings/properties" aria-current={active === "buildings" ? "page" : undefined}>
                  {copy.subTabBuildings}
                </Link>
                {showAmenities ? (
                  <Link className="pp-tab" href="/admin/settings/properties/amenities" aria-current={active === "amenities" ? "page" : undefined}>
                    {kbEquipmentDictionary[locale].view}
                  </Link>
                ) : null}
                {showRoomLinks ? (
                  <Link className="pp-tab" href="/admin/settings/properties/room-links" aria-current={active === "room-links" ? "page" : undefined}>
                    {copy.subTabRoomLinks}
                  </Link>
                ) : null}
              </nav>
            ) : null}
            {aside ? <span className="pp-tabrow__note">{aside}</span> : null}
          </div>
        ) : null}
        {children}
      </div>
    </AdminShell>
  );
}
