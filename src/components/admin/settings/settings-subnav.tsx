import Link from "next/link";
import { getDictionary, type Dictionary } from "@/lib/i18n";
import { canDoAiSetupAction } from "@/lib/ai/setup-model";
import { canManageSupportAccess } from "@/lib/support-access";
import type { AppSession } from "@/lib/session";

// 설정 섹션의 탭(2026-10-15 화이트 리디자인 — 밑줄 탭, 시안 Settings-PC).
// `/admin/settings` 랜딩은 없어지고 이 탭이 설정의 첫 화면이다(랜딩은 권한에 맞는 탭으로 보낸다).
// 초대코드는 2026-07-13 에 `/admin/users/invites` 로 옮겨져 여기 탭이 아니다.
// 조직 설정 탭은 없어졌다(G5) — 회사 관리는 운영자 콘솔 /ops 에서.

export type SettingsTab = "organization" | "attendance" | "payroll" | "integrations" | "sales-calendar" | "properties" | "notifications" | "ai" | "support-access";

type Settings = Dictionary["admin"]["settings"];

/**
 * 세션으로 정하는 탭 — 모든 설정 화면이 `{...supportAccessTabProps(session)}` 로 한 줄만 붙인다.
 * - 「Foldy 지원 접근」(0-G G5) — 어드민 단계에게만. 문구는 `dictionary.supportAccess`.
 * - 「AI」(51a §12-1, 2026-12-18) — AI 세팅을 볼 수 있는 사람(어드민 · 매니저, 지원 보기 포함). 스태프는 없다.
 */
export function supportAccessTabProps(session: AppSession): { showSupportAccess: boolean; supportAccessLabel: string; showAi: boolean } {
  return {
    showSupportAccess: canManageSupportAccess(session),
    supportAccessLabel: getDictionary(session.user.preferredLanguage).supportAccess.title,
    showAi: canDoAiSetupAction("read", session.capabilities, session.supportMode),
  };
}

export function SettingsSubnav({
  active,
  settings,
  showPayroll = false,
  showAttendance = true,
  showIntegrations = false,
  showSalesCalendar = false,
  showProperties = false,
  showNotifications = false,
  showAi = false,
  showSupportAccess = false,
  supportAccessLabel,
  payrollLabel,
}: {
  active: SettingsTab;
  settings: Settings;
  /** 더는 그리지 않는다(G5 — 회사 만들기 · 이름 · 지우기는 운영자 콘솔 /ops 로 옮김). 부르는 쪽 호환용으로만 남김. */
  showOrganization?: boolean;
  /** 급여 탭 노출 여부 — `payroll.manage` 가 있는 사람. */
  showPayroll?: boolean;
  /** 출퇴근 현장 탭 노출 여부 — `attendance.settings` 가 있는 사람(급여만 가진 사람은 끈다). */
  showAttendance?: boolean;
  /** 연결 탭 노출 여부(PMS 0-C-3) — `integrations.read` 가 있는 사람. 문서 56. */
  showIntegrations?: boolean;
  /** 판매 캘린더 탭 노출 여부(2026-12-07 회사별 건물 · 방 규칙) — `ops_calendar.write`(`canWriteOpsCalendar`). */
  showSalesCalendar?: boolean;
  /** 숙소 정보 탭 노출 여부(0-D ④) — 회사가 있는 관리자 모두(보기). 고치기는 `property_info.edit` 만 — 화면 · 액션이 따로 본다. */
  showProperties?: boolean;
  /** 알림 탭 노출 여부(N4) — 회사가 있는 관리자 모두(내 알림). 회사 알림 칸은 `automation.manage` 만 — 화면 데이터 · 액션이 따로 본다. 문서 24a. */
  showNotifications?: boolean;
  /** AI 탭 노출 여부(51a §12-1) — `supportAccessTabProps` 가 채운다. */
  showAi?: boolean;
  /** Foldy 지원 접근 탭 노출 여부(0-G G5) — 어드민 단계만(`supportAccessTabProps`). */
  showSupportAccess?: boolean;
  supportAccessLabel?: string;
  payrollLabel?: string;
}) {
  // 탭이 하나뿐이면 탭 줄 자체가 군더더기라 그리지 않는다.
  if (
    Number(showPayroll) + Number(showAttendance) + Number(showIntegrations) + Number(showSalesCalendar) +
      Number(showProperties) + Number(showNotifications) + Number(showAi) + Number(showSupportAccess) <
    2
  ) {
    return null;
  }
  const w = settings.white;
  return (
    <nav className="stw-tabs" aria-label={settings.settingsTitle}>
      {showAttendance ? (
        <Link className={active === "attendance" ? "on" : undefined} href="/admin/settings/attendance" aria-current={active === "attendance" ? "page" : undefined}>
          {w.tabAttendance}
        </Link>
      ) : null}
      {showPayroll ? (
        <Link className={active === "payroll" ? "on" : undefined} href="/admin/settings/payroll" aria-current={active === "payroll" ? "page" : undefined}>
          {payrollLabel}
        </Link>
      ) : null}
      {showIntegrations ? (
        <Link className={active === "integrations" ? "on" : undefined} href="/admin/settings/integrations" aria-current={active === "integrations" ? "page" : undefined}>
          {w.tabIntegrations}
        </Link>
      ) : null}
      {showSalesCalendar ? (
        <Link className={active === "sales-calendar" ? "on" : undefined} href="/admin/settings/sales-calendar" aria-current={active === "sales-calendar" ? "page" : undefined}>
          {w.tabSalesCalendar}
        </Link>
      ) : null}
      {showProperties ? (
        <Link className={active === "properties" ? "on" : undefined} href="/admin/settings/properties" aria-current={active === "properties" ? "page" : undefined}>
          {w.tabProperties}
        </Link>
      ) : null}
      {showNotifications ? (
        <Link className={active === "notifications" ? "on" : undefined} href="/admin/settings/notifications" aria-current={active === "notifications" ? "page" : undefined}>
          {w.tabNotifications}
        </Link>
      ) : null}
      {showAi ? (
        <Link className={active === "ai" ? "on" : undefined} href="/admin/settings/ai" aria-current={active === "ai" ? "page" : undefined}>
          {w.tabAi}
        </Link>
      ) : null}
      {showSupportAccess ? (
        <Link className={active === "support-access" ? "on" : undefined} href="/admin/settings/support-access" aria-current={active === "support-access" ? "page" : undefined}>
          {supportAccessLabel}
        </Link>
      ) : null}
    </nav>
  );
}
