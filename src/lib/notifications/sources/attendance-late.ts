import "server-only";

/**
 * 출근 늦음(`attendance.late`, 묶음 4-b) — 일하는 날인데 근무 시작 + N분까지 출근 기록이 없으면 그 사람에게, 하루 한 번.
 *
 * - 날짜 · 시각은 **근태 운영일 기준**(`attendanceOperatingClock`) — 출근 저장(`attendance_sessions.operating_date`)과 같은
 *   날짜로 배정 · 출근 기록 · dedupe 키를 맞춘다(2026-12-16 결정, 회사 시간대로 옮기는 일은 24 「기록」 남은 일).
 * - 「일하는 날」 = 그날 청소 배정이 있는 사람. 일정 취소(신청 `cancelled_at`)된 날은 뺀다.
 *   지금 Foldy 에 사무 · 정직원 근무표는 없다 — 청소 배정이 유일한 「그날 일한다」 기록이다(24 「기록」 묶음 4-b 빈 곳).
 * - 근무 시작 = 그날 신청 시각 → 배정 담당이 정한 사람별 시작 → 근무 조건(소속 지점 → 회사, 팀 종류) → 09:00
 *   (내 일정 화면 `loadMyShift` 와 같은 순서).
 * - N = 회사 「알리기 시작」(`notification_org_settings.trigger_minutes`, 없으면 10분).
 * - 받는 사람 = 늦은 본인(당사자) + `attendance.manage`(사람 따라가기 · 개인 켬 — 3순위 규칙). 키(날짜 · 사람)로 한 번만.
 * - 그날 배정이 없는 회사(빈 회사) · 최근 `ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS`일 동안 출근 기록이 하나도 없는 회사
 *   (근태를 안 쓰는 회사)는 아무것도 안 한다.
 * - 아침 요약 크론(15분마다)이 같이 부른다 — 새 크론 없음.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { attendanceOperatingClock } from "@/lib/attendance-operating-date";
import { createRecipientContextCache, type RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueResult } from "@/lib/notifications/enqueue";
import { loadTargetFollowers } from "@/lib/notifications/sources/activity-feed";
import { timeToMinutes } from "@/lib/notifications/org-time";
import { rotateForTick, SCHEDULED_RUN_BUDGET_MS } from "@/lib/notifications/scheduled-orgs";
import { TRIGGER_MINUTE_EVENTS, validTriggerMinutes } from "@/lib/notifications/settings-model";
import { NO_MEMBER_CONTEXT, resolveFirstStartMinutes } from "@/lib/work-conditions";
import { loadMemberWorkContexts, loadWorkConditions } from "@/lib/work-conditions-server";

type Service = SupabaseClient<Database>;

export const ATTENDANCE_LATE_EVENT = "attendance.late";
export const ATTENDANCE_LATE_DEFAULT_MINUTES = TRIGGER_MINUTE_EVENTS[ATTENDANCE_LATE_EVENT]!.defaultMinutes;

/** 이 기간 동안 출근 기록이 하나도 없으면 「근태를 안 쓰는 회사」로 보고 늦음 알림을 보내지 않는다(2026-12-16 결정). */
export const ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS = 30;

/** `assignedMinutes` = 그날 첫 배정이 생긴 시각(근태 운영일 기준, 분). 전날 이전에 생긴 배정은 null. */
export type LatePerson = { userId: string; startMinutes: number; assignedMinutes?: number | null };

/**
 * 순수 — 시작 + N분이 지났는데 출근 기록이 없는 사람.
 * 시작 + N분이 지난 뒤에 배정된 사람은 늦었다고 보지 않는다(늦게 넣은 배정이 바로 「늦음」이 되지 않게).
 */
export function lateTargets(
  people: readonly LatePerson[],
  input: { nowMinutes: number; triggerMinutes: number; clockedIn: ReadonlySet<string> },
): LatePerson[] {
  return people.filter((p) => {
    const threshold = p.startMinutes + input.triggerMinutes;
    if (p.assignedMinutes != null && p.assignedMinutes >= threshold) return false;
    return !input.clockedIn.has(p.userId) && input.nowMinutes >= threshold;
  });
}

/** 순수 — 배정이 생긴 순간의 근태 날짜 · 분(`attendanceOperatingClock`)을 그날 분으로. 그날보다 앞서 생긴 배정은 null. */
export function assignedMinutesOn(dayKey: string, created: { date: string; minutes: number } | null): number | null {
  if (!created || created.date !== dayKey) return null;
  return created.minutes;
}

