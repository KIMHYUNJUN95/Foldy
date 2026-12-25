/**
 * 유라 관리자 근태 · 연차 · 교통비 읽기(Y5-7a) — 문서 51c 「Y5-7a 에서 정한 세부」.
 *
 * 1. **읽기만 한다.** 승인 · 반려 · 수기 입력 · 마감 함수는 부르지 않는다.
 * 2. **자료를 읽기 전에 권한을 DB 에서 다시 본다** — 화면과 같은 판정(`attendanceCan` · `isSessionLeaveApprover`). 명단만 화면처럼 세션의 관리자 웹 접근.
 *    본체 가운데 가드가 없는 것(명단 · 검토 목록 · 연차 잔여)과, 권한을 보기 전에 읽기 시작하는 것(직원 한 달)이 있어서다.
 * 3. **값은 화면 본체의 것.** 수 · 순서 · 시각 글자를 다시 계산하지 않는다.
 * 4. **실패는 던진다.** 본체가 읽기 실패를 빈 목록 · 「—」 · 「?」로 바꾸는 곳은 같은 조건의 가벼운 읽기(확인 읽기)로 드러낸다.
 * 5. **금액은 교통비만.** 급여 · 시급 · 위치 · 기기 · 인증 방식 · 전화 · 비상 연락처 · 사진 주소는 여기서 버린다. 글 · 이름 · 장소는 가린 뒤 나간다.
 */
import "server-only";

import { loadAdminTransportDetail, loadSessionAuditTrail } from "@/app/admin/attendance/actions";
import { hasAdminWebAccess } from "@/config/capabilities";
import { getAdminAttendanceCorrections, getAdminAttendanceTransport, getAdminStaffDetail, listActiveAttendanceStaff } from "@/lib/admin-attendance";
import { listAdminLeaveBalances } from "@/lib/annual-leave-admin-server";
import { getAdminLeaveApprovalDetail, getAdminLeaveQueue, isSessionLeaveApprover, type LeaveQueueItem } from "@/lib/annual-leave-approvals-server";
import { tokyoToday } from "@/lib/annual-leave";
import { ATTENDANCE_NEEDS_REVIEW_STATES, needsReviewRow } from "@/lib/attendance";
import { loadEarlyClockInSettings } from "@/lib/attendance-first-start-server";
import { attendanceOperatingDate } from "@/lib/attendance-operating-date";
import { attendanceCan, getAttendanceReviewQueue, type AttendanceCapability } from "@/lib/attendance-review";
import { getAttendanceRoster } from "@/lib/attendance-roster";
import { localizeAttendanceSiteName, type AttendanceSiteDisplayRow } from "@/lib/attendance-site-display";
import { getOrgBuildingNames } from "@/lib/buildings/catalog";
import { isHourlyOn } from "@/lib/employment-type";
import { loadEmploymentHistoryByUser } from "@/lib/employment-type-server";
import { resolveDayParam } from "@/lib/iso-date-param";
import { readOrgLocale } from "@/lib/org-locale";
import type { AppSession } from "@/lib/session";
import { readAllPages, SUPABASE_PAGE_SIZE } from "@/lib/supabase/read-all-pages";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { YuraAttendanceAdminLoaders } from "../tools/attendance-admin-types";
import { monthBounds } from "../tools/cleaning-args";
import { cleanLabel, cutText } from "../tools/outside-text";
import { screenLocalTime } from "./screen-time";
import { hostOnlyUrls, maskFree, maskShort, ORG_MASK } from "./text-mask";

/** 출근자 명단 화면이 여는 가장 옛날(오늘에서 90일 전). */
export const ROSTER_DAYS_BACK = 90;
/** 정정 요청 화면의 목록 상한(`getAdminAttendanceCorrections` 의 기본값). */
export const CORRECTIONS_SCREEN_MAX = 200;
/** 검토 목록 화면이 한 달에 읽는 상한. */
const REVIEW_READ_MAX = 5000;
const OVERLAPS_SCREEN_MAX = 10;
const NAME_MAX = 80;
const ID_CHUNK = 200;

const NO_PERMISSION = { error: "no_permission", ok: false } as const;
const NOT_FOUND = { error: "not_found", ok: false } as const;
const DASH = "—";

const LOCALE_TAG = { en: "en-US", ja: "ja-JP", ko: "ko-KR" } as const;
/** 화면과 같은 언어 표시(시각 글자 · 장소 이름). */
const tagOf = (session: AppSession) => LOCALE_TAG[session.user.preferredLanguage];
const at = (iso: string | null | undefined) => (iso ? screenLocalTime(iso) : null);
const can = (session: AppSession, capability: AttendanceCapability) => attendanceCan(getSupabaseServiceClient(), session.organization.id, session.user.id, capability);

