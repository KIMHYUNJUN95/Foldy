// R2-3 — 손님 메시지 읽기 본체(`read-core`): 세션과 DB 클라이언트를 **받아서** 읽는다. 쿠키 · 요청 머리말을 스스로 읽지 않는다.
// 웹 액션(쿠키 세션)과 앱 API(Bearer 세션)가 같은 본체 · 같은 권한 판정을 쓴다. docs/planning/23a-rn-r2-design.md §5 · §7-1
import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());
// 본체는 쿠키 세션을 읽지 않는다 — 읽으면 여기서 터진다.
vi.mock("next/headers", () => ({
  cookies: async () => {
    throw new Error("read-core must not read cookies");
  },
  headers: async () => {
    throw new Error("read-core must not read headers");
  },
}));

import {
  getGuestConversationCore,
  getGuestConversationRowsCore,
  guestReadGate,
  listGuestConversationsCore,
  listMoreGuestConversationsCore,
  searchGuestConversationsCore,
  type GuestReadDeps,
} from "@/lib/guest-messages/read-core";
import type { AppSession } from "@/lib/session";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG = uuid(900);
const OTHER_ORG = uuid(901);
const USER = uuid(800);
const MINE = uuid(1);
const FOREIGN = uuid(3);

function conversation(over: Record<string, unknown>) {
  return {
    id: MINE,
    organization_id: ORG,
    provider: "beds24",
    provider_booking_id: "71234567",
    reservation_id: null,
    property_name: "아라키초A",
    room_label: "101",
    channel: "airbnb",
    booking_status: "confirmed",
    check_in_date: "2026-11-20",
    check_out_date: "2026-11-23",
    guest_name: "Emma",
    guest_language: "en",
    status: "awaiting",
    snooze_until: null,
    last_guest_at: "2026-11-12T01:00:00.000Z",
    last_reply_at: null,
    last_message_at: "2026-11-12T01:00:00.000Z",
    ...over,
  };
}

function session(capabilities: string[], organizationId = ORG): AppSession {
  return {
    organization: { id: organizationId, name: "회사" },
    user: { id: USER, name: "직원", preferredLanguage: "ko" },
    capabilities,
  } as unknown as AppSession;
}

let deps: GuestReadDeps;
let handoff: ReturnType<typeof vi.fn<GuestReadDeps["readOpenHandoff"]>>;
let errorSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  const fake = createFakeSupabase(
    {
      guest_conversations: [conversation({}), conversation({ id: FOREIGN, organization_id: OTHER_ORG, guest_name: "Other org" })],
      guest_messages: [
        { id: uuid(11), organization_id: ORG, conversation_id: MINE, direction: "guest", body: "What time is check-in?", body_translated: null, translated_lang: null, sent_at: "2026-11-12T01:00:00.000Z" },
        { id: uuid(12), organization_id: OTHER_ORG, conversation_id: FOREIGN, direction: "guest", body: "other company secret", body_translated: null, translated_lang: null, sent_at: "2026-11-12T01:00:00.000Z" },
      ],
      guest_message_outbox: [],
      guest_message_channel_state: [],
      guest_message_translations: [],
      memberships: [{ user_id: USER, organization_id: ORG, status: "active" }],
      profiles: [{ id: USER, name: "직원" }],
    },
    {
      guest_conversation_last_lines: () => ({ data: [], error: null }),
      mask_access_codes: (args) => ({ data: args.p_texts, error: null }),
      // DB 검색 함수 흉내 — 받은 조직 안에서 손님 이름으로만 맞춘다(실제 SQL 의 조직 분리는 guest-message-search-sql 시험).
      guest_conversation_search: (args, tables) => ({
        data: tables.guest_conversations
          .filter((row) => row.organization_id === args.p_organization_id && String(args.p_like).includes(String(row.guest_name)))
          .map((row) => ({
            conversation_id: row.id, last_message_at: row.last_message_at, guest_name: row.guest_name, reservation_guest_name: null,
            name_hit: true, reference_hit: false, place_hit: false, phone: null, mobile: null, email_hit: false,
            body_message_id: null, body_direction: null, body: null,
          })),
        error: null,
      }),
    },
  );
  handoff = vi.fn<GuestReadDeps["readOpenHandoff"]>(async () => ({ id: uuid(700), status: "open" }));
  deps = { db: fake.client as unknown as GuestReadDeps["db"], readOpenHandoff: handoff };
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
});

function allowed(capabilities: string[], organizationId = ORG) {
  const gate = guestReadGate(session(capabilities, organizationId));
  if (!gate.ok) throw new Error("gate must pass");
  return gate;
}

