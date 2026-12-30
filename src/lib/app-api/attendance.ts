import "server-only";

import { requireAppSession, type AppRequestContext } from "@/lib/app-api/auth";
import { loadAppBuildingCatalog } from "@/lib/app-api/building-catalog";
import {
  ATTENDANCE_SESSION_STATES,
  parseAttendanceBreakRequest,
  parseAttendancePunchRequest,
  parseAttendanceReminderRequest,
  type AppAttendanceBreakReason,
  type AppAttendanceBreakSuccess,
  type AppAttendanceClock,
  type AppAttendanceGate,
  type AppAttendanceLastSession,
  type AppAttendancePunch,
  type AppAttendancePunchReason,
  type AppAttendancePunchSuccess,
  type AppAttendanceReminderSuccess,
  type AppAttendanceSection,
  type AppAttendanceStartSource,
  type AppAttendanceSuccess,
} from "@/lib/app-api/contract/attendance";
import { appError, appJson, readJsonBody } from "@/lib/app-api/respond";
import { yenMark } from "@/components/mobile/payroll/payroll-format";
import { isStaleOpenSession } from "@/lib/attendance";
import { endAttendanceBreak, startAttendanceBreak, type BreakActionResult } from "@/lib/attendance/break-core";
import { readAbandonedSessions, readOpenSessionReminder, readOwnResidenceCard, readOwnWeeklyLimit } from "@/lib/attendance/home-reads";
import { readLatestSession } from "@/lib/attendance/latest-session";
import { punchAttendance, type AttendanceBasisFailure, type AttendanceScanFailure, type AttendanceScanResult } from "@/lib/attendance/punch-core";
import { answerOpenSessionReminder, type ReminderResult } from "@/lib/attendance/reminder-core";
import { clockInOpensAt, dayMinutesLabel, type DayStartSource } from "@/lib/attendance-first-start";
import { loadEarlyClockInSettings, loadMobileClockInGate } from "@/lib/attendance-first-start-server";
import { attendanceOperatingClock, attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { getMonthlyPayView } from "@/lib/attendance-pay";
import { getCurrentOpenSession } from "@/lib/attendance-sessions";
import { buildingNamesFor, EMPTY_BUILDING_NAMES } from "@/lib/buildings/catalog-model";
import { formatTokyoDateTitle } from "@/lib/home-date-title";
import { hasOrganizationContext } from "@/lib/session-context";
import { residenceCardNotice } from "@/lib/staff-documents/expiry";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 앱 근태 API 의 몸통 — route 파일은 이 함수들만 부른다(docs/planning/23a §7-22). 판정 · 저장은 웹 액션과 같은 본체
 * (`src/lib/attendance/*-core.ts`)가 하고, 여기는 세션 · 입력 검사 · 계약 모양으로 옮기기만 한다.
 *
 * 회사 · 사람은 토큰으로 만든 세션에서만 온다(근태 표는 서비스 클라이언트로 읽으므로 모든 조회에 두 값이 들어간다).
 * 위치 · QR 토큰 · 급여 숫자는 기록하지 않는다. 기억된 기기 쿠키는 읽지도 심지도 않는다.
 */

type Section<T> = AppAttendanceSection<T>;
const EMPTY = { status: "empty" } as const;
const ERROR = { status: "error" } as const;
const ok = <T,>(data: T): Section<T> => ({ status: "ok", data });
const okOrEmpty = <T,>(data: T | null): Section<T> => (data === null ? EMPTY : ok(data));

// 계약 폴더는 서버 타입을 가져올 수 없어 값을 손으로 적었다. 한쪽만 바뀌면 여기서 `tsc` 가 멈춘다.
type Exact<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
type ReasonOf<T> = Extract<T, { ok: false }> extends { reason: infer R } ? R : never;
const CONTRACT_MATCHES_SERVER: [
  Exact<AppAttendanceStartSource, DayStartSource>,
  Exact<AppAttendancePunchReason, AttendanceScanFailure["reason"] | "state_changed">,
  Exact<AppAttendanceBreakReason, ReasonOf<BreakActionResult> | "state_changed">,
  Exact<Extract<AppAttendanceReminderSuccess["reminder"], { kind: "refused" }>["reason"], ReasonOf<ReminderResult>>,
] = [true, true, true, true];
void CONTRACT_MATCHES_SERVER;

function logFailure(what: string, error: unknown) {
  // 오류 이름만 — 메시지에 값이 섞일 수 있다.
  console.error("[app-api] attendance failed", { what, name: error instanceof Error ? error.name : typeof error });
}

/** 구역 하나를 읽는다 — 던지거나 `failed()` 를 부르면 그 구역만 `error`. */
async function section<T>(name: string, read: (failed: () => void) => Promise<Section<T>>): Promise<Section<T>> {
  let readFailed = false;
  try {
    const result = await read(() => {
      readFailed = true;
    });
    if (!readFailed) return result;
    logFailure(name, null);
  } catch (error) {
    logFailure(name, error);
  }
  return ERROR;
}

async function allow(request: Request, level: "read" | "strict"): Promise<{ ok: true; value: AppRequestContext } | { ok: false; response: Response }> {
  const context = await requireAppSession(request, level);
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  return context;
}

/** `YYYY-MM-DD` → 보는 사람 언어의 「12월 16일」. 달력 날짜라 시간대가 없다(웹 완료 화면과 같은 글자). */
const dayLabel = (date: string, locale: string) =>
  new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", day: "numeric" }).format(new Date(`${date}T00:00:00Z`));

/** 기록된 순간의 근태 날짜 글자(「12월 16일 수요일」). 글자를 못 만들어도 이미 저장된 찍기의 답은 그대로 나가야 한다. */
async function recordedDate(organizationId: string, atIso: string, locale: string): Promise<{ dateLabel?: string }> {
  try {
    const date = await attendanceOperatingDate(organizationId, new Date(atIso));
    return { dateLabel: new Intl.DateTimeFormat(locale, { timeZone: "UTC", month: "long", day: "numeric", weekday: "long" }).format(new Date(`${date}T00:00:00Z`)) };
  } catch (error) {
    logFailure("punchDate", error);
    return {};
  }
}

/** `GET /attendance` — 웹 근태 홈(`/mobile/attendance`)과 같은 값. 서로 기대지 않는 읽기는 동시에. */
export async function handleAttendance(request: Request): Promise<Response> {
  const allowed = await allow(request, "read");
  if (!allowed.ok) return allowed.response;
  const { session } = allowed.value;
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const locale = session.user.preferredLanguage;
  const service = getSupabaseServiceClient();
  const now = new Date();
  const today = await attendanceOperatingDate(organizationId, now);

  const clockPromise = section<AppAttendanceClock>("clock", async (failed) => {
    const open = await getCurrentOpenSession(organizationId, userId, locale, {
      onReadError: failed,
      // 이름을 못 읽으면 웹처럼 저장된 이름 그대로.
      buildingNames: loadAppBuildingCatalog(session).then(({ catalog }) => (catalog.all.length === 0 ? EMPTY_BUILDING_NAMES : buildingNamesFor(catalog.all, locale))),
      now,
    });
    if (!open) return EMPTY;
    return ok({
      state: open.openBreakStartedAt ? "on_break" : "working",
      sessionId: open.id,
      clockInAt: open.clockInAt,
      clockInTimeLabel: open.clockInTimeLabel,
      siteName: open.siteName,
      openBreakStartedAt: open.openBreakStartedAt,
      openBreakTimeLabel: open.openBreakStartedAt
        ? dayMinutesLabel((await attendanceOperatingClock(organizationId, new Date(open.openBreakStartedAt))).minutes)
        : null,
      closedBreakSeconds: open.closedBreakSeconds,
      breakCount: open.breakCount,
    });
  });
  // 재류카드 한 줄로 두 안내(만료 · 주 28시간 대상)를 가른다.
  const cardPromise = readOwnResidenceCard(service, organizationId, userId, now);
  cardPromise.catch(() => undefined); // 실패는 아래 두 구역이 각각 알린다.

  // 마지막 근무 한 줄로 두 구역(`basis` · 그 근무의 상태)을 만든다 — 따로 읽으면 서로 다른 근무를 말할 수 있다.
  const latestPromise = readLatestSession(service, organizationId, userId);
  latestPromise.catch(() => undefined); // 실패는 아래 두 구역이 각각 알린다.

  const [clock, lastSessionId, lastSession, gate, reminder, abandoned, weekly, idCard, month] = await Promise.all([
    clockPromise,
    section<string>("lastSession", async (failed) => {
      const latest = await latestPromise;
      if (!latest.ok) {
        failed();
        return EMPTY;
      }
      return okOrEmpty(latest.row?.id ?? null);
    }),
    section<AppAttendanceLastSession>("lastSessionState", async (failed) => {
      const latest = await latestPromise;
      if (!latest.ok) failed();
      if (!latest.ok || !latest.row) return EMPTY;
      const { id, status, operating_date: date, clock_out_at: out } = latest.row;
      const state = ATTENDANCE_SESSION_STATES.find((known) => known === status);
      if (!state) {
        failed(); // 계약에 없는 상태 — 앱이 단정하지 않게 한다.
        return EMPTY;
      }
      const clockOutAt = status === "completed" && out ? new Date(out) : null;
      return ok({
        sessionId: id,
        state: status === "open" && isStaleOpenSession(date, today) ? "abandoned" : state,
        dateLabel: dayLabel(date, locale),
        clockOutAt: clockOutAt?.toISOString() ?? null,
        clockOutTimeLabel: clockOutAt ? dayMinutesLabel((await attendanceOperatingClock(organizationId, clockOutAt)).minutes) : null,
      });
    }),
    section<AppAttendanceGate>("gate", async (failed) => {
      // 웹처럼 출근 전에만 보인다. 읽기 함수는 실패도 null 이라, 켜진 회사에서 null 이면 실패다.
      const [current, settings] = await Promise.all([clockPromise, loadEarlyClockInSettings(service, organizationId)]);
      if (current.status !== "empty" || !settings.enabled) return EMPTY;
      const view = await loadMobileClockInGate(service, organizationId, userId, now);
      if (!view) {
        failed();
        return EMPTY;
      }
      return ok({
        ...view,
        opensAtLabel: dayMinutesLabel(clockInOpensAt(view.startMinutes, view.openMinutes)),
        startLabel: dayMinutesLabel(view.startMinutes),
      });
    }),
    section<{ sessionId: string; timeLabel: string }>("reminder", async (failed) => {
      const current = await clockPromise;
      if (current.status === "error") failed();
      if (current.status !== "ok") return EMPTY;
      const timeLabel = await readOpenSessionReminder(service, organizationId, userId, today, now);
      return timeLabel ? ok({ sessionId: current.data.sessionId, timeLabel }) : EMPTY;
    }),
    section<{ sessionId: string; operatingDate: string }[]>("abandoned", async () => {
      const rows = await readAbandonedSessions(service, organizationId, userId, today);
      return rows.length ? ok(rows) : EMPTY;
    }),
    section<{ status: "over" | "near"; minutes: number }>("weekly", async () =>
      okOrEmpty(await readOwnWeeklyLimit(organizationId, userId, await cardPromise, now)),
    ),
    section<{ kind: "expired" } | { kind: "expiring"; days: number }>("idCard", async () => okOrEmpty(residenceCardNotice((await cardPromise).daysLeft))),
    section<{ hours: string | null; pay: string | null }>("month", async () => {
      // strict — 못 읽은 휴게 · 시급을 0으로 본 금액을 보이지 않는다.
      const view = await getMonthlyPayView(organizationId, userId, today.slice(0, 7), locale, { strict: true });
      if (view.salariedOnly) return EMPTY;
      const paid = view.totalPaidMinutes;
      const hours = paid > 0 ? `${String(Math.floor(paid / 60)).padStart(2, "0")}:${String(paid % 60).padStart(2, "0")}` : null;
      const gross = view.finalization?.gross ?? view.expectedGross;
      const pay = gross > 0 ? yenMark(gross) : null;
      return hours || pay ? ok({ hours, pay }) : EMPTY;
    }),
  ]);

  return appJson({
    ok: true,
    serverNow: now.toISOString(),
    today,
    todayLabel: formatTokyoDateTitle(locale, now),
    clock,
    lastSessionId,
    lastSession,
    gate,
    reminder,
    abandoned,
    weekly,
    idCard,
    month,
  } satisfies AppAttendanceSuccess);
}

/** 기록에 남길 기기 — 서버가 받은 머리말로 만든다(요청 몸통의 값은 쓰지 않는다). */
function deviceOf({ client }: AppRequestContext, request: Request): string | null {
  const agent = request.headers.get("user-agent")?.trim().slice(0, 400) || null;
  const app = client ? `Foldy ${client.platform}/${client.version}` : null;
  return [app, agent].filter(Boolean).join(" ") || null;
}

function toPunch(result: AttendanceScanResult | AttendanceBasisFailure, mode: "in" | "out", locale: string): AppAttendancePunch {
  if (result.ok) {
    return { kind: "recorded", mode: result.kind, at: result.atIso, timeLabel: result.timeLabel, siteName: result.siteName, firstEver: result.firstEver === true };
  }
  if (result.reason === "already_recorded") {
    return { kind: "already_recorded", mode, at: result.atIso, timeLabel: result.timeLabel, siteName: result.siteName };
  }
  if (result.reason === "state_changed") return { kind: "refused", reason: "state_changed" };
  const { reason, siteName, distanceMeters, radiusMeters, staleSessionId, staleDate, tooEarly } = result;
  return {
    kind: "refused",
    reason,
    ...(siteName === undefined ? {} : { siteName }),
    ...(distanceMeters === undefined ? {} : { distanceMeters }),
    ...(radiusMeters === undefined ? {} : { radiusMeters }),
    ...(staleSessionId && staleDate ? { staleSession: { id: staleSessionId, operatingDate: staleDate, dateLabel: dayLabel(staleDate, locale) } } : {}),
    ...(tooEarly ? { tooEarly: { ...tooEarly, startLabel: dayMinutesLabel(tooEarly.startMinutes) } } : {}),
  };
}

/** 쓰기 공통 — 토큰(strict) → 입력 → 본체. 본체가 던지면(연결 끊김) `failed` 500: 저장됐는지 모르니 앱은 다시 읽는다. */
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

/** `POST /attendance/punches` */
export function handleAttendancePunch(request: Request): Promise<Response> {
  return write(request, "punch", parseAttendancePunchRequest, async (context, { mode, token, location, gpsError, basis }) => {
    const { organization, user } = context.session;
    const result = await punchAttendance(
      { organizationId: organization.id, userId: user.id, locale: user.preferredLanguage, trustedDevice: false },
      {
        mode,
        token,
        latitude: location?.latitude ?? null,
        longitude: location?.longitude ?? null,
        accuracy: location?.accuracy ?? null,
        gpsError,
        userAgent: deviceOf(context, request),
      },
      { basis },
    );
    const punch = toPunch(result, mode, user.preferredLanguage);
    const dated = punch.kind === "refused" ? punch : { ...punch, ...(await recordedDate(organization.id, punch.at, user.preferredLanguage)) };
    return appJson({ ok: true, punch: dated } satisfies AppAttendancePunchSuccess);
  });
}

/** `POST /attendance/breaks` */
export function handleAttendanceBreak(request: Request): Promise<Response> {
  return write(request, "break", parseAttendanceBreakRequest, async ({ session }, { action, ...basis }) => {
    const actor = { organizationId: session.organization.id, userId: session.user.id };
    const result = await (action === "start" ? startAttendanceBreak : endAttendanceBreak)(actor, basis);
    return appJson({
      ok: true,
      break: result.ok ? { kind: "recorded", action } : result.reason === "already_recorded" ? { kind: "already_recorded", action } : { kind: "refused", reason: result.reason },
    } satisfies AppAttendanceBreakSuccess);
  });
}

/** `PUT /attendance/reminder` */
export function handleAttendanceReminder(request: Request): Promise<Response> {
  return write(request, "reminder", parseAttendanceReminderRequest, async ({ session }, { response }) => {
    const result = await answerOpenSessionReminder({ organizationId: session.organization.id, userId: session.user.id }, response);
    return appJson({
      ok: true,
      reminder: result.ok ? { kind: "recorded", sessionId: result.sessionId } : { kind: "refused", reason: result.reason },
    } satisfies AppAttendanceReminderSuccess);
  });
}
