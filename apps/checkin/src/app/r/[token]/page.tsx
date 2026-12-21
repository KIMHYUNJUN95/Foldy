import { StayScreen } from "@/components/stay-screen";
import { loadOrgBuildings } from "@/lib/buildings/load";
import { buildingNameOf, findBuilding } from "@/lib/buildings/model";
import { getStayOr404 } from "@/lib/guest/page";
import { getLocale } from "@/lib/i18n/server";
import { createCheckinServiceClient } from "@/lib/supabase/service";

// 개인 링크 /r/<토큰>. 화면은 StayScreen(W2 · W4 · W5).
export const dynamic = "force-dynamic";

// 건물 이름은 꾸밈 정보다 — 건물 줄이 없거나 읽기에 실패해도 손님 화면은 열리고 이름 자리만 비운다(건물 키는 보이지 않는다).
async function buildingNameFor(stay: { organizationId: string; propertyKey: string }, locale: string): Promise<string | null> {
  try {
    const building = findBuilding(await loadOrgBuildings(createCheckinServiceClient(), stay.organizationId), stay.propertyKey);
    return building ? buildingNameOf(building, locale) : null;
  } catch (error) {
    console.error("[stay-page] 건물 이름 읽기 실패:", error instanceof Error ? error.message : error);
    return null;
  }
}

export default async function StayPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ view?: string }>;
}) {
  const [{ token }, { view }, locale] = await Promise.all([params, searchParams, getLocale()]);
  const stay = await getStayOr404(token);
  const buildingName = await buildingNameFor(stay, locale);
  return <StayScreen stay={stay} token={token} locale={locale} view={view} buildingName={buildingName} />;
}
