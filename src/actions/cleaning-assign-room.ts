"use server";

import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { assigner, guardAssignAction, type AssignFail, type AssignOk } from "@/actions/cleaning-assign-guards";
import { assignToRoomCore, unassignFromRoomCore, type AssignRoomInput } from "@/lib/cleaning-assign-ops";

/**
 * 방 하나에 사람 넣기 · 빼기 — PC 배정 화면과 모바일 청소 현황판이 같이 쓴다(2026-10-28 · `/admin/cleaning-assign/actions.ts` 에서 옮김).
 * 권한은 `cleaning.assign` — 없으면 `forbidden` 결과(redirect 하지 않는다). 모든 쓰기는 service-role, 권한은 여기서 다시 본다.
 * 같은 사람을 같은 방에 두 번 넣는 것은 DB 유일 제약이 막고 `conflict` 를 돌려준다.
 * 본체는 `src/lib/cleaning-assign-ops.ts` — 앱 API 도 같은 함수를 부른다. 여기는 쿠키 세션 · 권한 확인과 오류 감싸기만 한다(23a §7-27).
 * docs/product/37-cleaning-shift-assignment.md 「4-2-f」 · 07-cleaning-workflow.md 「모바일 청소 현황판」
 */

export async function assignToRoom(input: { date: string; roomKey: string; userId: string }): Promise<AssignOk | AssignFail> {
  return guardAssignAction("assignToRoom", () => assignToRoomBody(input));
}

async function assignToRoomBody(input: AssignRoomInput): Promise<AssignOk | AssignFail> {
  const session = await assigner();
  if (!session) return { ok: false, reason: "forbidden" };
  return assignToRoomCore(session, getSupabaseServiceClient(), input);
}

export async function unassignFromRoom(input: { date: string; roomKey: string; userId: string }): Promise<AssignOk | AssignFail> {
  return guardAssignAction("unassignFromRoom", () => unassignFromRoomBody(input));
}

async function unassignFromRoomBody(input: AssignRoomInput): Promise<AssignOk | AssignFail> {
  const session = await assigner();
  if (!session) return { ok: false, reason: "forbidden" };
  return unassignFromRoomCore(session, getSupabaseServiceClient(), input);
}
