import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { ORG_TIERS, tiersWithCapability, type OrgTier } from "@/config/capabilities";
import {
  addDays,
  monthDays,
  monthOf,
  shiftDayState,
  timeToMinutes,
  type ShiftDayState,
} from "@/lib/cleaning-assign/day-state";
import { applicationStartOf, firstAssignments, resolveDayStart } from "@/lib/attendance-first-start";
import { readActiveOperatorIds } from "@/lib/platform-operator-flags";
import { isTeamKind, NO_MEMBER_CONTEXT, resolveFirstStart, resolveFirstStartMinutes, type FirstStartSource, type TeamKind, type WorkConditions } from "@/lib/work-conditions";
import { loadMemberWorkContexts, loadWorkConditions } from "@/lib/work-conditions-server";
import { createSharedRoomReads, loadAddBlockedRoomKeys, loadAssignDayRooms, loadUsualByRoomKey, loadDaySessionRows, loadRangeDayRooms, loadStayKeysOrEmpty } from "@/lib/cleaning-assign/rooms";
import { activeDeferUntil,
  cleanedRoomCount,
  assignRoomComparator,
  countOpenRooms,
  ghostAssignRoom,
  canAddRoom,
  isGhostAssignment,
  isOpenRoom,
  liveAssignments,
  suggestCandidates,
  personHasRoomRecord,
  needOf,
  needsMonthWorkDays,
  personDayWork,
  suggestInputsForDay,
  type AssignRoom,
  type SessionRow,
} from "@/lib/cleaning-assign/room-rules";
import { todayTaskKey, type TodayTaskKey } from "@/lib/cleaning-assign/task-kind";
import { DEFAULT_FLAG_THRESHOLD, normalizeAssignRules, TRAINEE_FIRST_CHECK, type AssignRule } from "@/lib/cleaning-assign/rules";
import { leftAfterSuggest, shortRoomKeys, suggestAssignments, type SuggestPerson, type SuggestRoom, type Suggestion } from "@/lib/cleaning-assign/suggest";
import { buildSessionRoomLabel } from "@/lib/room-label-normalization";
import { readAllPages } from "@/lib/supabase/read-all-pages";
import { isHourlyOnAllDates, resolveEmploymentType } from "@/lib/employment-type";
import type { MemberDescriptor } from "@/lib/member-descriptor";
import { loadEmploymentHistoryByUser } from "@/lib/employment-type-server";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { buildingOrderOf } from "@/lib/buildings/catalog-model";

/**
 * 청소 배정 — 화면들이 쓰는 데이터. 모든 읽기는 service-role(표가 RLS 정책 없음) — **호출하는 쪽이 권한 키를 먼저 확인**한다
 * (`cleaning.assign` = 하루 · 월 · 설정 · 비교표, `cleaning.work` = 내 시프트 · 오늘 내 방).
 * docs/product/37-cleaning-shift-assignment.md
 */

type Client = SupabaseClient<Database>;

// ── 사람 ─────────────────────────────────────────────────────────────────────────────────────────

export type FieldMember = {
  userId: string;
  name: string;
  tier: OrgTier | null;
  phone: string;
  /** 소속 팀 종류가 현장(`teams.kind = field`)인가 — 근무 유형(17f §3-5). 「미신청」 목록 기준(0-J J3c, R-J14). */
  fieldTeam: boolean;
  /** 소속 팀 종류(`memberships.team_id → teams.kind`, 한 사람 한 팀) — 팀이 없으면 null. 처음 출근 시각 기본값을 고른다(0-J J3e). */
  teamKind: TeamKind | null;
  /** 소속 지점(`memberships.home_site_id`) — 근무 조건의 지점 줄을 고른다(0-J J3e). 없으면 null. */
  homeSiteId: string | null;
};

/**
 * 청소 「미신청」 판정 — **이 한 곳만**(0-J J3c, R-J14 승인 2026-12-10). 신청하지 않은 사람 중 **소속 팀 종류가 현장**(`teams.kind = field`,
 * 근무 유형 17f §3-5)인 사람만. **팀이 없는 멤버는 넣지 않는다.**
 * 근무 형태(정직원 · 아르바이트, J3d)는 보지 않는다 — 「청소를 하러 나가는 사람인가」는 팀 종류가 정한다.
 */
export function isNotApplied(person: { applied: boolean; fieldTeam: boolean }): boolean {
  return !person.applied && person.fieldTeam;
}

