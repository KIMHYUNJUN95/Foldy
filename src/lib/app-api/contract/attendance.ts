// 앱 근태 — `/api/app/v1/attendance` 와 그 아래 쓰기 셋의 주소 · 요청 · 응답 약속. 서버 모듈 없음(이 폴더의 규칙은 `errors.ts` 머리).
//
// 앱이 지킬 것
//  - 쓰기 셋은 `strict` 다. 403 `disabled` · `locked` 는 로그아웃, 503 `unavailable` 은 「잠깐 뒤 다시」.
//  - **거절도 200 이다** — `kind: "refused"` 와 까닭(`reason`). 모르는 `kind` · `reason` 은 일반 오류 문구로 그린다.
//  - **시각은 서버가 정한다.** 요청에 시각 · 회사 · 사람을 넣어도 읽지 않는다. 날짜 · 시각 · 금액 글자도 서버가 준 것을 그린다.
//  - **자동으로 다시 보내지 않는다.** 응답을 못 받았으면 `GET /attendance` 를 읽어 확인하고, 기록되지 않았을 때 사용자가 다시 찍게 한다.
//    그 읽기도 실패했으면 다시 찍을 때 **처음과 같은 `basis`**(휴게는 처음과 같은 `breakCount`)를 보낸다 — 서버가 이미 기록된 것을 알아본다.
//  - **`state_changed` 를 받으면 저장된 것이 없다.** `GET /attendance` 를 다시 읽어 화면을 새로 그리고, **사용자가 다시 누르게** 한다.
//    새 값으로 앱이 스스로 다시 보내지 않는다(옛 화면에서 누른 퇴근이 새 근무를 닫을 수 있다).
//  - **완료 화면의 시각 · 장소는 답에 든 것**(`at` · `timeLabel` · `siteName`)을 쓴다. 기기 시계나 누른 시각을 쓰지 않는다 —
//    `already_recorded` 면 실제로 기록된 시각이라 지금과 다르다.
//  - 급여 숫자(`month`)와 QR 토큰은 기기에 저장하지 않고 기록에도 남기지 않는다.
import type { AppApiError } from "./errors";
import type { AppHomeSection } from "./home";

export const ATTENDANCE_PATH = "/api/app/v1/attendance";
export const ATTENDANCE_PUNCHES_PATH = "/api/app/v1/attendance/punches";
export const ATTENDANCE_BREAKS_PATH = "/api/app/v1/attendance/breaks";
export const ATTENDANCE_REMINDER_PATH = "/api/app/v1/attendance/reminder";

/** QR 글자 수 한도. 이보다 긴 글은 Foldy QR 이 아니다 — 앱은 `token: null` 로 보낸다(서버가 `qr` 로 답한다). */
export const ATTENDANCE_TOKEN_MAX_LENGTH = 512;

type Parsed<T> = { ok: true; value: T } | { ok: false };

// ── 읽기 ─────────────────────────────────────────────────────────────────────────────────────────

/** 구역 하나 — 홈과 같다. **`error` 를 `empty` 처럼 그리지 않는다**(못 읽은 것을 「출근 전」으로 보이면 안 된다). */
export type AppAttendanceSection<T> = AppHomeSection<T>;

/** 오늘 열린 근무. `empty` = 출근 전. */
export type AppAttendanceClock = {
  state: "working" | "on_break";
  /** 퇴근 · 휴게를 보낼 때 돌려주는 근무 id. */
  sessionId: string;
  /** 경과 시간의 시작(ISO). 드물게 없을 수 있다. */
  clockInAt: string | null;
  clockInTimeLabel: string;
  /** 출근한 곳 — 보는 사람 언어. 모르면 `—`. */
  siteName: string;
  /** 휴게 중이면 시작 시각(ISO)과 그 글자. */
  openBreakStartedAt: string | null;
  openBreakTimeLabel: string | null;
  /** 끝난 휴게의 합(초) · 휴게 횟수(지금 휴게 포함). */
  closedBreakSeconds: number;
  breakCount: number;
};

/** 기준 시각의 출처 — 앱 사전의 키. 모르는 값이면 출처를 적지 않는다. */
export type AppAttendanceStartSource = "application" | "assignment" | "work_conditions" | "default";

/** 「이른 출근 막기」 — `empty` = 꺼진 회사이거나 출근 전이 아님(출근 단추는 평소대로). 못 읽어도(`error`) 단추를 잠그지 않는다. */
export type AppAttendanceGate = {
  date: string;
  nowIso: string;
  opensAtIso: string;
  opensAtLabel: string;
  startMinutes: number;
  startLabel: string;
  source: AppAttendanceStartSource;
  openMinutes: number;
  graceMinutes: number;
  /** 오늘 첫 근무. 있으면 다시 출근할 때 막지 않는다. */
  firstShift: { sessionId: string; startMinutes: number; source: AppAttendanceStartSource; lateMinutes: number } | null;
};

