import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 관제실 실시간 갱신 액션(`loadAutomationLive`) — 페이지와 같은 문을 다시 보고, 크레딧(· Beds24)은 읽지 않는다(2026-11-18).
 * 도메인 계약: docs/product/36-automation-control.md 「실시간(2026-11-18)」.
 */

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

const state = vi.hoisted(() => ({
  auth: { ok: true } as { ok: boolean; session?: unknown },
  opsAccess: true,
  creditCalls: 0,
  tables: [] as string[],
  fail: false,
}));

const session = (organization: { id: string } | null) => ({
  capabilities: ["ops_admin.access"],
  organization,
  user: { id: "u", preferredLanguage: "ja" },
});

vi.mock("@/lib/admin-session", () => ({ getAdminSessionForApi: async () => state.auth }));
vi.mock("@/lib/ops-admin", () => ({ canAccessOpsAdmin: () => state.opsAccess }));
vi.mock("@/lib/session", () => ({ hasOrganizationContext: (s: { organization: unknown }) => !!s.organization }));
vi.mock("@/lib/beds24/credit-usage-read", () => ({
  getBeds24CreditDetail: async () => {
    state.creditCalls += 1;
    return null;
  },
}));
vi.mock("@/lib/automation/data", () => ({
  loadAutomationBuildings: async () => [],
  checkReservationGate: async () => ({ ageMinutes: 1, lastSyncAt: null, ok: true }),
  loadAssignees: vi.fn(),
  loadAssigneesForModel: vi.fn(),
  loadCleaningListModel: vi.fn(),
  loadCleaningRoomOptions: vi.fn(),
  loadDestinations: async () => {
    if (state.fail) throw new Error("db down");
    return new Proxy({}, { get: () => [] });
  },
  loadJobs: async () =>
    new Proxy(
      {},
      {
        get: () => ({ enabled: false, lastDoneOn: null, nextWakeAt: null, retryUntil: "10:00", sendTime: "08:00", settings: {}, weekdays: [] }),
      },
    ),
  loadPropertyLabeler: async () => (name: string) => name,
  withLocalizedCodes: vi.fn(),
}));
// 회사 시간대(미리보기 시각) — 가짜 DB 에 organizations 줄이 없어 따로 둔다. 도쿄가 아닌 회사.
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: async () => ({ timezone: "America/Los_Angeles", currencyCode: "USD" }) }));
vi.mock("@/lib/automation/runner", () => ({ buildPreview: vi.fn(), sendJobNow: vi.fn() }));
vi.mock("@/lib/cleaning-assign/extra-room", () => ({ checkAddExtraRoom: vi.fn(), removeExtraRoom: vi.fn() }));
vi.mock("@/actions/cleaning-assign-guards", () => ({ changed: vi.fn() }));
vi.mock("@/lib/supabase/service", () => {
  const chain = (table: string): Record<string, unknown> => {
    state.tables.push(table);
    const node: Record<string, unknown> = {};
    for (const method of ["eq", "in", "like", "select", "order", "limit"]) node[method] = () => node;
    node.then = (resolve: (value: unknown) => void) => resolve({ data: [], error: null });
    return node;
  };
  return { getSupabaseServiceClient: () => ({ from: chain }) };
});

import { loadAutomationLive } from "@/actions/ops-automation";

beforeEach(() => {
  state.auth = { ok: true, session: session({ id: "aaaaaaaa-0000-4000-8000-0000000000a1" }) };
  state.opsAccess = true;
  state.creditCalls = 0;
  state.tables = [];
  state.fail = false;
});

