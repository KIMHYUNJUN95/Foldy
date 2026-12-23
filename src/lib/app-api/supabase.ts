import "server-only";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { getPublicSupabaseEnv } from "@/lib/env";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import type { AppSession } from "@/lib/session";
import { SELECTED_ORGANIZATION_HEADER } from "@/lib/supabase/server";
import type { Database } from "@/types/database";

/**
 * 앱 API 가 쓰는 Supabase 클라이언트 — **쿠키를 읽지도 쓰지도 않고 세션을 저장하지 않는다**(planning/23a §3 규칙 3).
 * 웹 쿠키 클라이언트(`getSupabaseServerClient`)와 섞지 않는다.
 */
const STATELESS_AUTH = { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } as const;

/**
 * 인증 서버 호출 전용(익명 키). 로그인마다 새로 만든다 — 로그인 결과(세션)를 메모리에 잠깐 들고 있어
 * 요청끼리 나눠 쓰면 안 된다.
 */
export function createAppAuthClient(): SupabaseClient<Database> {
  const { anonKey, url } = getPublicSupabaseEnv();
  return createClient<Database>(url, anonKey, { auth: STATELESS_AUTH });
}

/**
 * 사용자 권한(RLS) 클라이언트 — 앱이 보낸 토큰을 그대로 싣고, **서버가 정한** 회사(`x-foldy-org`)로 좁힌다.
 * 회사 id 는 요청에서 받지 않는다 — Bearer 로 조립한 세션의 회사만.
 */
export function createAppUserClient(session: Pick<AppSession, "organization">, accessToken: string): SupabaseClient<Database> {
  const { anonKey, url } = getPublicSupabaseEnv();
  const organizationId = sessionOrganizationId(session);
  return createClient<Database>(url, anonKey, {
    accessToken: async () => accessToken,
    ...(organizationId ? { global: { headers: { [SELECTED_ORGANIZATION_HEADER]: organizationId } } } : {}),
  });
}

/** 이 토큰의 세션 하나만 닫는다(다른 기기 · 다른 세션은 그대로). `gone` = 이미 닫혔거나 만료된 토큰. */
export async function closeTokenSession(accessToken: string): Promise<"closed" | "gone" | "error"> {
  try {
    const { error } = await createAppAuthClient().auth.admin.signOut(accessToken, "local");
    if (!error) return "closed";
    const { status, name, code } = error as { status?: number; name?: string; code?: string };
    // 이미 닫힌 세션: auth-js 가 `session_not_found` 를 AuthSessionMissingError(status 400)로 바꿔 준다. 다른 400 은 닫힌 것이 아니다.
    if (name === "AuthSessionMissingError" || code === "session_not_found") return "gone";
    if (status === 401 || status === 403 || status === 404) return "gone";
    console.error("[app-api] session close failed", { status: status ?? null });
    return "error";
  } catch (error) {
    console.error("[app-api] session close failed", { name: error instanceof Error ? error.name : "unknown" });
    return "error";
  }
}
