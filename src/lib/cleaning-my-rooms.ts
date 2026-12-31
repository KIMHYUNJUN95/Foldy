import "server-only";

import { loadDutyRoomCodes } from "@/lib/ai/access-codes-server";
import { getTodayWorkState } from "@/lib/attendance-sessions";
import { getOrgBuildingCatalog, getSessionBuildingNames } from "@/lib/buildings/catalog";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { loadAssignments, loadTodayRooms, type TodayRoom } from "@/lib/cleaning-assign/data";
import { shouldOfferStart } from "@/lib/cleaning-assign/room-key";
import { loadAssignDayRooms, loadStayKeysOrEmpty } from "@/lib/cleaning-assign/rooms";
import { holdSkipReason, todaySkipReason, todayTaskKey, type TodaySkipReason, type TodayTaskKey } from "@/lib/cleaning-assign/task-kind";
import { startSessionCore, type CleaningUserClient, type SessionOpError, type SessionOpResult } from "@/lib/cleaning-session-ops";
import type { Locale } from "@/lib/i18n";
import { loadPropertyMapMeta } from "@/lib/property-operation-info";
import { buildSessionRoomLabel, localizePropertyName, localizeRoomPlaceLabel, physicalRoomKeyOfSessionLabel } from "@/lib/room-label-normalization";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 「오늘 내 방」의 **읽기 조립과 시작 전 확인** — 웹 페이지(`/mobile/shift/today`) · 웹 액션(`startMyRoom`) · 직원 앱 API
 * (`/api/app/v1/cleaning/my-rooms*`)가 이 파일 하나를 부른다(2026-12-31, planning/23a §7-25).
 *
 * 전에는 조립이 페이지 안에, 확인이 "use server" 액션 안에 있어 앱 API 가 같은 규칙을 쓰려면 한 벌 더 써야 했다.
 * 규칙은 그대로 옮겼다 — 고친 것은 「어디에 있나」뿐이다. 화면 캐시(`revalidatePath`) · 화면 이동은 부르는 쪽이 한다.
 * docs/product/37-cleaning-shift-assignment.md 「4-3」
 */

/** 오늘 그 방의 청소 기록(진행 중이거나 끝남) — 그 자리에서 끝내기 · 타이머 · 되돌리기용(2026-10-28). */
export type TodayRoomSession = {
  id: string;
  status: "in_progress" | "completed";
  startedAt: string;
  completedAt: string | null;
  durationSeconds: number | null;
  /** 내가 시작한 기록인가 — 같이 하는 사람이 시작했으면 끝내기는 그 사람이 한다. */
  mine: boolean;
};

/** 지난 날 시작하고 끝내지 않은 내 청소(2026-11-02) — 남아 있으면 오늘 방을 시작할 수 없어 맨 위에 띄운다. */
export type StaleSession = { id: string; roomName: string; cleaningDate: string; startedAt: string };

/** 화면 한 줄 — 방 + 내 눈 기준 상태 · 기록 · 건물 표시 이름 · 지도. `doorCode` 는 웹 화면만 채운다(앱은 따로 읽는다). */
export type MyRoom = TodayRoom & {
  buildingLabel: string;
  doorCode: string | null;
  mapsUrl: string | null;
  session: TodayRoomSession | null;
  skipReason: TodaySkipReason | null;
};

export type MyRoomsToday = {
  today: string;
  data: Omit<Awaited<ReturnType<typeof loadTodayRooms>>, "rooms"> & { rooms: MyRoom[] };
  stale: StaleSession | null;
  /**
   * 읽기 실패 — 「없음」과 다르다. 웹 화면은 지금처럼 빈 값으로 그리고(로그만), 앱 API 는 그 구역을 `error` 로 보낸다.
   * `sessions` 가 실패하면 방의 상태 · 기록을 믿을 수 없다(시작한 방이 「대기」로 보인다).
   */
  failed: { sessions: boolean; stale: boolean };
};

/** 이 사람이 「오늘 내 방」을 쓰는가 — 웹 액션 · 페이지 · 앱 API 가 같은 조건. */
export function canUseMyRooms(session: AppSession): boolean {
  return session.capabilities.includes("cleaning.work");
}

