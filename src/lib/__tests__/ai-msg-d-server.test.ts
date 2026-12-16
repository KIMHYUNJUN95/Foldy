import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import { TIER_CAPABILITIES } from "@/config/capabilities";

vi.mock("server-only", () => ({}));

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const CONV_A = "ac0c0000-0000-4000-8000-00000000000a";
const CONV_B = "ac0c0000-0000-4000-8000-00000000000b";
const NOW = new Date("2026-12-15T03:00:00.000Z");

type FakeSession = {
  organization: { id: string };
  user: { id: string; preferredLanguage: string };
  capabilities: string[];
  supportMode: unknown;
};
let session: FakeSession | null;
let service: ReturnType<typeof createFakeSupabase>;
const openOrMergeHandoff = vi.fn(async () => ({ id: "h-1", created: true, count: 1, incidentKey: null }));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: (value: unknown) => Boolean(value),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/lib/ai-handoffs/server", () => ({ openOrMergeHandoff: (...args: unknown[]) => openOrMergeHandoff(...(args as [])) }));
vi.mock("@/lib/guest-messages/ai-assist-server", () => ({ assistCapReached: vi.fn(async () => false) }));
// 참고 자료 검색의 질문 임베딩 — 외부 호출 없이 「임베딩 못 씀」(자료 없음)으로.
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: vi.fn(async () => null) }));

import { getConversationProvenance, getEvidenceText, pauseConversationAi, resumeConversationAi } from "@/actions/guest-conversation-ai";
import { hostRunStats, runAiDecision } from "@/lib/ai/decide-server";
import { linkMessageToRun, loadMessageProvenance } from "@/lib/ai/provenance-server";

function kbRow(org: string, id: string, topic: string) {
  return { id, organization_id: org, scope: "org", building_id: null, room_id: null, topic_key: topic, status: "approved", audience: "booked" };
}

/** `ai_kb_search` 흉내 — 조직 인자로만 거른다(진짜 함수 규칙은 SQL 역할 시험이 본다). */
function kbSearch(args: Record<string, unknown>, tables: Record<string, Record<string, unknown>[]>) {
  const rows = tables.knowledge_items.filter((row) => row.organization_id === args.p_organization_id && row.status === "approved");
  return {
    data: rows.map((row) => ({
      item_id: row.id,
      scope: row.scope,
      topic_key: row.topic_key,
      audience: row.audience,
      building_id: null,
      room_id: null,
      valid_from: null,
      valid_until: null,
      status: row.status,
      lang: "en",
      body: "text",
    })),
    error: null,
  };
}

function setup() {
  service = createFakeSupabase(
    {
      organizations: [
        { id: ORG_A, timezone: "Asia/Tokyo" },
        { id: ORG_B, timezone: "Asia/Tokyo" },
      ],
      guest_conversations: [
        { id: CONV_A, organization_id: ORG_A, channel: "airbnb", booking_status: "confirmed", check_in_date: "2026-12-20", check_out_date: "2026-12-23", ai_paused_until: null, ai_paused_by: null, last_guest_at: null, property_id: null, room_id: null, reservation_id: "res-a" },
        { id: CONV_B, organization_id: ORG_B, channel: "airbnb", booking_status: "confirmed", check_in_date: "2026-12-20", check_out_date: "2026-12-23", ai_paused_until: null, ai_paused_by: null, last_guest_at: null, property_id: null, room_id: null, reservation_id: null },
      ],
      ai_org_settings: [],
      properties: [],
      reservations: [{ id: "res-a", organization_id: ORG_A, status: "confirmed", raw_payload: { status: "confirmed" } }],
      guest_messages: [
        { id: "m-a1", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: "ai_draft", ai_run_id: "run-a", sent_at: "2026-12-14T00:00:00.000Z" },
        { id: "m-a2", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: "staff", ai_run_id: null, sent_at: "2026-12-14T01:00:00.000Z" },
        { id: "m-a3", organization_id: ORG_A, conversation_id: CONV_A, direction: "guest", origin: "guest", ai_run_id: null, sent_at: "2026-12-14T02:00:00.000Z" },
        { id: "m-b1", organization_id: ORG_B, conversation_id: CONV_B, direction: "host", origin: "ai_draft", ai_run_id: "run-b", sent_at: "2026-12-14T00:00:00.000Z" },
      ],
      ai_auto_policies: [],
      knowledge_topics_custom: [{ organization_id: ORG_A, key: "checkin_time", name: { ko: "체크인 시간", en: "Check-in time" }, never_auto: false }],
      knowledge_items: [kbRow(ORG_A, "kb-a", "checkin_time")],
      ai_runs: [
        { id: "run-a", organization_id: ORG_A, conversation_id: CONV_A, decision: "draft", kb_evidence: [{ id: "kb-a", topicKey: "checkin_time", scope: "org", buildingId: null, roomId: null }, { id: "kb-gone", topicKey: "parking", scope: "org", buildingId: null, roomId: null }] },
        { id: "run-b", organization_id: ORG_B, conversation_id: CONV_B, decision: "draft", kb_evidence: [{ id: "kb-b", topicKey: "secret_b", scope: "org", buildingId: null, roomId: null }] },
      ],
    },
    { ai_kb_search: kbSearch },
  );
}

