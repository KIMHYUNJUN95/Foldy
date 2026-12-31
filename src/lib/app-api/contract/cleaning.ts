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
export const CLEANING_BOARD_PATH = "/api/app/v1/cleaning/board";
export const CLEANING_BOARD_ASSIGN_PATH = "/api/app/v1/cleaning/board/assign";
export const CLEANING_BOARD_UNASSIGN_PATH = "/api/app/v1/cleaning/board/unassign";

/** 방 키 · 방 이름표 글자 수 한도(서버 저장 한도와 같다). */
export const CLEANING_ROOM_TEXT_MAX_LENGTH = 100;

type Parsed<T> = { ok: true; value: T } | { ok: false };

// ── 읽기 ─────────────────────────────────────────────────────────────────────────────────────────

export type AppMyRoomsSection<T> = AppHomeSection<T>;

/**
 * 실시간 구독 값(private broadcast) — 서버가 준다. 앱이 회사 id 로 주제 이름을 짓지 않는다.
 * `kinds` 에 있는 종류(또는 종류가 없는 신호)에만 다시 읽는다.
 */
export type AppCleaningLive = { topic: string; event: string; kinds: string[] };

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
  /** 실시간 주제(§7-27) — 없으면(옛 서버) 앱이 전처럼 스스로 이름을 만든다. 신호를 받으면 이 주소를 다시 읽는다. */
  live?: AppCleaningLive;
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

// ── 청소 현황(현황판) — `/api/app/v1/cleaning/board` 와 `assign` · `unassign`(docs/planning/23a §7-27) ─────────────
//
// 앱이 지킬 것
//  - 읽기는 `read`, 넣기 · 빼기는 `strict` 다. 403 `forbidden` = 배정 권한(`cleaning.assign`)이 없는 사람(이 화면이 없다).
//  - **상태는 서버가 정한다.** 줄의 `kind` · `canAdd` · `editable` · 사람의 `removable` 을 그대로 그린다(기기에서 다시 판정하지 않는다).
//  - **구역의 `error` 를 `empty` 처럼 그리지 않는다.** `board` 가 `error` 면 방 · 상태를 못 읽은 것이다(「방 없음」 · 「미배정」 · 「대기」가 아니다).
//    `people` 이 `error` 면 넣을 사람 목록을 못 읽은 것이다(「사람 없음」이 아니다). `empty` 는 정말 없는 것(방 없는 날 · 빈 회사).
//  - 넣기 · 빼기는 한 사람씩 보낸다. `date` 에는 읽기의 `today` 를 그대로 보낸다 — 운영일이 바뀌었으면 `stale` 이 온다.
//  - **거절도 200 이다** — `kind: "refused"` 와 까닭. 모르는 `kind` · `reason` 은 일반 오류 문구로 그리고, 거절을 받으면 다시 읽는다.
//  - **자동으로 다시 보내지 않는다.** 응답을 못 받았으면 `GET /cleaning/board` 를 읽어 그 방의 `people` 로 확인한다. 같은 요청을 다시
//    보내면 서버가 실제 배정을 다시 읽고 `already_recorded` 를 준다(넣기 = 그 사람이 그 방에 있음 · 빼기 = 없음).
//  - 500 `failed` 는 저장됐는지 모르는 것이 아니라 **서버 오류**다 — 「이미 됨」으로 그리지 않고 다시 읽는다.
//  - 손님 이름 · 연락처 · 출입 번호 · 직원 전화번호는 이 응답에 없다. 웹 넣기 시트는 손님 이름을 보일 수 있지만 앱에는 싣지 않는다 —
//    **의도된 차이**다(체크인 상태 · 인원만 그린다).
//  - **넣기 · 빼기는 오늘만 받는다.** `date` 가 서버의 오늘 운영일이 아니면(어제 · 내일 모두) `refused` · `stale` — 저장된 것이 없다.
//    달력에 없는 날짜(`2027-02-31`)는 400 `invalid_request` 다.
//  - **넣기가 `already_recorded` 여도 현황판을 다시 읽는다** — 그 사람이 그 방에 있다는 것만 확인된 것이다(다른 배정은 바뀌었을 수 있다).
//  - **빼기의 `already_recorded` 는 「지금 그 방에 그 사람이 없다」는 뜻이다.** 이번 요청이 뺐다는 뜻이 아니니 「뺐습니다」 알림으로
//    그리지 않고 다시 읽어 그린다.

