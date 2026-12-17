"use server";

import { requireAdminSession } from "@/lib/admin-session";
import { buildAdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminReportExportResult, AdminWorkbookExportResult } from "@/lib/admin-export-result";
import { buildAdminTableReportHtml } from "@/lib/admin-table-report";
import { buildAdminTableWorkbookBase64 } from "@/lib/admin-table-workbook";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { getDictionary } from "@/lib/i18n";
import { canAccessOpsAdmin } from "@/lib/ops-admin";
import {
  COUNTRY_MODES,
  getOpsCountriesData,
  parseBasis,
  parseChannel,
  parsePeriod,
  type CountriesFilters,
} from "@/lib/ops-countries-server";
import { buildCountriesSheets, exportedRowCount } from "@/lib/ops-countries-export";

// 공용 계약(CLAUDE.md §4b): 버튼은 <AdminExportButtons>, 워크북 · 인쇄본은 같은 입력 모양.
// 가동률 내보내기와 다른 점: 화면이 숫자를 보내지 않는다 — **필터만** 받아 서버가 권한을 다시 확인하고 다시 계산한다
// (그래서 크기 상한 검사 `opsOccupancyPayloadFits` 가 필요 없다). 손님 이름 · 전화번호는 어디에도 없다.

export type CountriesExportFilters = {
  mode: string;
  range: { from: string; to: string };
  basis: string;
  channel: string | null;
  building: string | null;
  /** 예약 수 | 박수 — 내보내기 표의 비중 · 순서 · 작년 대비가 따른다(화면에서 고른 기준). */
  metric?: string;
};

function toFilters(input: CountriesExportFilters): CountriesFilters | null {
  const period = parsePeriod({ mode: input.mode, range: input.range });
  if (!period || !(COUNTRY_MODES as readonly string[]).includes(period.mode)) return null;
  const building = typeof input.building === "string" && input.building.length > 0 && input.building.length <= 80 ? input.building : null;
  return { basis: parseBasis(input.basis), building, channel: parseChannel(input.channel), mode: period.mode, range: period.range };
}

async function load(session: Awaited<ReturnType<typeof requireAdminSession>>, input: CountriesExportFilters) {
  if (!canAccessOpsAdmin(session)) return { fail: "error" as const, ready: false as const };
  const filters = toFilters(input);
  if (!filters) return { fail: "error" as const, ready: false as const };
  const data = await getOpsCountriesData(session, filters);
  if (!data) return { fail: "error" as const, ready: false as const };
  if (data.current.count === 0 && data.current.nights === 0) return { fail: "empty" as const, ready: false as const };
  const meta = buildAdminExportMeta(session);
  return { data, meta, ready: true as const, names: await getSessionBuildingNames(session, meta.locale) };
}

export async function exportOpsCountriesWorkbook(input: CountriesExportFilters): Promise<AdminWorkbookExportResult> {
  // 로그인 확인은 try 밖에서 — 안에서 하면 redirect 가 삼켜져 「내보내기 실패」로 보인다.
  const session = await requireAdminSession();
  try {
    const loaded = await load(session, input);
    if (!loaded.ready) return { ok: false, reason: loaded.fail };
    const { data, meta, names } = loaded;
    const sheets = buildCountriesSheets(data, meta, names, input.metric === "nights" ? "nights" : "bookings");
    const base64 = await buildAdminTableWorkbookBase64({
      generatedLabel: meta.generatedLabel,
      orgName: meta.orgName,
      sheets,
    });
    return {
      base64,
      filename: `${getDictionary(meta.locale).opsCountries.fileName}_${data.today.replace(/-/g, "")}.xlsx`,
      ok: true,
      rowCount: exportedRowCount(sheets),
    };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export async function exportOpsCountriesReport(input: CountriesExportFilters): Promise<AdminReportExportResult> {
  // 로그인 확인은 try 밖에서 — 안에서 하면 redirect 가 삼켜져 「내보내기 실패」로 보인다.
  const session = await requireAdminSession();
  try {
    const loaded = await load(session, input);
    if (!loaded.ready) return { ok: false, reason: loaded.fail };
    const { data, meta, names } = loaded;
    const sheets = buildCountriesSheets(data, meta, names, input.metric === "nights" ? "nights" : "bookings");
    const html = buildAdminTableReportHtml({
      generatedLabel: meta.generatedLabel,
      localeTag: meta.localeTag,
      orgName: meta.orgName,
      printLabel: meta.shared.exportPrint,
      sheets,
    });
    return { html, ok: true, rowCount: exportedRowCount(sheets) };
  } catch {
    return { ok: false, reason: "error" };
  }
}
