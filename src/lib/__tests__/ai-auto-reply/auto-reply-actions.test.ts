import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

const mocks = vi.hoisted(() => ({ session: null as unknown, service: null as unknown, log: vi.fn() }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/session", () => ({ getCurrentAppSession: async () => mocks.session, hasOrganizationContext: (session: { organization?: unknown } | null) => Boolean(session?.organization) }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => mocks.service }));
vi.mock("@/lib/activity-log", () => ({ logActivityAfterResponse: mocks.log }));
// 건물 카탈로그는 가짜 표에서 — 그 회사의 활성 건물만(진짜도 조직 조건으로 읽는다).
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: async (organizationId: string) => ({
    list: fake.tables.buildings
      .filter((row) => row.organization_id === organizationId && row.status === "active")
      .map((row) => ({ id: row.id, canonicalName: row.canonical_name, names: { ko: row.name_ko ?? null, ja: row.name_ja ?? null, en: row.name_en ?? null } })),
  }),
}));

import * as actions from "@/actions/ai-auto-reply";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import type { AutoReplyBuildingInput, AutoReplyConditions, AutoReplyView } from "@/lib/ai/auto-reply-types";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const USER = "ad7a7c13-3c6f-4e2c-833c-2e4e3af5b4c9";
const B1 = "aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1";
const B2 = "aaaaaaa2-aaaa-4aaa-8aaa-aaaaaaaaaaa2";
const B_OLD = "aaaaaaa3-aaaa-4aaa-8aaa-aaaaaaaaaaa3";
const B_OTHER = "bbbbbbb1-bbbb-4bbb-8bbb-bbbbbbbbbbb1";
const CAPS = {
  admin: ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"],
  manager: ["guest_messages.view", "guest_messages.reply"],
  viewer: ["guest_messages.view"],
  staff: [] as string[],
};
type Row = Record<string, unknown>;

let fake: ReturnType<typeof createFakeSupabase>;
const as = (role: keyof typeof CAPS, org: string | null = ORG, supportMode: unknown = null, lang = "ko") => {
  mocks.session = { user: { id: USER, name: "Tester", preferredLanguage: lang }, organization: org ? { id: org, name: "Org" } : null, capabilities: CAPS[role], supportMode };
};

const settingsOf = (org: string) => fake.tables.ai_org_settings.find((row) => row.organization_id === org);
const aiOnIn = (tables: Record<string, Row[]>, org: unknown) => {
  const row = tables.ai_org_settings.find((item) => item.organization_id === org);
  const consent = tables.ai_consents.some((item) => item.organization_id === org && item.kind === "overseas_processing" && !item.revoked_at);
  return row && row.enabled === true && !row.paused_at && consent ? row : null;
};

/**
 * DB 함수 흉내 — 판정 차례는 마이그레이션 202702080101 과 같다. 진짜 함수(잠금 · 권한 · 제약)는
 * scripts/dev/ai-auto-reply-role-sim.sql 이 로컬 DB 에서 확인한다.
 */
const rpc: Parameters<typeof createFakeSupabase>[1] = {
  ai_auto_quality: (args, tables) => {
    const groups = new Map<string, { topic_key: string; samples: number; same_count: number; reask_count: number }>();
    for (const row of tables.ai_auto_samples) {
      if (row.organization_id !== args.p_organization_id || String(row.compared_at) < String(args.p_since)) continue;
      const group = groups.get(String(row.topic_key)) ?? { topic_key: String(row.topic_key), samples: 0, same_count: 0, reask_count: 0 };
      group.samples += 1;
      if (row.verdict === "same") group.same_count += 1;
      if (row.reasked) group.reask_count += 1;
      groups.set(group.topic_key, group);
    }
    return { data: [...groups.values()], error: null };
  },
  ai_auto_topic_answers: (args, tables) => {
    const groups = new Map<string, { topic_key: string; org_wide: boolean; building_ids: string[] }>();
    for (const row of tables.knowledge_items) {
      if (row.organization_id !== args.p_organization_id || row.status !== "approved" || row.audience === "staff_only") continue;
      const group = groups.get(String(row.topic_key)) ?? { topic_key: String(row.topic_key), org_wide: false, building_ids: [] };
      if (row.scope === "org") group.org_wide = true;
      if (row.building_id) group.building_ids.push(String(row.building_id));
      groups.set(group.topic_key, group);
    }
    return { data: [...groups.values()], error: null };
  },
  ai_auto_start: (args, tables) => {
    const row = aiOnIn(tables, args.p_organization_id);
    if (!row) return { data: "ai_off", error: null };
    if (row.auto_started_at) return { data: "already", error: null };
    Object.assign(row, { auto_started_at: args.p_now, auto_started_by: args.p_actor, schedule: args.p_schedule, auto_wait_minutes: args.p_wait_minutes });
    for (const building of tables.buildings) {
      if (building.organization_id !== args.p_organization_id || building.status !== "active") continue;
      if (tables.ai_auto_building_settings.some((item) => item.organization_id === args.p_organization_id && item.building_id === building.id)) continue;
      tables.ai_auto_building_settings.push({ organization_id: args.p_organization_id, building_id: building.id, enabled: true, excluded_topics: [], schedule: null, wait_minutes: null, channels: null, stages: null });
    }
    return { data: "ok", error: null };
  },
  ai_auto_set_topic_mode: (args, tables) => {
    const org = args.p_organization_id;
    const key = args.p_topic_key;
    if (args.p_mode === "confirm" || args.p_mode === "auto") {
      const row = aiOnIn(tables, org);
      if (!row) return { data: "ai_off", error: null };
      if (!row.auto_started_at) return { data: "not_started", error: null };
      if (tables.knowledge_topics_custom.some((item) => item.organization_id === org && item.key === key && item.never_auto)) return { data: "not_ready", error: null };
      if (args.p_mode === "auto") {
        if (!tables.knowledge_items.some((item) => item.organization_id === org && item.topic_key === key && item.status === "approved" && item.audience !== "staff_only")) return { data: "not_ready", error: null };
        const since = new Date(Date.parse(String(args.p_now)) - Number(args.p_quality_days) * 86_400_000).toISOString();
        const mine = tables.ai_auto_samples.filter((item) => item.organization_id === org && item.topic_key === key && String(item.compared_at) >= since);
        const same = mine.filter((item) => item.verdict === "same").length;
        const reask = mine.filter((item) => item.reasked).length;
        const minSamples = Number(row.auto_min_samples ?? 30);
        const minMatch = Number(row.auto_min_match_pct ?? 85);
        const maxReask = Number(row.auto_max_reask_pct ?? 10);
        if (mine.length < minSamples || same * 100 < minMatch * mine.length || reask * 100 > maxReask * mine.length) return { data: "not_ready", error: null };
        if (!tables.ai_consents.some((item) => item.organization_id === org && item.kind === "auto_send_terms" && !item.revoked_at)) return { data: "consent_required", error: null };
      }
    }
    const existing = tables.ai_auto_policies.find((item) => item.organization_id === org && item.topic_key === key && !item.building_id && !item.channel);
    if (existing) Object.assign(existing, { mode: args.p_mode, auto_stopped_at: null, auto_stopped_reason: null });
    else tables.ai_auto_policies.push({ organization_id: org, topic_key: key, building_id: null, channel: null, mode: args.p_mode });
    return { data: "ok", error: null };
  },
  ai_auto_set_staff_only: (args, tables) => {
    const org = args.p_organization_id;
    const existing = tables.knowledge_topics_custom.find((item) => item.organization_id === org && item.key === args.p_topic_key);
    if (args.p_staff_only) {
      if (existing) existing.never_auto = true;
      else tables.knowledge_topics_custom.push({ organization_id: org, key: args.p_topic_key, name: args.p_name, never_auto: true, created_at: "2026-12-01T00:00:00Z" });
      for (const policy of tables.ai_auto_policies) {
        if (policy.organization_id === org && policy.topic_key === args.p_topic_key && (policy.mode === "confirm" || policy.mode === "auto")) policy.mode = "draft";
      }
    } else if (existing) existing.never_auto = false;
    return { data: "ok", error: null };
  },
};

