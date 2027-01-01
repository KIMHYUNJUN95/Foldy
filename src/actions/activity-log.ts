"use server";

import { loadActivityDetailExtras } from "@/lib/activity-log-detail";
import type { ActivityDetailExtrasResult } from "@/lib/activity-log-detail-model";
import {
  listActivityLogs,
  loadActivityExport,
  type ActivityFilters,
  type ActivityListResult,
} from "@/lib/activity-log-query";
import type { AdminReportExportResult, AdminWorkbookExportResult } from "@/lib/admin-export-result";
import { buildAdminTableReportHtml } from "@/lib/admin-table-report";
import { buildAdminTableWorkbookBase64 } from "@/lib/admin-table-workbook";
import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";

/**
 * 로그 화면 서버 액션 — `/admin/activity-log` 와 `/mobile/activity-log` 가 같이 쓴다(그래서 src/actions).
 * 막힐 때는 redirect 하지 않고 `forbidden` 을 돌려준다(CLAUDE.md — 공용 액션 규칙). 권한 · 회사 · 민감 줄 거르기는
 * `src/lib/activity-log-query.ts` 가 다시 한 번 건다. 설계: docs/product/57-activity-log.md §6 · §8.
 */

const CAPABILITY = "activity_log.view";

async function viewerSession(): Promise<AppSession | null> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return null;
  if (!session.capabilities.includes(CAPABILITY)) return null;
  return session;
}

/** 클라이언트가 보낸 거르기 → 알려진 칸만, 글자 길이 제한. */
function cleanFilters(input: unknown): ActivityFilters {
  const raw = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const text = (value: unknown, max = 80) => (typeof value === "string" && value.length > 0 ? value.slice(0, max) : null);
  const who = raw.who === "staff" || raw.who === "system" ? raw.who : "all";
  return {
    from: text(raw.from, 10),
    to: text(raw.to, 10),
    who,
    actorUserId: text(raw.actorUserId, 36),
    feature: text(raw.feature, 40),
    result: text(raw.result, 12),
    via: raw.via === "yura" ? "yura" : null,
    search: text(raw.search, 80),
  };
}

export async function listActivityLogsAction(filters: ActivityFilters, cursor?: string | null): Promise<ActivityListResult> {
  const session = await viewerSession();
  if (!session) return { ok: false, reason: "forbidden" };
  try {
    return await listActivityLogs(session, cleanFilters(filters), typeof cursor === "string" ? cursor.slice(0, 200) : null);
  } catch {
    return { ok: false, reason: "error" };
  }
}

function exportFilename(filters: ActivityFilters) {
  const part = (value: string | null | undefined) => (value ? value.replaceAll("-", "") : "all");
  return `activity-log_${part(filters.from)}_${part(filters.to)}.xlsx`;
}

/** Excel — 지금 거르기 그대로 최대 5,000줄. 넘치면 화면이 `rowCount` 로 알아채고 기간을 줄이라고 안내한다. */
export async function exportActivityLogWorkbook(filters: ActivityFilters): Promise<AdminWorkbookExportResult> {
  const session = await viewerSession();
  if (!session) return { ok: false, reason: "forbidden" };
  try {
    const clean = cleanFilters(filters);
    const loaded = await loadActivityExport(session, clean);
    if (!loaded.ok) return { ok: false, reason: loaded.reason };
    const rowCount = loaded.input.sheets[0]?.rows.length ?? 0;
    if (rowCount === 0) return { ok: false, reason: "empty" };
    const base64 = await buildAdminTableWorkbookBase64({
      orgName: loaded.input.orgName,
      generatedLabel: loaded.input.generatedLabel,
      sheets: loaded.input.sheets,
    });
    return { ok: true, filename: exportFilename(clean), base64, rowCount };
  } catch {
    return { ok: false, reason: "error" };
  }
}

/** PDF(인쇄용 HTML) — Excel 과 같은 입력. */
export async function exportActivityLogReport(filters: ActivityFilters): Promise<AdminReportExportResult> {
  const session = await viewerSession();
  if (!session) return { ok: false, reason: "forbidden" };
  try {
    const loaded = await loadActivityExport(session, cleanFilters(filters));
    if (!loaded.ok) return { ok: false, reason: loaded.reason };
    const rowCount = loaded.input.sheets[0]?.rows.length ?? 0;
    if (rowCount === 0) return { ok: false, reason: "empty" };
    return { ok: true, html: buildAdminTableReportHtml(loaded.input), rowCount };
  } catch {
    return { ok: false, reason: "error" };
  }
}

/**
 * 자세히를 열 때 덧붙일 것(예약 묶음 · 역할) — PC 패널 · 모바일 칸 · 시트 공용. 줄 권한 · 회사 · 칸 권한은
 * `loadActivityDetailExtras` 가 다시 건다. docs/product/57-activity-log.md §5.
 */
export async function loadActivityDetailExtrasAction(logId: string): Promise<ActivityDetailExtrasResult> {
  const session = await viewerSession();
  if (!session) return { ok: false, reason: "forbidden" };
  try {
    return await loadActivityDetailExtras(session, typeof logId === "string" ? logId.slice(0, 36) : "");
  } catch {
    return { ok: false, reason: "error" };
  }
}
