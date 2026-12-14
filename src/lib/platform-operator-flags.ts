import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 「개발자」 표시(0-J J-D7)용 — 주어진 사람들 중 활성 플랫폼 운영자(platform_admins.is_active)의 user_id 모음.
 * service role 클라이언트로 user_id 목록만 읽는다(platform_admins RLS 는 열지 않는다 · 화면엔 boolean 만 내린다).
 * 읽기 실패 · 예외면 빈 모음 — 단계 이름으로 보이는 쪽(닫힘). 권한 판정에는 쓰지 않는다(표시 전용).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readActiveOperatorIds(client: SupabaseClient<any, any, any>, userIds: readonly string[]): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter(Boolean))];
  if (ids.length === 0) return new Set();
  try {
    const { data, error } = await client.from("platform_admins").select("user_id").in("user_id", ids).eq("is_active", true);
    if (error || !data) return new Set();
    return new Set((data as { user_id: string }[]).map((row) => row.user_id));
  } catch {
    return new Set();
  }
}