describe("guestReadGate — 읽기 권한 판정 한 곳", () => {
  it.each([
    ["세션 없음", null, false],
    ["회사 맥락 없음", session(["guest_messages.view"], ""), false],
    ["권한 없음", session([]), false],
    ["답장 권한만(보기 없음)", session(["guest_messages.reply"]), false],
    ["보기", session(["guest_messages.view"]), true],
    ["보기 + 답장", session(["guest_messages.view", "guest_messages.reply"]), true],
  ])("%s", (_name, value, ok) => {
    const gate = guestReadGate(value);
    expect(gate.ok).toBe(ok);
    if (!gate.ok) expect(gate).toEqual({ ok: false, errorKey: "forbidden" });
  });

  it("회사 · 사람 · 언어 · 권한은 세션에서만 온다", () => {
    expect(guestReadGate(session(["guest_messages.view"]))).toEqual({
      ok: true,
      organizationId: ORG,
      userId: USER,
      userName: "직원",
      locale: "ko",
      capabilities: ["guest_messages.view"],
    });
  });
});

describe("읽기 본체 — 받은 DB 클라이언트로, 세션의 회사 안에서만", () => {
  it("목록: 내 회사 대화만", async () => {
    const list = await listGuestConversationsCore(allowed(["guest_messages.view"]), deps, { status: "all" });
    if (!list.ok) throw new Error("list failed");
    expect(list.rows.map((row) => row.id)).toEqual([MINE]);
    expect(list.awaitingCount).toBe(1);
  });

  it("목록: 커서 모양이 틀리면 invalid", async () => {
    expect(await listGuestConversationsCore(allowed(["guest_messages.view"]), deps, { doneUntil: "nope" })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await listMoreGuestConversationsCore(allowed(["guest_messages.view"]), deps, { cursor: "nope" })).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("줄 다시 읽기: 다른 회사 id 는 missing 으로만", async () => {
    const rows = await getGuestConversationRowsCore(allowed(["guest_messages.view"]), deps, { ids: [MINE, FOREIGN], status: "all" });
    if (!rows.ok) throw new Error("rows failed");
    expect(rows.updates.map((update) => update.row.id)).toEqual([MINE]);
    expect(rows.missing).toEqual([FOREIGN]);
  });

  it("줄 다시 읽기: 0개 · 51개 · uuid 아님 → invalid", async () => {
    const auth = allowed(["guest_messages.view"]);
    expect(await getGuestConversationRowsCore(auth, deps, { ids: [] })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await getGuestConversationRowsCore(auth, deps, { ids: Array.from({ length: 51 }, (_, i) => uuid(i + 1)) })).toEqual({ ok: false, errorKey: "invalid" });
    expect(await getGuestConversationRowsCore(auth, deps, { ids: ["x"] })).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("검색: 다른 회사 글은 안 나온다 · 너무 짧은 검색어는 invalid", async () => {
    const auth = allowed(["guest_messages.view"]);
    const found = await searchGuestConversationsCore(auth, deps, { query: "Emma" });
    if (!found.ok) throw new Error("search failed");
    expect(found.query).toBe("Emma");
    expect(found.results.map((result) => result.row.id)).toEqual([MINE]);
    const other = await searchGuestConversationsCore(auth, deps, { query: "Other org" });
    expect(other.ok && other.results).toEqual([]);
    expect(await searchGuestConversationsCore(auth, deps, { query: "a" })).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("대화: 다른 회사의 대화 id 는 없음(not_found) — 넘긴 일도 묻지 않는다", async () => {
    const auth = allowed(["guest_messages.view", "guest_messages.reply"]);
    expect(await getGuestConversationCore(auth, deps, FOREIGN)).toEqual({ ok: false, errorKey: "not_found" });
    expect(handoff).not.toHaveBeenCalled();
    expect(await getGuestConversationCore(auth, deps, "not-a-uuid")).toEqual({ ok: false, errorKey: "invalid" });
  });

  it("대화: 넘긴 일은 답장 권한이 있을 때만 받은 함수로 읽는다", async () => {
    const viewOnly = await getGuestConversationCore(allowed(["guest_messages.view"]), deps, MINE);
    if (!viewOnly.ok) throw new Error("thread failed");
    expect(handoff).not.toHaveBeenCalled();
    expect(viewOnly.thread.openHandoff ?? null).toBeNull();

    const replier = await getGuestConversationCore(allowed(["guest_messages.view", "guest_messages.reply"]), deps, MINE);
    if (!replier.ok) throw new Error("thread failed");
    expect(handoff).toHaveBeenCalledWith(ORG, MINE);
    expect(replier.thread.openHandoff).toEqual({ id: uuid(700), status: "open" });
    expect(replier.thread.messages.map((message) => message.body)).toEqual(["What time is check-in?"]);
  });

  it("대화: 넘긴 일 읽기가 실패해도 대화는 온다 — 기록에는 자리 이름과 오류 이름 · 코드만(문장 없음)", async () => {
    handoff.mockRejectedValueOnce(new Error("rls down"));
    const thread = await getGuestConversationCore(allowed(["guest_messages.view", "guest_messages.reply"]), deps, MINE);
    expect(thread.ok && thread.thread.openHandoff).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith("[guest-messages] thread handoff", "Error -");
  });
});
