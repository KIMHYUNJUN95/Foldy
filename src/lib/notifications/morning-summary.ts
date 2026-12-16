import "server-only";

/**
 * 아침 요약(카탈로그 `summary.morning`, 24a §3-4 · N3 2026-12-13) — 회사 시간대의 기준 시각(회사 설정 reference_time, 없으면 08:00)에
 * 사람마다 하루 한 번: 오늘 체크인 · 체크아웃 수 · 청소 수 · 근무 예정 인원 · 「요약으로」 받은 알림 수.
 *
 * - 부분마다 볼 권한이 있어야 넣는다(권한 키 = 단계): 체크인 · 체크아웃 = `ops_calendar.write`, 청소 = `cleaning.read_all`
 *   (없으면 본인 배정만), 근무 예정 인원 = `cleaning.assign`(이름은 `attendance.manage` 도 있어야).
 * - 0 인 부분은 빼고, 모두 0 이면 보내지 않는다. 개인 「끔」 · 회사 끔은 엔진(`enqueueNotification`)이 막는다.
 * - 회사 데이터만 읽는다(모든 읽기에 organization_id) — 빈 회사(첫날)는 아무것도 안 보낸다. 도쿄 · 건물을 박지 않는다.
 * - 중복: `summary_morning:<회사 id>:<회사 날짜>:<사람>` — 15분 틱이 창(1시간) 안에서 여러 번 불러도 한 번. 회사 id 를 넣는 까닭:
 *   유니크가 (받는 사람, dedupe_key) 라 두 회사에 속한 사람이 같은 날짜 키로 한 회사 요약만 받는 일을 막는다.
 * - 근무 예정 인원 · 이름은 지금 회사 활성 멤버만(떠난 사람의 남은 배정 줄은 빼기). 지난 요약 · 「요약으로」 알림 읽기는 1000줄씩 끝까지.
 * - 회사는 id 순 · 틱마다 시작점을 돌리고, 45초가 지나면 새 회사를 시작하지 않는다(`deferredOrganizations`). 회사 하나 안에서는
 *   받는 사람 재료를 한 번만 읽는다(`createRecipientContextCache`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { tierCan, type OrgTier } from "@/config/capabilities";
import type { Database } from "@/types/database";
import { excludePendingInquiries } from "@/lib/beds24/reservation-status";
import { createRecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification } from "@/lib/notifications/enqueue";
import { loadScheduledOrgs, rotateForTick, SCHEDULED_RUN_BUDGET_MS } from "@/lib/notifications/scheduled-orgs";

type Service = SupabaseClient<Database>;

export const MORNING_SUMMARY_EVENT_KEY = "summary.morning";
export const MORNING_SUMMARY_SOURCE_TYPE = "notification_summary";
/** 회사 설정이 없을 때 아침 요약 시각(08:00, 회사 시간대) — 제품 기본값. */
export const DEFAULT_MORNING_SUMMARY_MINUTES = 8 * 60;
/** 15분 틱이 빠져도 따라잡게 — 기준 시각부터 1시간 안. */
export const MORNING_SUMMARY_WINDOW_MINUTES = 60;
/** 지난 요약이 없을 때 「요약으로」 알림을 세는 기간. */
const DIGEST_LOOKBACK_MS = 24 * 60 * 60 * 1000;
/** PostgREST 한 번에 돌려주는 최대 줄(기본 1000) — 이만큼 오면 다음 쪽을 더 읽는다. */
const PAGE_SIZE = 1000;
/** `.in(recipient_user_id, …)` 한 번에 넣는 사람 수(주소 길이 제한). */
const RECIPIENT_CHUNK = 200;

/** 1000줄 넘게 있어도 끝까지 — `page(from, to)` 는 같은 정렬(`order("id")`)로 범위를 읽는다. */
async function readAllPages<T>(
  page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { code?: string } | null }>,
  what: string,
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const res = await page(from, from + PAGE_SIZE - 1);
    if (res.error) throw new Error(`morning_summary_load_failed:${what}:${res.error.code ?? "unknown"}`);
    const data = res.data ?? [];
    rows.push(...data);
    if (data.length < PAGE_SIZE) return rows;
  }
}

