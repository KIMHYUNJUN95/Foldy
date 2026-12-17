import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
const model = vi.hoisted(() => ({ call: vi.fn() }));
const info = vi.hoisted(() => ({ buildings: [] as unknown[] }));
vi.mock("@/lib/ai/providers/text-model", async (load) => ({ ...(await load<object>()), callGuestJsonModel: model.call }));
vi.mock("@/lib/guest-messages/guest-info-server", async (load) => ({ ...(await load<object>()), loadBuildingGuestInfos: async () => info.buildings }));
import { emptyGuestInfo } from "@/lib/guest-messages/guest-info-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { runCandidateExtraction, startCandidateRun } from "@/lib/guest-messages/reply-candidates-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const BUILDINGS = Array.from({ length: 10 }, (_, index) => `B${index}`);
const NOW = new Date("2026-12-16T03:00:00Z");
const localized = { ko: "로비에 맡겨 주세요", ja: "ロビーへどうぞ", en: "Leave it in the lobby" };

function make() {
  return createFakeSupabase({
    ai_org_settings: [{ organization_id: ORG, enabled: true, paused_at: null }],
    ai_consents: [] as Record<string, unknown>[],
    organization_settings: [],
    guest_message_saved_replies: [],
    guest_saved_reply_embeddings: [],
    guest_conversations: [],
    guest_reply_candidates: [{ id: "old", organization_id: ORG, run_id: "r0", kind: "guest_info", status: "pending" }],
    guest_reply_candidate_runs: [{ id: "r1", organization_id: ORG, status: "running", error_key: null }],
    guest_reply_pairs: BUILDINGS.flatMap((name) =>
      Array.from({ length: 12 }, (_, n) => ({ id: `${name}-${n}`, organization_id: ORG, conversation_id: `c-${name}-${n}`, property_name: name, asked_at: "2026-12-01T00:00:00Z", reply_text: "로비에 맡겨 주세요", embedding: null })),
    ),
  }, { guest_reply_candidate_run_start_v2: () => ({ data: [{ outcome: "started", run_id: "r2" }], error: null }) });
}

const revokedPast = { id: "p", organization_id: ORG, kind: "past_conversation_use", text_version: AI_CONSENT_VERSIONS.past_conversation_use, signed_at: "2026-12-01T00:00:00Z", signed_by: null, revoked_at: "2026-12-16T03:00:01Z", revoked_by: null };

const answer = {
  ok: true, inputTokens: 10, outputTokens: 10, costMicroUsd: 100,
  parsed: { fields: [{ field: "luggage", options: [{ value: localized, support: Array.from({ length: 12 }, (_, n) => n) }] }] },
};

describe("밤 후보 찾기 — 도는 중 멈춤", () => {
  beforeEach(() => {
    vi.stubEnv("GUEST_AI_FAKE", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    model.call.mockReset();
    info.buildings = BUILDINGS.map((canonicalName) => ({ canonicalName, sharedAccess: [], guestInfo: emptyGuestInfo() }));
  });

  it("지난 대화 동의를 거둔 회사는 시작하지 않는다 — 기록이 없는 회사는 예전처럼", async () => {
    vi.stubEnv("VOYAGE_API_KEY", "test");
    const fake = make();
    expect(await startCandidateRun(fake.client as never, ORG, "u1", NOW)).toEqual({ ok: true, runId: "r2" });
    fake.rpcCalls.length = 0;
    fake.tables.ai_consents.push(revokedPast);
    expect(await startCandidateRun(fake.client as never, ORG, "u1", NOW)).toEqual({ ok: false, error: "consent_required" });
    expect(fake.rpcCalls).toEqual([]);
  });

  it.each([
    ["멈춤", { paused_at: "2026-12-16T03:00:01Z" }],
    ["끄기", { enabled: false }],
    ["지난 대화 동의 거둠", null],
  ])("%s — 이미 나간 호출 뒤로는 부르지 않고, 만든 후보와 예전 후보를 둔다", async (_name, patch) => {
    const fake = make();
    model.call.mockImplementation(async () => {
      if (patch) Object.assign(fake.tables.ai_org_settings[0], patch);
      else if (fake.tables.ai_consents.length === 0) fake.tables.ai_consents.push(revokedPast);
      return answer;
    });
    await runCandidateExtraction(fake.client as never, ORG, "r1", NOW);
    expect(model.call.mock.calls.length).toBeGreaterThan(0);
    expect(model.call.mock.calls.length).toBeLessThanOrEqual(4);
    const rows = fake.tables.guest_reply_candidates;
    expect(rows.some((row) => row.id === "old")).toBe(true);
    expect(rows.filter((row) => row.run_id === "r1")).toHaveLength(model.call.mock.calls.length);
    expect(fake.tables.guest_reply_candidate_runs[0]).toMatchObject({ status: "failed", error_key: "unavailable", cost_micro_usd: 100 * model.call.mock.calls.length });
  });

  it("켜진 채면 모든 건물을 보고 예전 후보를 치운다", async () => {
    const fake = make();
    model.call.mockResolvedValue(answer);
    await runCandidateExtraction(fake.client as never, ORG, "r1", NOW);
    expect(model.call).toHaveBeenCalledTimes(10);
    expect(fake.tables.guest_reply_candidates.some((row) => row.id === "old")).toBe(false);
    expect(fake.tables.guest_reply_candidate_runs[0]).toMatchObject({ status: "done" });
  });

  it("DB 가 넣기를 버리면(호출 사이에 동의를 거둠) 만든 수로 세지 않는다 — 예전 후보를 지우지 않는다", async () => {
    const fake = make();
    model.call.mockResolvedValue(answer);
    const from = fake.client.from;
    const dropping = {
      ...fake.client,
      from(table: string) {
        const query = from(table);
        if (table !== "guest_reply_candidates") return query;
        const insert = query.insert;
        query.insert = () => insert([]);
        return query;
      },
    };
    model.call.mockResolvedValueOnce({ ok: false, error: "failed", inputTokens: 0, outputTokens: 0, costMicroUsd: 0 });
    await runCandidateExtraction(dropping as never, ORG, "r1", NOW);
    expect(fake.tables.guest_reply_candidate_runs[0]).toMatchObject({ status: "failed" });
    expect(fake.tables.guest_reply_candidates.map((row) => row.id)).toEqual(["old"]);
  });
});
