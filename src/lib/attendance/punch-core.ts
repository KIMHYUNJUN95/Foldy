import "server-only";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { readLatestSession, type LatestSession } from "@/lib/attendance/latest-session";
import {
  type AttendanceActionType,
  type AttendanceFailureReason,
  type AttendanceQrTokenRow,
  type AttendanceSiteRow,
  type AttendanceSessionRow,
  isGpsAccuracyTooLow,
  isStaleOpenSession,
} from "@/lib/attendance";
import { dayMinutesLabel, type DayStartSource } from "@/lib/attendance-first-start";
import { checkClockInGate, type ClockInGateResult } from "@/lib/attendance-first-start-server";
import { attendanceOperatingClock, attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { isMonthFinalizedWriteError } from "@/lib/attendance-session-rpc";
import { bestEffortWrite } from "@/lib/db-write-guard";
import { scheduleAttendancePunch } from "@/lib/notifications/sources/attendance-punch";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 출퇴근 찍기의 본체 — 웹 액션(`submitAttendanceScan`)과 앱 API(`POST /api/app/v1/attendance/punches`)가 같이 부른다.
 * 판정 순서 · 저장 줄 · 시도 기록 · 활동 로그 · 알림이 모두 여기 있다(docs/product/24 · 21). 쿠키를 읽거나 심지 않고
 * 화면을 갱신하지 않는다 — 신원 확인과 기억된 기기는 부르는 쪽의 일이다. 저장하는 시각은 늘 서버 시각이다.
 */

type AttendanceSiteWithProperty = AttendanceSiteRow & {
  properties: {
    display_name_ko: string | null;
    display_name_ja: string | null;
    display_name_en: string | null;
  } | null;
};

function localizedSiteName(site: AttendanceSiteWithProperty, locale: string): string {
  const p = site.properties;
  if (p) {
    if (locale === "ja" && p.display_name_ja) return p.display_name_ja;
    if (locale === "en" && p.display_name_en) return p.display_name_en;
    if (p.display_name_ko) return p.display_name_ko;
  }
  return site.name;
}

export type AttendanceScanMode = "in" | "out";

export type AttendanceScanInput = {
  mode: AttendanceScanMode;
  /** 현장 QR 에서 읽은 원문 토큰 문자열(스캔 결과가 없으면 null). */
  token: string | null;
  latitude: number | null;
  longitude: number | null;
  accuracy: number | null;
  /** 클라이언트가 GPS 를 전혀 얻지 못했을 때 설정한다. */
  gpsError: "denied" | "unavailable" | null;
  userAgent?: string | null;
};

export type AttendanceScanSuccess = {
  ok: true;
  kind: AttendanceScanMode;
  siteName: string;
  atIso: string;
  timeLabel: string;
  method: "gps_qr";
  /** 이 조직에서 이 사람의 첫 출근이면 true — 결과 화면이 「첫 출근을 환영해요」를 한 번만 보여 준다(2026-10-14). */
  firstEver?: boolean;
};

export type AttendanceScanFailure = {
  ok: false;
  reason: "gps" | "radius" | "qr" | "open_session" | "no_session" | "open_break" | "stale_session" | "month_finalized" | "too_early" | "error";
  siteName?: string;
  distanceMeters?: number;
  radiusMeters?: number;
  /** `stale_session` — 퇴근을 안 찍고 날짜가 넘어간 근무(이번 퇴근 시도에서 `abandoned` 로 넘어감). 정정 요청 링크용. */
  staleSessionId?: string;
  staleDate?: string;
  /** `too_early` 일 때만 — 아직 출근이 열리지 않음(24 「이른 출근 막기」). */
  tooEarly?: AttendanceTooEarly;
};

export type AttendanceTooEarly = {
  /** 기준 시각(그날 00:00 부터 분)과 출처. */
  startMinutes: number;
  source: DayStartSource;
  /** 여는 시각 `HH:MM` · 절대 시각. */
  opensAtLabel: string;
  opensAtIso: string;
  /** 여는 시각까지 남은 분(1 이상). */
  minutesLeft: number;
};

export type AttendanceScanResult = AttendanceScanSuccess | AttendanceScanFailure;

/** 앱이 `basis` 를 보냈을 때만 나오는 답(docs/planning/23a §7-22). 웹에는 없다. */
export type AttendanceBasisFailure =
  | { ok: false; reason: "already_recorded"; atIso: string; timeLabel: string; siteName: string | null }
  | { ok: false; reason: "state_changed" };

/** 누가 — 부르는 쪽이 서버에서 확인한 세션(또는 기억된 기기)에서만 만든다. 요청에서 받지 않는다. */
export type AttendancePunchActor = {
  organizationId: string;
  userId: string;
  locale: string;
  /** 로그인 없이 기억된 기기로 찍음(웹만). */
  trustedDevice: boolean;
};

const BASIS_SELECT = "id, status, operating_date, clock_out_at, clock_out_site_id, clock_out_method" as const;

/** 근태 시계의 `HH:mm` — 완료 화면의 시각 글자. */
async function clockLabel(organizationId: string, at: Date): Promise<string> {
  return dayMinutesLabel((await attendanceOperatingClock(organizationId, at)).minutes);
}

/** 두 위경도 사이의 대원 거리(미터, haversine). */
function distanceMeters(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371000; // 지구 반지름(m)
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLng = toRad(bLng - aLng);
  const lat1 = toRad(aLat);
  const lat2 = toRad(bLat);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.sin(dLng / 2) ** 2 * Math.cos(lat1) * Math.cos(lat2);
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * `options.basis`(앱만) = 앱이 본 마지막 상태. 출근은 마지막 근무 id(없으면 null), 퇴근은 닫으려는 근무 id.
 * 없으면 웹의 판정 그대로이고 더 읽는 것도 없다.
 */
export async function punchAttendance(
  actor: AttendancePunchActor,
  input: AttendanceScanInput,
  options: { basis: string | null },
): Promise<AttendanceScanResult | AttendanceBasisFailure>;
export async function punchAttendance(actor: AttendancePunchActor, input: AttendanceScanInput): Promise<AttendanceScanResult>;
export async function punchAttendance(
  { organizationId, userId, locale, trustedDevice }: AttendancePunchActor,
  input: AttendanceScanInput,
  { basis }: { basis?: string | null } = {},
): Promise<AttendanceScanResult | AttendanceBasisFailure> {
  const service = getSupabaseServiceClient();
  const actionType: AttendanceActionType = input.mode === "in" ? "clock_in" : "clock_out";
  const deviceInfo = { userAgent: input.userAgent ?? null };
  // 요청을 받은 순간 — 여는 시각 판정 · 지난 근무 판정에 쓴다. 판정한 출근은 이 시각을 그대로 저장한다(분 경계에서 어긋나지 않게).
  const now = new Date();

  async function logAttempt(args: {
    success: boolean;
    failureReason: AttendanceFailureReason | null;
    resolvedSiteId: string | null;
  }) {
    await bestEffortWrite(
      "attendance_attempt_logs: insert",
      service.from("attendance_attempt_logs").insert({
          organization_id: organizationId,
          user_id: userId,
          action_type: actionType,
          method: "gps_qr",
          success: args.success,
          failure_reason: args.failureReason,
          resolved_site_id: args.resolvedSiteId,
          latitude: input.latitude,
          longitude: input.longitude,
          accuracy_meters: input.accuracy,
          device_info: deviceInfo,
        })
    );
  }

  // 打刻 한 번에 로그 한 줄 — 더 읽지 않고, 넣기는 응답 뒤로. 회사 · 사람은 부르는 쪽이 확인한 세션 · 기억된 기기에서만.
  async function logPunch(action: "attendance_clock_in" | "attendance_clock_out", sessionId: string, siteId: string) {
    await logActivityAfterResponse({
      organizationId,
      actorUserId: userId,
      feature: "attendance",
      action,
      targetType: "attendance_session",
      targetId: sessionId,
      metadata: { site_id: siteId, trusted_device: trustedDevice },
    });
  }

  // 열린 근무 · 열린 휴게를 못 읽음 — 근무는 저장하지 않고(시도 기록만) 일반 오류(「다시 시도」)로 돌려준다.
  async function readFailed(what: string, error: { message: string }, site: AttendanceSiteWithProperty): Promise<AttendanceScanFailure> {
    console.error(`[attendance] scan ${what} read failed:`, error.message);
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return { ok: false, reason: "error", siteName: localizedSiteName(site, locale) };
  }

  /** 이미 기록된 것 — 그 근무의 실제 시각 · 장소. 새로 저장하지 않으므로 알림 · 활동 로그도 없다(시도 기록만 웹의 거절과 같은 값으로). */
  async function alreadyRecorded(atIso: string, siteId: string | null, site: AttendanceSiteWithProperty): Promise<AttendanceBasisFailure> {
    await logAttempt({ success: false, failureReason: input.mode === "in" ? "open_session_exists" : null, resolvedSiteId: site.id });
    let recordedSite: AttendanceSiteWithProperty | null = siteId === site.id ? site : null;
    if (siteId && !recordedSite) {
      const res = await service
        .from("attendance_sites")
        .select("*, properties(display_name_ko, display_name_ja, display_name_en)")
        .eq("organization_id", organizationId)
        .eq("id", siteId)
        .maybeSingle();
      if (res.error) console.error("[attendance] scan recorded site read failed:", res.error.message);
      recordedSite = res.data as AttendanceSiteWithProperty | null;
    }
    return {
      ok: false,
      reason: "already_recorded",
      atIso,
      timeLabel: await clockLabel(organizationId, new Date(atIso)),
      siteName: recordedSite ? localizedSiteName(recordedSite, locale) : null,
    };
  }

  async function stateChanged(site: AttendanceSiteWithProperty): Promise<AttendanceBasisFailure> {
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return { ok: false, reason: "state_changed" };
  }

  /**
   * 출근의 `basis`(앱만) — 마지막 근무가 앱이 본 것 그대로인가. null 이면 평소 판정을 이어 간다.
   * 그 뒤에 직접 찍은 열린 오늘 근무가 있으면 이미 기록된 것이고(관리자가 만든 근무면 다시 읽게 한다), 열린 근무 없이 마지막 근무만 다르면(출근 → 퇴근 뒤 늦게 온 옛 요청) 저장하지 않는다.
   */
  async function checkInBasis(open: LatestSession | null, site: AttendanceSiteWithProperty): Promise<AttendanceBasisFailure | AttendanceScanFailure | null> {
    if (basis === undefined) return null;
    const today = await attendanceOperatingDate(organizationId);
    const working = (row: LatestSession | null) => (row?.status === "open" && !isStaleOpenSession(row.operating_date, today) ? row : null);
    const seenOrNew = working(open);
    if (seenOrNew?.id === basis) return null; // 앱도 본 근무 — 아래에서 「이미 근무 중」.
    if (seenOrNew?.clock_in_at && seenOrNew.clock_in_method === "gps_qr") return alreadyRecorded(seenOrNew.clock_in_at, seenOrNew.clock_in_site_id, site);
    const latest = await readLatestSession(service, organizationId, userId);
    if (!latest.ok) return readFailed("latest session", latest.error, site);
    if ((latest.row?.id ?? null) === basis) return null;
    // 열린 근무를 읽은 바로 뒤에 들어간 출근.
    const justOpened = working(latest.row);
    if (justOpened?.clock_in_at && justOpened.clock_in_method === "gps_qr") return alreadyRecorded(justOpened.clock_in_at, justOpened.clock_in_site_id, site);
    return stateChanged(site);
  }

  /**
   * 퇴근의 `basis`(앱만) — 지금 열린 근무가 닫으려는 근무가 아닐 때. null 이면 평소 판정(「출근 기록 없음」)을 이어 간다.
   * 「이미 퇴근됨」은 **그 근무를 오늘 직접 찍어 퇴근했고 그 뒤 새 근무가 없을 때만**이다. 아니면 지금 일하는 사람에게 「퇴근 완료」라
   * 말하게 된다(옛 화면 · 어제 화면 · 관리자가 넣은 시각) — 그때는 다시 읽게 한다.
   */
  async function checkOutBasis(sessionId: string, site: AttendanceSiteWithProperty): Promise<AttendanceBasisFailure | AttendanceScanFailure | null> {
    const mine = () => service.from("attendance_sessions").select(BASIS_SELECT).eq("organization_id", organizationId).eq("user_id", userId);
    // 열린 근무도 새로 읽는다 — 앞서 읽은 뒤에 새 출근이 들어왔을 수 있다.
    const [basisRes, openRes] = await Promise.all([mine().eq("id", sessionId).maybeSingle(), mine().eq("status", "open").maybeSingle()]);
    const error = basisRes.error ?? openRes.error;
    if (error) return readFailed("basis session", error, site);
    if (openRes.data) return stateChanged(site);
    const seen = basisRes.data;
    if (!seen) return null;
    if (seen.status === "abandoned") return staleRefusal(seen, site);
    const today = await attendanceOperatingDate(organizationId);
    if (seen.status === "completed" && seen.operating_date === today && seen.clock_out_method === "gps_qr" && seen.clock_out_at) {
      return alreadyRecorded(seen.clock_out_at, seen.clock_out_site_id, site);
    }
    return stateChanged(site);
  }

  /** 지난 근무는 지금 시각으로 닫지 않는다 — 정정할 근무와 날짜를 준다. */
  async function staleRefusal(stale: Pick<AttendanceSessionRow, "id" | "operating_date">, site: AttendanceSiteWithProperty): Promise<AttendanceScanFailure> {
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return {
      ok: false,
      reason: "stale_session",
      siteName: localizedSiteName(site, locale),
      staleSessionId: stale.id,
      staleDate: stale.operating_date,
    };
  }

  // 1) QR 토큰이 있어야 하고 이 조직의 활성 토큰이어야 한다.
  if (!input.token) {
    await logAttempt({ success: false, failureReason: "qr_scan_failed", resolvedSiteId: null });
    return { ok: false, reason: "qr" };
  }

  const tokenRes = await service
    .from("attendance_qr_tokens")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("token", input.token)
    .eq("is_active", true)
    .maybeSingle();
  const tokenRow = tokenRes.data as AttendanceQrTokenRow | null;
  if (tokenRes.error || !tokenRow) {
    await logAttempt({ success: false, failureReason: "qr_invalid", resolvedSiteId: null });
    // 읽기 실패는 잘못된 QR 이 아니다 — 다시 시도하면 된다.
    return { ok: false, reason: tokenRes.error ? "error" : "qr" };
  }

  // 2) 토큰이 가리키는 사업장을 찾는다. 같은 조직에 있고 활성이어야 한다.
  const siteRes = await service
    .from("attendance_sites")
    .select("*, properties(display_name_ko, display_name_ja, display_name_en)")
    .eq("organization_id", organizationId)
    .eq("id", tokenRow.site_id)
    .maybeSingle();
  const site = siteRes.data as AttendanceSiteWithProperty | null;
  if (siteRes.error || !site || !site.is_active) {
    await logAttempt({ success: false, failureReason: "qr_invalid", resolvedSiteId: tokenRow.site_id });
    return { ok: false, reason: siteRes.error ? "error" : "qr" };
  }

  // 3) 세션 상태 선행 검증 (2026-07-31).
  //
  // 열린 근무가 있는지 / 없는지는 **위치와 무관한 사실**이다. 예전에는 GPS·반경을 먼저 보느라,
  // 이미 출근한 사람이 다른 현장 QR 을 찍으면 "허용 범위 밖"이라고 안내했다. 그 안내를 믿고
  // 현장 안으로 걸어 들어가 다시 찍어도 결과는 같다(이미 출근 중이므로). 사용자를 헛걸음시키는
  // 안내라서, 위치와 무관하게 이미 결정된 실패는 여기서 먼저 돌려준다.
  const openSessionRes = await service
    .from("attendance_sessions")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("user_id", userId)
    .eq("status", "open")
    .maybeSingle();
  // 못 읽었으면 근무 중인지 알 수 없다 — 「근무 없음」으로 보고 저장하거나 안내하지 않는다.
  if (openSessionRes.error) return readFailed("open session", openSessionRes.error, site);
  let openSession = openSessionRes.data as AttendanceSessionRow | null;

  // 지난 운영일의 미퇴근은 **오늘 출근을 막지 않는다**(2026-08-04).
  //
  // 열린 근무는 사용자당 하나인데 그 제약이 날짜를 보지 않아서, 어제 퇴근을 깜빡한 것 하나가
  // 오늘 현장에 나온 사람의 출근을 통째로 막고 있었다(실제로 20일간 막힌 사례). 기록이 지저분한
  // 것보다 일을 시작하지 못하는 쪽이 훨씬 나쁘다. 그래서 지난 운영일 세션은 `abandoned` 로 옮기고
  // 진행한다.
  //
  // `clock_out_at` 은 채우지 않는다 — 시각을 추측하면 그 값이 그대로 급여가 된다. 대신 월 마감
  // 판정이 `abandoned` 를 미해소로 세므로, 관리자가 정리하기 전에는 그 달을 닫을 수 없다.
  //
  // 퇴근도 같다(2026-10-21) — 근무는 자정을 넘기지 않으므로, 지난 운영일의 근무를 지금 시각으로 닫으면
  // 며칠짜리 근무가 된다(실제 866시간). 퇴근 시각은 정정 요청으로 받는다.
  let isStaleSession = openSession !== null && isStaleOpenSession(openSession.operating_date, await attendanceOperatingDate(organizationId));

  // 앱이 본 상태와 다르면 여기서 끝난다 — 지난 근무를 넘기거나 다른 근무를 닫기 전에.
  if (input.mode === "in") {
    const conflict = await checkInBasis(openSession, site);
    if (conflict) return conflict;
  } else if (basis && openSession?.id !== basis) {
    const conflict = await checkOutBasis(basis, site);
    if (conflict) return conflict;
  }

  // 이른 출근 막기(24) — 출근에서만, 지난 근무를 `abandoned` 로 넘기는 일과 위치 확인보다 먼저. 거절이면 아무 근무도 안 바뀐다.
  // 오늘 이미 열린 근무가 있으면 건너뛴다(아래 「이미 출근 중」 안내가 먼저).
  let gate: ClockInGateResult = { kind: "off" };
  if (input.mode === "in" && (!openSession || isStaleSession)) {
    const clock = await attendanceOperatingClock(organizationId, now);
    gate = await checkClockInGate(service, organizationId, userId, now, clock);
    // 켜진 회사는 지난 근무도 판정한 그 순간의 날짜로 가린다 — 읽는 사이 자정을 넘겨도 저장할 날짜와 어긋나지 않는다.
    if (openSession && gate.kind !== "off") isStaleSession = isStaleOpenSession(openSession.operating_date, clock.date);
    if (gate.kind === "too_early" && (!openSession || isStaleSession)) {
      await logAttempt({ success: false, failureReason: "too_early", resolvedSiteId: site.id });
      return {
        ok: false,
        reason: "too_early",
        siteName: localizedSiteName(site, locale),
        tooEarly: {
          startMinutes: gate.start.minutes,
          source: gate.start.source,
          opensAtLabel: dayMinutesLabel(gate.opensAtMinutes),
          opensAtIso: gate.opensAtIso,
          minutesLeft: gate.minutesLeft,
        },
      };
    }
  }

  let staleSession: AttendanceSessionRow | null = null;
  if (openSession && isStaleSession) {
    staleSession = openSession;
    const abandoned = await service
      .from("attendance_sessions")
      .update({ status: "abandoned", abandoned_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("id", openSession.id)
      .eq("status", "open"); // 동시 요청이 먼저 닫았으면 아무것도 하지 않는다.
    // 전환에 실패해도 출근을 막지 않는다 — 아래 insert 가 유니크 위반으로 걸러 준다.
    if (!abandoned.error) openSession = null;
  }

  if (input.mode === "out" && staleSession) return staleRefusal(staleSession, site);

  if (input.mode === "in") {
    // 한 사람당 열린 근무는 하나다(같은 운영일 기준).
    if (openSession) {
      await logAttempt({ success: false, failureReason: "open_session_exists", resolvedSiteId: site.id });
      return { ok: false, reason: "open_session", siteName: localizedSiteName(site, locale) };
    }
  } else {
    if (!openSession) {
      // "열린 근무 없음"에 해당하는 failure_reason enum 값이 없어 reason 은 null 로 기록한다.
      await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
      return { ok: false, reason: "no_session", siteName: localizedSiteName(site, locale) };
    }
    // 원칙: 휴게가 열려 있으면 퇴근을 막는다. 휴게를 자동으로 닫지 않는다.
    const openBreakRes = await service
      .from("attendance_breaks")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("session_id", openSession.id)
      .is("ended_at", null)
      .maybeSingle();
    // 못 읽었으면 휴게 중일 수 있다. 닫힌 근무에 열린 휴게가 남으면 급여가 퇴근까지를 휴게로 뺀다.
    if (openBreakRes.error) return readFailed("open break", openBreakRes.error, site);
    if (openBreakRes.data) {
      await logAttempt({ success: false, failureReason: "open_break_blocks_clock_out", resolvedSiteId: site.id });
      return { ok: false, reason: "open_break", siteName: localizedSiteName(site, locale) };
    }
  }

  // 3-1) 마감된 달에는 打刻하지 않는다(2026-10-26). 마감 스냅숏이 급여 금액으로 굳어 있어서, 그 달에 근무가
  // 더 생기면 마감 금액과 기록이 어긋난다. 관리자가 마감을 풀어야 기록할 수 있다.
  // 출근만 막는다 — 이미 시작한 근무의 퇴근까지 막으면 그 근무가 다음 날 abandoned 로 남아 정정만 늘어난다.
  if (input.mode === "in") {
    // 판정을 마친 출근은 저장할 그 순간의 달, 나머지는 지금의 달.
    const ym = (await attendanceOperatingDate(organizationId, gate.kind === "open" ? now : new Date())).slice(0, 7);
    const finalized = await service
      .from("attendance_month_snapshots")
      .select("id")
      .eq("organization_id", organizationId)
      .eq("user_id", userId)
      .eq("target_month", `${ym}-01`)
      .eq("status", "finalized")
      .limit(1);
    // 못 읽었다고 출근을 막지 않는다 — 마감된 달이면 DB 트리거가 아래 저장을 거절한다.
    if (finalized.error) console.error("[attendance] scan month snapshot read failed:", finalized.error.message);
    if ((finalized.data ?? []).length > 0) {
      await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
      return { ok: false, reason: "month_finalized", siteName: localizedSiteName(site, locale) };
    }
  }

  // 4) GPS 는 필수.
  if (input.gpsError || input.latitude == null || input.longitude == null) {
    await logAttempt({
      success: false,
      failureReason: input.gpsError === "denied" ? "gps_denied" : "gps_unavailable",
      resolvedSiteId: site.id,
    });
    return { ok: false, reason: "gps", siteName: localizedSiteName(site, locale) };
  }

  // 4-1) 위치 오차가 너무 크면 믿지 않는다(2026-11-11, 상한 `ATTENDANCE_GPS_MAX_ACCURACY_METERS`). 오차 1km 짜리 위치는
  // 반경 검사를 우연히 통과할 수 있다. 화면은 GPS 실패와 같은 안내(다시 시도)를 보여 준다.
  if (isGpsAccuracyTooLow(input.accuracy)) {
    await logAttempt({ success: false, failureReason: "gps_inaccurate", resolvedSiteId: site.id });
    return { ok: false, reason: "gps", siteName: localizedSiteName(site, locale) };
  }

  // 5) GPS 가 사업장의 허용 반경 안이어야 한다.
  const dist = distanceMeters(site.latitude, site.longitude, input.latitude, input.longitude);
  if (dist > site.allowed_radius_meters) {
    await logAttempt({ success: false, failureReason: "outside_radius", resolvedSiteId: site.id });
    return {
      ok: false,
      reason: "radius",
      siteName: localizedSiteName(site, locale),
      distanceMeters: Math.round(dist),
      radiusMeters: site.allowed_radius_meters,
    };
  }

  // 위에서 확인한 뒤 판정하는 동안 다른 요청이 출근 → 퇴근까지 끝냈을 수 있다(그러면 유일 색인이 막지 못한다) — 저장 바로 앞에서 한 번 더.
  if (input.mode === "in") {
    const conflict = await checkInBasis(null, site);
    if (conflict) return conflict;
  }

  // 여는 시각을 실제로 판정한 출근만 그 순간을 저장한다. 꺼진 회사 · 읽기 실패로 허용한 출근 · 퇴근은 쓰기 직전 시각.
  const savedAt = gate.kind === "open" ? now : new Date();
  const nowIso = savedAt.toISOString();

  if (input.mode === "in") {
    // 열린 근무 검사는 위 3)에서 이미 끝났다.
    const insertRes = await service
      .from("attendance_sessions")
      .insert({
        // 켜진 회사만 — 꺼진 회사는 키를 아예 넣지 않아 새 칸이 없는 DB 에서도 출근된다.
        ...(gate.kind === "open" ? { first_start_minutes: gate.start.minutes, first_start_source: gate.start.source } : {}),
        organization_id: organizationId,
        user_id: userId,
        operating_date: await attendanceOperatingDate(organizationId, savedAt),
        status: "open",
        review_state: "normal",
        clock_in_at: nowIso,
        clock_in_site_id: site.id,
        clock_in_method: "gps_qr",
        clock_in_qr_token_id: tokenRow.id,
        clock_in_latitude: input.latitude,
        clock_in_longitude: input.longitude,
        clock_in_accuracy_meters: input.accuracy,
        clock_in_device_info: deviceInfo,
      })
      .select("id")
      .single();
    if (insertRes.error) {
      // 두 번 누른 출근이 거의 동시에 들어오면 열린 근무 유니크 인덱스가 두 번째를 막는다 — 오류가 아니라 「이미 출근 중」.
      if ((insertRes.error as { code?: string }).code === "23505") {
        // 앱은 먼저 들어간 그 출근을 돌려준다. 다른 회사의 열린 근무가 막은 것이면(색인은 사람당 하나) 마지막 근무가 그대로라 아래로 간다.
        const conflict = await checkInBasis(null, site);
        if (conflict) return conflict;
        await logAttempt({ success: false, failureReason: "open_session_exists", resolvedSiteId: site.id });
        return { ok: false, reason: "open_session", siteName: localizedSiteName(site, locale) };
      }
      await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
      const reason = isMonthFinalizedWriteError(insertRes.error) ? "month_finalized" : "error";
      return { ok: false, reason, siteName: localizedSiteName(site, locale) };
    }

    await logAttempt({ success: true, failureReason: null, resolvedSiteId: site.id });
    await logPunch("attendance_clock_in", (insertRes.data as { id: string }).id, site.id);
    scheduleAttendancePunch({ organizationId, sessionId: (insertRes.data as { id: string }).id, kind: "in" });
    // 첫 출근 = 방금 넣은 것 말고 이 조직에 내 근무 기록이 없음. 세는 데 실패하면 평소 화면(false).
    const { count: sessionCount } = await service
      .from("attendance_sessions")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("user_id", userId);
    return {
      ok: true,
      kind: "in",
      firstEver: sessionCount === 1,
      siteName: localizedSiteName(site, locale),
      atIso: nowIso,
      timeLabel: await clockLabel(organizationId, savedAt),
      method: "gps_qr",
    };
  }

  // 퇴근: 열린 근무와 휴게 검사는 위 3)에서 끝났다. (타입 좁히기용 방어 — 여기 도달할 수 없다.)
  if (!openSession) {
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return { ok: false, reason: "no_session", siteName: localizedSiteName(site, locale) };
  }
  const open = openSession;

  // 자정을 넘긴 근무는 위에서 `stale_session` 으로 걸러졌다 — 여기 오는 근무는 모두 오늘 운영일이다.
  const updateRes = await service
    .from("attendance_sessions")
    .update({
      status: "completed",
      clock_out_at: nowIso,
      clock_out_site_id: site.id,
      clock_out_method: "gps_qr",
      clock_out_qr_token_id: tokenRow.id,
      clock_out_latitude: input.latitude,
      clock_out_longitude: input.longitude,
      clock_out_accuracy_meters: input.accuracy,
      clock_out_device_info: deviceInfo,
    })
    .eq("organization_id", organizationId)
    .eq("id", open.id)
    .eq("status", "open")
    .select("id");
  if (updateRes.error) {
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return { ok: false, reason: "error", siteName: localizedSiteName(site, locale) };
  }
  // 0행 = 같은 퇴근이 먼저 처리됐다(두 번 누름). 성공으로 기록하지 않는다.
  if (!updateRes.data || updateRes.data.length === 0) {
    const conflict = basis ? await checkOutBasis(basis, site) : null;
    if (conflict) return conflict;
    await logAttempt({ success: false, failureReason: null, resolvedSiteId: site.id });
    return { ok: false, reason: "no_session", siteName: localizedSiteName(site, locale) };
  }

  await logAttempt({ success: true, failureReason: null, resolvedSiteId: site.id });
  await logPunch("attendance_clock_out", open.id, site.id);
  scheduleAttendancePunch({ organizationId, sessionId: open.id, kind: "out" });
  return {
    ok: true,
    kind: "out",
    siteName: localizedSiteName(site, locale),
    atIso: nowIso,
    timeLabel: await clockLabel(organizationId, savedAt),
    method: "gps_qr",
  };
}
