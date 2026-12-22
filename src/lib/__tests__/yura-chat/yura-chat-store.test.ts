import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
import { yuraOwnerFromSession, type YuraOwner } from "@/lib/ai-yura/chat/chat-model";
import {
  appendYuraMessage,
  createYuraConversation,
  deleteYuraConversation,
  deleteYuraMemory,
  getYuraConversation,
  listYuraConversations,
  listYuraMemories,
  readYuraMemoryEnabled,
  renameYuraConversation,
  searchYuraConversations,
  setYuraConversationArchived,
  setYuraConversationFavorite,
  setYuraMemoryEnabled,
  type YuraChatDb,
} from "@/lib/ai-yura/chat/chat-store";

/** 「유라에게 묻기」 Y1 — 서버 데이터 층. 회사 · 사람 조건을 서버가 직접 붙이는지(RLS 없이도) 본다. 문서 51b. */

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ORG_EMPTY = "00000000-0000-4000-8000-00000000000e";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const CARL = "10000000-0000-4000-8000-000000000003";
const anna: YuraOwner = { organizationId: ORG_A, userId: ANNA };
const ben: YuraOwner = { organizationId: ORG_A, userId: BEN };
const carl: YuraOwner = { organizationId: ORG_B, userId: CARL };

const cid = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const mid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const NOW = new Date("2026-12-22T03:00:00.000Z");

type Row = Record<string, unknown>;
function conversation(n: number, owner: YuraOwner, over: Row = {}): Row {
  const favorited = (over.favorited_at as string | null | undefined) ?? null;
  return {
    id: cid(n),
    organization_id: owner.organizationId,
    user_id: owner.userId,
    title: `대화 ${n}`,
    archived_at: null,
    favorited_at: favorited,
    is_favorite: favorited !== null,
    last_message_at: `2026-12-20T0${n}:00:00.000Z`,
    memory_cleared_at: null,
    created_at: "2026-12-19T00:00:00.000Z",
    ...over,
  };
}
const message = (seq: number, n: number, owner: YuraOwner, over: Row = {}): Row => ({
  id: mid(seq),
  seq,
  conversation_id: cid(n),
  organization_id: owner.organizationId,
  user_id: owner.userId,
  role: seq % 2 ? "user" : "assistant",
  content: `글 ${seq}`,
  context: null,
  evidence: [],
  created_at: "2026-12-20T00:00:00.000Z",
  ...over,
});
const memory = (n: number, owner: YuraOwner, over: Row = {}): Row => ({
  id: mid(900 + n),
  conversation_id: cid(n),
  organization_id: owner.organizationId,
  user_id: owner.userId,
  summary: `요약 ${n}`,
  embedding: "[0.1]",
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: `2026-12-20T0${n}:00:00.000Z`,
  ...over,
});

function setup(tables: Record<string, Row[]> = {}, rpc: Parameters<typeof createFakeSupabase>[1] = {}) {
  const fake = createFakeSupabase(
    { ai_org_settings: [], yura_conversations: [], yura_memories: [], yura_messages: [], ...tables },
    rpc,
  );
  // 같은 가짜 DB 를 두 클라이언트로 — RLS 가 없으므로 회사 · 사람을 가르는 것은 서버가 붙인 조건뿐이다.
  const db = { read: fake.client, service: fake.client } as unknown as YuraChatDb;
  return { db, fake };
}
/** 모든 읽기 · 쓰기가 실패하는 클라이언트. */
function broken(): YuraChatDb {
  const result = { data: null, error: { code: "57014" } };
  const query: Record<string, unknown> = { then: (resolve: (v: typeof result) => unknown) => Promise.resolve(resolve(result)) };
  for (const name of ["select", "insert", "update", "upsert", "delete", "eq", "in", "is", "not", "lt", "order", "range", "maybeSingle", "single"]) query[name] = () => query;
  const client = { from: () => query, rpc: async () => result };
  return { read: client, service: client } as unknown as YuraChatDb;
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => undefined));

