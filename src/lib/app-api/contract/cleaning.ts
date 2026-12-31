// 앱 청소 「오늘 내 방」 — `/api/app/v1/cleaning/my-rooms` 와 그 아래 다섯 주소의 요청 · 응답 약속(docs/planning/23a §7-25).
// 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
//
// 앱이 지킬 것
//  - 읽기는 `read`, 출입 번호와 쓰기 넷은 `strict` 다. 403 `forbidden` = 청소 일을 하지 않는 사람(이 화면이 없다).
//  - **거절도 200 이다** — `kind: "refused"` 와 까닭(`reason`). 모르는 `kind` · `reason` 은 일반 오류 문구로 그린다.
//  - **구역의 `error` 를 `empty` 처럼 그리지 않는다.** `day` 가 `error` 면 방 목록 · 상태를 못 읽은 것이다(「방 없음」이 아니다).
//    `stale` 이 `error` 면 지난 기록이 남았는지 모른다(「없음」이 아니다).
//  - **날짜 · 시각 · 회사 · 사람은 서버가 정한다.** 날짜 · 시각 글자도 서버가 준 것을 그린다(기기 시간대로 다시 만들지 않는다).
//    경과 시간만 `startedAt` 과 `serverNow` 의 차이에서 기기가 센다.
//  - **자동으로 다시 보내지 않는다.** 응답을 못 받았으면 `GET /cleaning/my-rooms` 를 읽어 확인한다 — 시작은 그 방의 `session`(내 것 · 진행 중),
//    끝내기는 `session.status === "completed"`, 되돌리기는 다시 `in_progress`, 지난 기록 닫기는 `stale` 이 `empty`.
//    그 읽기도 실패했으면 사용자가 다시 누르게 한다 — 같은 요청을 다시 보내면 서버가 `already_recorded` 와 그 기록을 준다.
//  - **`state_changed` 를 받으면 저장된 것이 없다.** 배정 · 예약 · 날짜가 바뀐 것이니 다시 읽어 화면을 새로 그리고 사용자가 다시 누르게 한다.
//  - 시작에는 방의 `startLabel` 과 읽기의 `today`(= `date`)를 그대로 보낸다. 청소 종류는 보내지 않는다(서버가 예약으로 정한다).
//  - **출입 번호는 목록에 없다.** 방을 열 때 그 방 하나만 `GET …/codes?roomKey=` 로 읽고, 기기에 저장하지 않고 기록 · 오류 보고에 싣지 않는다.
import type { AppApiError } from "./errors";
import type { AppHomeSection } from "./home";

export const CLEANING_MY_ROOMS_PATH = "/api/app/v1/cleaning/my-rooms";
export const CLEANING_MY_ROOMS_CODES_PATH = "/api/app/v1/cleaning/my-rooms/codes";
export const CLEANING_MY_ROOMS_START_PATH = "/api/app/v1/cleaning/my-rooms/start";
export const CLEANING_MY_ROOMS_FINISH_PATH = "/api/app/v1/cleaning/my-rooms/finish";
export const CLEANING_MY_ROOMS_UNDO_PATH = "/api/app/v1/cleaning/my-rooms/undo";
export const CLEANING_MY_ROOMS_STALE_CLOSE_PATH = "/api/app/v1/cleaning/my-rooms/stale-close";

/** 방 키 · 방 이름표 글자 수 한도(서버 저장 한도와 같다). */
export const CLEANING_ROOM_TEXT_MAX_LENGTH = 100;

type Parsed<T> = { ok: true; value: T } | { ok: false };

// ── 읽기 ─────────────────────────────────────────────────────────────────────────────────────────

export type AppMyRoomsSection<T> = AppHomeSection<T>;

/** 그 방의 오늘 청소 기록. `mine` 이 아니면 같이 하는 사람(또는 먼저 한 사람)의 기록 — 끝내기 단추를 그리지 않는다. */
export type AppMyRoomSession = {
  id: string;
  status: "in_progress" | "completed";
  mine: boolean;
  startedAt: string;
  startedTimeLabel: string;
  completedAt: string | null;
  durationSeconds: number | null;
};