/** 근무의 상태. `abandoned` = 퇴근을 안 찍고 날짜가 넘어감(아직 열려 있어도 날짜가 지났으면 이것). 모르는 값이면 아무것도 단정하지 않는다. */
export const ATTENDANCE_SESSION_STATES = ["open", "completed", "reopened", "invalid", "abandoned"] as const;
export type AppAttendanceSessionState = (typeof ATTENDANCE_SESSION_STATES)[number];
export type AppAttendanceLastSession = {
  sessionId: string;
  state: AppAttendanceSessionState;
  /** 그 근무의 날짜 글자(「12월 16일」). */
  dateLabel: string;
  /** `completed` 일 때만 — 기록된 퇴근 시각과 그 글자. */
  clockOutAt: string | null;
  clockOutTimeLabel: string | null;
};

export type AppAttendanceSuccess = {
  ok: true;
  /** 서버의 지금(ISO) — 경과 시간을 기기 시계가 아니라 이 값에 맞춘다. */
  serverNow: string;
  /** 근태 운영일(YYYY-MM-DD). */
  today: string;
  /** 제목 아래 날짜 — 보는 사람 언어. */
  todayLabel: string;
  clock: AppAttendanceSection<AppAttendanceClock>;
  /** 내 마지막 근무 id. **출근의 `basis`** — `empty` 면 null 을 보낸다. `error` 면 다시 읽기 전에는 출근을 보내지 않는다. */
  lastSessionId: AppAttendanceSection<string>;
  /**
   * 그 근무의 상태(2026-12-31 더함) — 퇴근의 답을 못 받았을 때 정말 퇴근됐는지 본다. 옛 서버의 답에는 없다: 없거나 `error` 면 「퇴근됨」이라 하지 않는다.
   */
  lastSession?: AppAttendanceSection<AppAttendanceLastSession>;
  gate: AppAttendanceSection<AppAttendanceGate>;
  /** 「아직 근무 중인가요」 안내 — 오늘 아직 답하지 않았을 때만. */
  reminder: AppAttendanceSection<{ sessionId: string; timeLabel: string }>;
  /** 퇴근을 안 찍고 넘어간 날 — 최신이 먼저, 많아야 10개. */
  abandoned: AppAttendanceSection<{ sessionId: string; operatingDate: string }[]>;
  /** 주 28시간 안내 — 대상 본인이 가깝거나 넘었을 때만. */
  weekly: AppAttendanceSection<{ status: "over" | "near"; minutes: number }>;
  /** 재류카드 만료 안내. */
  idCard: AppAttendanceSection<{ kind: "expired" } | { kind: "expiring"; days: number }>;
  /** 이번 달 내 근무 시간 · 예상 급여 글자. 없는 값은 null, 둘 다 없으면(월급제 등) `empty`. */
  month: AppAttendanceSection<{ hours: string | null; pay: string | null }>;
};
export type AppAttendanceResponse = AppAttendanceSuccess | AppApiError;

// ── 출퇴근 찍기 ───────────────────────────────────────────────────────────────────────────────────

/** `POST /attendance/punches` */
export type AppAttendancePunchRequest = {
  mode: "in" | "out";
  /** QR 에서 읽은 토큰(또는 글자 그대로). 못 읽었으면 null. */
  token: string | null;
  /** 위치를 못 얻었으면 null + `gpsError`. 오차를 모르면 `accuracy: null`(음수는 보내지 않는다). */
  location: { latitude: number; longitude: number; accuracy: number | null } | null;
  gpsError: "denied" | "unavailable" | null;
  /** 내가 본 마지막 상태(필수). 출근 = `lastSessionId`(없으면 null), 퇴근 = 닫으려는 근무 id(`clock.sessionId`). */
  basis: string | null;
};

export const ATTENDANCE_PUNCH_REASONS = [
  "qr", "too_early", "stale_session", "open_session", "no_session", "open_break", "month_finalized", "gps", "radius", "error",
  /** 그 사이 근무가 바뀌어 저장하지 않음 — 상태를 다시 읽는다. */
  "state_changed",
] as const;
export type AppAttendancePunchReason = (typeof ATTENDANCE_PUNCH_REASONS)[number];

export type AppAttendancePunch =
  // `dateLabel` = 기록된 날짜 글자(「12월 16일 수요일」, 2026-12-31 더함). 없으면 날짜를 비운다 — 화면이 들고 있던 「오늘」은 어제일 수 있다.
  /** `firstEver` = 이 회사에서의 첫 출근(환영 문구). */
  | { kind: "recorded"; mode: "in" | "out"; at: string; timeLabel: string; siteName: string; firstEver: boolean; dateLabel?: string }
  /** 이미 직접 찍어 기록돼 있다(응답을 못 받고 다시 누름 · 다른 기기에서 먼저 찍음) — 실제 기록 시각과 장소. 완료 화면을 그린다. */
  | { kind: "already_recorded"; mode: "in" | "out"; at: string; timeLabel: string; siteName: string | null; dateLabel?: string }
  | {
      kind: "refused";
      reason: AppAttendancePunchReason;
      siteName?: string;
      /** `radius` 일 때. */
      distanceMeters?: number;
      radiusMeters?: number;
      /** `stale_session` 일 때 — 정정 요청할 근무와 그 날짜 글자. */
      staleSession?: { id: string; operatingDate: string; dateLabel: string };
      /** `too_early` 일 때. */
      tooEarly?: {
        startMinutes: number;
        startLabel: string;
        source: AppAttendanceStartSource;
        opensAtLabel: string;
        opensAtIso: string;
        minutesLeft: number;
      };
    };
