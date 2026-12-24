/** 해외 처리 동의를 거둔 회사의 글이 Voyage · Claude 로 나가지 않는다 + 남길 수 없는 질문 숫자의 짧은 기억(51a §12-4). */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/access-codes-server", async (load) => ({ ...(await load<object>()), maskStoredAccessCodes: async (_s: unknown, _o: string, texts: string[]) => texts }));
vi.mock("@/lib/buildings/catalog", async (load) => ({
  ...(await load<object>()),
  getOrgBuildingCatalog: async () => ({ lookup: () => null }),
  getOrgBuildingNameSets: async () => [],
  getOrgBuildingNames: async () => new Map(),
}));
vi.mock("@/lib/ai/providers/embeddings", () => ({ embedTexts: vi.fn() }));
vi.mock("@/lib/ai/providers/text-model", async (load) => ({ ...(await load<object>()), callGuestJsonModel: vi.fn() }));

import { embedTexts } from "@/lib/ai/providers/embeddings";
import { callGuestJsonModel } from "@/lib/ai/providers/text-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { GUEST_AI_CONFIG } from "@/lib/guest-messages/ai-config";
import { buildAssistDraft, ensureQuestionEmbedding, savedReplyVectors } from "@/lib/guest-messages/ai-assist-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const consent = (patch: Record<string, unknown> = {}, kind: "overseas_processing" | "past_conversation_use" = "overseas_processing") => ({
  id: `k-${Math.random()}`, organization_id: ORG, kind, text_version: AI_CONSENT_VERSIONS[kind],
  signed_at: "2026-12-01T00:00:00Z", signed_by: "u1", revoked_at: null, revoked_by: null, ...patch,
});
const revoked = { revoked_at: "2026-12-16T00:00:00Z", revoked_by: "u1" };
const conversation = { id: "c1", organization_id: ORG, channel: "airbnb", can_reply: true, status: "open", reservation_id: null, provider_booking_id: "", guest_name: null, property_name: null } as never;
const question = (id: string, body = "Is there parking?") => ({ id, body, sent_at: "2026-12-16T01:00:00Z", direction: "guest" }) as never;
const embed = vi.mocked(embedTexts);

/** 지난 대화 동의를 거둔 회사 — DB 트리거가 줄을 조용히 버린다(오류 없이 0줄). */
function dropPairs(fake: ReturnType<typeof createFakeSupabase>) {
  const from = fake.client.from;
  return {
    ...fake.client,
    from(table: string) {
      const query = from(table);
      if (table === "guest_reply_pairs") query.upsert = (() => ({ select: async () => ({ data: [], error: null }) })) as never;
      return query;
    },
  } as never;
}

beforeEach(() => {
  embed.mockReset();
  embed.mockImplementation(async (texts) => texts.map(() => Array.from({ length: GUEST_AI_CONFIG.embedDim }, () => 0.5)));
});

