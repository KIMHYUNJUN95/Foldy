import "server-only";

import {
  customizableBottomNavItems,
  mobileNavActivityLog,
  mobileNavSections,
  mobileOpsAdminNavigation,
  mobileSidebarNavigation,
  presentMobileNavItems,
  resolveBottomNavItems,
  resolveMobileSection,
  visibleMobileQuickActions,
  type MobileSectionId,
  type NavigationItem,
} from "@/config/navigation";
import type { AppMenuItem, AppMeSuccess } from "@/lib/app-api/contract/me";
import { nativeScreensFor } from "@/lib/app-api/native-screens";
import type { AppSession } from "@/lib/session";

/**
 * `GET /api/app/v1/me` 몸통 — **누가 무엇을 보는지는 웹과 같은 함수**(`presentMobileNavItems` · `resolveBottomNavItems` ·
 * `resolveMobileSection`)가 정한다. 앱은 이 목록을 그리기만 하고 스스로 권한을 계산하지 않는다.
 * 이름표는 보내지 않는다(앱 사전 ko · ja · en) — id · 주소 · 보이는 탭만.
 */

/** 이보다 낮은 앱은 업데이트 안내. 아직 강제할 판이 없어 0.0.0(모든 판 통과). */
export const MINIMUM_APP_CLIENT_VERSION = { ios: "0.0.0", android: "0.0.0" } as const;

function toMenuItem(item: NavigationItem, session: AppSession): AppMenuItem {
  const tabs = Object.hasOwn(mobileNavSections, item.id)
    ? resolveMobileSection(item.id as MobileSectionId, session, session.user.preferredLanguage).tabs
    : [];
  return {
    id: item.id,
    href: item.href,
    ...(item.glyph && item.glyph !== item.id ? { glyph: item.glyph } : {}),
    ...(tabs.length > 0 ? { tabs: tabs.map((tab) => ({ id: tab.id, href: tab.href })) } : {}),
  };
}

function visible(items: readonly NavigationItem[], session: AppSession): AppMenuItem[] {
  return presentMobileNavItems(items, session).map((item) => toMenuItem(item, session));
}

/** 하단 탭 — `/me` 와 탭 저장(`PUT /bottom-tabs`)의 응답이 같은 함수를 쓴다. `tabIds` 는 저장된 값. */
export function buildAppBottomTabs(session: AppSession, tabIds: readonly string[] | null | undefined): AppMenuItem[] {
  return visible(resolveBottomNavItems(tabIds), session);
}

export function buildAppMe(session: AppSession): AppMeSuccess {
  return {
    ok: true,
    user: {
      id: session.user.id,
      name: session.user.name,
      email: session.user.email,
      language: session.user.preferredLanguage,
      tier: session.user.orgTier,
      platformOperator: session.user.platformOperator,
    },
    organization: { id: session.organization.id, name: session.organization.name },
    switchableOrganizations: (session.switchableOrganizations ?? []).map((org) => ({ id: org.id, name: org.name, tier: org.tier })),
    capabilities: [...session.capabilities],
    enabledFeatures: [...(session.enabledFeatures ?? [])],
    bottomTabs: buildAppBottomTabs(session, session.user.bottomNavTabs),
    quickActions: visibleMobileQuickActions(session.capabilities).map(({ id, href }) => ({ id, href })),
    menu: {
      main: visible(mobileSidebarNavigation, session),
      ops: visible(mobileOpsAdminNavigation, session),
      pinned: visible([mobileNavActivityLog], session),
      tabCandidates: visible(customizableBottomNavItems, session),
    },
    nativeScreens: nativeScreensFor(session),
    minimumClientVersion: { ...MINIMUM_APP_CLIENT_VERSION },
  };
}