function sessionFor(tier: "admin" | "manager" | "staff", extra: Partial<FakeSession> = {}): FakeSession {
  return {
    organization: { id: ORG_A },
    user: { id: "u-me", preferredLanguage: "ko" },
    capabilities: [...TIER_CAPABILITIES[tier]],
    supportMode: null,
    ...extra,
  };
}

beforeEach(() => {
  setup();
  openOrMergeHandoff.mockClear();
});

describe("51a §6 시험 6 — 대화 하나 AI 끄기 · 켜기 권한(2026-12-15 판정: 매니저도 켜기 O)", () => {
  const table: Array<[string, () => FakeSession | null, boolean]> = [
    ["어드민", () => sessionFor("admin"), true],
    ["매니저", () => sessionFor("manager"), true],
    ["스태프", () => sessionFor("staff"), false],
    ["집주인(회사 멤버 아님)", () => null, false],
    ["운영자(지원 보기 · 읽기 전용)", () => sessionFor("admin", { supportMode: { kind: "support" } }), false],
  ];

  it.each(table)("%s", async (_label, make, allowed) => {
    session = make();
    const paused = await pauseConversationAi(CONV_A);
    const resumed = await resumeConversationAi(CONV_A);
    const conv = service.tables.guest_conversations.find((row) => row.id === CONV_A);
    if (allowed) {
      expect(paused).toEqual({ ok: true, pausedUntil: "infinity" });
      expect(resumed).toEqual({ ok: true, pausedUntil: null });
      expect(conv?.ai_paused_until).toBeNull();
      expect(conv?.ai_paused_by).toBeNull();
    } else {
      expect(paused).toEqual({ ok: false, error: "forbidden" });
      expect(resumed).toEqual({ ok: false, error: "forbidden" });
      expect(service.writes.filter((write) => write.table === "guest_conversations")).toHaveLength(0);
    }
  });

  it("기한을 정해 끄면 그 시각까지 · 이상한 분은 거절 · 남의 회사 대화는 not_found", async () => {
    session = sessionFor("manager");
    const result = await pauseConversationAi(CONV_A, 60);
    expect(result.ok).toBe(true);
    expect(service.tables.guest_conversations.find((row) => row.id === CONV_A)?.ai_paused_by).toBe("u-me");
    expect(await pauseConversationAi(CONV_A, 0)).toEqual({ ok: false, error: "invalid" });
    expect(await pauseConversationAi(CONV_A, 7 * 24 * 60 + 1)).toEqual({ ok: false, error: "invalid" });
    expect(await pauseConversationAi("not-a-uuid")).toEqual({ ok: false, error: "invalid" });
    expect(await pauseConversationAi(CONV_B)).toEqual({ ok: false, error: "not_found" });
    expect(service.tables.guest_conversations.find((row) => row.id === CONV_B)?.ai_paused_until).toBeNull();
  });
});