describe("loadAutomationLive", () => {
  it("관리 웹 세션이 아니면 forbidden(redirect 없음)", async () => {
    state.auth = { ok: false };
    expect(await loadAutomationLive()).toEqual({ error: "forbidden", ok: false });
  });
  it("ops_admin.access 가 없으면 forbidden", async () => {
    state.opsAccess = false;
    expect(await loadAutomationLive()).toEqual({ error: "forbidden", ok: false });
  });
  it("조직이 없는 계정(플랫폼)은 forbidden", async () => {
    state.auth = { ok: true, session: session(null) };
    expect(await loadAutomationLive()).toEqual({ error: "forbidden", ok: false });
  });
  it("크레딧(Beds24 호출 기록)은 읽지 않고, 응답에도 credit · renderedAt 이 없다", async () => {
    const result = await loadAutomationLive();
    expect(result.ok).toBe(true);
    expect(state.creditCalls).toBe(0);
    // 화면은 회사 시간대를 받아 미리보기 시각을 그린다(도쿄로 박지 않는다).
    expect(result.ok && result.data.timezone).toBe("America/Los_Angeles");
    if (result.ok) {
      expect("credit" in result.data).toBe(false);
      expect("renderedAt" in result.data).toBe(false);
    }
    // 0-A-2(2026-12-02): 받는 곳 목록을 회사별로 읽는다(운영 경보 자리 읽기는 0-I ① S3 에서 뺌)(연결 줄 · 비밀 참조 — 우리 DB 만, Slack 호출 없음).
    // 0-I ①-b: 알림 채널로만 쓰는 자리를 빼려고 알림 채널 표 · 자동화 받는 곳 표도 읽는다(둘 다 그 회사 것만).
    expect(state.tables.sort()).toEqual([
      "automation_destinations",
      "automation_runs",
      "automation_setting_logs",
      "notification_channels",
      "organization_integrations",
      "organization_secret_refs",
    ]);
  });
  it("integrations.read · manage 가 없으면 canOpenChannels=false — 화면이 「알림 채널 열기」 대신 안내 줄을 보인다", async () => {
    const result = await loadAutomationLive();
    expect(result.ok && result.data.canOpenChannels).toBe(false);
    for (const key of ["integrations.read", "integrations.manage"]) {
      state.auth = { ok: true, session: { ...session({ id: "aaaaaaaa-0000-4000-8000-0000000000a1" }), capabilities: ["ops_admin.access", key] } };
      const allowed = await loadAutomationLive();
      expect(allowed.ok && allowed.data.canOpenChannels).toBe(true);
    }
  });
  it("「알림 채널 열기」 링크 네 곳은 모두 canOpenChannels 로 갈리고, 아니면 channelsNoAccess 문구를 쓴다", () => {
    const files = ["src/components/admin/ops/automation-console.tsx", "src/components/mobile/ops/mobile-automation.tsx", "src/components/mobile/ops/mobile-automation-settings.tsx"];
    let gates = 0;
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      const links = source.match(/\.openChannels\}/g)?.length ?? 0;
      expect(source.match(/data\.canOpenChannels \?/g)?.length ?? 0, file).toBe(links);
      expect(source.match(/\.channelsNoAccess\b/g)?.length ?? 0, file).toBe(links);
      gates += links;
    }
    expect(gates).toBe(4);
  });
  it("읽기 실패는 failed(오류 내용은 넘기지 않음)", async () => {
    state.fail = true;
    expect(await loadAutomationLive()).toEqual({ error: "failed", ok: false });
  });
});

describe("환경변수 채널 안내는 그 회사에만(점검 A)", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("기본 회사(PLATFORM_HOME_ORGANIZATION_ID)면 envChannelsAllowed=true", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "aaaaaaaa-0000-4000-8000-0000000000a1");
    vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
    const result = await loadAutomationLive();
    expect(result.ok && result.data.envChannelsAllowed).toBe(true);
  });
  it("다른 회사 · 값이 비면 false — 「Vercel 환경변수로 채널 추가」 안내를 숨긴다", async () => {
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "bbbbbbbb-0000-4000-8000-0000000000b2");
    vi.stubEnv("AUTOMATION_ENV_CHANNELS_ORG_ID", "");
    const other = await loadAutomationLive();
    expect(other.ok && other.data.envChannelsAllowed).toBe(false);
    vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", "");
    const unset = await loadAutomationLive();
    expect(unset.ok && unset.data.envChannelsAllowed).toBe(false);
  });
});
