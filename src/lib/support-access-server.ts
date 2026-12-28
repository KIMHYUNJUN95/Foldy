import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getDictionary, type Locale } from "@/lib/i18n";
import { getOrgLocale } from "@/lib/org-locale";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { AppSession } from "@/lib/session";
import {
  buildSupportAccessView,
  canManageSupportAccess,
  cityLabelForTimeZone,
  formatZonedClock,
  localeTagOf,
  type SupportAccessRow,
  type SupportAccessView,
  withCity,
} from "@/lib/support-access";
import type { Database } from "@/types/database";

export type SupportAccessLoad = { ok: true; view: SupportAccessView } | { ok: false; reason: "forbidden" | "failed" };

/**
 * 회사 쪽 「Foldy 지원 접근」 읽기 — PC 설정 탭 · 모바일 화면 · 홈 띠가 같이 쓴다.
 * 어드민 단계만(아니면 `forbidden`). 로그인한 사용자 클라이언트로 `org_support_access_grants` 를 부른다 — 함수가 `is_organization_owner` 를 한 번 더 본다.
 * `db` — 쿠키가 없는 앱 API 가 넘기는 사용자 권한 클라이언트(없으면 쿠키 클라이언트).
 * 시각은 그 회사 시간대로 도시 이름까지 글자로 만들어 내려준다(도쿄 고정 아님).
 */
export async function loadSupportAccessView(session: AppSession, db?: SupabaseClient<Database>): Promise<SupportAccessLoad> {
  if (!canManageSupportAccess(session)) return { ok: false, reason: "forbidden" };
  const organizationId = sessionOrganizationId(session);
  if (!organizationId) return { ok: false, reason: "forbidden" };
  try {
    const supabase = db ?? (await getSupabaseServerClient({ organizationId }));
    const [rpc, locale] = await Promise.all([
      supabase.rpc("org_support_access_grants", { p_org: organizationId }),
      getOrgLocale(organizationId),
    ]);
    if (rpc.error) {
      console.warn("[support-access] read failed", rpc.error.code);
      return { ok: false, reason: rpc.error.code === "42501" ? "forbidden" : "failed" };
    }
    const language = session.user.preferredLanguage;
    const copy = getDictionary(language).supportAccess;
    const view = buildSupportAccessView((rpc.data ?? []) as SupportAccessRow[], {
      now: Date.now(),
      timeZone: locale.timezone,
      localeTag: localeTagOf(language),
      cityTemplate: copy.timeWithCity,
      city: cityLabelForTimeZone(locale.timezone, copy.cities),
    });
    return { ok: true, view };
  } catch (error) {
    console.warn("[support-access] read threw", error instanceof Error ? error.name : typeof error);
    return { ok: false, reason: "failed" };
  }
}

/** 운영자 지원 보기 띠의 끝 시각 글자 — 「15:40 시드니」(그 회사 시간대 + 도시 이름). 루트 레이아웃이 부른다. 읽기가 실패하면 빈 글자 — 띠(보기 끝내기)는 그대로 그려야 한다. */
export async function supportViewUntilText(organizationId: string, expiresAt: string, language: Locale): Promise<string> {
  try {
    const copy = getDictionary(language).supportAccess;
    const { timezone } = await getOrgLocale(organizationId);
    const clock = formatZonedClock(expiresAt, timezone, localeTagOf(language), Date.now()) ?? "";
    return withCity(copy.timeWithCity, clock, cityLabelForTimeZone(timezone, copy.cities));
  } catch (error) {
    console.warn("[support-access] view band time failed", error instanceof Error ? error.name : typeof error);
    return "";
  }
}
