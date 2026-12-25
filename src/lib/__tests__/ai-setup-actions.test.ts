import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const mocks = vi.hoisted(() => ({ session: null as unknown, service: null as unknown, setPaused: vi.fn(), log: vi.fn(), afterJobs: [] as Array<() => unknown>, beds24: true }));

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (job: () => unknown) => void mocks.afterJobs.push(job) }));
vi.mock("@/lib/ai-handoffs/server", () => ({ openOrMergeHandoff: vi.fn() }));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: async (texts: readonly unknown[]) => texts.map(() => [0.1]) }));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => mocks.session, hasOrganizationContext: (session: { organization?: unknown } | null) => Boolean(session?.organization) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => mocks.service }));
vi.mock("@/lib/supabase/server", () => ({ getSessionSupabaseClient: async () => ({ rpc: mocks.setPaused }) }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: mocks.log }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  inBeds24OrganizationScope: async (_db: unknown, _org: string, fn: () => unknown, none: () => unknown) => (mocks.beds24 ? fn() : none()),
}));

import * as actions from "@/actions/ai-setup";
import { GUEST_AI_CONFIG } from "@/lib/guest-messages/ai-config";
import { AI_CONSENT_VERSIONS, type AiSetupProfile } from "@/lib/ai/setup-types";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9";
const CAPS = {
  admin: ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"],
  manager: ["guest_messages.view", "guest_messages.reply"],
  staff: [],
  client_viewer: [],
};
const PROFILE: AiSetupProfile = { guestDisplayName: "Hana Stay", tone: "friendly", emoji: false, languages: ["ko", "en"], signature: { en: "Hana team" }, disclosureText: {} };

let fake: ReturnType<typeof createFakeSupabase>;
/** 이번 달 쓴 값(회사 · Foldy 전체) — null 이면 읽기 실패. */
let spent: { org: number | null; platform: number | null };
const cost = (value: number | null) => (value === null ? { data: null, error: { code: "down" } } : { data: value, error: null });
const as = (role: keyof typeof CAPS, org = ORG, supportMode: unknown = null) => {
  mocks.session = { user: { id: USER, name: "Tester" }, organization: { id: org, name: "Org" }, capabilities: CAPS[role], supportMode };
};

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("GUEST_AI_FAKE", "1");
  mocks.afterJobs.length = 0;
  mocks.beds24 = true;
  mocks.log.mockReset();
  mocks.setPaused.mockReset();
  spent = { org: 0, platform: 0 };
  let jobs = 0;
  fake = createFakeSupabase(
    {
      organizations: [ORG, ORG_B].map((id) => ({ id, name: "Org", timezone: "Asia/Tokyo" })),
      organization_settings: [], profiles: [{ id: USER, name: "Tester" }], buildings: [], ai_org_settings: [], ai_consents: [], ai_auto_policies: [],
      ai_import_jobs: [], ai_runs: [], knowledge_items: [], knowledge_candidates: [], knowledge_topics_custom: [], knowledge_sources: [], guest_conversations: [], guest_messages: [],
      building_access_codes: [], guest_reply_assist_events: [], guest_reply_candidate_runs: [],
    },
    {
      ai_kb_search: (args, tables) => ({
        data: tables.knowledge_items.filter((row) => row.organization_id === args.p_organization_id && (args.p_topic_keys as string[]).includes(String(row.topic_key)))
          .map((row) => ({ item_id: row.id, scope: "org", topic_key: row.topic_key, audience: "booked", building_id: null, room_id: null, valid_from: null, valid_until: null, lang: "en", body: row.body })),
        error: null,
      }),
      ai_reference_search: () => ({ data: [], error: null }),
      mask_access_codes: (args) => ({ data: args.p_texts, error: null }),
      guest_reply_assist_cost_since_org: () => cost(spent.org),
      guest_reply_assist_cost_since: () => cost(spent.platform),
      ai_past_conversation_counts: () => ({ data: [{ conversations: 3, staff_replies: 5 }], error: null }),
      ai_run_reserve: (args, tables) => {
        const id = `run-${(jobs += 1)}`;
        tables.ai_runs.push({ id, organization_id: args.p_organization_id, kind: args.p_kind });
        return { data: id, error: null };
      },
    },
  );
  mocks.service = fake.client;
  as("admin");
});
afterEach(() => vi.unstubAllEnvs());

const sign = () => actions.signAiConsents(["overseas_processing", "past_conversation_use"]);
/** `ai_setup_finish` 흉내 — DB 는 동의 확인과 켜기를 한 트랜잭션으로 한다(진짜 거절 · 경합은 scripts/dev/ai-consent-revoke-role-sim.sql). */
const fakeFinish = async (name: string, args: Record<string, unknown>) => {
  if (name !== "ai_setup_finish") return { data: null, error: null };
  const row = fake.tables.ai_org_settings.find((item) => item.organization_id === args.p_organization_id)!;
  const changed = !row.enabled || !row.setup_completed_at;
  Object.assign(row, { enabled: true, setup_step: 6, setup_completed_at: row.setup_completed_at ?? new Date().toISOString() });
  return { data: changed, error: null };
};