describe("대화 주인 — 세션에서만", () => {
  const session = (over: Row = {}) => ({ organization: { id: ORG_A }, user: { id: ANNA }, capabilities: [], supportMode: null, ...over }) as never;
  it("보통 세션은 그 회사 · 그 사람", () => {
    expect(yuraOwnerFromSession(session())).toEqual(anna);
  });
  it("세션 없음 · 운영자 지원 보기 · 회사 없는 세션은 주인이 없다(forbidden)", () => {
    expect(yuraOwnerFromSession(null)).toBeNull();
    expect(yuraOwnerFromSession(session({ supportMode: { organizationId: ORG_A } }))).toBeNull();
    expect(yuraOwnerFromSession(session({ organization: { id: "" } }))).toBeNull();
  });
});

describe("새 대화", () => {
  it("세션의 회사 · 사람으로 만든다 — 제목은 없어도 되고, 있으면 다듬는다", async () => {
    const { db, fake } = setup();
    expect((await createYuraConversation(db, anna)).ok).toBe(true);
    const titled = await createYuraConversation(db, anna, { title: "  청소\n 일정  " });
    expect(titled.ok && titled.data.title).toBe("청소 일정");
    expect(fake.writes.map((w) => w.payload)).toEqual([
      [{ organization_id: ORG_A, title: "", user_id: ANNA }],
      [{ organization_id: ORG_A, title: "청소 일정", user_id: ANNA }],
    ]);
  });
  it("제목이 글이 아니면 invalid · DB 실패는 failed", async () => {
    const { db, fake } = setup();
    expect(await createYuraConversation(db, anna, { title: 3 })).toEqual({ error: "invalid", ok: false });
    expect(fake.writes).toEqual([]);
    expect(await createYuraConversation(broken(), anna)).toEqual({ error: "failed", ok: false });
  });
});

describe("대화 목록", () => {
  const seed = () =>
    setup({
      yura_conversations: [
        conversation(1, anna),
        conversation(2, anna),
        conversation(3, anna, { favorited_at: "2026-12-21T00:00:00.000Z", last_message_at: "2026-12-01T00:00:00.000Z" }),
        conversation(4, anna, { archived_at: "2026-12-21T00:00:00.000Z" }),
        conversation(5, ben),
        conversation(6, carl),
        // 같은 사람이 다른 회사에서 한 대화.
        conversation(7, { organizationId: ORG_B, userId: ANNA }),
      ],
    });

  it("즐겨찾기가 먼저, 그다음 마지막 글 최신순 — 보관한 대화는 빠진다", async () => {
    const result = await listYuraConversations(seed().db, anna);
    expect(result.ok && result.data.items.map((c) => c.id)).toEqual([cid(3), cid(2), cid(1)]);
    expect(result.ok && result.data.hasMore).toBe(false);
  });
  it("보관함은 보관한 것만", async () => {
    const result = await listYuraConversations(seed().db, anna, { archived: true });
    expect(result.ok && result.data.items.map((c) => c.id)).toEqual([cid(4)]);
  });
  it("같은 회사의 다른 사람 · 다른 회사 · 내 다른 회사 대화는 나오지 않는다", async () => {
    const { db } = seed();
    const benList = await listYuraConversations(db, ben);
    expect(benList.ok && benList.data.items.map((c) => c.id)).toEqual([cid(5)]);
    const carlList = await listYuraConversations(db, carl);
    expect(carlList.ok && carlList.data.items.map((c) => c.id)).toEqual([cid(6)]);
  });
  it("빈 회사(첫날)는 빈 목록", async () => {
    expect(await listYuraConversations(seed().db, { organizationId: ORG_EMPTY, userId: ANNA })).toEqual({ data: { hasMore: false, items: [] }, ok: true });
  });
  it("나눠 읽기 — 더 있으면 hasMore", async () => {
    const { db } = seed();
    const first = await listYuraConversations(db, anna, { limit: 2 });
    expect(first.ok && [first.data.items.map((c) => c.id), first.data.hasMore]).toEqual([[cid(3), cid(2)], true]);
    const second = await listYuraConversations(db, anna, { limit: 2, offset: 2 });
    expect(second.ok && [second.data.items.map((c) => c.id), second.data.hasMore]).toEqual([[cid(1)], false]);
  });
  it("읽기 실패는 failed", async () => {
    expect(await listYuraConversations(broken(), anna)).toEqual({ error: "failed", ok: false });
  });
});

