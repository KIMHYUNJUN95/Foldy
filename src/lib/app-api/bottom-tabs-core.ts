import "server-only";

import { revalidatePath } from "next/cache";

import { canSeeMobileNavItem, MAX_BOTTOM_NAV_TABS, resolveBottomNavItems, sanitizeBottomNavTabIds } from "@/config/navigation";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 앱이 고른 탭 뒤에, 저장돼 있던 탭 중 **지금 이 사람에게 안 보이는 것**을 빈자리만큼 붙인다. 저장값은 사람마다 하나라 여러 회사가 같이
 * 쓰는데 앱은 지금 회사에서 보이는 탭만 안다 — 그대로 저장하면 다른 회사에서 쓰던 탭이 지워진다. 보이는데 빠진 탭은 사용자가 뺀 것이라
 * 되살리지 않는다. (웹 편집기는 안 보이는 id 까지 든 전체를 고쳐 보내므로 필요 없다.)
 */
export function withHiddenSavedTabs(session: AppSession, tabIds: readonly string[]): string[] {
  const chosen = sanitizeBottomNavTabIds(tabIds);
  const hidden = resolveBottomNavItems(session.user.bottomNavTabs)
    .filter((item) => !canSeeMobileNavItem(item, session))
    .map((item) => item.id);
  return [...new Set([...chosen, ...hidden])].slice(0, MAX_BOTTOM_NAV_TABS);
}

/**
 * 하단 탭 저장의 공용 본체 — 웹 서버 액션 `updateBottomNavTabs` 와 앱 API `PUT /api/app/v1/bottom-tabs` 가 같이 쓴다.
 * **누구인지는 부르는 쪽이 먼저 확인한다**(웹: 쿠키 세션, 앱: Bearer 엄격 확인). `userId` 는 그 확인된 id 만 넘긴다 — 요청 값 금지.
 */
export async function saveBottomNavTabs(input: { userId: string; tabIds: readonly string[] }): Promise<{ ok: boolean; tabs: string[] }> {
  const tabs = sanitizeBottomNavTabIds(input.tabIds);
  const { error } = await getSupabaseServiceClient().from("profiles").update({ bottom_nav_tabs: tabs }).eq("id", input.userId);
  if (error) return { ok: false, tabs };
  revalidatePath("/", "layout");
  return { ok: true, tabs };
}