/**
 * 오늘 내 방 읽기. `withDoorCodes` 는 웹 화면만 켠다 — 앱은 방 하나씩 `loadMyRoomDoorCode` 로 따로 읽는다.
 * 방 목록(`loadTodayRooms`)을 못 읽으면 던진다 — 부르는 쪽이 화면 오류 · `error` 구역으로 바꾼다.
 */
export async function loadMyRoomsToday(
  session: AppSession,
  locale: Locale,
  /** `client` = 본인 권한 클라이언트(지도 링크 읽기용) — 앱 API 는 쿠키가 없어 토큰 클라이언트를 넘긴다. 없으면 웹 쿠키 클라이언트. */
  options: { withDoorCodes: boolean; client?: CleaningUserClient },
): Promise<MyRoomsToday> {
  const today = getCleaningOperatingDateKey();
  const service = getSupabaseServiceClient();
  const org = session.organization.id;
  const [data, sessionsResult, staleResult] = await Promise.all([
    loadTodayRooms(service, org, session.user.id, today),
    // 오늘 그 방의 청소 기록 — 그 자리에서 끝내기 · 타이머 · 되돌리기에 세션 id · 시작 시각이 필요하다(2026-10-28).
    service
      .from("cleaning_sessions")
      .select("id, room_label, status, started_at, completed_at, duration_seconds, staff_user_id")
      .eq("organization_id", org)
      .eq("cleaning_date", today)
      .in("status", ["in_progress", "completed"])
      // 관리자 「처리 끝」이 남기는 완료 기록(`closed_without_cleaning`)은 청소가 아니다 — 넣으면 그 방이 「끝남」으로 보이고
      // 청소 중이던 사람의 기록을 가려 「끝내기」가 사라진다(2026-11-02 리뷰). 처리 끝은 `resolvedHold` 로 따로 보인다.
      .eq("closed_without_cleaning", false)
      .order("started_at", { ascending: false }),
    // 지난 날 시작하고 끝내지 않은 **내** 청소(2026-11-02 점검 수정) — 진행 중은 한 사람 하나라 남아 있으면 오늘 방을
    // 하나도 시작하지 못한다. 위 조회는 오늘 날짜만 봐서 이 기록이 화면에 안 보였다 → 맨 위에 띄우고 닫게 한다.
    service
      .from("cleaning_sessions")
      .select("id, room_label, cleaning_date, started_at")
      .eq("organization_id", org)
      .eq("staff_user_id", session.user.id)
      .eq("status", "in_progress")
      .lt("cleaning_date", today)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);
  // 실패하면 카드가 안 뜨고 시작은 「다른 방 청소 중」으로만 막힌다 — 서버 기록을 남기고, 실패했다는 사실을 돌려준다.
  if (sessionsResult.error) console.error("[shift-today] sessions read failed", { code: sessionsResult.error.code });
  if (staleResult.error) console.error("[shift-today] stale session read failed", { code: staleResult.error.code });

  const buildingLabels = await getSessionBuildingNames(session, locale);
  const stale = staleResult.data
    ? {
        id: staleResult.data.id,
        roomName: localizeRoomPlaceLabel(staleResult.data.room_label, buildingLabels),
        cleaningDate: staleResult.data.cleaning_date,
        startedAt: staleResult.data.started_at,
      }
    : null;
  // 방마다 내 기록 · 다른 사람 기록(사람마다 가장 최근 것)을 따로 모은다 — 2인 방은 각자 기록(2026-11-02 점검 C1).
  const sessionsByRoom = new Map<string, { mine: TodayRoomSession | null; others: Map<string, TodayRoomSession> }>();
  for (const row of sessionsResult.data ?? []) {
    // 이름표 규칙이 없는 새 건물은 물리 방 키가 없다 — 그때는 청소 기록 이름 그대로 키로 쓴다(시작 전 확인과 같은 맞추기).
    const key = physicalRoomKeyOfSessionLabel(row.room_label) ?? row.room_label;
    const entry = sessionsByRoom.get(key) ?? { mine: null, others: new Map<string, TodayRoomSession>() };
    sessionsByRoom.set(key, entry);
    const mine = row.staff_user_id === session.user.id;
    const value: TodayRoomSession = {
      id: row.id,
      status: row.status === "completed" ? "completed" : "in_progress",
      startedAt: row.started_at,
      completedAt: row.completed_at,
      durationSeconds: row.duration_seconds,
      mine,
    };
    if (mine) entry.mine = entry.mine ?? value;
    else if (!entry.others.has(row.staff_user_id)) entry.others.set(row.staff_user_id, value);
  }
  // 지도 링크 — 회사 건물 카탈로그 + 저장된 운영 정보(0-D ②). 읽기 실패면 비운다.
  // 방 출입 번호 — 저장소(Vault)에서 오늘 내 배정 방만 한 번에(이유 staff_duty, DB 가 배정을 다시 확인 · 기록). 지원 보기는 꺼내지 않는다.
  // 못 꺼내면 번호 없이 화면은 그대로, 실패는 로그로 남긴다(51a §10-9).
  const [propertyMeta, doorCodes] = await Promise.all([
    loadPropertyMapMeta(session, options.client),
    options.withDoorCodes && !session.supportMode ? loadMyDoorCodes(org, session.user.id, today) : Promise.resolve(new Map<string, string>()),
  ]);
  const metaByName = new Map(propertyMeta.items.map((item) => [item.canonicalName, item]));
  const rooms = data.rooms.map((room): MyRoom => {
    const meta = metaByName.get(room.propertyName) ?? null;
    const entry = sessionsByRoom.get(room.roomKey) ?? sessionsByRoom.get(room.sessionRoomLabel) ?? null;
    const others = entry ? [...entry.others.values()] : [];
    // 내 기록이 있으면 그것. 없으면 화면 규칙 하나(`shouldOfferStart` — 청소 화면과 같음): 그 방 다른 기록이 **같이 배정된 사람 것뿐이면**
    // (2인 방) 나는 아직 「대기」 — 내 자리는 내 몫이다. 배정 안 된 사람이 해 둔 방은 그 기록으로 보여 준다(「끝남」 · 청소 중) — 이미
    // 누가 치운 방을 다시 청소하지 않게(서버는 막지 않는다). 처리 끝 기록은 위 조회에서 빠지고 `resolvedHold` 로 따로 보인다.
    const assigneeIds = new Set([session.user.id, ...room.mates.map((mate) => mate.userId)]);
    const records = [
      ...(entry?.mine ? [{ staffId: session.user.id, status: entry.mine.status, closed: false }] : []),
      ...[...(entry?.others ?? new Map<string, TodayRoomSession>())].map(([staffId, record]) => ({ staffId, status: record.status, closed: false })),
    ];
    const mySlot = !entry?.mine && others.length > 0 && shouldOfferStart(records, session.user.id, assigneeIds);
    // 남 기록을 보일 때는 청소 중인 것을 먼저(끝난 사람 · 청소 중인 사람이 같이 있으면 방은 아직 청소 중).
    const shown = others.find((record) => record.status === "in_progress") ?? others[0] ?? null;
    const roomSession = entry?.mine ?? (mySlot ? null : shown);
    // 상태는 **내 눈 기준**: 내 기록 → 그 상태, 내 자리 남음 → 「대기」(처리 끝 방은 방 상태), 남 기록을 보이면 → 그 기록 상태,
    // 기록 없음 → 방 상태(목록에서 빠진 방 · 처리 끝 방 포함). 방 상태(`room.status`)는 방 전체 기준(「1/2 끝남」은 청소 중)이라
    // 내 줄에는 쓰지 않는다.
    const fromSession = roomSession ? (roomSession.status === "completed" ? ("done" as const) : ("progress" as const)) : ("pending" as const);
    let status = room.status;
    if (entry?.mine) status = fromSession;
    else if (mySlot) status = room.resolvedHold ? room.status : "pending";
    else if (roomSession) status = fromSession;
    const mates = room.mates.map((mate) => {
      const record = entry?.others.get(mate.userId);
      return { ...mate, state: record ? (record.status === "completed" ? ("done" as const) : ("progress" as const)) : null };
    });
    return {
      ...room,
      mates,
      status,
      // 오늘 청소 안 하는 이유 — 시작 전 확인(`checkMyRoomStart`)과 같은 규칙(`todaySkipReason`).
      skipReason: todaySkipReason({ ...room, status, hasSession: roomSession !== null }),
      buildingLabel: localizePropertyName(room.propertyName, buildingLabels),
      doorCode: doorCodes.get(room.roomKey) ?? null,
      mapsUrl: meta?.googleMapsUrl ?? null,
      session: roomSession,
    };
  });
  return { today, data: { ...data, rooms }, stale, failed: { sessions: Boolean(sessionsResult.error), stale: Boolean(staleResult.error) } };
}

async function loadMyDoorCodes(organizationId: string, userId: string, today: string): Promise<Map<string, string>> {
  try {
    const service = getSupabaseServiceClient();
    const [assignments, catalog] = await Promise.all([loadAssignments(service, organizationId, today, today, userId), getOrgBuildingCatalog(organizationId)]);
    const idByName = new Map(catalog.list.map((building) => [building.canonicalName, building.id]));
    return await loadDutyRoomCodes(service, organizationId, userId, assignments, (name) => idByName.get(name) ?? null);
  } catch (error) {
    console.error("[shift-today] door codes unavailable", error instanceof Error ? error.message : "unknown");
    return new Map();
  }
}

export type MyRoomDoorCode =
  | { kind: "ok"; doorCode: string }
  /** 내 방은 맞는데 저장된 번호가 없다. */
  | { kind: "none" }
  /** 지금은 오늘 내 배정 방이 아니다(배정이 바뀜 · 날짜가 넘어감 · 남의 방). */
  | { kind: "not_assigned" }
  /** 지원 보기 — 출입 번호는 꺼내지 않는다. */
  | { kind: "support_mode" };

/**
 * 방 **하나**의 출입 번호 — 지금도 이 사람의 오늘 배정 방일 때만 꺼낸다(앱 API 용).
 * 꺼낸 기록은 웹과 같은 길(`loadDutyRoomCodes`, 이유 `staff_duty` — DB 가 배정을 다시 확인하고 읽은 기록을 남긴다)로 남는다.
 * 요청한 방 하나만 넘기므로 다른 방의 번호는 읽지도 않는다. 읽기 실패는 던진다(「번호 없음」으로 바꾸지 않는다) —
 * 값은 로그 · 오류에 싣지 않는다.
 */
export async function loadMyRoomDoorCode(session: AppSession, roomKey: string): Promise<MyRoomDoorCode> {
  if (!canUseMyRooms(session)) return { kind: "not_assigned" };
  if (session.supportMode) return { kind: "support_mode" };
  const service = getSupabaseServiceClient();
  const org = session.organization.id;
  const today = getCleaningOperatingDateKey();
  const [assignments, catalog] = await Promise.all([loadAssignments(service, org, today, today, session.user.id), getOrgBuildingCatalog(org)]);
  const mine = assignments.find((row) => row.roomKey === roomKey);
  if (!mine) return { kind: "not_assigned" };
  const idByName = new Map(catalog.list.map((building) => [building.canonicalName, building.id]));
  // 건물 목록 읽기가 실패하면 빈 목록이 온다 — 내 배정 방의 건물을 못 찾은 것을 「번호 없음」으로 답하지 않는다.
  if (!idByName.has(mine.propertyName)) throw new Error("door_code_building_unresolved");
  const codes = await loadDutyRoomCodes(service, org, session.user.id, [mine], (name) => idByName.get(name) ?? null);
  const doorCode = codes.get(mine.roomKey);
  return doorCode ? { kind: "ok", doorCode } : { kind: "none" };
}

export type MyRoomStartInput = { roomLabel: string; date?: string };

export type MyRoomStartCheck =
  | { ok: true; roomLabel: string; taskKey: TodayTaskKey; today: string; noClockIn: boolean }
  | { ok: false; error: SessionOpError };

/**
 * 시작 전 확인 — 오늘 청소 목록에 아직 있는 방인지 · 내 배정인지 · 미룬 방이 아닌지 · 청소 종류는 서버가 다시 본다(2026-11-02 점검 B).
 * 화면이 낡았어도 예약이 취소 · 변경돼 목록에서 빠진 방, 남의 방, 관리자가 미룬 방은 시작하지 않는다.
 * 종류는 예약으로 정한다(클라이언트 값을 받지 않는다). 출근 기록 확인도 같이 읽는다.
 */
export async function checkMyRoomStart(session: AppSession, input: MyRoomStartInput): Promise<MyRoomStartCheck> {
  if (!canUseMyRooms(session)) return { ok: false, error: "not_allowed" };
  const roomLabel = typeof input.roomLabel === "string" ? input.roomLabel.trim() : "";
  if (!roomLabel) return { ok: false, error: "invalid_selection" };
  // 이름표 규칙이 없는 새 건물은 물리 방 키가 없다 — 그때는 청소 기록 이름(「건물 방」)으로 맞춘다.
  const physical = physicalRoomKeyOfSessionLabel(roomLabel);

  const service = getSupabaseServiceClient();
  const today = getCleaningOperatingDateKey();
  // 화면을 띄워 둔 채 운영일이 넘어갔으면 「예약이 바뀌었어요」가 아니라 「날짜가 바뀌었어요」 — 화면은 새로 읽는다.
  if (typeof input.date === "string" && input.date !== today) return { ok: false, error: "day_changed" };
  const org = session.organization.id;
  const [dayRooms, stayKeys, mine, workState] = await Promise.all([
    loadAssignDayRooms(service, org, today, null).catch((error: unknown) => {
      console.error("[startMyRoom] day rooms", error);
      return null;
    }),
    // 예약(묵는 중 · 오늘 체크인)은 수기 추가 · 밀려 온 방의 종류에만 쓴다 — 못 읽으면 체크아웃 청소(화면과 같은 처리).
    loadStayKeysOrEmpty(service, org, today),
    loadAssignments(service, org, today, today, session.user.id).catch((error: unknown) => {
      console.error("[startMyRoom] assignments", error);
      return null;
    }),
    getTodayWorkState(org, session.user.id),
  ]);
  // 배정 확인은 꼭 한다(가벼운 읽기 — 실패하면 막는다).
  if (!mine) return { ok: false, error: "start_failed" };
  const assigned = mine.find(
    (row) => (physical !== null && row.roomKey === physical) || buildSessionRoomLabel(row.propertyName, row.roomLabel) === roomLabel,
  );
  if (!assigned) return { ok: false, error: "not_assigned" };
  // 하루 목록을 못 읽으면(일시 오류) 막지 않고 예전처럼 체크아웃 청소로 시작한다 — 목록 · 미룸 확인만 건너뛴다(로그는 남김).
  // 의도된 동작이다(docs/product/37 「4-3」): 배정 확인은 위에서 끝났고, 이미 처리된 방 · 미룬 방은 `startSessionCore` 가 다시 막는다.
  let taskKey: TodayTaskKey = "checkout";
  if (dayRooms) {
    const room = dayRooms.find((item) => item.roomKey === assigned.roomKey);
    if (!room) return { ok: false, error: "room_changed" };
    // 미룸 · 처리 끝 — 화면의 흐린 줄과 같은 규칙(`todaySkipReason`). 이미 시작한 기록은 `startSessionCore` 가 따로 막는다.
    const skip = holdSkipReason(room);
    if (skip === "resolved") return { ok: false, error: "room_resolved" };
    if (skip) return { ok: false, error: "room_held" };
    taskKey = todayTaskKey(room, stayKeys);
  }
  // 오늘 출근 기록이 없으면 「출근 기록이 아직 없어요 · 출근하기」를 띄운다(2026-10-29 사용자 결정) — 시작은 막지 않는다.
  return { ok: true, roomLabel, taskKey, today, noClockIn: workState === "none" };
}

/** 시작 전 확인 + 기록 넣기 — 웹 액션과 앱 API 가 같은 함수를 부른다. `client` 는 본인 권한 클라이언트(쿠키 또는 토큰). */
export async function startMyRoomFor(
  session: AppSession,
  client: CleaningUserClient,
  input: MyRoomStartInput,
): Promise<SessionOpResult<{ sessionId: string; startedAt: string; noClockIn: boolean }>> {
  const check = await checkMyRoomStart(session, input);
  if (!check.ok) return check;
  const result = await startSessionCore(session, client, check.roomLabel, check.taskKey, check.today);
  if (!result.ok) return result;
  return { ...result, noClockIn: check.noClockIn };
}
