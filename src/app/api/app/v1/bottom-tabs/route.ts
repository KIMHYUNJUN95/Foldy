import { requireAppSession } from "@/lib/app-api/auth";
import { saveBottomNavTabs, withHiddenSavedTabs } from "@/lib/app-api/bottom-tabs-core";
import { parseSaveBottomTabsRequest } from "@/lib/app-api/contract/bottom-tabs";
import { buildAppBottomTabs } from "@/lib/app-api/me";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { hasOrganizationContext } from "@/lib/session-context";

export const dynamic = "force-dynamic";

/**
 * 하단 탭 저장 — 웹 `updateBottomNavTabs` 와 같은 본체. **엄격 확인**을 지난 사람의 **자기 프로필만** 바꾼다(요청에서 사람을 받지 않는다).
 * 응답의 탭은 `/me` 와 같은 함수로 만든다 — 저장은 됐어도 권한이 없는 탭은 실리지 않는다.
 */
export async function PUT(request: Request) {
  const context = await requireAppSession(request, "strict");
  if (!context.ok) return context.response;
  const { session, userId } = context.value;
  if (!hasOrganizationContext(session)) return appError("operator_only");

  const body = await readJsonBody(request);
  const parsed = body.ok ? parseSaveBottomTabsRequest(body.value) : null;
  if (!parsed?.ok) return appError("invalid_request");

  const saved = await saveBottomNavTabs({ userId, tabIds: withHiddenSavedTabs(session, parsed.value.tabIds) });
  if (!saved.ok) return appError("failed");
  return appJson({ ok: true, bottomTabs: buildAppBottomTabs(session, saved.tabs) });
}
