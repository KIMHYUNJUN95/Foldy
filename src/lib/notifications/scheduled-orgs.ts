import "server-only";

/**
 * 시간 정해 도는 알림(할 일 · 재류카드 만료 · 아침 요약 · 매일 확인)의 「지금 이 회사 차례인가」 — N3(2026-12-13).
 *
 * pg_cron 은 UTC 로 매시(또는 15분마다) 라우트를 부르고, 회사마다 **그 회사 시간대의 기준 시각**(`notification_org_settings.reference_time`,
 * 없으면 제품 기본값)부터 `windowMinutes` 안이면 그 회사를 돈다. 창 안에서 여러 번 불려도 dedupe 키(창이 시작된 회사 날짜)가 한 번만 남긴다.
 * 창이 자정을 넘으면(예: 23:30 기준 + 60분) 0시 뒤 틱도 **기준 시각이 있던 날**의 키를 쓴다 — 다음 날 몫으로 한 번 더 가지 않게.
 * 도쿄를 박지 않는다(CLAUDE.md 규칙 11) — 회사 시간대는 `organizations.timezone`.
 *
 * 회사 순서는 id 순으로 정하고, 틱마다 시작점을 돌린다(`rotateForTick`) — 한 틱의 시간(60초)이 모자라 끝까지 못 가도 매번 같은 회사가 밀리지 않게.
 * 밀린 회사는 창 안의 다음 틱이 다시 집는다 — 그래서 창은 틱 간격보다 넉넉하다(할 일 · 재류카드 6시간). 이미 끝난 (회사, 날짜)는
 * `notification_scheduled_runs` 표시로 건너뛴다(`runScheduledOrgs`). 넓은 창은 서머타임 시작일에 기준 시각이 빠진 시간에 걸려도 놓치지 않게 한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { minutesOfDayIn, timeToMinutes } from "@/lib/notifications/org-time";
import { inMinuteWindow } from "@/lib/notifications/recipients";
import { ymdShift } from "@/lib/tokyo-date";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;

/** `today` = 이번 창이 시작된 회사 날짜(자정 넘긴 창이면 어제) — dedupe 키 · 「오늘」 판정에 쓴다. */
export type ScheduledOrg = { organizationId: string; timezone: string; today: string; referenceMinutes: number };

/** 기준 시각부터 `windowMinutes` 안인가(자정 넘김 포함). 순수 — 시험 대상. */
export function isWithinReferenceWindow(nowMinutes: number, referenceMinutes: number, windowMinutes: number): boolean {
  return inMinuteWindow(nowMinutes, referenceMinutes, (referenceMinutes + windowMinutes) % 1440);
}

/**
 * 창 안이면 창이 시작된 회사 날짜(dayKey), 아니면 null. 자정을 넘긴 창의 0시 뒤 틱은 어제 날짜 — 하루 한 번 키가 날짜를 넘어 두 번 되지 않게.
 * `windowMinutes` 는 1~1440. 순수 — 시험 대상.
 */
export function referenceWindowDay(
  nowMinutes: number,
  todayKey: string,
  referenceMinutes: number,
  windowMinutes: number,
): string | null {
  const elapsed = (nowMinutes - referenceMinutes + 1440) % 1440;
  if (elapsed >= Math.min(Math.max(windowMinutes, 1), 1440)) return null;
  return nowMinutes < referenceMinutes ? ymdShift(todayKey, -1) : todayKey;
}

/**
 * 틱마다 다른 시작점으로 돌린 목록(순서는 그대로 원형) — 같은 틱이면 같은 결과. 시작점은 틱 번호(분 ÷ `tickMinutes`)의 해시라
 * 회사 수가 24 · 96 의 약수여도 매일 같은 자리에서 시작하지 않는다.
 */
