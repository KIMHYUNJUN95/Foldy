import "server-only";

import { loadStallNotice, type StallNotice } from "@/lib/guest-messages/channel-overview-server";
import { hasOrganizationContext, type AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 목록 위 「받는 통로 멈춤」 경고 줄의 재료 — 웹 목록 페이지(`/mobile/messages` · `/admin/messages`)가 그리기 전에 읽는 것과 같은 규칙이다:
 * 메시지함을 볼 수 있어야 하고(`guest_messages.view`), 경고는 `guest_messages.manage` 에게만 준다(없으면 `stall: null` — 줄을 숨긴다).
 * 읽기 실패도 `null` 이다(경고를 지어내지 않는다 — `loadStallNotice`). 앱 API(R2-4)가 부른다.
 */
export type GuestStallNoticeResult = { ok: true; stall: StallNotice | null } | { ok: false; errorKey: "forbidden" };

export async function getGuestStallNoticeCore(session: AppSession | null): Promise<GuestStallNoticeResult> {
  if (!session || !hasOrganizationContext(session)) return { ok: false, errorKey: "forbidden" };
  if (!session.capabilities.includes("guest_messages.view")) return { ok: false, errorKey: "forbidden" };
  if (!session.capabilities.includes("guest_messages.manage")) return { ok: true, stall: null };
  return { ok: true, stall: await loadStallNotice(getSupabaseServiceClient(), session.organization.id) };
}