const pad = (n: number) => String(n).padStart(2, "0");
export const minutesLabel = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** 순수 — 사람마다 그날 근무 시작(분). 신청 시각 → 배정 담당의 사람별 값 → 근무 조건 → 09:00. */
export function startMinutesOf(
  userId: string,
  input: {
    applicationStart: ReadonlyMap<string, number>;
    ownerOf: ReadonlyMap<string, string | null>;
    ownerProfileStart: ReadonlyMap<string, number>;
    resolve: (userId: string, personMinutes: number | null) => number;
  },
): number {
  const applied = input.applicationStart.get(userId);
  if (applied !== undefined) return applied;
  const owner = input.ownerOf.get(userId);
  const person = owner ? (input.ownerProfileStart.get(`${owner}|${userId}`) ?? null) : null;
  return input.resolve(userId, person);
}

async function loadTriggerMinutes(service: Service, organizationId: string): Promise<number> {
  const { data, error } = await service
    .from("notification_org_settings")
    .select("trigger_minutes")
    .eq("organization_id", organizationId)
    .eq("event_key", ATTENDANCE_LATE_EVENT)
    .maybeSingle();
  if (error) throw new Error(`attendance_late_trigger_read_failed:${error.code ?? "unknown"}`);
  return validTriggerMinutes(data?.trigger_minutes) ? data.trigger_minutes : ATTENDANCE_LATE_DEFAULT_MINUTES;
}

export async function runAttendanceLateCheck(
  service: Service,
  input: { organizationId: string; now: Date; contextCache?: RecipientContextCache },
): Promise<EnqueueResult[]> {
  const { organizationId, now } = input;
  const { date: dayKey, minutes: nowMinutes } = await attendanceOperatingClock(organizationId, now);

  const assignments = await service
    .from("cleaning_assignments")
    .select("user_id, created_by, created_at")
    .eq("organization_id", organizationId)
    .eq("work_date", dayKey)
    .order("created_at");
  if (assignments.error) throw new Error(`cleaning_assignments_read_failed:${assignments.error.code ?? "unknown"}`);
  // 배정 담당 = 그날 그 사람의 첫 배정을 넣은 사람(내 일정 화면과 같다).
  const ownerOf = new Map<string, string | null>();
  const firstAssignedAt = new Map<string, string | null>();
  for (const row of assignments.data ?? []) {
    if (ownerOf.has(row.user_id)) continue;
    ownerOf.set(row.user_id, row.created_by);
    firstAssignedAt.set(row.user_id, row.created_at);
  }
  const userIds = [...ownerOf.keys()];
  if (userIds.length === 0) return [];

  const recent = await service
    .from("attendance_sessions")
    .select("id")
    .eq("organization_id", organizationId)
    .not("clock_in_at", "is", null)
    .gte("clock_in_at", new Date(now.getTime() - ATTENDANCE_LATE_ACTIVE_LOOKBACK_DAYS * 86_400_000).toISOString())
    .limit(1);
  if (recent.error) throw new Error(`attendance_sessions_recent_read_failed:${recent.error.code ?? "unknown"}`);
  if ((recent.data ?? []).length === 0) return [];

  const [triggerMinutes, applications, conditions, contexts] = await Promise.all([
    loadTriggerMinutes(service, organizationId),
    service
      .from("cleaning_shift_applications")
      .select("user_id, start_time, cancelled_at")
      .eq("organization_id", organizationId)
      .eq("work_date", dayKey)
      .in("user_id", userIds),
    loadWorkConditions(service, organizationId),
    loadMemberWorkContexts(service, organizationId, userIds),
  ]);
  if (applications.error) throw new Error(`cleaning_shift_applications_read_failed:${applications.error.code ?? "unknown"}`);

  const cancelled = new Set<string>();
  const applicationStart = new Map<string, number>();
  for (const row of applications.data ?? []) {
    if (row.cancelled_at) cancelled.add(row.user_id);
    const minutes = timeToMinutes(row.start_time);
    if (minutes !== null) applicationStart.set(row.user_id, minutes);
  }
  const working = userIds.filter((id) => !cancelled.has(id));
  if (working.length === 0) return [];

  const owners = [...new Set(working.map((id) => ownerOf.get(id)).filter((id): id is string => Boolean(id)))];
  const profiles = owners.length
    ? await service
        .from("cleaning_staff_profiles")
        .select("owner_id, user_id, default_start_time")
        .eq("organization_id", organizationId)
        .in("owner_id", owners)
        .in("user_id", working)
    : { data: [], error: null };
  if (profiles.error) throw new Error(`cleaning_staff_profiles_read_failed:${profiles.error.code ?? "unknown"}`);
  const ownerProfileStart = new Map<string, number>();
  for (const row of profiles.data ?? []) {
    const minutes = timeToMinutes(row.default_start_time);
    if (minutes !== null) ownerProfileStart.set(`${row.owner_id}|${row.user_id}`, minutes);
  }

  const createdClock = new Map<string, { date: string; minutes: number }>();
  for (const userId of working) {
    const createdAt = firstAssignedAt.get(userId);
    if (createdAt && !Number.isNaN(Date.parse(createdAt))) createdClock.set(userId, await attendanceOperatingClock(organizationId, new Date(createdAt)));
  }
  const people = working.map((userId): LatePerson => ({
    userId,
    assignedMinutes: assignedMinutesOn(dayKey, createdClock.get(userId) ?? null),
    startMinutes: startMinutesOf(userId, {
      applicationStart,
      ownerOf,
      ownerProfileStart,
      resolve: (id, personMinutes) => {
        const ctx = contexts.get(id) ?? NO_MEMBER_CONTEXT;
        return resolveFirstStartMinutes({ conditions, homeSiteId: ctx.homeSiteId, personMinutes, teamKind: ctx.teamKind });
      },
    }),
  }));
  const due = lateTargets(people, { nowMinutes, triggerMinutes, clockedIn: new Set() });
  if (due.length === 0) return [];

  const sessions = await service
    .from("attendance_sessions")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("operating_date", dayKey)
    .in(
      "user_id",
      due.map((p) => p.userId),
    )
    .not("clock_in_at", "is", null)
    .is("invalidated_at", null);
  if (sessions.error) throw new Error(`attendance_sessions_read_failed:${sessions.error.code ?? "unknown"}`);
  const clockedIn = new Set((sessions.data ?? []).map((row) => row.user_id));

  const targets = lateTargets(due, { nowMinutes, triggerMinutes, clockedIn });
  if (targets.length === 0) return [];
  const names = await service
    .from("profiles")
    .select("id, name")
    .in(
      "id",
      targets.map((t) => t.userId),
    );
  if (names.error) throw new Error(`profiles_read_failed:${names.error.code ?? "unknown"}`);
  const nameOf = new Map((names.data ?? []).map((row) => [row.id, row.name ?? ""]));

  const results: EnqueueResult[] = [];
  for (const target of targets) {
    results.push(
      await enqueueNotification(
        service,
        {
          organizationId,
          eventKey: ATTENDANCE_LATE_EVENT,
          subjectUserIds: [target.userId],
          followerUserIds: await loadTargetFollowers(service, organizationId, "person", [target.userId], ATTENDANCE_LATE_EVENT),
          href: "/mobile/attendance",
          sourceType: "attendance_late",
          sourceId: target.userId,
          dedupeKey: `attendance_late:${dayKey}:${target.userId}`,
          payload: {
            dayKey,
            userId: target.userId,
            personName: nameOf.get(target.userId) ?? "",
            startTime: minutesLabel(target.startMinutes),
          },
          now,
        },
        { contextCache: input.contextCache },
      ),
    );
  }
  return results;
}

