import type { SupabaseClient } from "@supabase/supabase-js";

import { tiersWithCapability } from "@/config/capabilities";
import { roomRecordDecision, sameRoomRecords } from "@/lib/cleaning-assign/room-key";
import type { CleaningExportFilters } from "@/lib/export/cleaning-filters";
import { resolveRequestCatalogLocation } from "@/lib/request-location";
import type { ActiveRoomCatalogItem } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import type { Database } from "@/types/database";

/** memberships.role 이 쓰는 DB enum. `.in("role", …)` 에 넘기려면 이 타입이어야 한다. */

export type CleaningSessionRow =
  Database["public"]["Tables"]["cleaning_sessions"]["Row"];

export type CleaningSessionWithStaff = CleaningSessionRow & {
  staff_name: string;
};

type ProfileName = {
  id: string;
  name: string;
};

export const cleaningTaskKeys = ["checkout", "simple", "long_stay"] as const;
export const cleaningOperatingTimeZone = "Asia/Tokyo";

/**
 * 조직의 **모든** 청소 세션을 읽을 수 있는 역할인가.
 *
 * 권한 키 `cleaning.read_all`(2026-10-20 레지스트리로 옮김). RLS 정책 `members can read relevant cleaning sessions` 와 **같은 목록을 유지해야 한다** —
 * 여기가 넓으면 화면이 있지도 않은 데이터를 기대하고, 좁으면 볼 수 있는 것을 감춘다.
 *
 * 왜 필요한가: `staff` / `part_time_staff` 는 자기 세션만 읽는다. 과거 날짜 화면에서 그 사실을
 * 모르고 그리면 **남이 끝낸 청소가 "기록 없음"으로 보여** 빠뜨린 청소처럼 읽힌다. 그래서 권한이
 * 없는 사람에게는 "없음"을 단정하지 않는다(2026-08-04).
 */
export function canReadAllCleaningSessions(who: { capabilities: readonly string[] }) {
  return who.capabilities.includes("cleaning.read_all");
}

/** 관리자 대리 완료(강제 완료) — 권한 키 `cleaning.force_complete`. docs/product/07-cleaning-workflow.md → 강제완료 스펙. */
export function canForceCompleteCleaning(who: { capabilities: readonly string[] }) {
  return who.capabilities.includes("cleaning.force_complete");
}

export function isCleaningTaskKey(
  value: string,
): value is (typeof cleaningTaskKeys)[number] {
  return (cleaningTaskKeys as readonly string[]).includes(value);
}

/**
 * 모바일 청소 화면 — 권한 키 `cleaning.work`(0-J J3: 멤버십 단계로 정해진다 — 세 단계 모두 가진다). 세션 capabilities 는 서버가
 * 단계(+ 그 회사 활성 멤버인 운영자)로 계산한 최종값이다.
 */
export function canAccessMobileCleaning(capabilities: readonly string[] | null | undefined) {
  return Boolean(capabilities?.includes("cleaning.work"));
}

export function getCleaningOperatingDateKey(date = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    day: "2-digit",
    month: "2-digit",
    timeZone: cleaningOperatingTimeZone,
    year: "numeric",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));

  return `${values.year}-${values.month}-${values.day}`;
}

/**
 * 강제 완료를 저장할 운영일. 콘솔이 보고 있던 날짜(도쿄 YYYY-MM-DD)가 실제 날짜이고 미래가 아니어야 한다 —
 * 아직 일어나지 않은 청소는 완료로 만들 수 없다.
 */
export function resolveForceCompleteDate(raw: string, operatingToday: string): string | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (!match) return null;
  const [, y, m, d] = match.map(Number);
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) return null;
  return raw <= operatingToday ? raw : null;
}

/**
 * 세션 id 없이 들어온 강제 완료(콘솔에서 「대기」로 보인 방, 또는 2인 방의 빠진 사람) — 새 완료 기록을 넣어도 되는지.
 * 같은 날 같은 **실제 방** 기록(저장된 `room_key` — 없는 예전 기록은 라벨에서 — 또는 같은 라벨, 시작 검사 · DB 트리거와 같은 묶기)을 보고:
 * - 「처리 끝」 방이면 막는다.
 * - 나머지는 `canRecordInRoom`(2026-11-02 점검 C1) — 고른 직원이 그 방에 이미 기록이 있으면 막고, 그 방에 배정된 직원이면 넣는다
 *   (2인 방은 각자 기록), 배정 안 된 직원이면 아무 기록이 없을 때만 — 남의 진행 중 기록을 가로채지 않는다(점검 A).
 * 취소된 기록은 보지 않는다.
 */