/** 방의 상태 — `open` 미배정(사람이 모자람) · `waiting` 대기 · `progress` 청소 중 · `done` 완료. */
export type AppCleaningBoardKind = "done" | "progress" | "waiting" | "open";

export type AppCleaningBoardRow = {
  /** 방 키 — 목록의 키, 넣기 · 빼기에 보내는 값. */
  roomKey: string;
  /** 건물 키(묶음 · 사람 순서용) — 화면에 그리지 않는다. 같은 값이 이어지는 줄이 한 건물이다. */
  buildingKey: string;
  /** 보는 사람 언어의 건물 이름 · 방 이름(독채는 건물 이름). */
  buildingLabel: string;
  roomName: string;
  kind: AppCleaningBoardKind;
  /** 담당자. `removable` 이 거짓이면 청소 기록이 있어 뺄 수 없다. */
  people: { userId: string; name: string; removable: boolean }[];
  /** 청소 중 — 시작 시각(ISO)과 글자. 경과 시간은 `serverNow` 와의 차이에서 센다. 여럿 중 일부만 끝난 방(`partial`)은 없다. */
  startedAt: string | null;
  startedTimeLabel: string | null;
  /** 청소 중 — 서버가 센 흐른 분(`startedAt` 이 없을 때 쓴다). */
  elapsedMinutes: number | null;
  /** 여럿이 하는 방에서 일부만 끝남(「1/2 끝남」) — `kind` 는 `progress`. */
  partial: { done: number; need: number } | null;
  /** 완료 — 끝난 시각(ISO)과 글자. */
  completedAt: string | null;
  completedTimeLabel: string | null;
  /** 「오늘 체크인 · 2명」 같은 한 줄 — 보는 사람 언어, 손님 이름은 없다. */
  checkInText: string;
  /** 오늘 체크인하는 방인가 · 그 인원. */
  hasTurnover: boolean;
  arrivingGuests: number | null;
  /** 보통 하는 사람 수 — 넘게 넣으면 경고한다. */
  usualHeadcount: number;
  /** 사람을 더 넣을 수 있나(대기 방만). 거짓이면 빼기만 한다. */
  canAdd: boolean;
  /** 담당을 바꿀 수 있나 — 거짓이면 시트를 열지 않는다. */
  editable: boolean;
};

export type AppCleaningBoardSummary = { total: number; done: number; progress: number; waiting: number; open: number };

export type AppCleaningBoard = {
  summary: AppCleaningBoardSummary;
  /** 그리는 순서 그대로 — 건물은 서버가 정한 순서, 건물 안에서는 미배정 먼저. 상태로 거를 때도 이 순서를 지킨다. */
  rows: AppCleaningBoardRow[];
};

/**
 * 넣을 수 있는 사람. 순서는 서버가 정한다 — 오늘 나오는 사람(`working`) 먼저(방이 적은 사람 → 이름), 그다음 미신청(`notApplied`).
 * 시트는 웹과 같은 규칙으로 그린다: 위 목록 = `working` 이거나 이미 그 방에 있는 사람(그 방 건물에 방이 있는 사람을 앞으로),
 * 접어 둔 목록 = 위에 없는 `notApplied`. 둘 다 아닌 사람(그날 일정이 취소된 사람 등)은 그리지 않는다.
 */
