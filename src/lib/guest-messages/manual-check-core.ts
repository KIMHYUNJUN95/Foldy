import "server-only";

/**
 * 손님 메시지 「받는 통로」 확인 — PC 설정 탭 · PC/모바일 목록 위 「받는 통로 멈춤」 줄이 같이 쓴다(공용 액션, 문서 CLAUDE.md `src/actions`).
 * docs/product/47-guest-messaging.md §6-2
 *
 * - 권한: `guest_messages.manage` 만(아니면 redirect 없이 `forbidden`). 조직은 세션에서.
 * - `checkGuestMessagesNow()`: 보정 조회 **한 번**(계정 한 번 읽기). 크레딧 · 쿨다운 · 멈춤 판단은 보정 조회가 그대로 한다.
 *   누르기 간격 1분 — 마지막으로 누른 시각을 `settings.lastManualCheckAt` 에 남긴다(조회가 실패해도 남아 연타로 크레딧이 나가지 않게).
 *   확인 + 기록은 DB 함수 `guest_message_claim_manual_check` 한 번(줄 잠금) — 동시에 눌러도 조회는 한 번.
 *
 * R2-4 — 몸통. 웹 서버 액션(`src/actions/guest-messages-settings.ts`)과 직원 앱 API(`/api/app/v1/guest-messages/*`)가 같이 부른다(planning/23a §5).
 * 세션을 어디서 얻는지(쿠키 · Bearer 토큰)만 부르는 쪽이 다르다 — 권한 · 부작용은 여기 한 벌.
 */

import { revalidatePath } from "next/cache";
import { type ReconcileSkip, type ReconcileStop } from "@/lib/guest-messages/reconcile";
import { reconcileGuestMessagesByTarget } from "@/lib/guest-messages/reconcile-targets";
import { RECONCILE_NOW_INTERVAL_MS } from "@/lib/guest-messages/settings-model";
import { userCreditActor, withBeds24CreditScope } from "@/lib/beds24/credit-ledger";
import type { Beds24CreditActor } from "@/lib/beds24/credit-usage-types";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { logGuestFailure } from "@/lib/guest-messages/safe-log";

export type CheckNowErrorKey = "forbidden" | "too_soon" | "failed";

export type CheckNowResult =
  | { ok: true; pages: number; fetched: number; added: number; skipped: ReconcileSkip | null; stoppedEarly: ReconcileStop | null }
  | { ok: false; errorKey: CheckNowErrorKey };

function manageGate(session: AppSession | null):
  { ok: true; organizationId: string; actor: Beds24CreditActor } | { ok: false; errorKey: "forbidden" } {
  if (!session || !hasOrganizationContext(session)) return { ok: false, errorKey: "forbidden" };
  if (!session.capabilities.includes("guest_messages.manage")) return { ok: false, errorKey: "forbidden" };
  return { ok: true, organizationId: session.organization.id, actor: userCreditActor(session.user) };
}

export async function checkGuestMessagesNowCore(session: AppSession | null): Promise<CheckNowResult> {
  const access = manageGate(session);
  if (!access.ok) return access;
  const db = getSupabaseServiceClient();
  const now = new Date();
  try {
    // 확인 + 기록을 DB 함수 한 번에(줄 잠금) — 두 사람이 동시에 눌러도 한 번만 조회한다.
    const claimed = await db.rpc("guest_message_claim_manual_check", {
      p_organization_id: access.organizationId,
      p_now: now.toISOString(),
      p_interval_seconds: Math.round(RECONCILE_NOW_INTERVAL_MS / 1000),
    });
    if (claimed.error) throw new Error(`claim failed: ${claimed.error.code ?? "unknown"}`);
    if (claimed.data !== true) return { ok: false, errorKey: "too_soon" };

    const { result } = await withBeds24CreditScope({ actor: access.actor, organizationId: access.organizationId }, () =>
      reconcileGuestMessagesByTarget([access.organizationId], { supabase: db, trigger: "manual" }),
    );
    const counts = result.organizations[access.organizationId] ?? { inserted: 0, merged: 0 };
    revalidatePath("/admin/messages");
    revalidatePath("/mobile/messages");
    return {
      ok: true,
      pages: result.pages,
      fetched: result.fetched,
      added: counts.inserted,
      skipped: result.skipped,
      stoppedEarly: result.stoppedEarly,
    };
  } catch (error) {
    logGuestFailure("[guest-messages] check now failed", error);
    return { ok: false, errorKey: "failed" };
  }
}