export type AttendanceLateSummary = { organizations: number; queued: number; skipped: number; failed: number; orgErrors: number; deferred: number };

/**
 * 활성 회사를 돌며 출근 늦음 확인 — 회사 하나가 실패해도 다음 회사로.
 * `deadline`(epoch ms) — 같은 크론 요청에서 아침 요약 뒤에 돌 때 남은 시간만 쓰도록 라우트가 넘긴다.
 */
export async function runAttendanceLateChecks(
  service: Service,
  options: { organizationId?: string; now?: Date; deadline?: number } = {},
): Promise<AttendanceLateSummary> {
  const now = options.now ?? new Date();
  const deadline = options.deadline ?? Date.now() + SCHEDULED_RUN_BUDGET_MS;
  let query = service.from("organizations").select("id").eq("status", "active").order("id");
  if (options.organizationId) query = query.eq("id", options.organizationId);
  const { data: orgs, error } = await query;
  if (error) throw new Error(`organizations_read_failed:${error.code ?? "unknown"}`);

  const summary: AttendanceLateSummary = { organizations: 0, queued: 0, skipped: 0, failed: 0, orgErrors: 0, deferred: 0 };
  for (const org of rotateForTick(orgs ?? [], now, 15)) {
    if (Date.now() > deadline) {
      summary.deferred += 1;
      continue;
    }
    summary.organizations += 1;
    try {
      const contextCache = createRecipientContextCache();
      for (const outcome of await runAttendanceLateCheck(service, { organizationId: org.id, now, contextCache })) {
        if (outcome.status === "queued") summary.queued += 1;
        else if (outcome.status === "failed") summary.failed += 1;
        else summary.skipped += 1;
      }
    } catch (orgError) {
      summary.orgErrors += 1;
      console.error("[notifications/attendance-late] org failed", orgError instanceof Error ? orgError.message.slice(0, 200) : "unknown");
    }
  }
  return summary;
}