const failed = (what: string) => new Error(`yura_attendance_admin_${what}_failed`);
/** 본체가 실패를 삼켰다(확인 읽기에는 있는데 본체 결과에는 없다). */
const swallowed = (what: string) => new Error(`yura_attendance_admin_${what}_swallowed`);
function counted(result: { count: number | null; error: unknown }, what: string): number {
  if (result.error || typeof result.count !== "number") throw failed(what);
  return result.count;
}
function rowsOf<T>(result: { data: unknown; error: unknown }, what: string): T[] {
  if (result.error) throw failed(what);
  return (result.data ?? []) as T[];
}
const chunks = <T,>(list: readonly T[]): T[][] => Array.from({ length: Math.ceil(list.length / ID_CHUNK) }, (_, i) => list.slice(i * ID_CHUNK, (i + 1) * ID_CHUNK));

/** 본체가 이름을 「—」 · 「?」로 준 사람들 — 이름이 정말 없는지 본다. 이름이 있으면 본체가 읽기에 실패한 것이다. */
async function assertNameless(userIds: readonly string[]): Promise<void> {
  // 회사 조건을 따로 걸지 않는다 — id 가 모두 이 회사 줄에서 왔고 이름만 본다(화면 본체와 같은 읽기).
  for (const ids of chunks([...new Set(userIds)])) {
    const rows = rowsOf<{ name: string | null }>(await getSupabaseServiceClient().from("profiles").select("id, name").in("id", ids), "names");
    if (rows.some((row) => row.name?.trim())) throw swallowed("names");
  }
}
/** 이름 찾기(회사 줄에서 온 id 만 받는다). */
async function readNames(userIds: readonly string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  for (const ids of chunks([...new Set(userIds)])) {
    for (const row of rowsOf<{ id: string; name: string | null }>(await getSupabaseServiceClient().from("profiles").select("id, name").in("id", ids), "names")) names.set(row.id, row.name?.trim() ?? "");
  }
  return names;
}
type SiteRow = AttendanceSiteDisplayRow & { id: string };
async function readSites(session: AppSession, siteIds: readonly string[]): Promise<SiteRow[]> {
  if (siteIds.length === 0) return [];
  return rowsOf<SiteRow>(
    await getSupabaseServiceClient().from("attendance_sites").select("id, name, properties(display_name_ko, display_name_ja, display_name_en)").eq("organization_id", session.organization.id).in("id", [...new Set(siteIds)]),
    "sites",
  );
}
/** 본체가 장소를 비운 기록들 — 장소가 정말 없는지 본다. */
async function assertSiteless(session: AppSession, siteIds: readonly (string | null)[]): Promise<void> {
  if ((await readSites(session, siteIds.filter((id): id is string => Boolean(id)))).length > 0) throw swallowed("sites");
}

/** 이름 · 장소 — 가리고 한 줄로 정리해 자른다. 받은 순서 그대로. */
async function labels(session: AppSession, texts: readonly (string | null | undefined)[]): Promise<string[]> {
  const masked = await maskShort(session, texts.map((text) => (text && text !== DASH ? hostOnlyUrls(text) : "")));
  return masked.map((item) => cutText(cleanLabel(item.text), NAME_MAX).text);
}
/** 사람이 쓴 글 — 가리기만 한다(자르기는 도구가). */
const freeTexts = (session: AppSession, texts: readonly (string | null | undefined)[]) => maskFree(session, texts.map((text) => ({ options: ORG_MASK, text: text === DASH ? "" : text })));

type SessionProbe = { id: string; user_id: string; clock_in_at: string | null; clock_out_at: string | null; clock_in_site_id: string | null; invalidated_at: string | null; operating_date: string };
const SESSION_PROBE = "id, user_id, clock_in_at, clock_out_at, clock_in_site_id, invalidated_at, operating_date";

const minutesOf = (label: string) => {
  const [, hours, minutes] = /^(\d+):(\d{2})$/.exec(label) ?? [];
  return hours && minutes ? Number(hours) * 60 + Number(minutes) : 0;
};
const hoursLabel = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
/** 저장된 시각 → 「시:분」(화면의 시각 칸과 같은 값). */
const clockLabel = (iso: string | null) => at(iso)?.slice(11, 16) ?? null;

function leaveRow(item: LeaveQueueItem, name: string, reason: string) {
  return { daysCount: item.daysCount, durationUnit: item.durationUnit, endDate: item.endDate, leaveType: item.leaveType, name, reason, requestId: item.id, startDate: item.startDate, status: item.status, submittedAt: at(item.submittedAt) };
}