export type AppMyRoom = {
  /** 방 키 — 목록의 키, 출입 번호를 읽을 때 보내는 값. */
  roomKey: string;
  /** 시작할 때 `roomLabel` 로 그대로 보내는 값. 화면에 그리지 않는다. */
  startLabel: string;
  /** 보는 사람 언어의 방 이름(독채는 건물 이름) · 건물 이름. */
  roomName: string;
  buildingLabel: string;
  /** **내 눈 기준** 상태 — 2인 방에서 같이 하는 사람만 시작했으면 나는 아직 `pending`. */
  status: "pending" | "progress" | "done";
  taskKey: "checkout" | "simple" | "long_stay";
  /** 오늘 청소하지 않는 까닭 — 있으면 시작 단추가 없다. `booking` 예약이 바뀜 · `held` 미룸 · `resolved` 처리 끝. */
  skipReason: "booking" | "held" | "resolved" | null;
  /** 「오늘 체크인 2명 · 이름」 같은 한 줄 — 보는 사람 언어. */
  checkInText: string;
  note: string | null;
  /** 보통 둘 이상이 하는 방. */
  bigRoom: boolean;
  mapsUrl: string | null;
  mates: { name: string; trainee: boolean; state: "progress" | "done" | null }[];
  session: AppMyRoomSession | null;
};

export type AppMyRoomsDay = {
  /** 오늘 내 배정 상태 — 방이 없을 때 빈 화면 문구를 가른다. */
  state: "assigned" | "waiting" | "none" | "worked" | "free" | "past";
  cancelled: boolean;
  /** 시작 시각 글자(「9:30」). */
  startLabel: string;
  rooms: AppMyRoom[];
  /** 오늘 같이 일하는 사람과 그 사람의 방 이름. */
  mates: { name: string; roomNames: string[] }[];
  /** 어젯밤 바뀐 배정 — 방 이름과 바뀐 시각 글자. */
  changedLastNight: { at: string; timeLabel: string; roomNames: string[] }[];
  tomorrow: { date: string; dateLabel: string; state: AppMyRoomsDay["state"]; rooms: number };
};

/** 지난 날 시작하고 끝내지 않은 내 청소 — 남아 있으면 오늘 방을 시작할 수 없다. */
export type AppMyRoomsStale = {
  sessionId: string;
  roomName: string;
  cleaningDate: string;
  dateLabel: string;
  startedAt: string;
  startedTimeLabel: string;
};

export type AppMyRoomsSuccess = {
  ok: true;
  /** 서버 시각(ISO) — 경과 시간의 기준. */
  serverNow: string;
  /** 오늘 운영일(`YYYY-MM-DD`) — 시작할 때 `date` 로 돌려보낸다. */
  today: string;
  todayLabel: string;
  /** `empty` 는 쓰지 않는다 — 방이 없어도 `ok` 와 빈 `rooms`. */
  day: AppMyRoomsSection<AppMyRoomsDay>;
  /** `empty` = 지난 기록 없음. */
  stale: AppMyRoomsSection<AppMyRoomsStale>;
};
export type AppMyRoomsResponse = AppMyRoomsSuccess | AppApiError;

// ── 출입 번호 ────────────────────────────────────────────────────────────────────────────────────

export type AppMyRoomCode =
  | { kind: "ok"; roomKey: string; doorCode: string }
  /** 내 방은 맞는데 저장된 번호가 없다. */
  | { kind: "none" }
  /** `not_assigned` 지금은 오늘 내 배정 방이 아님 · `support_mode` 지원 보기에서는 꺼내지 않음. */
  | { kind: "refused"; reason: "not_assigned" | "support_mode" };
export type AppMyRoomCodeSuccess = { ok: true; code: AppMyRoomCode };
export type AppMyRoomCodeResponse = AppMyRoomCodeSuccess | AppApiError;

/** `?roomKey=` 읽기 — 없거나 너무 길면 거절. */
export function parseMyRoomCodeQuery(roomKey: string | null): Parsed<{ roomKey: string }> {
  const value = textOf(roomKey);
  return value ? { ok: true, value: { roomKey: value } } : BAD;
}

