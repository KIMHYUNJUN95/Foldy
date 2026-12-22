import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import type { Capability } from "@/config/capabilities";

/** 「유라에게 묻기」 Y4 — 공용 서버 액션(/mobile · /admin). 주인은 세션에서만, 남의 대화는 없는 것으로, 틀린 입력은 DB 전에 invalid. 문서 51b §11. */

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ access: null as unknown, logged: [] as unknown[] }));
vi.mock("@/lib/ai-yura/chat/chat-server", () => ({ getYuraChatAccess: async () => h.access }));
vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: async (entry: unknown) => {
    h.logged.push(entry);
  },
}));

import {
  deleteYuraConversationAction,
  deleteYuraMemoryAction,
  getYuraConversationAction,
  getYuraMemoryEnabledAction,
  listYuraConversationsAction,
  listYuraMemoriesAction,
  renameYuraConversationAction,
  searchYuraConversationsAction,
  setYuraConversationArchivedAction,
  setYuraConversationFavoriteAction,
  setYuraMemoryEnabledAction,
} from "@/actions/yura-chat";

const ORG_A = "00000000-0000-4000-8000-00000000000a";
const ORG_B = "00000000-0000-4000-8000-00000000000b";
const ANNA = "10000000-0000-4000-8000-000000000001";
const BEN = "10000000-0000-4000-8000-000000000002";
const cid = (n: number) => `20000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const mid = (n: number) => `30000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

type Row = Record<string, unknown>;
const conversation = (n: number, userId: string, over: Row = {}): Row => ({
  id: cid(n),
  organization_id: ORG_A,
  user_id: userId,
  title: `대화 ${n}`,
  archived_at: null,
  favorited_at: null,
  is_favorite: false,
  last_message_at: `2026-12-20T0${n}:00:00.000Z`,
  memory_cleared_at: null,
  created_at: "2026-12-19T00:00:00.000Z",
  ...over,
});
const message = (seq: number, n: number, userId: string): Row => ({
  id: mid(seq),
  seq,
  conversation_id: cid(n),
  organization_id: ORG_A,
  user_id: userId,
  role: seq % 2 ? "user" : "assistant",
  content: `글 ${seq}`,
  context: null,
  evidence: [],
  created_at: "2026-12-20T00:00:00.000Z",
});
const memory = (n: number, userId: string): Row => ({
  id: mid(900 + n),
  conversation_id: cid(n),
  organization_id: ORG_A,
  user_id: userId,
  summary: `요약 ${n}`,
  created_at: "2026-12-20T00:00:00.000Z",
  updated_at: `2026-12-20T0${n}:00:00.000Z`,
});

const FORBIDDEN = { error: "forbidden", ok: false };
const INVALID = { error: "invalid", ok: false };
const NOT_FOUND = { error: "not_found", ok: false };

/** 안나(회사 A)로 로그인. 같은 가짜 DB 에 벤의 줄도 있다 — 가르는 것은 서버가 붙인 조건뿐이다(RLS 없음). */
function signIn(tables: Record<string, Row[]> = {}, capabilities: Capability[] = [], rpc: Parameters<typeof createFakeSupabase>[1] = {}) {
  const fake = createFakeSupabase({ ai_org_settings: [], yura_conversations: [], yura_memories: [], yura_messages: [], ...tables }, rpc);
  h.access = { actorName: "안나", capabilities, db: { read: fake.client, service: fake.client }, owner: { organizationId: ORG_A, userId: ANNA } };
  return fake;
}

const seed = () =>
  signIn({
    yura_conversations: [
      conversation(1, ANNA),
      conversation(2, ANNA),
      conversation(3, ANNA, { archived_at: "2026-12-21T00:00:00.000Z" }),
      conversation(5, BEN),
      conversation(6, ANNA, { organization_id: ORG_B }),
    ],
    yura_memories: [memory(1, ANNA), memory(5, BEN)],
    yura_messages: [message(1, 1, ANNA), message(2, 1, ANNA), message(3, 5, BEN)],
  });

