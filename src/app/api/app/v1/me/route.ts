import { requireAppSession } from "@/lib/app-api/auth";
import { buildAppMe } from "@/lib/app-api/me";
import { appError, appJson } from "@/lib/app-api/respond";
import { hasOrganizationContext } from "@/lib/session-context";

export const dynamic = "force-dynamic";

/** 앱 시작 정보 — 이름 · 언어 · 회사 · 바꿀 수 있는 회사 · 권한 키 · 켜진 기능 · 하단 탭 · 메뉴. 웹과 같은 세션 조립 · 메뉴 판정. */
export async function GET(request: Request) {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context.response;
  // 직원 앱은 회사 화면만 — 회사 없이 플랫폼 일만 하는 운영자는 웹으로.
  if (!hasOrganizationContext(context.value.session)) return appError("operator_only");
  return appJson(buildAppMe(context.value.session));
}