export type MorningSummaryPayload = {
  eventKey: "summary.morning";
  dayKey: string;
  checkins?: number;
  checkouts?: number;
  cleanings?: number;
  scheduledStaff?: number;
  scheduledStaffNames?: string[];
  digestCount?: number;
};

/** 회사 하나 · 오늘의 사실(사람과 무관). */
export type MorningSummaryFacts = {
  dayKey: string;
  checkins: number;
  checkouts: number;
  /** 오늘 청소할 방 수(배정 기준, 방 하나 = 한 건). */
  cleaningsTotal: number;
  /** 사람 → 오늘 본인 배정 방 수. */
  cleaningsByUser: ReadonlyMap<string, number>;
  /** 오늘 배정이 있는 사람(근무 예정). */
  scheduledStaffUserIds: readonly string[];
  /** 근무 예정 사람의 이름(없으면 빠짐). */
  staffNames: ReadonlyMap<string, string>;
};

/** 한 사람의 요약 — 순수. 보낼 것이 없으면 null. */
export function buildMorningSummaryPayload(
  member: { userId: string; tier: OrgTier },
  facts: MorningSummaryFacts,
  digestCount: number,
): MorningSummaryPayload | null {
  const payload: MorningSummaryPayload = { eventKey: "summary.morning", dayKey: facts.dayKey };
  let parts = 0;
  if (tierCan(member.tier, "ops_calendar.write")) {
    if (facts.checkins > 0) {
      payload.checkins = facts.checkins;
      parts += 1;
    }
    if (facts.checkouts > 0) {
      payload.checkouts = facts.checkouts;
      parts += 1;
    }
  }
  const cleanings = tierCan(member.tier, "cleaning.read_all")
    ? facts.cleaningsTotal
    : (facts.cleaningsByUser.get(member.userId) ?? 0);
  if (cleanings > 0) {
    payload.cleanings = cleanings;
    parts += 1;
  }
  if (tierCan(member.tier, "cleaning.assign") && facts.scheduledStaffUserIds.length > 0) {
    payload.scheduledStaff = facts.scheduledStaffUserIds.length;
    if (tierCan(member.tier, "attendance.manage")) {
      const names = facts.scheduledStaffUserIds
        .map((id) => facts.staffNames.get(id))
        .filter((name): name is string => Boolean(name));
      if (names.length > 0) payload.scheduledStaffNames = names.sort((a, b) => a.localeCompare(b));
    }
    parts += 1;
  }
  if (digestCount > 0) {
    payload.digestCount = digestCount;
    parts += 1;
  }
  return parts > 0 ? payload : null;
}

function countOrThrow(res: { count: number | null; error: { code?: string } | null }, what: string): number {
  if (res.error) throw new Error(`morning_summary_load_failed:${what}:${res.error.code ?? "unknown"}`);
  return res.count ?? 0;
}

/**
 * 회사 하나의 오늘 사실을 읽는다 — 모든 읽기에 organization_id. `activeMemberIds` 를 주면 근무 예정 사람은 그 안에서만
 * (떠난 사람의 남은 배정 줄 빼기). 청소할 방 수는 사람과 무관하게 센다.
 */
