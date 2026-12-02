import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

// PMS 0-A-1 ③ — 채용 지원서 대상 회사 = organization_settings.recruit_ingest_enabled(정확히 하나), 없으면 예전 방식.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));

import { resolveRecruitOrganizationId } from "@/lib/recruit/ingest";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

function setup(settings: Record<string, unknown>[], orgs: Record<string, unknown>[]) {
  state.db = createFakeSupabase({ organization_settings: settings, organizations: orgs }, {}).client;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("RECRUIT_ORGANIZATION_ID", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("resolveRecruitOrganizationId", () => {
  it("켜진 회사가 하나면 그 회사(env 보다 먼저)", async () => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    setup([{ organization_id: A, recruit_ingest_enabled: true }, { organization_id: B, recruit_ingest_enabled: false }], [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBe(A);
  });

  it("켜진 회사가 둘이면 멈춘다", async () => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", A);
    setup([{ organization_id: A, recruit_ingest_enabled: true }, { organization_id: B, recruit_ingest_enabled: true }], [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBeNull();
  });

  it("켜진 회사가 없으면 예전처럼 env → 하나뿐인 회사", async () => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    setup([], [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBe(B);
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", "");
    setup([], [{ id: A }]);
    expect(await resolveRecruitOrganizationId()).toBe(A);
    setup([], [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBeNull();
  });

  it("켜진 회사와 env 가 다르면 경고 한 줄(켜진 회사가 이긴다)", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    setup([{ organization_id: A, recruit_ingest_enabled: true }], [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBe(A);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockClear();
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", A);
    expect(await resolveRecruitOrganizationId()).toBe(A);
    expect(warn).not.toHaveBeenCalled();
  });
});

// 검토 M1 — 실제 읽기 오류 경로. 표가 없을 때만 예전 방식, 그 밖의 오류는 거부.
function failingSettings(code: string, orgs: { id: string }[]) {
  const settingsChain = {
    select: () => settingsChain,
    eq: () => settingsChain,
    limit: async () => ({ data: null, error: { code, message: "x" } }),
  };
  const orgChain = { select: () => orgChain, limit: async () => ({ data: orgs, error: null }) };
  state.db = { from: (table: string) => (table === "organization_settings" ? settingsChain : orgChain) };
}

describe("resolveRecruitOrganizationId — 설정 표 읽기 오류", () => {
  it.each(["42P01", "PGRST205"])("표가 없으면(%s) 예전 방식(env → 하나뿐인 회사)", async (code) => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    failingSettings(code, [{ id: A }, { id: B }]);
    expect(await resolveRecruitOrganizationId()).toBe(B);
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", "");
    failingSettings(code, [{ id: A }]);
    expect(await resolveRecruitOrganizationId()).toBe(A);
  });

  it.each(["42501", "57014", "08006"])("그 밖의 오류(%s)는 env 가 있어도 거부", async (code) => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    failingSettings(code, [{ id: A }]);
    expect(await resolveRecruitOrganizationId()).toBeNull();
  });
});