const building = (id: string, org: string, name: string, status = "active"): Row => ({ id, organization_id: org, canonical_name: name, name_ko: name, name_ja: `${name}-ja`, name_en: `${name}-en`, status });
const consent = (org: string, revoked: string | null = null): Row => ({
  id: `consent-${org}`, organization_id: org, kind: "overseas_processing", text_version: AI_CONSENT_VERSIONS.overseas_processing, signed_at: "2026-12-01T00:00:00Z", signed_by: USER, revoked_at: revoked, revoked_by: null,
});
const autoConsent = (org: string, more: Row = {}): Row => ({ ...consent(org), id: `auto-${org}`, kind: "auto_send_terms", text_version: AI_CONSENT_VERSIONS.auto_send_terms, ...more });
const settings = (org: string, more: Row = {}): Row => ({
  organization_id: org, enabled: true, paused_at: null, disclosure_text: null, schedule: {}, auto_started_at: null, auto_paused_at: null, auto_wait_minutes: 15,
  auto_channels: ["airbnb", "booking"], auto_stages: ["before_checkin", "staying"], auto_handoff_words: [], auto_min_samples: 30, auto_min_match_pct: 85, auto_max_reask_pct: 10, ...more,
});
const answer = (org: string, topic: string, more: Row = {}): Row => ({ id: `kb-${org}-${topic}-${Math.random()}`, organization_id: org, topic_key: topic, status: "approved", audience: "booked", scope: "org", building_id: null, ...more });
/** 최근 비교 결과 n 줄(같음 same 줄 · 다시 물음 reask 줄). */
function addSamples(org: string, topic: string, n: number, same: number, reask: number, daysAgo = 1) {
  const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
  for (let i = 0; i < n; i += 1) {
    fake.tables.ai_auto_samples.push({ organization_id: org, topic_key: topic, verdict: i < same ? "same" : "different", reasked: i < reask, compared_at: at });
  }
}

beforeEach(() => {
  mocks.log.mockReset();
  fake = createFakeSupabase(
    {
      organizations: [
        { id: ORG, name: "Org", timezone: "Asia/Tokyo" },
        { id: ORG_B, name: "Org B", timezone: "America/New_York" },
      ],
      buildings: [building(B1, ORG, "하나"), building(B2, ORG, "두리"), building(B_OLD, ORG, "보관", "archived"), building(B_OTHER, ORG_B, "Other")],
      ai_org_settings: [settings(ORG), settings(ORG_B)],
      ai_consents: [consent(ORG), consent(ORG_B), autoConsent(ORG)],
      ai_auto_policies: [],
      ai_auto_building_settings: [],
      ai_auto_samples: [],
      ai_handoffs: [],
      knowledge_items: [],
      knowledge_topics_custom: [],
      guest_messages: [],
    },
    rpc,
  );
  mocks.service = fake.client;
  as("admin");
});

async function view(): Promise<AutoReplyView> {
  const result = await actions.getAutoReplyView();
  if (!result.ok) throw new Error(`view failed: ${result.error}`);
  return result.view;
}
const topicOf = async (key: string) => (await view()).topics.find((topic) => topic.key === key)!;
const forbidden = { ok: false, error: "forbidden" };
const BUILDING_INPUT: AutoReplyBuildingInput = { enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null };
const CONDITIONS: AutoReplyConditions = { schedule: { mode: "always" }, waitMinutes: 30, channels: ["airbnb"], stages: ["staying"] };

