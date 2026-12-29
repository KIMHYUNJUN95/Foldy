import "server-only";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 휴게 시작 · 끝의 본체 — 웹 액션(`startBreak` · `endBreak`)과 앱 API(`POST /api/app/v1/attendance/breaks`)가 같이 부른다.
 * GPS/QR 근태 액션이 아니므로 `attendance_attempt_logs` 행이 없다. `attendance_breaks` 행이 곧 기록이다.
 * `basis`(앱만) = 화면이 보던 근무와 휴게 수. 웹은 보내지 않고, 판정도 읽는 것도 그대로다. 화면 갱신(`revalidatePath`)은 웹 액션의 일이다.
 */

export type BreakActionResult =
  | { ok: true }
  | { ok: false; reason: "no_session" | "already_on_break" | "no_open_break" | "error" };

/** 앱이 본 상태 — 열린 근무의 id 와 그 근무의 휴게 수(지금 휴게 포함, `GET /attendance` 의 `clock.breakCount`). */
export type AttendanceBreakBasis = { sessionId: string; breakCount: number };
/** 앱이 본 상태와 다를 때만 나오는 답. `already_recorded` = 보낸 일이 이미 돼 있다. 웹에는 없다. */
export type BreakBasisFailure = { ok: false; reason: "state_changed" | "already_recorded" };

/** 누가 — 부르는 쪽이 서버 세션에서만 만든다. */
export type AttendanceBreakActor = { organizationId: string; userId: string };

/**
 * 조직 안에서 호출자의 열린 세션(status = 'open') id 하나를 찾는다. 없으면 `no_session`, 못 읽으면 `error`.
 * 지난 운영일의 열린 근무(퇴근 미기록)는 없는 것으로 본다 — 거기에 휴게를 붙이면 안 된다(`isStaleOpenSession`).
 */
async function getOpenSessionId(
  service: ReturnType<typeof getSupabaseServiceClient>,
  userId: string,
  organizationId: string,
): Promise<{ ok: true; id: string } | { ok: false; reason: "no_session" | "error" }> {
  const res = await service
    .from("attendance_sessions")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "open")
    .eq("operating_date", await attendanceOperatingDate(organizationId))
    .maybeSingle();
  if (res.error) {
    console.error("[attendance] break session read failed:", res.error.message);
    return { ok: false, reason: "error" };
  }
  const row = res.data as { id: string } | null;
  return row ? { ok: true, id: row.id } : { ok: false, reason: "no_session" };
}

/** 휴게 한 번에 한 줄 — 더 읽지 않고 응답 뒤에 넣는다. */
async function logBreak(
  organizationId: string,
  userId: string,
  action: "attendance_break_start" | "attendance_break_end",
  sessionId: string,
) {
  await logActivityAfterResponse({
    organizationId,
    actorUserId: userId,
    feature: "attendance",
    action,
    targetType: "attendance_session",
    targetId: sessionId,
  });
}

/**
 * 앱이 본 휴게 수와 지금을 견준다. null 이면 평소 판정을 이어 간다. 휴게 수는 시작할 때만 하나 늘어난다:
 *  - 시작: 같으면 그대로, 하나 늘었고 열려 있으면 내가 보낸 시작이 이미 기록된 것.
 *  - 끝: 같은데 열린 휴게가 없으면 그 휴게가 이미 끝난 것.
 *  - 그 밖은 화면이 옛것이다 — 늦게 온 시작이 새 휴게를 열거나 늦은 끝이 새 휴게를 닫지 않게 저장하지 않는다.
 */
async function checkBreakBasis(
  service: ReturnType<typeof getSupabaseServiceClient>,
  organizationId: string,
  sessionId: string,
  action: "start" | "end",
  basis: AttendanceBreakBasis | undefined,
): Promise<BreakBasisFailure | { ok: false; reason: "error" } | null> {
  if (!basis) return null;
  if (basis.sessionId !== sessionId) return { ok: false, reason: "state_changed" };
  const { data, error } = await service
    .from("attendance_breaks")
    .select("ended_at")
    .eq("organization_id", organizationId)
    .eq("session_id", sessionId);
  if (error) {
    console.error("[attendance] break basis read failed:", error.message);
    return { ok: false, reason: "error" };
  }
  const added = data.length - basis.breakCount;
  const onBreak = data.some((row) => !row.ended_at);
  if (action === "start" && added === 1 && onBreak) return { ok: false, reason: "already_recorded" };
  if (action === "end" && added === 0 && !onBreak && data.length > 0) return { ok: false, reason: "already_recorded" };
  return added === 0 ? null : { ok: false, reason: "state_changed" };
}