export type AppAttendancePunchSuccess = { ok: true; punch: AppAttendancePunch };

// ── 휴게 · 퇴근 안내 응답 ─────────────────────────────────────────────────────────────────────────

/** `POST /attendance/breaks` — 화면이 보던 근무(`clock.sessionId`)와 휴게 수(`clock.breakCount` 그대로). 지금과 다르면 `state_changed`. */
export type AppAttendanceBreakRequest = { action: "start" | "end"; sessionId: string; breakCount: number };
export const ATTENDANCE_BREAK_REASONS = ["no_session", "already_on_break", "no_open_break", "state_changed", "error"] as const;
export type AppAttendanceBreakReason = (typeof ATTENDANCE_BREAK_REASONS)[number];
export type AppAttendanceBreakSuccess = {
  ok: true;
  /** `already_recorded` = 보낸 일이 이미 돼 있다(답을 못 받고 다시 누름) — 성공으로 그린다. */
  break: { kind: "recorded" | "already_recorded"; action: "start" | "end" } | { kind: "refused"; reason: AppAttendanceBreakReason };
};

/** `PUT /attendance/reminder` — 다시 보내도 같다(하루에 한 줄). `left_work` 는 퇴근시키지 않는다 — 앱이 정정 요청으로 보낸다. */
export type AppAttendanceReminderRequest = { response: "still_working" | "left_work" };
export type AppAttendanceReminderSuccess = {
  ok: true;
  reminder: { kind: "recorded"; sessionId: string } | { kind: "refused"; reason: "no_session" | "error" };
};

// ── 요청 파서 ─────────────────────────────────────────────────────────────────────────────────────
// 아는 칸의 모양이 틀리거나 빠지면 거절, 모르는 칸은 무시한다(값은 어디에도 쓰지 않는다).

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BAD = { ok: false } as const;

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}
const uuidOf = (value: unknown): string | null => (typeof value === "string" && UUID_RE.test(value) ? value.toLowerCase() : null);
const within = (value: unknown, limit: number): value is number => typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= limit;

function parseLocation(value: unknown): Parsed<AppAttendancePunchRequest["location"]> {
  if (value === null) return { ok: true, value: null };
  const location = record(value);
  if (!location) return BAD;
  const { latitude, longitude, accuracy } = location;
  if (!within(latitude, 90) || !within(longitude, 180)) return BAD;
  if (accuracy !== null && !(within(accuracy, Number.MAX_VALUE) && accuracy >= 0)) return BAD;
  return { ok: true, value: { latitude, longitude, accuracy } };
}

export function parseAttendancePunchRequest(body: unknown): Parsed<AppAttendancePunchRequest> {
  const root = record(body);
  if (!root) return BAD;
  const { mode, token, gpsError } = root;
  if (mode !== "in" && mode !== "out") return BAD;
  if (token !== null && (typeof token !== "string" || !token.trim() || token.length > ATTENDANCE_TOKEN_MAX_LENGTH || token.includes("\0"))) return BAD;
  if (gpsError !== null && gpsError !== "denied" && gpsError !== "unavailable") return BAD;
  const location = parseLocation(root.location);
  // 위치가 있으면 오류가 없고, 없으면 까닭이 있다.
  if (!location.ok || (location.value === null) !== (gpsError !== null)) return BAD;
  const basis = uuidOf(root.basis);
  // null 은 「근무가 하나도 없었다」 — 출근에만 뜻이 있다. 빠진 것(undefined)은 null 이 아니다.
  if (basis === null && !(mode === "in" && root.basis === null)) return BAD;
  return { ok: true, value: { mode, token, location: location.value, gpsError, basis } };
}

export function parseAttendanceBreakRequest(body: unknown): Parsed<AppAttendanceBreakRequest> {
  const root = record(body);
  const sessionId = uuidOf(root?.sessionId);
  const action = root?.action;
  const breakCount = root?.breakCount;
  if (!sessionId || (action !== "start" && action !== "end")) return BAD;
  if (typeof breakCount !== "number" || !Number.isSafeInteger(breakCount) || breakCount < 0) return BAD;
  return { ok: true, value: { action, sessionId, breakCount } };
}

export function parseAttendanceReminderRequest(body: unknown): Parsed<AppAttendanceReminderRequest> {
  const response = record(body)?.response;
  if (response !== "still_working" && response !== "left_work") return BAD;
  return { ok: true, value: { response } };
}