describe("권한 — 서버가 막는다", () => {
  const CALLS: Record<string, { run: () => Promise<{ ok: boolean; error?: string }>; need: "view" | "reply" | "manage" }> = {
    getAutoReplyView: { run: () => actions.getAutoReplyView(), need: "view" },
    startAutoReply: { run: () => actions.startAutoReply("late"), need: "manage" },
    setAutoReplyTopicMode: { run: () => actions.setAutoReplyTopicMode("wifi", "off"), need: "manage" },
    setAutoReplyStaffOnlyTopic: { run: () => actions.setAutoReplyStaffOnlyTopic("wifi", true), need: "manage" },
    saveAutoReplyBuilding: { run: () => actions.saveAutoReplyBuilding(B1, BUILDING_INPUT), need: "manage" },
    saveAutoReplyConditions: { run: () => actions.saveAutoReplyConditions(CONDITIONS), need: "manage" },
    saveAutoReplyHandoffWords: { run: () => actions.saveAutoReplyHandoffWords(["refund"]), need: "manage" },
    pause: { run: () => actions.setAutoReplyPaused(true), need: "reply" },
    resume: { run: () => actions.setAutoReplyPaused(false), need: "manage" },
  };
  const allowed = { view: ["admin", "manager", "viewer"], reply: ["admin", "manager"], manage: ["admin"] } as const;

  for (const [name, call] of Object.entries(CALLS)) {
    for (const role of Object.keys(CAPS) as Array<keyof typeof CAPS>) {
      const ok = (allowed[call.need] as readonly string[]).includes(role);
      it(`${name} — ${role} ${ok ? "통과" : "거절"}`, async () => {
        as(role);
        const result = await call.run();
        if (ok) expect(result.error).not.toBe("forbidden");
        else expect(result).toEqual(forbidden);
      });
    }

    it(`${name} — 지원 보기(운영자)는 ${call.need === "view" ? "읽기만 통과" : "거절"}`, async () => {
      as("admin", ORG, { reason: "support" });
      const result = await call.run();
      if (call.need === "view") expect(result.ok).toBe(true);
      else expect(result).toEqual(forbidden);
    });

    it(`${name} — 로그인 · 회사가 없으면 거절`, async () => {
      mocks.session = null;
      expect(await call.run()).toEqual(forbidden);
      as("admin", null);
      expect(await call.run()).toEqual(forbidden);
    });
  }

  it("거절된 쓰기는 아무것도 바꾸지 않고 로그도 없다", async () => {
    as("manager");
    await actions.startAutoReply("late");
    await actions.setAutoReplyTopicMode("wifi", "off");
    await actions.saveAutoReplyHandoffWords(["refund"]);
    await actions.setAutoReplyPaused(false);
    expect(fake.writes).toEqual([]);
    expect(fake.rpcCalls).toEqual([]);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it("화면 값 canManage · canPause 는 권한 그대로", async () => {
    expect(await view()).toMatchObject({ canManage: true, canPause: true });
    as("manager");
    expect(await view()).toMatchObject({ canManage: false, canPause: true });
    as("viewer");
    expect(await view()).toMatchObject({ canManage: false, canPause: false });
    as("admin", ORG, { reason: "support" });
    expect(await view()).toMatchObject({ canManage: false, canPause: false });
  });
});

describe("데이터가 하나도 없는 새 회사", () => {
  beforeEach(() => {
    for (const table of ["buildings", "ai_org_settings", "ai_consents"]) fake.tables[table] = fake.tables[table].filter((row) => row.organization_id !== ORG);
  });

  it("기본값으로 보인다 — 꺼짐 · 시작 전 · 건물 없음 · 숫자 0", async () => {
    const result = await view();
    expect(result).toMatchObject({
      aiOn: false,
      startedAt: null,
      pausedAt: null,
      timezone: "Asia/Tokyo",
      conditions: { schedule: { mode: "always" }, waitMinutes: 15, channels: ["airbnb", "booking"], stages: ["before_checkin", "staying"] },
      handoffWords: [],
      thresholds: { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 },
      disclosure: "자동 도우미가 답하고 팀이 함께 확인해요.",
      buildings: [],
      today: { answered: 0, handedOff: 0 },
    });
    expect(result.topics.length).toBeGreaterThan(0);
    expect(result.topics.every((topic) => topic.mode === "draft" || topic.state === "staff_only")).toBe(true);
    expect(result.topics.find((topic) => topic.key === "wifi")).toMatchObject({ state: "no_answer", mode: "draft", samples: 0, matchPct: null, reaskPct: null, answeredBuildings: [] });
  });

  it("시작 · 올리기 · 저장은 ai_off, 안전한 쪽(끄기 · 항상 직원)은 된다 — 멈추기는 not_started, 설정 줄을 만들지 않는다", async () => {
    expect(await actions.startAutoReply("late")).toEqual({ ok: false, error: "ai_off" });
    expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: false, error: "ai_off" });
    expect(await actions.saveAutoReplyConditions(CONDITIONS)).toEqual({ ok: false, error: "ai_off" });
    expect(await actions.saveAutoReplyHandoffWords(["refund"])).toEqual({ ok: false, error: "ai_off" });
    expect(await actions.setAutoReplyTopicMode("wifi", "off")).toEqual({ ok: true });
    expect(await actions.setAutoReplyStaffOnlyTopic("wifi", true)).toEqual({ ok: true });
    expect(await actions.setAutoReplyPaused(true)).toEqual({ ok: false, error: "not_started" });
    expect(settingsOf(ORG)).toBeUndefined();
    expect(fake.writes.filter((write) => write.table === "ai_org_settings")).toEqual([]);
    // 다시 켜기는 회사 AI 가 켜져 있을 때만.
    expect(await actions.setAutoReplyPaused(false)).toEqual({ ok: false, error: "ai_off" });
    expect(settingsOf(ORG)).toBeUndefined();
  });
});

describe("회사 AI 꺼짐 · 멈춤 · 동의 없음 = ai_off", () => {
  it.each([
    ["꺼짐", () => Object.assign(settingsOf(ORG)!, { enabled: false })],
    ["회사 AI 전체 멈춤", () => Object.assign(settingsOf(ORG)!, { paused_at: "2026-12-20T00:00:00Z" })],
    ["동의를 거둠", () => Object.assign(fake.tables.ai_consents.find((row) => row.organization_id === ORG)!, { revoked_at: "2026-12-20T00:00:00Z" })],
    ["동의 기록 없음", () => void (fake.tables.ai_consents = fake.tables.ai_consents.filter((row) => row.organization_id !== ORG))],
  ])("%s", async (_name, arrange) => {
    arrange();
    expect((await view()).aiOn).toBe(false);
    expect(await actions.startAutoReply("always")).toEqual({ ok: false, error: "ai_off" });
    expect(settingsOf(ORG)!.auto_started_at).toBeNull();
    expect(fake.tables.ai_auto_building_settings).toEqual([]);
  });
});

