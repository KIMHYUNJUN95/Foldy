import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
import { normalizeYuraEvidence, type YuraOwner } from "@/lib/ai-yura/chat/chat-model";
import { appendYuraTurn, type YuraChatDb } from "@/lib/ai-yura/chat/chat-store";

/** 「유라에게 묻기」 Y2 — 질문과 답을 한 번에 저장(반쪽 없음) · 근거 카드 모양. 문서 51b §5. */

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const CID = "20000000-0000-4000-8000-000000000001";
const NEW_CID = "20000000-0000-4000-8000-000000000009";
const RUN = "40000000-0000-4000-8000-000000000001";
const anna: YuraOwner = { organizationId: ORG_A, userId: ANNA };
const ben: YuraOwner = { organizationId: ORG_A, userId: BEN };

type Row = Record<string, unknown>;
function setup(conversations: Row[] = [], failTable?: string) {
  const fake = createFakeSupabase({ yura_conversations: conversations, yura_messages: [] });
  const failing = { data: null, error: { code: "57014" } };
  const brokenQuery: Record<string, unknown> = { then: (resolve: (v: typeof failing) => unknown) => Promise.resolve(resolve(failing)) };
  for (const name of ["select", "insert", "update", "delete", "eq", "single", "maybeSingle"]) brokenQuery[name] = () => brokenQuery;
  const real = fake.client as unknown as { from: (t: string) => { insert: (payload: Row) => unknown } };
  const service = {
    from: (table: string) => {
      if (table === failTable) return brokenQuery;
      const query = real.from(table);
      if (table !== "yura_conversations") return query;
      // 실제 DB 는 uuid 를 붙인다 — 가짜는 "id-1" 을 붙이므로 새 대화에만 uuid 를 넣어 준다.
      const insert = query.insert.bind(query);
      query.insert = (payload: Row) => insert({ ...payload, id: NEW_CID });
      return query;
    },
  };
  const db = { read: fake.client, service } as unknown as YuraChatDb;
  return { db, fake };
}
const own = (over: Row = {}): Row => ({ id: CID, organization_id: ORG_A, user_id: ANNA, title: "", archived_at: null, favorited_at: null, last_message_at: "2026-12-20T00:00:00.000Z", created_at: "2026-12-19T00:00:00.000Z", ...over });
const evidence = [{ href: "/admin/cleaning", kind: "cleaning", label: "2026-12-22", params: { date: "2026-12-22" } }];
const turn = { aiRunId: RUN, answer: "오늘 체크인은 3건이에요.", context: { kind: "reservation", id: "r-1" }, evidence, question: "오늘 체크인 몇 건?" };

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("근거 카드 모양", () => {
  it("가리키는 값만 남긴다 — 종류 · 이름 · 갈 곳 · 조건", () => {
    expect(normalizeYuraEvidence([{ ...evidence[0], body: "본문 사본" }])).toEqual(evidence);
    expect(normalizeYuraEvidence([{ id: "k-1", kind: "kb_item" }])).toEqual([{ id: "k-1", kind: "kb_item" }]);
  });
  it("갈 곳은 앱 안의 관리자 · 모바일 화면뿐이다", () => {
    for (const href of ["https://evil.example/x", "//evil.example", "/api/admin/x", "javascript:alert(1)", "/admin/../api", "/admin/x?y=1", ""]) {
      expect(normalizeYuraEvidence([{ ...evidence[0], href }])).toBeUndefined();
    }
    expect(normalizeYuraEvidence([{ ...evidence[0], href: "/mobile/cleaning" }])?.[0].href).toBe("/mobile/cleaning");
  });
  it("조건은 짧은 글 값만 · 갈 곳도 id 도 없으면 틀린 모양", () => {
    expect(normalizeYuraEvidence([{ ...evidence[0], params: { date: 3 } }])).toBeUndefined();
    expect(normalizeYuraEvidence([{ ...evidence[0], params: ["a"] }])).toBeUndefined();
    expect(normalizeYuraEvidence([{ kind: "cleaning", label: "x" }])).toBeUndefined();
    expect(normalizeYuraEvidence([{ href: "/admin/cleaning", kind: "cleaning" }])).toBeUndefined();
  });
});