export type AppCleaningBoardPerson = {
  userId: string;
  name: string;
  /** 오늘 나오는 사람 — 신청했고 취소되지 않았거나, 이미 방이 있다. */
  working: boolean;
  /** 그날 일정이 취소됨 — 그 방에 이미 있는 사람이 아니면 넣을 수 없다(`cancelled` 거절). */
  cancelled: boolean;
  notApplied: boolean;
  /** 오늘 몫(작은 방 1 · 큰 방 1.5) — 많이 넣으면 경고한다. */
  load: number;
  /** 오늘 맡은 방. `buildingLabel` 은 보는 사람 언어의 건물 이름(이름표가 없는 건물 · 독채는 들어온 이름 그대로). */
  rooms: { roomKey: string; buildingKey: string; buildingLabel: string }[];
};

export type AppCleaningBoardSuccess = {
  ok: true;
  /** 서버 시각(ISO) — 경과 시간의 기준. */
  serverNow: string;
  /** 오늘 운영일(`YYYY-MM-DD`) — 넣기 · 빼기에 `date` 로 돌려보낸다. */
  today: string;
  todayLabel: string;
  /** `empty` = 오늘 현황판에 그릴 방이 없다. `error` = 방 · 청소 기록을 못 읽었다. */
  board: AppMyRoomsSection<AppCleaningBoard>;
  /** `empty` = 넣을 수 있는 사람이 없다(빈 회사). */
  people: AppMyRoomsSection<AppCleaningBoardPerson[]>;
  live: AppCleaningLive;
};
export type AppCleaningBoardResponse = AppCleaningBoardSuccess | AppApiError;

/**
 * 넣기 · 빼기 거절 — 저장된 것이 없다.
 * `stale` 화면이 낡음(방 상태 · 운영일이 바뀜) · `cancelled` 그 사람의 그날 일정이 취소됨 · `conflict` 다른 사람이 먼저 바꿈 ·
 * `has_record` 청소 기록이 있어 뺄 수 없음 · `forbidden` 지금은 바꿀 수 없음(읽기 전용 보기) · `invalid` 넣을 수 없는 사람 · 날짜 ·
 * `busy` 청소 중(지금은 쓰지 않는다).
 */
export type AppCleaningBoardRefusal = "stale" | "cancelled" | "conflict" | "has_record" | "forbidden" | "invalid" | "busy";
export type AppCleaningBoardChange = { kind: Outcome } | { kind: "refused"; reason: AppCleaningBoardRefusal };

export type AppCleaningBoardAssignRequest = { date: string; roomKey: string; userId: string };
export type AppCleaningBoardAssignSuccess = { ok: true; assign: AppCleaningBoardChange };
export type AppCleaningBoardAssignResponse = AppCleaningBoardAssignSuccess | AppApiError;
export type AppCleaningBoardUnassignSuccess = { ok: true; unassign: AppCleaningBoardChange };
export type AppCleaningBoardUnassignResponse = AppCleaningBoardUnassignSuccess | AppApiError;

// ── 요청 읽기(아는 칸이 틀리면 거절 · 모르는 칸은 무시) ─────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
/** `YYYY-MM-DD` 이고 달력에 있는 날짜만(`2027-02-31` · `2026-13-99` 는 아니다). 시간대와 상관없는 순수 달력 확인이다. */
function dateOf(value: unknown): string | null {
  const match = typeof value === "string" ? DATE_RE.exec(value) : null;
  if (!match) return null;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const at = new Date(Date.UTC(year, month - 1, day));
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day ? match[0] : null;
}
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
  const date = dateOf(root.date);
  if (!roomLabel || !date) return BAD;
  return { ok: true, value: { roomLabel, date } };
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

/** 넣기 · 빼기 공통. */
export function parseBoardAssignRequest(body: unknown): Parsed<AppCleaningBoardAssignRequest> {
  const root = record(body);
  const roomKey = textOf(root?.roomKey);
  const userId = uuidOf(root?.userId);
  const date = dateOf(root?.date);
  if (!root || !roomKey || !userId || !date) return BAD;
  return { ok: true, value: { date, roomKey, userId } };
}
