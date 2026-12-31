import "server-only";

import { requireAppSession, type AppRequestContext } from "@/lib/app-api/auth";
import {
  parseMyRoomCodeQuery,
  parseMyRoomSessionRequest,
  parseMyRoomStaleCloseRequest,
  parseMyRoomStartRequest,
  type AppCleaningRefusal,
  type AppMyRoom,
  type AppMyRoomCodeSuccess,
  type AppMyRoomFinishSuccess,
  type AppMyRoomsDay,
  type AppMyRoomsSection,
  type AppMyRoomsStale,
  type AppMyRoomsSuccess,
  type AppMyRoomStaleCloseSuccess,
  type AppMyRoomStartSuccess,
  type AppMyRoomUndoSuccess,
} from "@/lib/app-api/contract/cleaning";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import { checkInText, dayLabel, timeLabel, tokyoTime } from "@/components/admin/cleaning-assign/format";
import { readTodayWorkState } from "@/lib/attendance-sessions";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import type { AssignPlace } from "@/lib/cleaning-assign/data";
import { canUseMyRooms, loadMyRoomDoorCode, loadMyRoomsToday, startMyRoomFor, type MyRoom, type MyRoomsToday } from "@/lib/cleaning-my-rooms";
import { closeStaleSessionCore, completeSessionCore, reopenSessionCore, type SessionOpError } from "@/lib/cleaning-session-ops";
import { localizePropertyName, physicalRoomKeyOfSessionLabel } from "@/lib/room-label-normalization";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 앱 청소 「오늘 내 방」 API 의 몸통 — route 파일은 이 함수들만 부른다(docs/planning/23a §7-25). 읽기 조립 · 시작 전 확인 · 저장은
 * 웹과 같은 함수(`cleaning-my-rooms` · `cleaning-session-ops`)가 하고, 여기는 세션 · 입력 검사 · 계약 모양으로 옮기기만 한다.
 *
 * 회사 · 사람은 토큰으로 만든 세션에서만 온다. 본인 기록 쓰기는 토큰 클라이언트(RLS)로 한다. 출입 번호는 목록에 싣지 않고,
 * 값은 기록하지 않는다.
 */

type Section<T> = AppMyRoomsSection<T>;
const EMPTY = { status: "empty" } as const;
const ERROR = { status: "error" } as const;
const ok = <T,>(data: T): Section<T> => ({ status: "ok", data });

// 계약 폴더는 서버 타입을 가져올 수 없어 값을 손으로 적었다. 한쪽만 바뀌면 여기서 `tsc` 가 멈춘다.
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type StateChanged = "not_assigned" | "room_changed" | "day_changed";
const CONTRACT_MATCHES_SERVER: [
  Exact<AppCleaningRefusal, Exclude<SessionOpError, StateChanged | "missing_session"> | "state_changed">,
  Exact<AppMyRoom["status"], MyRoom["status"]>,
  Exact<AppMyRoom["taskKey"], MyRoom["taskKey"]>,
  Exact<AppMyRoom["skipReason"], MyRoom["skipReason"]>,
  Exact<AppMyRoomsDay["state"], MyRoomsToday["data"]["state"]>,
] = [true, true, true, true, true];
void CONTRACT_MATCHES_SERVER;

function logFailure(what: string, error: unknown) {
  // 오류 이름만 — 메시지에 값이 섞일 수 있다.
  console.error("[app-api] cleaning failed", { what, name: error instanceof Error ? error.name : typeof error });
}

/** 세션 + 회사 소속 + 청소 일을 하는 사람(`cleaning.work`). */
async function allow(request: Request, level: "read" | "strict"): Promise<{ ok: true; value: AppRequestContext } | { ok: false; response: Response }> {
  const context = await requireAppSession(request, level);
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  if (!canUseMyRooms(context.value.session)) return { ok: false, response: appError("forbidden") };
  return context;
}

/** 배정 · 예약 · 운영일이 바뀐 거절은 앱에 하나(`state_changed` — 다시 읽기)로 준다. */
function refusalOf(error: SessionOpError): AppCleaningRefusal {
  if (error === "not_assigned" || error === "room_changed" || error === "day_changed") return "state_changed";
  // 요청 읽기가 id 를 이미 확인했다 — 여기 오면 서버 잘못이다.
  if (error === "missing_session") throw new Error("missing_session");
  return error;
}
const refused = (error: SessionOpError) => ({ kind: "refused", reason: refusalOf(error) }) as const;

// ── 읽기 ─────────────────────────────────────────────────────────────────────────────────────────