describe("질문 + 답 한 번에 저장", () => {
  it("대화가 없으면 만들고(첫 질문이 제목), 두 글을 한 번의 쓰기로 넣는다", async () => {
    const { db, fake } = setup();
    const saved = await appendYuraTurn(db, anna, turn);
    expect(saved.ok).toBe(true);
    if (!saved.ok) return;
    expect(saved.data.created).toBe(true);
    expect(fake.tables.yura_conversations).toHaveLength(1);
    expect(fake.tables.yura_conversations[0]).toMatchObject({ organization_id: ORG_A, title: "오늘 체크인 몇 건?", user_id: ANNA });
    const messageWrites = fake.writes.filter((w) => w.table === "yura_messages");
    expect(messageWrites).toHaveLength(1);
    expect(messageWrites[0].payload).toEqual([
      expect.objectContaining({ ai_run_id: null, content: turn.question, context: turn.context, evidence: [], organization_id: ORG_A, role: "user", user_id: ANNA }),
      expect.objectContaining({ ai_run_id: RUN, content: turn.answer, context: null, evidence, organization_id: ORG_A, role: "assistant", user_id: ANNA }),
    ]);
    expect(saved.data.user.role).toBe("user");
    expect(saved.data.assistant.role).toBe("assistant");
    expect(saved.data.assistant.evidence).toEqual(evidence);
    expect(saved.data.conversationId).toBe(fake.tables.yura_conversations[0].id);
  });

  it("있던 대화에 붙인다 — 제목이 비어 있었으면 첫 질문이 제목", async () => {
    const { db, fake } = setup([own()]);
    const saved = await appendYuraTurn(db, anna, { ...turn, conversationId: CID });
    expect(saved.ok && saved.data.created).toBe(false);
    expect(fake.tables.yura_conversations[0].title).toBe("오늘 체크인 몇 건?");
    expect(fake.tables.yura_messages.map((m) => m.conversation_id)).toEqual([CID, CID]);
  });

  it("남의 대화 · 다른 회사 대화에는 붙이지 못한다(not_found) — 아무것도 쓰지 않는다", async () => {
    for (const row of [own({ user_id: BEN }), own({ organization_id: ORG_B })]) {
      const { db, fake } = setup([row]);
      expect(await appendYuraTurn(db, anna, { ...turn, conversationId: CID })).toEqual({ error: "not_found", ok: false });
      expect(fake.writes).toEqual([]);
    }
    const { db } = setup([own()]);
    expect(await appendYuraTurn(db, ben, { ...turn, conversationId: CID })).toEqual({ error: "not_found", ok: false });
  });

  it("글 저장이 실패하면 방금 만든 대화도 지운다 — 반쪽이 남지 않는다", async () => {
    const { db, fake } = setup([], "yura_messages");
    expect(await appendYuraTurn(db, anna, turn)).toEqual({ error: "failed", ok: false });
    expect(fake.tables.yura_conversations).toEqual([]);
    expect(fake.tables.yura_messages).toEqual([]);
  });

  it("글 저장이 실패해도 있던 대화는 그대로 둔다", async () => {
    const { db, fake } = setup([own({ title: "예전 대화" })], "yura_messages");
    expect(await appendYuraTurn(db, anna, { ...turn, conversationId: CID })).toEqual({ error: "failed", ok: false });
    expect(fake.tables.yura_conversations).toHaveLength(1);
    expect(fake.tables.yura_conversations[0].title).toBe("예전 대화");
  });

  it("빈 답 · 틀린 모양은 invalid — 대화도 만들지 않는다", async () => {
    const { db, fake } = setup();
    for (const bad of [{ answer: "  " }, { question: "" }, { evidence: [{ kind: "x" }] }, { context: { id: "no-kind" } }, { aiRunId: "nope" }, { conversationId: "nope" }]) {
      expect(await appendYuraTurn(db, anna, { ...turn, ...bad } as never)).toEqual({ error: "invalid", ok: false });
    }
    expect(fake.writes).toEqual([]);
  });
});