async function finishSetup() {
  mocks.setPaused.mockImplementation(fakeFinish);

  await sign();
  await actions.setAiSetupStep(1, "saved");
  await actions.saveAiSetupProfile(PROFILE, null);
  await actions.setAiSetupStep(2, "saved");
  for (const step of [3, 4, 5] as const) await actions.setAiSetupStep(step, "skipped");
  return actions.finishAiSetup();
}

const forbidden = { ok: false, error: "forbidden" };
const range = { kind: "90d" } as const;
const CALLS: Record<string, { run: () => Promise<{ ok: boolean; error?: string }>; need: "view" | "reply" | "manage" }> = {
  getAiSetupState: { run: () => actions.getAiSetupState(), need: "view" },
  getPastConversationImport: { run: () => actions.getPastConversationImport(), need: "view" },
  getAiSettingsPage: { run: () => actions.getAiSettingsPage(), need: "view" },
  getAiTestQuestions: { run: () => actions.getAiTestQuestions(), need: "reply" },
  askAiTest: { run: () => actions.askAiTest({ buildingId: null, lang: "en", text: "hi" }), need: "reply" },
  pause: { run: () => actions.setAiPaused(true), need: "reply" },
  resume: { run: () => actions.setAiPaused(false), need: "manage" },
  signAiConsents: { run: sign, need: "manage" },
  revokeAiConsent: { run: () => actions.revokeAiConsent("past_conversation_use"), need: "manage" },
  saveAiSetupProfile: { run: () => actions.saveAiSetupProfile(PROFILE, null), need: "manage" },
  setAiSetupStep: { run: () => actions.setAiSetupStep(1, "saved"), need: "manage" },
  finishAiSetup: { run: () => actions.finishAiSetup(), need: "manage" },
  estimatePastConversations: { run: () => actions.estimatePastConversations(range), need: "manage" },
  startPastConversationImport: { run: () => actions.startPastConversationImport(range), need: "manage" },
  cancelPastConversationImport: { run: () => actions.cancelPastConversationImport(), need: "manage" },
};

describe("권한표", () => {
  it.each(Object.entries(CALLS))("%s", async (_name, { run, need }) => {
    mocks.setPaused.mockResolvedValue({ data: null, error: null });
    for (const role of ["staff", "client_viewer"] as const) {
      as(role);
      expect(await run()).toEqual(forbidden);
    }
    mocks.session = null;
    expect(await run()).toEqual(forbidden);
    as("manager");
    const manager = await run();
    if (need === "manage") expect(manager).toEqual(forbidden);
    else expect(manager.error).not.toBe("forbidden");
    as("admin");
    expect((await run()).error).not.toBe("forbidden");
    // 지원 보기(운영자)는 읽기만
    as("admin", ORG, { organizationId: ORG });
    const support = await run();
    if (need === "view") expect(support.ok).toBe(true);
    else expect(support).toEqual(forbidden);
  });
});

describe("상태 · 동의", () => {
  it("빈 회사는 기본값", async () => {
    mocks.beds24 = false;
    expect(await actions.getAiSetupState()).toMatchObject({
      ok: true,
      state: { enabled: false, paused: false, setupStep: 0, setupCompletedAt: null, hasBeds24: false, hasStoredConversations: false, draftWeeks: 4, pendingCandidates: 0, approvedItems: 0, accessInfoDaysBefore: 1, canManage: true, canTest: true, profile: { guestDisplayName: "", tone: "polite" }, consents: { overseas_processing: { signed: false, outdated: false } } },
    });
  });

  it("같은 판은 새 줄을 만들지 않고, 옛 판이면 다시 동의한다", async () => {
    fake.tables.ai_consents.push({ id: "old", organization_id: ORG, kind: "overseas_processing", text_version: "2020-01-01", signed_by: USER, signed_at: "2020-01-01T00:00:00Z", revoked_at: null });
    expect(await actions.getAiSetupState()).toMatchObject({ state: { consents: { overseas_processing: { signed: false, outdated: true } } } });
    const signed = await sign();
    expect(signed).toMatchObject({ ok: true, state: { consents: { overseas_processing: { signed: true, outdated: false, signedByName: "Tester" }, past_conversation_use: { signed: true } } } });
    await sign();
    expect(fake.tables.ai_consents).toHaveLength(3);
    expect(fake.tables.ai_consents.filter((row) => row.text_version === AI_CONSENT_VERSIONS.overseas_processing && row.kind === "overseas_processing")).toHaveLength(1);
    expect(mocks.log).toHaveBeenCalledTimes(2);
    expect(await actions.signAiConsents(["nope"] as never)).toEqual({ ok: false, error: "invalid" });
    expect(await actions.signAiConsents([])).toEqual({ ok: false, error: "invalid" });
  });

  it("두 회사가 서로의 동의 · 설정을 보지 못한다", async () => {
    await finishSetup();
    as("admin", ORG_B);
    expect(await actions.getAiSetupState()).toMatchObject({ state: { enabled: false, setupStep: 0, consents: { overseas_processing: { signed: false } }, profile: { guestDisplayName: "" } } });
    expect(await actions.askAiTest({ buildingId: null, lang: "en", text: "hi" })).toEqual({ ok: false, error: "consent_required" });
    expect(await actions.finishAiSetup()).toMatchObject({ ok: false, error: "consent_required" });
    expect(fake.tables.ai_org_settings.every((row) => row.organization_id === ORG)).toBe(true);
  });
});

