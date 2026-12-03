import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

// 채용 점검 수정(2026-12-03) — 받을 회사 · 프로젝트 = organization_settings 의 켜진 회사 하나 + 그 회사 프로젝트 id.
// 예전의 env(RECRUIT_ORGANIZATION_ID) · 유일 회사 대체는 없다. env 는 있으면 설정과 같아야 한다.
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));

import { resolveRecruitTarget } from "@/lib/recruit/ingest";

const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";

function setup(settings: Record<string, unknown>[]) {
  state.db = createFakeSupabase({ organization_settings: settings, organizations: [{ id: A }, { id: B }] }, {}).client;
}

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("RECRUIT_ORGANIZATION_ID", "");
  vi.stubEnv("RECRUIT_FIRESTORE_PROJECT_ID", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("resolveRecruitTarget", () => {
  it("켜진 회사 하나 + 프로젝트 → 그 회사 · 프로젝트", async () => {
    setup([
      { organization_id: A, recruit_ingest_enabled: true, recruit_firestore_project_id: "proj-a1" },
      { organization_id: B, recruit_ingest_enabled: false, recruit_firestore_project_id: null },
    ]);
    expect(await resolveRecruitTarget()).toEqual({ organizationId: A, projectId: "proj-a1" });
  });

  it("켜진 회사가 없으면 env · 유일 회사가 있어도 거부", async () => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", A);
    setup([{ organization_id: A, recruit_ingest_enabled: false, recruit_firestore_project_id: "proj-a1" }]);
    expect(await resolveRecruitTarget()).toBeNull();
  });

  it("둘 이상 켜졌으면 거부", async () => {
    setup([
      { organization_id: A, recruit_ingest_enabled: true, recruit_firestore_project_id: "proj-a1" },
      { organization_id: B, recruit_ingest_enabled: true, recruit_firestore_project_id: "proj-b1" },
    ]);
    expect(await resolveRecruitTarget()).toBeNull();
  });

  it("env 회사 · 프로젝트가 설정과 다르면 거부", async () => {
    setup([{ organization_id: A, recruit_ingest_enabled: true, recruit_firestore_project_id: "proj-a1" }]);
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", B);
    expect(await resolveRecruitTarget()).toBeNull();
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", A);
    vi.stubEnv("RECRUIT_FIRESTORE_PROJECT_ID", "proj-other");
    expect(await resolveRecruitTarget()).toBeNull();
    vi.stubEnv("RECRUIT_FIRESTORE_PROJECT_ID", "proj-a1");
    expect(await resolveRecruitTarget()).toEqual({ organizationId: A, projectId: "proj-a1" });
  });
});

// 읽기 오류는 표가 없을 때(42P01 · PGRST205)를 포함해 모두 거부 — 예전 방식으로 되돌아가지 않는다.
function failingSettings(code: string) {
  const settingsChain = {
    select: () => settingsChain,
    eq: () => settingsChain,
    limit: async () => ({ data: null, error: { code, message: "x" } }),
  };
  state.db = { from: () => settingsChain };
}

describe("resolveRecruitTarget — 설정 표 읽기 오류", () => {
  it.each(["42P01", "PGRST205", "42703", "42501", "57014"])("오류(%s)는 env 가 있어도 거부", async (code) => {
    vi.stubEnv("RECRUIT_ORGANIZATION_ID", A);
    vi.stubEnv("RECRUIT_FIRESTORE_PROJECT_ID", "proj-a1");
    failingSettings(code);
    expect(await resolveRecruitTarget()).toBeNull();
  });
});