describe("대화 하나 읽기", () => {
  const seed = () =>
    setup({
      yura_conversations: [conversation(1, anna), conversation(5, ben)],
      yura_messages: [101, 102, 103, 104, 105].map((seq) => message(seq, 1, anna)).concat([message(201, 5, ben)]),
    });

  it("글은 오래된 것 → 새것, 더 옛 글은 before 로 이어 읽는다", async () => {
    const { db } = seed();
    const latest = await getYuraConversation(db, anna, cid(1), { limit: 2 });
    expect(latest.ok && [latest.data.messages.map((m) => m.seq), latest.data.hasMore]).toEqual([[104, 105], true]);
    const older = await getYuraConversation(db, anna, cid(1), { before: 104, limit: 5 });
    expect(older.ok && [older.data.messages.map((m) => m.seq), older.data.hasMore]).toEqual([[101, 102, 103], false]);
  });
  it("남의 대화는 없는 것과 같다(not_found) — 있는지도 알려 주지 않는다", async () => {
    const { db } = seed();
    expect(await getYuraConversation(db, anna, cid(5))).toEqual({ error: "not_found", ok: false });
    expect(await getYuraConversation(db, carl, cid(1))).toEqual({ error: "not_found", ok: false });
    expect(await getYuraConversation(db, { organizationId: ORG_B, userId: ANNA }, cid(1))).toEqual({ error: "not_found", ok: false });
  });
  it("id · before 모양이 틀리면 DB 에 묻지 않고 invalid", async () => {
    const { db } = seed();
    expect(await getYuraConversation(db, anna, "1 or 1=1")).toEqual({ error: "invalid", ok: false });
    expect(await getYuraConversation(db, anna, cid(1), { before: -1 })).toEqual({ error: "invalid", ok: false });
  });
});

