import "server-only";

/**
 * 알림 매일 확인(N3) — 시간이 지나서 생기는 2순위 사건을 회사마다 찾는다. 사용자 동작이 부르지 않는다.
 *
 * - 분실물 폐기 임박(`lost_item.dispose_soon`) · 급여 결재 지연(`payroll.approval_overdue`): 회사 시간대의 기준 시각
 *   (회사 설정 `notification_org_settings.reference_time`, 없으면 09:00) 부터 그날 끝까지(최소 6시간 — 18시 이후 기준이면 자정을
 *   넘겨도 기준 시각이 있던 날 몫). 크론이 몇 분에 돌든 창 판정은 `referenceWindowDay`(scheduled-orgs 와 같은 함수). 같은 회사 날짜 ·
 *   같은 대상은 dedupe 키로 한 번 — 크론이 매시 돌아도 하루 한 번.
 * - 분실물 자동 폐기(`lost_item.disposed`): DB 가 자동 폐기한 줄을 시각과 상관없이 찾아 알린다(같은 키라 한 번).
 * - 청소 늦음(`cleaning.overdue`, 연결 묶음 2): 기준 시각 설정이 없으면 16:00. 그날 배정이 있는 회사만 방 목록을 읽는다.
 * - 재고 소식 없음(`integration.inventory_webhook_missing`, E6): Beds24 예약 연결이 살아 있는 회사만, 매시 확인 · 회사 날짜 하루 한 번.
 * - 활성 회사만 · id 순 · 틱마다 시작점을 돌린다(`rotateForTick`). 45초가 지나면 새 회사를 시작하지 않는다 — 창이 최소 6시간이라
 *   밀린 회사는 다음 매시 틱이 다시 집는다. 매시 다시 돌아도(자동 폐기 확인 때문에 원래 매시) 같은 대상은 dedupe 키로 한 번.
 * - 회사 하나가 실패해도 다른 회사는 계속(회사 id 만 기록). 모든 읽기 · 쓰기는 그 회사 id 로 거른다.
 * - 회사 하나 안에서는 받는 사람 재료를 한 번만 읽는다(`createRecipientContextCache`).
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { createRecipientContextCache } from "@/lib/notifications/context-cache";
import { loadEventReferenceMinutes } from "@/lib/notifications/engine-server";
import { minutesOfDayIn } from "@/lib/notifications/org-time";
import { referenceWindowDay, rotateForTick, SCHEDULED_RUN_BUDGET_MS } from "@/lib/notifications/scheduled-orgs";
import { runLostItemChecks } from "@/lib/notifications/sources/lost-items";
import { runPayrollOverdueCheck } from "@/lib/notifications/sources/payroll-overdue";
import { runInventoryWebhookCheck } from "@/lib/notifications/sources/integrations";
import { CLEANING_OVERDUE_DEFAULT_MINUTES, runCleaningOverdueCheck } from "@/lib/notifications/sources/cleaning";
import { zonedToday } from "@/lib/zoned-date";

type Service = SupabaseClient<Database>;

/** 회사 설정이 없을 때의 기준 시각(09:00). */
export const DAILY_CHECK_DEFAULT_MINUTES = 9 * 60;
/** 기준 시각이 늦어도(18시 이후) 6시간은 — 시간이 모자라 밀린 회사 · 실패한 회사 · 서머타임으로 빠진 시간을 다음 매시 틱이 다시 집게. */
const DAILY_CHECK_MIN_WINDOW_MINUTES = 6 * 60;

/**
 * 오늘 확인할 회사 날짜 — 기준 시각부터 그날 끝까지(최소 6시간, 자정을 넘기면 기준 시각이 있던 날). 창 밖이면 null.
 * 크론 분(:05 등)과 상관없이 같은 판정.
 */