describe("51a §6 시험 1 — 두 조직(서버 경로)", () => {
  it("B 조직 판정은 A 조직 KB 를 근거로 쓰지 않는다 → 넘김 · 검색 인자는 세션 조직", async () => {
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_B,
      conversationId: CONV_B,
      guestText: "What time is check-in?",
      topicKey: "checkin_time",
      model: { confident: true, checks: [], body: "From 15:00" },
      now: NOW,
    });
    expect(result.evidence).toEqual([]);
    expect(result.decision).toMatchObject({ action: "handoff", kbEmpty: true, handoff: { reasonCode: "no_evidence" } });
    expect(service.rpcCalls.find((call) => call.name === "ai_kb_search")?.args).toMatchObject({ p_organization_id: ORG_B });
    expect(openOrMergeHandoff).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ organizationId: ORG_B, sourceId: CONV_B, reasonCode: "no_evidence" }));
  });

  it("남의 회사 대화로는 판정하지 않는다", async () => {
    await expect(
      runAiDecision(service.client as never, { organizationId: ORG_A, conversationId: CONV_B, guestText: "hi", topicKey: null, model: null, now: NOW }),
    ).rejects.toThrow("conversation not found");
  });

  it("출처 · 근거 읽기는 그 회사 run 만 — 남의 회사 근거 이름이 섞이지 않는다", async () => {
    const map = await loadMessageProvenance(service.client as never, { organizationId: ORG_A, messageIds: ["m-a1", "m-a2", "m-b1"], locale: "ko" });
    expect([...map.keys()].sort()).toEqual(["m-a1", "m-a2"]);
    expect(map.get("m-a1")).toMatchObject({
      source: "ai_draft",
      runId: "run-a",
      decision: "draft",
      evidence: [
        { id: "kb-a", name: "체크인 시간", deleted: false },
        // 기본 주제 이름은 서버가 사전으로(보는 사람 언어) — 회사 줄이 없어도 키 대신 이름.
        { id: "kb-gone", name: "주차", deleted: true },
      ],
    });
    expect(map.get("m-a2")).toMatchObject({ source: "staff", runId: null, evidence: [] });
  });
});

