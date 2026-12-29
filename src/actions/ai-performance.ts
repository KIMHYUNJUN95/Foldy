"use server";

/**
 * AI 응대 관리 › 성과 내보내기(Excel · PDF) — docs/product/51e-ai-performance.md.
 *
 * - 화면의 숫자를 받지 않는다. **기간만** 받아 다시 검증하고 같은 읽기(`loadPerformance`)로 다시 센다.
 * - 보기와 같은 권한(`guest_messages.view`). 거부는 redirect 없이 `forbidden`.
 */

import { buildAdminExportMeta, compactRangePart, type AdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminExportFailureReason, AdminReportExportResult, AdminWorkbookExportResult } from "@/lib/admin-export-result";
import { buildAdminTableReportHtml } from "@/lib/admin-table-report";
import { buildAdminTableWorkbookBase64, type AdminTableSheet } from "@/lib/admin-table-workbook";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { buildPerformanceSheets } from "@/lib/ai/performance-export";
import { readPeriod } from "@/lib/ai/performance-model";
import { loadPerformance } from "@/lib/ai/performance-server";
import { getOrgLocale } from "@/lib/org-locale";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type PeriodInput = { from: string; to: string };
type Prepared = { ok: true; meta: AdminExportMeta; sheets: AdminTableSheet[]; fileName: string; rowCount: number };

async function prepare(input: PeriodInput): Promise<Prepared | { ok: false; reason: AdminExportFailureReason }> {
  const session = await getCurrentAppSession();
  if (!session || !hasOrganizationContext(session) || !session.capabilities.includes("guest_messages.view")) return { ok: false, reason: "forbidden" };
  try {
    const now = new Date();
    const organizationId = session.organization.id;
    const { timezone } = await getOrgLocale(organizationId);
    // 화면과 달리 잘못된 기간을 기본값으로 바꾸지 않는다 — 고른 것과 다른 기간의 파일이 나가지 않게.
    const period = readPeriod(input?.from, input?.to, timezone, now);
    if (!period) return { ok: false, reason: "error" };
    const shared = buildAdminExportMeta(session);
    // 공용 머리글의 만든 시각은 도쿄 고정 — 이 파일은 회사 시간대로 적는다.
    const madeAt = new Intl.DateTimeFormat(shared.localeTag, { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(now);
    const meta: AdminExportMeta = { ...shared, generatedLabel: `${shared.shared.exportGeneratedLabel} · ${madeAt}` };
    const view = await loadPerformance(
      getSupabaseServiceClient(),
      { organizationId, locale: meta.locale, capabilities: session.capabilities, supportMode: session.supportMode },
      period,
      now,
    );
    if (view.total === 0) return { ok: false, reason: "empty" };
    const sheets = buildPerformanceSheets(view, meta);
    return {
      ok: true,
      meta,
      sheets,
      fileName: `${aiPerformanceDictionary[meta.locale].export.fileName}_${compactRangePart(period.from)}_${compactRangePart(period.to)}.xlsx`,
      rowCount: sheets.reduce((sum, sheet) => sum + sheet.rows.length, 0),
    };
  } catch (error) {
    console.error("[ai-performance] export failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, reason: "error" };
  }
}

export async function exportAiPerformanceWorkbook(input: PeriodInput): Promise<AdminWorkbookExportResult> {
  const ready = await prepare(input);
  if (!ready.ok) return ready;
  try {
    const base64 = await buildAdminTableWorkbookBase64({ generatedLabel: ready.meta.generatedLabel, orgName: ready.meta.orgName, sheets: ready.sheets });
    return { ok: true, base64, filename: ready.fileName, rowCount: ready.rowCount };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export async function exportAiPerformanceReport(input: PeriodInput): Promise<AdminReportExportResult> {
  const ready = await prepare(input);
  if (!ready.ok) return ready;
  try {
    const { meta, sheets, rowCount } = ready;
    const html = buildAdminTableReportHtml({ generatedLabel: meta.generatedLabel, localeTag: meta.localeTag, orgName: meta.orgName, printLabel: meta.shared.exportPrint, sheets });
    return { ok: true, html, rowCount };
  } catch {
    return { ok: false, reason: "error" };
  }
}