// ── 쓰기 ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * 거절 까닭 — 앱 사전의 키. `state_changed` = 배정 · 예약 · 운영일이 바뀜(다시 읽기).
 * `already_processed_today` 이미 처리된 방 · `already_active` 다른 방 청소 중 · `room_held` 미룬 방 · `room_resolved` 처리 끝 방 ·
 * `active_not_found` 진행 중 기록이 없음 · `undo_failed` 되돌릴 수 없음(2분 지남 · 다른 방 시작함) · `*_failed` 저장 못 함.
 */
export type AppCleaningRefusal =
  | "not_allowed"
  | "invalid_selection"
  | "already_processed_today"
  | "already_active"
  | "start_failed"
  | "room_held"
  | "room_resolved"
  | "active_not_found"
  | "complete_failed"
  | "undo_failed"
  | "close_failed"
  | "state_changed";
type Refused = { kind: "refused"; reason: AppCleaningRefusal };
type Outcome = "recorded" | "already_recorded";

export type AppMyRoomStartRequest = { roomLabel: string; date: string };
export type AppMyRoomStartSuccess = {
  ok: true;
  /** `already_recorded` = 그 방에 내 진행 중 기록이 이미 있다(두 번 눌렀거나 답을 잃은 뒤 다시 보냄) — 그 기록을 준다. */
  start: { kind: Outcome; sessionId: string; startedAt: string; startedTimeLabel: string; noClockIn: boolean } | Refused;
};
export type AppMyRoomStartResponse = AppMyRoomStartSuccess | AppApiError;

export type AppMyRoomSessionRequest = { sessionId: string };
export type AppMyRoomFinishSuccess = { ok: true; finish: { kind: Outcome; sessionId: string; durationSeconds: number } | Refused };
export type AppMyRoomFinishResponse = AppMyRoomFinishSuccess | AppApiError;

/** 되돌리기 뒤에는 다시 진행 중 — 타이머는 `startedAt` 부터 이어 센다. */
export type AppMyRoomUndoSuccess = { ok: true; undo: { kind: Outcome; sessionId: string; startedAt: string; startedTimeLabel: string } | Refused };
export type AppMyRoomUndoResponse = AppMyRoomUndoSuccess | AppApiError;

export type AppMyRoomStaleCloseRequest = { sessionId: string; cleaned: boolean };
/** `cleaned` 는 **실제로 기록된 값** — `already_recorded` 면 이번에 보낸 값과 다를 수 있다. */
export type AppMyRoomStaleCloseSuccess = { ok: true; staleClose: { kind: Outcome; sessionId: string; cleaned: boolean } | Refused };
export type AppMyRoomStaleCloseResponse = AppMyRoomStaleCloseSuccess | AppApiError;

// ── 요청 읽기(아는 칸이 틀리면 거절 · 모르는 칸은 무시) ─────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BAD = { ok: false } as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const uuidOf = (value: unknown): string | null => (typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : null);
function textOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim();
  return text.length > 0 && text.length <= CLEANING_ROOM_TEXT_MAX_LENGTH ? text : null;
}

export function parseMyRoomStartRequest(body: unknown): Parsed<AppMyRoomStartRequest> {
  const root = record(body);
  if (!root) return BAD;
  const roomLabel = textOf(root.roomLabel);
  if (!roomLabel || typeof root.date !== "string" || !DATE_RE.test(root.date)) return BAD;
  return { ok: true, value: { roomLabel, date: root.date } };
}

export function parseMyRoomSessionRequest(body: unknown): Parsed<AppMyRoomSessionRequest> {
  const sessionId = uuidOf(record(body)?.sessionId);
  return sessionId ? { ok: true, value: { sessionId } } : BAD;
}

export function parseMyRoomStaleCloseRequest(body: unknown): Parsed<AppMyRoomStaleCloseRequest> {
  const root = record(body);
  const sessionId = uuidOf(root?.sessionId);
  if (!root || !sessionId || typeof root.cleaned !== "boolean") return BAD;
  return { ok: true, value: { sessionId, cleaned: root.cleaned } };
}