export function dailyCheckDay(nowMinutes: number, todayKey: string, referenceMinutes: number | null): string | null {
  const ref = referenceMinutes ?? DAILY_CHECK_DEFAULT_MINUTES;
  return referenceWindowDay(nowMinutes, todayKey, ref, Math.max(DAILY_CHECK_MIN_WINDOW_MINUTES, 1440 - ref));
}

export type DailyCheckSummary = {
  organizations: number;
  queued: number;
  skipped: number;
  failed: number;
  orgErrors: number;
  /** 시간(45초)이 모자라 이번 틱에 시작하지 못한 회사 — 창(최소 6시간) 안의 다음 매시 틱이 다시 집는다. */
  deferred: number;
};

export async function runNotificationDailyChecks(
  service: Service,
  options: { organizationId?: string; now?: Date } = {},
): Promise<DailyCheckSummary> {
  const now = options.now ?? new Date();
  const startedAt = Date.now();
  let query = service.from("organizations").select("id, timezone").eq("status", "active").order("id");
  if (options.organizationId) query = query.eq("id", options.organizationId);
  const { data: orgs, error } = await query;
  if (error) throw new Error(`organizations_read_failed:${error.code ?? "unknown"}`);

  const summary: DailyCheckSummary = { organizations: 0, queued: 0, skipped: 0, failed: 0, orgErrors: 0, deferred: 0 };
  for (const org of rotateForTick(orgs ?? [], now, 60)) {
    if (!org.timezone) continue;
    if (Date.now() - startedAt > SCHEDULED_RUN_BUDGET_MS) {
      summary.deferred += 1;
      continue;
    }
    summary.organizations += 1;
    try {
      const todayKey = zonedToday(org.timezone, now);
      const nowMinutes = minutesOfDayIn(org.timezone, now);
      const contextCache = createRecipientContextCache();

      const lostDay = dailyCheckDay(nowMinutes, todayKey, await loadEventReferenceMinutes(service, org.id, "lost_item.dispose_soon"));
      const lost = await runLostItemChecks(service, {
        organizationId: org.id,
        todayKey: lostDay ?? todayKey,
        now,
        checkDueSoon: lostDay !== null,
        contextCache,
      });
      summary.queued += lost.queued;
      summary.skipped += lost.skipped;
      summary.failed += lost.failed;

      const payrollDay = dailyCheckDay(nowMinutes, todayKey, await loadEventReferenceMinutes(service, org.id, "payroll.approval_overdue"));
      if (payrollDay) {
        for (const outcome of await runPayrollOverdueCheck(service, { organizationId: org.id, todayKey: payrollDay, contextCache })) {
          if (outcome.status === "queued") summary.queued += 1;
          else if (outcome.status === "failed") summary.failed += 1;
          else summary.skipped += 1;
        }
      }

      // 청소 늦음 — 회사 기준 시각(설정 없으면 16:00)부터 그날 끝까지, 사람마다 하루 한 번(키).
      const cleaningDay = dailyCheckDay(
        nowMinutes,
        todayKey,
        (await loadEventReferenceMinutes(service, org.id, "cleaning.overdue")) ?? CLEANING_OVERDUE_DEFAULT_MINUTES,
      );
      if (cleaningDay) {
        for (const outcome of await runCleaningOverdueCheck(service, { organizationId: org.id, dayKey: cleaningDay, contextCache, now })) {
          if (outcome.status === "queued") summary.queued += 1;
          else if (outcome.status === "failed") summary.failed += 1;
          else summary.skipped += 1;
        }
      }

      const inventory = await runInventoryWebhookCheck(service, { organizationId: org.id, todayKey, now, contextCache });
      if (inventory?.status === "queued") summary.queued += 1;
      else if (inventory?.status === "failed") summary.failed += 1;
      else if (inventory) summary.skipped += 1;
    } catch (orgError) {
      summary.orgErrors += 1;
      console.error("[notifications/daily-checks] org failed", {
        organizationId: org.id,
        message: orgError instanceof Error ? orgError.message : "unknown",
      });
    }
  }
  return summary;
}
