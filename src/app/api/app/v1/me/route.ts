import { requireAppSession } from "@/lib/app-api/auth";
import { buildAppMe } from "@/lib/app-api/me";
import { buildAppBuildingNames } from "@/lib/app-api/me-buildings";
import { appError, appJson } from "@/lib/app-api/respond";
import { getSessionBuildingCatalog } from "@/lib/buildings/catalog";
import { hasOrganizationContext } from "@/lib/session-context";

export const dynamic = "force-dynamic";

/** 앱 시작 정보 — 이름 · 언어 · 회사 · 바꿀 수 있는 회사 · 권한 키 · 켜진 기능 · 하단 탭 · 메뉴 · 건물 이름 표. 웹과 같은 세션 조립 · 메뉴 판정. */
export async function GET(request: Request) {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context.response;
  // 직원 앱은 회사 화면만 — 회사 없이 플랫폼 일만 하는 운영자는 웹으로.
  if (!hasOrganizationContext(context.value.session)) return appError("operator_only");
  const session = context.value.session;
  // 건물 이름 표 — 웹 `/mobile` 레이아웃과 같은 카탈로그(세션의 회사만 · 보는 사람 언어). 못 읽어도 로그인 · 메뉴는 막지 않는다(칸만 뺀다).
  const buildingNames = await getSessionBuildingCatalog(session)
    .then((catalog) => buildAppBuildingNames(catalog, session.user.preferredLanguage))
    .catch((error) => {
      console.error("[app-api] me building names", error instanceof Error ? error.name : "unknown");
      return null;
    });
  return appJson(buildingNames ? { ...buildAppMe(session), buildingNames } : buildAppMe(session));
}
