/**
 * 자동 응답 조건이 판정에 걸리나(51d §3 · §4) — 순수 판정 · 대화 판정(runAiDecision) · 시험 채팅(runAiTest).
 * 조건은 자동 발송만 막는다(초안으로 내림). 넘길 단어만 대기함으로 넘긴다 — 단어 · 손님 글은 기록에 남지 않는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
const { openOrMergeHandoff } = vi.hoisted(() => ({ openOrMergeHandoff: vi.fn(async () => ({ id: "h-1", created: true, count: 1, incidentKey: null })) }));
vi.mock("@/lib/ai-handoffs/server", () => ({ openOrMergeHandoff }));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: vi.fn(async () => null) }));

import { decideAiAction, type AutoReplyGate, type DecisionInput } from "@/lib/ai/decide";
import { runAiDecision } from "@/lib/ai/decide-server";
import { AUTO_REPLY_DEFAULT_CONDITIONS, AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS } from "@/lib/ai/auto-reply-model";
import type { AutoReplyDay, AutoReplyDayHours, AutoReplySchedule } from "@/lib/ai/auto-reply-types";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { runAiTest, type AiTestDeps } from "@/lib/ai/test-chat-server";
import { dictionaries } from "@/lib/i18n";

// 2026-12-15(화) 12:00 Asia/Tokyo
const NOW = new Date("2026-12-15T03:00:00.000Z");
const TZ = "Asia/Tokyo";
const DAYS: AutoReplyDay[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
const everyDay = (hours: AutoReplyDayHours): AutoReplySchedule => ({ mode: "weekly", days: Object.fromEntries(DAYS.map((day) => [day, hours])) as Record<AutoReplyDay, AutoReplyDayHours> });
const NIGHT = everyDay({ kind: "range", from: "20:00", to: "08:00" });
const READY = { samples: 40, same: 38, reask: 1 };
const THRESHOLDS = { minSamples: 30, minMatchPct: 85, maxReaskPct: 10 };
const OPEN_BUILDING = { enabled: true, excludedTopics: [], schedule: null, waitMinutes: null, channels: null, stages: null };

function gate(overrides: Partial<AutoReplyGate> = {}): AutoReplyGate {
  return { started: true, paused: false, conditions: AUTO_REPLY_DEFAULT_CONDITIONS, building: OPEN_BUILDING, handoffWords: [], quality: READY, thresholds: THRESHOLDS, ...overrides };
}

function base(overrides: Partial<DecisionInput> = {}, conversation: Partial<DecisionInput["conversation"]> = {}): DecisionInput {
  return {
    now: NOW,
    timezone: TZ,
    org: { enabled: true, paused: false, humanActiveMinutes: 30, maxConsecutiveAuto: 3, accessInfoDaysBefore: 1 },
    platformAutoOn: true,
    budgetLeft: true,
    guestText: "What time is check-in?",
    topicKey: "checkin_time",
    policyMode: "auto",
    companyNeverAutoTopics: [],
    evidence: [{ id: "kb-1", status: "approved", audience: "booked", validFrom: null, validUntil: null }],
    orgKbCount: 5,
    model: { confident: true, checks: [], body: "Check-in is from 15:00." },
    autoReply: gate(),
    ...overrides,
    conversation: {
      channel: "airbnb",
      bookingStatus: "confirmed",
      checkInDate: "2026-12-20",
      checkOutDate: "2026-12-23",
      aiPausedUntil: null,
      lastGuestAt: "2026-12-15T02:50:00.000Z",
      lastHumanReplyAt: null,
      consecutiveAutoCount: 0,
      ...conversation,
    },
  };
}

describe("순수 판정 — 자동 응답 조건", () => {
  it("조건이 모두 열려 있으면 자동", () => {
    expect(decideAiAction(base())).toMatchObject({ action: "auto", reasons: [], handoff: null });
  });

  it("자동 응답 설정을 못 받았으면 닫힌 것으로 본다", () => {
    expect(decideAiAction(base({ autoReply: undefined }))).toMatchObject({ action: "draft", reasons: ["auto_not_started"] });
    expect(decideAiAction(base({ autoReply: null }))).toMatchObject({ action: "draft", reasons: ["auto_not_started"] });
  });

  const rows: Array<[string, Partial<AutoReplyGate>, Partial<DecisionInput["conversation"]>, string]> = [
    ["시작 안 함", { started: false }, {}, "auto_not_started"],
    ["모두 멈춤", { paused: true }, {}, "auto_paused"],
    ["건물 줄 없음 · 건물 모름", { building: null }, {}, "auto_building_off"],
    ["건물 꺼짐", { building: { ...OPEN_BUILDING, enabled: false } }, {}, "auto_building_off"],
    ["그 건물에서 뺀 주제", { building: { ...OPEN_BUILDING, excludedTopics: ["checkin_time"] } }, {}, "auto_topic_excluded"],
    ["회사 시간 밖", { conditions: { ...AUTO_REPLY_DEFAULT_CONDITIONS, schedule: NIGHT } }, {}, "auto_outside_hours"],
    ["건물 시간 밖(건물 값이 회사 기본을 이긴다)", { building: { ...OPEN_BUILDING, schedule: NIGHT } }, {}, "auto_outside_hours"],
    ["채널 꺼짐", { building: { ...OPEN_BUILDING, channels: ["booking"] } }, {}, "auto_channel_off"],
    ["예약 단계 밖 — 체크인 전", { conditions: { ...AUTO_REPLY_DEFAULT_CONDITIONS, stages: ["staying"] } }, {}, "auto_stage_off"],
    ["품질 — 비교 수를 읽지 못함", { qualityUnknown: true }, {}, "auto_quality_low"],
    ["품질 — 최근 10번 가운데 같음 낮음", { quality: { samples: 10, same: 8, reask: 0 } }, {}, "auto_quality_low"],
    ["품질 — AI 가 보낸 답까지 10번 가운데 다시 물음 많음", { quality: { samples: 2, same: 2, reask: 2, answered: 10 } }, {}, "auto_quality_low"],
    ["품질 — 같음 낮음", { quality: { samples: 40, same: 30, reask: 0 } }, {}, "auto_quality_low"],
    ["품질 — 다시 물음 많음", { quality: { samples: 40, same: 40, reask: 5 } }, {}, "auto_quality_low"],
  ];
  it.each(rows)("%s → 초안(넘기지 않는다)", (_label, gateOverrides, conversation, reason) => {
    const decision = decideAiAction(base({ autoReply: gate(gateOverrides) }, conversation));
    expect(decision).toMatchObject({ action: "draft", handoff: null });
    expect(decision.reasons).toEqual([reason]);
  });

  it("문의 손님 — 문의 단계가 꺼져 있으면 초안, 켜져 있으면 자동", () => {
    const inquiry = { evidence: [{ id: "kb-1", status: "approved" as const, audience: "inquiry" as const, validFrom: null, validUntil: null }] };
    const off = decideAiAction(base({ ...inquiry, autoReply: gate({ building: { ...OPEN_BUILDING, stages: ["staying"] } }) }, { bookingStatus: "inquiry" }));
    expect(off).toMatchObject({ action: "draft", reasons: ["auto_stage_off"] });
    expect(decideAiAction(base({ ...inquiry, autoReply: gate({ building: { ...OPEN_BUILDING, stages: ["inquiry"] } }) }, { bookingStatus: "inquiry" })).action).toBe("auto");
  });

  it("건물 조건이 회사 기본과 다르면 건물 값으로 연다", () => {
    const decision = decideAiAction(base({ autoReply: gate({ conditions: { ...AUTO_REPLY_DEFAULT_CONDITIONS, schedule: NIGHT, channels: ["booking"], stages: ["inquiry"] }, building: { ...OPEN_BUILDING, schedule: { mode: "always" }, channels: ["airbnb"], stages: ["before_checkin"] } }) }));
    expect(decision.action).toBe("auto");
  });

  it("품질은 저장이 auto 일 때만 본다 — 초안 주제에 이유를 더하지 않는다", () => {
    const decision = decideAiAction(base({ policyMode: "confirm", autoReply: gate({ quality: { samples: 0, same: 0, reask: 0 } }) }));
    expect(decision.reasons).toEqual(["policy_not_auto"]);
  });

  it("제품이 정한 「항상 직원」 주제는 저장이 auto 여도 자동이 아니다", () => {
    for (const topicKey of AUTO_REPLY_PRODUCT_STAFF_ONLY_TOPICS) {
      const decision = decideAiAction(base({ topicKey, guestText: "hello" }));
      expect(decision.action, topicKey).not.toBe("auto");
      if (decision.action === "draft") expect(decision.reasons).toContain("topic_never_auto");
    }
  });

  it("예약 단계를 모르는 손님(시험 채팅) — 확정 손님 단계가 하나라도 켜져 있으면 막지 않고, 하나도 없으면 막는다", () => {
    const unknown = { checkInDate: null, checkOutDate: null };
    expect(decideAiAction(base({ autoReply: gate({ stageUnknown: true, conditions: { ...AUTO_REPLY_DEFAULT_CONDITIONS, stages: ["after_checkout"] } }) }, unknown)).action).toBe("auto");
    expect(decideAiAction(base({ autoReply: gate({ stageUnknown: true, conditions: { ...AUTO_REPLY_DEFAULT_CONDITIONS, stages: ["inquiry"] } }) }, unknown)).reasons).toEqual(["auto_stage_off"]);
  });

  describe("넘길 단어", () => {
    it("단어가 있으면 넘김 — 대기함 이유는 handoff_word, 단어 · 글은 결과에 없다", () => {
      const decision = decideAiAction(base({ guestText: "Is the ZEBRA crossing near?", autoReply: gate({ handoffWords: ["zebra"] }) }));
      expect(decision).toMatchObject({ action: "handoff", handoff: { reasonCode: "handoff_word", severity: "normal" } });
      expect(decision.reasons).toContain("handoff_word");
      expect(JSON.stringify(decision).toLowerCase()).not.toContain("zebra");
    });
    it("시작 전 · 멈춤 중에도 넘긴다(회사가 적어 둔 단어)", () => {
      for (const overrides of [{ started: false }, { paused: true }, { building: null }]) {
        expect(decideAiAction(base({ guestText: "zebra", autoReply: gate({ ...overrides, handoffWords: ["zebra"] }) })).action).toBe("handoff");
      }
    });
    it("단어가 없으면 그대로 · 설정을 못 받았으면 단어를 보지 않는다", () => {
      expect(decideAiAction(base({ autoReply: gate({ handoffWords: ["zebra"] }) })).action).toBe("auto");
      expect(decideAiAction(base({ guestText: "zebra", autoReply: null })).action).toBe("draft");
    });
    it("금지 주제와 겹치면 금지 주제 이유가 이긴다", () => {
      const decision = decideAiAction(base({ guestText: "I want a refund, zebra", autoReply: gate({ handoffWords: ["zebra"] }) }));
      expect(decision.handoff?.reasonCode).toBe("forbidden_topic");
      expect(decision.reasons).toContain("handoff_word");
    });
  });

  it("새 이유 코드에는 ko · ja · en 문구가 있다", () => {
    const codes = ["auto_not_started", "auto_paused", "auto_building_off", "auto_topic_excluded", "auto_outside_hours", "auto_channel_off", "auto_stage_off", "auto_quality_low", "handoff_word"];
    for (const locale of ["ko", "ja", "en"] as const) {
      const reasons = dictionaries[locale].aiSetup.reasons as Record<string, string>;
      for (const code of codes) expect(reasons[code], `${locale} ${code}`).toBeTruthy();
      expect((dictionaries[locale].handoffs.reasons as Record<string, string>).handoff_word, locale).toBeTruthy();
    }
  });
});

// ── 서버 ────────────────────────────────────────────────────────

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BLD = "b0000000-0000-4000-8000-000000000001";
const BLD_B = "b0000000-0000-4000-8000-000000000002";
const CONV = "ac0c0000-0000-4000-8000-00000000000a";
const TOPIC = "parking";

type Row = Record<string, unknown>;
let service: ReturnType<typeof createFakeSupabase>;
let quality: Row[];
const qualityCalls: Row[] = [];

const settingsRow = (org: string, extra: Row = {}): Row => ({
  organization_id: org, enabled: true, paused_at: null, human_active_minutes: 30, max_consecutive_auto: 3, access_info_days_before: 1, reference_auto_send: false,
  schedule: {}, auto_started_at: "2026-12-01T00:00:00.000Z", auto_paused_at: null, auto_wait_minutes: 0, auto_channels: ["airbnb", "booking"],
  auto_stages: ["inquiry", "before_checkin", "staying", "after_checkout"], auto_handoff_words: [], auto_min_samples: 30, auto_min_match_pct: 85, auto_max_reask_pct: 10, ...extra,
});
const buildingRow = (org: string, building: string, extra: Row = {}): Row => ({ organization_id: org, building_id: building, enabled: true, excluded_topics: [], schedule: null, wait_minutes: null, channels: null, stages: null, ...extra });
const liveConsents = (...orgs: string[]) =>
  orgs.flatMap((organization_id) => AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${organization_id}-${kind}`, organization_id, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null })));

beforeEach(() => {
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubEnv("GUEST_AI_FAKE", "");
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
  vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
  openOrMergeHandoff.mockClear();
  qualityCalls.length = 0;
  quality = [{ topic_key: TOPIC, samples: 40, same_count: 38, reask_count: 1 }];
  service = createFakeSupabase(
    {
      organizations: [{ id: ORG, name: "A", timezone: TZ }, { id: ORG_B, name: "B", timezone: TZ }],
      organization_settings: [],
      buildings: [{ id: BLD, organization_id: ORG, name: "A" }, { id: BLD_B, organization_id: ORG_B, name: "B" }],
      properties: [{ id: "prop-1", organization_id: ORG, building_id: BLD }],
      reservations: [{ id: "res-1", organization_id: ORG, status: "confirmed", raw_payload: { status: "confirmed" } }],
      guest_conversations: [
        { id: CONV, organization_id: ORG, channel: "airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", ai_paused_until: null, last_guest_at: null, property_id: "prop-1", room_id: null, reservation_id: "res-1", guest_name: null },
      ],
      guest_messages: [],
      ai_org_settings: [settingsRow(ORG), settingsRow(ORG_B, { auto_started_at: null, auto_handoff_words: ["otherword"] })],
      ai_auto_building_settings: [buildingRow(ORG, BLD), buildingRow(ORG_B, BLD_B, { enabled: false })],
      ai_auto_policies: [{ organization_id: ORG, topic_key: TOPIC, building_id: null, channel: null, mode: "auto" }],
      ai_consents: liveConsents(ORG, ORG_B),
      knowledge_topics_custom: [],
      knowledge_items: [{ id: "k-park", organization_id: ORG, topic_key: TOPIC, scope: "org", building_id: null, room_id: null, status: "approved", audience: "booked", body: "Coin parking next door." }],
      knowledge_candidates: [],
      ai_import_jobs: [],
      ai_runs: [],
      ai_handoffs: [],
      guest_reply_assist_events: [],
      building_access_codes: [],
    },
    {
      ai_kb_search: (args, tables) => ({
        data: tables.knowledge_items
          .filter((row) => row.organization_id === args.p_organization_id && row.status === "approved")
          .map((row) => ({ item_id: row.id, scope: row.scope, topic_key: row.topic_key, audience: "booked", building_id: null, room_id: null, valid_from: null, valid_until: null, status: "approved", lang: "en", body: row.body })),
        error: null,
      }),
      ai_reference_search: () => ({ data: [], error: null }),
      mask_access_codes: (args) => ({ data: args.p_texts as string[], error: null }),
      guest_reply_assist_cost_since_org: () => ({ data: 0, error: null }),
      guest_reply_assist_cost_since: () => ({ data: 0, error: null }),
      ai_run_reserve: (args, tables) => {
        tables.ai_runs.push({ id: "run-1", organization_id: args.p_organization_id, kind: args.p_kind, cost_micro_usd: args.p_reserve_micro_usd });
        return { data: "run-1", error: null };
      },
      ai_auto_quality: (args) => {
        qualityCalls.push(args);
        return { data: args.p_organization_id === ORG ? quality : [], error: null };
      },
    },
  );
});
afterEach(() => vi.unstubAllEnvs());

const settings = () => service.tables.ai_org_settings.find((row) => row.organization_id === ORG)!;
const building = () => service.tables.ai_auto_building_settings.find((row) => row.building_id === BLD)!;

describe("대화 판정(runAiDecision) — 회사 설정 · 건물 설정 · 품질을 읽는다", () => {
  const decide = (guestText = "Is there a parking space?") =>
    runAiDecision(service.client as never, { organizationId: ORG, conversationId: CONV, guestText, topicKey: TOPIC, model: { confident: true, checks: [], body: "Yes." }, now: NOW, record: { runId: "run-x" } });

  it("모두 열려 있으면 자동 — 품질은 이 회사 것을 최근 90일로 센다", async () => {
    expect((await decide()).decision).toMatchObject({ action: "auto", reasons: [] });
    expect(qualityCalls).toEqual([{ p_organization_id: ORG, p_since: "2026-09-16T03:00:00.000Z" }]);
  });

  const rows: Array<[string, () => void, string]> = [
    ["시작 안 함", () => void (settings().auto_started_at = null), "auto_not_started"],
    ["설정 줄 없음", () => void service.tables.ai_org_settings.splice(0), "auto_not_started"],
    ["모두 멈춤", () => void (settings().auto_paused_at = "2026-12-14T00:00:00.000Z"), "auto_paused"],
    ["건물 꺼짐", () => void (building().enabled = false), "auto_building_off"],
    ["건물 줄 없음", () => void service.tables.ai_auto_building_settings.splice(0, 1), "auto_building_off"],
    ["건물을 모르는 대화", () => void (service.tables.guest_conversations[0].property_id = null), "auto_building_off"],
    ["뺀 주제", () => void (building().excluded_topics = [TOPIC]), "auto_topic_excluded"],
    ["시간 밖(회사)", () => void (settings().schedule = NIGHT), "auto_outside_hours"],
    ["시간 밖(건물)", () => void (building().schedule = NIGHT), "auto_outside_hours"],
    ["채널 꺼짐", () => void (settings().auto_channels = ["booking"]), "auto_channel_off"],
    ["예약 단계 밖", () => void (building().stages = ["staying"]), "auto_stage_off"],
    ["품질 기준 아래", () => void (quality = [{ topic_key: TOPIC, samples: 40, same_count: 20, reask_count: 0 }]), "auto_quality_low"],
    ["회사가 같음 기준을 올림", () => void (settings().auto_min_match_pct = 99), "auto_quality_low"],
  ];
  it.each(rows)("%s → 초안, 대기함은 열지 않는다", async (_label, arrange, reason) => {
    arrange();
    const result = await decide();
    expect(result.decision.action).toBe("draft");
    expect(result.decision.reasons).toContain(reason);
    expect(result.handoff).toBeNull();
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
    expect(service.tables.ai_runs[0]).toMatchObject({ decision: "draft", outcome: "to_review" });
  });

  it("다른 회사의 건물 줄 · 단어는 쓰지 않는다", async () => {
    // 다른 회사가 같은 건물 id 로 켜 둔 줄이 있어도(있을 수 없지만) 이 회사 줄만 본다.
    building().enabled = false;
    service.tables.ai_auto_building_settings.push(buildingRow(ORG_B, BLD));
    expect((await decide()).decision.reasons).toContain("auto_building_off");
    expect((await decide("otherword")).decision.action).not.toBe("handoff");
  });

  it("넘길 단어 — 대기함으로 넘기고, 단어 · 손님 글은 기록 어디에도 없다", async () => {
    settings().auto_handoff_words = ["얼룩말"];
    const result = await decide("얼룩말이 있나요");
    expect(result.decision).toMatchObject({ action: "handoff", handoff: { reasonCode: "handoff_word" } });
    expect(openOrMergeHandoff).toHaveBeenCalledTimes(1);
    expect(openOrMergeHandoff.mock.calls[0]).toEqual([expect.anything(), expect.objectContaining({ organizationId: ORG, reasonCode: "handoff_word", conversationId: CONV })]);
    expect(JSON.stringify(openOrMergeHandoff.mock.calls.map((call) => (call as unknown[])[1]))).not.toContain("얼룩말");
    expect(service.tables.ai_runs[0]).toMatchObject({ decision: "handoff", decision_reasons: expect.arrayContaining(["handoff_word"]) });
    expect(JSON.stringify(service.tables.ai_runs)).not.toContain("얼룩말");
  });

  // 51d §5-3 — 이미 켠 주제는 비교 횟수가 줄었다는 이유로 막지 않는다(자동 발송을 켜면 직원 답이 줄어 비교도 준다).
  it.each([
    ["비교가 없어짐", []],
    ["비교가 30번 아래로 줄어듦", [{ topic_key: TOPIC, samples: 9, same_count: 5, reask_count: 0, answered: 9 }]],
    ["AI 가 보낸 답만 남음", [{ topic_key: TOPIC, samples: 0, same_count: 0, reask_count: 1, answered: 40 }]],
  ])("이미 켠 주제 — %s → 그대로 자동", async (_label, rows) => {
    quality = rows;
    expect((await decide()).decision).toMatchObject({ action: "auto", reasons: [] });
  });

  it("플랫폼 스위치(GUEST_AI_AUTO_SEND_ENABLED)가 꺼져 있으면 자동이 아니다", async () => {
    vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "");
    expect((await decide()).decision).toMatchObject({ action: "draft", reasons: ["platform_switch_off"] });
  });

  it("품질 읽기가 실패하면 자동만 막는다(초안은 그대로)", async () => {
    quality = null as never;
    const fake = service;
    fake.tables.ai_auto_policies.length = 1;
    const original = service.client.rpc;
    (service.client as { rpc: unknown }).rpc = (name: string, args: Row) => (name === "ai_auto_quality" ? Promise.resolve({ data: null, error: { code: "boom" } }) : (original as (n: string, a: Row) => unknown)(name, args));
    const result = await decide();
    expect(result.decision.action).toBe("draft");
    expect(result.decision.reasons).toContain("auto_quality_low");
  });

  it("자동 발송 정책이 하나도 없으면 품질을 세지 않는다", async () => {
    service.tables.ai_auto_policies[0].mode = "draft";
    expect((await decide()).decision.reasons).toEqual(["policy_not_auto"]);
    expect(qualityCalls).toEqual([]);
  });
});

describe("시험 채팅 — 실제로 자동 발송이 안 되면 「자동 발송」이라고 하지 않는다", () => {
  const deps = (now = NOW): AiTestDeps => ({
    service: service.client as never,
    now: () => now,
    classify: vi.fn() as never,
    draft: vi.fn(async () => ({ ok: true, output: { kind: "draft", text: "Yes, next door.", checks: [], needsHuman: false, reason: null }, model: "m", inputTokens: 1, outputTokens: 1, costMicroUsd: 10 })) as never,
  });
  const ask = (input: Partial<{ buildingId: string | null; text: string }> = {}, now = NOW) =>
    runAiTest(deps(now), ORG, { buildingId: BLD, lang: "en", text: "Is there a parking space?", topicKey: TOPIC, ...input });
  const reasonsOf = async (input: Parameters<typeof ask>[0] = {}, now = NOW) => {
    const result = await ask(input, now);
    if (!result.ok) throw new Error(result.error);
    return { action: result.answer.action, reasons: result.answer.reasons };
  };

  it("모두 열려 있으면 자동", async () => {
    expect(await reasonsOf()).toEqual({ action: "auto", reasons: [] });
  });

  it("회사 AI 꺼짐 · 멈춤은 지금처럼 무시한다", async () => {
    Object.assign(settings(), { enabled: false, paused_at: "2026-12-14T00:00:00.000Z" });
    expect((await reasonsOf()).action).toBe("auto");
  });

  const rows: Array<[string, () => void, Parameters<typeof ask>[0], string]> = [
    ["자동 응답 시작 전", () => void (settings().auto_started_at = null), {}, "auto_not_started"],
    ["모두 멈춤", () => void (settings().auto_paused_at = "2026-12-14T00:00:00.000Z"), {}, "auto_paused"],
    ["꺼진 건물", () => void (building().enabled = false), {}, "auto_building_off"],
    ["건물을 고르지 않음", () => undefined, { buildingId: null }, "auto_building_off"],
    ["뺀 주제", () => void (building().excluded_topics = [TOPIC]), {}, "auto_topic_excluded"],
    ["채널(시험 손님은 Airbnb) 꺼짐", () => void (building().channels = ["booking"]), {}, "auto_channel_off"],
    ["지금이 시간 밖", () => void (settings().schedule = NIGHT), {}, "auto_outside_hours"],
    ["확정 손님 단계가 하나도 안 켜짐", () => void (settings().auto_stages = ["inquiry"]), {}, "auto_stage_off"],
    ["품질 기준 아래", () => void (quality = [{ topic_key: TOPIC, samples: 12, same_count: 6, reask_count: 0, answered: 12 }]), {}, "auto_quality_low"],
  ];
  it.each(rows)("%s → 초안", async (_label, arrange, input, reason) => {
    arrange();
    const answer = await reasonsOf(input);
    expect(answer.action).toBe("draft");
    expect(answer.reasons).toContain(reason);
  });

  it("시간은 지금 시각으로 본다 — 밤이면 열린다", async () => {
    settings().schedule = NIGHT;
    expect((await reasonsOf({}, new Date("2026-12-15T13:00:00.000Z"))).action).toBe("auto");
  });

  it("확정 손님 단계가 하나라도 켜져 있으면 단계로 막지 않는다(시험 손님은 날짜가 없다)", async () => {
    settings().auto_stages = ["after_checkout"];
    expect((await reasonsOf()).action).toBe("auto");
  });

  it("넘길 단어 — 모델을 부르지 않고 넘김, 답에 단어가 없다", async () => {
    settings().auto_handoff_words = ["zebra"];
    const d = deps();
    const result = await runAiTest(d, ORG, { buildingId: BLD, lang: "en", text: "Where is the zebra?", topicKey: TOPIC });
    expect(result).toMatchObject({ ok: true, answer: { action: "handoff", body: null, reasons: ["handoff_word"] } });
    expect(d.draft).not.toHaveBeenCalled();
    expect(service.tables.ai_runs).toEqual([]);
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
  });
});