/** 현장 인원 = 권한 키 `cleaning.work` 를 단계로 받는 활성 멤버(청소 화면의 담당자 목록과 같은 기준, 0-J J3). */
export async function loadFieldMembers(supabase: Client, organizationId: string): Promise<FieldMember[]> {
  const memberships = await supabase
    .from("memberships")
    .select("user_id, tier, team_id, home_site_id")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .in("tier", tiersWithCapability("cleaning.work"));
  if (memberships.error) throw new Error(memberships.error.message);
  const rows = memberships.data ?? [];
  if (rows.length === 0) return [];
  const teamIds = [...new Set(rows.map((row) => row.team_id).filter((id): id is string => Boolean(id)))];
  const [profiles, teams] = await Promise.all([
    supabase.from("profiles").select("id, name, phone_number").in("id", rows.map((row) => row.user_id)),
    teamIds.length
      ? supabase.from("teams").select("id, kind").eq("organization_id", organizationId).in("id", teamIds)
      : Promise.resolve({ data: [] as { id: string; kind: string }[], error: null }),
  ]);
  if (profiles.error) throw new Error(profiles.error.message);
  if (teams.error) throw new Error(teams.error.message);
  const byId = new Map((profiles.data ?? []).map((row) => [row.id, row]));
  const kindByTeam = new Map((teams.data ?? []).map((team) => [team.id, isTeamKind(team.kind) ? team.kind : null] as const));
  return rows
    .map((row) => ({
      userId: row.user_id,
      tier: (ORG_TIERS as readonly string[]).includes(row.tier) ? (row.tier as OrgTier) : null,
      name: byId.get(row.user_id)?.name ?? "—",
      phone: byId.get(row.user_id)?.phone_number ?? "",
      fieldTeam: Boolean(row.team_id && kindByTeam.get(row.team_id) === "field"),
      teamKind: (row.team_id ? kindByTeam.get(row.team_id) : null) ?? null,
      homeSiteId: row.home_site_id ?? null,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

export type StaffProfile = {
  priority: boolean;
  trainee: boolean;
  traineeCheckAt: number;
  trainer: boolean;
  defaultStartMinutes: number | null;
  memo: string | null;
  mainProperties: string[];
};

const EMPTY_PROFILE: StaffProfile = {
  priority: false,
  trainee: false,
  traineeCheckAt: TRAINEE_FIRST_CHECK,
  trainer: false,
  defaultStartMinutes: null,
  memo: null,
  mainProperties: [],
};

/** 사람별 설정은 배정 담당(owner)마다 따로다 — 주인이 없으면(알바 화면에서 배정한 사람을 모를 때) 빈 값. */
export async function loadStaffProfiles(supabase: Client, organizationId: string, ownerId: string | null): Promise<Map<string, StaffProfile>> {
  if (!ownerId) return new Map();
  const result = await supabase.from("cleaning_staff_profiles").select("*").eq("organization_id", organizationId).eq("owner_id", ownerId);
  if (result.error) throw new Error(result.error.message);
  return new Map((result.data ?? []).map((row) => [row.user_id, toStaffProfile(row)]));
}

/** 알바 화면용 — 그 방을 배정한 사람(owner)이 정한 사람별 설정. 열쇠는 `${ownerId}|${userId}`. */
export async function loadProfilesByOwners(supabase: Client, organizationId: string, ownerIds: string[], userIds: string[]): Promise<Map<string, StaffProfile>> {
  if (ownerIds.length === 0 || userIds.length === 0) return new Map();
  const result = await supabase.from("cleaning_staff_profiles").select("*").eq("organization_id", organizationId).in("owner_id", ownerIds).in("user_id", userIds);
  if (result.error) throw new Error(result.error.message);
  return new Map((result.data ?? []).map((row) => [`${row.owner_id}|${row.user_id}`, toStaffProfile(row)]));
}

function toStaffProfile(row: Database["public"]["Tables"]["cleaning_staff_profiles"]["Row"]): StaffProfile {
  return {
    priority: row.priority,
    trainee: row.trainee,
    traineeCheckAt: row.trainee_check_at,
    trainer: row.trainer,
    defaultStartMinutes: timeToMinutes(row.default_start_time),
    memo: row.memo,
    mainProperties: row.main_properties ?? [],
  };
}

export function profileOf(profiles: Map<string, StaffProfile>, userId: string): StaffProfile {
  return profiles.get(userId) ?? EMPTY_PROFILE;
}

/** 견습 담당 — 배정 담당이 켠 「견습 담당」 표시만 본다(17g 결정 2). */
export function isTrainer(profile: StaffProfile): boolean {
  return profile.trainer;
}

// ── 설정 ─────────────────────────────────────────────────────────────────────────────────────────

export type AssignSettings = {
  rules: AssignRule[];
  flagThreshold: number;
  updatedAt: string | null;
  updatedByName: string | null;
};

/** 제안 규칙 · 비교표 기준 — 배정 담당(owner)마다 한 벌. */
export async function loadAssignSettings(supabase: Client, organizationId: string, ownerId: string): Promise<AssignSettings> {
  const result = await supabase.from("cleaning_assign_settings").select("*").eq("organization_id", organizationId).eq("owner_id", ownerId).maybeSingle();
  if (result.error) throw new Error(result.error.message);
  const row = result.data;
  let updatedByName: string | null = null;
  if (row?.updated_by) {
    const profile = await supabase.from("profiles").select("name").eq("id", row.updated_by).maybeSingle();
    updatedByName = profile.data?.name ?? null;
  }
  return {
    rules: normalizeAssignRules(row?.rules ?? null),
    flagThreshold: row?.flag_threshold ?? DEFAULT_FLAG_THRESHOLD,
    updatedAt: row?.updated_at ?? null,
    updatedByName,
  };
}

/** 건물 → (사람 → 순위). */
export async function loadFixedTiers(supabase: Client, organizationId: string, ownerId: string): Promise<Record<string, Record<string, number>>> {
  const result = await supabase
    .from("cleaning_fixed_staff")
    .select("property_name, user_id, tier, position")
    .eq("organization_id", organizationId)
    .eq("owner_id", ownerId)
    .order("tier")
    .order("position");
  if (result.error) throw new Error(result.error.message);
  const out: Record<string, Record<string, number>> = {};
  for (const row of result.data ?? []) {
    out[row.property_name] ??= {};
    out[row.property_name][row.user_id] = row.tier;
  }
  return out;
}

export type FixedStaffRow = { propertyName: string; userId: string; tier: number; position: number };

export async function loadFixedStaffRows(supabase: Client, organizationId: string, ownerId: string): Promise<FixedStaffRow[]> {
  const result = await supabase
    .from("cleaning_fixed_staff")
    .select("property_name, user_id, tier, position")
    .eq("organization_id", organizationId)
    .eq("owner_id", ownerId)
    .order("tier")
    .order("position");
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []).map((row) => ({ propertyName: row.property_name, userId: row.user_id, tier: row.tier, position: row.position }));
}

// ── 배정 · 신청 원본 ─────────────────────────────────────────────────────────────────────────────

export type AssignmentRow = {
  id: string;
  workDate: string;
  roomKey: string;
  propertyName: string;
  roomLabel: string;
  userId: string;
  createdBy: string | null;
  createdAt: string;
};

export async function loadAssignments(supabase: Client, organizationId: string, from: string, to: string, userId?: string): Promise<AssignmentRow[]> {
  // 한 달이면 방 수십 개 × 2~3명이라 1,000줄(Supabase 한 번 상한)을 넘는다 — 페이지로 끝까지 읽는다.
  const result = await readAllPages<{ id: string; work_date: string; room_key: string; property_name: string; room_label: string; user_id: string; created_by: string | null; created_at: string }>((start, end) => {
    let query = supabase
      .from("cleaning_assignments")
      .select("id, work_date, room_key, property_name, room_label, user_id, created_by, created_at")
      .eq("organization_id", organizationId)
      .gte("work_date", from)
      .lte("work_date", to);
    if (userId) query = query.eq("user_id", userId);
    return query.order("created_at").order("id").range(start, end);
  });
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []).map((row) => ({
    createdAt: row.created_at,
    createdBy: row.created_by,
    id: row.id,
    propertyName: row.property_name,
    roomKey: row.room_key,
    roomLabel: row.room_label,
    userId: row.user_id,
    workDate: row.work_date,
  }));
}

export type ApplicationRow = {
  userId: string;
  workDate: string;
  source: "self" | "admin";
  startMinutes: number | null;
  cancelledAt: string | null;
  cancelRequestedAt: string | null;
  cancelRequestNote: string | null;
};

export async function loadApplications(supabase: Client, organizationId: string, from: string, to: string, userId?: string): Promise<ApplicationRow[]> {
  const result = await readAllPages<{ user_id: string; work_date: string; source: string; start_time: string | null; cancelled_at: string | null; cancel_requested_at: string | null; cancel_request_note: string | null }>((start, end) => {
    let query = supabase
      .from("cleaning_shift_applications")
      .select("user_id, work_date, source, start_time, cancelled_at, cancel_requested_at, cancel_request_note")
      .eq("organization_id", organizationId)
      .gte("work_date", from)
      .lte("work_date", to);
    if (userId) query = query.eq("user_id", userId);
    return query.order("work_date").order("user_id").range(start, end);
  });
  if (result.error) throw new Error(result.error.message);
  return (result.data ?? []).map((row) => ({
    cancelRequestNote: row.cancel_request_note,
    cancelRequestedAt: row.cancel_requested_at,
    cancelledAt: row.cancelled_at,
    source: row.source === "admin" ? "admin" : "self",
    startMinutes: timeToMinutes(row.start_time),
    userId: row.user_id,
    workDate: row.work_date,
  }));
}

/** 견습 횟수 = 배정된 날 수(전 건물 통합) · 건물별 날 수. */
async function loadTraineeCounts(
  supabase: Client,
  organizationId: string,
  userIds: string[],
  until: string,
): Promise<Map<string, { total: number; byProperty: Record<string, number> }>> {
  const out = new Map<string, { total: number; byProperty: Record<string, number> }>();
  if (userIds.length === 0) return out;
  // 전 기간 누적이라 금방 1,000줄을 넘는다 — 페이지로 끝까지.
  const result = await readAllPages<{ user_id: string; work_date: string; property_name: string }>((start, end) =>
    supabase
      .from("cleaning_assignments")
      .select("user_id, work_date, property_name")
      .eq("organization_id", organizationId)
      .in("user_id", userIds)
      .lte("work_date", until)
      .order("id")
      .range(start, end),
  );
  if (result.error) throw new Error(result.error.message);
  const days = new Map<string, Set<string>>();
  const props = new Map<string, Map<string, Set<string>>>();
  for (const row of result.data ?? []) {
    let d = days.get(row.user_id);
    if (!d) days.set(row.user_id, (d = new Set()));
    d.add(row.work_date);
    let p = props.get(row.user_id);
    if (!p) props.set(row.user_id, (p = new Map()));
    let pd = p.get(row.property_name);
    if (!pd) p.set(row.property_name, (pd = new Set()));
    pd.add(row.work_date);
  }
  for (const userId of userIds) {
    const byProperty: Record<string, number> = {};
    for (const [prop, set] of props.get(userId) ?? []) byProperty[prop] = set.size;
    out.set(userId, { total: days.get(userId)?.size ?? 0, byProperty });
  }
  return out;
}

/** 최근 출근 · 이번 달 출근 일수 — 근태 기록 기준(신청 안 한 사람 목록 · 연락할 사람 고르기). */
async function loadAttendanceActivity(
  supabase: Client,
  organizationId: string,
  userIds: string[],
  date: string,
): Promise<Map<string, { last: string | null; monthDays: number }>> {
  const out = new Map<string, { last: string | null; monthDays: number }>();
  if (userIds.length === 0) return out;
  // 90일 × 현장 수십 명 — 1,000줄을 넘는다.
  const result = await readAllPages<{ user_id: string; operating_date: string }>((start, end) =>
    supabase
      .from("attendance_sessions")
      .select("user_id, operating_date")
      .eq("organization_id", organizationId)
      .in("user_id", userIds)
      .gte("operating_date", addDays(date, -90))
      .lte("operating_date", date)
      .order("id")
      .range(start, end),
  );
  if (result.error) throw new Error(result.error.message);
  const ym = monthOf(date);
  const month = new Map<string, Set<string>>();
  for (const row of result.data ?? []) {
    const prev = out.get(row.user_id);
    const last = !prev?.last || row.operating_date > prev.last ? row.operating_date : prev.last;
    out.set(row.user_id, { last, monthDays: prev?.monthDays ?? 0 });
    if (row.operating_date.startsWith(ym)) {
      let set = month.get(row.user_id);
      if (!set) month.set(row.user_id, (set = new Set()));
      set.add(row.operating_date);
    }
  }
  for (const [userId, set] of month) {
    const prev = out.get(userId)!;
    out.set(userId, { ...prev, monthDays: set.size });
  }
  return out;
}

// ── 하루 보기 ────────────────────────────────────────────────────────────────────────────────────

/** `hasRecord` — 이 방 그날 진행 중 · 완료 기록이 있나(취소 · 처리 끝 제외). 기록 있는 사람은 그 방에서 빠지지 않는다(문서 45 표 2). */
export type BoardRoomPerson = { userId: string; name: string; trainee: boolean; by: string | null; at: string; hasRecord: boolean };

export type BoardRoom = AssignRoom & {
  /** 배정했는데 그 사이 예약이 취소된 방(목록에서 사라짐) — 「취소됨」으로 남긴다. */
  cancelled: boolean;
  people: BoardRoomPerson[];
  /** 제안(그 방에 넣을 사람들) — 미배정 · 인원 모자란 방만. */
  suggested: { userId: string; name: string }[];
};

export type BoardPerson = {
  userId: string;
  name: string;
  /** 표시용 — 고용 형태(그날) · 개발자 표시(J-D7). 화면에서만 읽는다(제안 다시 계산은 비어 있음). */
  member: MemberDescriptor;
  /**
   * 「미신청」 목록에 넣나 — **서버가 여기(`isNotApplied`) 한 곳에서만** 정한다(0-J J3c, R-J14). 화면(`assign-day-board.tsx`)은 이 값만 보고
   * 팀을 다시 보지 않는다.
   */
  notApplied: boolean;
  phone: string;
  applied: boolean;
  source: "self" | "admin" | null;
  cancelled: boolean;
  cancelRequested: boolean;
  cancelRequestNote: string | null;
  startMinutes: number;
  startException: boolean;
  priority: boolean;
  trainee: boolean;
  traineeCount: number;
  traineeByProperty: Record<string, number>;
  traineeAsk: boolean;
  trainer: boolean;
  memo: string | null;
  fixed: { propertyName: string; tier: number }[];
  rooms: { roomKey: string; propertyName: string; roomLabel: string; withOthers: number }[];
  /** 그날 몫(작은 방 1 · 큰 방 1.5) — 직접 넣을 때 상한 경고(문서 45 L6). */
  load: number;
  lastWorked: string | null;
  monthDays: number;
};

export type DayBoard = {
  date: string;
  rooms: BoardRoom[];
  people: BoardPerson[];
  rules: AssignRule[];
  mainProperties: string[];
  properties: string[];
  lastChange: { name: string; at: string } | null;
  counts: { rooms: number; open: number; applied: number; assigned: number; waiting: number; notApplied: number };
  /** 제안대로 넣어도 자리가 남는 방 수 — 「사람 모자람 · N개 남음」(문서 45 L5). */
  /** 제안 뒤에도 사람이 모자란 방(L5) — 화면이 눈앞 목록(「내 건물」 거르기) 기준으로 센다. */
  shortRoomKeys: string[];
  /** 「방 추가」에서 고를 수 없는 방(문서 45 A2~A5). */
  addBlockedRoomKeys: string[];
  /** 이 담당 기준 큰 방 — 아직 목록에 없는 방을 추가할 때 하루 몫 경고용. */
  /** 방 키 → 보통 인원 — 목록에 없는 방을 추가할 때의 인원 · 몫 경고(L6). 배정 담당마다 따로다. */
  usualByRoomKey: Record<string, number>;
};

type DayBuild = { board: DayBoard; suggestPeople: SuggestPerson[]; suggestRooms: SuggestRoom[]; fixedTiers: Record<string, Record<string, number>> };

export async function loadDayBoard(supabase: Client, organizationId: string, date: string, viewerId: string): Promise<DayBoard> {
  return (await buildDay(supabase, organizationId, date, viewerId, { developerLabel: true })).board;
}

/**
 * 제안 대상 사람 — 하루 · 월이 같은 값(출근 시각 · 견습 등). 대상은 `suggestCandidates` 로 먼저 거른 **현장 멤버만**(문서 45 A11) —
 * 멤버가 아니면(비활성 · 조직에서 빠진 사람) 신청 줄에 제안을 넣지 않는다(2026-11-09 점검).
 */
function suggestPersonOf(
  app: ApplicationRow,
  member: { teamKind: TeamKind | null; homeSiteId: string | null },
  profile: StaffProfile,
  monthWorkDays: number,
  conditions: WorkConditions,
) {
  return {
    monthDays: monthWorkDays,
    priority: profile.priority,
    startMinutes: app.startMinutes ?? resolveFirstStartMinutes({ conditions, homeSiteId: member.homeSiteId, personMinutes: profile.defaultStartMinutes, teamKind: member.teamKind }),
    trainee: profile.trainee,
    trainer: isTrainer(profile),
    userId: app.userId,
  };
}

/**
 * 이번 달 근무 일수(날 수) — 월 제안(`computeMonthSuggestions`)과 같은 셈(`liveAssignments` — 유령 배정 빼고, 기록 있는 배정은 산다, C14).
 * 하루 보기는 비교가 일어날 때만 부르고(`needsMonthWorkDays`), 제안 대상 사람의 배정만 센다. 유령 판단에 쓰는 방 목록 · 기록은
 * 오늘은 이미 읽은 값(`rooms` · `daySessions`)을 쓰고, 다른 날은 그 사람들 배정이 있는 날의 처음~끝 범위만 읽는다(2026-11-09 재리뷰).
 */
async function loadMonthWorkDays(
  supabase: Client,
  organizationId: string,
  date: string,
  userIds: ReadonlySet<string>,
  todayRooms: readonly AssignRoom[],
  todayRecords: readonly SessionRow[],
): Promise<Map<string, Set<string>>> {
  const ym = monthOf(date);
  const monthRows = (await loadAssignments(supabase, organizationId, `${ym}-01`, monthDays(ym).at(-1)!)).filter((row) => userIds.has(row.userId));
  const otherDays = [...new Set(monthRows.map((row) => row.workDate).filter((day) => day !== date))].sort();
  const monthPlans = new Map<string, readonly AssignRoom[]>();
  let monthRecords: readonly SessionRow[] = todayRecords;
  if (otherDays.length > 0) {
    const from = otherDays[0];
    const to = otherDays.at(-1)!;
    const shared = createSharedRoomReads(supabase, organizationId, from, to);
    const [plans, records] = await Promise.all([loadRangeDayRooms(supabase, organizationId, from, to, null, shared), shared.sessions(from, to)]);
    for (const [day, list] of plans) monthPlans.set(day, list);
    monthRecords = [...records.filter((row) => row.cleaning_date !== date), ...todayRecords];
  }
  monthPlans.set(date, todayRooms);
  const out = new Map<string, Set<string>>();
  for (const row of liveAssignments(monthRows, monthPlans, monthRecords)) {
    let set = out.get(row.userId);
    if (!set) out.set(row.userId, (set = new Set()));
    set.add(row.workDate);
  }
  return out;
}

/** `developerLabel` — 화면에 그릴 때만 「개발자」 표시(0-J J-D7)를 읽는다. 제안 다시 계산(서버 액션)은 읽지 않는다(false). */
async function buildDay(supabase: Client, organizationId: string, date: string, viewerId: string, opts: { developerLabel?: boolean } = {}): Promise<DayBuild> {
  const compareAssignRooms = assignRoomComparator(buildingOrderOf(await getOrgBuildingCatalog(organizationId)));
  const [rooms, members, profiles, settings, fixedTiers, assignments, applications, daySessions, heldForAdd, usualByRoomKey, conditions] = await Promise.all([
    loadAssignDayRooms(supabase, organizationId, date, viewerId),
    loadFieldMembers(supabase, organizationId),
    loadStaffProfiles(supabase, organizationId, viewerId),
    loadAssignSettings(supabase, organizationId, viewerId),
    loadFixedTiers(supabase, organizationId, viewerId),
    loadAssignments(supabase, organizationId, date, date),
    loadApplications(supabase, organizationId, date, date),
    loadDaySessionRows(supabase, organizationId, date),
    loadAddBlockedRoomKeys(supabase, organizationId, date),
    loadUsualByRoomKey(supabase, organizationId, viewerId),
    loadWorkConditions(supabase, organizationId),
  ]);
  const memberById = new Map(members.map((m) => [m.userId, m]));
  // 신청자 · 배정자 중 현장 목록 밖(단계 · 팀이 바뀐 사람 등)도 이름은 보여야 한다.
  const extraIds = [...new Set([...assignments.map((a) => a.userId), ...applications.map((a) => a.userId), ...assignments.map((a) => a.createdBy).filter((id): id is string => Boolean(id))])].filter((id) => !memberById.has(id));
  const names = new Map(members.map((m) => [m.userId, m.name]));
  // 목록 밖 사람의 팀 종류 · 소속 지점 — 처음 출근 시각만 같은 규칙으로(「미신청」 판정에는 넣지 않는다, R-J14).
  let extraContexts = new Map<string, { teamKind: TeamKind | null; homeSiteId: string | null }>();
  // 「개발자」 표시(0-J J-D7) · 그날 고용 형태 — 목록 밖 사람 읽기와 같은 왕복에서 한 번만. 화면용일 때만.
  const labelIds = [...new Set([...members.map((m) => m.userId), ...applications.map((a) => a.userId)])];
  const [extraRead, operatorIds, employmentHistory] = await Promise.all([
    extraIds.length > 0
      ? Promise.all([supabase.from("profiles").select("id, name").in("id", extraIds), loadMemberWorkContexts(supabase, organizationId, extraIds)])
      : Promise.resolve(null),
    opts.developerLabel ? readActiveOperatorIds(supabase, labelIds) : Promise.resolve(new Set<string>()),
    opts.developerLabel ? loadEmploymentHistoryByUser(supabase, organizationId, labelIds) : Promise.resolve(null),
  ]);
  if (extraRead) {
    const [extra, contexts] = extraRead;
    for (const row of extra.data ?? []) names.set(row.id, row.name);
    extraContexts = contexts;
  }
  const nameOf = (id: string | null) => (id ? (names.get(id) ?? "—") : null);

  const allIds = [...new Set([...members.map((m) => m.userId), ...applications.map((a) => a.userId)])];
  // 제안 대상 — 신청했고 그날 일정이 살아 있는 현장 멤버만(A11).
  const candidates = suggestCandidates(applications, new Set(memberById.keys()));
  const assignedCountOf = (roomKey: string) => assignments.filter((row) => row.roomKey === roomKey).length;
  // 이번 달 근무 일수는 「근무 일수 적은 사람」 비교에만 쓴다 — 비교가 일어날 때만 읽는다(2026-11-09 재리뷰).
  const needMonth = needsMonthWorkDays(settings.rules, rooms.some((room) => needOf(room, assignedCountOf(room.roomKey)) > 0), candidates.length);
  const [traineeCounts, activity, monthDaysBy] = await Promise.all([
    loadTraineeCounts(supabase, organizationId, allIds, date),
    loadAttendanceActivity(supabase, organizationId, allIds, date),
    needMonth ? loadMonthWorkDays(supabase, organizationId, date, new Set(candidates.map((app) => app.userId)), rooms, daySessions) : new Map<string, Set<string>>(),
  ]);

  const appByUser = new Map(applications.map((a) => [a.userId, a]));
  const byRoom = new Map<string, AssignmentRow[]>();
  const byUser = new Map<string, AssignmentRow[]>();
  for (const row of assignments) {
    byRoom.set(row.roomKey, [...(byRoom.get(row.roomKey) ?? []), row]);
    byUser.set(row.userId, [...(byUser.get(row.userId) ?? []), row]);
  }

  // 방 목록에 없는 배정(그 사이 예약이 취소된 방) — 「취소됨」으로 남긴다.
  const roomByKey = new Map(rooms.map((room) => [room.roomKey, room]));
  const cancelledRooms: AssignRoom[] = [];
  for (const [roomKey, rows] of byRoom) {
    if (roomByKey.has(roomKey)) continue;
    cancelledRooms.push(ghostAssignRoom(rows[0]));
  }

  const { suggestPeople, suggestRooms } = suggestInputsForDay({
    assignments,
    people: candidates.map((app) => suggestPersonOf(app, memberById.get(app.userId)!, profileOf(profiles, app.userId), monthDaysBy.get(app.userId)?.size ?? 0, conditions)),
    records: daySessions,
    rooms,
  });
  const suggestions = suggestAssignments({ fixedTiers, people: suggestPeople, rooms: suggestRooms, rules: settings.rules });
  const suggestedBy = new Map<string, string[]>();
  for (const s of suggestions) suggestedBy.set(s.roomKey, [...(suggestedBy.get(s.roomKey) ?? []), s.userId]);

  const traineeByUser = (userId: string) => traineeCounts.get(userId) ?? { total: 0, byProperty: {} };
  const cancelledKeys = new Set(cancelledRooms.map((room) => room.roomKey));
  const boardRooms: BoardRoom[] = [...rooms, ...cancelledRooms].map((room) => ({
    ...room,
    cancelled: cancelledKeys.has(room.roomKey),
    people: (byRoom.get(room.roomKey) ?? []).map((row) => ({
      at: row.createdAt,
      by: nameOf(row.createdBy),
      name: nameOf(row.userId) ?? "—",
      trainee: profileOf(profiles, row.userId).trainee,
      userId: row.userId,
      hasRecord: personHasRoomRecord(daySessions, room, row.userId),
    })),
    suggested: (suggestedBy.get(room.roomKey) ?? []).map((userId) => ({ name: nameOf(userId) ?? "—", userId })),
  }));

  const fixedByUser = new Map<string, { propertyName: string; tier: number }[]>();
  for (const [propertyName, tiers] of Object.entries(fixedTiers)) {
    for (const [userId, tier] of Object.entries(tiers)) fixedByUser.set(userId, [...(fixedByUser.get(userId) ?? []), { propertyName, tier }]);
  }

  const people: BoardPerson[] = allIds.map((userId) => {
    // 현장 인원 목록 밖(신청만 남은 사람 등)은 「미신청」에서 뺀다(R-J14). 처음 출근 시각은 그 사람 실제 팀 종류 · 소속 지점으로 같은 순서(J3e).
    const member: FieldMember = memberById.get(userId) ?? { name: nameOf(userId) ?? "—", phone: "", tier: null, userId, fieldTeam: false, ...(extraContexts.get(userId) ?? NO_MEMBER_CONTEXT) };
    const app = appByUser.get(userId) ?? null;
    const profile = profileOf(profiles, userId);
    const counts = traineeByUser(userId);
    const base = resolveFirstStartMinutes({ conditions, homeSiteId: member.homeSiteId, personMinutes: profile.defaultStartMinutes, teamKind: member.teamKind });
    // 그 사람 방 — 유령 배정(예약 취소로 목록에 없는 방, C14)은 빼서, 그 방만 있던 사람은 「배정 전」으로 위에 뜬다(문서 37 4-2-d).
    // 그 방 자체는 「취소됨」 묶음에 이름과 함께 남아 빼기로 정리한다.
    // 몫 · 방은 제안 입력과 같은 함수(`personDayWork`) — 기록 있는 배정은 목록에 없어도 든다.
    const work = personDayWork(byUser.get(userId) ?? [], rooms, daySessions);
    const mine = work.rows;
    return {
      applied: Boolean(app),
      cancelRequestNote: app?.cancelRequestNote ?? null,
      cancelRequested: Boolean(app?.cancelRequestedAt) && !app?.cancelledAt,
      cancelled: Boolean(app?.cancelledAt),
      fixed: (fixedByUser.get(userId) ?? []).sort((a, b) => a.tier - b.tier),
      lastWorked: activity.get(userId)?.last ?? null,
      load: work.load,
      memo: profile.memo,
      monthDays: activity.get(userId)?.monthDays ?? 0,
      name: member.name,
      phone: member.phone,
      priority: profile.priority,
      member: {
        employmentType: employmentHistory ? resolveEmploymentType(employmentHistory.get(userId) ?? [], date) : null,
        isDeveloper: operatorIds.has(userId),
        teamKind: member.teamKind,
        tier: member.tier,
      },
      notApplied: isNotApplied({ applied: Boolean(app), fieldTeam: member.fieldTeam }),
      rooms: mine
        .map((row) => ({ propertyName: row.propertyName, roomKey: row.roomKey, roomLabel: row.roomLabel, withOthers: (byRoom.get(row.roomKey)?.length ?? 1) - 1 }))
        .sort(compareAssignRooms),
      source: app?.source ?? null,
      startException: app?.startMinutes != null && app.startMinutes !== base,
      startMinutes: app?.startMinutes ?? base,
      trainee: profile.trainee,
      traineeAsk: profile.trainee && counts.total >= profile.traineeCheckAt,
      traineeByProperty: counts.byProperty,
      traineeCount: counts.total,
      trainer: isTrainer(profile),
      userId,
    };
  });

  const applied = people.filter((p) => p.applied && !p.cancelled);
  const latest = assignments.at(-1) ?? null;
  const activeRooms = boardRooms.filter((room) => !room.cancelled);
  const board: DayBoard = {
    addBlockedRoomKeys: [...new Set([...heldForAdd, ...rooms.filter((room) => !canAddRoom(room, false)).map((room) => room.roomKey)])],
    usualByRoomKey,
    counts: {
      applied: applied.length,
      assigned: applied.filter((p) => p.rooms.length > 0).length,
      notApplied: people.filter((p) => p.notApplied).length,
      open: activeRooms.filter((room) => isOpenRoom(room, room.people.length)).length,
      rooms: activeRooms.length,
      waiting: applied.filter((p) => p.rooms.length === 0).length,
    },
    date,
    lastChange: latest ? { at: latest.createdAt, name: nameOf(latest.createdBy) ?? "—" } : null,
    mainProperties: profileOf(profiles, viewerId).mainProperties,
    people,
    properties: [...new Set(boardRooms.map((room) => room.propertyName))],
    rooms: boardRooms,
    rules: settings.rules,
    shortRoomKeys: shortRoomKeys(suggestRooms, suggestions),
  };
  return { board, fixedTiers, suggestPeople, suggestRooms };
}

/** 하루 보기의 제안을 서버에서 다시 계산(「고정 인력 먼저 넣기」 · 「제안대로 넣기」 서버 액션이 쓴다 — 화면 값을 믿지 않는다). */
export async function computeDaySuggestions(
  supabase: Client,
  organizationId: string,
  date: string,
  onlyFixed: boolean,
  ownerId: string,
): Promise<Array<Suggestion & { propertyName: string; roomLabel: string }>> {
  const day = await buildDay(supabase, organizationId, date, ownerId);
  const byKey = new Map(day.board.rooms.map((room) => [room.roomKey, room]));
  return suggestAssignments({ fixedTiers: day.fixedTiers, onlyFixed, people: day.suggestPeople, rooms: day.suggestRooms, rules: day.board.rules }).map((s) => ({
    ...s,
    propertyName: byKey.get(s.roomKey)!.propertyName,
    roomLabel: byKey.get(s.roomKey)!.roomLabel,
  }));
}

// ── 월 보기 ──────────────────────────────────────────────────────────────────────────────────────

export type MonthCell = { applied: boolean; cancelled: boolean; rooms: number };

export type MonthBoard = {
  ym: string;
  days: string[];
  totals: { date: string; rooms: number; applied: number; open: number }[];
  people: { userId: string; name: string; tag: "fixed" | "priority" | "trainee" | null; fixedTier: number | null; trainee: number; total: number; cells: MonthCell[] }[];
};

/**
 * 날짜별 미배정 방 수(오늘부터 그달 끝까지) — 하루 보기 날짜 고르기 달력에 숫자로 표시. 하루 보기와 같은 계산(`loadRangeDayRooms` — 문서 45 C9).
 * 지난날은 세지 않는다(월 보기도 지난날 경고를 빨갛게 그리지 않는다).
 */
function assignedKeysByDate(rows: readonly { workDate: string; roomKey: string }[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const row of rows) {
    let set = out.get(row.workDate);
    if (!set) out.set(row.workDate, (set = new Set()));
    set.add(row.roomKey);
  }
  return out;
}

export async function loadMonthOpenCounts(supabase: Client, organizationId: string, ym: string, today: string): Promise<Record<string, number>> {
  const days = monthDays(ym).filter((date) => date >= today);
  if (days.length === 0) return {};
  const from = days[0];
  const to = days.at(-1)!;
  const [plans, assignments] = await Promise.all([loadRangeDayRooms(supabase, organizationId, from, to, null), loadAssignments(supabase, organizationId, from, to)]);
  const assignedByDate = assignedKeysByDate(assignments);
  const out: Record<string, number> = {};
  for (const date of days) {
    const open = countOpenRooms(plans.get(date) ?? [], assignedByDate.get(date) ?? new Set());
    if (open > 0) out[date] = open;
  }
  return out;
}

export async function loadMonthBoard(supabase: Client, organizationId: string, ym: string, ownerId: string): Promise<MonthBoard> {
  const days = monthDays(ym);
  const from = days[0];
  const to = days.at(-1)!;
  const shared = createSharedRoomReads(supabase, organizationId, from, to);
  const [plans, members, profiles, fixedTiers, assignments, applications, monthRecords] = await Promise.all([
    loadRangeDayRooms(supabase, organizationId, from, to, ownerId, shared),
    loadFieldMembers(supabase, organizationId),
    loadStaffProfiles(supabase, organizationId, ownerId),
    loadFixedTiers(supabase, organizationId, ownerId),
    loadAssignments(supabase, organizationId, from, to),
    loadApplications(supabase, organizationId, from, to),
    shared.sessions(from, to),
  ]);
  const assignedRooms = assignedKeysByDate(assignments);
  // 칸 숫자는 살아 있는 배정만(유령 배정 C14 — 그날 목록에 없는 방은 하루 보기 「취소됨」에서 정리한다).
  const cellRooms = new Map<string, number>();
  for (const row of liveAssignments(assignments, plans, monthRecords)) {
    cellRooms.set(`${row.userId}|${row.workDate}`, (cellRooms.get(`${row.userId}|${row.workDate}`) ?? 0) + 1);
  }
  const appKey = new Map(applications.map((a) => [`${a.userId}|${a.workDate}`, a]));
  const totals = days.map((date) => {
    const list = plans.get(date) ?? [];
    return { applied: applications.filter((a) => a.workDate === date && !a.cancelledAt).length, date, open: countOpenRooms(list, assignedRooms.get(date) ?? new Set()), rooms: list.length };
  });
  const ids = [...new Set([...members.map((m) => m.userId), ...applications.map((a) => a.userId), ...assignments.map((a) => a.userId)])];
  const names = new Map(members.map((m) => [m.userId, m.name]));
  const missing = ids.filter((id) => !names.has(id));
  if (missing.length > 0) {
    const extra = await supabase.from("profiles").select("id, name").in("id", missing);
    for (const row of extra.data ?? []) names.set(row.id, row.name);
  }
  const bestTier = (userId: string) => {
    const tiers = Object.values(fixedTiers).map((t) => t[userId]).filter((t): t is number => t !== undefined);
    return tiers.length ? Math.min(...tiers) : null;
  };
  const people = ids
    .map((userId) => {
      const profile = profileOf(profiles, userId);
      const cells = days.map((date) => {
        const app = appKey.get(`${userId}|${date}`);
        return { applied: Boolean(app), cancelled: Boolean(app?.cancelledAt), rooms: cellRooms.get(`${userId}|${date}`) ?? 0 };
      });
      const tier = bestTier(userId);
      return {
        cells,
        fixedTier: tier,
        name: names.get(userId) ?? "—",
        tag: tier ? ("fixed" as const) : profile.trainee ? ("trainee" as const) : profile.priority ? ("priority" as const) : null,
        total: cells.reduce((sum, c) => sum + c.rooms, 0),
        trainee: 0,
        userId,
      };
    })
    // 이번 달에 신청이나 배정이 있는 사람 먼저, 그 안에서 고정 순위 · 이름.
    .sort((a, b) => {
      const activeA = a.cells.some((c) => c.applied || c.rooms > 0) ? 0 : 1;
      const activeB = b.cells.some((c) => c.applied || c.rooms > 0) ? 0 : 1;
      return activeA - activeB || (a.fixedTier ?? 99) - (b.fixedTier ?? 99) || a.name.localeCompare(b.name, "ko");
    });
  return { days, people, totals, ym };
}

/** 월 자동 제안 — 날짜마다 그날 신청자 · 미배정 방으로 하루 제안을 돌린다(이미 배정된 방은 그대로). 방 목록 · 몫은 하루 보기와 같은 계산(문서 45 C9 · L4). */
export async function computeMonthSuggestions(
  supabase: Client,
  organizationId: string,
  ym: string,
  fromDate: string,
  ownerId: string,
): Promise<{ suggestions: Array<Suggestion & { workDate: string; propertyName: string; roomLabel: string }>; openTotal: number; shortDays: string[]; leftTotal: number }> {
  const days = monthDays(ym).filter((date) => date >= fromDate);
  if (days.length === 0) return { leftTotal: 0, openTotal: 0, shortDays: [], suggestions: [] };
  const shared = createSharedRoomReads(supabase, organizationId, days[0], days.at(-1)!);
  const [plans, members, profiles, fixedTiers, settings, assignments, applications, rangeRecords, conditions] = await Promise.all([
    loadRangeDayRooms(supabase, organizationId, days[0], days.at(-1)!, ownerId, shared),
    loadFieldMembers(supabase, organizationId),
    loadStaffProfiles(supabase, organizationId, ownerId),
    loadFixedTiers(supabase, organizationId, ownerId),
    loadAssignSettings(supabase, organizationId, ownerId),
    loadAssignments(supabase, organizationId, days[0], days.at(-1)!),
    loadApplications(supabase, organizationId, days[0], days.at(-1)!),
    shared.sessions(days[0], days.at(-1)!),
    loadWorkConditions(supabase, organizationId),
  ]);
  const memberById = new Map(members.map((m) => [m.userId, m]));
  const memberIds = new Set(memberById.keys());
  // 이번 달 근무 일수(방 수가 아니라 날 수) — 앞날에 제안한 날도 더해 가며 센다(「근무 일수 적은 사람 먼저」). 유령 배정은 근무가 아니다(C14).
  const monthDaysOf = new Map<string, Set<string>>();
  const addWorkDay = (userId: string, date: string) => {
    let set = monthDaysOf.get(userId);
    if (!set) monthDaysOf.set(userId, (set = new Set()));
    set.add(date);
  };
  for (const row of liveAssignments(assignments, plans, rangeRecords)) addWorkDay(row.userId, row.workDate);
  const out: Array<Suggestion & { workDate: string; propertyName: string; roomLabel: string }> = [];
  let openTotal = 0;
  let leftTotal = 0;
  const shortDays: string[] = [];
  for (const date of days) {
    const dayRooms = plans.get(date) ?? [];
    if (dayRooms.length === 0) continue;
    const dayAssign = assignments.filter((a) => a.workDate === date);
    const { suggestPeople: people, suggestRooms: rooms } = suggestInputsForDay({
      assignments: dayAssign,
      records: rangeRecords.filter((row) => row.cleaning_date === date),
      people: suggestCandidates(
        applications.filter((a) => a.workDate === date),
        memberIds,
      ).map((a) => suggestPersonOf(a, memberById.get(a.userId)!, profileOf(profiles, a.userId), monthDaysOf.get(a.userId)?.size ?? 0, conditions)),
      rooms: dayRooms,
    });
    openTotal += rooms.filter((room) => room.assigned.length === 0).length;
    const day = suggestAssignments({ fixedTiers, people, rooms, rules: settings.rules });
    const filledOpen = new Set(day.map((s) => s.roomKey));
    if (rooms.some((room) => room.assigned.length === 0 && !filledOpen.has(room.roomKey))) shortDays.push(date);
    leftTotal += leftAfterSuggest(rooms, day);
    const byKey = new Map(dayRooms.map((room) => [room.roomKey, room]));
    for (const s of day) {
      const room = byKey.get(s.roomKey)!;
      out.push({ ...s, propertyName: room.propertyName, roomLabel: room.roomLabel, workDate: date });
      addWorkDay(s.userId, date);
    }
  }
  return { leftTotal, openTotal, shortDays, suggestions: out };
}

// ── 알바 화면 — 내 시프트 · 오늘 내 방 ─────────────────────────────────────────────────────────

export type MyShiftDay = { date: string; state: ShiftDayState; rooms: number; cancelRequested: boolean };

/** 건물 + 방 — 화면이 건물 이름을 보는 사람 언어로 바꿔 그린다(미리 붙인 「건물 방」 문자열을 내리지 않는다 · 2026-10-26). */
export type AssignPlace = { propertyName: string; roomLabel: string };

export type MyShiftDetail = {
  date: string;
  state: ShiftDayState;
  startMinutes: number;
  cancelRequested: boolean;
  /** 관리자가 그날 일정을 취소함 — 끝낸 방만 남은 날(문서 45 A7). 취소 요청을 내밀지 않는다. */
  cancelled: boolean;
  rooms: { roomKey: string; propertyName: string; roomLabel: string; mates: string[] }[];
  /** 같이 일하는 사람 — 내가 배정된 날 중 오늘 · 내일만(서버가 거른다). */
  mates: { name: string; rooms: AssignPlace[] }[] | null;
};

export async function loadMyShift(
  supabase: Client,
  organizationId: string,
  userId: string,
  ym: string,
  today: string,
): Promise<{ days: MyShiftDay[]; upcoming: MyShiftDetail[]; details: MyShiftDetail[]; summary: { applied: number; assigned: number } }> {
  const compareAssignRooms = assignRoomComparator(buildingOrderOf(await getOrgBuildingCatalog(organizationId)));
  const days = monthDays(ym);
  const from = days[0] < today ? days[0] : today;
  const to = addDays(today, 7) > days.at(-1)! ? addDays(today, 7) : days.at(-1)!;
  // 달력 「배정 없음」은 오늘부터만 미배정 수를 본다(`shiftDayState` — 지난 날은 보지 않는다).
  const planFrom = from > today ? from : today;
  const shared = createSharedRoomReads(supabase, organizationId, planFrom, to);
  const [plans, myApps, readAssign, shiftRecords, conditions, myContexts] = await Promise.all([
    loadRangeDayRooms(supabase, organizationId, planFrom, to, null, shared),
    loadApplications(supabase, organizationId, from, to, userId),
    loadAssignments(supabase, organizationId, from, to),
    shared.sessions(planFrom, to),
    loadWorkConditions(supabase, organizationId),
    loadMemberWorkContexts(supabase, organizationId, [userId]),
  ]);
  const myContext = myContexts.get(userId) ?? NO_MEMBER_CONTEXT;
  // 유령 배정(그날 청소할 방 목록에 없는 배정 — 예약 취소 · 날짜 변경, C14)은 방 수 · 상태에서 뺀다. 목록을 읽은 날(오늘부터)만 판단한다.
  // 오늘 화면(`loadTodayRooms`)은 그 방을 「예약이 바뀌었어요」로 따로 보여 준다.
  const allAssign = liveAssignments(readAssign, plans, shiftRecords);
  const appBy = new Map(myApps.map((a) => [a.workDate, a]));
  const assignedKeys = new Map<string, Set<string>>();
  const mineBy = new Map<string, AssignmentRow[]>();
  for (const row of allAssign) {
    let set = assignedKeys.get(row.workDate);
    if (!set) assignedKeys.set(row.workDate, (set = new Set()));
    set.add(row.roomKey);
    if (row.userId === userId) mineBy.set(row.workDate, [...(mineBy.get(row.workDate) ?? []), row]);
  }
  // 기본 출근 시각은 배정 담당마다 따로 — 그날 내 방을 넣은 사람이 정한 값, 없으면 근무 조건(내 소속 지점 → 회사, 내 팀 종류) → 09:00(J3e).
  // 담당 · 신청 시각은 출근 막기 · 출근 늦음 알림과 같은 공용 판정 — 유령을 빼기 전 배정에서 고르고 **시각에만** 쓴다(방 · 상태는 위 `mineBy`).
  const firstMine = firstAssignments(readAssign.filter((row) => row.userId === userId), (row) => ({ createdAt: row.createdAt, id: row.id, key: row.workDate }));
  const myOwners = [...new Set([...firstMine.values()].map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const ownerProfiles = await loadProfilesByOwners(supabase, organizationId, myOwners, [userId]);
  const startOf = (date: string) => {
    const owner = firstMine.get(date)?.createdBy;
    const personMinutes = owner ? ownerProfiles.get(`${owner}|${userId}`)?.defaultStartMinutes : null;
    return resolveDayStart({ applicationMinutes: applicationStartOf(appBy.get(date)), conditions, homeSiteId: myContext.homeSiteId, personMinutes, teamKind: myContext.teamKind }).minutes;
  };
  const stateOf = (date: string): ShiftDayState => {
    const app = appBy.get(date);
    const list = plans.get(date) ?? [];
    return shiftDayState({ applied: Boolean(app), cancelled: Boolean(app?.cancelledAt), isPast: date < today, myRooms: mineBy.get(date)?.length ?? 0, openRooms: countOpenRooms(list, assignedKeys.get(date) ?? new Set()), totalRooms: list.length });
  };
  const monthList = days.map((date) => ({
    cancelRequested: Boolean(appBy.get(date)?.cancelRequestedAt) && !appBy.get(date)?.cancelledAt,
    date,
    rooms: mineBy.get(date)?.length ?? 0,
    state: stateOf(date),
  }));

  // 다가오는 일정 — 오늘부터 7일 중 신청 · 배정이 있는 날.
  const nameIds = [...new Set(allAssign.map((row) => row.userId))];
  const names = new Map<string, string>();
  if (nameIds.length > 0) {
    const result = await supabase.from("profiles").select("id, name").in("id", nameIds);
    for (const row of result.data ?? []) names.set(row.id, row.name);
  }
  const detailOf = (date: string): MyShiftDetail | null => {
    const app = appBy.get(date);
    const mine = mineBy.get(date) ?? [];
    if (!app && mine.length === 0) return null;
    const dayRows = allAssign.filter((row) => row.workDate === date);
    // 같이 일하는 사람은 내가 배정된 날 중 오늘 · 내일만 — 서버가 데이터를 주지 않는다(불만 · 논쟁 방지, 사용자 결정 2026-10-20).
    const showMates = mine.length > 0 && (date === today || date === addDays(today, 1));
    const matesMap = new Map<string, AssignPlace[]>();
    if (showMates) {
      for (const row of dayRows) {
        if (row.userId === userId) continue;
        matesMap.set(row.userId, [...(matesMap.get(row.userId) ?? []), { propertyName: row.propertyName, roomLabel: row.roomLabel }]);
      }
    }
    return {
      cancelRequested: Boolean(app?.cancelRequestedAt) && !app?.cancelledAt,
      cancelled: Boolean(app?.cancelledAt),
      date,
      mates: showMates ? [...matesMap.entries()].map(([id, rooms]) => ({ name: names.get(id) ?? "—", rooms })) : null,
      rooms: mine
        .map((row) => ({
          mates: showMates ? dayRows.filter((r) => r.roomKey === row.roomKey && r.userId !== userId).map((r) => names.get(r.userId) ?? "—") : [],
          propertyName: row.propertyName,
          roomKey: row.roomKey,
          roomLabel: row.roomLabel,
        }))
        .sort(compareAssignRooms),
      startMinutes: startOf(date),
      state: stateOf(date),
    };
  };
  const upcoming: MyShiftDetail[] = [];
  for (let i = 0; i <= 7; i++) {
    const detail = detailOf(addDays(today, i));
    if (detail) upcoming.push(detail);
  }
  const details = [...new Set([...days, ...upcoming.map((d) => d.date)])]
    .map((date) => detailOf(date))
    .filter((detail): detail is MyShiftDetail => detail !== null);
  return {
    details,
    days: monthList,
    summary: { applied: monthList.filter((d) => appBy.has(d.date)).length, assigned: monthList.filter((d) => d.rooms > 0).length },
    upcoming,
  };
}

/**
 * `changed` — 배정은 남았는데 오늘 청소 목록에서 빠진 방(예약 취소 · 체크아웃 날짜 변경). 알바에게 흐리게 「예약이 바뀌었어요 · 청소 안 함」.
 * `taskKey` — 시작할 때 쓰는 청소 종류(`todayTaskKey`, 서버 `startMyRoom` 이 같은 계산을 다시 한다).
 */
/** `mates[].state` — 2인 방에서 같이 하는 사람의 오늘 기록(페이지가 채운다, 2026-11-02 점검 C1). */
export type TodayRoom = AssignRoom & {
  mates: { userId: string; name: string; trainee: boolean; state?: "progress" | "done" | null }[];
  changed: boolean;
  taskKey: TodayTaskKey;
};

export async function loadTodayRooms(
  supabase: Client,
  organizationId: string,
  userId: string,
  date: string,
): Promise<{
  date: string;
  startMinutes: number;
  rooms: TodayRoom[];
  mates: { name: string; rooms: AssignPlace[] }[];
  changedLastNight: { at: string; rooms: AssignPlace[] }[];
  state: ShiftDayState;
  /** 「배정 없음」 중 관리자가 그날 일정을 취소한 경우 — 빈 화면 문구를 「방이 모두 배정됨」과 가른다(2026-11-02). */
  cancelled: boolean;
  tomorrow: { date: string; state: ShiftDayState; rooms: number };
}> {
  const compareAssignRooms = assignRoomComparator(buildingOrderOf(await getOrgBuildingCatalog(organizationId)));
  const tomorrow = addDays(date, 1);
  const shared = createSharedRoomReads(supabase, organizationId, date, tomorrow);
  const [dayRooms, assign, apps, tomorrowPlans, stayKeys, todayRecords, tomorrowRecords, conditions, myContexts] = await Promise.all([
    loadAssignDayRooms(supabase, organizationId, date, null, shared),
    loadAssignments(supabase, organizationId, date, tomorrow),
    loadApplications(supabase, organizationId, date, tomorrow, userId),
    loadRangeDayRooms(supabase, organizationId, tomorrow, tomorrow, null, shared),
    // 청소 종류(표시용)만 쓰는 값 — 못 읽어도 화면 전체를 깨지 않고 체크아웃으로 보인다(시작은 서버가 다시 계산).
    loadStayKeysOrEmpty(supabase, organizationId, date),
    shared.sessions(date, date),
    shared.sessions(tomorrow, tomorrow),
    // 근무 조건 · 내 팀 종류 · 소속 지점 — 처음 출근 시각(J3e). 앞 읽기와 같이 한 번에.
    loadWorkConditions(supabase, organizationId),
    loadMemberWorkContexts(supabase, organizationId, [userId]),
  ]);
  const todayRows = assign.filter((row) => row.workDate === date);
  const mine = todayRows.filter((row) => row.userId === userId);
  const ids = [...new Set(todayRows.map((row) => row.userId))];
  // 견습 · 큰 방 · 기본 출근 시각은 배정 담당마다 따로 — 그 방을 넣은 사람이 정한 값으로 보여 준다.
  const owners = [...new Set(todayRows.map((row) => row.createdBy).filter((id): id is string => Boolean(id)))];
  const names = new Map<string, string>();
  const [nameResult, ownerProfiles, ownerRooms] = await Promise.all([
    ids.length > 0 ? supabase.from("profiles").select("id, name").in("id", ids) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    loadProfilesByOwners(supabase, organizationId, owners, ids),
    owners.length > 0
      ? supabase.from("cleaning_room_settings").select("owner_id, room_key, usual_headcount").eq("organization_id", organizationId).in("owner_id", owners)
      : Promise.resolve({ data: [] as { owner_id: string; room_key: string; usual_headcount: number }[] }),
  ]);
  for (const row of nameResult.data ?? []) names.set(row.id, row.name);
  const usualBy = new Map((ownerRooms.data ?? []).map((row) => [`${row.owner_id}|${row.room_key}`, row.usual_headcount]));
  const profileBy = (owner: string | null, id: string) => (owner ? ownerProfiles.get(`${owner}|${id}`) : undefined);
  const roomBy = new Map(dayRooms.map((room) => [room.roomKey, room]));
  const activeDefers = mine.some((row) => !roomBy.has(row.roomKey)) ? activeDeferUntil(await shared.holds(date, date), date) : new Map<string, string>();
  const rooms: TodayRoom[] = mine
    .map((row) => {
      const room = roomBy.get(row.roomKey);
      const mates = todayRows
        .filter((r) => r.roomKey === row.roomKey && r.userId !== userId)
        .map((r) => ({ userId: r.userId, name: names.get(r.userId) ?? "—", trainee: profileBy(r.createdBy, r.userId)?.trainee ?? false }));
      const usualHeadcount = (row.createdBy ? usualBy.get(`${row.createdBy}|${row.roomKey}`) : undefined) ?? 1;
      if (room) return { ...room, mates, usualHeadcount, changed: false, taskKey: todayTaskKey(room, stayKeys) };
      // 그 사이 예약이 취소 · 변경돼 오늘 청소 목록에서 빠진 방 — 조용히 지우지 않고 「예약이 바뀌었어요 · 청소 안 함」으로 남긴다
      // (관리자가 정리할 때까지). 시작은 화면 · 서버 모두 막는다(2026-11-02 점검 결정 ③).
      return {
        changed: true,
        taskKey: "checkout" as const,
        arrivingGuests: null,
        arrivingGuestName: null,
        carriedFrom: null,
        carryDays: 0,
        deferredUntil: activeDefers.get(row.roomKey) ?? null,
        resolvedHold: false,
        hasTurnover: false,
        holdReason: null,
        mates,
        nextCheckInDate: null,
        nextGuests: null,
        nextGuestName: null,
        note: null,
        propertyName: row.propertyName,
        roomKey: row.roomKey,
        roomLabel: row.roomLabel,
        sessionRoomLabel: buildSessionRoomLabel(row.propertyName, row.roomLabel),
        source: "checkout" as const,
        status: "pending" as const,
        partial: null,
        usualHeadcount,
      };
    })
    .sort(compareAssignRooms);
  const matesMap = new Map<string, AssignPlace[]>();
  if (mine.length > 0) {
    for (const row of todayRows) {
      if (row.userId === userId) continue;
      matesMap.set(row.userId, [...(matesMap.get(row.userId) ?? []), { propertyName: row.propertyName, roomLabel: row.roomLabel }]);
    }
  }
  // 「어젯밤 바뀜」 — 전날 18시(도쿄) 이후에 더해진 내 방.
  const cutoff = Date.parse(`${addDays(date, -1)}T18:00:00+09:00`);
  const changed = mine.filter((row) => Date.parse(row.createdAt) >= cutoff && Date.parse(row.createdAt) < Date.parse(`${date}T06:00:00+09:00`));
  const app = apps.find((a) => a.workDate === date);
  const myContext = myContexts.get(userId) ?? NO_MEMBER_CONTEXT;
  // 내 일정 · 출근 막기 · 출근 늦음 알림과 같은 공용 판정.
  const firstMine = firstAssignments(mine, (row) => ({ createdAt: row.createdAt, id: row.id, key: row.workDate })).get(date);
  const start = resolveDayStart({
    applicationMinutes: applicationStartOf(app),
    conditions,
    homeSiteId: myContext.homeSiteId,
    personMinutes: profileBy(firstMine?.createdBy ?? null, userId)?.defaultStartMinutes,
    teamKind: myContext.teamKind,
  });
  const todayTotal = dayRooms.length;
  // 미룸 · 처리 끝 방은 미배정으로 세지 않는다(문서 45 C10).
  const todayOpen = countOpenRooms(dayRooms, new Set(todayRows.map((row) => row.roomKey)));
  // 상태 · 내일 방 수는 살아 있는 배정만(C14) — 예약이 바뀐 방은 위 목록에 흐리게 남지만 「배정됨」으로 세지 않는다.
  const myLive = mine.filter((row) => !isGhostAssignment(row, dayRooms, todayRecords)).length;
  const tApp = apps.find((a) => a.workDate === tomorrow);
  const tomorrowRows = assign.filter((row) => row.workDate === tomorrow);
  const tRows = liveAssignments(tomorrowRows, tomorrowPlans, tomorrowRecords);
  const tAssigned = new Set(tRows.map((row) => row.roomKey));
  const tPlan = tomorrowPlans.get(tomorrow) ?? [];
  const tMine = tRows.filter((row) => row.userId === userId).length;
  return {
    changedLastNight: changed.length ? [{ at: changed.at(-1)!.createdAt, rooms: changed.map((row) => ({ propertyName: row.propertyName, roomLabel: row.roomLabel })) }] : [],
    date,
    mates: [...matesMap.entries()].map(([id, list]) => ({ name: names.get(id) ?? "—", rooms: list })),
    rooms,
    startMinutes: start.minutes,
    state: shiftDayState({ applied: Boolean(app), cancelled: Boolean(app?.cancelledAt), isPast: false, myRooms: myLive, openRooms: todayOpen, totalRooms: todayTotal }),
    cancelled: Boolean(app?.cancelledAt) && myLive === 0,
    tomorrow: {
      date: tomorrow,
      rooms: tMine,
      state: shiftDayState({
        applied: Boolean(tApp),
        cancelled: Boolean(tApp?.cancelledAt),
        isPast: false,
        myRooms: tMine,
        openRooms: countOpenRooms(tPlan, tAssigned),
        totalRooms: tPlan.length,
      }),
    },
  };
}

// ── Slack 청소 명단 담당자 ───────────────────────────────────────────────────────────────────────

/** 물리 객실 키 → 「이름 · 이름」. 배정이 없는 날이면 빈 지도(수기 담당자 입력이 그대로 쓰인다). */
export async function loadAssignedNamesByRoom(supabase: Client, organizationId: string, date: string): Promise<Map<string, string>> {
  const rows = await loadAssignments(supabase, organizationId, date, date);
  if (rows.length === 0) return new Map();
  const ids = [...new Set(rows.map((row) => row.userId))];
  const profiles = await supabase.from("profiles").select("id, name").in("id", ids);
  const names = new Map((profiles.data ?? []).map((row) => [row.id, row.name]));
  const out = new Map<string, string[]>();
  for (const row of rows) out.set(row.roomKey, [...(out.get(row.roomKey) ?? []), names.get(row.userId) ?? "—"]);
  return new Map([...out.entries()].map(([key, list]) => [key, list.join(" · ").slice(0, 120)]));
}

// ── 배정 설정 화면 ───────────────────────────────────────────────────────────────────────────────

export type SettingsPerson = {
  userId: string;
  name: string;
  /** 「단계 · 고용 형태」 표시용(17g §7-1) — 고용 형태는 오늘 기준. */
  member: MemberDescriptor;
  profile: StaffProfile;
  /** 보이는 처음 출근 시각(분) — `resolveFirstStart` 결과(J3e). */
  defaultStartMinutes: number;
  /** 그 값이 어디서 왔나 — 사람별 · 지점 · 회사 · 기본 9:00. */
  startSource: FirstStartSource;
  /** 소속 지점(`memberships.home_site_id`). */
  homeSiteId: string | null;
  traineeCount: number;
  lastWorked: string | null;
  monthDays: number;
};

/** 근무 조건 표 · 소속 지점 고르기에 쓰는 회사 지점(출근 지점). 이름은 페이지가 언어에 맞춰 붙인다(`localizeAttendanceSiteName`). */
export type SettingsSite = {
  id: string;
  active: boolean;
  name: string;
  properties: { display_name_ko: string | null; display_name_ja: string | null; display_name_en: string | null } | null;
};

export type SettingsView = {
  settings: AssignSettings;
  /** 회사 근무 조건 — 회사 기본 줄 + 지점별 줄(팀 종류별 처음 출근 시각, 분). 줄이 없는 칸은 빠진다(J3e). */
  workConditions: WorkConditions;
  /** 회사 지점 — 활성 지점 + 근무 조건 줄이나 소속 지점으로 쓰이는 비활성 지점(지울 수 있게). */
  sites: SettingsSite[];
  people: SettingsPerson[];
  fixed: FixedStaffRow[];
  properties: string[];
  rooms: { roomKey: string; propertyName: string; roomLabel: string; headcount: number }[];
};

export async function loadSettingsView(
  supabase: Client,
  organizationId: string,
  today: string,
  roomOptions: Array<{ roomKey: string; propertyName: string; roomLabel: string }>,
  ownerId: string,
): Promise<SettingsView> {
  const compareAssignRooms = assignRoomComparator(buildingOrderOf(await getOrgBuildingCatalog(organizationId)));
  const [settings, members, profiles, fixed, roomSettings, conditions, siteRows] = await Promise.all([
    loadAssignSettings(supabase, organizationId, ownerId),
    loadFieldMembers(supabase, organizationId),
    loadStaffProfiles(supabase, organizationId, ownerId),
    loadFixedStaffRows(supabase, organizationId, ownerId),
    supabase.from("cleaning_room_settings").select("room_key, usual_headcount").eq("organization_id", organizationId).eq("owner_id", ownerId),
    loadWorkConditions(supabase, organizationId),
    supabase
      .from("attendance_sites")
      .select("id, name, is_active, properties(display_name_ko, display_name_ja, display_name_en)")
      .eq("organization_id", organizationId)
      .order("name"),
  ]);
  if (siteRows.error) throw new Error(siteRows.error.message);
  const usedSiteIds = new Set([...Object.keys(conditions.sites), ...members.map((m) => m.homeSiteId).filter((id): id is string => Boolean(id))]);
  const sites: SettingsSite[] = (siteRows.data ?? [])
    .filter((row) => row.is_active || usedSiteIds.has(row.id))
    .map((row) => {
      const property = Array.isArray(row.properties) ? (row.properties[0] ?? null) : (row.properties ?? null);
      return { active: row.is_active, id: row.id, name: row.name, properties: property };
    });
  const ids = members.map((m) => m.userId);
  const [trainee, activity, operatorIds, employmentHistory] = await Promise.all([
    loadTraineeCounts(supabase, organizationId, ids, today),
    loadAttendanceActivity(supabase, organizationId, ids, today),
    readActiveOperatorIds(supabase, ids),
    loadEmploymentHistoryByUser(supabase, organizationId, ids),
  ]);
  const headcount = new Map((roomSettings.data ?? []).map((row) => [row.room_key, row.usual_headcount]));
  return {
    fixed,
    people: members.map((member) => {
      const profile = profileOf(profiles, member.userId);
      const start = resolveFirstStart({ conditions, homeSiteId: member.homeSiteId, personMinutes: profile.defaultStartMinutes, teamKind: member.teamKind });
      return {
        defaultStartMinutes: start.minutes,
        homeSiteId: member.homeSiteId,
        startSource: start.source,
        lastWorked: activity.get(member.userId)?.last ?? null,
        monthDays: activity.get(member.userId)?.monthDays ?? 0,
        name: member.name,
        profile,
        member: {
          employmentType: resolveEmploymentType(employmentHistory.get(member.userId) ?? [], today),
          isDeveloper: operatorIds.has(member.userId),
          teamKind: member.teamKind,
          tier: member.tier,
        },
        traineeCount: trainee.get(member.userId)?.total ?? 0,
        userId: member.userId,
      };
    }),
    properties: [...new Set(roomOptions.map((option) => option.propertyName))].sort((a, b) => compareAssignRooms({ propertyName: a, roomLabel: "" }, { propertyName: b, roomLabel: "" })),
    rooms: roomOptions
      .map((option) => ({ ...option, headcount: headcount.get(option.roomKey) ?? 1 }))
      .sort(compareAssignRooms),
    settings,
    sites,
    workConditions: conditions,
  };
}

// ── 월 비교표(방 수 ↔ 급여) ───────────────────────────────────────────────────────────────────────

export type CompareRow = {
  userId: string;
  name: string;
  trainee: boolean;
  fixedTier: number | null;
  /** 그달 일한 날이 모두 시급인가 — 고용 형태 이력(그날 줄, 없으면 월급). 비교표 「직원」 제외에 쓴다(0-J J3d). */
  hourly: boolean;
  priority: boolean;
  days: number;
  assigned: number;
  /** 청소한 방 — 자기 기록이 있는 방만 1개, 나누지 않는다(문서 45 C5). */
  cleaned: number;
  paidMinutes: number;
  pay: number;
};

/**
 * 사람마다 그달 배정 방 · 청소한 방(`cleanedRoomCount`) · 근무 시간 · 급여.
 * 급여는 근태 · 급여 화면과 같은 계산(`getMonthlyPayView`)을 그대로 읽는다 — 급여 계산은 바꾸지 않는다.
 * **호출하는 쪽이 급여 열람 권한을 먼저 확인한다.**
 */
export async function loadCompareRows(
  supabase: Client,
  organizationId: string,
  ym: string,
  ownerId: string,
  payView: (userId: string) => Promise<{ totalPaidMinutes: number; expectedGross: number; finalizedGross: number | null }>,
): Promise<CompareRow[]> {
  const days = monthDays(ym);
  const from = days[0];
  const to = days.at(-1)!;
  const shared = createSharedRoomReads(supabase, organizationId, from, to);
  const [members, profiles, fixedTiers, readAssign, plans, compareRecords, sessions] = await Promise.all([
    loadFieldMembers(supabase, organizationId),
    loadStaffProfiles(supabase, organizationId, ownerId),
    loadFixedTiers(supabase, organizationId, ownerId),
    loadAssignments(supabase, organizationId, from, to),
    loadRangeDayRooms(supabase, organizationId, from, to, null, shared),
    shared.sessions(from, to),
    readAllPages<SessionRow>((start, end) =>
      supabase
        .from("cleaning_sessions")
        .select("room_key, room_label, status, cleaning_date, staff_user_id, closed_without_cleaning")
        .eq("organization_id", organizationId)
        // 「청소한 기록」 = 완료이고 처리 끝이 아닌 기록(문서 45 표 3).
        .eq("status", "completed")
        .eq("closed_without_cleaning", false)
        .gte("cleaning_date", from)
        .lte("cleaning_date", to)
        .order("id")
        .range(start, end),
    ),
  ]);
  if (sessions.error) throw new Error(sessions.error.message);
  // 배정 방 · 날은 살아 있는 배정만(유령 배정 C14 — 예약이 취소돼 그날 목록에 없는 방은 일이 아니다).
  // 그 사람이 그 방을 실제로 청소한 기록(진행 중 · 완료)이 있으면 목록에 없어도 산다 — 청소한 방이 비교에서 빠지지 않게(2026-11-09 리뷰).
  const assignments = liveAssignments(readAssign, plans, compareRecords);
  const userIds = [...new Set(assignments.map((row) => row.userId))];
  const memberById = new Map(members.map((m) => [m.userId, m]));
  const missing = userIds.filter((id) => !memberById.has(id));
  const names = new Map(members.map((m) => [m.userId, m.name]));
  if (missing.length > 0) {
    const extra = await supabase.from("profiles").select("id, name").in("id", missing);
    for (const row of extra.data ?? []) names.set(row.id, row.name);
  }
  const [pays, history] = await Promise.all([
    Promise.all(userIds.map((id) => payView(id).catch(() => ({ expectedGross: 0, finalizedGross: null, totalPaidMinutes: 0 })))),
    // 고용 형태 이력 — 회사 한 번(사람마다 읽지 않음). 읽기 실패는 던진다(비교표가 틀린 「직원」 제외로 보이지 않게).
    loadEmploymentHistoryByUser(supabase, organizationId, userIds),
  ]);
  return userIds.map((userId, index) => {
    const mine = assignments.filter((row) => row.userId === userId);
    const profile = profileOf(profiles, userId);
    const tiers = Object.values(fixedTiers).map((t) => t[userId]).filter((t): t is number => t !== undefined);
    return {
      assigned: mine.length,
      cleaned: cleanedRoomCount(sessions.data ?? [], userId),
      days: new Set(mine.map((row) => row.workDate)).size,
      fixedTier: tiers.length ? Math.min(...tiers) : null,
      hourly: isHourlyOnAllDates(history.get(userId) ?? [], [...new Set(mine.map((row) => row.workDate))]),
      name: names.get(userId) ?? "—",
      paidMinutes: pays[index].totalPaidMinutes,
      pay: pays[index].finalizedGross ?? pays[index].expectedGross,
      priority: profile.priority,
      trainee: profile.trainee,
      userId,
    };
  });
}