describe("글 붙이기", () => {
  const seed = () => setup({ yura_conversations: [conversation(1, anna, { title: "" }), conversation(2, anna), conversation(5, ben)] });

  it("내 대화에 회사 · 사람과 함께 넣고, 빈 제목은 첫 질문으로 채운다", async () => {
    const { db, fake } = seed();
    const result = await appendYuraMessage(db, anna, { content: "  오늘 체크아웃 청소가\n몇 건인가요?  ", conversationId: cid(1), role: "user" });
    expect(result.ok && result.data.content).toBe("오늘 체크아웃 청소가\n몇 건인가요?");
    expect(fake.tables.yura_messages[0]).toMatchObject({ conversation_id: cid(1), organization_id: ORG_A, role: "user", user_id: ANNA });
    expect(fake.tables.yura_conversations[0].title).toBe("오늘 체크아웃 청소가 몇 건인가요?");
  });
  it("이미 제목이 있거나 유라의 답이면 제목을 바꾸지 않는다", async () => {
    const { db, fake } = seed();
    await appendYuraMessage(db, anna, { content: "다른 질문", conversationId: cid(2), role: "user" });
    await appendYuraMessage(db, anna, { content: "답입니다", conversationId: cid(1), role: "assistant" });
    expect(fake.tables.yura_conversations.map((c) => c.title)).toEqual(["", "대화 2", "대화 5"]);
  });
  it("남의 대화에는 붙이지 못한다 — 아무것도 쓰지 않는다", async () => {
    const { db, fake } = seed();
    expect(await appendYuraMessage(db, anna, { content: "x", conversationId: cid(5), role: "user" })).toEqual({ error: "not_found", ok: false });
    expect(await appendYuraMessage(db, carl, { content: "x", conversationId: cid(1), role: "user" })).toEqual({ error: "not_found", ok: false });
    expect(fake.writes).toEqual([]);
  });
  it("빈 글 · 너무 긴 질문 · 모르는 종류는 invalid", async () => {
    const { db, fake } = seed();
    const bad = [
      { content: "   ", conversationId: cid(1), role: "user" as const },
      { content: "가".repeat(4001), conversationId: cid(1), role: "user" as const },
      { content: "x", conversationId: cid(1), role: "system" as never },
      { content: "x", conversationId: "nope", role: "user" as const },
      { content: "x", context: ["reservation"], conversationId: cid(1), role: "user" as const },
      { content: "x", conversationId: cid(1), evidence: [{ kind: "kb" }], role: "assistant" as const },
      { aiRunId: "nope", content: "x", conversationId: cid(1), role: "assistant" as const },
    ];
    for (const input of bad) expect(await appendYuraMessage(db, anna, input)).toEqual({ error: "invalid", ok: false });
    expect(fake.writes).toEqual([]);
  });
  it("보던 화면 · 근거는 가리키는 값만 남긴다(그 밖의 값은 저장하지 않는다)", async () => {
    const { db, fake } = seed();
    await appendYuraMessage(db, anna, {
      content: "이 예약 알려 줘",
      context: { guestName: "손님 이름", id: "r-1", kind: "reservation", path: "/admin/calendar" },
      conversationId: cid(2),
      evidence: [{ body: "본문 사본", id: "k-1", kind: "kb_item" }],
      role: "user",
    });
    expect(fake.tables.yura_messages[0]).toMatchObject({
      context: { id: "r-1", kind: "reservation", path: "/admin/calendar" },
      evidence: [{ id: "k-1", kind: "kb_item" }],
    });
    expect(JSON.stringify(fake.tables.yura_messages[0])).not.toMatch(/손님 이름|본문 사본/);
  });
});

describe("이름 바꾸기 · 보관 · 즐겨찾기 · 지우기", () => {
  const seed = () => setup({ yura_conversations: [conversation(1, anna), conversation(5, ben), conversation(6, carl)] });

  it("내 대화만 바뀐다", async () => {
    const { db, fake } = seed();
    expect((await renameYuraConversation(db, anna, cid(1), " 새 이름 ")).ok).toBe(true);
    const archived = await setYuraConversationArchived(db, anna, cid(1), true, NOW);
    expect(archived.ok && archived.data.archivedAt).toBe(NOW.toISOString());
    const favorite = await setYuraConversationFavorite(db, anna, cid(1), true, NOW);
    expect(favorite.ok && favorite.data.favoritedAt).toBe(NOW.toISOString());
    expect(fake.tables.yura_conversations[0]).toMatchObject({ archived_at: NOW.toISOString(), favorited_at: NOW.toISOString(), title: "새 이름" });
    const restored = await setYuraConversationArchived(db, anna, cid(1), false);
    const plain = await setYuraConversationFavorite(db, anna, cid(1), false);
    expect([restored.ok && restored.data.archivedAt, plain.ok && plain.data.favoritedAt]).toEqual([null, null]);
  });
  it("남의 대화 · 다른 회사 대화는 not_found, 그대로 남는다", async () => {
    const { db, fake } = seed();
    const before = JSON.stringify(fake.tables.yura_conversations);
    for (const id of [cid(5), cid(6)]) {
      expect(await renameYuraConversation(db, anna, id, "빼앗기")).toEqual({ error: "not_found", ok: false });
      expect(await setYuraConversationArchived(db, anna, id, true)).toEqual({ error: "not_found", ok: false });
      expect(await setYuraConversationFavorite(db, anna, id, true)).toEqual({ error: "not_found", ok: false });
      expect(await deleteYuraConversation(db, anna, id)).toEqual({ error: "not_found", ok: false });
    }
    expect(JSON.stringify(fake.tables.yura_conversations)).toBe(before);
  });
  it("빈 이름 · 틀린 값은 invalid", async () => {
    const { db } = seed();
    expect(await renameYuraConversation(db, anna, cid(1), "   ")).toEqual({ error: "invalid", ok: false });
    expect(await setYuraConversationArchived(db, anna, cid(1), "yes" as never)).toEqual({ error: "invalid", ok: false });
    expect(await deleteYuraConversation(db, anna, "x")).toEqual({ error: "invalid", ok: false });
  });
  it("지우면 그 대화만 없어진다", async () => {
    const { db, fake } = seed();
    expect(await deleteYuraConversation(db, anna, cid(1))).toEqual({ data: { id: cid(1) }, ok: true });
    expect(fake.tables.yura_conversations.map((c) => c.id)).toEqual([cid(5), cid(6)]);
  });
});