describe("시작하기", () => {
  it("고른 값이 적히고 그때 있는 활성 건물이 모두 켜진다 — 보관 건물 · 다른 회사 건물은 아니다", async () => {
    const result = await actions.startAutoReply("night");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.view.startedAt).toBeTruthy();
    expect(result.view.conditions.waitMinutes).toBe(0);
    expect(result.view.conditions.schedule).toMatchObject({ mode: "weekly", days: { mon: { kind: "range", from: "20:00", to: "08:00" } } });
    expect(result.view.buildings).toEqual([
      { id: B1, name: "하나", enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null },
      { id: B2, name: "두리", enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null },
    ]);
    expect(fake.tables.ai_auto_building_settings.map((row) => row.building_id).sort()).toEqual([B1, B2]);
    expect(settingsOf(ORG_B)!.auto_started_at).toBeNull();
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ organizationId: ORG, action: "guest_ai.auto_start", targetLabel: "night" }));
  });

  it("다시 눌러도 조건 · 건물 설정을 덮지 않는다", async () => {
    await actions.startAutoReply("night");
    const startedAt = settingsOf(ORG)!.auto_started_at;
    expect(await actions.saveAutoReplyBuilding(B1, { ...BUILDING_INPUT, enabled: false })).toEqual({ ok: true });
    mocks.log.mockReset();
    const again = await actions.startAutoReply("late");
    expect(again.ok).toBe(true);
    if (!again.ok) return;
    expect(settingsOf(ORG)).toMatchObject({ auto_started_at: startedAt, auto_wait_minutes: 0 });
    expect(again.view.buildings.find((item) => item.id === B1)!.enabled).toBe(false);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it("시작 뒤에 생긴 건물은 줄이 없어 꺼짐", async () => {
    await actions.startAutoReply("late");
    fake.tables.buildings.push(building("aaaaaaa9-aaaa-4aaa-8aaa-aaaaaaaaaaa9", ORG, "새 건물"));
    expect((await view()).buildings.find((item) => item.name === "새 건물")).toMatchObject({ enabled: false });
  });

  it("모르는 고르기 값은 invalid", async () => {
    expect(await actions.startAutoReply("weekend" as never)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("주제 방식", () => {
  it("시작 전에는 직원 확인 후 발송 · 자동 발송을 거절(not_started), 끄기 · 초안만은 된다", async () => {
    expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: false, error: "not_started" });
    expect(await actions.setAutoReplyTopicMode("wifi", "auto")).toEqual({ ok: false, error: "not_started" });
    expect(await actions.setAutoReplyTopicMode("wifi", "off")).toEqual({ ok: true });
    expect((await topicOf("wifi")).mode).toBe("off");
  });

  describe("시작한 회사", () => {
    beforeEach(async () => {
      await actions.startAutoReply("late");
      mocks.log.mockReset();
    });

    it("자동 발송은 서버가 기준을 다시 본다 — 답변 없음 · 비교 모자람 · 다른 답 많음 · 다시 물음 많음은 not_ready", async () => {
      const auto = () => actions.setAutoReplyTopicMode("wifi", "auto");
      addSamples(ORG, "wifi", 100, 95, 0);
      expect(await auto()).toEqual({ ok: false, error: "not_ready" }); // 승인된 답변 없음
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      fake.tables.ai_auto_samples = [];
      addSamples(ORG, "wifi", 29, 29, 0);
      expect(await auto()).toEqual({ ok: false, error: "not_ready" });
      expect((await topicOf("wifi")).state).toBe("collecting");
      fake.tables.ai_auto_samples = [];
      addSamples(ORG, "wifi", 100, 84, 0);
      expect(await auto()).toEqual({ ok: false, error: "not_ready" });
      expect(await topicOf("wifi")).toMatchObject({ state: "low_match", samples: 100, matchPct: 84, reaskPct: 0 });
      fake.tables.ai_auto_samples = [];
      addSamples(ORG, "wifi", 100, 90, 11);
      expect(await auto()).toEqual({ ok: false, error: "not_ready" });
      expect((await topicOf("wifi")).state).toBe("high_reask");
      expect(fake.tables.ai_auto_policies).toEqual([]);
      expect(mocks.log).not.toHaveBeenCalled();
    });

    it("기준을 넘으면 켜진다", async () => {
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      addSamples(ORG, "wifi", 30, 26, 3);
      expect((await topicOf("wifi")).state).toBe("ready");
      expect(await actions.setAutoReplyTopicMode("wifi", "auto")).toEqual({ ok: true });
      expect(await topicOf("wifi")).toMatchObject({ mode: "auto", answeredBuildings: "all" });
      expect(fake.tables.ai_auto_policies).toEqual([expect.objectContaining({ organization_id: ORG, topic_key: "wifi", building_id: null, channel: null, mode: "auto" })]);
      expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_topic_mode", targetLabel: "wifi: auto" }));
    });

    it("자동 발송 동의가 없거나 거뒀으면 consent_required — 기준 미달이면 그 이유가 먼저, 옛 판은 통과, 다른 회사 동의는 소용없다", async () => {
      const auto = () => actions.setAutoReplyTopicMode("wifi", "auto");
      const consents = (...rows: Row[]) => { fake.tables.ai_consents = [consent(ORG), consent(ORG_B), ...rows]; };
      consents(autoConsent(ORG_B));
      expect((await view()).autoSendAgreed).toBe(false);
      expect(await auto()).toEqual({ ok: false, error: "not_ready" });
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      addSamples(ORG, "wifi", 40, 40, 0);
      expect(await auto()).toEqual({ ok: false, error: "consent_required" });
      expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: true });
      consents(autoConsent(ORG, { revoked_at: "2026-12-20T00:00:00Z" }));
      expect((await view()).autoSendAgreed).toBe(false);
      expect(await auto()).toEqual({ ok: false, error: "consent_required" });
      consents(autoConsent(ORG, { text_version: "2020-01-01" }));
      expect((await view()).autoSendAgreed).toBe(true);
      expect(await auto()).toEqual({ ok: true });
    });

    it("멈춘 이유 — 품질 확인이 내린 주제에만 보이고, 사람이 다시 정하면 사라진다", async () => {
      const at = "2026-12-20T00:00:00.000Z";
      fake.tables.ai_auto_policies.push({ organization_id: ORG, topic_key: "wifi", building_id: null, channel: null, mode: "confirm", auto_stopped_at: at, auto_stopped_reason: "high_reask" });
      expect((await topicOf("wifi")).stopped).toEqual({ at, reason: "high_reask" });
      expect((await topicOf("parking")).stopped).toBeNull();
      expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: true });
      expect((await topicOf("wifi")).stopped).toBeNull();
    });

    it("90일보다 오래된 비교 · 다른 회사의 비교 · 다른 회사의 답변은 세지 않는다", async () => {
      fake.tables.knowledge_items.push(answer(ORG_B, "wifi"));
      addSamples(ORG_B, "wifi", 100, 100, 0);
      addSamples(ORG, "wifi", 100, 100, 0, 91);
      expect(await topicOf("wifi")).toMatchObject({ state: "no_answer", samples: 0 });
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      expect(await actions.setAutoReplyTopicMode("wifi", "auto")).toEqual({ ok: false, error: "not_ready" });
    });

    it("회사가 더 엄하게 정한 기준을 쓴다", async () => {
      Object.assign(settingsOf(ORG)!, { auto_min_samples: 50, auto_min_match_pct: 95, auto_max_reask_pct: 5 });
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      addSamples(ORG, "wifi", 49, 49, 0);
      expect(await actions.setAutoReplyTopicMode("wifi", "auto")).toEqual({ ok: false, error: "not_ready" });
      expect((await view()).thresholds).toEqual({ minSamples: 50, minMatchPct: 95, maxReaskPct: 5 });
    });

    it("직원 확인 후 발송은 품질 기준 없이 켤 수 있다 — 자동 발송이 아니다", async () => {
      expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: true });
      expect((await topicOf("wifi")).mode).toBe("confirm");
    });

    it("제품이 정한 항상 직원 주제는 올릴 수 없고 풀 수도 없다", async () => {
      fake.tables.knowledge_items.push(answer(ORG, "cancellation"));
      addSamples(ORG, "cancellation", 100, 100, 0);
      expect(await topicOf("cancellation")).toMatchObject({ state: "staff_only", companyRule: false, mode: "draft" });
      expect(await actions.setAutoReplyTopicMode("cancellation", "auto")).toEqual({ ok: false, error: "not_ready" });
      expect(await actions.setAutoReplyTopicMode("cancellation", "confirm")).toEqual({ ok: false, error: "not_ready" });
      expect(await actions.setAutoReplyStaffOnlyTopic("cancellation", false)).toEqual({ ok: false, error: "invalid" });
      expect(await actions.setAutoReplyStaffOnlyTopic("cancellation", true)).toEqual({ ok: true });
      expect(await actions.setAutoReplyTopicMode("cancellation", "off")).toEqual({ ok: true });
      expect(fake.tables.knowledge_topics_custom).toEqual([]);
    });

    it("회사가 항상 직원으로 돌리면 켜 둔 방식이 초안만으로 내려가고, 풀어도 다시 올라가지 않는다", async () => {
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      addSamples(ORG, "wifi", 40, 40, 0);
      await actions.setAutoReplyTopicMode("wifi", "auto");
      expect(await actions.setAutoReplyStaffOnlyTopic("wifi", true)).toEqual({ ok: true });
      // 기본 주제는 그 키의 줄이 표시 자리 — 세 언어 이름으로 만든다.
      expect(fake.tables.knowledge_topics_custom).toEqual([expect.objectContaining({ organization_id: ORG, key: "wifi", never_auto: true, name: expect.objectContaining({ ko: expect.any(String), ja: expect.any(String), en: expect.any(String) }) })]);
      expect(await topicOf("wifi")).toMatchObject({ state: "staff_only", companyRule: true, mode: "draft" });
      expect(await actions.setAutoReplyTopicMode("wifi", "auto")).toEqual({ ok: false, error: "not_ready" });
      expect(await actions.setAutoReplyTopicMode("wifi", "confirm")).toEqual({ ok: false, error: "not_ready" });
      expect(await actions.setAutoReplyStaffOnlyTopic("wifi", false)).toEqual({ ok: true });
      expect(await topicOf("wifi")).toMatchObject({ state: "ready", companyRule: false, mode: "draft" });
    });

    it("회사가 만든 주제도 같다 — 이름은 건드리지 않는다", async () => {
      fake.tables.knowledge_topics_custom.push({ organization_id: ORG, key: "c_pool", name: { ko: "수영장" }, never_auto: false, created_at: "2026-12-01T00:00:00Z" });
      expect(await actions.setAutoReplyStaffOnlyTopic("c_pool", true)).toEqual({ ok: true });
      expect(fake.tables.knowledge_topics_custom[0]).toMatchObject({ name: { ko: "수영장" }, never_auto: true });
      expect(await topicOf("c_pool")).toMatchObject({ name: "수영장", state: "staff_only", companyRule: true });
    });

    it("모르는 주제 · 다른 회사가 만든 주제는 not_found, 꼴이 틀리면 invalid", async () => {
      fake.tables.knowledge_topics_custom.push({ organization_id: ORG_B, key: "c_other", name: { en: "Other" }, never_auto: false, created_at: "2026-12-01T00:00:00Z" });
      expect(await actions.setAutoReplyTopicMode("c_other", "off")).toEqual({ ok: false, error: "not_found" });
      expect(await actions.setAutoReplyStaffOnlyTopic("c_other", true)).toEqual({ ok: false, error: "not_found" });
      expect(await actions.setAutoReplyTopicMode("nope", "off")).toEqual({ ok: false, error: "not_found" });
      expect(await actions.setAutoReplyTopicMode("WIFI!", "off")).toEqual({ ok: false, error: "invalid" });
      expect(await actions.setAutoReplyTopicMode("wifi", "always" as never)).toEqual({ ok: false, error: "invalid" });
      expect(await actions.setAutoReplyStaffOnlyTopic("wifi", "yes" as never)).toEqual({ ok: false, error: "invalid" });
      expect(fake.tables.knowledge_topics_custom.find((row) => row.key === "c_other")).toMatchObject({ never_auto: false });
    });

    it("저장된 자동 발송도 기준 아래로 떨어지면 직원 확인 후 발송으로 보인다", async () => {
      fake.tables.knowledge_items.push(answer(ORG, "wifi"));
      addSamples(ORG, "wifi", 40, 40, 0);
      await actions.setAutoReplyTopicMode("wifi", "auto");
      addSamples(ORG, "wifi", 40, 0, 0);
      expect(await topicOf("wifi")).toMatchObject({ state: "low_match", mode: "confirm" });
    });

    it("승인된 답변이 있는 건물 — 회사 공통이 없으면 건물 목록", async () => {
      fake.tables.knowledge_items.push(answer(ORG, "parking", { scope: "building", building_id: B1 }), answer(ORG, "parking", { status: "draft", scope: "org" }), answer(ORG, "trash", { audience: "staff_only" }));
      expect((await topicOf("parking")).answeredBuildings).toEqual([B1]);
      expect((await topicOf("trash")).state).toBe("no_answer");
    });
  });
});

