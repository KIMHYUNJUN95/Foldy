import "server-only";
import { cookies } from "next/headers";
import { createServerClient } from "@supabase/ssr";
import type { Database } from "@/types/database";
import { getPublicSupabaseEnv } from "@/lib/env";
import { sessionOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";
import type { AppSession } from "@/lib/session";

/**
 * 「선택한 회사」 요청 머리말(PMS 0-F 안 C, 2026-12-08). DB 함수 `selected_organization_ids()` 가
 * `current_setting('request.headers')` 에서 이 이름(소문자)으로 읽는다 — 마이그레이션 202612080201.
 */
export const SELECTED_ORGANIZATION_HEADER = "x-foldy-org";

export type SupabaseServerClientOptions = {
  /** 주면 요청마다 머리말 `x-foldy-org` 로 실어 RLS 를 그 회사 하나로 좁힌다(1차 표 RESTRICTIVE 정책). */
  organizationId?: OrganizationId | null;
};

export async function getSupabaseServerClient(options: SupabaseServerClientOptions = {}) {
  const cookieStore = await cookies();
  const { anonKey, url } = getPublicSupabaseEnv();
  const organizationId = options.organizationId ?? null;

  return createServerClient<Database>(url, anonKey, {
    ...(organizationId ? { global: { headers: { [SELECTED_ORGANIZATION_HEADER]: organizationId } } } : {}),
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, options, value }) => {
            cookieStore.set(name, value, options);
          });
        } catch {
          // 서버 컴포넌트는 쿠키를 설정할 수 없다. 미들웨어/라우트 핸들러는 가능하다.
        }
      },
    },
  });
}

/**
 * 세션의 회사로 좁힌 사용자 클라이언트(PMS 0-F 안 C). 개인 정보 · 돈 1차 표(예약 · 손님 메시지 · 고객 불만 · 분실물 ·
 * 근태 등 — 문서 17 §3-4)를 사용자 권한으로 읽고 쓰는 곳은 이것만 쓴다(가드 `selected-org-rls.test.ts`).
 * 플랫폼 전용 세션(조직 없음)은 머리말 없이 — 지금과 같다. 머리말은 좁히기만 한다(앱 버그 방어, 권한을 넓히지 않음).
 */
export async function getSessionSupabaseClient(session: Pick<AppSession, "organization">) {
  return getSupabaseServerClient({ organizationId: sessionOrganizationId(session) });
}