/** `GET /cleaning/my-rooms` — 웹 「오늘 내 방」(`/mobile/shift/today`)과 같은 조립. 출입 번호는 싣지 않는다. */
export async function handleMyRooms(request: Request): Promise<Response> {
  const allowed = await allow(request, "read");
  if (!allowed.ok) return allowed.response;
  const { session } = allowed.value;
  const locale = session.user.preferredLanguage;
  const serverNow = new Date().toISOString();

  let loaded: MyRoomsToday | null = null;
  let day: Section<AppMyRoomsDay> = ERROR;
  try {
    loaded = await loadMyRoomsToday(session, locale, { withDoorCodes: false, client: userClient(allowed.value) });
    // 기록을 못 읽었으면 방의 상태 · 기록을 믿을 수 없다(시작한 방이 「대기」로 보인다) — 구역 전체를 `error` 로.
    if (!loaded.failed.sessions) day = ok(await dayOf(session, loaded));
  } catch (error) {
    logFailure("day", error);
  }
  const today = loaded?.today ?? getCleaningOperatingDateKey();
  let stale: Section<AppMyRoomsStale> = ERROR;
  if (loaded && !loaded.failed.stale) {
    stale = loaded.stale
      ? ok({
          sessionId: loaded.stale.id,
          roomName: loaded.stale.roomName,
          cleaningDate: loaded.stale.cleaningDate,
          dateLabel: dayLabel(loaded.stale.cleaningDate, locale),
          startedAt: loaded.stale.startedAt,
          startedTimeLabel: tokyoTime(loaded.stale.startedAt),
        })
      : EMPTY;
  }
  return appJson({ ok: true, serverNow, today, todayLabel: dayLabel(today, locale), day, stale } satisfies AppMyRoomsSuccess);
}

async function dayOf(session: AppSession, loaded: MyRoomsToday): Promise<AppMyRoomsDay> {
  const locale = session.user.preferredLanguage;
  const copy = getCleaningAssignCopy(locale);
  const names = await getSessionBuildingNames(session, locale);
  // 건물은 보는 사람 언어로, 독채는 건물 이름 하나만(웹 화면의 `placeText` 와 같다).
  const placeName = (place: AssignPlace) => {
    const building = localizePropertyName(place.propertyName, names);
    return place.roomLabel === place.propertyName ? building : `${building} ${place.roomLabel}`;
  };
  const { data } = loaded;
  return {
    state: data.state,
    cancelled: data.cancelled,
    startLabel: timeLabel(data.startMinutes),
    rooms: data.rooms.map((room) => ({
      roomKey: room.roomKey,
      startLabel: room.sessionRoomLabel,
      roomName: room.roomLabel === room.propertyName ? room.buildingLabel : room.roomLabel,
      buildingLabel: room.buildingLabel,
      status: room.status,
      taskKey: room.taskKey,
      skipReason: room.skipReason,
      checkInText: checkInText(room, copy),
      note: room.note,
      bigRoom: room.usualHeadcount > 1,
      mapsUrl: room.mapsUrl,
      // 같이 하는 사람의 id 는 싣지 않는다(화면에 필요 없다).
      mates: room.mates.map((mate) => ({ name: mate.name, trainee: mate.trainee, state: mate.state ?? null })),
      session: room.session
        ? {
            id: room.session.id,
            status: room.session.status,
            mine: room.session.mine,
            startedAt: room.session.startedAt,
            startedTimeLabel: tokyoTime(room.session.startedAt),
            completedAt: room.session.completedAt,
            durationSeconds: room.session.durationSeconds,
          }
        : null,
    })),
    mates: data.mates.map((mate) => ({ name: mate.name, roomNames: mate.rooms.map(placeName) })),
    changedLastNight: data.changedLastNight.map((change) => ({ at: change.at, timeLabel: tokyoTime(change.at), roomNames: change.rooms.map(placeName) })),
    tomorrow: { date: data.tomorrow.date, dateLabel: dayLabel(data.tomorrow.date, locale), state: data.tomorrow.state, rooms: data.tomorrow.rooms },
  };
}

/**
 * `GET /cleaning/my-rooms/codes?roomKey=` — 방 하나의 출입 번호. 지금도 오늘 내 배정 방일 때만, 지원 보기에서는 꺼내지 않는다.
 * 읽은 기록은 웹과 같은 길로 남는다. 못 읽으면 `failed`(「번호 없음」으로 바꾸지 않는다).
 */