describe("내 대화 찾기", () => {
  it("세션의 회사로만 DB 함수를 부른다", async () => {
    const { db, fake } = setup({}, {
      yura_conversation_search: () => ({
        data: [{ archived_at: null, conversation_id: cid(1), favorited_at: null, last_message_at: "2026-12-20T01:00:00.000Z", matched_message_id: mid(1), snippet: "체크아웃 청소", title: "청소 일정", title_hit: true }],
        error: null,
      }),
    });
    const result = await searchYuraConversations(db, anna, "  청소 ");
    expect(result.ok && result.data).toMatchObject([{ id: cid(1), matchedMessageId: mid(1), snippet: "체크아웃 청소", title: "청소 일정", titleHit: true }]);
    expect(fake.rpcCalls).toEqual([{ args: { p_limit: 30, p_organization_id: ORG_A, p_query: "청소" }, name: "yura_conversation_search" }]);
  });
  it("빈 검색어 · 너무 긴 검색어는 묻지 않는다", async () => {
    const { db, fake } = setup();
    expect(await searchYuraConversations(db, anna, "  ")).toEqual({ error: "invalid", ok: false });
    expect(await searchYuraConversations(db, anna, "a".repeat(101))).toEqual({ error: "invalid", ok: false });
    expect(fake.rpcCalls).toEqual([]);
    expect(await searchYuraConversations(broken(), anna, "청소")).toEqual({ error: "failed", ok: false });
  });
});

describe("기억 보기 · 지우기", () => {
  const seed = () =>
    setup({
      yura_conversations: [conversation(1, anna), conversation(2, anna), conversation(5, ben), conversation(6, carl)],
      yura_memories: [memory(1, anna), memory(2, anna), memory(5, ben), memory(6, carl)],
    });

  it("내 기억만, 최근 것부터 — 어느 대화에서 나왔는지와 함께. 임베딩은 주지 않는다", async () => {
    const result = await listYuraMemories(seed().db, anna);
    expect(result.ok && result.data.items.map((m) => [m.summary, m.conversationTitle])).toEqual([
      ["요약 2", "대화 2"],
      ["요약 1", "대화 1"],
    ]);
    expect(JSON.stringify(result)).not.toContain("embedding");
  });
  it("기억이 없으면 빈 목록", async () => {
    expect(await listYuraMemories(setup().db, anna)).toEqual({ data: { hasMore: false, items: [] }, ok: true });
  });
  it("DB 함수 하나로 지운다 — 세션의 회사 · 사람으로만 부르고, 따로 쓰지 않는다", async () => {
    const { db, fake } = setup({}, { yura_memory_forget: () => ({ data: true, error: null }) });
    expect(await deleteYuraMemory(db, anna, mid(901))).toEqual({ data: { id: mid(901) }, ok: true });
    expect(fake.rpcCalls).toEqual([{ args: { p_memory_id: mid(901), p_organization_id: ORG_A, p_user_id: ANNA }, name: "yura_memory_forget" }]);
    expect(fake.writes).toEqual([]);
  });
  it("내 기억이 아니면 not_found · 모양이 틀리면 묻지 않고 invalid", async () => {
    const { db, fake } = setup({}, { yura_memory_forget: () => ({ data: false, error: null }) });
    expect(await deleteYuraMemory(db, anna, mid(905))).toEqual({ error: "not_found", ok: false });
    expect(await deleteYuraMemory(db, anna, "x")).toEqual({ error: "invalid", ok: false });
    expect(fake.rpcCalls).toHaveLength(1);
  });
  it("DB 함수가 실패하면 failed — 지워졌다고 답하지 않는다(DB 쪽은 통째로 되돌려짐: SQL 시험)", async () => {
    const { db } = setup({}, { yura_memory_forget: () => ({ data: null, error: { code: "P0002" } }) });
    expect(await deleteYuraMemory(db, anna, mid(901))).toEqual({ error: "failed", ok: false });
    expect(await deleteYuraMemory(broken(), anna, mid(901))).toEqual({ error: "failed", ok: false });
  });
  it("건너뛸 줄 수가 틀리면 invalid", async () => {
    const { db } = seed();
    for (const offset of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, "3" as never]) {
      expect(await listYuraMemories(db, anna, { offset })).toEqual({ error: "invalid", ok: false });
      expect(await listYuraConversations(db, anna, { offset })).toEqual({ error: "invalid", ok: false });
    }
  });
});