describe("근거 기록 · 잇기", () => {
  it("판정을 기록하면 ai_runs 에 근거 id · 스냅샷 · 판정 · 이유가 남는다(넘김 아님 = to_review)", async () => {
    service.tables.ai_org_settings.push({ organization_id: ORG_A, enabled: true, paused_at: null, human_active_minutes: 30, max_consecutive_auto: 3, access_info_days_before: 1 });
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A,
      conversationId: CONV_A,
      guestText: "What time is check-in?",
      topicKey: "checkin_time",
      model: { confident: true, checks: [], body: "From 15:00" },
      now: NOW,
      record: { runId: "run-new", confidence: 0.9, promptVersion: "v1" },
    });
    expect(result.decision.action).toBe("draft");
    expect(result.handoff).toBeNull();
    const run = service.tables.ai_runs.find((row) => row.id === "run-new");
    expect(run).toMatchObject({
      organization_id: ORG_A,
      kind: "draft",
      conversation_id: CONV_A,
      kb_item_ids: ["kb-a"],
      kb_evidence: [{ id: "kb-a", topicKey: "checkin_time", scope: "org", buildingId: null, roomId: null }],
      decision: "draft",
      outcome: "to_review",
    });
    expect(run?.decision_reasons).toEqual(expect.arrayContaining(["policy_not_auto"]));
    // 결과에는 근거 id · 주제 · 범위만 — KB 원문은 돌려주지 않는다.
    expect(result.evidence).toEqual([{ id: "kb-a", topicKey: "checkin_time", scope: "org", buildingId: null, roomId: null }]);
    expect(JSON.stringify(result.evidence)).not.toContain("text");
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
  });

  it("보내지 않는 모드(openHandoff: false)는 넘김이어도 대기함을 열지 않는다", async () => {
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: null, model: null, now: NOW, openHandoff: false,
    });
    expect(result.decision.action).toBe("handoff");
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
  });

  it("보내지 않는 모드 기록은 handed_off 가 아니다(결과 없음 = null)", async () => {
    await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: "refund", model: null, now: NOW,
      openHandoff: false, record: { runId: "run-dry" },
    });
    expect(service.tables.ai_runs.find((row) => row.id === "run-dry")).toMatchObject({ decision: "handoff", outcome: null });
  });

  it("넘김을 먼저 열고 성공해야 handed_off 로 기록 · 열기 실패면 failed 로 남기고 오류를 던진다", async () => {
    await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: "refund", model: null, now: NOW, record: { runId: "run-ok" },
    });
    expect(service.tables.ai_runs.find((row) => row.id === "run-ok")).toMatchObject({ decision: "handoff", outcome: "handed_off" });

    openOrMergeHandoff.mockRejectedValueOnce(new Error("handoff boom"));
    await expect(
      runAiDecision(service.client as never, {
        organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: "refund", model: null, now: NOW, record: { runId: "run-fail" },
      }),
    ).rejects.toThrow("handoff boom");
    expect(service.tables.ai_runs.find((row) => row.id === "run-fail")).toMatchObject({ decision: "handoff", outcome: "failed" });
  });

  function failRunInsert() {
    const realFrom = service.client.from;
    service.client.from = (table: string) =>
      table === "ai_runs" ? ({ insert: async () => ({ data: null, error: { code: "XX000" } }) } as never) : realFrom(table);
  }

  it("대기함을 연 뒤 기록만 실패하면 던지지 않고 넘김 결과를 돌려준다(다시 시도해 count 가 또 오르지 않게)", async () => {
    failRunInsert();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: "refund", model: null, now: NOW, record: { runId: "run-x" },
    });
    expect(result.handoff).toMatchObject({ id: "h-1" });
    expect(openOrMergeHandoff).toHaveBeenCalledTimes(1);
    expect(logged).toHaveBeenCalledWith("[ai-decide] run record failed", { code: "XX000" });
    logged.mockRestore();
  });

  it("열기 오류와 기록 오류가 둘 다 나면 열기 오류를 던진다(기록 오류는 로그)", async () => {
    failRunInsert();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    openOrMergeHandoff.mockRejectedValueOnce(new Error("handoff boom"));
    await expect(
      runAiDecision(service.client as never, {
        organizationId: ORG_A, conversationId: CONV_A, guestText: "환불해 주세요", topicKey: "refund", model: null, now: NOW, record: { runId: "run-y" },
      }),
    ).rejects.toThrow("handoff boom");
    expect(logged).toHaveBeenCalledWith("[ai-decide] run record failed", { code: "XX000" });
    logged.mockRestore();
  });

  it("넘김이 아닌데 기록이 실패하면 오류를 던진다(아무것도 남지 않아 다시 시도해도 안전)", async () => {
    failRunInsert();
    await expect(
      runAiDecision(service.client as never, {
        organizationId: ORG_A, conversationId: CONV_A, guestText: "What time is check-in?", topicKey: "checkin_time",
        model: { confident: true, checks: [], body: "From 15:00" }, now: NOW, record: { runId: "run-z" },
      }),
    ).rejects.toThrow("ai run record failed: XX000");
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
  });

  it("주제를 모르면 KB 를 검색하지 않고 근거도 기록하지 않는다", async () => {
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Hello", topicKey: null, model: null, now: NOW, record: { runId: "run-unknown" },
    });
    expect(service.rpcCalls.filter((call) => call.name === "ai_kb_search")).toHaveLength(0);
    expect(result.decision).toMatchObject({ action: "handoff", evidenceIds: [], handoff: { reasonCode: "no_evidence" } });
    expect(service.tables.ai_runs.find((row) => row.id === "run-unknown")).toMatchObject({ kb_item_ids: [], kb_evidence: [] });
  });

  it("예약이 이어지지 않은 대화는 문의 손님 — 검색도 inquiry 로 · 확정 손님용 근거로 답하지 않음", async () => {
    const conv = service.tables.guest_conversations.find((row) => row.id === CONV_A);
    if (conv) conv.reservation_id = null;
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "What time is check-in?", topicKey: "checkin_time",
      model: { confident: true, checks: [], body: "From 15:00" }, now: NOW,
    });
    expect(service.rpcCalls.find((call) => call.name === "ai_kb_search")?.args).toMatchObject({ p_audience: "inquiry" });
    expect(result.decision.action).toBe("handoff");
    expect(result.decision.reasons).toContain("no_evidence");
  });

  it.each([
    ["Beds24 문의", { status: "inquiry" }, "inquiry"],
    ["Beds24 요청", { status: 3 }, "inquiry"],
    ["원본 상태 없음(판매 캘린더에선 확정)", {}, "booked"],
    ["Beds24 확정", { status: "confirmed" }, "booked"],
  ])("이어진 예약의 원본 상태로 판정 — %s", async (_label, rawPayload, audience) => {
    const res = service.tables.reservations.find((row) => row.id === "res-a");
    if (res) res.raw_payload = rawPayload;
    await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "What time is check-in?", topicKey: "checkin_time",
      model: { confident: true, checks: [], body: "From 15:00" }, now: NOW,
    });
    expect(service.rpcCalls.find((call) => call.name === "ai_kb_search")?.args).toMatchObject({ p_audience: audience });
  });

  it("보낸 메시지를 같은 회사 run 에만 잇는다", async () => {
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a2", runId: "run-b" })).toBe(false);
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a2", runId: "run-a" })).toBe(true);
    expect(service.tables.guest_messages.find((row) => row.id === "m-a2")?.ai_run_id).toBe("run-a");
    // 이미 이어진 메시지는 바꾸지 않는다.
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a1", runId: "run-a" })).toBe(false);
  });

  it("다른 대화의 run · 손님 메시지에는 잇지 않는다", async () => {
    service.tables.ai_runs.push({ id: "run-other-conv", organization_id: ORG_A, conversation_id: "ac0c0000-0000-4000-8000-0000000000ff", decision: "draft", kb_evidence: [] });
    service.tables.ai_runs.push({ id: "run-no-conv", organization_id: ORG_A, conversation_id: null, decision: "draft", kb_evidence: [] });
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a2", runId: "run-other-conv" })).toBe(false);
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a2", runId: "run-no-conv" })).toBe(false);
    expect(await linkMessageToRun(service.client as never, { organizationId: ORG_A, messageId: "m-a3", runId: "run-a" })).toBe(false);
    expect(service.tables.guest_messages.find((row) => row.id === "m-a2")?.ai_run_id).toBeNull();
    expect(service.tables.guest_messages.find((row) => row.id === "m-a3")?.ai_run_id).toBeNull();
  });

  it("연속 자동 수 · 마지막 사람 답", () => {
    expect(hostRunStats([
      { origin: "ai_auto", sent_at: "3" },
      { origin: "ai_auto", sent_at: "2" },
      { origin: "auto_rule", sent_at: "1.5" },
      { origin: "staff", sent_at: "1" },
      { origin: "ai_auto", sent_at: "0" },
    ])).toEqual({ consecutiveAutoCount: 2, lastHumanReplyAt: "1" });
    expect(hostRunStats([])).toEqual({ consecutiveAutoCount: 0, lastHumanReplyAt: null });
  });

  it("origin 이 없는 답(채널에서 직원이 직접 보냄)도 사람 답 — 연속 자동 수를 끊고 human_active 기준이 된다", () => {
    expect(hostRunStats([
      { origin: "ai_auto", sent_at: "3" },
      { origin: null, sent_at: "2" },
      { origin: "ai_auto", sent_at: "1" },
    ])).toEqual({ consecutiveAutoCount: 1, lastHumanReplyAt: "2" });
  });

  it("채널 직접 답 직후엔 human_active 로 자동 안 됨", async () => {
    service.tables.ai_org_settings.push({ organization_id: ORG_A, enabled: true, paused_at: null, human_active_minutes: 30, max_consecutive_auto: 3, access_info_days_before: 1 });
    service.tables.ai_auto_policies.push({ organization_id: ORG_A, topic_key: "checkin_time", building_id: null, channel: null, mode: "auto" });
    service.tables.guest_messages.push({ id: "m-a4", organization_id: ORG_A, conversation_id: CONV_A, direction: "host", origin: null, ai_run_id: null, sent_at: "2026-12-15T02:50:00.000Z" });
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "What time is check-in?", topicKey: "checkin_time",
      model: { confident: true, checks: [], body: "From 15:00" }, now: NOW,
    });
    expect(result.decision.reasons).toContain("human_active");
    expect(result.decision.action).toBe("draft");
  });
});