export async function loadMorningSummaryFacts(
  service: Service,
  organizationId: string,
  dayKey: string,
  activeMemberIds?: ReadonlySet<string>,
): Promise<MorningSummaryFacts> {
  const [checkinRes, checkoutRes, assignRes] = await Promise.all([
    excludePendingInquiries(
      service
        .from("reservations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .not("status", "in", "(cancelled,no_show)")
        .eq("check_in_date", dayKey),
    ),
    excludePendingInquiries(
      service
        .from("reservations")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", organizationId)
        .not("status", "in", "(cancelled,no_show)")
        .eq("check_out_date", dayKey),
    ),
    service.from("cleaning_assignments").select("user_id, room_key").eq("organization_id", organizationId).eq("work_date", dayKey),
  ]);
  if (assignRes.error) throw new Error(`morning_summary_load_failed:assignments:${assignRes.error.code ?? "unknown"}`);

  const rooms = new Set<string>();
  const byUser = new Map<string, number>();
  for (const row of assignRes.data ?? []) {
    rooms.add(row.room_key);
    if (activeMemberIds && !activeMemberIds.has(row.user_id)) continue;
    byUser.set(row.user_id, (byUser.get(row.user_id) ?? 0) + 1);
  }
  const scheduled = [...byUser.keys()];

  const staffNames = new Map<string, string>();
  if (scheduled.length > 0) {
    // 이름은 이 회사 배정 줄에서 나온 사람 id 로만 찾는다(다른 회사 사람을 넓혀 읽지 않음).
    const profiles = await service.from("profiles").select("id, name").in("id", scheduled);
    if (profiles.error) throw new Error(`morning_summary_load_failed:profiles:${profiles.error.code ?? "unknown"}`);
    for (const p of profiles.data ?? []) if (p.name) staffNames.set(p.id, p.name);
  }

  return {
    dayKey,
    checkins: countOrThrow(checkinRes, "checkins"),
    checkouts: countOrThrow(checkoutRes, "checkouts"),
    cleaningsTotal: rooms.size,
    cleaningsByUser: byUser,
    scheduledStaffUserIds: scheduled,
    staffNames,
  };
}

export type MorningSummaryResult = {
  organizations: number;
  failedOrganizations: number;
  sent: number;
  alreadySent: number;
  empty: number;
  /** 회사 끔 · 개인 끔 · 저장할 종류 없음 등으로 엔진이 건너뜀. */
  skipped: number;
  failed: number;
  /** 시간(45초)이 모자라 이번 틱에 시작하지 못한 회사 — 창(60분) 안의 다음 15분 틱이 다시 집는다(오늘 받은 사람은 건너뜀). */
  deferredOrganizations: number;
};

function dedupeBase(organizationId: string, dayKey: string): string {
  return `summary_morning:${organizationId}:${dayKey}`;
}

/** 회사 하나 — 오늘 아직 요약을 못 받은 사람마다 만들어 보낸다. */
export async function runMorningSummaryForOrg(
  service: Service,
  org: { organizationId: string; today: string },
  now: Date,
  result: MorningSummaryResult,
): Promise<void> {
  const organizationId = org.organizationId;
  const candidates = await service.rpc("notification_member_candidates", { p_organization_id: organizationId });
  if (candidates.error) throw new Error(`morning_summary_load_failed:candidates:${candidates.error.code ?? "unknown"}`);
  const members = candidates.data ?? [];
  if (members.length === 0) return;

  // 지난 요약(8일 안) — 오늘 이미 받은 사람 · 사람마다 「요약으로」 알림을 셀 시작 시각.
  const since8d = new Date(now.getTime() - 8 * DIGEST_LOOKBACK_MS).toISOString();
  const previous = await readAllPages(
    (from, to) =>
      service
        .from("notifications")
        .select("recipient_user_id, dedupe_key, created_at")
        .eq("organization_id", organizationId)
        .eq("source_type", MORNING_SUMMARY_SOURCE_TYPE)
        .gte("created_at", since8d)
        .order("id")
        .range(from, to),
    "previous",
  );
  const todayPrefix = `${dedupeBase(organizationId, org.today)}:`;
  const sentToday = new Set<string>();
  const lastSummaryAt = new Map<string, number>();
  for (const row of previous) {
    if (row.dedupe_key.startsWith(todayPrefix)) sentToday.add(row.recipient_user_id);
    const at = Date.parse(row.created_at);
    if (at > (lastSummaryAt.get(row.recipient_user_id) ?? 0)) lastSummaryAt.set(row.recipient_user_id, at);
  }
  const pending = members.filter((m) => !sentToday.has(m.user_id));
  result.alreadySent += members.length - pending.length;
  if (pending.length === 0) return;

  const facts = await loadMorningSummaryFacts(service, organizationId, org.today, new Set(members.map((m) => m.user_id)));

  const defaultSince = now.getTime() - DIGEST_LOOKBACK_MS;
  const sinceFor = (userId: string) => lastSummaryAt.get(userId) ?? defaultSince;
  const earliest = Math.min(...pending.map((m) => sinceFor(m.user_id)));
  const digest: { recipient_user_id: string; created_at: string }[] = [];
  for (let i = 0; i < pending.length; i += RECIPIENT_CHUNK) {
    const ids = pending.slice(i, i + RECIPIENT_CHUNK).map((m) => m.user_id);
    digest.push(
      ...(await readAllPages(
        (from, to) =>
          service
            .from("notifications")
            .select("recipient_user_id, created_at")
            .eq("organization_id", organizationId)
            .in("recipient_user_id", ids)
            .neq("source_type", MORNING_SUMMARY_SOURCE_TYPE)
            .contains("payload", { digest: true })
            .gt("created_at", new Date(earliest).toISOString())
            .order("id")
            .range(from, to),
        "digest",
      )),
    );
  }
  const digestCount = new Map<string, number>();
  for (const row of digest) {
    if (Date.parse(row.created_at) > sinceFor(row.recipient_user_id))
      digestCount.set(row.recipient_user_id, (digestCount.get(row.recipient_user_id) ?? 0) + 1);
  }

  const contextCache = createRecipientContextCache();
  for (const member of pending) {
    const payload = buildMorningSummaryPayload(
      { userId: member.user_id, tier: member.tier },
      facts,
      digestCount.get(member.user_id) ?? 0,
    );
    if (!payload) {
      result.empty += 1;
      continue;
    }
    try {
      const sent = await enqueueNotification(
        service,
        {
          organizationId,
          eventKey: MORNING_SUMMARY_EVENT_KEY,
          subjectUserIds: [member.user_id],
          href: "/mobile/notifications",
          sourceType: MORNING_SUMMARY_SOURCE_TYPE,
          sourceId: organizationId,
          dedupeKey: dedupeBase(organizationId, org.today),
          payload,
          now,
        },
        { contextCache },
      );
      if (sent.status === "skipped") result.skipped += 1;
      else if (sent.status === "failed" || sent.failed > 0) result.failed += 1;
      else if (sent.created > 0) result.sent += 1;
      else result.alreadySent += 1;
    } catch (error) {
      result.failed += 1;
      console.error("[notifications] morning summary enqueue failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    }
  }
}

/** 크론 하나(15분마다) — 지금 기준 시각 창 안인 회사만. `organizationId` 를 주면 그 회사만 · 시각 창 무시. */
export async function runMorningSummary(
  service: Service,
  options: { now?: Date; organizationId?: string; deadline?: number } = {},
): Promise<MorningSummaryResult> {
  const now = options.now ?? new Date();
  const deadline = options.deadline ?? Date.now() + SCHEDULED_RUN_BUDGET_MS;
  const result: MorningSummaryResult = {
    organizations: 0,
    failedOrganizations: 0,
    sent: 0,
    alreadySent: 0,
    empty: 0,
    skipped: 0,
    failed: 0,
    deferredOrganizations: 0,
  };
  const orgs = await loadScheduledOrgs(service, {
    eventKey: MORNING_SUMMARY_EVENT_KEY,
    defaultMinutes: DEFAULT_MORNING_SUMMARY_MINUTES,
    windowMinutes: MORNING_SUMMARY_WINDOW_MINUTES,
    now,
    organizationId: options.organizationId,
  });
  result.organizations = orgs.length;
  for (const org of rotateForTick(orgs, now, 15)) {
    if (Date.now() > deadline) {
      result.deferredOrganizations += 1;
      continue;
    }
    try {
      await runMorningSummaryForOrg(service, org, now, result);
    } catch (error) {
      result.failedOrganizations += 1;
      console.error("[notifications] morning summary org failed", error instanceof Error ? error.message.slice(0, 120) : "unknown");
    }
  }
  return result;
}
