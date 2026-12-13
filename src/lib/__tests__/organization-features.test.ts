import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

// 회사별 기능 스위치(D11 · entitlements 첫 조각) — 등록부 기본값 · 판정 · 서버 읽기 실패 규칙 · 메뉴 거르기 ·
// 서버 액션 문(forbidden) · cron 건너뛰기. docs/engineering/17-multi-tenant-foundation.md 「회사별 기능 스위치」.

const state = vi.hoisted(() => ({
  session: null as unknown,
  db: null as unknown,
  notified: [] as Array<{ organizationId: string; taskId: string }>,
  slackPosts: 0,
}));
vi.mock("@/lib/notifications/create", () => ({
  notifyTaskParticipants: async (_db: unknown, input: { organizationId: string; taskId: string }) => {
    state.notified.push({ organizationId: input.organizationId, taskId: input.taskId });
    return { created: 1, failed: false };
  },
}));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
vi.mock("@/lib/supabase/server", () => ({ getSupabaseServerClient: async () => state.db }));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization: { id: string } }) => s.organization.id !== "platform",
}));
vi.mock("@/lib/admin-session", () => ({
  requireAdminSession: async () => state.session,
  getAdminSessionForApi: async () => state.session,
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT:${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));
vi.mock("@/lib/daily-report-slack", () => ({
  canSendDailyReport: async () => true,
  postDailyReportToSlack: async () => {
    state.slackPosts += 1;
    return { ok: true };
  },
  logDailyReportSent: async () => undefined,
}));

import {
  DEFAULT_ENABLED_FEATURES,
  FEATURE_KEYS,
  FEATURE_REGISTRY,
  FEATURES_ON_READ_ERROR,
  LEGACY_ENABLED_FEATURES,
  hiddenNotificationSourceTypes,
  resolveEnabledFeatures,
  sessionHasFeature,
} from "@/config/features";
import {
  filterOrganizationsWithFeature,
  readOrganizationFeatures,
  tryReadOrganizationFeatures,
} from "@/lib/features";
import { excludeSourceTypesFilter } from "@/lib/notifications/queries";
import {
  adminNavigation,
  canSeeFeatureNavItem,
  canSeeMobileNavItem,
  customizableBottomNavItems,
  mobileSidebarNavigation,
} from "@/config/navigation";
import { generateDailyReport } from "@/actions/task-report";
import { cancelDailyReportSchedule, listReportSchedules } from "@/actions/task-report-schedule";
import { runTaskReminders } from "@/lib/notifications/task-reminders";
import { quickCreateTask } from "@/app/mobile/tasks/new/actions";
import { getConsoleTaskDetail } from "@/app/admin/tasks/actions";
import { createStaffSuggestionComment } from "@/app/mobile/suggestions/actions";
import { setApplicationStatus } from "@/app/admin/recruit/actions";
import { POST as reportTick } from "@/app/api/tasks/report-tick/route";
import { NextRequest } from "next/server";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

/** organization_features 읽기가 늘 실패하는 체인. `reads` 로 몇 번 읽었는지 센다(한 번 더 읽기 확인). */
function failingChain(error: { code: string } | "throw", counter = { reads: 0 }) {
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in"]) chain[m] = () => chain;
  chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => {
    counter.reads += 1;
    const result = error === "throw" ? Promise.reject(new Error("boom")) : Promise.resolve({ data: null, error });
    return result.then(res, rej);
  };
  return chain;
}

function failingDb(error: { code: string } | "throw", counter = { reads: 0 }) {
  return { from: () => failingChain(error, counter) } as never;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

describe("등록부 기본값", () => {
  it("네 기능 모두 새 회사에서는 꺼짐 — 행이 없으면 아무것도 안 켜진다", () => {
    expect([...FEATURE_KEYS]).toEqual(["recruit", "tasks", "work_report", "suggestions"]);
    for (const key of FEATURE_KEYS) expect(FEATURE_REGISTRY[key].defaultEnabled).toBe(false);
    expect(DEFAULT_ENABLED_FEATURES).toEqual([]);
    expect(resolveEnabledFeatures([])).toEqual([]);
  });

  it("행이 있으면 그 값, 모르는 키 · null 은 무시(꺼짐)", () => {
    expect(
      resolveEnabledFeatures([
        { feature_key: "recruit", enabled: true },
        { feature_key: "suggestions", enabled: null },
        { feature_key: "expense", enabled: true },
      ]),
    ).toEqual(["recruit"]);
  });

  it("업무일지는 할 일 위에 얹힌다 — 할 일이 꺼지면 같이 꺼진다", () => {
    expect(resolveEnabledFeatures([{ feature_key: "work_report", enabled: true }])).toEqual([]);
    expect(
      resolveEnabledFeatures([
        { feature_key: "work_report", enabled: true },
        { feature_key: "tasks", enabled: true },
      ]),
    ).toEqual(["tasks", "work_report"]);
  });

  it("세션 읽기 오류 = 네 기능 모두 켬(이용 권한 — 잠깐의 오류로 숨기지 않는다)", () => {
    expect(FEATURES_ON_READ_ERROR).toBe(LEGACY_ENABLED_FEATURES);
    expect([...FEATURES_ON_READ_ERROR]).toEqual([...FEATURE_KEYS]);
  });

  it("세션 판정 — 목록이 없는 세션은 기본값(꺼짐)", () => {
    expect(sessionHasFeature({ enabledFeatures: ["tasks"] }, "tasks")).toBe(true);
    expect(sessionHasFeature({ enabledFeatures: ["tasks"] }, "suggestions")).toBe(false);
    expect(sessionHasFeature({}, "tasks")).toBe(false);
    expect(sessionHasFeature(null, "tasks")).toBe(false);
  });

  it("꺼진 기능의 알림 출처를 숨긴다 — 켜져 있으면 거르지 않는다", () => {
    expect(hiddenNotificationSourceTypes({ enabledFeatures: [...FEATURE_KEYS] })).toEqual([]);
    expect(hiddenNotificationSourceTypes({ enabledFeatures: [] })).toEqual(["task", "project", "staff_suggestion"]);
    expect(excludeSourceTypesFilter([])).toBeNull();
    expect(excludeSourceTypesFilter(["task", "project"])).toBe("source_type.is.null,source_type.not.in.(task,project)");
    // 고정 키 모양이 아닌 값은 식에 넣지 않는다.
    expect(excludeSourceTypesFilter(["task),id.eq.(x"])).toBeNull();
  });
});

describe("서버 읽기 — readOrganizationFeatures", () => {
  it("그 회사의 행만 본다", async () => {
    const db = createFakeSupabase({
      organization_features: [
        { organization_id: A, feature_key: "tasks", enabled: true },
        { organization_id: B, feature_key: "recruit", enabled: true },
      ],
    }).client;
    expect(await readOrganizationFeatures(db as never, A)).toEqual(["tasks"]);
    expect(await readOrganizationFeatures(db as never, B)).toEqual(["recruit"]);
  });

  it("표 없음 = 모두 켬(다시 읽지 않음), 그 밖의 오류 · 예외 = 한 번 더 읽고 그래도 실패면 모두 켬", async () => {
    const missing = { reads: 0 };
    expect(await readOrganizationFeatures(failingDb({ code: "42P01" }, missing), A)).toEqual([...FEATURE_KEYS]);
    expect(missing.reads).toBe(1);
    expect(await readOrganizationFeatures(failingDb({ code: "PGRST205" }), A)).toEqual([...FEATURE_KEYS]);
    const timeout = { reads: 0 };
    expect(await readOrganizationFeatures(failingDb({ code: "57014" }, timeout), A)).toEqual([...FEATURE_KEYS]);
    expect(timeout.reads).toBe(2);
    expect(await readOrganizationFeatures(failingDb("throw"), A)).toEqual([...FEATURE_KEYS]);
  });

  it("세 가지 결과 — 오류는 「꺼짐」과 구분된다(tryReadOrganizationFeatures)", async () => {
    expect(await tryReadOrganizationFeatures(failingDb({ code: "57014" }), A)).toEqual({ ok: false, code: "57014" });
    expect(await tryReadOrganizationFeatures(failingDb("throw"), A)).toEqual({ ok: false, code: "exception" });
    const empty = createFakeSupabase({ organization_features: [] }).client;
    expect(await tryReadOrganizationFeatures(empty as never, A)).toEqual({ ok: true, features: [] });
  });

  it("첫 읽기만 실패하면 두 번째 읽기 값을 쓴다", async () => {
    const good = createFakeSupabase({
      organization_features: [{ organization_id: A, feature_key: "suggestions", enabled: true }],
    }).client as { from: (t: string) => unknown };
    let calls = 0;
    const flaky = { from: (t: string) => (calls++ === 0 ? failingChain({ code: "57014" }) : good.from(t)) };
    expect(await readOrganizationFeatures(flaky as never, A)).toEqual(["suggestions"]);
  });
});

describe("cron 용 — filterOrganizationsWithFeature", () => {
  it("켜진 회사만, 업무일지는 할 일까지 켜져 있어야", async () => {
    const db = createFakeSupabase({
      organization_features: [
        { organization_id: A, feature_key: "tasks", enabled: true },
        { organization_id: A, feature_key: "work_report", enabled: true },
        { organization_id: B, feature_key: "work_report", enabled: true },
      ],
    }).client;
    expect(await filterOrganizationsWithFeature(db as never, "tasks", [A, B])).toEqual({ ok: true, enabled: new Set([A]) });
    expect(await filterOrganizationsWithFeature(db as never, "work_report", [A, B, A])).toEqual({
      ok: true,
      enabled: new Set([A]),
    });
    expect(await filterOrganizationsWithFeature(db as never, "tasks", [])).toEqual({ ok: true, enabled: new Set() });
  });

  it("표 없음 = 모든 회사, 그 밖의 오류 = 한 번 더 읽고 그래도 실패면 오류(꺼짐이 아님)", async () => {
    expect(await filterOrganizationsWithFeature(failingDb({ code: "42P01" }), "tasks", [A, B])).toEqual({
      ok: true,
      enabled: new Set([A, B]),
    });
    const counter = { reads: 0 };
    expect(await filterOrganizationsWithFeature(failingDb({ code: "57014" }, counter), "tasks", [A, B])).toEqual({
      ok: false,
      code: "57014",
    });
    expect(counter.reads).toBe(4); // 회사마다 .eq 로 읽기(2곳) × 한 번 더
    expect(await filterOrganizationsWithFeature(failingDb("throw"), "tasks", [A])).toEqual({ ok: false, code: "exception" });
  });
});

describe("메뉴 거르기 — 사이드 메뉴 · 하단 탭 · 탭 편집 · 관리자 사이드바", () => {
  const caps = ["*"];
  const on = { capabilities: caps, enabledFeatures: [...FEATURE_KEYS] };
  const off = { capabilities: caps, enabledFeatures: [] as const };
  const ids = (items: readonly { id: string }[], session: typeof on | typeof off) =>
    items.filter((item) => canSeeMobileNavItem(item, session)).map((i) => i.id);

  it("꺼진 회사의 모바일 메뉴 · 탭 후보에 할 일 · 제안함이 없다", () => {
    for (const list of [mobileSidebarNavigation, customizableBottomNavItems]) {
      const offIds = ids(list, off);
      expect(offIds).not.toContain("tasks");
      expect(offIds).not.toContain("suggestions");
    }
    // 켜진 회사는 그대로(권한만 본다).
    const sidebarOn = mobileSidebarNavigation.filter((i) => canSeeFeatureNavItem(i, on)).map((i) => i.id);
    expect(sidebarOn).toContain("tasks");
    expect(sidebarOn).toContain("suggestions");
  });

  it("관리자 사이드바 — 채용 · 반복 업무는 기능이 켜졌을 때만", () => {
    const visible = (s: typeof on | typeof off) =>
      adminNavigation.filter((i) => canSeeFeatureNavItem(i, s)).map((i) => i.id);
    expect(visible(off)).not.toContain("recruit");
    expect(visible(off)).not.toContain("recurring-work");
    expect(visible(on)).toContain("recruit");
    expect(visible(on)).toContain("recurring-work");
    // 기능 표시가 없는 항목은 영향 없음.
    expect(visible(off).length).toBe(adminNavigation.length - 2);
  });
});

describe("서버 액션 문 — 꺼진 회사는 forbidden", () => {
  const base = {
    organization: { id: A },
    user: { id: "u1", preferredLanguage: "ko" },
    capabilities: ["can_generate_report"],
  };

  it("업무일지 만들기는 forbidden, 예약 보내기 목록 · 취소도 아무것도 하지 않는다", async () => {
    state.db = createFakeSupabase({ task_report_schedules: [] }).client;
    state.session = { ...base, enabledFeatures: ["tasks"] };
    expect(await generateDailyReport("2026-12-07")).toEqual({ ok: false, reason: "forbidden" });
    expect(await listReportSchedules(["2026-12-07"])).toEqual({});
    expect(await cancelDailyReportSchedule("2026-12-07")).toEqual({ ok: false });
  });

  it("할 일이 꺼지면 업무일지도 꺼진 것 — 서버 계산이 세션 목록에서 빼 둔다", () => {
    // 세션 목록은 resolveEnabledFeatures 가 requires 를 적용해 만든다 — work_report 만 켠 행은 목록에서 빠진다.
    expect(resolveEnabledFeatures([{ feature_key: "work_report", enabled: true }])).not.toContain("work_report");
  });
});

describe("cron 건너뛰기 — 할 일 알림", () => {
  it("할 일이 꺼진 회사의 기한 지난 할 일은 알리지 않는다(데이터는 그대로)", async () => {
    const past = "2026-01-01T00:00:00.000Z";
    const tables = {
      tasks: [
        { id: "t-a", organization_id: A, title: "A", due_at: past, scheduled_date: null, recurrence_rule: null, status: "open", deleted_at: null },
        { id: "t-b", organization_id: B, title: "B", due_at: past, scheduled_date: null, recurrence_rule: null, status: "open", deleted_at: null },
      ],
      task_participants: [
        { task_id: "t-a", user_id: "ua" },
        { task_id: "t-b", user_id: "ub" },
      ],
      organization_features: [
        { organization_id: A, feature_key: "tasks", enabled: true },
        { organization_id: B, feature_key: "tasks", enabled: false },
      ],
      notifications: [],
    };
    state.notified = [];
    const fake = createFakeSupabase(tables as never);
    const ra = await runTaskReminders(fake.client as never, { organizationId: A, timezone: "Asia/Tokyo" });
    const rb = await runTaskReminders(fake.client as never, { organizationId: B, timezone: "Asia/Tokyo" });
    expect(ra.scanned + rb.scanned).toBe(1);
    expect(state.notified.map((n) => n.taskId)).toEqual(["t-a"]);
    expect(tables.tasks).toHaveLength(2);
  });
});

describe("서버 액션 문 — 기능별 하나씩(권한은 모두 있음, 기능만 꺼짐)", () => {
  const offSession = {
    organization: { id: A },
    user: { id: "u1", preferredLanguage: "ko" },
    role: "owner",
    capabilities: ["*", "job_application.read", "job_application.triage", "job_application.delete"],
    enabledFeatures: [] as string[],
  };

  beforeEach(() => {
    state.db = createFakeSupabase({ tasks: [], staff_suggestions: [], job_applications: [] } as never).client;
    state.session = offSession;
  });

  it("모바일 할 일 — 빠른 추가는 쓰지 않고 모바일 홈으로", async () => {
    const form = new FormData();
    form.set("title", "x");
    await expect(quickCreateTask(form)).rejects.toThrow(/^REDIRECT:\/mobile$/);
  });

  it("PC 할 일 콘솔 — 상세 읽기는 auth 거절", async () => {
    expect(await getConsoleTaskDetail("t-1")).toEqual({ ok: false, error: "auth" });
  });

  it("제안함 — 댓글 쓰기는 unauthorized", async () => {
    const form = new FormData();
    form.set("suggestionId", "s-1");
    form.set("body", "hi");
    expect(await createStaffSuggestionComment(form)).toEqual({ ok: false, error: "unauthorized" });
  });

  it("채용 — 심사 상태 바꾸기는 forbidden", async () => {
    expect(await setApplicationStatus([{ id: "a-1", from: "new" } as never], "reviewing")).toEqual({
      ok: false,
      error: "forbidden",
    });
  });
});

describe("업무일지 예약 보내기 틱 — 스위치 읽기 오류는 영구 실패로 남기지 않는다", () => {
  type Row = { id: string; organization_id: string; user_id: string; report_date: string; body: string; status: string };

  function tickDb(rows: Row[], features: "fail" | Array<{ organization_id: string; feature_key: string; enabled: boolean }>) {
    const updates: Array<{ patch: Record<string, unknown>; ids: string[] }> = [];
    const okFeatures = features === "fail" ? null : createFakeSupabase({ organization_features: features }).client;
    const db = {
      rpc: async (name: string) => {
        if (name !== "claim_due_task_report_schedules") return { data: null, error: { code: "x" } };
        for (const r of rows) r.status = "sending";
        return { data: rows.map((r) => { const copy: Partial<Row> = { ...r }; delete copy.status; return copy; }), error: null };
      },
      from: (table: string) => {
        if (table === "organization_features") {
          return features === "fail"
            ? failingChain({ code: "57014" })
            : (okFeatures as unknown as { from: (t: string) => unknown }).from(table);
        }
        // task_report_schedules — update(patch).in/eq(...) 를 기록하고 조건이 맞는 행에 적용한다.
        return {
          update: (patch: Record<string, unknown>) => {
            let ids: string[] = rows.map((r) => r.id);
            let statusIs: string | null = null;
            const chain: Record<string, unknown> = {
              in: (_c: string, v: string[]) => ((ids = v), chain),
              eq: (c: string, v: string) => {
                if (c === "id") ids = [v];
                if (c === "status") statusIs = v;
                return chain;
              },
              then: (res: (v: unknown) => unknown) => {
                updates.push({ patch, ids });
                for (const r of rows) {
                  if (ids.includes(r.id) && (statusIs === null || r.status === statusIs)) r.status = String(patch.status);
                }
                return Promise.resolve({ error: null }).then(res);
              },
            };
            return chain;
          },
        };
      },
    };
    return { db, updates };
  }

  function tickRequest() {
    return new NextRequest("https://app.example/api/tasks/report-tick", {
      method: "POST",
      headers: { authorization: "Bearer tick-secret" },
    });
  }

  beforeEach(() => {
    vi.stubEnv("CRON_SECRET", "tick-secret");
    state.slackPosts = 0;
  });
  afterEach(() => vi.unstubAllEnvs());

  const row = (id: string, org: string): Row => ({
    id,
    organization_id: org,
    user_id: "u1",
    report_date: "2026-12-07",
    body: "일지",
    status: "scheduled",
  });

  it("읽기 오류 → 어떤 행도 failed 가 되지 않고 scheduled 로 돌아가며 503", async () => {
    const rows = [row("r1", A), row("r2", B)];
    const { db, updates } = tickDb(rows, "fail");
    state.db = db;
    const res = await reportTick(tickRequest());
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ ok: false, error: "feature_check_failed" });
    expect(rows.map((r) => r.status)).toEqual(["scheduled", "scheduled"]);
    expect(updates.some((u) => u.patch.status === "failed")).toBe(false);
    expect(updates[0].patch).toEqual({ status: "scheduled", claimed_at: null });
    expect(state.slackPosts).toBe(0);
  });

  it("꺼진 것이 확인된 회사만 forbidden 으로 닫고, 켜진 회사는 보낸다", async () => {
    const rows = [row("r1", A), row("r2", B)];
    const { db } = tickDb(rows, [
      { organization_id: A, feature_key: "tasks", enabled: true },
      { organization_id: A, feature_key: "work_report", enabled: true },
      { organization_id: B, feature_key: "tasks", enabled: true },
      { organization_id: B, feature_key: "work_report", enabled: false },
    ]);
    state.db = db;
    const res = await reportTick(tickRequest());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, sent: 1, failed: 1 });
    expect(rows.map((r) => r.status)).toEqual(["sent", "failed"]);
    expect(state.slackPosts).toBe(1);
  });
});