export function rotateForTick<T>(items: readonly T[], now: Date, tickMinutes: number): T[] {
  if (items.length <= 1) return [...items];
  const tick = Math.floor(now.getTime() / 60_000 / Math.max(1, tickMinutes));
  let h = 2166136261;
  for (const ch of String(tick)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const start = (h >>> 0) % items.length;
  return [...items.slice(start), ...items.slice(0, start)];
}

/**
 * 크론 한 번(라우트 60초)에서 새 회사를 시작하지 않을 시점 — 반복 하나만 도는 라우트(아침 요약 · 매일 확인).
 * 남은 회사는 창 안의 다음 틱이 다시 본다(창이 틱 간격보다 넉넉해야 한다 — 아침 요약 60분/15분 · 매일 확인 6시간 이상/1시간).
 */
export const SCHEDULED_RUN_BUDGET_MS = 45_000;

/**
 * 지금 차례인 활성 회사들. `organizationId` 를 주면 그 회사만(손으로 다시 돌리기 — 시각 창은 보지 않는다).
 * 회사 시간대가 비었거나 틀린 회사는 건너뛴다(기본 시간대를 박지 않는다).
 */
export async function loadScheduledOrgs(
  service: Service,
  options: {
    eventKey: string;
    defaultMinutes: number;
    windowMinutes: number;
    now?: Date;
    organizationId?: string;
  },
): Promise<ScheduledOrg[]> {
  const now = options.now ?? new Date();
  let orgQuery = service.from("organizations").select("id, timezone").eq("status", "active").order("id");
  if (options.organizationId) orgQuery = orgQuery.eq("id", options.organizationId);
  const orgs = await orgQuery;
  if (orgs.error) throw new Error(`scheduled_orgs_failed:${orgs.error.code ?? "unknown"}`);
  const rows = orgs.data ?? [];
  if (rows.length === 0) return [];

  const settings = await service
    .from("notification_org_settings")
    .select("organization_id, reference_time")
    .eq("event_key", options.eventKey)
    .in(
      "organization_id",
      rows.map((r) => r.id),
    );
  if (settings.error) throw new Error(`scheduled_orgs_settings_failed:${settings.error.code ?? "unknown"}`);
  const reference = new Map((settings.data ?? []).map((r) => [r.organization_id, timeToMinutes(r.reference_time)]));

  const out: ScheduledOrg[] = [];
  for (const org of rows) {
    if (!org.timezone) continue;
    let nowMinutes: number;
    let today: string;
    try {
      nowMinutes = minutesOfDayIn(org.timezone, now);
      today = zonedToday(org.timezone, now);
    } catch {
      continue;
    }
    const referenceMinutes = reference.get(org.id) ?? options.defaultMinutes;
    // 손으로 다시 돌리기는 창을 보지 않고 오늘 날짜로.
    const dayKey = options.organizationId
      ? today
      : referenceWindowDay(nowMinutes, today, referenceMinutes, options.windowMinutes);
    if (!dayKey) continue;
    out.push({ organizationId: org.id, timezone: org.timezone, today: dayKey, referenceMinutes });
  }
  return out;
}

export type ScheduledJob = "task_reminders" | "id_document_expiry";

const doneKey = (organizationId: string, day: string) => `${organizationId}:${day}`;

/** 이미 끝난 (회사, 날짜) — `notification_scheduled_runs`. 읽기 실패면 빈 집합(다시 돌아도 dedupe 가 막는다). */
export async function loadScheduledRunsDone(
  service: Service,
  job: ScheduledJob,
  orgs: readonly ScheduledOrg[],
): Promise<Set<string>> {
  if (orgs.length === 0) return new Set();
  const { data, error } = await service
    .from("notification_scheduled_runs")
    .select("organization_id, run_day")
    .eq("job", job)
    .in(
      "organization_id",
      orgs.map((o) => o.organizationId),
    )
    .in("run_day", [...new Set(orgs.map((o) => o.today))]);
  if (error) {
    console.error("[notifications/scheduled] done read failed", { job, code: error.code ?? "unknown" });
    return new Set();
  }
  return new Set((data ?? []).map((r) => doneKey(r.organization_id, r.run_day)));
}

export async function markScheduledRunDone(service: Service, job: ScheduledJob, org: ScheduledOrg): Promise<void> {
  const { error } = await service
    .from("notification_scheduled_runs")
    .upsert(
      { organization_id: org.organizationId, job, run_day: org.today, completed_at: new Date().toISOString() },
      { onConflict: "organization_id,job,run_day" },
    );
  if (error) console.error("[notifications/scheduled] done write failed", { job, code: error.code ?? "unknown" });
}

/** 오래된 「끝남」 표시 지우기(하루 정리) — 창은 하루 안이라 14일 지난 줄은 쓰지 않는다. */
export async function pruneScheduledRuns(service: Service, now: Date = new Date()): Promise<{ checked: true }> {
  const before = new Date(now.getTime() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const { error } = await service.from("notification_scheduled_runs").delete().lt("completed_at", before);
  if (error) throw new Error(`scheduled_runs_prune_failed:${error.code ?? "unknown"}`);
  return { checked: true };
}

export type ScheduledLoopResult = { organizations: number; ran: number; alreadyDone: number; failedOrganizations: number; deferredOrganizations: number };

/**
 * 회사 하나씩 — 돌린 순서(`rotateForTick`) · 이 반복만의 시간 예산. 이미 끝난 (회사, 날짜)는 건너뛰고(`force` 면 다시),
 * `run` 이 true(다 끝남)를 돌려준 회사만 끝남 표시. 예산이 넘어 시작 못 한 회사(`deferredOrganizations`)는 표시가 없어
 * 창(기준 시각부터 몇 시간) 안의 다음 틱이 다시 집는다. 실패한 회사도 표시 없음 → 다음 틱이 다시.
 */
export async function runScheduledOrgs(
  orgs: readonly ScheduledOrg[],
  options: {
    now: Date;
    tickMinutes: number;
    budgetMs: number;
    done: ReadonlySet<string>;
    force?: boolean;
    run: (org: ScheduledOrg) => Promise<boolean>;
    markDone: (org: ScheduledOrg) => Promise<void>;
    clock?: () => number;
    onError?: (error: unknown) => void;
  },
): Promise<ScheduledLoopResult> {
  const clock = options.clock ?? Date.now;
  const startedAt = clock();
  const result: ScheduledLoopResult = { organizations: orgs.length, ran: 0, alreadyDone: 0, failedOrganizations: 0, deferredOrganizations: 0 };
  for (const org of rotateForTick(orgs, options.now, options.tickMinutes)) {
    if (!options.force && options.done.has(doneKey(org.organizationId, org.today))) {
      result.alreadyDone += 1;
      continue;
    }
    if (clock() - startedAt > options.budgetMs) {
      result.deferredOrganizations += 1;
      continue;
    }
    try {
      const complete = await options.run(org);
      result.ran += 1;
      if (complete) await options.markDone(org);
    } catch (error) {
      result.failedOrganizations += 1;
      options.onError?.(error);
    }
  }
  return result;
}