export async function handleMyRoomCode(request: Request): Promise<Response> {
  const allowed = await allow(request, "strict");
  if (!allowed.ok) return allowed.response;
  const query = parseMyRoomCodeQuery(new URL(request.url).searchParams.get("roomKey"));
  if (!query.ok) return appError("invalid_request");
  try {
    const result = await loadMyRoomDoorCode(allowed.value.session, query.value.roomKey);
    const code: AppMyRoomCodeSuccess["code"] =
      result.kind === "ok" ? { kind: "ok", roomKey: query.value.roomKey, doorCode: result.doorCode } : result.kind === "none" ? { kind: "none" } : { kind: "refused", reason: result.kind };
    return appJson({ ok: true, code } satisfies AppMyRoomCodeSuccess);
  } catch (error) {
    logFailure("code", error);
    return appError("failed");
  }
}

// ── 쓰기 ─────────────────────────────────────────────────────────────────────────────────────────

async function write<Input>(
  request: Request,
  what: string,
  parse: (body: unknown) => { ok: true; value: Input } | { ok: false },
  run: (context: AppRequestContext, input: Input) => Promise<Response>,
): Promise<Response> {
  const allowed = await allow(request, "strict");
  if (!allowed.ok) return allowed.response;
  const body = await readJsonBody(request);
  const input = body.ok ? parse(body.value) : body;
  if (!input.ok) return appError("invalid_request");
  try {
    return await run(allowed.value, input.value);
  } catch (error) {
    logFailure(what, error);
    return appError("failed");
  }
}

/** 본체의 첫 읽기가 DB 오류면 거절로 접지 않고 던진다 → 500 `failed`(저장된 것 없음, 앱이 다시 읽는다). */
const READ_FAILURE_THROWS = { readFailure: "throw" } as const;

const userClient = (context: AppRequestContext) => createAppUserClient(context.session, context.accessToken);

/**
 * 내 기록 하나 — 「이미 기록됨」을 가릴 때만 읽는다. 회사 · 사람 조건이 늘 들어가서 다른 회사 · 다른 사람의 id 는 없는 것과 같다.
 * 읽기 실패는 던진다(「없음」으로 바꾸지 않는다).
 */
async function readMySession(session: AppSession, sessionId: string) {
  const { data, error } = await getSupabaseServiceClient()
    .from("cleaning_sessions")
    .select("id, status, cleaning_date, started_at, duration_seconds, closed_without_cleaning")
    .eq("id", sessionId)
    .eq("organization_id", session.organization.id)
    .eq("staff_user_id", session.user.id)
    .maybeSingle();
  if (error) throw new Error("session_read_failed");
  return data;
}

/** 오늘 그 방의 내 진행 중 기록 — 시작을 두 번 보냈을 때 알아본다. 진행 중은 한 사람 하나라 한 줄만 읽는다. */
async function readMyActiveInRoom(session: AppSession, roomLabel: string, today: string) {
  const { data, error } = await getSupabaseServiceClient()
    .from("cleaning_sessions")
    .select("id, room_label, started_at")
    .eq("organization_id", session.organization.id)
    .eq("staff_user_id", session.user.id)
    .eq("cleaning_date", today)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("session_read_failed");
  if (!data) return null;
  // 방 맞추기는 읽기 조립과 같다 — 물리 방 키, 없으면(이름표 없는 새 건물) 기록 이름 그대로.
  const keyOf = (label: string) => physicalRoomKeyOfSessionLabel(label) ?? label;
  return keyOf(data.room_label) === keyOf(roomLabel) ? data : null;
}

/**
 * 「출근 기록 없이 시작함」 안내 — 출근 기록을 **읽어서 없을 때만** 참. 못 읽었으면 거짓(틀린 안내를 띄우지 않는다).
 * 첫 시작 답과 다시 보낸 답(`already_recorded`)이 같은 잣대를 쓴다.
 */
async function notClockedIn(session: AppSession): Promise<boolean> {
  return (await readTodayWorkState(session.organization.id, session.user.id)) === "none";
}