describe("건물 설정", () => {
  it("시작 전에는 not_started", async () => {
    expect(await actions.saveAutoReplyBuilding(B1, BUILDING_INPUT)).toEqual({ ok: false, error: "not_started" });
    expect(await actions.saveAutoReplyConditions(CONDITIONS)).toEqual({ ok: false, error: "not_started" });
  });

  describe("시작한 회사", () => {
    beforeEach(async () => {
      await actions.startAutoReply("late");
      mocks.log.mockReset();
    });

    it("저장한 값이 그대로 보인다 — 비운 칸은 null(회사 기본)", async () => {
      const input: AutoReplyBuildingInput = { enabled: false, excludedTopics: ["wifi", "parking"], schedule: { mode: "always" }, waitMinutes: 0, channels: ["booking"], stages: null };
      expect(await actions.saveAutoReplyBuilding(B1, input)).toEqual({ ok: true });
      expect((await view()).buildings.find((item) => item.id === B1)).toEqual({ id: B1, name: "하나", ...input });
      expect(fake.tables.ai_auto_building_settings.filter((row) => row.building_id === B1)).toHaveLength(1);
      expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_building_save", targetId: B1 }));
    });

    it("다른 회사 건물 · 없는 건물은 not_found — 아무것도 쓰지 않는다", async () => {
      const before = fake.tables.ai_auto_building_settings.length;
      expect(await actions.saveAutoReplyBuilding(B_OTHER, BUILDING_INPUT)).toEqual({ ok: false, error: "not_found" });
      expect(await actions.saveAutoReplyBuilding("cccccccc-cccc-4ccc-8ccc-cccccccccccc", BUILDING_INPUT)).toEqual({ ok: false, error: "not_found" });
      expect(await actions.saveAutoReplyBuilding("not-a-uuid", BUILDING_INPUT)).toEqual({ ok: false, error: "invalid" });
      expect(fake.tables.ai_auto_building_settings).toHaveLength(before);
      expect(fake.tables.ai_auto_building_settings.some((row) => row.building_id === B_OTHER)).toBe(false);
    });

    it("뺀 주제가 없는 주제면 not_found, 값이 틀리면 invalid", async () => {
      expect(await actions.saveAutoReplyBuilding(B1, { ...BUILDING_INPUT, excludedTopics: ["nope"] })).toEqual({ ok: false, error: "not_found" });
      expect(await actions.saveAutoReplyBuilding(B1, { ...BUILDING_INPUT, waitMinutes: 500 })).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyBuilding(B1, { ...BUILDING_INPUT, channels: ["line"] as never })).toEqual({ ok: false, error: "invalid" });
    });

    it("보낸 칸만 쓴다 — 다른 칸은 그대로", async () => {
      const full: AutoReplyBuildingInput = { enabled: true, excludedTopics: ["wifi"], schedule: { mode: "always" }, waitMinutes: 5, channels: ["booking"], stages: ["staying"] };
      expect(await actions.saveAutoReplyBuilding(B1, full)).toEqual({ ok: true });
      fake.writes.length = 0;
      expect(await actions.saveAutoReplyBuilding(B1, { waitMinutes: 30 })).toEqual({ ok: true });
      expect((await view()).buildings.find((item) => item.id === B1)).toEqual({ id: B1, name: "하나", ...full, waitMinutes: 30 });
      const update = fake.writes.find((write) => write.table === "ai_auto_building_settings" && write.op === "update")!;
      expect(Object.keys(update.payload as Row).sort()).toEqual(["updated_by", "wait_minutes"]);
      // 비우기(null = 회사 기본)도 한 칸만.
      expect(await actions.saveAutoReplyBuilding(B1, { channels: null })).toEqual({ ok: true });
      expect((await view()).buildings.find((item) => item.id === B1)).toEqual({ id: B1, name: "하나", ...full, waitMinutes: 30, channels: null });
    });

    it("두 사람이 다른 칸을 저장하면 둘 다 남는다", async () => {
      // 둘 다 같은 옛 화면(꺼짐 · 뺀 주제 없음)을 보고 한 칸씩 바꿨다.
      await actions.saveAutoReplyBuilding(B1, { enabled: false, excludedTopics: [] });
      expect(await actions.saveAutoReplyBuilding(B1, { enabled: true })).toEqual({ ok: true });
      expect(await actions.saveAutoReplyBuilding(B1, { excludedTopics: ["parking"] })).toEqual({ ok: true });
      expect((await view()).buildings.find((item) => item.id === B1)).toMatchObject({ enabled: true, excludedTopics: ["parking"] });
      await actions.saveAutoReplyConditions({ waitMinutes: 15, channels: ["airbnb", "booking"] });
      expect(await actions.saveAutoReplyConditions({ waitMinutes: 60 })).toEqual({ ok: true });
      expect(await actions.saveAutoReplyConditions({ channels: ["booking"] })).toEqual({ ok: true });
      expect((await view()).conditions).toMatchObject({ waitMinutes: 60, channels: ["booking"] });
    });

    it("줄이 없는 건물 — 기본값(꺼짐)에 보낸 칸만 더한다", async () => {
      const B_NEW = "aaaaaaa4-aaaa-4aaa-8aaa-aaaaaaaaaaa4";
      fake.tables.buildings.push(building(B_NEW, ORG, "새집"));
      expect(await actions.saveAutoReplyBuilding(B_NEW, { excludedTopics: ["wifi"] })).toEqual({ ok: true });
      expect((await view()).buildings.find((item) => item.id === B_NEW)).toEqual({
        id: B_NEW, name: "새집", enabled: false, excludedTopics: ["wifi"], schedule: null, waitMinutes: null, channels: null, stages: null,
      });
      expect(fake.tables.ai_auto_building_settings.filter((row) => row.building_id === B_NEW)).toHaveLength(1);
    });

    it("빈 저장 · 모르는 칸은 invalid — 아무것도 쓰지 않는다", async () => {
      fake.writes.length = 0;
      expect(await actions.saveAutoReplyBuilding(B1, {})).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyBuilding(B1, { enabled: true, organization_id: ORG_B } as never)).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyBuilding(B1, { enabled: undefined } as never)).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyConditions({})).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyConditions({ waitMinutes: 5, enabled: true } as never)).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyConditions(null as never)).toEqual({ ok: false, error: "invalid" });
      expect(fake.writes).toEqual([]);
    });

    it("회사 조건도 보낸 칸만 쓴다", async () => {
      await actions.saveAutoReplyConditions(CONDITIONS);
      fake.writes.length = 0;
      expect(await actions.saveAutoReplyConditions({ stages: [] })).toEqual({ ok: true });
      expect((await view()).conditions).toEqual({ ...CONDITIONS, stages: [] });
      expect(fake.writes.map((write) => Object.keys(write.payload as Row))).toEqual([["auto_stages"]]);
    });

    it("건물 이름은 보는 사람 언어로", async () => {
      as("admin", ORG, null, "en");
      expect((await view()).buildings.map((item) => item.name)).toEqual(["하나-en", "두리-en"]);
    });

    it("회사 조건 저장 — 우리 회사 줄만 바뀐다", async () => {
      expect(await actions.saveAutoReplyConditions(CONDITIONS)).toEqual({ ok: true });
      expect((await view()).conditions).toEqual(CONDITIONS);
      expect(settingsOf(ORG_B)).toMatchObject({ auto_wait_minutes: 15, auto_channels: ["airbnb", "booking"] });
      expect(await actions.saveAutoReplyConditions({ ...CONDITIONS, waitMinutes: 241 })).toEqual({ ok: false, error: "invalid" });
      expect(await actions.saveAutoReplyConditions({ ...CONDITIONS, schedule: { mode: "weekly" } as never })).toEqual({ ok: false, error: "invalid" });
    });
  });
});

