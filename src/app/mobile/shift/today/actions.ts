"use server";

import { revalidatePath } from "next/cache";
import { canUseMyRooms, startMyRoomFor } from "@/lib/cleaning-my-rooms";
import { closeStaleSessionCore, completeSessionCore, reopenSessionCore, type SessionOpResult } from "@/lib/cleaning-session-ops";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";

/**
 * 오늘 내 방 — 그 자리에서 청소 시작 · 끝내기 · 끝내기 되돌리기(2026-10-28, 시안 2riUcpk…).
 * 예전엔 「501 청소 시작」이 청소 화면으로 넘어가 방을 다시 골라야 했다. 이제 결과를 돌려주고 화면은 그대로 둔다.
 * 검사 · 저장은 청소 화면과 같은 `cleaning-session-ops`, 시작 전 확인은 `cleaning-my-rooms`(직원 앱 API 와 같은 함수 —
 * planning/23a §7-25). 여기는 세션 · 쿠키 클라이언트 · 화면 캐시만 맡는다. docs/product/37-cleaning-shift-assignment.md 「4-3」
 */

const PATHS = ["/mobile/shift/today", "/mobile/cleaning", "/admin/cleaning"];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

async function worker() {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session) || !canUseMyRooms(session)) return null;
  return session;
}

export async function startMyRoom(
  input: { roomLabel: string; date?: string },
): Promise<SessionOpResult<{ sessionId: string; startedAt: string; noClockIn: boolean }>> {
  const session = await worker();
  if (!session) return { ok: false, error: "not_allowed" };
  const result = await startMyRoomFor(session, await getSupabaseServerClient(), input);
  if (result.ok) refresh();
  return result;
}

export async function finishMyRoom(input: { sessionId: string }): Promise<SessionOpResult<{ durationSeconds: number }>> {
  const session = await worker();
  if (!session) return { ok: false, error: "not_allowed" };
  const result = await completeSessionCore(session, await getSupabaseServerClient(), typeof input.sessionId === "string" ? input.sessionId : "", "");
  if (result.ok) refresh();
  return result;
}

/**
 * 지난 날 끝내지 못한 내 청소를 닫는다 — 그래야 오늘 방을 시작할 수 있다. 알바가 「청소했어요」(완료) · 「못 했어요」(취소)를
 * 고른다(2026-11-02 사용자 결정). `closeStaleSessionCore` 설명 참고.
 */
export async function closeStaleMyRoom(input: { sessionId: string; cleaned: boolean }): Promise<SessionOpResult> {
  const session = await worker();
  if (!session) return { ok: false, error: "not_allowed" };
  const result = await closeStaleSessionCore(session, await getSupabaseServerClient(), typeof input.sessionId === "string" ? input.sessionId : "", input.cleaned === true);
  if (result.ok) refresh();
  return result;
}

export async function undoFinishMyRoom(input: { sessionId: string }): Promise<SessionOpResult> {
  const session = await worker();
  if (!session) return { ok: false, error: "not_allowed" };
  const result = await reopenSessionCore(session, await getSupabaseServerClient(), typeof input.sessionId === "string" ? input.sessionId : "");
  if (result.ok) refresh();
  return result;
}
