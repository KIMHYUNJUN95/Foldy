import "server-only";

/**
 * 급여 결재 지연 알림(N3, 24a 2순위 · 잠금 `payroll.approval_overdue`) — 지급일 N일 전(기본 3일)인데 결재가 아직이면 매일 한 번.
 *
 * - 대상 회차: 지금 차례가 결재 칸(`approval_senmu` · `approval_president`)인 달. 급여 준비 중(결재 요청 전)은 결재자가 할 일이 없어 뺀다.
 * - 받는 사람: 그 칸의 결재자(회차에 굳힌 사람 → 없으면 회사 급여 설정)가 `payroll.approve` 를 가졌으면 그 사람만,
 *   아니면(비었거나 권한이 없어짐) `payroll.approve` 를 가진 모두. 카탈로그는 `audience` — 여기서 정한 목록을 그대로 쓴다.
 * - 지급일은 회사 급여 설정의 지급일(`paydayFor`, 쉬는 날이면 앞 평일). 날짜는 회사 시간대의 오늘(`zonedToday`).
 * - 금액 · 사람 이름은 싣지 않는다 — 달 · 지급일 · 남은 날 · 칸만.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { currentSlot, parseRoundStatus, type ApprovalSlot } from "@/lib/payroll-approval";
import { daysBetweenKeys, paydayFor, shiftYm } from "@/lib/payroll-settings-rules";
import { loadOrgPayrollSettings } from "@/lib/payroll-settings-server";
import type { RecipientContextCache } from "@/lib/notifications/context-cache";
import { enqueueNotification, type EnqueueInput, type EnqueueResult } from "@/lib/notifications/enqueue";
import { notificationRecipientIdsWithCapability } from "@/lib/notifications/recipients-server";

type Service = SupabaseClient<Database>;

/** 지급일 며칠 전부터 알리나 — 회사 설정 칸이 아직 없어 제품 기본값(문서 24a). */
export const PAYROLL_OVERDUE_DAYS_BEFORE = 3;

export type PayrollRoundNoticeRow = {
  target_month: string;
  status: string;
  senmu_approver_id: string | null;
  president_approver_id: string | null;
};

export type PayrollOverdueCandidate = {
  workYm: string;
  payday: string;
  daysLeft: number;
  slot: ApprovalSlot;
  approverId: string | null;
};

/** 오늘(회사 날짜) 기준으로 알릴 회차 — 지급일까지 0~N일 남은 결재 대기 회차. */
export function payrollOverdueCandidates(
  rows: readonly PayrollRoundNoticeRow[],
  todayKey: string,
  settings: { payDay: number; senmuApproverId: string | null; presidentApproverId: string | null },
  daysBefore: number = PAYROLL_OVERDUE_DAYS_BEFORE,
): PayrollOverdueCandidate[] {
  const out: PayrollOverdueCandidate[] = [];
  for (const row of rows) {
    const slot = currentSlot(parseRoundStatus(row.status));
    if (!slot) continue;
    const workYm = row.target_month.slice(0, 7);
    const payday = paydayFor(workYm, settings.payDay).date;
    const daysLeft = daysBetweenKeys(todayKey, payday);
    if (daysLeft < 0 || daysLeft > daysBefore) continue;
    const approverId =
      slot === "senmu"
        ? (row.senmu_approver_id ?? settings.senmuApproverId)
        : (row.president_approver_id ?? settings.presidentApproverId);
    out.push({ workYm, payday, daysLeft, slot, approverId });
  }
  return out;
}

/** 결재자가 권한을 가졌으면 그 사람만, 아니면 권한자 모두. */
export function payrollOverdueAudience(approverId: string | null, approveHolders: readonly string[]): string[] {
  if (approverId && approveHolders.includes(approverId)) return [approverId];
  return [...approveHolders];
}

export function payrollOverdueEvent(
  organizationId: string,
  candidate: PayrollOverdueCandidate,
  audienceUserIds: readonly string[],
  todayKey: string,
): EnqueueInput {
  return {
    organizationId,
    eventKey: "payroll.approval_overdue",
    audienceUserIds,
    href: "/mobile/payroll",
    sourceType: "payroll_month_approval",
    sourceId: `${organizationId}:${candidate.workYm}`,
    // 회사 날짜 하루 한 번 · 칸이 바뀌면(전무 → 사장) 새로.
    dedupeKey: `payroll_overdue:${organizationId}:${candidate.workYm}:${candidate.slot}:${todayKey}`,
    payload: { workYm: candidate.workYm, payday: candidate.payday, daysLeft: candidate.daysLeft, stage: candidate.slot },
  };
}

export async function runPayrollOverdueCheck(
  service: Service,
  input: { organizationId: string; todayKey: string; contextCache?: RecipientContextCache },
): Promise<EnqueueResult[]> {
  const todayYm = input.todayKey.slice(0, 7);
  // 지급일은 다음 달 — 이번 달 지급(지난달 분)과, 1일 지급이 쉬는 날이라 이번 달 말로 당겨진 경우(이번 달 분)를 본다.
  const months = [shiftYm(todayYm, -1), todayYm].map((ym) => `${ym}-01`);
  const { data, error } = await service
    .from("payroll_month_approvals")
    .select("target_month, status, senmu_approver_id, president_approver_id")
    .eq("organization_id", input.organizationId)
    .in("status", ["approval_senmu", "approval_president"])
    .in("target_month", months);
  if (error) throw new Error(`payroll_rounds_read_failed:${error.code ?? "unknown"}`);
  if (!data || data.length === 0) return [];

  const settings = await loadOrgPayrollSettings(service, input.organizationId);
  const candidates = payrollOverdueCandidates(data, input.todayKey, settings);
  if (candidates.length === 0) return [];
  const holders = await notificationRecipientIdsWithCapability(service, input.organizationId, "payroll.approve");
  const results: EnqueueResult[] = [];
  for (const candidate of candidates) {
    const audience = payrollOverdueAudience(candidate.approverId, holders);
    if (audience.length === 0) continue;
    results.push(
      await enqueueNotification(service, payrollOverdueEvent(input.organizationId, candidate, audience, input.todayKey), {
        contextCache: input.contextCache,
      }),
    );
  }
  return results;
}