export const attendanceAdminLoaders: YuraAttendanceAdminLoaders = {
  attendanceToday: (session) => attendanceOperatingDate(session.organization.id),

  async requestStaff(session, { kind, name }) {
    if (!(await (kind === "leave" ? isSessionLeaveApprover(session) : can(session, "attendance.manage")))) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    const memberRead = await readAllPages<{ user_id: string; status: string }>((from, to) =>
      db.from("memberships").select("user_id, status").eq("organization_id", organizationId).neq("status", "invited").order("user_id", { ascending: true }).range(from, to),
    );
    if (memberRead.error) throw failed("request_members");
    const members = memberRead.data;
    // 소속 줄까지 지워진 사람도 신청은 남아 있다. 신청에 적힌 그때의 이름도 본다.
    const requests =
      kind === "leave"
        ? await readAllPages<{ user_id: string; applicant_name: string | null }>((from, to) =>
            db.from("annual_leave_requests").select("id, user_id, applicant_name").eq("organization_id", organizationId).neq("status", "draft").order("id", { ascending: true }).range(from, to),
          )
        : await readAllPages<{ requested_by_user_id: string }>((from, to) =>
            db.from("attendance_correction_requests").select("id, requested_by_user_id").eq("organization_id", organizationId).order("id", { ascending: true }).range(from, to),
          );
    if (requests.error) throw failed("request_people");
    const people = requests.data.map((row) => ("user_id" in row ? { id: row.user_id, name: row.applicant_name ?? "" } : { id: row.requested_by_user_id, name: "" }));
    const names = await readNames([...members.map((row) => row.user_id), ...people.map((row) => row.id)]);
    const wanted = name.toLowerCase();
    const staff = members.filter((row) => row.status === "active").map((row) => names.get(row.user_id) ?? "").filter(Boolean).sort((a, b) => a.localeCompare(b));
    return { known: [...names.values(), ...people.map((row) => row.name)].some((item) => item.toLowerCase().includes(wanted)), ok: true, staff: await labels(session, staff) };
  },

  async attendanceRoster(session, date) {
    if (!hasAdminWebAccess(session)) return NO_PERMISSION;
    const organizationId = session.organization.id;
    const operatingToday = await attendanceOperatingDate(organizationId);
    const day = date ?? operatingToday;
    // 화면은 범위 밖 날짜를 조용히 오늘로 바꾼다 — 유라는 거절한다.
    if (resolveDayParam(day, operatingToday, ROSTER_DAYS_BACK) !== day) return { error: "invalid_input", ok: false };

    const db = getSupabaseServiceClient();
    // 확인 읽기: 그날의 기록 · 쉬는 시간. 본체는 둘 다 한 번에 읽어 1,000줄에서 잘린다.
    const probe = await db.from("attendance_sessions").select(SESSION_PROBE, { count: "exact" }).eq("organization_id", organizationId).eq("operating_date", day).order("clock_in_at", { ascending: true });
    const records = rowsOf<SessionProbe>(probe, "roster_sessions");
    let readCapped = counted(probe, "roster_sessions") > records.length;
    const breakCounts = new Map<string, number>();
    for (const ids of chunks(records.map((row) => row.id))) {
      const read = await db.from("attendance_breaks").select("session_id", { count: "exact" }).eq("organization_id", organizationId).in("session_id", ids);
      const rows = rowsOf<{ session_id: string }>(read, "roster_breaks");
      readCapped ||= counted(read, "roster_breaks") > rows.length;
      for (const row of rows) breakCounts.set(row.session_id, (breakCounts.get(row.session_id) ?? 0) + 1);
    }
    const settings = await loadEarlyClockInSettings(db, organizationId);

    const roster = await getAttendanceRoster(organizationId, day, tagOf(session));
    const byId = new Map(records.map((row) => [row.id, row]));
    if (!readCapped && roster.entries.some((entry) => entry.breakCount < (breakCounts.get(entry.sessionId) ?? 0))) throw swallowed("roster_breaks");
    await assertNameless(roster.entries.filter((entry) => entry.name === "?").map((entry) => entry.userId));
    await assertSiteless(session, roster.entries.filter((entry) => !entry.siteName).map((entry) => byId.get(entry.sessionId)?.clock_in_site_id ?? null));

    // 명단은 한 사람에 한 줄이라, 퇴근이 안 찍힌 다른 기록이 가려질 수 있다 — 그 사람의 그날 기록 전체로 본다.
    const openUsers = new Set(records.filter((row) => !row.invalidated_at && !row.clock_out_at).map((row) => row.user_id));
    const safe = await labels(session, roster.entries.flatMap((entry) => [entry.name, entry.siteName]));
    return {
      counts: roster.counts,
      date: day,
      ok: true,
      operatingToday,
      people: roster.entries.map((entry, index) => ({
        breakMinutes: Math.floor(entry.closedBreakSeconds / 60),
        clockIn: entry.clockInTimeLabel,
        clockOut: entry.clockOutTimeLabel,
        name: safe[index * 2]!,
        noClockOut: openUsers.has(entry.userId),
        onBreak: entry.hasOpenBreak,
        site: safe[index * 2 + 1]!,
        start: entry.firstStart ? { lateMinutes: entry.firstStart.lateMinutes, minutes: entry.firstStart.startMinutes } : null,
        status: entry.statusKey,
      })),
      readCapped,
      tracksLateness: settings.enabled,
    };
  },

  async attendanceReview(session, { month, limit }) {
    if (!(await can(session, "attendance.manage"))) return NO_PERMISSION;
    const organizationId = session.organization.id;
    const db = getSupabaseServiceClient();
    const { from, to } = monthBounds(month);
    const operatingToday = await attendanceOperatingDate(organizationId);
    const [open, probe, missedRead] = await Promise.all([
      readAllPages<{ id: string; session_id: string | null }>((start, end) =>
        db.from("attendance_correction_requests").select("id, session_id").eq("organization_id", organizationId).in("status", ["requested", "in_review"]).order("id", { ascending: true }).range(start, end),
      ),
      db
        .from("attendance_sessions")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .in("review_state", [...ATTENDANCE_NEEDS_REVIEW_STATES])
        .neq("status", "invalid")
        .gte("operating_date", from)
        .lte("operating_date", to),
      db
        .from("attendance_sessions")
        .select("id, user_id, clock_in_at, operating_date", { count: "exact" })
        .eq("organization_id", organizationId)
        .or(`status.eq.abandoned,and(status.eq.open,operating_date.lt.${operatingToday})`)
        .gte("operating_date", from)
        .lte("operating_date", to)
        .order("operating_date", { ascending: false })
        .limit(limit),
    ]);
    const missed = rowsOf<Pick<SessionProbe, "id" | "user_id" | "clock_in_at" | "operating_date">>(missedRead, "missed_clock_outs");
    const missedTotal = counted(missedRead, "missed_clock_outs");
    if (open.error) throw failed("open_corrections");
    const total = counted(probe, "review_sessions");
    const items = await getAttendanceReviewQueue(organizationId, { filter: "review_required", from, limit: REVIEW_READ_MAX, to }, tagOf(session));
    if (items.length < Math.min(total, REVIEW_READ_MAX)) throw swallowed("review_sessions");
    // 「검토 필요」 = 열린 정정 요청이 걸리지 않은 것 — 메뉴 숫자 · 개요와 같은 규칙(걸린 것은 정정 요청으로 센다).
    const waiting = new Set(open.data.map((row) => row.session_id));
    const rows = items.filter((item) => needsReviewRow({ hasOpenCorrection: waiting.has(item.sessionId), reviewState: item.reviewState, status: item.status }));
    const shown = rows.slice(0, limit);
    await assertNameless(shown.filter((item) => item.userName === DASH).map((item) => item.userId));
    const missedNames = await readNames(missed.map((row) => row.user_id));
    const names = await labels(session, [...shown.map((item) => item.userName), ...missed.map((row) => missedNames.get(row.user_id))]);
    return {
      needsReview: rows.length,
      noClockOut: missedTotal,
      noClockOutRecords: missed.map((row, index) => ({ clockIn: clockLabel(row.clock_in_at), date: row.operating_date, name: names[shown.length + index]!, recordId: row.id })),
      ok: true,
      pendingCorrections: open.data.length,
      readCapped: total > REVIEW_READ_MAX,
      records: shown.map((item, index) => ({ clockIn: item.clockInLabel, clockOut: item.clockOutLabel, date: item.operatingDate, manual: item.manualCreated, name: names[index]!, recordId: item.sessionId, reviewState: item.reviewState })),
    };
  },

  async attendanceStaff(session) {
    if (!(await can(session, "attendance.manage"))) return NO_PERMISSION;
    const total = counted(await getSupabaseServiceClient().from("memberships").select("user_id", { count: "exact", head: true }).eq("organization_id", session.organization.id).eq("status", "active"), "staff");
    const staff = await listActiveAttendanceStaff(session);
    if (staff.length < Math.min(total, SUPABASE_PAGE_SIZE)) throw swallowed("staff");
    const names = await labels(session, staff.map((person) => person.userName));
    return { ok: true, staff: staff.map((person, index) => ({ name: names[index]!, staffId: person.userId })) };
  },

  async staffAttendanceMonth(session, { staffId, month }) {
    // 본체는 급여 보기 권한만으로도 열리고, 권한을 보기 전에 읽기 시작한다 — 근태 권한을 먼저 본다.
    if (!(await can(session, "attendance.manage"))) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const member = rowsOf<{ user_id: string }>(await db.from("memberships").select("user_id").eq("organization_id", session.organization.id).eq("user_id", staffId).limit(1), "member");
    if (member.length === 0) return NOT_FOUND;
    const detail = await getAdminStaffDetail(session, staffId, month, tagOf(session));
    if (!detail.isPrivileged) return NO_PERMISSION;
    // 구성원 읽기가 실패하면 본체는 「—」 와 빈 달을 준다.
    if (detail.user.name === DASH) await assertNameless([staffId]);
    const records = detail.days.flatMap((day) => day.sessions.map((item) => ({ ...item, date: day.date })));
    const siteless = records.filter((item) => !item.siteName).map((item) => item.sessionId);
    for (const ids of chunks(siteless)) {
      const rows = rowsOf<{ clock_in_site_id: string | null }>(await db.from("attendance_sessions").select("clock_in_site_id").eq("organization_id", session.organization.id).in("id", ids), "month_sessions");
      await assertSiteless(session, rows.map((row) => row.clock_in_site_id));
    }
    const sites = await labels(session, records.map((item) => item.siteName));
    const operatingToday = await attendanceOperatingDate(session.organization.id);
    // 화면은 오늘 근무 중인 기록도 「퇴근 없음」 으로 센다 — 아직 일하는 중이라 문제에서 빼되, 정정 대기 · 검토 필요면 그 문제로 남긴다.
    const issues = records.map((item) => {
      const inProgress = item.date === operatingToday && item.status === "open" && item.issueKey === "clockout_missing";
      return { inProgress, issue: !inProgress ? item.issueKey : item.correctionPending ? ("correction_pending" as const) : item.reviewState === "review_required" ? ("abnormal" as const) : ("none" as const) };
    });
    // 시간만 — 같은 칸의 금액 · 시급은 넘기지 않는다.
    const workedMinutes = records.reduce((sum, item) => (item.status === "completed" ? sum + minutesOf(item.paidDurationLabel) : sum), 0);
    const recognizedMinutes = minutesOf(detail.pay.recognizedLabel);
    return {
      ok: true,
      recognized: recognizedMinutes === 0 ? { status: "none" } : { status: recognizedMinutes < workedMinutes ? "partial" : "all", time: detail.pay.recognizedLabel },
      records: records.map((item, index) => ({
        breaks: item.breakLabel,
        clockIn: item.clockInLabel,
        clockOut: item.clockOutLabel,
        date: item.date,
        inProgress: issues[index]!.inProgress,
        issue: issues[index]!.issue,
        recordId: item.sessionId,
        reviewState: item.reviewState,
        site: sites[index]!,
        status: item.status,
        worked: item.paidDurationLabel,
      })),
      stats: { ...detail.stats, issueSessions: detail.stats.issueSessions - issues.filter((item) => item.inProgress && item.issue === "none").length },
      workedTime: hoursLabel(workedMinutes),
    };
  },

  async pendingCorrections(session) {
    if (!(await can(session, "attendance.manage"))) return NO_PERMISSION;
    const organizationId = session.organization.id;
    const db = getSupabaseServiceClient();
    type Probe = { id: string; session_id: string | null; desired_clock_in_site_id: string | null; desired_clock_out_site_id: string | null; reviewed_by_user_id: string | null };
    const read = await db
      .from("attendance_correction_requests")
      .select("id, session_id, desired_clock_in_site_id, desired_clock_out_site_id, reviewed_by_user_id", { count: "exact" })
      .eq("organization_id", organizationId)
      .in("status", ["requested", "in_review"])
      .order("created_at", { ascending: false })
      .limit(CORRECTIONS_SCREEN_MAX);
    const probes = new Map(rowsOf<Probe>(read, "corrections").map((row) => [row.id, row]));
    const total = counted(read, "corrections");
    const linked = new Map<string, SessionProbe>();
    for (const ids of chunks([...probes.values()].flatMap((row) => (row.session_id ? [row.session_id] : [])))) {
      for (const row of rowsOf<SessionProbe>(await db.from("attendance_sessions").select(SESSION_PROBE).eq("organization_id", organizationId).in("id", ids), "correction_sessions")) linked.set(row.id, row);
    }

    const { isPrivileged, items } = await getAdminAttendanceCorrections(session, tagOf(session));
    if (!isPrivileged) return NO_PERMISSION;
    if (items.length < probes.size) throw swallowed("corrections");
    const missingSites: (string | null)[] = [];
    for (const item of items) {
      const probe = probes.get(item.id);
      const record = item.sessionId ? linked.get(item.sessionId) : undefined;
      if (record && item.operatingDate !== record.operating_date) throw swallowed("correction_sessions");
      for (const diff of item.diffs) {
        if (record && diff.beforeLabel === DASH && ((diff.field === "clock_in" && record.clock_in_at) || (diff.field === "clock_out" && record.clock_out_at))) throw swallowed("correction_sessions");
        if (diff.field !== "site") continue;
        if (diff.beforeLabel === DASH) missingSites.push(record?.clock_in_site_id ?? null);
        if (diff.afterLabel === DASH) missingSites.push(probe?.desired_clock_in_site_id ?? probe?.desired_clock_out_site_id ?? null);
      }
    }
    await assertSiteless(session, missingSites);
    await assertNameless(items.flatMap((item) => {
      const reviewer = probes.get(item.id)?.reviewed_by_user_id;
      return [...(item.requesterName === DASH ? [item.requesterUserId] : []), ...(!item.reviewerName && reviewer ? [reviewer] : [])];
    }));

    const [names, memos, sites] = await Promise.all([
      labels(session, items.flatMap((item) => [item.requesterName, item.reviewerName])),
      freeTexts(session, items.map((item) => item.memo)),
      labels(session, items.flatMap((item) => { const site = item.diffs.find((diff) => diff.field === "site"); return [site?.beforeLabel, site?.afterLabel]; })),
    ]);
    return {
      ok: true,
      rows: items.map((item, index) => ({
        changes: item.diffs.filter((diff) => diff.field !== "other").map((diff) => (diff.field === "site" ? { field: diff.field, from: sites[index * 2] || DASH, to: sites[index * 2 + 1] || DASH } : { field: diff.field, from: diff.beforeLabel, to: diff.afterLabel })),
        date: item.operatingDate,
        memo: memos[index] ?? "",
        name: names[index * 2]!,
        photoCount: item.imageUrls.length,
        reason: item.reasonType,
        recordId: item.sessionId,
        requestId: item.id,
        reviewerName: names[index * 2 + 1]!,
        status: item.status,
        submittedAt: screenLocalTime(item.submittedIso),
      })),
      total,
    };
  },

  async recordHistory(session, recordId) {
    if (!(await can(session, "attendance.manage"))) return NO_PERMISSION;
    const organizationId = session.organization.id;
    const db = getSupabaseServiceClient();
    // 액션은 없는 기록 · 다른 회사 기록에도 빈 목록을 준다 — 「바뀐 적 없음」 으로 답하지 않게 먼저 이 회사의 기록인지 본다.
    const [record] = rowsOf<{ user_id: string; operating_date: string }>(await db.from("attendance_sessions").select("user_id, operating_date").eq("organization_id", organizationId).eq("id", recordId).limit(1), "record");
    if (!record) return NOT_FOUND;
    type Audit = { id: string; actor_user_id: string; before_json: Record<string, unknown> | null; after_json: Record<string, unknown> | null; created_at: string };
    const audits = new Map(rowsOf<Audit>(await db.from("attendance_session_audits").select("id, actor_user_id, before_json, after_json, created_at").eq("organization_id", organizationId).eq("session_id", recordId).order("created_at", { ascending: false }), "audits").map((row) => [row.id, row]));
    const result = await loadSessionAuditTrail(recordId);
    if (!result.ok) {
      if (result.reason === "forbidden") return NO_PERMISSION;
      throw failed("audits");
    }
    // 액션은 세션을 스스로 다시 읽는다 — 답 도중 회사를 바꾸면 다른 회사에서 찾아 빈 이력을 준다. 위에서 이 회사로 읽은 이력과 같은 줄인지 본다.
    if (result.entries.length !== audits.size || result.entries.some((entry) => !audits.has(entry.id))) throw swallowed("audits");

    await assertNameless(result.entries.filter((entry) => entry.actorName === DASH).flatMap((entry) => audits.get(entry.id)?.actor_user_id ?? []));
    // 장소 이름을 못 읽으면 본체는 장소가 바뀐 줄을 통째로 뺀다(「—」 = 「—」) — 바뀐 장소의 이름이 결과에 있는지 본다.
    const siteOf = (json: Audit["before_json"], key: string) => (typeof json?.[key] === "string" ? (json[key] as string) : null);
    const moved = [...audits.values()].flatMap((row) =>
      ["clock_in_site_id", "clock_out_site_id"].flatMap((key) => (row.after_json && key in row.after_json && siteOf(row.before_json, key) !== siteOf(row.after_json, key) ? [{ from: siteOf(row.before_json, key), id: row.id, to: siteOf(row.after_json, key) }] : [])),
    );
    if (moved.length > 0) {
      const [sites, buildings] = [await readSites(session, moved.flatMap((item) => [item.from, item.to]).filter((id): id is string => id !== null)), await getOrgBuildingNames(organizationId, tagOf(session))];
      const siteName = new Map(sites.map((row) => [row.id, localizeAttendanceSiteName(row, tagOf(session), buildings)]));
      for (const { from, id, to } of moved) {
        const [before, after] = [siteName.get(from ?? ""), siteName.get(to ?? "")];
        const changes = result.entries.find((entry) => entry.id === id)?.changes ?? [];
        if (before !== after && !changes.some((change) => (before !== undefined && change.from === before) || (after !== undefined && change.to === after))) throw swallowed("audit_sites");
      }
    }

    const [person] = rowsOf<{ name: string | null }>(await db.from("profiles").select("name").eq("id", record.user_id).limit(1), "record_name");
    const [names, reasons, values] = await Promise.all([
      labels(session, [person?.name, ...result.entries.map((entry) => entry.actorName)]),
      freeTexts(session, result.entries.map((entry) => entry.reason)),
      labels(session, result.entries.flatMap((entry) => entry.changes.flatMap((change) => [change.from, change.to]))),
    ]);
    let next = 0;
    return {
      date: record.operating_date,
      entries: result.entries.map((entry, index) => ({
        action: entry.actionLabel,
        at: at(audits.get(entry.id)?.created_at) ?? entry.atLabel,
        by: names[index + 1]!,
        changes: entry.changes.map((change) => ({ field: change.label, from: values[next++] || DASH, to: values[next++] || DASH })),
        reason: reasons[index] ?? "",
      })),
      name: names[0]!,
      ok: true,
    };
  },

  async leaveQueue(session, { group, name, range, limit }) {
    if (!(await isSessionLeaveApprover(session))) return NO_PERMISSION;
    // 본체가 끝까지 읽고 읽기 실패는 던진다.
    const { isApprover, items, summary } = await getAdminLeaveQueue(session, { statusGroup: group });
    if (!isApprover) return NO_PERMISSION;
    const wanted = name?.toLowerCase();
    const matches = (value: string) => wanted === undefined || value.toLowerCase().includes(wanted);
    // 신청에는 그때의 이름이 남는다 — 이름이 바뀐 사람은 지금 이름으로도 찾는다(본체 줄에는 사람 id 가 없어 따로 읽는다).
    const nowNames = new Map<string, string>();
    if (wanted !== undefined) {
      const owners = await readAllPages<{ id: string; user_id: string }>((from, to) =>
        getSupabaseServiceClient().from("annual_leave_requests").select("id, user_id").eq("organization_id", session.organization.id).neq("status", "draft").order("id", { ascending: true }).range(from, to),
      );
      if (owners.error) throw failed("leave_owners");
      const profiles = await readNames(owners.data.map((row) => row.user_id));
      for (const row of owners.data) nowNames.set(row.id, profiles.get(row.user_id) ?? "");
    }
    const hits = items.filter((item) => (matches(item.applicantName) || matches(nowNames.get(item.id) ?? "")) && (!range || (item.startDate <= range.to && item.endDate >= range.from)));
    // 날짜로 물으면 시작일 순(같으면 화면의 최신순 그대로).
    if (range) hits.sort((a, b) => a.startDate.localeCompare(b.startDate));
    const shown = hits.slice(0, limit);
    // 신청 때 이름만으로는 물은 사람인지 알 수 없는 줄에만 지금 이름을 붙인다.
    const [names, currentNames, reasons] = await Promise.all([labels(session, [summary.balanceWarningName, ...shown.map((item) => item.applicantName)]), labels(session, shown.map((item) => (matches(item.applicantName) ? "" : nowNames.get(item.id)))), freeTexts(session, shown.map((item) => item.reason))]);
    return {
      ok: true,
      rows: shown.map((item, index) => ({ ...leaveRow(item, names[index + 1]!, reasons[index] ?? ""), currentName: currentNames[index] ?? "" })),
      summary: { approvedThisWeekCount: summary.approvedThisWeekCount, overBalanceName: names[0]!, pendingCount: summary.pendingCount, pendingDays: summary.pendingDays },
      total: hits.length,
    };
  },

  async leaveRequest(session, requestId) {
    // 본체의 null 은 「권한 없음」 과 「없음」 을 가르지 않는다 — 권한을 먼저 보면 null 은 없음(다른 회사 · 작성 중 포함)이다.
    if (!(await isSessionLeaveApprover(session))) return NO_PERMISSION;
    const detail = await getAdminLeaveApprovalDetail(session, requestId);
    if (!detail) return NOT_FOUND;
    const db = getSupabaseServiceClient();
    // 본체의 겹침 줄에는 사람 id 가 없고 읽기 실패도 빈 목록이 된다 — 같은 조건 · 같은 상한으로 직접 읽어 사람으로 가른다.
    type Overlap = { user_id: string; applicant_name: string; start_date: string; end_date: string; duration_unit: string; status: string };
    const [overlapRead, ownRead] = await Promise.all([
      db
        .from("annual_leave_requests")
        .select("user_id, applicant_name, start_date, end_date, duration_unit, status", { count: "exact" })
        .eq("organization_id", session.organization.id)
        .neq("id", requestId)
        .in("status", ["requested", "approved"])
        .lte("start_date", detail.endDate)
        .gte("end_date", detail.startDate)
        .order("start_date", { ascending: true })
        .limit(OVERLAPS_SCREEN_MAX),
      db.from("annual_leave_requests").select("user_id").eq("organization_id", session.organization.id).eq("id", requestId).limit(1),
    ]);
    const overlaps = rowsOf<Overlap>(overlapRead, "leave_overlaps");
    const overlapTotal = counted(overlapRead, "leave_overlaps");
    const [own] = rowsOf<{ user_id: string }>(ownRead, "leave_applicant");
    if (!own) throw swallowed("leave_applicant");
    const [names, texts] = await Promise.all([labels(session, [detail.applicantName, ...overlaps.map((item) => item.applicant_name)]), freeTexts(session, [detail.reason, detail.balanceOverrideReason])]);
    return {
      ...leaveRow(detail, names[0]!, texts[0] ?? ""),
      balanceAfter: detail.balanceAfter,
      balanceBefore: detail.balanceBefore,
      balancePool: detail.balancePool,
      baselineProvisional: detail.baselineProvisional,
      excludedDates: detail.excludedDates,
      ok: true,
      otherPendingDays: detail.otherPendingDays,
      overBalance: detail.overBalance,
      overflowDays: detail.overflowDays,
      overlaps: overlaps.map((item, index) => ({ durationUnit: item.duration_unit, endDate: item.end_date, name: names[index + 1]!, sameApplicant: item.user_id === own.user_id, startDate: item.start_date, status: item.status })),
      overlapsMore: Math.max(0, overlapTotal - overlaps.length),
      overrideReason: texts[1] ?? "",
      photoCount: detail.imageUrls.length,
    };
  },

  async leaveBalances(session) {
    // 본체에 가드가 없다.
    if (!(await isSessionLeaveApprover(session))) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const organizationId = session.organization.id;
    // 본체는 구성원 읽기 실패를 빈 목록으로 삼킨다 — 화면과 같은 규칙(오늘 시급인 사람 제외)으로 몇 명이 나와야 하는지 센다.
    const members = rowsOf<{ user_id: string }>(await db.from("memberships").select("user_id").eq("organization_id", organizationId).eq("status", "active"), "leave_members");
    const history = await loadEmploymentHistoryByUser(db, organizationId);
    const expected = new Set(members.map((row) => row.user_id).filter((userId) => !isHourlyOn(history.get(userId) ?? [], tokyoToday()))).size;
    const rows = await listAdminLeaveBalances(session);
    if (rows.length < expected) throw swallowed("leave_members");
    const names = await labels(session, rows.map((row) => row.name));
    return {
      ok: true,
      rows: rows.map((row, index) => ({
        bonusGranted: row.bonus,
        bonusUsed: row.usedBonus,
        expiringSoon: row.expiringDate && row.expiringAmount ? { date: row.expiringDate, days: row.expiringAmount } : null,
        granted: row.grant,
        name: names[index]!,
        nextGrant: row.nextGrantDate ? { date: row.nextGrantDate, days: row.nextGrantAmount } : null,
        provisional: row.provisional,
        ready: !row.ineligible,
        staffId: row.userId,
        used: row.usedBase,
        usedThisMonth: row.usedThisMonth,
      })),
    };
  },

  async transportMonth(session, month) {
    if (!(await can(session, "transport.manage"))) return NO_PERMISSION;
    const [data, locale] = await Promise.all([getAdminAttendanceTransport(session, month, tagOf(session)), readOrgLocale(getSupabaseServiceClient(), session.organization.id)]);
    if (!data.isPrivileged) return NO_PERMISSION;
    if (data.loadError) throw failed("transport");
    // 본체는 항목을 한 번에 읽어 1,000줄에서 잘린다(표시도 없다) — 전체 수와 맞지 않으면 항목 수 · 증빙 없음 수를 버린다. 금액 합계는 신청서 줄의 값이라 맞다.
    let itemTotal = 0;
    for (const ids of chunks(data.rows.map((row) => row.reportId).filter(Boolean))) {
      itemTotal += counted(await getSupabaseServiceClient().from("transport_reimbursement_items").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id).in("report_id", ids), "transport_items");
    }
    const readCapped = data.rows.reduce((sum, row) => sum + row.itemCount, 0) < itemTotal;
    const names = await labels(session, data.rows.map((row) => row.userName));
    return {
      currencyCode: locale.currencyCode,
      kpi: { approved: data.kpi.approvedTotal, missingReceipts: readCapped ? null : data.kpi.missingEvidence, pendingReview: data.kpi.pendingReview, submittedTotal: data.kpi.submittedTotal },
      ok: true,
      readCapped,
      rows: data.rows.map((row, index) => ({ itemCount: readCapped ? null : row.itemCount, missingReceipts: readCapped ? null : row.missingCount, name: names[index]!, staffId: row.userId, status: row.status, submittedAt: at(row.submittedAt), total: row.totalAmount })),
    };
  },

  async transportClaim(session, { staffId, month }) {
    if (!(await can(session, "transport.manage"))) return NO_PERMISSION;
    const db = getSupabaseServiceClient();
    const [own] = rowsOf<{ id: string }>(await db.from("transport_reimbursement_reports").select("id").eq("organization_id", session.organization.id).eq("user_id", staffId).eq("target_month", `${month}-01`).limit(1), "transport_report");
    if (!own) return NOT_FOUND;
    const itemCount = counted(await db.from("transport_reimbursement_items").select("id", { count: "exact", head: true }).eq("organization_id", session.organization.id).eq("report_id", own.id), "transport_items");
    const result = await loadAdminTransportDetail(staffId, month);
    if (!result.ok) {
      if (result.reason === "forbidden") return NO_PERMISSION;
      throw failed("transport_detail");
    }
    // 액션은 세션을 스스로 다시 읽는다 — 답 도중 회사를 바꾸면 다른 회사의 신청서가 온다. 위에서 이 회사로 찾은 신청서인지 본다.
    if (result.report.id !== own.id) throw swallowed("transport_report");
    const { items, report, reviewerName } = result;
    if (!reviewerName && report.reviewedByUserId) await assertNameless([report.reviewedByUserId]);
    const [names, texts] = await Promise.all([labels(session, [reviewerName, ...items.map((item) => item.buildingLabel)]), freeTexts(session, [report.reviewNote, ...items.map((item) => item.contextSummary)])]);
    return {
      itemCount,
      readCapped: result.items.length < itemCount,
      // 영수증 서명 주소 · 항목 id · 근무 기록 id 는 넘기지 않는다(개수만).
      items: items.map((item, index) => ({ amount: item.amountYen, date: item.usageDate, entryMode: item.entryMode, note: texts[index + 1] ?? "", place: names[index + 1]!, receiptCount: item.imageCount })),
      ok: true,
      reviewNote: texts[0] ?? "",
      reviewedAt: at(report.reviewedAt),
      reviewerName: names[0]!,
      status: report.status,
      submittedAt: at(report.submittedAt),
    };
  },
};
