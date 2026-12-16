import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const CONV_A = "ac0c0000-0000-4000-8000-00000000000a";
const NOW = new Date("2026-12-15T03:00:00.000Z");

let service: ReturnType<typeof createFakeSupabase>;
let capReached = false;
const embedTexts = vi.fn(async (texts: readonly { text: string }[]) => texts.map(() => [0.1, 0.2]));
const openOrMergeHandoff = vi.fn(async () => ({ id: "h-1", created: true, count: 1, incidentKey: null }));

vi.mock("@/lib/ai-handoffs/server", () => ({ openOrMergeHandoff: (...args: unknown[]) => openOrMergeHandoff(...(args as [])) }));
vi.mock("@/lib/guest-messages/ai-assist-server", () => ({ assistCapReached: vi.fn(async () => capReached) }));
vi.mock("@/lib/guest-messages/ai-config", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/guest-messages/ai-config")>()),
  hasAnthropicKey: () => true,
}));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: (...args: unknown[]) => embedTexts(...(args as [readonly { text: string }[]])) }));

import { runAiDecision } from "@/lib/ai/decide-server";

type Tables = Record<string, Record<string, unknown>[]>;

/** `ai_reference_search` 흉내 — 조직 인자로만 거르고 대목마다 정해 둔 비슷함을 돌려준다. */
function referenceSearch(args: Record<string, unknown>, tables: Tables) {
  const rows = tables.knowledge_source_chunks.filter((row) => row.organization_id === args.p_organization_id);
  return {
    data: rows.map((row) => ({
      chunk_id: row.id,
      source_id: row.source_id,
      title: row.title,
      kind: "file",
      scope: "org",
      body: row.body,
      page: row.page,
      content_hash: row.content_hash,
      similarity: row.similarity,
    })),
    error: null,
  };
}

function kbSearch(args: Record<string, unknown>, tables: Tables) {
  const rows = tables.knowledge_items.filter((row) => row.organization_id === args.p_organization_id);
  return {
    data: rows.map((row) => ({
      item_id: row.id, scope: "org", topic_key: row.topic_key, audience: "booked", building_id: null, room_id: null,
      valid_from: null, valid_until: null, status: "approved", lang: "en", body: "text",
    })),
    error: null,
  };
}

function chunk(org: string, id: string, similarity: number, page: number | null = 3) {
  return { id, organization_id: org, source_id: `src-${id}`, title: "Parking guide", body: "Body", page, content_hash: `h-${id}`, similarity };
}

function setup(opts: { autoSend?: boolean; kb?: boolean } = {}) {
  service = createFakeSupabase(
    {
      organizations: [{ id: ORG_A, timezone: "Asia/Tokyo" }, { id: ORG_B, timezone: "Asia/Tokyo" }],
      guest_conversations: [
        { id: CONV_A, organization_id: ORG_A, channel: "airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", ai_paused_until: null, last_guest_at: null, property_id: null, room_id: null, reservation_id: "res-a", guest_name: "Emma Stone" },
      ],
      ai_org_settings: [{ organization_id: ORG_A, enabled: true, paused_at: null, human_active_minutes: 30, max_consecutive_auto: 3, access_info_days_before: 1, reference_auto_send: opts.autoSend ?? false }],
      properties: [],
      buildings: [],
      reservations: [{ id: "res-a", organization_id: ORG_A, status: "confirmed", raw_payload: { status: "confirmed" } }],
      guest_messages: [],
      ai_auto_policies: [{ organization_id: ORG_A, topic_key: "parking", building_id: null, channel: null, mode: "auto" }],
      knowledge_topics_custom: [],
      knowledge_items: opts.kb ? [{ id: "kb-p", organization_id: ORG_A, topic_key: "parking", status: "approved" }] : [],
      knowledge_source_chunks: [chunk(ORG_A, "c-hi", 0.82), chunk(ORG_A, "c-lo", 0.3), chunk(ORG_B, "c-b", 0.99)],
      ai_runs: [],
    },
    { ai_kb_search: kbSearch, ai_reference_search: referenceSearch },
  );
}

afterEach(() => vi.unstubAllEnvs());