describe("출처 읽기 액션 권한", () => {
  it("보기 권한 없으면 forbidden · 있으면 이 회사 대화 출처만", async () => {
    session = sessionFor("staff");
    expect(await getConversationProvenance(CONV_A)).toEqual({ ok: false, error: "forbidden" });
    session = sessionFor("manager");
    const result = await getConversationProvenance(CONV_A);
    expect(result.ok && result.messages.map((m) => m.messageId).sort()).toEqual(["m-a1", "m-a2"]);
  });
});

describe("E0 결정 4 — 지원 보기는 읽기만", () => {
  const KB_UUID = "ab0c0000-0000-4000-8000-0000000000a1";
  const support = () => sessionFor("admin", { supportMode: { kind: "support" } });

  it("출처 · 근거 칩이 회사 사람과 같다(근거를 비우지 않음)", async () => {
    session = support();
    const result = await getConversationProvenance(CONV_A);
    const first = result.ok ? result.messages.find((m) => m.messageId === "m-a1") : undefined;
    expect(first?.evidence.length).toBeGreaterThan(0);
  });

  it("근거 글 읽기 열림 · 이 회사 항목만", async () => {
    service.tables.knowledge_items.push(kbRow(ORG_A, KB_UUID, "checkin_time"));
    service.tables.knowledge_item_texts = [
      { organization_id: ORG_A, item_id: KB_UUID, lang: "ko", body: "체크인은 15시부터", machine_translated: false },
    ];
    session = support();
    const result = await getEvidenceText(KB_UUID);
    expect(result.ok).toBe(true);
    session = { ...support(), organization: { id: ORG_B } };
    expect(await getEvidenceText(KB_UUID)).toEqual({ ok: false, error: "not_found" });
  });

  it("끄기 · 켜기는 그대로 거부", async () => {
    session = support();
    expect(await pauseConversationAi(CONV_A, null)).toEqual({ ok: false, error: "forbidden" });
    expect(await resumeConversationAi(CONV_A)).toEqual({ ok: false, error: "forbidden" });
  });
});