export function pickForceCompleteTarget(
  rows: { room_key?: string | null; room_label: string; status: string; staff_user_id: string; closed_without_cleaning?: boolean | null }[],
  roomLabel: string,
  roomKey: string,
  staffId: string,
  staffAssigned: boolean,
): "processed" | "insert" {
  // 직원 시작(`startSessionCore`)과 같은 판정 하나(`roomRecordDecision`) — 처리 끝 · 이미 기록 · 배정 안 됐는데 남 기록 → 처리됨.
  return roomRecordDecision(sameRoomRecords(rows, roomLabel, roomKey), staffId, staffAssigned) === "ok" ? "insert" : "processed";
}

export function formatDuration(totalSeconds: number | null) {
  if (totalSeconds === null) {
    return "-";
  }

  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}m ${seconds.toString().padStart(2, "0")}s`;
}

async function getSupabase() {
  const { getSupabaseServerClient } = await import("@/lib/supabase/server");
  return getSupabaseServerClient();
}

/**
 * 진행 중인 청소 **한 건** — 날짜와 무관하게 찾는다.
 *
 * DB 의 `cleaning_sessions_one_active_per_org_user_idx` 는 (organization_id, staff_user_id) 당
 * `in_progress` 를 하나로 제한하는데 **날짜 조건이 없다.** 그런데 화면은 오늘 날짜 세션만
 * 읽고 있어서(`getMyTodayCleaningSessions`), 어제 이전에 시작하고 완료하지 않은 세션이 남으면:
 *   - 화면에는 아무것도 안 보이고
 *   - 새 청소·셋팅을 시작하면 unique 위반(23505)으로 `already_active` 만 뜨고
 *   - 그 세션을 완료·취소할 UI 가 없어 **영구 교착**이 된다.
 *
 * 실제로 2026-06-30 에 시작된 세션이 34일간 남아 그 사용자의 모든 시작을 막고 있었다
 * (2026-08-04 발견). 그래서 활성 세션은 날짜를 빼고 조회해 화면이 항상 그것을 보여주게 한다.
 */
export async function getMyActiveCleaningSession(session: AppSession) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("cleaning_sessions")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("staff_user_id", session.user.id)
    .eq("status", "in_progress")
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? null) as CleaningSessionRow | null;
}

export async function getMyTodayCleaningSessions(session: AppSession) {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("cleaning_sessions")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("staff_user_id", session.user.id)
    .eq("cleaning_date", getCleaningOperatingDateKey())
    .eq("closed_without_cleaning", false)
    .order("started_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []) as CleaningSessionRow[];
}

// 오늘 조직의 모든 세션의 room_label + status 를 돌려준다.
// 청소 페이지가 "이미 처리됨" 제외 집합을 만들 때 쓴다.
export async function getOrgTodayCleaningRoomLabels(
  organizationId: string,
  date?: string,
): Promise<{ room_label: string; status: string; staff_user_id: string; completed_at: string | null }[]> {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("cleaning_sessions")
    // 과거 날짜 조회에서 "누가 했는지"를 보여주려면 담당자·완료 시각이 필요하다(2026-08-04).
    // 주의: 이 조회는 RLS 클라이언트를 쓰므로 staff / part_time_staff 는 **본인 세션만** 받는다.
    // 그래서 남이 끝낸 방이 빈칸으로 보인다 — 권한을 넓히기 전까지 남는 한계다.
    .select("room_label, status, staff_user_id, completed_at")
    .eq("organization_id", organizationId)
    .eq("cleaning_date", date ?? getCleaningOperatingDateKey());

  if (error) throw new Error(error.message);
  return (data ?? []) as {
    room_label: string;
    status: string;
    staff_user_id: string;
    completed_at: string | null;
  }[];
}

/**
 * 그날 조직 전체에서 **이미 시작 · 완료된 방** — 방 라벨 · 상태만(2026-10-26 버그 수정).
 *
 * `getOrgTodayCleaningRoomLabels` 는 RLS 클라이언트라 `cleaning.read_all` 이 없는 직원은 본인 세션만 받는다.
 * 그래서 남이 시작한 방이 목록에 그대로 남고, 서버의 「오늘 이미 처리된 객실」 검사도 통과해 **같은 방을 두 번
 * 시작**할 수 있었다. 이 조회는 서비스 키로 읽되 조직 · 날짜 · 상태로 좁히고 담당자 · 시각은 돌려주지 않는다 —
 * 「이 방은 이미 누가 맡았다」는 사실과 「보는 사람 자신의 기록인지」만 쓴다. 서버 전용(시작 액션 · 청소 화면 서버 컴포넌트)에서만 부른다.
 * 서비스 클라이언트는 동적 import — 이 파일은 클라이언트 컴포넌트도 가져다 쓴다.
 */
export async function getOrgProcessedCleaningRoomLabels(
  organizationId: string,
  date?: string,
): Promise<{
  rows: { room_label: string; status: "in_progress" | "completed"; staff_user_id: string; closed_without_cleaning: boolean }[];
  /** 그날 배정(방 키 → 사람들) — 2인 방에서 화면이 시작을 내밀지 정한다(`shouldOfferStart`, 2026-11-02 점검 C1). */
  assigneesByRoomKey: Map<string, Set<string>>;
}> {
  const { getSupabaseServiceClient } = await import("@/lib/supabase/service");
  const service = getSupabaseServiceClient();
  const day = date ?? getCleaningOperatingDateKey();
  const [sessions, assignments] = await Promise.all([
    service
      .from("cleaning_sessions")
      .select("room_label, status, staff_user_id, closed_without_cleaning")
      .eq("organization_id", organizationId)
      .eq("cleaning_date", day)
      .in("status", ["in_progress", "completed"]),
    service.from("cleaning_assignments").select("room_key, user_id").eq("organization_id", organizationId).eq("work_date", day),
  ]);

  if (sessions.error) throw new Error(sessions.error.message);
  // 배정을 못 읽으면 빈 배정으로(누가 시작한 방은 숨김 — 예전처럼). 시작은 서버가 다시 본다.
  if (assignments.error) console.error("[cleaning] assignments read failed", { code: assignments.error.code });
  const assigneesByRoomKey = new Map<string, Set<string>>();
  for (const row of assignments.data ?? []) {
    const set = assigneesByRoomKey.get(row.room_key) ?? new Set<string>();
    set.add(row.user_id);
    assigneesByRoomKey.set(row.room_key, set);
  }
  return {
    rows: (sessions.data ?? []).map((row) => ({
      room_label: row.room_label,
      status: row.status as "in_progress" | "completed",
      staff_user_id: row.staff_user_id,
      closed_without_cleaning: Boolean(row.closed_without_cleaning),
    })),
    assigneesByRoomKey,
  };
}

// 한 운영 날짜의 조직 전체(모든 직원) 세션 행 전체 — 관리자
// 콘솔이 예약에서 나온 대상 위에 실제 청소 세션 상태를 겹쳐 보일 때 쓴다.
// `date` 를 열어 과거·미래 날짜도 같은 화면으로 볼 수 있게 한다(2026-08-04). 과거 날짜에서는 이
// 값이 "그날 실제로 누가 무엇을 했는가"의 유일한 근거다 — 대상은 재계산이지만 세션은 사실이다.
export async function getOrgTodayCleaningSessions(
  organizationId: string,
  date?: string,
): Promise<CleaningSessionRow[]> {
  const supabase = await getSupabase();
  const { data, error } = await supabase
    .from("cleaning_sessions")
    .select("*")
    .eq("organization_id", organizationId)
    .eq("cleaning_date", date ?? getCleaningOperatingDateKey())
    .order("started_at", { ascending: false });

  if (error) throw new Error(error.message);
  return (data ?? []) as CleaningSessionRow[];
}

export type CleaningStaffOption = { id: string; name: string };

// 관리자 콘솔의 직원 필터/요약/강제 완료 담당자 선택기용으로, 세션을 배정받을 수 있는
// 조직 멤버(모바일 현장 역할). getOrgMemberOptions 보다 좁다. 그쪽은
// 역할과 관계없이 모든 조직 멤버를 돌려준다.
export async function getCleaningStaffOptions(
  organizationId: string,
): Promise<CleaningStaffOption[]> {
  const supabase = await getSupabase();
  // 청소 작업자 = 권한 키 `cleaning.work` 를 단계로 받는 멤버(0-J J3 — 권한은 멤버십 단계로 정해진다).
  const { data: membershipData, error } = await supabase
    .from("memberships")
    .select("user_id")
    .eq("organization_id", organizationId)
    .eq("status", "active")
    .in("tier", tiersWithCapability("cleaning.work"));

  if (error) throw new Error(error.message);

  const userIds = [...new Set((membershipData ?? []).map((m) => (m as { user_id: string }).user_id))];
  if (userIds.length === 0) return [];

  const { data: profileData, error: profileError } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", userIds);

  if (profileError) throw new Error(profileError.message);

  return ((profileData ?? []) as ProfileName[])
    .map((profile) => ({ id: profile.id, name: profile.name }))
    .sort((a, b) => a.name.localeCompare(b.name, "ko"));
}

export async function getCleaningSessionsForDate(
  session: AppSession,
  dateKey: string,
  options?: {
    filters?: Omit<CleaningExportFilters, "startDate" | "endDate">;
    roomCatalog?: readonly ActiveRoomCatalogItem[];
    /** 사용자 권한(RLS) 클라이언트 — 쿠키가 없는 앱 API 가 넘긴다. 없으면 쿠키 클라이언트. */
    db?: SupabaseClient<Database>;
  },
) {
  return getOrgCleaningSessionsFiltered(
    session,
    {
      startDate: dateKey,
      endDate: dateKey,
      ...options?.filters,
    },
    options?.roomCatalog,
    options?.db,
  );
}

export async function getCleaningSessionsInRange(
  session: AppSession,
  startDate: string,
  endDate: string,
): Promise<CleaningSessionWithStaff[]> {
  return getOrgCleaningSessionsFiltered(session, { startDate, endDate });
}

async function attachStaffNames(
  sessions: CleaningSessionRow[],
  supabase: SupabaseClient<Database>,
): Promise<CleaningSessionWithStaff[]> {
  if (sessions.length === 0) {
    return [];
  }

  const staffIds = Array.from(new Set(sessions.map((item) => item.staff_user_id)));
  const { data: profiles, error: profileError } = await supabase
    .from("profiles")
    .select("id, name")
    .in("id", staffIds);

  if (profileError) {
    throw new Error(profileError.message);
  }

  const profileNames = (profiles ?? []) as ProfileName[];
  const names = new Map(
    profileNames.map((profile) => [profile.id, profile.name] as const),
  );

  return sessions.map((sessionRow) => ({
    ...sessionRow,
    staff_name: names.get(sessionRow.staff_user_id) ?? "",
  })) satisfies CleaningSessionWithStaff[];
}

function filterSessionsByProperty(
  sessions: CleaningSessionRow[],
  propertyName: string,
  roomCatalog: readonly ActiveRoomCatalogItem[] | undefined,
): CleaningSessionRow[] {
  if (!roomCatalog || roomCatalog.length === 0) {
    return sessions.filter((row) => row.room_label.includes(propertyName));
  }

  return sessions.filter((row) => {
    const location = resolveRequestCatalogLocation(row.room_label, roomCatalog, {});
    return location.buildingName === propertyName;
  });
}

export async function getOrgCleaningSessionsFiltered(
  session: AppSession,
  filters: CleaningExportFilters,
  roomCatalog?: readonly ActiveRoomCatalogItem[],
  db?: SupabaseClient<Database>,
): Promise<CleaningSessionWithStaff[]> {
  const supabase = db ?? (await getSupabase());
  let query = supabase
    .from("cleaning_sessions")
    .select("*")
    .eq("organization_id", session.organization.id)
    .gte("cleaning_date", filters.startDate)
    .lte("cleaning_date", filters.endDate);

  if (filters.status) {
    query = query.eq("status", filters.status);
  }
  if (filters.staffUserId) {
    query = query.eq("staff_user_id", filters.staffUserId);
  }

  const { data, error } = await query
    .order("cleaning_date", { ascending: true })
    .order("started_at", { ascending: false });

  if (error) {
    throw new Error(error.message);
  }

  let sessions = (data ?? []) as CleaningSessionRow[];
  if (filters.propertyName) {
    sessions = filterSessionsByProperty(sessions, filters.propertyName, roomCatalog);
  }

  return attachStaffNames(sessions, supabase);
}
