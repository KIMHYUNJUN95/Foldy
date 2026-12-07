import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({
  session: null as null | { organization: { id: string }; capabilities: string[]; user: { id: string; role: string } },
  calls: [] as string[],
}));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => h.session,
  hasOrganizationContext: (session: { organization: { id: string } }) => session.organization.id !== "platform",
}));
vi.mock("@/lib/activity-log-query", () => ({
  listActivityLogs: async () => {
    h.calls.push("list");
    return { ok: true, rows: [], groups: [], nextCursor: null };
  },
  getActivityLog: async () => {
    h.calls.push("get");
    return null;
  },
  loadActivityExport: async () => {
    h.calls.push("export");
    return { ok: false, reason: "error" };
  },
}));
vi.mock("@/lib/admin-table-workbook", () => ({ buildAdminTableWorkbookBase64: async () => "" }));
vi.mock("@/lib/admin-table-report", () => ({ buildAdminTableReportHtml: () => "" }));

import {
  exportActivityLogReport,
  exportActivityLogWorkbook,
  listActivityLogsAction,
} from "@/actions/activity-log";

function sessionWith(capabilities: string[], orgId = "org-1") {
  return { organization: { id: orgId }, capabilities, user: { id: "u1", role: "office_admin" } };
}

beforeEach(() => {
  h.session = null;
  h.calls = [];
});

describe("로그 액션 — 권한 막이", () => {
  const cases: Array<[string, () => Promise<{ ok: boolean; reason?: string }>]> = [
    ["list", () => listActivityLogsAction({})],
    ["xlsx", () => exportActivityLogWorkbook({})],
    ["pdf", () => exportActivityLogReport({})],
  ];

  it.each(cases)("%s — 로그인 없으면 forbidden(redirect 아님), 읽지 않는다", async (_name, run) => {
    await expect(run()).resolves.toMatchObject({ ok: false, reason: "forbidden" });
    expect(h.calls).toEqual([]);
  });

  it.each(cases)("%s — activity_log.view 없으면 forbidden", async (_name, run) => {
    h.session = sessionWith(["attendance.view"]);
    await expect(run()).resolves.toMatchObject({ ok: false, reason: "forbidden" });
    expect(h.calls).toEqual([]);
  });

  it.each(cases)("%s — 플랫폼 세션(회사 없음)은 forbidden", async (_name, run) => {
    h.session = sessionWith(["activity_log.view"], "platform");
    await expect(run()).resolves.toMatchObject({ ok: false, reason: "forbidden" });
    expect(h.calls).toEqual([]);
  });

  it("권한이 있으면 읽는다", async () => {
    h.session = sessionWith(["activity_log.view"]);
    await expect(listActivityLogsAction({ who: "system" })).resolves.toMatchObject({ ok: true });
    await expect(exportActivityLogWorkbook({})).resolves.toMatchObject({ ok: false, reason: "error" });
    expect(h.calls).toEqual(["list", "export"]);
  });
});