beforeEach(() => {
  h.access = null;
  h.logged = [];
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("들어오는 문 — 세션이 없으면 모든 액션이 forbidden(redirect 없음)", () => {
  it.each([
    ["목록", () => listYuraConversationsAction({})],
    ["하나 읽기", () => getYuraConversationAction({ id: cid(1) })],
    ["이름 바꾸기", () => renameYuraConversationAction({ id: cid(1), title: "새 이름" })],
    ["보관", () => setYuraConversationArchivedAction({ archived: true, id: cid(1) })],
    ["즐겨찾기", () => setYuraConversationFavoriteAction({ favorite: true, id: cid(1) })],
    ["지우기", () => deleteYuraConversationAction({ id: cid(1) })],
    ["찾기", () => searchYuraConversationsAction({ query: "청소" })],
    ["기억 목록", () => listYuraMemoriesAction()],
    ["기억 지우기", () => deleteYuraMemoryAction({ id: mid(901) })],
    ["기억 설정 읽기", () => getYuraMemoryEnabledAction()],
    ["기억 설정 쓰기", () => setYuraMemoryEnabledAction({ enabled: false })],
  ])("%s", async (_name, call) => {
    expect(await call()).toEqual(FORBIDDEN);
  });
});

describe("대화 목록", () => {
  it("내 것 · 지금 회사 것만 — 보관한 것은 빠지고 최신순", async () => {
    seed();
    const result = await listYuraConversationsAction({});
    expect(result.ok && result.data.items.map((item) => item.id)).toEqual([cid(2), cid(1)]);
    expect(result.ok && result.data.nextCursor).toBeNull();
  });
  it("주인 표시(사람:회사)를 같이 준다 — 화면이 들고 있던 사람과 다르면 지난 사람 것을 버린다", async () => {
    seed();
    const result = await listYuraConversationsAction({});
    expect(result.ok && result.data.owner).toBe(`${ANNA}:${ORG_A}`);
  });
  it("archived: true 는 보관함", async () => {
    seed();
    const result = await listYuraConversationsAction({ archived: true });
    expect(result.ok && result.data.items.map((item) => item.id)).toEqual([cid(3)]);
  });
  it("nextCursor 로 이어 읽는다 — 끝이면 null", async () => {
    seed();
    const first = await listYuraConversationsAction({ limit: 1 });
    expect(first.ok && first.data.items.map((item) => item.id)).toEqual([cid(2)]);
    expect(first.ok && first.data.nextCursor).toBe("1");
    const second = await listYuraConversationsAction({ cursor: first.ok ? first.data.nextCursor : null, limit: 1 });
    expect(second.ok && second.data.items.map((item) => item.id)).toEqual([cid(1)]);
    expect(second.ok && second.data.nextCursor).toBeNull();
  });
  it("인자가 없어도 된다", async () => {
    seed();
    expect((await listYuraConversationsAction()).ok).toBe(true);
  });
  it.each([["-1"], ["1.5"], ["abc"], ["9999999"], [3], [{}]])("틀린 cursor(%j)는 invalid", async (cursor) => {
    const fake = seed();
    expect(await listYuraConversationsAction({ cursor: cursor as never })).toEqual(INVALID);
    expect(fake.writes).toEqual([]);
  });
  it.each([["10"], [0], [-1], [1.5], [Number.NaN]])("틀린 limit(%j)는 invalid", async (limit) => {
    seed();
    expect(await listYuraConversationsAction({ limit: limit as never })).toEqual(INVALID);
  });
  it("archived 가 참 · 거짓이 아니면 invalid", async () => {
    seed();
    expect(await listYuraConversationsAction({ archived: "true" as never })).toEqual(INVALID);
  });
});

describe("대화 하나", () => {
  it("대화와 글을 오래된 것 → 새것 순서로", async () => {
    seed();
    const result = await getYuraConversationAction({ id: cid(1) });
    expect(result.ok && result.data.conversation.id).toBe(cid(1));
    expect(result.ok && result.data.messages.map((m) => m.seq)).toEqual([1, 2]);
    expect(result.ok && result.data.hasMore).toBe(false);
  });
  it("before 로 더 옛 글을 이어 읽는다", async () => {
    seed();
    const result = await getYuraConversationAction({ before: 2, id: cid(1) });
    expect(result.ok && result.data.messages.map((m) => m.seq)).toEqual([1]);
  });
  it("같은 회사 다른 사람 · 다른 회사의 대화는 not_found(있는지도 알려 주지 않는다)", async () => {
    seed();
    expect(await getYuraConversationAction({ id: cid(5) })).toEqual(NOT_FOUND);
    expect(await getYuraConversationAction({ id: cid(6) })).toEqual(NOT_FOUND);
  });
  it.each([[undefined], [null], ["1"], [{ id: 3 }], [{ id: "not-a-uuid" }], [{ before: 0, id: cid(1) }], [{ before: "2", id: cid(1) }]])("틀린 입력(%j)은 invalid", async (input) => {
    seed();
    expect(await getYuraConversationAction(input as never)).toEqual(INVALID);
  });
});

describe("이름 · 보관 · 즐겨찾기 · 지우기 — 내 대화만", () => {
  it("이름 바꾸기 — 다듬어 저장", async () => {
    const fake = seed();
    const result = await renameYuraConversationAction({ id: cid(1), title: "  청소\n 일정 " });
    expect(result.ok && result.data.title).toBe("청소 일정");
    expect(fake.tables.yura_conversations.find((row) => row.id === cid(1))?.title).toBe("청소 일정");
  });
  it("빈 제목 · 글이 아닌 제목 · 80자를 넘는 제목은 invalid — 쓰지 않는다", async () => {
    const fake = seed();
    for (const title of ["", "   ", 3, null, "가".repeat(81), "a\u0000b"]) {
      expect(await renameYuraConversationAction({ id: cid(1), title: title as never })).toEqual(INVALID);
    }
    expect((await renameYuraConversationAction({ id: cid(1), title: "가".repeat(80) })).ok).toBe(true);
    expect(fake.writes).toHaveLength(1);
  });
  it("보관 · 풀기", async () => {
    const fake = seed();
    const on = await setYuraConversationArchivedAction({ archived: true, id: cid(1) });
    expect(on.ok && on.data.archivedAt).not.toBeNull();
    const off = await setYuraConversationArchivedAction({ archived: false, id: cid(1) });
    expect(off.ok && off.data.archivedAt).toBeNull();
    expect(fake.writes).toHaveLength(2);
  });
  it("즐겨찾기 · 풀기", async () => {
    seed();
    const on = await setYuraConversationFavoriteAction({ favorite: true, id: cid(1) });
    expect(on.ok && on.data.favoritedAt).not.toBeNull();
    const off = await setYuraConversationFavoriteAction({ favorite: false, id: cid(1) });
    expect(off.ok && off.data.favoritedAt).toBeNull();
  });
  it("참 · 거짓이 아닌 값은 invalid", async () => {
    const fake = seed();
    expect(await setYuraConversationArchivedAction({ archived: "yes" as never, id: cid(1) })).toEqual(INVALID);
    expect(await setYuraConversationFavoriteAction({ favorite: 1 as never, id: cid(1) })).toEqual(INVALID);
    expect(fake.writes).toEqual([]);
  });
  it("지우기 — 줄이 실제로 없어진다(되돌리기 없음)", async () => {
    const fake = seed();
    expect(await deleteYuraConversationAction({ id: cid(1) })).toEqual({ data: { id: cid(1) }, ok: true });
    expect(fake.tables.yura_conversations.some((row) => row.id === cid(1))).toBe(false);
  });
  it("남의 대화(같은 회사 다른 사람 · 다른 회사)는 not_found — 줄이 바뀌지 않는다", async () => {
    const fake = seed();
    const before = JSON.stringify(fake.tables.yura_conversations);
    for (const id of [cid(5), cid(6)]) {
      expect(await renameYuraConversationAction({ id, title: "가로채기" })).toEqual(NOT_FOUND);
      expect(await setYuraConversationArchivedAction({ archived: true, id })).toEqual(NOT_FOUND);
      expect(await setYuraConversationFavoriteAction({ favorite: true, id })).toEqual(NOT_FOUND);
      expect(await deleteYuraConversationAction({ id })).toEqual(NOT_FOUND);
    }
    expect(JSON.stringify(fake.tables.yura_conversations)).toBe(before);
  });
  it("화면이 보낸 회사 · 사람 값은 읽지 않는다", async () => {
    const fake = seed();
    const input = { id: cid(5), organizationId: ORG_A, title: "가로채기", userId: BEN };
    expect(await renameYuraConversationAction(input as never)).toEqual(NOT_FOUND);
    expect(await deleteYuraConversationAction(input as never)).toEqual(NOT_FOUND);
    expect(fake.tables.yura_conversations.find((row) => row.id === cid(5))?.title).toBe("대화 5");
  });
});

describe("찾기", () => {
  const rpc = () => ({
    yura_conversation_search: () => ({
      data: [{ archived_at: null, conversation_id: cid(1), favorited_at: null, last_message_at: "2026-12-20T01:00:00.000Z", matched_message_id: mid(1), snippet: "청소 일정", title: "대화 1", title_hit: false }],
      error: null,
    }),
  });
  it("세션의 회사로만 찾는다 — 검색어는 다듬어 넘긴다", async () => {
    const fake = signIn({}, [], rpc());
    const result = await searchYuraConversationsAction({ limit: 5, query: "  청소 " });
    expect(result.ok && result.data.items).toMatchObject([{ id: cid(1), matchedMessageId: mid(1), snippet: "청소 일정", titleHit: false }]);
    expect(fake.rpcCalls).toEqual([{ args: { p_limit: 5, p_organization_id: ORG_A, p_query: "청소" }, name: "yura_conversation_search" }]);
  });
  it.each([[""], ["   "], ["가".repeat(101)], [3], [null], ["a\u0000"]])("틀린 검색어(%j)는 invalid — DB 를 부르지 않는다", async (query) => {
    const fake = signIn({}, [], rpc());
    expect(await searchYuraConversationsAction({ query: query as never })).toEqual(INVALID);
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("기억 보기 · 지우기", () => {
  it("내 기억만 — 어느 대화에서 나왔는지와 함께", async () => {
    seed();
    const result = await listYuraMemoriesAction();
    expect(result.ok && result.data.items).toEqual([
      { conversationId: cid(1), conversationTitle: "대화 1", createdAt: "2026-12-20T00:00:00.000Z", id: mid(901), summary: "요약 1", updatedAt: "2026-12-20T01:00:00.000Z" },
    ]);
    expect(result.ok && result.data.nextCursor).toBeNull();
  });
  it("지우기는 세션의 회사 · 사람으로 DB 함수를 부른다 — 내 것이 아니면 not_found", async () => {
    const fake = signIn({}, [], { yura_memory_forget: (args) => ({ data: args.p_memory_id === mid(901), error: null }) });
    expect(await deleteYuraMemoryAction({ id: mid(901) })).toEqual({ data: { id: mid(901) }, ok: true });
    expect(await deleteYuraMemoryAction({ id: mid(905) })).toEqual(NOT_FOUND);
    expect(fake.rpcCalls[0]).toEqual({ args: { p_memory_id: mid(901), p_organization_id: ORG_A, p_user_id: ANNA }, name: "yura_memory_forget" });
  });
  it("모양이 틀린 id 는 invalid", async () => {
    const fake = signIn();
    expect(await deleteYuraMemoryAction({ id: "x" })).toEqual(INVALID);
    expect(await deleteYuraMemoryAction(undefined as never)).toEqual(INVALID);
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("회사 설정 「유라 기억」", () => {
  it("설정 줄이 없는 새 회사는 켜짐 — 바꿀 수 있는지도 같이 알려 준다", async () => {
    signIn();
    expect(await getYuraMemoryEnabledAction()).toEqual({ data: { canManage: false, enabled: true }, ok: true });
    signIn({}, ["guest_messages.manage"]);
    expect(await getYuraMemoryEnabledAction()).toEqual({ data: { canManage: true, enabled: true }, ok: true });
  });
  it("꺼 둔 회사는 꺼짐 — 다른 회사의 설정은 읽지 않는다", async () => {
    signIn({ ai_org_settings: [{ organization_id: ORG_A, yura_memory_enabled: false }, { organization_id: ORG_B, yura_memory_enabled: true }] });
    expect(await getYuraMemoryEnabledAction()).toMatchObject({ data: { enabled: false }, ok: true });
  });
  it("AI 설정을 바꿀 수 없는 사람이 끄려 하면 forbidden — 쓰지 않는다", async () => {
    const fake = signIn({}, ["guest_messages.view", "guest_messages.reply"]);
    expect(await setYuraMemoryEnabledAction({ enabled: false })).toEqual(FORBIDDEN);
    expect(fake.writes).toEqual([]);
  });
  it("바꿀 수 있는 사람은 세션의 회사 설정만 바꾼다", async () => {
    const fake = signIn({ ai_org_settings: [{ organization_id: ORG_B, yura_memory_enabled: true }] }, ["guest_messages.manage"]);
    expect(await setYuraMemoryEnabledAction({ enabled: false, organizationId: ORG_B } as never)).toEqual({ data: { enabled: false }, ok: true });
    expect(fake.tables.ai_org_settings).toEqual([
      { organization_id: ORG_B, yura_memory_enabled: true },
      expect.objectContaining({ organization_id: ORG_A, yura_memory_enabled: false }),
    ]);
    expect(await getYuraMemoryEnabledAction()).toMatchObject({ data: { enabled: false } });
  });
  it("끄기 · 켜기는 활동 로그에 남는다(Y4b) — 누가 · 어느 회사 · 무엇을", async () => {
    signIn({}, ["guest_messages.manage"]);
    await setYuraMemoryEnabledAction({ enabled: false });
    await setYuraMemoryEnabledAction({ enabled: true });
    const base = { actorName: "안나", actorUserId: ANNA, feature: "guest_messages", organizationId: ORG_A, targetId: ORG_A, targetType: "ai_org_settings" };
    expect(h.logged).toEqual([
      { ...base, action: "guest_ai.yura_memory_off" },
      { ...base, action: "guest_ai.yura_memory_on" },
    ]);
  });
  it("끄면 이미 있는 기억은 지우지 않는다(Y4b) — 설정 칸만 바뀐다", async () => {
    const fake = signIn({ yura_memories: [memory(1, ANNA), memory(5, BEN)] }, ["guest_messages.manage"]);
    await setYuraMemoryEnabledAction({ enabled: false });
    expect(fake.tables.yura_memories).toHaveLength(2);
    expect(fake.rpcCalls).toEqual([]);
  });
  it("바꾸지 못한 시도(권한 없음 · 틀린 값)는 로그에 남기지 않는다(Y4b)", async () => {
    signIn({}, ["guest_messages.view"]);
    await setYuraMemoryEnabledAction({ enabled: false });
    signIn({}, ["guest_messages.manage"]);
    await setYuraMemoryEnabledAction({ enabled: "off" as never });
    expect(h.logged).toEqual([]);
  });
  it("쓰기에 실패하면 failed — 로그에 남기지 않는다(Y4b)", async () => {
    const fake = signIn({}, ["guest_messages.manage"]);
    // 설정 표에 쓰는 것만 실패하는 DB(읽기는 된다).
    const service = {
      ...fake.client,
      from: (table: string) => {
        const query = fake.client.from(table as never);
        return table === "ai_org_settings" ? Object.assign(query, { upsert: async () => ({ data: null, error: { code: "XX000", message: "write failed" } }) }) : query;
      },
    };
    h.access = { ...h.access!, db: { read: fake.client, service: service as never } };
    expect(await setYuraMemoryEnabledAction({ enabled: false })).toEqual({ error: "failed", ok: false });
    expect(h.logged).toEqual([]);
    expect(fake.tables.ai_org_settings).toEqual([]);
  });
  it("이미 같은 값이면 로그에 남기지 않는다(Y4b) — 실제로 바뀐 때만", async () => {
    // 꺼 둔 회사에서 또 끄기.
    signIn({ ai_org_settings: [{ organization_id: ORG_A, yura_memory_enabled: false }] }, ["guest_messages.manage"]);
    expect(await setYuraMemoryEnabledAction({ enabled: false })).toEqual({ data: { enabled: false }, ok: true });
    expect(h.logged).toEqual([]);
    // 설정 줄이 없는 새 회사(기본 켜짐)에서 켜기.
    signIn({}, ["guest_messages.manage"]);
    expect(await setYuraMemoryEnabledAction({ enabled: true })).toEqual({ data: { enabled: true }, ok: true });
    expect(h.logged).toEqual([]);
    // 그 뒤 끄면 남는다.
    await setYuraMemoryEnabledAction({ enabled: false });
    expect(h.logged.map((entry) => (entry as { action: string }).action)).toEqual(["guest_ai.yura_memory_off"]);
  });
  it("참 · 거짓이 아닌 값은 invalid", async () => {
    const fake = signIn({}, ["guest_messages.manage"]);
    expect(await setYuraMemoryEnabledAction({ enabled: "off" as never })).toEqual(INVALID);
    expect(await setYuraMemoryEnabledAction(undefined as never)).toEqual(INVALID);
    expect(fake.writes).toEqual([]);
  });
});