describe("넘길 단어", () => {
  it("다듬어 저장하고 다듬은 목록을 돌려준다 — 로그에는 개수만", async () => {
    expect(await actions.saveAutoReplyHandoffWords(["  Refund ", "refund", "", "환불"])).toEqual({ ok: true, words: ["Refund", "환불"] });
    expect(settingsOf(ORG)!.auto_handoff_words).toEqual(["Refund", "환불"]);
    expect(settingsOf(ORG_B)!.auto_handoff_words).toEqual([]);
    expect((await view()).handoffWords).toEqual(["Refund", "환불"]);
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_handoff_words_save", targetLabel: "2" }));
    expect(JSON.stringify(mocks.log.mock.calls)).not.toContain("환불");
  });

  it("너무 길거나 많으면 invalid — 자르지 않는다", async () => {
    expect(await actions.saveAutoReplyHandoffWords(["a".repeat(41)])).toEqual({ ok: false, error: "invalid" });
    expect(await actions.saveAutoReplyHandoffWords(Array.from({ length: 51 }, (_, i) => `w${i}`))).toEqual({ ok: false, error: "invalid" });
    expect(settingsOf(ORG)!.auto_handoff_words).toEqual([]);
  });
});

describe("모두 멈추기", () => {
  it("시작 전이면 not_started — 아무것도 쓰지 않고 로그도 없다", async () => {
    expect(await actions.setAutoReplyPaused(true)).toEqual({ ok: false, error: "not_started" });
    expect(await actions.setAutoReplyPaused(false)).toEqual({ ok: false, error: "not_started" });
    expect(settingsOf(ORG)).toMatchObject({ auto_paused_at: null });
    expect(fake.writes).toEqual([]);
    expect(mocks.log).not.toHaveBeenCalled();
  });

  describe("시작한 회사", () => {
    beforeEach(() => {
      Object.assign(settingsOf(ORG)!, { auto_started_at: "2026-12-10T00:00:00.000Z" });
    });

    it("회사 AI 가 꺼져 있어도 멈추기는 된다", async () => {
      Object.assign(settingsOf(ORG)!, { enabled: false });
      const paused = await actions.setAutoReplyPaused(true);
      expect(paused.ok && paused.pausedAt).toBeTruthy();
      expect(await actions.setAutoReplyPaused(false)).toEqual({ ok: false, error: "ai_off" });
    });

  it("자동 응답만 멈춘다 — 회사 AI 전체 멈춤(paused_at)은 건드리지 않는다", async () => {
    as("manager");
    const paused = await actions.setAutoReplyPaused(true);
    expect(paused.ok && paused.pausedAt).toBeTruthy();
    expect(settingsOf(ORG)).toMatchObject({ paused_at: null, auto_paused_by: USER });
    expect(settingsOf(ORG_B)!.auto_paused_at).toBeNull();
    expect((await view()).pausedAt).toBe(paused.ok ? paused.pausedAt : "");
    expect(mocks.log).toHaveBeenCalledWith(expect.objectContaining({ action: "guest_ai.auto_pause" }));
  });

  it("이미 멈춘 회사는 처음 멈춘 때를 그대로 둔다", async () => {
    Object.assign(settingsOf(ORG)!, { auto_paused_at: "2026-12-20T00:00:00.000Z", auto_paused_by: "someone" });
    expect(await actions.setAutoReplyPaused(true)).toEqual({ ok: true, pausedAt: "2026-12-20T00:00:00.000Z" });
    expect(settingsOf(ORG)).toMatchObject({ auto_paused_by: "someone" });
    expect(mocks.log).not.toHaveBeenCalled();
  });

  it("다시 켜기는 관리만 — 답장하는 사람은 거절", async () => {
    await actions.setAutoReplyPaused(true);
    as("manager");
    expect(await actions.setAutoReplyPaused(false)).toEqual(forbidden);
    expect(settingsOf(ORG)!.auto_paused_at).toBeTruthy();
    as("admin");
    expect(await actions.setAutoReplyPaused(false)).toEqual({ ok: true, pausedAt: null });
    expect(settingsOf(ORG)).toMatchObject({ auto_paused_at: null, auto_paused_by: null });
  });

  });

  it("불리언이 아닌 값은 invalid", async () => {
    expect(await actions.setAutoReplyPaused("yes" as never)).toEqual({ ok: false, error: "invalid" });
  });
});

