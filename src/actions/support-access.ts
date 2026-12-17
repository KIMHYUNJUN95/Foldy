"use server";

/**
 * Foldy 지원 접근 승인 · 거절 · 닫기(0-G G5, 17e §6-4) — PC 설정 탭 · 모바일 화면이 같이 부르는 공용 액션(CLAUDE.md `src/actions`).
 * 문은 두 겹: ① 여기서 어드민 단계인지(매니저 · 스태프 · 운영자 · 지원 보기 세션은 `forbidden`) ② 로그인한 사용자 클라이언트로
 * `decide_platform_access` / `revoke_platform_access` 를 불러 DB 가 `is_organization_owner` 를 다시 본다(서비스 키 아님 — 행위자는 `auth.uid()`).
 * 지원 보기(읽기 전용) 세션은 미들웨어가 쓰기를 먼저 막는다. redirect 없이 오류 코드만 돌려준다.
 */

import { revalidatePath } from "next/cache";

import { getAdminSessionForApi } from "@/lib/admin-session";
import { sessionOrganizationId } from "@/lib/org-scope/organization-id";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { canManageSupportAccess, SUPPORT_ACCESS_NOTE_MAX } from "@/lib/support-access";

export type SupportAccessActionError = "unauthenticated" | "forbidden" | "invalid" | "stale" | "expired" | "failed";
export type SupportAccessActionResult = { ok: true } | { ok: false; error: SupportAccessActionError };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** DB 오류 → 코드. 42501 = 어드민 아님, 22023 = 이미 처리됨(요청 상태가 아님 — 202612270101 `request is not pending`), PA410 = 답 없이 시간이 지나 닫힘(202701150101). */
function dbError(error: { code?: string }): SupportAccessActionError {
  if (error.code === "42501") return "forbidden";
  if (error.code === "22023") return "stale";
  if (error.code === "PA410") return "expired";
  return "failed";
}

async function gate() {
  const auth = await getAdminSessionForApi();
  if (!auth.ok) return { ok: false as const, error: auth.status === 401 ? ("unauthenticated" as const) : ("forbidden" as const) };
  if (!canManageSupportAccess(auth.session)) return { ok: false as const, error: "forbidden" as const };
  const organizationId = sessionOrganizationId(auth.session);
  if (!organizationId) return { ok: false as const, error: "forbidden" as const };
  return { ok: true as const, organizationId };
}

function refresh() {
  revalidatePath("/admin");
  revalidatePath("/admin/settings/support-access");
  revalidatePath("/mobile");
  revalidatePath("/mobile/settings/integrations");
  revalidatePath("/mobile/settings/integrations/support-access");
}

/** 승인(`approve = true`) · 거절. 거절 이유는 선택(500자) — 승인에는 쓰지 않는다. */
export async function decideSupportAccess(grantId: string, approve: boolean, note?: string | null): Promise<SupportAccessActionResult> {
  const door = await gate();
  if (!door.ok) return door;
  if (typeof grantId !== "string" || !UUID_RE.test(grantId) || typeof approve !== "boolean") return { ok: false, error: "invalid" };
  const trimmed = typeof note === "string" ? note.trim() : "";
  if (trimmed.length > SUPPORT_ACCESS_NOTE_MAX) return { ok: false, error: "invalid" };
  try {
    const supabase = await getSupabaseServerClient({ organizationId: door.organizationId });
    const { error } = await supabase.rpc("decide_platform_access", {
      grant_id: grantId,
      approve,
      p_note: !approve && trimmed !== "" ? trimmed : null,
    });
    if (error) {
      console.error("[support-access] decide failed", error.code);
      return { ok: false, error: dbError(error) };
    }
  } catch (error) {
    console.error("[support-access] decide threw", error instanceof Error ? error.name : typeof error);
    return { ok: false, error: "failed" };
  }
  refresh();
  return { ok: true };
}

/** 열린 접근 지금 닫기 — 확인창 없이 바로(화면이 토스트로 알림). */
export async function closeSupportAccess(grantId: string): Promise<SupportAccessActionResult> {
  const door = await gate();
  if (!door.ok) return door;
  if (typeof grantId !== "string" || !UUID_RE.test(grantId)) return { ok: false, error: "invalid" };
  try {
    const supabase = await getSupabaseServerClient({ organizationId: door.organizationId });
    const { error } = await supabase.rpc("revoke_platform_access", { grant_id: grantId });
    if (error) {
      console.error("[support-access] revoke failed", error.code);
      return { ok: false, error: dbError(error) };
    }
  } catch (error) {
    console.error("[support-access] revoke threw", error instanceof Error ? error.name : typeof error);
    return { ok: false, error: "failed" };
  }
  refresh();
  return { ok: true };
}
