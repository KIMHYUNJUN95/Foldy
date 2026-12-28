import "server-only";

import { getSessionBuildingCatalog } from "@/lib/buildings/catalog";
import { EMPTY_BUILDING_CATALOG, type BuildingCatalog } from "@/lib/buildings/catalog-model";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 세션 회사의 건물 카탈로그 + 「못 읽었는가」. 공용 로더는 읽기 오류도 빈 카탈로그로 돌려준다(웹은 이름을 그대로 그리면 된다).
 * 앱 API 는 「건물 없는 회사」와 「못 읽음」을 갈라야 하므로, **비었을 때만** 같은 표에 줄이 있는지 한 번 더 본다 —
 * 줄이 있거나 그 확인도 실패하면 못 읽은 것이다.
 */
export async function loadAppBuildingCatalog(session: AppSession): Promise<{ catalog: BuildingCatalog; failed: boolean }> {
  try {
    const catalog = await getSessionBuildingCatalog(session);
    if (catalog.all.length > 0) return { catalog, failed: false };
    const { data, error } = await getSupabaseServiceClient()
      .from("buildings")
      .select("id")
      .eq("organization_id", session.organization.id)
      .limit(1);
    return { catalog, failed: Boolean(error) || (data ?? []).length > 0 };
  } catch {
    return { catalog: EMPTY_BUILDING_CATALOG, failed: true };
  }
}