describe("오늘 숫자 — 회사 시간대 하루", () => {
  // 가짜 DB 는 시각을 글자로 견준다 — 줄의 시각을 그 회사 시간대 표기(+09:00 · -05:00)로 적는다. 진짜 timestamptz 비교는 역할 시험 SQL 이 본다.
  const message = (org: string, origin: string | null, sentAt: string): Row => ({ id: `m-${Math.random()}`, organization_id: org, origin, sent_at: sentAt });
  const handoff = (org: string, product: string, createdAt: string): Row => ({ id: `h-${Math.random()}`, organization_id: org, source_product: product, created_at: createdAt });

  it("자동 답장(origin = ai_auto)과 고객 메시지 대기함만, 오늘 것만, 우리 회사 것만 센다", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      // 도쿄 2026-12-15 09:00 = 뉴욕 2026-12-14 19:00
      vi.setSystemTime(new Date("2026-12-15T00:00:00.000Z"));
      fake.tables.guest_messages.push(
        message(ORG, "ai_auto", "2026-12-15T00:00:00+09:00"), // 도쿄 오늘 0시 — 포함
        message(ORG, "ai_auto", "2026-12-15T23:59:59+09:00"), // 포함
        message(ORG, "ai_auto", "2026-12-14T23:59:59+09:00"), // 어제
        message(ORG, "ai_auto", "2026-12-16T00:00:00+09:00"), // 내일
        message(ORG, "staff", "2026-12-15T10:00:00+09:00"),
        message(ORG, null, "2026-12-15T10:00:00+09:00"),
        message(ORG_B, "ai_auto", "2026-12-14T20:00:00-05:00"),
        message(ORG_B, "ai_auto", "2026-12-15T00:00:00-05:00"), // 뉴욕 내일
      );
      fake.tables.ai_handoffs.push(
        handoff(ORG, "guest_message", "2026-12-15T08:00:00+09:00"),
        handoff(ORG, "guest_message", "2026-12-14T08:00:00+09:00"),
        handoff(ORG, "review", "2026-12-15T08:00:00+09:00"),
        handoff(ORG_B, "guest_message", "2026-12-14T18:00:00-05:00"),
        handoff(ORG_B, "guest_message", "2026-12-13T23:59:59-05:00"), // 뉴욕 어제
      );
      expect((await view()).today).toEqual({ answered: 2, handedOff: 1 });
      // 다른 회사(뉴욕)는 자기 시간대의 오늘(12-14)로 센다.
      as("admin", ORG_B);
      const other = await view();
      expect(other.timezone).toBe("America/New_York");
      expect(other.today).toEqual({ answered: 1, handedOff: 1 });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("두 회사 분리", () => {
  it("한 회사의 설정 · 정책 · 건물 · 주제는 다른 회사 화면에 섞이지 않는다", async () => {
    await actions.startAutoReply("night");
    await actions.setAutoReplyTopicMode("wifi", "confirm");
    await actions.setAutoReplyStaffOnlyTopic("parking", true);
    await actions.saveAutoReplyHandoffWords(["refund"]);
    await actions.setAutoReplyPaused(true);
    fake.tables.knowledge_items.push(answer(ORG, "trash"));

    as("admin", ORG_B);
    const other = await view();
    expect(other).toMatchObject({ startedAt: null, pausedAt: null, handoffWords: [], conditions: { schedule: { mode: "always" }, waitMinutes: 15 } });
    expect(other.buildings).toEqual([{ id: B_OTHER, name: "Other", enabled: false, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null }]);
    expect(other.topics.find((topic) => topic.key === "wifi")!.mode).toBe("draft");
    expect(other.topics.find((topic) => topic.key === "parking")).toMatchObject({ state: "no_answer", companyRule: false });
    expect(other.topics.find((topic) => topic.key === "trash")!.state).toBe("no_answer");
    // 모든 DB 함수 호출 · 쓰기는 그때 세션의 회사 id 를 달고 나간다.
    for (const call of fake.rpcCalls) expect((call.args as Row).p_organization_id).toMatch(/^(1{8}|2{8})-/);
    expect(fake.rpcCalls.filter((call) => call.name !== "ai_auto_quality" && call.name !== "ai_auto_topic_answers").every((call) => (call.args as Row).p_organization_id === ORG)).toBe(true);
  });

  it("고지 문구 — 회사가 정한 것 › 제품 기본, 보는 사람 언어", async () => {
    Object.assign(settingsOf(ORG)!, { disclosure_text: { ja: "自動返信です。" } });
    as("admin", ORG, null, "ja");
    expect((await view()).disclosure).toBe("自動返信です。");
    as("admin", ORG, null, "en");
    expect((await view()).disclosure).toBe("An automated assistant replies here, and our team checks in too.");
  });
});

describe("읽기 · 쓰기 실패", () => {
  it("DB 함수가 실패하면 failed — 원문을 돌려주지 않는다", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const client = fake.client as unknown as { rpc: (name: string, args: unknown) => Promise<{ data: unknown; error: unknown }> };
    const original = client.rpc;
    client.rpc = async () => ({ data: null, error: { code: "57014", message: "secret detail" } });
    try {
      expect(await actions.getAutoReplyView()).toEqual({ ok: false, error: "failed" });
      expect(await actions.startAutoReply("late")).toEqual({ ok: false, error: "failed" });
      expect(JSON.stringify(spy.mock.calls)).not.toContain("secret detail");
    } finally {
      client.rpc = original;
      spy.mockRestore();
    }
  });
});
