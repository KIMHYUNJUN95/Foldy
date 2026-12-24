import { OPEN_AUTO_SETTINGS, openAutoBuildingRow, openAutoQuality } from "@/lib/__tests__/ai-auto-reply/open-gate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const BLD_A = "b0000000-0000-4000-8000-00000000000a";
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
import type { ReferenceComparer } from "@/lib/ai/reference-compare";
import { assistCapReached } from "@/lib/guest-messages/ai-assist-server";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

/** 살아 있는 동의 줄 — AI 로 보내려면 동의 기록이 있어야 한다(51a §12-4, 2026-12-24). */
const liveConsents = (...orgs: string[]) =>
  orgs.flatMap((organization_id) =>
    AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${organization_id}-${kind}`, organization_id, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: null, revoked_by: null })),
  );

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

/** 가짜 저장소 가리기 — 진짜는 DB 안(mask_access_codes). 시험용 방 번호 7390 만 가린다. */
let maskFails = false;
const maskAccessCodes = (args: Record<string, unknown>) =>
  maskFails
    ? { data: null, error: { code: "vault_down" } }
    : { data: (args.p_texts as string[]).map((text) => text.replace(/7390/g, "{entry_code_room}")), error: null };

function setup(opts: { autoSend?: boolean; kb?: boolean } = {}) {
  service = createFakeSupabase(
    {
      organizations: [{ id: ORG_A, timezone: "Asia/Tokyo" }, { id: ORG_B, timezone: "Asia/Tokyo" }],
      guest_conversations: [
        { id: CONV_A, organization_id: ORG_A, channel: "airbnb", check_in_date: "2026-12-20", check_out_date: "2026-12-23", ai_paused_until: null, last_guest_at: null, property_id: "prop-a", room_id: null, reservation_id: "res-a", guest_name: "Emma Stone" },
      ],
      ai_consents: liveConsents(ORG_A),
      ai_org_settings: [{ organization_id: ORG_A, enabled: true, paused_at: null, human_active_minutes: 30, max_consecutive_auto: 3, access_info_days_before: 1, reference_auto_send: opts.autoSend ?? false, ...OPEN_AUTO_SETTINGS }],
      // 자동 응답 조건은 열어 둔다(51d) — 이 파일은 근거 · 자료 판정을 본다.
      ai_auto_building_settings: [openAutoBuildingRow(ORG_A, BLD_A)],
      properties: [{ id: "prop-a", organization_id: ORG_A, building_id: BLD_A }],
      buildings: [{ id: BLD_A, organization_id: ORG_A, name: "A" }],
      reservations: [{ id: "res-a", organization_id: ORG_A, status: "confirmed", raw_payload: { status: "confirmed" } }],
      guest_messages: [],
      ai_auto_policies: [{ organization_id: ORG_A, topic_key: "parking", building_id: null, channel: null, mode: "auto" }],
      knowledge_topics_custom: [],
      knowledge_items: opts.kb ? [{ id: "kb-p", organization_id: ORG_A, topic_key: "parking", status: "approved" }] : [],
      knowledge_source_chunks: [chunk(ORG_A, "c-hi", 0.82), chunk(ORG_A, "c-lo", 0.3), chunk(ORG_B, "c-b", 0.99)],
      ai_runs: [],
    },
    { ai_kb_search: kbSearch, ai_reference_search: referenceSearch, mask_access_codes: maskAccessCodes, ai_auto_quality: openAutoQuality(ORG_A, ["parking"]) },
  );
}

afterEach(() => vi.unstubAllEnvs());

type CompareCall = { system: string; user: string };
let compareCalls: CompareCall[];
/** 가짜 비교 공급자 — 실제 외부 호출 없음. */
function comparer(differs: boolean | "fail" | "throw", costMicroUsd = 700): ReferenceComparer {
  return async (prompt) => {
    compareCalls.push({ system: prompt.system.text, user: prompt.user.text });
    const usage = { model: "claude-test", inputTokens: 300, outputTokens: 20, costMicroUsd };
    if (differs === "throw") throw new Error("timeout");
    return differs === "fail" ? { ok: false, ...usage } : { ok: true, differs, ...usage };
  };
}

const model = { confident: true, checks: [], body: "No parking on site." };

beforeEach(() => {
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
  vi.stubEnv("GUEST_AI_AUTO_SEND_ENABLED", "1");
  capReached = false;
  maskFails = false;
  compareCalls = [];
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

  it("KB 답이 있고 비교에서 내용이 다르면 KB 가 이기고 「자료와 다름」 표시 · 둘 다 기록", async () => {
    setup({ kb: true });
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Is there parking?", topicKey: "parking", model, now: NOW,
      record: { runId: "run-2" }, compare: comparer(true),
    });
    expect(result.decision).toMatchObject({ action: "auto", evidenceIds: ["kb-p"], referenceIds: ["c-hi"], referenceConflict: true });
    const run = service.tables.ai_runs.find((row) => row.id === "run-2");
    expect(run?.kb_item_ids).toEqual(["kb-p"]);
    expect(run?.reference_chunk_ids).toEqual(["c-hi"]);
    expect(run?.decision_reasons).toEqual(["reference_conflict"]);
    expect((run?.kb_evidence as unknown[]).length).toBe(2);
  });

  it("저장소 방 번호는 질문 임베딩(Voyage) 전에 가린다 — 가리기 실패면 자료 검색 없음", async () => {
    setup();
    await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Door code 7390 does not work, parking?", topicKey: null, model, now: NOW, openHandoff: false,
    });
    expect(JSON.stringify(embedTexts.mock.calls[0][0])).not.toContain("7390");
    embedTexts.mockClear();
    maskFails = true;
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const result = await runAiDecision(service.client as never, {
      organizationId: ORG_A, conversationId: CONV_A, guestText: "Door code 7390?", topicKey: null, model, now: NOW, openHandoff: false,
    });
    expect(embedTexts).not.toHaveBeenCalled();
    expect(result.references).toEqual([]);
    expect(JSON.stringify(logged.mock.calls)).not.toContain("7390");
    logged.mockRestore();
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

describe("② 「자료와 다름」 — AI 비교로 실제로 다를 때만", () => {
  const run = (compare: ReferenceComparer, runId?: string, org = ORG_A) =>
    runAiDecision(service.client as never, {
      organizationId: org, conversationId: CONV_A, guestText: "Is there parking?", topicKey: "parking", model, now: NOW, compare,
      ...(runId ? { record: { runId } } : {}),
    });
  const compareRows = () => service.tables.ai_runs.filter((row) => row.kind === "kb_extract" && row.prompt_version === "reference_compare_v1");

  it("같다고 나오면 표시 없음 · 자료 대목도 기록하지 않음(KB 가 이김)", async () => {
    setup({ kb: true });
    const result = await run(comparer(false), "run-s");
    expect(result.decision).toMatchObject({ action: "auto", referenceIds: [], referenceConflict: false });
    expect(service.tables.ai_runs.find((row) => row.id === "run-s")?.reference_chunk_ids).toEqual([]);
  });

  it("비교는 비슷함 높은 대목만 · 가린 글만 · 자료 글을 데이터 경계로 감싼다", async () => {
    setup({ kb: true });
    await run(comparer(true));
    expect(compareCalls).toHaveLength(1);
    const call = compareCalls[0];
    expect(call.system).toMatch(/data/i);
    expect(call.system).toMatch(/instruction/i);
    expect(call.user).toContain("<reference_excerpt>");
    expect(call.user).toContain("</reference_excerpt>");
    expect(call.user).toContain("<kb_answer>");
  });

  it("비용은 예약 줄(kb_extract)을 먼저 넣고 실제 값으로 정산 · 결과를 남긴다", async () => {
    setup({ kb: true });
    await run(comparer(true, 1234));
    const rows = compareRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ organization_id: ORG_A, cost_micro_usd: 1234, decision_reasons: ["reference_differs"], kb_item_ids: ["kb-p"] });
    // 「30일 3번」 사용 횟수(ai_reference_usage_counts)에 비교 줄이 섞이지 않게 — 대목 해시 · id 는 넣지 않는다(열쇠는 prompt_hash).
    expect(rows[0].reference_chunk_hashes).toBeUndefined();
    expect(rows[0].reference_chunk_ids).toBeUndefined();
    expect(String(rows[0].prompt_hash)).toMatch(/^[0-9a-f]{64}$/);
    // 예약 → 정산 순서(같은 줄을 고침).
    const writes = service.writes.filter((w) => w.table === "ai_runs" && (w.payload as Record<string, unknown>)?.kind !== "draft");
    expect(writes.map((w) => w.op)).toEqual(["insert", "update"]);
  });

  it("같은 KB 항목 + 대목(해시) 결과는 캐시 — 두 번째 판정은 다시 부르지 않는다", async () => {
    setup({ kb: true });
    await run(comparer(true));
    const second = await run(comparer(false));
    expect(compareCalls).toHaveLength(1);
    expect(second.decision.referenceConflict).toBe(true);
  });

  it("다른 회사의 같은 키 캐시는 쓰지 않는다", async () => {
    setup({ kb: true });
    await run(comparer(true));
    const key = compareRows()[0].prompt_hash;
    service.tables.ai_runs = [{ ...compareRows()[0], id: "other", organization_id: ORG_B, prompt_hash: key, decision_reasons: ["reference_same"] }];
    expect((await run(comparer(true))).decision.referenceConflict).toBe(true);
    expect(compareCalls).toHaveLength(2);
  });

  it("비교 실패 · 던짐(시간 초과)이면 표시 없음 · 캐시하지 않음 · 쓴 비용은 기록", async () => {
    setup({ kb: true });
    expect((await run(comparer("fail", 300))).decision.referenceConflict).toBe(false);
    expect(compareRows()[0]).toMatchObject({ cost_micro_usd: 300, outcome: "failed", decision_reasons: [] });
    expect((await run(comparer("throw"))).decision.referenceConflict).toBe(false);
    expect(compareCalls).toHaveLength(2);
  });

  it("회사 예산을 넘었으면 비교하지 않고 표시 없음", async () => {
    setup({ kb: true });
    // 판정 문맥(한도 남음) → 비교 직전 확인(한도 닿음).
    vi.mocked(assistCapReached).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const result = await run(comparer(true));
    expect(compareCalls).toHaveLength(0);
    expect(result.decision.referenceConflict).toBe(false);
    expect(compareRows()).toHaveLength(0);
  });

  it("KB 답이 없으면(자료만) 비교하지 않는다", async () => {
    setup();
    await run(comparer(true));
    expect(compareCalls).toHaveLength(0);
  });

  it("대목마다 차례로 — 부를 때마다 회사 한도를 다시 보고, 닿으면 남은 대목은 비교하지 않는다", async () => {
    setup({ kb: true });
    service.tables.knowledge_source_chunks.push(chunk(ORG_A, "c-hi2", 0.81));
    // 한도 = 비교 한 번 — 앞선 비교의 예약 줄이 보이면 닿음(동시에 돌리면 둘 다 「남음」을 본다).
    vi.mocked(assistCapReached).mockImplementation(async () => compareRows().length > 0);
    try {
      await run(comparer(true));
    } finally {
      vi.mocked(assistCapReached).mockImplementation(async () => capReached);
    }
    expect(compareCalls).toHaveLength(1);
    expect(compareRows()).toHaveLength(1);
  });

  it("같은 열쇠(같은 KB 글 + 같은 대목 해시)는 한 번만 부르고 결과를 두 대목에 같이 쓴다", async () => {
    setup({ kb: true });
    service.tables.knowledge_source_chunks.push({ ...chunk(ORG_A, "c-dup", 0.8), content_hash: "h-c-hi" });
    const result = await run(comparer(true));
    expect(compareCalls).toHaveLength(1);
    expect([...result.decision.referenceIds].sort()).toEqual(["c-dup", "c-hi"]);
  });
});