/** `POST /cleaning/my-rooms/start` */
export function handleMyRoomStart(request: Request): Promise<Response> {
  return write(request, "start", parseMyRoomStartRequest, async (context, input) => {
    const { session } = context;
    const result = await startMyRoomFor(session, userClient(context), input);
    if (result.ok) {
      const noClockIn = result.noClockIn && (await notClockedIn(session));
      const start = { kind: "recorded", sessionId: result.sessionId, startedAt: result.startedAt, startedTimeLabel: tokyoTime(result.startedAt), noClockIn } as const;
      return appJson({ ok: true, start } satisfies AppMyRoomStartSuccess);
    }
    // 두 번 눌렀거나 답을 잃고 다시 보낸 시작 — 그 방에 내 진행 중 기록이 있으면 그 기록을 준다.
    if (result.error === "already_processed_today" || result.error === "already_active") {
      const mine = await readMyActiveInRoom(session, input.roomLabel, input.date);
      if (mine) {
        const noClockIn = await notClockedIn(session);
        const start = { kind: "already_recorded", sessionId: mine.id, startedAt: mine.started_at, startedTimeLabel: tokyoTime(mine.started_at), noClockIn } as const;
        return appJson({ ok: true, start } satisfies AppMyRoomStartSuccess);
      }
    }
    return appJson({ ok: true, start: refused(result.error) } satisfies AppMyRoomStartSuccess);
  });
}

/** `POST /cleaning/my-rooms/finish` */
export function handleMyRoomFinish(request: Request): Promise<Response> {
  return write(request, "finish", parseMyRoomSessionRequest, async (context, { sessionId }) => {
    const { session } = context;
    const result = await completeSessionCore(session, userClient(context), sessionId, "", READ_FAILURE_THROWS);
    if (result.ok) return appJson({ ok: true, finish: { kind: "recorded", sessionId, durationSeconds: result.durationSeconds } } satisfies AppMyRoomFinishSuccess);
    if (result.error === "active_not_found") {
      const mine = await readMySession(session, sessionId);
      // 관리자 「처리 끝」 기록은 청소를 끝낸 것이 아니다.
      if (mine?.status === "completed" && !mine.closed_without_cleaning) {
        return appJson({ ok: true, finish: { kind: "already_recorded", sessionId, durationSeconds: mine.duration_seconds ?? 0 } } satisfies AppMyRoomFinishSuccess);
      }
    }
    return appJson({ ok: true, finish: refused(result.error) } satisfies AppMyRoomFinishSuccess);
  });
}

/** `POST /cleaning/my-rooms/undo` — 방금(2분 안) 끝낸 내 기록을 다시 진행 중으로. */
export function handleMyRoomUndo(request: Request): Promise<Response> {
  return write(request, "undo", parseMyRoomSessionRequest, async (context, { sessionId }) => {
    const { session } = context;
    const result = await reopenSessionCore(session, userClient(context), sessionId, READ_FAILURE_THROWS);
    if (result.ok || result.error === "undo_failed") {
      const mine = await readMySession(session, sessionId);
      if (mine?.status === "in_progress") {
        const undo = { kind: result.ok ? "recorded" : "already_recorded", sessionId, startedAt: mine.started_at, startedTimeLabel: tokyoTime(mine.started_at) } as const;
        return appJson({ ok: true, undo } satisfies AppMyRoomUndoSuccess);
      }
      // 되돌린 직후 다시 끝난 기록 — 저장은 됐지만 지금 상태를 줄 수 없다. 앱이 다시 읽게 한다.
      if (result.ok) throw new Error("reopened_session_not_active");
    }
    return appJson({ ok: true, undo: refused(result.error) } satisfies AppMyRoomUndoSuccess);
  });
}

/** `POST /cleaning/my-rooms/stale-close` — 지난 날 끝내지 못한 내 청소 닫기(「청소했어요」 · 「못 했어요」). */
export function handleMyRoomStaleClose(request: Request): Promise<Response> {
  return write(request, "staleClose", parseMyRoomStaleCloseRequest, async (context, { sessionId, cleaned }) => {
    const { session } = context;
    const result = await closeStaleSessionCore(session, userClient(context), sessionId, cleaned, READ_FAILURE_THROWS);
    if (result.ok) return appJson({ ok: true, staleClose: { kind: "recorded", sessionId, cleaned } } satisfies AppMyRoomStaleCloseSuccess);
    if (result.error === "active_not_found") {
      const mine = await readMySession(session, sessionId);
      // 이미 닫힌 **지난 날** 내 기록 — 실제로 기록된 쪽(완료 = 청소함 · 취소 = 못 함)을 준다.
      if (mine && (mine.status === "completed" || mine.status === "cancelled") && mine.cleaning_date < getCleaningOperatingDateKey()) {
        return appJson({ ok: true, staleClose: { kind: "already_recorded", sessionId, cleaned: mine.status === "completed" } } satisfies AppMyRoomStaleCloseSuccess);
      }
    }
    return appJson({ ok: true, staleClose: refused(result.error) } satisfies AppMyRoomStaleCloseSuccess);
  });
}