const model = { confident: true, checks: [], body: "No parking on site." };

beforeEach(() => {
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
  capReached = false;
  embedTexts.mockClear();
  openOrMergeHandoff.mockClear();
});

describe("E2-c 서버 판정 — 자료 검색 · 기록", () => {
  it("주제를 몰라도 자료를 검색하고, 자료만 근거면 초안 · 대목 id · 해시 · 스냅샷을 기록한다", async () => {
    setup();
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Hi I'm Emma Stone, is there parking?", topicKey: null, model, now: NOW,
      record: { runId: "run-1" },
    });
    expect(result.decision.action).toBe("draft");
    expect(result.decision.reasons).toEqual(expect.arrayContaining(["reference_only", "reference_not_auto"]));
    expect(openOrMergeHandoff).not.toHaveBeenCalled();
    const search = service.rpcCalls.find((call) => call.name === "ai_reference_search");
    expect((search?.args as Record<string, unknown>).p_organization_id).toBe(ORG_A);
    // 질문 임베딩에는 가린 글만 — 손님 이름이 나가지 않는다.
    expect(JSON.stringify(embedTexts.mock.calls[0][0])).not.toContain("Emma");
    const run = service.tables.ai_runs.find((row) => row.id === "run-1");
    expect(run).toMatchObject({
      reference_chunk_ids: ["c-hi"],
      reference_chunk_hashes: ["h-c-hi"],
      kb_item_ids: [],
      kb_evidence: [{ kind: "reference", id: "c-hi", sourceId: "src-c-hi", title: "Parking guide", page: 3, scope: "org", contentHash: "h-c-hi" }],
      decision: "draft",
    });
    expect(JSON.stringify(run?.kb_evidence)).not.toContain("Body");
    expect(JSON.stringify(result.references)).not.toContain("c-b");
    // 「30일 3번」 후보 확인은 이 판정의 대목 해시만.
    const usage = service.rpcCalls.find((call) => call.name === "ai_reference_usage_counts");
    expect((usage?.args as Record<string, unknown>).p_hashes).toEqual(["h-c-hi"]);
  });

  it("회사가 reference_auto_send 를 켜면 자료만 근거여도 자동 판정", async () => {
    setup({ autoSend: true });
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Is there parking?", topicKey: "parking", model, now: NOW,
    });
    expect(result.decision.reasons).toEqual(["reference_only"]);
    expect(result.decision.action).toBe("auto");
  });

  it("KB 답이 있으면 KB 가 이기고 「자료와 다름」 표시 · 둘 다 기록", async () => {
    setup({ kb: true });
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Is there parking?", topicKey: "parking", model, now: NOW,
      record: { runId: "run-2" },
    });
    expect(result.decision).toMatchObject({ action: "auto", evidenceIds: ["kb-p"], referenceIds: ["c-hi"], referenceConflict: true });
    const run = service.tables.ai_runs.find((row) => row.id === "run-2");
    expect(run?.kb_item_ids).toEqual(["kb-p"]);
    expect(run?.reference_chunk_ids).toEqual(["c-hi"]);
    expect(run?.decision_reasons).toEqual(["reference_conflict"]);
    expect((run?.kb_evidence as unknown[]).length).toBe(2);
  });

  it("회사 AI 한도를 다 쓰면 질문 임베딩 · 자료 검색을 하지 않는다", async () => {
    setup();
    capReached = true;
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Is there parking?", topicKey: null, model, now: NOW, openHandoff: false,
    });
    expect(embedTexts).not.toHaveBeenCalled();
    expect(service.rpcCalls.filter((call) => call.name === "ai_reference_search")).toHaveLength(0);
    expect(result.decision.action).toBe("handoff");
  });

  it("자료 검색이 실패하면 자료 없음으로(판정은 넘김) — 던지지 않는다", async () => {
    setup();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    embedTexts.mockRejectedValueOnce(new Error("voyage down"));
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Is there parking?", topicKey: null, model, now: NOW, openHandoff: false,
    });
    expect(result.decision.action).toBe("handoff");
    expect(result.references).toEqual([]);
    logged.mockRestore();
  });
});