describe("동의 거두기(51a §12-4)", () => {
  /** DB 함수 흉내 — 살아 있는 줄에 거둔 때 · 사람을 남기고, 거둘 게 없으면 changed=false. */
  const fakeRevoke = () =>
    mocks.setPaused.mockImplementation(async (name: string, args: Record<string, unknown>) => {
      if (name !== "ai_consent_revoke") return { data: null, error: null };
      const rows = fake.tables.ai_consents.filter((row) => row.organization_id === args.p_organization_id && row.kind === args.p_kind && !row.revoked_at);
      for (const row of rows) Object.assign(row, { revoked_at: "2026-12-17T00:20:00Z", revoked_by: USER });
      return { data: [{ changed: rows.length > 0, revoked_at: "2026-12-17T00:20:00Z", deleted_pairs: 0, deleted_candidates: 0 }], error: null };
    });

  it("세션 권한으로 DB 함수를 부르고, 누가 · 언제 거뒀는지 돌려준다. 다시 눌러도 기록은 한 번", async () => {
    await sign();
    mocks.log.mockReset();
    fakeRevoke();
    const first = await actions.revokeAiConsent("overseas_processing");
    expect(mocks.setPaused).toHaveBeenCalledWith("ai_consent_revoke", { p_organization_id: ORG, p_kind: "overseas_processing" });
    expect(first).toMatchObject({
      ok: true,
      state: { consents: { overseas_processing: { signed: false, withdrawn: true, revokedAt: "2026-12-17T00:20:00Z", revokedByName: "Tester" }, past_conversation_use: { signed: true, withdrawn: false } } },
    });
    expect(await actions.revokeAiConsent("overseas_processing")).toMatchObject({ ok: true });
    expect(mocks.log.mock.calls.map(([entry]) => entry.action)).toEqual(["guest_ai.consent_revoke"]);
    expect(fake.tables.ai_consents).toHaveLength(2);
  });

  it("다시 동의하면 새 줄이 생기고 거둔 줄은 남는다 — 스스로 다시 켜지 않는다", async () => {
    await sign();
    fakeRevoke();
    await actions.revokeAiConsent("overseas_processing");
    mocks.setPaused.mockClear();
    expect(await actions.signAiConsents(["overseas_processing"])).toMatchObject({ state: { consents: { overseas_processing: { signed: true, withdrawn: false } } } });
    expect(fake.tables.ai_consents).toHaveLength(3);
    expect(mocks.setPaused).not.toHaveBeenCalled();
  });

  it("자동 발송 동의 — 어드민이 서명 · 거두고, 세팅을 마치는 조건은 바뀌지 않는다", async () => {
    fakeRevoke();
    as("manager");
    expect(await actions.signAiConsents(["auto_send_terms"])).toEqual(forbidden);
    expect(await actions.revokeAiConsent("auto_send_terms")).toEqual(forbidden);
    as("admin");
    expect(await actions.signAiConsents(["auto_send_terms"])).toMatchObject({
      ok: true,
      state: { consents: { auto_send_terms: { signed: true, signedByName: "Tester", textVersion: "2026-12-25" }, overseas_processing: { signed: false } } },
    });
    expect(fake.tables.ai_consents).toEqual([expect.objectContaining({ organization_id: ORG, kind: "auto_send_terms", text_version: "2026-12-25", signed_by: USER })]);
    expect(await actions.finishAiSetup()).toMatchObject({ ok: false, error: "consent_required" });
    expect(await actions.revokeAiConsent("auto_send_terms")).toMatchObject({ ok: true, state: { consents: { auto_send_terms: { signed: false, withdrawn: true, revokedByName: "Tester" } } } });
    expect(mocks.setPaused).toHaveBeenCalledWith("ai_consent_revoke", { p_organization_id: ORG, p_kind: "auto_send_terms" });
    expect(mocks.log.mock.calls.map(([entry]) => entry.action)).toEqual(["guest_ai.consent_sign", "guest_ai.consent_revoke"]);
  });

  it("모르는 종류는 invalid, DB 가 거부하면 forbidden, 그 밖의 오류는 failed(기록 없음)", async () => {
    expect(await actions.revokeAiConsent("nope" as never)).toEqual({ ok: false, error: "invalid" });
    expect(mocks.setPaused).not.toHaveBeenCalled();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.setPaused.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect(await actions.revokeAiConsent("overseas_processing")).toEqual(forbidden);
    mocks.setPaused.mockResolvedValueOnce({ data: null, error: { code: "57014" } });
    expect(await actions.revokeAiConsent("overseas_processing")).toEqual({ ok: false, error: "failed" });
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it("거두기가 되돌리기와 겹쳐 DB 가 끊으면(40P01) 한 번만 다시 한다", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const deadlock = { data: null, error: { code: "40P01" } };
    mocks.setPaused.mockResolvedValueOnce(deadlock).mockResolvedValueOnce({ data: [{ changed: true }], error: null });
    expect(await actions.revokeAiConsent("past_conversation_use")).toMatchObject({ ok: true });
    expect(mocks.log).toHaveBeenCalledTimes(1);
    mocks.setPaused.mockClear();
    mocks.setPaused.mockResolvedValueOnce(deadlock).mockResolvedValueOnce(deadlock);
    expect(await actions.revokeAiConsent("past_conversation_use")).toEqual({ ok: false, error: "failed" });
    expect(mocks.setPaused).toHaveBeenCalledTimes(2);
  });

  it("해외 처리 동의를 거둔 채 다시 켜면 consent_required", async () => {
    mocks.setPaused.mockResolvedValue({ data: null, error: { code: "55000" } });
    expect(await actions.setAiPaused(false)).toMatchObject({ ok: false, error: "consent_required", state: { consents: { overseas_processing: { signed: false } } } });
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it("다시 켜기는 살아 있는 해외 처리 동의가 있어야 — 기록 없음 · 읽기 실패는 DB 를 부르지 않는다, 옛 판 동의는 된다, 멈추기는 동의와 상관없다", async () => {
    mocks.setPaused.mockResolvedValue({ data: null, error: null });
    fake.tables.ai_org_settings.push({ organization_id: ORG, enabled: true, paused_at: "2026-12-20T00:00:00Z", setup_step: 6, setup_completed_at: "2026-12-01T00:00:00Z" });
    expect(await actions.setAiPaused(false)).toMatchObject({ ok: false, error: "consent_required", state: { consents: { overseas_processing: { signed: false, withdrawn: false } } } });
    expect(mocks.setPaused).not.toHaveBeenCalled();
    expect((await actions.setAiPaused(true)).ok).toBe(true);
    mocks.setPaused.mockClear();

    // 다른 회사의 동의는 세지 않는다.
    const line = { id: "c-old", organization_id: ORG_B, kind: "overseas_processing", text_version: "2020-01-01", consented_by: USER, consented_at: "2026-12-01T00:00:00Z", revoked_at: null, revoked_by: null };
    fake.tables.ai_consents.push(line);
    expect(await actions.setAiPaused(false)).toMatchObject({ ok: false, error: "consent_required" });
    expect(mocks.setPaused).not.toHaveBeenCalled();

    line.organization_id = ORG;
    expect((await actions.setAiPaused(false)).ok).toBe(true);
    expect(mocks.setPaused).toHaveBeenCalledWith("ai_org_set_paused", { p_organization_id: ORG, p_paused: false });
    mocks.setPaused.mockClear();

    const real = fake.client;
    const bad = { select: () => bad, eq: async () => ({ data: null, error: { code: "57014" } }) };
    mocks.service = { ...real, from: (table: string) => (table === "ai_consents" ? bad : real.from(table)) } as never;
    expect(await actions.setAiPaused(false)).toEqual({ ok: false, error: "failed" });
    expect(mocks.setPaused).not.toHaveBeenCalled();
  });

  it("세팅을 마친 회사는 지난 대화 동의 없이도 단계를 저장한다 — 처음 세팅은 둘 다", async () => {
    await finishSetup();
    fakeRevoke();
    await actions.revokeAiConsent("past_conversation_use");
    expect(await actions.setAiSetupStep(2, "saved")).toMatchObject({ ok: true });
    await actions.revokeAiConsent("overseas_processing");
    expect(await actions.setAiSetupStep(2, "saved")).toEqual({ ok: false, error: "consent_required" });
    as("admin", ORG_B);
    await actions.signAiConsents(["overseas_processing"]);
    expect(await actions.setAiSetupStep(1, "saved")).toEqual({ ok: false, error: "consent_required" });
  });

  it("세팅을 끝내는 순간 동의를 거두면 켜진 채로 남지 않는다", async () => {
    await sign();
    await actions.setAiSetupStep(1, "saved");
    await actions.saveAiSetupProfile(PROFILE, null);
    await actions.setAiSetupStep(2, "saved");
    for (const step of [3, 4, 5] as const) await actions.setAiSetupStep(step, "skipped");
    // 앱의 검사를 지난 뒤 다른 어드민의 거두기가 끝난 경우 — DB 함수가 거절하고, 화면이 바로 고쳐 그릴 새 상태를 같이 준다.
    mocks.setPaused.mockImplementation(async (name: string) => {
      expect(name).toBe("ai_setup_finish");
      Object.assign(fake.tables.ai_consents[0], { revoked_at: "2026-12-17T00:20:00Z" });
      return { data: null, error: { code: "55000" } };
    });
    const before = fake.writes.length;
    expect(await actions.finishAiSetup()).toMatchObject({ ok: false, error: "consent_required", state: { enabled: false, consents: { overseas_processing: { signed: false, withdrawn: true } } } });
    expect(fake.writes.slice(before).filter((write) => write.table === "ai_org_settings")).toHaveLength(0);
  });
});

describe("화면이 그릴 값", () => {
  const read = async () => {
    const result = await actions.getAiSetupState();
    if (!result.ok) throw new Error(result.error);
    return result.state;
  };

  it("초안 기간 — 대화 없이 마친 회사는 나중에 대화가 생겨도 4주, 마치기 전부터 있던 회사는 2주", async () => {
    await finishSetup();
    fake.tables.ai_org_settings[0].setup_completed_at = "2026-12-10T00:00:00+00:00";
    fake.tables.guest_conversations.push({ id: "new", organization_id: ORG, created_at: "2026-12-11T00:00:00+00:00" });
    expect(await read()).toMatchObject({ hasStoredConversations: true, draftWeeks: 4 });
    fake.tables.guest_conversations.push({ id: "old", organization_id: ORG, created_at: "2026-12-09T00:00:00+00:00" });
    expect((await read()).draftWeeks).toBe(2);
  });

  it("초안 기간 — 아직 안 끝냈으면 지금 대화가 있는지만 본다", async () => {
    fake.tables.guest_conversations.push({ id: "c", organization_id: ORG, created_at: "2026-12-11T00:00:00+00:00" });
    expect((await read()).draftWeeks).toBe(2);
  });

  const none = { 3: false, 4: false, 5: false };
  it("건너뛴 단계는 비어 있음, 실제 데이터가 생기면 채워짐", async () => {
    await finishSetup();
    expect((await read()).stepHasData).toEqual(none);
    fake.tables.ai_import_jobs.push({ id: "j3", organization_id: ORG, kind: "beds24_import", status: "done" });
    expect((await read()).stepHasData).toEqual({ ...none, 3: true });
    fake.tables.ai_import_jobs[0].status = "failed";
    fake.tables.knowledge_sources.push({ id: "s", organization_id: ORG, status: "active" });
    expect((await read()).stepHasData).toEqual({ ...none, 3: true });
    fake.tables.knowledge_items.push({ id: "k", organization_id: ORG, scope: "building", topic_key: "parking", status: "approved" });
    fake.tables.ai_import_jobs.push({ id: "j5", organization_id: ORG, kind: "past_conversations", status: "done" });
    expect((await read()).stepHasData).toEqual({ 3: true, 4: true, 5: true });
  });

  it.each(["beds24_unavailable", "mask_unavailable"])("Beds24 를 못 읽고 끝난 실행(%s)은 채워짐이 아니다", async (errorCode) => {
    fake.tables.ai_import_jobs.push({ id: "bad", organization_id: ORG, kind: "beds24_import", status: "done", error_code: errorCode });
    expect((await read()).stepHasData[3]).toBe(false);
    fake.tables.ai_import_jobs.push({ id: "good", organization_id: ORG, kind: "beds24_import", status: "done", error_code: null });
    expect((await read()).stepHasData[3]).toBe(true);
  });

  it("못 끝낸 실행 · 못 읽은 자료 · 회사 공통이나 다른 주제 답 · 다른 회사 것은 세지 않는다", async () => {
    fake.tables.ai_import_jobs.push(
      { id: "a", organization_id: ORG, kind: "reference_refresh", status: "done" },
      { id: "b", organization_id: ORG, kind: "past_conversations", status: "cancelled" },
      { id: "c", organization_id: ORG_B, kind: "past_conversations", status: "done" },
      { id: "d", organization_id: ORG_B, kind: "beds24_import", status: "done" },
    );
    fake.tables.knowledge_sources.push({ id: "s", organization_id: ORG, status: "failed" }, { id: "t", organization_id: ORG_B, status: "active" });
    fake.tables.knowledge_items.push(
      { id: "1", organization_id: ORG, scope: "org", topic_key: "parking", status: "approved" },
      { id: "2", organization_id: ORG, scope: "building", topic_key: "elevator", status: "approved" },
      { id: "3", organization_id: ORG, scope: "building", topic_key: "parking", status: "draft" },
      { id: "4", organization_id: ORG_B, scope: "building", topic_key: "parking", status: "approved" },
    );
    expect((await read()).stepHasData).toEqual(none);
  });
});

describe("capBlocked — 예약과 같은 한도 규칙", () => {
  const CAP = 1_000_000;
  const DRAFT = GUEST_AI_CONFIG.draftReserveMicroUsd;
  const read = async (orgCap: number | null, org: number | null, platform: number | null) => {
    vi.stubEnv("GUEST_AI_MONTHLY_CAP_USD", "10");
    fake.tables.organization_settings.push({ organization_id: ORG, guest_ai_monthly_cap_micro_usd: orgCap });
    spent = { org, platform };
    const result = await actions.getAiSetupState();
    if (!result.ok) throw new Error(result.error);
    return result.state;
  };

  it.each([
    ["쓸 수 있음", CAP, 0, 0, null],
    ["회사 한도 0", 0, 0, 0, "zero"],
    ["회사 한도 0 이면 전체도 찼어도 zero", 0, 0, 10 * CAP, "zero"],
    ["초안 한 건이 딱 들어감", CAP, CAP - DRAFT, CAP - DRAFT, null],
    ["초안 한 건이 1 모자람(회사)", CAP, CAP - DRAFT + 1, CAP - DRAFT + 1, "reached"],
    ["회사는 남았는데 Foldy 전체가 참", CAP, 0, 10 * CAP - DRAFT + 1, "reached"],
    ["회사 칸이 없으면 Foldy 기본 한도", null, 10 * CAP, 10 * CAP, "reached"],
    ["회사 합계 읽기 실패", CAP, null, 0, null],
    ["전체 합계 읽기 실패", CAP, 0, null, null],
  ] as const)("%s", async (_name, orgCap, org, platform, expected) => {
    expect((await read(orgCap, org, platform)).capBlocked).toBe(expected);
  });

  it("읽기만 한다 — 실행 줄이 없고 쓴 값은 화면으로 나가지 않는다", async () => {
    const state = await read(CAP, 123_457, 9_987_653);
    expect(state.capBlocked).toBe("reached");
    expect(JSON.stringify(state)).not.toMatch(/123457|9987653/);
    expect(fake.tables.ai_runs).toEqual([]);
    expect(fake.tables.guest_reply_assist_events).toEqual([]);
  });
});

describe("설정 › AI 화면 값(51a §12-1)", () => {
  const THIS_MONTH = new Date().toISOString();
  it("빈 회사 — 횟수 0 · 한도 있으면 0%, 돈은 나가지 않는다", async () => {
    vi.stubEnv("GUEST_AI_MONTHLY_CAP_USD", "10");
    spent = { org: 0, platform: 0 };
    const page = await actions.getAiSettingsPage();
    if (!page.ok) throw new Error(page.error);
    expect(page.usage).toEqual({ percent: 0, counts: { drafts: 0, kbCandidates: 0, testChats: 0, autoReplies: 0, yuraChats: 0, yuraMemories: 0 } });
    expect(page.state.pausedAt).toBeNull();
  });

  it("이 회사 · 이번 달 것만 센다 — 다른 회사 · 시험셋 · 다른 종류는 빼고, 쓴 금액은 퍼센트로만", async () => {
    vi.stubEnv("GUEST_AI_MONTHLY_CAP_USD", "10");
    fake.tables.organization_settings.push({ organization_id: ORG, guest_ai_monthly_cap_micro_usd: 4_000_000 });
    spent = { org: 1_234_567, platform: 1_234_567 };
    const ev = (organization_id: string, kind: string) => ({ id: crypto.randomUUID(), organization_id, kind, created_at: THIS_MONTH });
    fake.tables.guest_reply_assist_events.push(ev(ORG, "draft"), ev(ORG, "direct"), ev(ORG, "translate"), ev(ORG_B, "draft"));
    fake.tables.guest_reply_assist_events.push({ ...ev(ORG, "draft"), created_at: "2000-01-15T00:00:00Z" });
    fake.tables.guest_reply_candidate_runs.push({ id: "c1", organization_id: ORG, started_at: THIS_MONTH }, { id: "c2", organization_id: ORG_B, started_at: THIS_MONTH });
    fake.tables.ai_runs.push(
      { id: "r1", organization_id: ORG, kind: "kb_extract", eval_set_id: null, created_at: THIS_MONTH },
      { id: "r2", organization_id: ORG, kind: "test_chat", eval_set_id: null, created_at: THIS_MONTH },
      { id: "r3", organization_id: ORG, kind: "test_chat", eval_set_id: "set-1", created_at: THIS_MONTH },
      { id: "r4", organization_id: ORG_B, kind: "test_chat", eval_set_id: null, created_at: THIS_MONTH },
      { id: "a1", organization_id: ORG, kind: "auto_send", eval_set_id: null, created_at: THIS_MONTH },
      { id: "a2", organization_id: ORG_B, kind: "auto_send", eval_set_id: null, created_at: THIS_MONTH },
      // 「유라에게 묻기」(51b Y2) — 질문과 기억 요약은 저마다 한 줄로 센다(시험 채팅 · 지식베이스에 섞이지 않는다).
      { id: "y1", organization_id: ORG, kind: "yura_chat", eval_set_id: null, created_at: THIS_MONTH },
      { id: "y2", organization_id: ORG, kind: "yura_chat", eval_set_id: null, created_at: THIS_MONTH },
      { id: "y3", organization_id: ORG, kind: "yura_memory", eval_set_id: null, created_at: THIS_MONTH },
      { id: "y4", organization_id: ORG_B, kind: "yura_chat", eval_set_id: null, created_at: THIS_MONTH },
      { id: "y5", organization_id: ORG, kind: "yura_chat", eval_set_id: null, created_at: "2000-01-15T00:00:00Z" },
    );
    const page = await actions.getAiSettingsPage();
    if (!page.ok) throw new Error(page.error);
    expect(page.usage.counts).toEqual({ drafts: 2, kbCandidates: 2, testChats: 1, autoReplies: 1, yuraChats: 2, yuraMemories: 1 });
    expect(page.usage.percent).toBe(30); // 30.86% — 내림(다 차기 전에 100%로 보이지 않게)
    expect(JSON.stringify(page)).not.toMatch(/1234567|4000000/);
  });

  it("횟수를 못 읽으면 그 칸만 비우고 화면은 열린다", async () => {
    const real = fake.client;
    const broken = { error: { code: "down" }, count: null, data: null };
    const failing = { select: () => ({ eq: () => ({ gte: () => ({ lt: async () => broken }) }) }) };
    mocks.service = { ...real, rpc: real.rpc.bind(real), from: (table: string) => (table === "guest_reply_candidate_runs" ? failing : real.from(table)) };
    const page = await actions.getAiSettingsPage();
    expect(page.ok).toBe(true);
    if (page.ok) expect(page.usage.counts).toBeNull();
  });
});

describe("말투 · 서명 저장이 겹칠 때", () => {
  const stale = { ok: false, error: "stale" };
  const savedAt = async () => {
    const result = await actions.getAiSetupState();
    if (!result.ok) throw new Error(result.error);
    return result.state.profileSavedAt;
  };

  it("처음 저장 — 줄이 없던 회사도 null 로 저장되고 저장한 때를 돌려준다", async () => {
    expect(await savedAt()).toBeNull();
    const first = await actions.saveAiSetupProfile(PROFILE, null);
    expect(first).toMatchObject({ ok: true, state: { profile: { guestDisplayName: "Hana Stay" }, profileSavedAt: expect.any(String) } });
    expect(fake.tables.ai_org_settings).toHaveLength(1);
  });

  it("둘이 처음 저장하면 뒤 사람은 stale, 앞 사람 값이 남고 기록도 한 번", async () => {
    await actions.saveAiSetupProfile(PROFILE, null);
    expect(await actions.saveAiSetupProfile({ ...PROFILE, guestDisplayName: "Later" }, null)).toEqual(stale);
    expect(fake.tables.ai_org_settings[0].guest_display_name).toBe("Hana Stay");
    expect(mocks.log).toHaveBeenCalledTimes(1);
  });

  it("같은 화면을 읽은 두 사람 — 뒤 사람은 stale. DB 가 준 마이크로초 시각을 그대로 견준다", async () => {
    await actions.saveAiSetupProfile(PROFILE, null);
    const exact = "2026-12-10T01:02:03.123456+00:00";
    fake.tables.ai_org_settings[0].profile_saved_at = exact;
    expect(await savedAt()).toBe(exact);
    expect(await actions.saveAiSetupProfile(PROFILE, "2026-12-10T01:02:03.123Z")).toEqual(stale);
    expect((await actions.saveAiSetupProfile({ ...PROFILE, guestDisplayName: "First" }, exact)).ok).toBe(true);
    expect(await actions.saveAiSetupProfile({ ...PROFILE, guestDisplayName: "Second" }, exact)).toEqual(stale);
    expect(fake.tables.ai_org_settings[0].guest_display_name).toBe("First");
  });

  it("같은 사람이 돌려받은 시각으로 연달아 저장하면 둘 다 된다", async () => {
    const first = await actions.saveAiSetupProfile(PROFILE, null);
    if (!first.ok) throw new Error(first.error);
    expect(await actions.saveAiSetupProfile({ ...PROFILE, guestDisplayName: "Again" }, first.state.profileSavedAt)).toMatchObject({ ok: true, state: { profile: { guestDisplayName: "Again" } } });
  });

  it("견줄 시각이 없거나 시각이 아니면 invalid, 다른 회사 줄은 건드리지 않는다", async () => {
    for (const bad of [undefined, "", "yesterday", 3]) expect(await actions.saveAiSetupProfile(PROFILE, bad as never)).toEqual({ ok: false, error: "invalid" });
    const at = "2026-12-10T01:02:03.123456+00:00";
    fake.tables.ai_org_settings.push(...[ORG, ORG_B].map((organization_id) => ({ organization_id, guest_display_name: "Old", profile_saved_at: at })));
    expect((await actions.saveAiSetupProfile(PROFILE, at)).ok).toBe(true);
    expect(fake.tables.ai_org_settings.find((row) => row.organization_id === ORG_B)).toMatchObject({ guest_display_name: "Old", profile_saved_at: at });
  });
});

describe("단계 · 끝내기", () => {
  it("이미 AI 를 쓰던 회사(6단계 · 말투 저장 없음)는 동의 뒤 3~5단계를 저장 · 건너뛸 수 있다", async () => {
    fake.tables.ai_org_settings.push({ organization_id: ORG, enabled: true, setup_step: 6, setup_completed_at: "2026-12-01T00:00:00+00:00", profile_saved_at: null });
    expect(await actions.setAiSetupStep(3, "saved")).toEqual({ ok: false, error: "consent_required" });
    await sign();
    for (const step of [3, 4, 5] as const) for (const outcome of ["saved", "skipped"] as const) expect(await actions.setAiSetupStep(step, outcome)).toMatchObject({ ok: true, state: { setupStep: 6, enabled: true } });
    expect(await actions.finishAiSetup()).toEqual({ ok: false, error: "invalid" });
  });

  it("동의 없이 못 넘기고, 1 · 2 는 건너뛸 수 없고, 단계는 줄지 않는다", async () => {
    expect(await actions.setAiSetupStep(1, "saved")).toEqual({ ok: false, error: "consent_required" });
    await sign();
    expect(await actions.setAiSetupStep(1, "skipped")).toEqual({ ok: false, error: "invalid" });
    expect(await actions.setAiSetupStep(1, "saved")).toMatchObject({ ok: true, state: { setupStep: 1 } });
    expect(await actions.setAiSetupStep(2, "saved")).toEqual({ ok: false, error: "invalid" });
    await actions.saveAiSetupProfile(PROFILE, null);
    await actions.setAiSetupStep(2, "saved");
    await actions.setAiSetupStep(3, "skipped");
    expect(await actions.setAiSetupStep(1, "saved")).toMatchObject({ ok: true, state: { setupStep: 3, enabled: false } });
    expect(await actions.setAiSetupStep(5, "saved")).toEqual({ ok: false, error: "invalid" });
  });

  it("끝내면 켜지고 자동 정책은 그대로, 다시 끝내도 처음 시각을 지킨다", async () => {
    fake.tables.ai_auto_policies.push({ organization_id: ORG, topic_key: "parking", mode: "draft" });
    expect(await finishSetup()).toMatchObject({ ok: true, state: { enabled: true, setupStep: 6, paused: false, profile: { guestDisplayName: "Hana Stay", tone: "friendly" } } });
    const first = fake.tables.ai_org_settings[0].setup_completed_at;
    expect(first).toBeTruthy();
    fake.tables.ai_org_settings[0].setup_completed_at = "2026-01-01T00:00:00Z";
    await actions.finishAiSetup();
    expect(fake.tables.ai_org_settings[0].setup_completed_at).toBe("2026-01-01T00:00:00Z");
    expect(fake.tables.ai_auto_policies).toEqual([{ organization_id: ORG, topic_key: "parking", mode: "draft" }]);
    expect(await actions.saveAiSetupProfile({ ...PROFILE, tone: "rude" } as never, null)).toEqual({ ok: false, error: "invalid" });
  });

  it("켜기는 세션 권한의 DB 함수 하나로만 한다 — 거부 코드는 화면 오류로, 기록은 바뀐 때만", async () => {
    await finishSetup();
    expect(mocks.setPaused).toHaveBeenCalledWith("ai_setup_finish", { p_organization_id: ORG });
    expect(mocks.log.mock.calls.filter(([entry]) => entry.action === "guest_ai.setup_finish")).toHaveLength(1);
    await actions.finishAiSetup();
    expect(mocks.log.mock.calls.filter(([entry]) => entry.action === "guest_ai.setup_finish")).toHaveLength(1);
    mocks.setPaused.mockResolvedValueOnce({ data: null, error: { code: "42501" } });
    expect(await actions.finishAiSetup()).toEqual(forbidden);
    mocks.setPaused.mockResolvedValueOnce({ data: null, error: { code: "22023" } });
    expect(await actions.finishAiSetup()).toEqual({ ok: false, error: "invalid" });
  });

  it("멈추기는 세션 권한으로 도는 RPC 를 부르고, 거부 코드는 forbidden", async () => {
    mocks.setPaused.mockResolvedValue({ data: null, error: null });
    expect((await actions.setAiPaused(true)).ok).toBe(true);
    expect(mocks.setPaused).toHaveBeenCalledWith("ai_org_set_paused", { p_organization_id: ORG, p_paused: true });
    mocks.setPaused.mockResolvedValue({ data: null, error: { code: "42501" } });
    await sign();
    expect(await actions.setAiPaused(false)).toEqual(forbidden);
    expect(await actions.setAiPaused("no" as never)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("지난 대화 · 시험 채팅", () => {
  it("동의 없으면 consent_required, 앞날 · 뒤집힌 기간은 invalid, 예상은 값만 센다", async () => {
    expect(await actions.startPastConversationImport(range)).toEqual({ ok: false, error: "consent_required" });
    expect(await actions.estimatePastConversations(range)).toEqual({ ok: false, error: "consent_required" });
    await sign();
    expect(await actions.estimatePastConversations({ kind: "custom", from: "2026-02-02", to: "2026-02-01" })).toEqual({ ok: false, error: "invalid" });
    expect(await actions.estimatePastConversations(range)).toMatchObject({ ok: true, estimate: { conversations: 3, staffReplies: 5 } });
    expect(fake.tables.ai_import_jobs).toHaveLength(0);
  });

  it("한 달 한도가 0 이면 예상 · 시작 · 시험 채팅 모두 cap_zero, 실행 줄도 안 생긴다", async () => {
    fake.tables.organization_settings.push({ organization_id: ORG, guest_ai_monthly_cap_micro_usd: 0 });
    await sign();
    const capZero = { ok: false, error: "cap_zero" };
    expect(await actions.estimatePastConversations(range)).toEqual(capZero);
    expect(await actions.startPastConversationImport(range)).toEqual(capZero);
    expect(await actions.askAiTest({ buildingId: null, lang: "en", text: "Is there a parking space?" })).toEqual(capZero);
    expect(fake.tables.ai_import_jobs).toHaveLength(0);
    expect(fake.tables.ai_runs).toHaveLength(0);
    expect(mocks.afterJobs).toHaveLength(0);
  });

  it("시작하면 응답 뒤에 돌고, 두 번째는 busy, 취소하면 cancelled", async () => {
    await sign();
    expect(await actions.startPastConversationImport(range)).toMatchObject({ ok: true, job: { candidates: 0 } });
    expect(mocks.afterJobs).toHaveLength(1);
    expect(await actions.startPastConversationImport(range)).toEqual({ ok: false, error: "busy" });
    expect(await actions.cancelPastConversationImport()).toMatchObject({ ok: true, job: { status: "cancelled" } });
    as("admin", ORG_B);
    expect(await actions.getPastConversationImport()).toEqual({ ok: true, job: null });
    expect(await actions.cancelPastConversationImport()).toEqual({ ok: false, error: "not_found" });
  });

  it("빈 회사도 지식 하나 · 동의만 있으면 끝내기 전에 첫 시험 답까지 간다", async () => {
    expect(await actions.askAiTest({ buildingId: null, lang: "en", text: "Is there a parking space?" })).toEqual({ ok: false, error: "consent_required" });
    await actions.signAiConsents(["overseas_processing"]);
    expect(await actions.getAiTestQuestions()).toMatchObject({ ok: true, questions: { length: 10 } });
    fake.tables.knowledge_items.push({ id: "k1", organization_id: ORG, topic_key: "parking", scope: "org", building_id: null, status: "approved", audience: "booked", body: "There is a coin parking next door." });
    expect(await actions.askAiTest({ buildingId: null, lang: "en", text: "Is there a parking space?" })).toMatchObject({ ok: true, answer: { action: "draft", topicKey: "parking", body: "There is a coin parking next door." } });
  });
});