describe("질문 숫자", () => {
  it("DB 에 남지 않는 회사는 같은 질문을 다시 열어도 Voyage 를 한 번만 부른다 — 글 · 회사가 다르면 따로", async () => {
    const db = dropPairs(createFakeSupabase({ guest_reply_pairs: [], ai_consents: [consent(), { ...consent(), organization_id: ORG_B }, consent(revoked, "past_conversation_use")] }));
    const first = await ensureQuestionEmbedding(db, ORG, conversation, question("m1"), [], []);
    expect(await ensureQuestionEmbedding(db, ORG, conversation, question("m1"), [], [])).toEqual(first);
    expect(embed).toHaveBeenCalledTimes(1);
    await ensureQuestionEmbedding(db, ORG, conversation, question("m1", "Is there a gym?"), [], []);
    await ensureQuestionEmbedding(db, ORG_B, conversation, question("m1"), [], []);
    expect(embed).toHaveBeenCalledTimes(3);
  });

  it("30분이 지나면 다시 만든다", async () => {
    vi.useFakeTimers({ now: new Date("2026-12-16T02:00:00Z"), toFake: ["Date"] });
    try {
      const db = dropPairs(createFakeSupabase({ guest_reply_pairs: [], ai_consents: [consent()] }));
      await ensureQuestionEmbedding(db, ORG, conversation, question("ttl"), [], []);
      vi.setSystemTime(new Date("2026-12-16T02:31:00Z"));
      await ensureQuestionEmbedding(db, ORG, conversation, question("ttl"), [], []);
      expect(embed).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("해외 처리 동의를 거뒀거나 기록이 없으면 부르지 않는다 · 옛 판 동의는 부른다", async () => {
    const fake = createFakeSupabase({ guest_reply_pairs: [], ai_consents: [consent(revoked)] });
    expect(await ensureQuestionEmbedding(fake.client as never, ORG, conversation, question("m2"), [], [])).toBeNull();
    fake.tables.ai_consents = [];
    expect(await ensureQuestionEmbedding(fake.client as never, ORG, conversation, question("m2"), [], [])).toBeNull();
    fake.tables.ai_consents = [{ ...consent(), organization_id: ORG_B }];
    expect(await ensureQuestionEmbedding(fake.client as never, ORG, conversation, question("m2"), [], [])).toBeNull();
    expect(embed).not.toHaveBeenCalled();
    fake.tables.ai_consents = [{ ...consent(), text_version: "2020-01-01" }];
    expect(await ensureQuestionEmbedding(fake.client as never, ORG, conversation, question("m2"), [], [])).not.toBeNull();
    expect(fake.tables.guest_reply_pairs).toHaveLength(1);
  });
});

describe("저장된 답장 숫자", () => {
  it("거둔 동안 건너뛰고, 다시 동의하면 빠진 것이 채워진다", async () => {
    const replies = [{ id: "r1", title: "주차", bodies: { ko: "없어요", ja: "", en: "" } }] as never;
    const fake = createFakeSupabase({ guest_saved_reply_embeddings: [], ai_consents: [consent(revoked)] });
    expect((await savedReplyVectors(fake.client as never, ORG, replies)).size).toBe(0);
    expect(embed).not.toHaveBeenCalled();
    fake.tables.ai_consents.push(consent());
    expect((await savedReplyVectors(fake.client as never, ORG, replies)).size).toBe(1);
    expect(fake.tables.guest_saved_reply_embeddings).toHaveLength(1);
  });
});

describe("초안", () => {
  it("준비하는 사이 거두면 모델을 부르지 않고 잡아 둔 비용을 0 으로 닫는다", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("VOYAGE_API_KEY", "test");
    vi.stubEnv("GUEST_AI_FAKE", "");
    const fake = createFakeSupabase(
      {
        ai_org_settings: [{ organization_id: ORG, enabled: true, paused_at: null }], ai_consents: [consent()], organization_settings: [],
        organizations: [{ id: ORG, name: "Sunrise" }], guest_conversations: [], guest_reply_pairs: [], guest_saved_reply_embeddings: [], guest_reply_assist_events: [],
        guest_messages: [{ id: "q1", organization_id: ORG, conversation_id: "c1", direction: "guest", body: "Is there parking?", sent_at: "2026-12-16T01:00:00Z" }],
      },
      {
        guest_reply_assist_reserve_v2: (args, tables) => {
          tables.guest_reply_assist_events.push({ organization_id: ORG, draft_id: args.p_draft_id, kind: "pending", cost_micro_usd: 9 });
          Object.assign(tables.ai_consents[0], revoked);
          return { data: true, error: null };
        },
      },
    );
    const result = await buildAssistDraft(fake.client as never, ORG, conversation, { userId: "u1", lang: "ko", canSeeCodes: false } as never);
    expect(result).toEqual({ ok: false, errorKey: "consent_required" });
    expect(callGuestJsonModel).not.toHaveBeenCalled();
    expect(fake.tables.guest_reply_assist_events[0]).toMatchObject({ kind: "failed", cost_micro_usd: 0 });
    vi.unstubAllEnvs();
  });

  it.each([
    ["기록 없음", [], false],
    ["다른 회사의 동의뿐", [{ ...consent(), organization_id: ORG_B }], false],
    ["옛 판 동의", [{ ...consent(), text_version: "2020-01-01" }], true],
  ] as const)("켜진 회사의 해외 처리 동의 — %s", async (_name, consents, runs) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "test");
    vi.stubEnv("VOYAGE_API_KEY", "test");
    vi.stubEnv("GUEST_AI_FAKE", "");
    vi.mocked(callGuestJsonModel).mockClear();
    const fake = createFakeSupabase(
      {
        ai_org_settings: [{ organization_id: ORG, enabled: true, paused_at: null }], ai_consents: [...consents], organization_settings: [],
        organizations: [{ id: ORG, name: "Sunrise" }], guest_conversations: [], guest_reply_pairs: [], guest_saved_reply_embeddings: [], guest_reply_assist_events: [],
        guest_messages: [{ id: "q1", organization_id: ORG, conversation_id: "c1", direction: "guest", body: "Is there parking?", sent_at: "2026-12-16T01:00:00Z" }],
      },
      { guest_reply_assist_reserve_v2: () => ({ data: true, error: null }) },
    );
    // 모델 흉내는 답을 주지 않는다 — 여기서는 불렀는지만 본다.
    const result = await buildAssistDraft(fake.client as never, ORG, conversation, { userId: "u1", lang: "ko", canSeeCodes: false } as never).catch(() => null);
    if (runs) {
      expect(callGuestJsonModel).toHaveBeenCalled();
    } else {
      // 화면이 까닭을 말할 수 있게 이유를 주고, 한도를 잡기 전에 막아 0원 실패 줄을 쌓지 않는다.
      expect(result).toEqual({ ok: false, errorKey: "consent_required" });
      expect(fake.rpcCalls.map((call) => call.name)).not.toContain("guest_reply_assist_reserve_v2");
      expect(fake.tables.guest_reply_assist_events).toHaveLength(0);
      expect(callGuestJsonModel).not.toHaveBeenCalled();
      expect(embed).not.toHaveBeenCalled();
    }
    vi.unstubAllEnvs();
  });
});