describe("NUL 글자 — DB 오류가 되기 전에 invalid", () => {
  it("제목 · 글 · 검색어 · 보던 화면 값에서 거른다", async () => {
    const { db, fake } = setup({ yura_conversations: [conversation(1, anna)] });
    expect(await createYuraConversation(db, anna, { title: "a\u0000b" })).toEqual({ error: "invalid", ok: false });
    expect(await renameYuraConversation(db, anna, cid(1), "a\u0000b")).toEqual({ error: "invalid", ok: false });
    expect(await appendYuraMessage(db, anna, { content: "a\u0000b", conversationId: cid(1), role: "user" })).toEqual({ error: "invalid", ok: false });
    expect(await appendYuraMessage(db, anna, { content: "ok", context: { kind: "a\u0000" }, conversationId: cid(1), role: "user" })).toEqual({ error: "invalid", ok: false });
    expect(await searchYuraConversations(db, anna, "청\u0000소")).toEqual({ error: "invalid", ok: false });
    expect(fake.writes).toEqual([]);
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("회사 설정 「유라 기억」", () => {
  it("기본 켜짐 — 설정 줄이 없는 회사도 켜짐, 읽지 못하면 null", async () => {
    const { fake } = setup({ ai_org_settings: [{ organization_id: ORG_B, yura_memory_enabled: false }] });
    expect(await readYuraMemoryEnabled(fake.client as never, ORG_A)).toBe(true);
    expect(await readYuraMemoryEnabled(fake.client as never, ORG_B)).toBe(false);
    expect(await readYuraMemoryEnabled(broken().service, ORG_A)).toBeNull();
  });
  it("AI 설정을 바꿀 수 있는 사람만 바꾼다 — 자기 회사 줄만", async () => {
    const { fake } = setup({ ai_org_settings: [{ organization_id: ORG_B, yura_memory_enabled: true }] });
    const staff = { capabilities: ["guest_messages.view"] as never, owner: anna };
    expect(await setYuraMemoryEnabled(fake.client as never, staff, false)).toEqual({ error: "forbidden", ok: false });
    expect(fake.writes).toEqual([]);
    const admin = { capabilities: ["guest_messages.manage"] as never, owner: anna };
    expect(await setYuraMemoryEnabled(fake.client as never, admin, "off")).toEqual({ error: "invalid", ok: false });
    expect(await setYuraMemoryEnabled(fake.client as never, admin, false)).toEqual({ data: { enabled: false }, ok: true });
    expect(fake.tables.ai_org_settings).toMatchObject([
      { organization_id: ORG_B, yura_memory_enabled: true },
      { organization_id: ORG_A, yura_memory_enabled: false },
    ]);
    expect(await setYuraMemoryEnabled(fake.client as never, admin, true)).toEqual({ data: { enabled: true }, ok: true });
    expect(fake.tables.ai_org_settings).toHaveLength(2);
  });
});
