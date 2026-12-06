// 회사(조직)의 시간대 · 통화 · 나라 · 기본 언어 서버 읽기. PMS 0-E.
// 설계: docs/engineering/17-appendix/17a-0ABE.md 「0-E — 읽기 도우미」 · docs/engineering/04-data-model.md 「organizations」.
//
//   * **기본값이 없다.** 행이 없거나 읽기 실패 · 값이 이상하면 에러 — 조용히 도쿄 · 엔으로 떨어지지 않는다(원칙 1).
//   * React cache() 로 요청 안에서 한 번만 읽는다. 요청을 넘는 캐시는 두지 않는다.
//   * 서버 전용 — service 클라이언트로 읽는다(호출부가 세션에서 얻은 organizationId 를 넘긴다).
//   * 클라이언트에는 필요한 값만 props 로(timezone · currencyCode). 클라이언트에서 DB 를 읽지 않는다.
//   * 짝 도우미: src/lib/zoned-date.ts(새 코드 전용). 지금 도쿄 고정 코드(src/lib/tokyo-date.ts 등)는 0-E 범위 밖.

import "server-only";

import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { OrgLocaleValues } from "@/config/country-presets";
import { locales, type Locale } from "@/lib/i18n";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

export type OrgLocale = OrgLocaleValues;

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- 여러 클라이언트 타입(Database 제네릭 등)을 받는다.
type AnyClient = SupabaseClient<any, any, any>;

type OrgLocaleRow = {
  timezone: string | null;
  currency_code: string | null;
  country_code: string | null;
  default_locale: string | null;
};

/** 시험용으로 클라이언트를 받는 본체. 앱 코드는 getOrgLocale 을 쓴다. */
export async function readOrgLocale(db: AnyClient, organizationId: string): Promise<OrgLocale> {
  const { data, error } = await db
    .from("organizations")
    .select("timezone, currency_code, country_code, default_locale")
    .eq("id", organizationId)
    .maybeSingle();
  if (error) {
    throw new Error(`org_locale_read_failed: ${error.code ?? "unknown"}`);
  }
  const row = data as OrgLocaleRow | null;
  if (!row) {
    throw new Error("org_locale_not_found");
  }
  const { timezone, currency_code, country_code, default_locale } = row;
  if (!timezone || !currency_code || !country_code || !default_locale || !(locales as readonly string[]).includes(default_locale)) {
    throw new Error("org_locale_invalid_row");
  }
  return {
    timezone,
    currencyCode: currency_code,
    countryCode: country_code,
    defaultLocale: default_locale as Locale,
  };
}

/**
 * 요청당 한 번 읽는다. 실패면 던진다(기본값 없음).
 *
 * **organizationId 는 서버 세션의 회사 id(`session.organization.id`)만 넘긴다 — 폼 · 쿼리 · 요청 본문 같은 클라이언트 값은 절대 넘기지 않는다.**
 * 서비스 클라이언트라 RLS 를 거치지 않으므로, 클라이언트 id 를 넘기면 다른 회사의 값을 읽게 된다.
 */
export const getOrgLocale = cache(
  async (organizationId: string): Promise<OrgLocale> => readOrgLocale(getSupabaseServiceClient(), organizationId),
);
