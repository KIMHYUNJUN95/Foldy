import { redirect } from "next/navigation";

import { AmenitiesConsole } from "@/components/admin/amenities/amenities-console";
import "@/components/admin/settings/settings-white.css";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/knowledge-base/knowledge-base.css";
import { canDoKbAction } from "@/config/ai-guest-policy";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { loadKbOrgContext } from "@/lib/ai/kb-server";
import { getDictionary } from "@/lib/i18n";
import { hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

import { PropertyTabsFrame } from "../property-tabs";
import "../properties.css";

/**
 * 설정 › 숙소 정보 › 편의시설 — 건물 · 객실별 편의시설 표(2026-12-24, AI 답장 › 지식베이스 「설비」에서 옮김).
 * AI 손님 답장은 이 표를 읽기만 한다. 권한은 옮기기 전과 같다: 보기 = `guest_messages.view`, 고치기는 액션이 다시 본다.
 * 도메인 계약: docs/product/51a §10-18.
 */
export const dynamic = "force-dynamic";
// 자동 입력(리스팅 · 파일 읽기)이 이 페이지 서버 액션의 after() 에서 돈다.
export const maxDuration = 300;

export default async function PropertyAmenitiesPage() {
  const session = await requireAdminPageSession({ nextPath: "/admin/settings/properties/amenities" });
  if (!hasOrganizationContext(session) || !canDoKbAction("read", session.capabilities, session.supportMode)) redirect("/admin/settings/properties");
  const locale = session.user.preferredLanguage;
  // 항목을 추가할 때 이름을 받는 언어. 못 읽으면 화면 언어 하나로 받는다.
  const org = await loadKbOrgContext(getSupabaseServiceClient(), session.organization.id).catch(() => null);

  return (
    <PropertyTabsFrame session={session} locale={locale} settings={getDictionary(locale).admin.settings} active="amenities">
      <AmenitiesConsole locale={locale} baseLang={org?.baseLang ?? locale} languages={org?.languages ?? [locale]} />
    </PropertyTabsFrame>
  );
}