/** 열린 세션에서 휴게를 시작한다. 열린 세션이 없거나 이미 휴게 중이면 실패한다. */
export async function startAttendanceBreak(actor: AttendanceBreakActor, basis: AttendanceBreakBasis): Promise<BreakActionResult | BreakBasisFailure>;
export async function startAttendanceBreak(actor: AttendanceBreakActor): Promise<BreakActionResult>;
export async function startAttendanceBreak(
  { organizationId, userId }: AttendanceBreakActor,
  basis?: AttendanceBreakBasis,
): Promise<BreakActionResult | BreakBasisFailure> {
  const service = getSupabaseServiceClient();

  const openSession = await getOpenSessionId(service, userId, organizationId);
  if (!openSession.ok) return openSession;
  const sessionId = openSession.id;
  const conflict = () => checkBreakBasis(service, organizationId, sessionId, "start", basis);

  const openBreakRes = await service
    .from("attendance_breaks")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("session_id", sessionId)
    .is("ended_at", null)
    .maybeSingle();
  if (openBreakRes.error) {
    console.error("[attendance] startBreak read failed:", openBreakRes.error.message);
    return { ok: false, reason: "error" };
  }
  // 앱이 본 휴게 수 확인은 저장 바로 앞에서.
  const before = await conflict();
  if (before) return before;
  if (openBreakRes.data) return { ok: false, reason: "already_on_break" };

  const ins = await (async () => {
    try {
      return await service.from("attendance_breaks").insert({
        organization_id: organizationId,
        session_id: sessionId,
        started_at: new Date().toISOString(),
      });
    } catch {
      return null;
    }
  })();
  if (!ins) return { ok: false, reason: "error" };
  if (ins.error) {
    if ((ins.error as { code?: string }).code === "23505") {
      // 동시에 들어온 시작 — 열린 휴게는 근무당 하나(유일 색인).
      return (await conflict()) ?? { ok: false, reason: "already_on_break" };
    }
    return { ok: false, reason: "error" };
  }

  await logBreak(organizationId, userId, "attendance_break_start", sessionId);
  return { ok: true };
}

/** 진행 중인 휴게를 끝낸다. 열린 세션이 없거나 열린 휴게가 없으면 실패한다. */
export async function endAttendanceBreak(actor: AttendanceBreakActor, basis: AttendanceBreakBasis): Promise<BreakActionResult | BreakBasisFailure>;
export async function endAttendanceBreak(actor: AttendanceBreakActor): Promise<BreakActionResult>;
export async function endAttendanceBreak(
  { organizationId, userId }: AttendanceBreakActor,
  basis?: AttendanceBreakBasis,
): Promise<BreakActionResult | BreakBasisFailure> {
  const service = getSupabaseServiceClient();

  const openSession = await getOpenSessionId(service, userId, organizationId);
  if (!openSession.ok) return openSession;
  const sessionId = openSession.id;
  const conflict = () => checkBreakBasis(service, organizationId, sessionId, "end", basis);

  const openBreakRes = await service
    .from("attendance_breaks")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("session_id", sessionId)
    .is("ended_at", null)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // 읽기 실패를 「열린 휴게 없음」으로 말하지 않는다 — 사용자는 휴게가 이미 끝났다고 오해한다.
  if (openBreakRes.error) {
    console.error("[attendance] endBreak read failed:", openBreakRes.error.message);
    return { ok: false, reason: "error" };
  }
  const openBreak = openBreakRes.data as { id: string } | null;
  // 닫을 휴게를 정한 **뒤에** 센다 — 수가 그대로면 그 휴게가 앱이 본 휴게이고, 아래 저장은 그 id 만 닫는다(새 휴게를 닫을 틈이 없다).
  const before = await conflict();
  if (before) return before;
  if (!openBreak) return { ok: false, reason: "no_open_break" };

  const upd = await service
    .from("attendance_breaks")
    .update({ ended_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", openBreak.id)
    .is("ended_at", null)
    .select("id");
  if (upd.error) {
    console.error("[attendance] endBreak update failed:", upd.error.message);
    return { ok: false, reason: "error" };
  }
  // 그 사이 다른 기기에서 먼저 끝냈다면 바뀐 줄이 없다 — 성공으로 돌려보내지 않는다.
  if ((upd.data ?? []).length === 0) {
    const after = await conflict();
    if (after) return after;
  }
  if ((upd.data ?? []).length === 0) return { ok: false, reason: "no_open_break" };

  await logBreak(organizationId, userId, "attendance_break_end", sessionId);
  return { ok: true };
}
