// R2-3 — 손님 메시지 읽기 API(`/api/app/v1/guest-messages/…`). docs/planning/23a-rn-r2-design.md §5 · §7-1
//
// 웹 액션(쿠키 세션)과 앱 API(Bearer 세션)를 **같은 가짜 DB · 같은 사람**으로 불러 결과를 표로 비교한다. 세션 조립은 둘 다 진짜 코드
// (`getCurrentAppSession` · `buildAppSessionForUser`)이고, 가짜는 인증 서버 · 권한 표 읽기 · DB 뿐이다.
import { readFileSync } from "node:fs";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: vi.fn() }));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());

type FakeClient = { from: (table: string) => unknown; rpc: (name: string, args: unknown) => unknown };
const state = vi.hoisted(() => ({
  /** Bearer 토큰 → 사람. 없는 토큰은 위조 · 만료. */
  tokens: new Map<string, { sub: string; email: string }>(),
  /** 쿠키 세션의 사람(웹 액션 쪽). */
  cookieClaims: null as null | { sub: string; email?: string },
  supportCookie: "",
  identities: new Map<string, unknown>(),
  service: null as unknown as FakeClient,
  rls: null as unknown as FakeClient,
  /** 앱 쪽이 만든 사용자(RLS) 클라이언트 — 어떤 토큰 · 어떤 회사 머리말로 만들었나. */
  appUserClients: [] as Array<{ accessToken: () => Promise<string>; headers: Record<string, string> }>,
  /** 웹 쪽이 만든 사용자(RLS) 클라이언트의 회사. */
  webUserClientOrgs: [] as string[],
  /** 매니저 단계의 권한 키를 이 목록으로 바꾼다(null = 단계 표 그대로) — 「보기만 가진 사람」을 만들 때. */
  managerCapabilities: null as null | string[],
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options?: { accessToken?: () => Promise<string>; global?: { headers?: Record<string, string> } }) => {
    if (options?.accessToken) state.appUserClients.push({ accessToken: options.accessToken, headers: options.global?.headers ?? {} });
    return {
      auth: {
        getClaims: async (token: string) => {
          const found = state.tokens.get(token);
          return found
            ? { data: { claims: { sub: found.sub, email: found.email, role: "authenticated" } }, error: null }
            : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
        },
        getUser: async (token: string) => {
          const found = state.tokens.get(token);
          return found ? { data: { user: { id: found.sub, email: found.email } }, error: null } : { data: { user: null }, error: { status: 401, message: "bad" } };
        },
      },
      from: (table: string) => state.rls.from(table),
    };
  },
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({
    get: (name: string) => (name === "foldy-support" && state.supportCookie ? { name, value: state.supportCookie } : undefined),
    getAll: () => [],
    set: () => {},
    delete: () => {},
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  SELECTED_ORGANIZATION_HEADER: "x-foldy-org",
  getSupabaseServerClient: async () => ({
    auth: {
      getClaims: async () => (state.cookieClaims ? { data: { claims: state.cookieClaims }, error: null } : { data: null, error: { message: "no session" } }),
    },
    rpc: async () => ({ data: [], error: null }),
  }),
  getSessionSupabaseClient: async (session: { organization: { id: string } }) => {
    state.webUserClientOrgs.push(session.organization.id);
    return state.rls;
  },
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.service }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/capabilities-server", async (orig) => {
  const real = await orig<typeof import("@/lib/capabilities-server")>();
  return {
    ...real,
    computeCapabilities: (...args: Parameters<typeof real.computeCapabilities>) =>
      args[0] === "manager" && !args[1] && state.managerCapabilities ? state.managerCapabilities : real.computeCapabilities(...args),
  };
});
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));

import {
  getGuestConversation,
  getGuestConversationRows,
  listGuestConversations,
  listMoreGuestConversations,
  searchGuestConversations,
} from "@/actions/guest-messages";
import { GET as conversationRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/route";
import { GET as moreRoute } from "@/app/api/app/v1/guest-messages/conversations/more/route";
import { GET as listRoute } from "@/app/api/app/v1/guest-messages/conversations/route";
import { POST as rowsRoute } from "@/app/api/app/v1/guest-messages/rows/route";
import * as searchModule from "@/app/api/app/v1/guest-messages/search/route";
import {
  GUEST_CHANNEL_FILTERS,
  GUEST_MESSAGES_LIMITS,
  GUEST_ROWS_PATH,
  GUEST_STATUS_FILTERS,
  guestConversationListPath,
  guestConversationMorePath,
  guestConversationPath,
  GUEST_SEARCH_PATH,
} from "@/lib/app-api/contract/guest-messages";
import { INBOX_CHANNEL_FILTERS, INBOX_STATUS_FILTERS } from "@/lib/guest-messages/inbox-model";
import { DONE_CURSOR_MAX_LENGTH, DONE_PAGE_SIZE } from "@/lib/guest-messages/inbox-paging";
import { SEARCH_MAX_CHARS, SEARCH_MIN_CHARS } from "@/lib/guest-messages/inbox-search";
import { MEDIA_COPY_LIMITS } from "@/lib/guest-messages/message-media";
import { LIVE_ROWS_LIMIT } from "@/lib/guest-messages/read-core";
import { LIVE_CHANGE_MAX_KEYS } from "@/lib/live-refresh-schedule";
import { guestLiveTopic, LIVE_BROADCAST_EVENT } from "@/lib/live-sources";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const A_AWAITING = uuid(1);
const A_DONE = uuid(2);
const B_AWAITING = uuid(3);
const NOWHERE = uuid(99);
const HANDOFF = uuid(700);
const GUEST_TEXT = "What time is check-in? My phone is 090-1111-2222";
const NOW = new Date("2026-11-12T03:00:00.000Z");
// 출입 코드가 든 우리 쪽 글 — 숫자 꼴(4821)은 건물 정보로, 글자 꼴(tigerblue)은 저장소(DB 함수)가 가린다.
const HOST_CODE_ID = uuid(21);
const DIGIT_CODE = "4821";
const STORED_CODE = "tigerblue";
const HOST_CODE_TEXT = `Door code is ${DIGIT_CODE}# and the room pin is ${STORED_CODE}. Enjoy!`;
/** 처리 끝 더 보기 커서 — `<마지막 메시지 시각>|<대화 id>`. 이 시각보다 앞선 처리 끝 대화(A_DONE)가 나온다. */
const DONE_CURSOR = `2026-11-12T00:00:00.000Z|${uuid(99)}`;
let withCodes = false;

const PEOPLE = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  staff: "a0000000-0000-4000-8000-000000000003",
  multi: "a0000000-0000-4000-8000-000000000005",
  operator: "a0000000-0000-4000-8000-000000000006",
  otherCompany: "a0000000-0000-4000-8000-000000000007",
} as const;
type Person = keyof typeof PEOPLE;
// 진짜 접근 토큰처럼 세 토막이어야 한다(모양이 다르면 서버가 인증 서버에 묻기도 전에 거절한다).
const tokenOf = (person: Person) => `head.${person}.sign`;

function profile(id: string, extra: Record<string, unknown> = {}) {
  return {
    id, name: `이름-${id.slice(-1)}`, birth_date: "1990-01-01", gender: null, phone_number: "+81-90-0000-0000", preferred_language: "ko",
    last_used_organization_id: null, bottom_nav_tabs: null, can_generate_report: false, nationality: "KR", name_ko: "김", name_ja: "", name_en: "Kim", name_katakana: "キム",
    ...extra,
  };
}
function membership(orgId: string, tier: string, extra: Record<string, unknown> = {}) {
  return {
    organization_id: orgId, tier, status: "active", joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: orgId, name: `회사-${orgId.slice(0, 4)}`, status: "active" }, teams: null, ...extra,
  };
}
function person(name: Person, memberships: unknown[], profileExtra: Record<string, unknown> = {}, platformAdminRole: string | null = null) {
  state.identities.set(PEOPLE[name], { profile: profile(PEOPLE[name], profileExtra), platformAdminRole, memberships });
}

function conversation(id: string, organizationId: string, over: Record<string, unknown> = {}) {
  return {
    id, organization_id: organizationId, provider: "beds24", provider_booking_id: `b-${id.slice(-3)}`, reservation_id: null,
    property_name: "아라키초A", room_label: "101", channel: "airbnb", booking_status: "confirmed",
    check_in_date: "2026-11-20", check_out_date: "2026-11-23", guest_name: "Emma", guest_language: "en", status: "awaiting", snooze_until: null,
    last_guest_at: "2026-11-12T01:00:00.000Z", last_reply_at: null, last_message_at: "2026-11-12T01:00:00.000Z", ...over,
  };
}
function message(n: number, organizationId: string, conversationId: string, body: string) {
  return { id: uuid(n), organization_id: organizationId, conversation_id: conversationId, direction: "guest", body, body_translated: null, translated_lang: null, sent_at: "2026-11-12T01:00:00.000Z" };
}

function seed() {
  state.service = createFakeSupabase(
    {
      guest_conversations: [
        conversation(A_AWAITING, ORG_A),
        conversation(A_DONE, ORG_A, { status: "done", guest_name: "Liam", last_reply_at: "2026-11-11T05:00:00.000Z", last_message_at: "2026-11-11T05:00:00.000Z" }),
        conversation(B_AWAITING, ORG_B, { guest_name: "Emma B" }),
      ],
      guest_messages: [
        message(11, ORG_A, A_AWAITING, GUEST_TEXT),
        message(12, ORG_A, A_DONE, "Thanks!"),
        message(13, ORG_B, B_AWAITING, "other company secret"),
        ...(withCodes ? [{ ...message(21, ORG_A, A_AWAITING, HOST_CODE_TEXT), direction: "host", sent_at: "2026-11-12T02:00:00.000Z" }] : []),
      ],
      guest_message_outbox: [],
      // 건물 정보의 공용 출입 코드 — 못 보는 사람에게는 이 값이 우리 쪽 글에서 가려진다.
      property_operation_infos: withCodes
        ? [{ organization_id: ORG_A, canonical_name: "아라키초A", address_ko: null, address_ja: null, address_en: null, shared_access: [{ labelKey: "doorPassword", code: `${DIGIT_CODE}#` }], note: null, updated_at: "2026-11-01T00:00:00Z", guest_info: null, guest_info_updated_at: null }]
        : [],
      guest_message_channel_state: [],
      guest_message_translations: [],
      memberships: Object.values(PEOPLE).map((id) => ({ user_id: id, organization_id: ORG_A, status: "active" })),
      profiles: Object.values(PEOPLE).map((id) => ({ id, name: "직원" })),
    },
    {
      guest_conversation_last_lines: (args) => ({
        data: withCodes ? [A_AWAITING, A_DONE].filter((id) => (args.p_conversation_ids as string[]).includes(id)).map((id) => ({ conversation_id: id, direction: "host", body: HOST_CODE_TEXT })) : [],
        error: null,
      }),
      // 실제 DB 함수처럼 저장소 값을 가린 글을 돌려준다(값 자체는 서버로 오지 않는다).
      mask_access_codes: (args) => ({ data: (args.p_texts as string[]).map((text) => text.split(STORED_CODE).join("••••")), error: null }),
      guest_conversation_search: (args, tables) => ({
        data: tables.guest_conversations
          .filter((row) => row.organization_id === args.p_organization_id)
          .map((row) => {
            const needle = String(args.p_like).replace(/%/g, "").toLowerCase();
            const nameHit = String(row.guest_name).toLowerCase().includes(needle);
            const bodyHit = withCodes && row.id === A_AWAITING && HOST_CODE_TEXT.toLowerCase().includes(needle);
            return {
              conversation_id: row.id, last_message_at: row.last_message_at, guest_name: row.guest_name, reservation_guest_name: null,
              name_hit: nameHit, reference_hit: false, place_hit: false, phone: null, mobile: null, email_hit: false,
              body_message_id: bodyHit ? HOST_CODE_ID : null, body_direction: bodyHit ? "host" : null, body: bodyHit ? HOST_CODE_TEXT : null,
              hit: nameHit || bodyHit,
            };
          })
          .filter((row) => row.hit),
        error: null,
      }),
    },
  ).client as unknown as FakeClient;
  state.rls = createFakeSupabase({
    ai_handoffs: [{ id: HANDOFF, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_AWAITING, status: "open" }],
  }).client as unknown as FakeClient;
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [tokenOf(name), { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.cookieClaims = null;
  state.supportCookie = "";
  state.appUserClients = [];
  state.webUserClientOrgs = [];
  state.managerCapabilities = null;
  withCodes = false;
  state.identities.clear();
  person("admin", [membership(ORG_A, "admin")]);
  person("manager", [membership(ORG_A, "manager", { teams: { kind: "office" } })]);
  person("staff", [membership(ORG_A, "staff", { teams: { kind: "field" } })]);
  person("multi", [membership(ORG_A, "admin"), membership(ORG_B, "manager", { joined_at: "2026-02-01T00:00:00Z" })], { last_used_organization_id: ORG_B });
  person("operator", [membership(ORG_A, "manager")], {}, "admin");
  person("otherCompany", [membership(ORG_B, "admin")]);
  seed();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ── 부르는 도우미 ────────────────────────────────────────────────────────────────────────────────

type Call = { method?: "GET" | "POST"; token?: string | null; body?: unknown; headers?: Record<string, string> };
function request(path: string, init: Call = {}) {
  return new Request(`https://app.test${path}`, {
    method: init.method ?? "GET",
    headers: { ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
    ...(init.body === undefined ? {} : { body: typeof init.body === "string" ? init.body : JSON.stringify(init.body) }),
  });
}
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, text, cache: response.headers.get("cache-control") };
}
const searchRoute = searchModule.POST;
const NO_FILTER = { status: null, building: null, channel: null } as const;
const api = {
  list: (init: Call, query: Partial<Parameters<typeof guestConversationListPath>[0]> = {}) =>
    listRoute(request(guestConversationListPath({ ...NO_FILTER, doneUntil: null, ...query }), init)).then(read),
  listRaw: (search: string, init: Call) => listRoute(request(`/api/app/v1/guest-messages/conversations${search}`, init)).then(read),
  more: (init: Call, cursor: string) => moreRoute(request(guestConversationMorePath({ ...NO_FILTER, status: "done", cursor }), init)).then(read),
  moreRaw: (search: string, init: Call) => moreRoute(request(`/api/app/v1/guest-messages/conversations/more${search}`, init)).then(read),
  search: (init: Call, q: string) => searchRoute(request(GUEST_SEARCH_PATH, { ...init, method: "POST", body: { q, building: null, channel: null } })).then(read),
  searchRaw: (body: unknown, init: Call) => searchRoute(request(GUEST_SEARCH_PATH, { ...init, method: "POST", body })).then(read),
  rows: (init: Call, body: unknown) => rowsRoute(request(GUEST_ROWS_PATH, { ...init, method: "POST", body })).then(read),
  conversation: (init: Call, id: string) =>
    conversationRoute(request(id.includes("/") ? id : guestConversationPath(id), init), { params: Promise.resolve({ id }) }).then(read),
  conversationRaw: (id: string, init: Call) =>
    conversationRoute(request(`/api/app/v1/guest-messages/conversations/${encodeURIComponent(id)}`, init), { params: Promise.resolve({ id }) }).then(read),
};
const as = (name: Person): Call => ({ token: tokenOf(name) });
/** 웹 액션을 그 사람의 쿠키 세션으로. */
async function web<T>(name: Person, run: () => Promise<T>): Promise<T> {
  state.cookieClaims = { sub: PEOPLE[name], email: `${name}@example.com` };
  try {
    return await run();
  } finally {
    state.cookieClaims = null;
  }
}
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const WEB_ERROR_TO_API = { invalid: ["invalid_request", 400], forbidden: ["forbidden", 403], not_found: ["not_found", 404], failed: ["failed", 500] } as const;

/** 웹 액션 결과와 API 응답이 같은가 — 실패는 오류 키 대응표로, 성공은 API 에만 있는 칸(`live` · `mediaExpiresAt`)을 뺀 몸통이 글자까지 같아야 한다. */
function expectSame(webResult: { ok: boolean; errorKey?: string }, apiResult: Awaited<ReturnType<typeof read>>, apiOnly: string[] = []) {
  expect(apiResult.cache).toBe("no-store");
  if (!webResult.ok) {
    const [errorKey, status] = WEB_ERROR_TO_API[webResult.errorKey as keyof typeof WEB_ERROR_TO_API];
    expect(apiResult).toMatchObject({ status, body: { ok: false, errorKey } });
    return;
  }
  expect(apiResult.status).toBe(200);
  const body = { ...apiResult.body };
  for (const key of apiOnly) {
    expect(body).toHaveProperty(key);
    delete body[key];
  }
  expect(body).toEqual(plain(webResult));
}

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────

describe("단계별 — 웹 액션과 API 의 허용 · 결과가 같다", () => {
  const ROLES: Person[] = ["admin", "manager", "staff"];

  it.each(ROLES)("%s — 목록", async (role) => {
    for (const status of ["awaiting", "done", "all"] as const) {
      expectSame(await web(role, () => listGuestConversations({ status })), await api.list(as(role), { status }), ["live"]);
    }
  });

  it.each(ROLES)("%s — 처리 끝 더 보기", async (role) => {
    const cursor = DONE_CURSOR;
    const viaApi = await api.more(as(role), cursor);
    if (role !== "staff") expect(viaApi.body.rows.map((row: { id: string }) => row.id)).toEqual([A_DONE]);
    expectSame(await web(role, () => listMoreGuestConversations({ status: "done", cursor })), await api.more(as(role), cursor));
  });

  it.each(ROLES)("%s — 줄 다시 읽기(내 회사 · 다른 회사 · 없는 id)", async (role) => {
    const input = { ids: [A_AWAITING, A_DONE, B_AWAITING, NOWHERE], status: "awaiting" };
    expectSame(await web(role, () => getGuestConversationRows(input)), await api.rows(as(role), input));
  });

  it.each(ROLES)("%s — 검색", async (role) => {
    expectSame(await web(role, () => searchGuestConversations({ query: "Emma" })), await api.search(as(role), "Emma"));
  });

  it.each(ROLES)("%s — 대화 한 건(내 회사 · 다른 회사 · 없는 id)", async (role) => {
    for (const id of [A_AWAITING, A_DONE, B_AWAITING, NOWHERE]) {
      expectSame(await web(role, () => getGuestConversation(id)), await api.conversation(as(role), id), ["live", "mediaExpiresAt"]);
    }
  });

  it("표가 같은 값끼리 비교한 게 아니다 — 어드민 · 매니저는 보이고 스태프는 forbidden", async () => {
    expect((await api.list(as("admin"))).body.rows.map((row: { id: string }) => row.id).sort()).toEqual([A_AWAITING, A_DONE]);
    expect((await api.list(as("manager"), { status: "all" })).body.rows).toHaveLength(2);
    expect(await api.list(as("staff"))).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
    expect(await web("staff", () => listGuestConversations())).toEqual({ ok: false, errorKey: "forbidden" });
    const thread = await api.conversation(as("admin"), A_AWAITING);
    expect(thread.body.thread.messages.map((line: { body: string }) => line.body)).toEqual([GUEST_TEXT]);
    expect(thread.body.thread.openHandoff).toEqual({ id: HANDOFF, status: "open" });
  });

  it("목록 · 개수가 웹과 같다", async () => {
    const fromWeb = await web("admin", () => listGuestConversations({ status: "all" }));
    const fromApi = (await api.list(as("admin"), { status: "all" })).body;
    if (!fromWeb.ok) throw new Error("web list must pass");
    expect(fromApi.rows.map((row: { id: string }) => row.id)).toEqual(fromWeb.rows.map((row) => row.id));
    expect(fromApi.rows).toHaveLength(2);
    expect(fromApi.awaitingCount).toBe(fromWeb.awaitingCount);
    expect(fromApi.awaitingCount).toBe(1);
    expect(fromApi.navAwaitingCount).toBe(fromWeb.navAwaitingCount);
  });
});

describe("회사 분리", () => {
  it("다른 회사의 대화 id 는 「없음」 — 넘긴 일도 묻지 않는다", async () => {
    expect(await api.conversation(as("admin"), B_AWAITING)).toMatchObject({ status: 404, body: { ok: false, errorKey: "not_found" } });
    expect(state.appUserClients).toHaveLength(0);
    const missing = await api.conversation(as("admin"), NOWHERE);
    expect(missing.text).toBe((await api.conversation(as("admin"), B_AWAITING)).text);
  });

  it("줄 다시 읽기 — 다른 회사 id 는 missing 으로만, 검색 · 목록에도 안 나온다", async () => {
    const rows = await api.rows(as("admin"), { ids: [A_AWAITING, B_AWAITING] });
    expect(rows.body.updates.map((update: { row: { id: string } }) => update.row.id)).toEqual([A_AWAITING]);
    expect(rows.body.missing).toEqual([B_AWAITING]);
    expect((await api.search(as("admin"), "Emma")).body.results.map((hit: { row: { id: string } }) => hit.row.id)).toEqual([A_AWAITING]);
    expect(JSON.stringify((await api.list(as("admin"), { status: "all" })).body)).not.toContain(B_AWAITING);
  });

  it("요청이 준 회사 id 는 어디에도 쓰지 않는다(쿼리 · 머리말 · 몸통)", async () => {
    const viaQuery = await api.listRaw(`?organizationId=${ORG_B}&organization_id=${ORG_B}`, as("admin"));
    const viaHeader = await api.list({ ...as("admin"), headers: { "x-foldy-org": ORG_B } });
    for (const result of [viaQuery, viaHeader]) {
      expect(result.body.rows.map((row: { id: string }) => row.id).sort()).toEqual([A_AWAITING, A_DONE]);
      expect(result.body.live.organizationId).toBe(ORG_A);
    }
    const rows = await api.rows(as("admin"), { ids: [B_AWAITING], organizationId: ORG_B });
    expect(rows.body).toMatchObject({ updates: [], missing: [B_AWAITING] });
  });

  it("두 회사 사람 — 회사를 바꾸면 이전 회사의 대화는 안 보인다", async () => {
    // 지금 회사 = B
    expect((await api.list(as("multi"))).body.rows.map((row: { id: string }) => row.id)).toEqual([B_AWAITING]);
    expect((await api.conversation(as("multi"), B_AWAITING)).status).toBe(200);
    expect((await api.conversation(as("multi"), A_AWAITING)).status).toBe(404);
    // 회사 바꾸기(R2-1 route 가 하는 일 = 마지막에 쓴 회사 저장) 뒤 — 같은 토큰
    person("multi", [membership(ORG_A, "admin"), membership(ORG_B, "manager", { joined_at: "2026-02-01T00:00:00Z" })], { last_used_organization_id: ORG_A });
    const list = await api.list(as("multi"));
    expect(list.body.rows.map((row: { id: string }) => row.id).sort()).toEqual([A_AWAITING, A_DONE]);
    expect(list.body.live).toEqual({ topic: guestLiveTopic(ORG_A), event: LIVE_BROADCAST_EVENT, organizationId: ORG_A });
    expect(await api.conversation(as("multi"), B_AWAITING)).toMatchObject({ status: 404, body: { errorKey: "not_found" } });
    expect((await api.rows(as("multi"), { ids: [B_AWAITING] })).body.missing).toEqual([B_AWAITING]);
  });
});

describe("토큰 · 쿠키", () => {
  const everyEndpoint = (init: Call) => [
    api.list(init),
    api.more(init, DONE_CURSOR),
    api.search(init, "Emma"),
    api.rows(init, { ids: [A_AWAITING] }),
    api.conversation(init, A_AWAITING),
  ];

  it.each([
    ["토큰 없음", {}],
    ["위조 토큰", { token: "forged.token.value" }],
    ["만료 토큰(인증 서버가 거절)", { token: "head.expired.sign" }],
    ["Bearer 가 아닌 머리말", { headers: { authorization: `Basic ${tokenOf("admin")}` } }],
  ] as [string, Call][])("%s — 다섯 주소 모두 401, 몸통에 데이터 없음", async (_name, init) => {
    for (const result of await Promise.all(everyEndpoint(init))) {
      expect(result).toMatchObject({ status: 401, cache: "no-store", body: { ok: false, errorKey: "unauthorized" } });
      expect(result.text).not.toContain("Emma");
    }
  });

  it("쿠키만 보내면 거절 — 웹에 로그인한 어드민의 쿠키가 있어도", async () => {
    state.cookieClaims = { sub: PEOPLE.admin, email: "admin@example.com" };
    for (const result of await Promise.all(everyEndpoint({ headers: { cookie: "sb-x-auth-token=web-session" } }))) {
      expect(result).toMatchObject({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    }
  });

  it("쿠키에 다른 사람이 로그인돼 있어도 토큰의 사람 · 회사로 읽는다", async () => {
    state.cookieClaims = { sub: PEOPLE.otherCompany, email: "other@example.com" };
    const list = await api.list({ ...as("admin"), headers: { cookie: "sb-x-auth-token=web-session" } });
    expect(list.body.rows.map((row: { id: string }) => row.id).sort()).toEqual([A_AWAITING, A_DONE]);
    // 거꾸로: 쿠키는 어드민, 토큰은 권한 없는 스태프 → 쿠키 덕을 보지 않는다
    state.cookieClaims = { sub: PEOPLE.admin, email: "admin@example.com" };
    expect((await api.list(as("staff"))).status).toBe(403);
  });

  it("지원 보기 쿠키가 섞여도 토큰 사용자의 회사", async () => {
    state.supportCookie = `v1.${ORG_B}.33333333-3333-4333-8333-333333333333.${Math.floor(NOW.getTime() / 1000) + 3600}`;
    state.cookieClaims = { sub: PEOPLE.operator, email: "operator@example.com" };
    const init = { ...as("operator"), headers: { cookie: `foldy-support=${state.supportCookie}` } };
    const list = await api.list(init);
    expect(list.status).toBe(200);
    expect(list.body.rows.map((row: { id: string }) => row.id).sort()).toEqual([A_AWAITING, A_DONE]);
    expect(list.body.live.organizationId).toBe(ORG_A);
    expect((await api.conversation(init, B_AWAITING)).status).toBe(404);
    expect((await api.conversation(init, A_AWAITING)).status).toBe(200);
    expect(state.appUserClients.at(-1)?.headers).toEqual({ "x-foldy-org": ORG_A });
  });

  it.each([
    ["소속 정지", () => person("admin", [membership(ORG_A, "admin", { status: "suspended" })])],
    ["소속 없어짐(탈퇴)", () => person("admin", [membership(ORG_A, "admin", { status: "removed" })])],
    ["회사 정지", () => person("admin", [membership(ORG_A, "admin", { organizations: { id: ORG_A, name: "x", status: "suspended" } })])],
  ])("%s — 받아 둔 토큰으로도 못 읽는다", async (_name, arrange) => {
    arrange();
    for (const result of await Promise.all(everyEndpoint(as("admin")))) {
      expect(result.status).toBe(403);
      expect(result.body.ok).toBe(false);
      expect(result.text).not.toContain("Emma");
    }
    // 웹도 같은 사람에게 닫혀 있다
    expect(await web("admin", () => listGuestConversations())).toEqual({ ok: false, errorKey: "forbidden" });
  });

  it("회사 없는 운영자 — operator_only", async () => {
    person("operator", [], {}, "admin");
    expect(await api.list(as("operator"))).toMatchObject({ status: 403, body: { ok: false, errorKey: "operator_only" } });
  });
});

describe("넘긴 일 — 토큰의 RLS 클라이언트로만", () => {
  it("앱: 보낸 토큰 + 세션의 회사 머리말로 만든 클라이언트 · 웹: 쿠키 세션 클라이언트", async () => {
    const fromApi = await api.conversation(as("admin"), A_AWAITING);
    expect(fromApi.body.thread.openHandoff).toEqual({ id: HANDOFF, status: "open" });
    expect(state.appUserClients).toHaveLength(1);
    expect(await state.appUserClients[0].accessToken()).toBe(tokenOf("admin"));
    expect(state.appUserClients[0].headers).toEqual({ "x-foldy-org": ORG_A });
    expect(state.webUserClientOrgs).toEqual([]);

    await web("admin", () => getGuestConversation(A_AWAITING));
    expect(state.webUserClientOrgs).toEqual([ORG_A]);
    expect(state.appUserClients).toHaveLength(1);
  });

  it("넘긴 일을 못 읽어도 대화는 온다", async () => {
    state.rls = { from: () => { throw new Error("rls down"); }, rpc: () => null };
    const result = await api.conversation(as("admin"), A_AWAITING);
    expect(result.status).toBe(200);
    expect(result.body.thread.openHandoff).toBeNull();
  });
});

describe("응답에만 있는 칸", () => {
  it("목록 · 대화 — 실시간 토픽 · 이벤트 · 회사 id 를 서버가 준다(앱이 조립하지 않는다)", async () => {
    const live = { topic: guestLiveTopic(ORG_A), event: LIVE_BROADCAST_EVENT, organizationId: ORG_A };
    expect((await api.list(as("admin"))).body.live).toEqual(live);
    expect((await api.conversation(as("admin"), A_AWAITING)).body.live).toEqual(live);
    expect(live.topic).toBe(`guest-messages:${ORG_A}`);
  });

  it("대화 — 사진 주소가 끝나는 시각 = 읽기 시작 + 30분", async () => {
    const result = await api.conversation(as("admin"), A_AWAITING);
    expect(result.body.mediaExpiresAt).toBe(new Date(NOW.getTime() + 30 * 60 * 1000).toISOString());
  });
});

describe("입력 — 모양 · 개수 · 길이", () => {
  const admin = () => as("admin");
  const INVALID = { status: 400, cache: "no-store", body: { ok: false, errorKey: "invalid_request" } };

  it.each([
    ["모르는 상태", "?status=everything"],
    ["모르는 채널", "?channel=tiktok"],
    ["건물 이름 121자", `?building=${"가".repeat(121)}`],
    ["커서 81자", `?doneUntil=${"1".repeat(81)}`],
    ["커서 모양 틀림", "?status=done&doneUntil=not-a-cursor"],
  ])("목록 · %s → invalid_request", async (_name, search) => {
    expect(await api.listRaw(search, admin())).toMatchObject(INVALID);
  });

  it.each([
    ["커서 없음", "?status=done"],
    ["커서 모양 틀림", "?status=done&cursor=yesterday"],
    ["커서 81자", `?cursor=${"1".repeat(81)}`],
  ])("더 보기 · %s → invalid_request", async (_name, search) => {
    expect(await api.moreRaw(search, admin())).toMatchObject(INVALID);
  });

  it.each([
    ["몸통 없음", undefined],
    ["JSON 아님", "{nope"],
    ["배열", ["Emma"]],
    ["검색어 없음", {}],
    ["검색어가 글자가 아님", { q: 123 }],
    ["한 글자", { q: "a" }],
    ["공백뿐", { q: "   " }],
    ["한도 초과", { q: "a".repeat(SEARCH_MAX_CHARS + 1) }],
    ["모르는 채널", { q: "Emma", channel: "tiktok" }],
    ["건물이 글자가 아님", { q: "Emma", building: 7 }],
    ["너무 큰 몸통", { q: "Emma", building: "x".repeat(20_000) }],
  ])("검색 · %s → invalid_request", async (_name, body) => {
    expect(await api.searchRaw(body, admin())).toMatchObject(INVALID);
  });

  it("검색 · 줄 다시 읽기 — 모르는 칸은 무시한다(계약이 늘어도 옛 서버가 깨지지 않게). 회사 id 를 넣어도 쓰이지 않는다", async () => {
    const found = await api.searchRaw({ q: "Emma", building: null, channel: null, organizationId: ORG_B, later: { any: 1 } }, admin());
    expect(found.status).toBe(200);
    expect(found.body.results.map((hit: { row: { id: string } }) => hit.row.id)).toEqual([A_AWAITING]);
    const rows = await api.rows(admin(), { ids: [A_AWAITING, B_AWAITING], organizationId: ORG_B, later: true });
    expect(rows.status).toBe(200);
    expect(rows.body.updates.map((update: { row: { id: string } }) => update.row.id)).toEqual([A_AWAITING]);
    expect(rows.body.missing).toEqual([B_AWAITING]);
  });

  it("검색은 POST 만 — 검색어가 주소에 실리지 않게 GET 은 없다", () => {
    expect(Object.keys(searchModule).filter((key) => /^(GET|POST|PUT|PATCH|DELETE|HEAD)$/.test(key))).toEqual(["POST"]);
    expect(GUEST_SEARCH_PATH).toBe("/api/app/v1/guest-messages/search");
  });

  it.each([
    ["몸통 없음", undefined],
    ["JSON 아님", "{not json"],
    ["배열", [A_AWAITING]],
    ["ids 없음", {}],
    ["ids 0개", { ids: [] }],
    ["ids 51개", { ids: Array.from({ length: 51 }, (_, i) => uuid(1000 + i)) }],
    ["uuid 아님", { ids: ["1; drop table"] }],
    ["숫자 id", { ids: [1] }],
    ["doneHasMore 글자", { ids: [A_AWAITING], doneHasMore: "yes" }],
    ["모르는 상태", { ids: [A_AWAITING], status: "everything" }],
    ["16KB 넘는 몸통", { ids: [A_AWAITING], pad: "x".repeat(17_000) }],
  ])("줄 다시 읽기 · %s → invalid_request", async (_name, body) => {
    expect(await api.rows(admin(), body)).toMatchObject(INVALID);
  });

  it("줄 다시 읽기 — 50개까지는 받는다", async () => {
    const result = await api.rows(admin(), { ids: [A_AWAITING, ...Array.from({ length: 49 }, (_, i) => uuid(1000 + i))] });
    expect(result.status).toBe(200);
    expect(result.body.updates).toHaveLength(1);
    expect(result.body.missing).toHaveLength(49);
  });

  it.each([["uuid 아님", "1234"], ["글자", "latest"], ["SQL 조각", "x' or '1'='1"]])("대화 id · %s → invalid_request", async (_name, id) => {
    expect(await api.conversationRaw(id, admin())).toMatchObject(INVALID);
  });

  it("권한 판정이 입력 판정보다 먼저 — 권한 없는 사람에게 입력 오류를 알려 주지 않는다", async () => {
    expect((await api.listRaw("?status=everything", as("staff"))).body.errorKey).toBe("forbidden");
    expect((await api.rows(as("staff"), { ids: [] })).body.errorKey).toBe("forbidden");
    expect((await api.listRaw("?status=everything", {})).body.errorKey).toBe("unauthorized");
  });
});

describe("계약의 한도 · 값 목록 = 서버 상수", () => {
  it("한쪽만 바뀌면 여기서 멈춘다", () => {
    expect(GUEST_MESSAGES_LIMITS).toMatchObject({
      cursorMaxLength: DONE_CURSOR_MAX_LENGTH,
      searchQueryMinLength: SEARCH_MIN_CHARS,
      searchQueryMaxLength: SEARCH_MAX_CHARS,
      rowsMaxIds: LIVE_ROWS_LIMIT,
      liveMaxKeys: LIVE_CHANGE_MAX_KEYS,
      donePageSize: DONE_PAGE_SIZE,
      mediaUrlTtlSeconds: MEDIA_COPY_LIMITS.signedUrlTtlSec,
    });
    // 대화 한 건의 메시지 수는 서버 파일 안의 값이다(내보내지 않는 상수) — 글자로 맞춰 본다.
    const threadLimit = /const THREAD_MESSAGE_LIMIT = (\d+);/.exec(readFileSync("src/lib/guest-messages/inbox-server.ts", "utf8"));
    expect(Number(threadLimit?.[1])).toBe(GUEST_MESSAGES_LIMITS.threadMessageLimit);
    expect([...GUEST_STATUS_FILTERS].sort()).toEqual([...INBOX_STATUS_FILTERS].sort());
    expect([...GUEST_CHANNEL_FILTERS].sort()).toEqual([...INBOX_CHANNEL_FILTERS].sort());
    // 신호 하나가 건드릴 수 있는 대화 수는 한 번에 다시 읽을 수 있는 수를 넘지 않는다.
    expect(GUEST_MESSAGES_LIMITS.liveMaxKeys).toBeLessThanOrEqual(GUEST_MESSAGES_LIMITS.rowsMaxIds);
  });
});

describe("출입 코드 — 볼 권한이 없으면 우리 쪽 글의 코드를 가린다", () => {
  const VIEW_ONLY = ["guest_messages.view"];
  async function everywhere() {
    const list = await api.list(as("manager"), { status: "all" });
    const rows = await api.rows(as("manager"), { ids: [A_AWAITING] });
    const search = await api.search(as("manager"), "Door code");
    const thread = await api.conversation(as("manager"), A_AWAITING);
    for (const result of [list, rows, search, thread]) expect(result.status).toBe(200);
    return {
      list: list.body.rows.find((row: { id: string }) => row.id === A_AWAITING).lastLine.body as string,
      rows: rows.body.updates[0].row.lastLine.body as string,
      search: search.body.results[0].match.snippet.text as string,
      thread: thread.body.thread.messages.find((line: { id: string }) => line.id === HOST_CODE_ID).body as string,
      all: [list, rows, search, thread].map((result) => result.text).join("\n"),
    };
  }

  it.each([
    ["보기만", VIEW_ONLY],
    ["보기 + 답장", ["guest_messages.view", "guest_messages.reply"]],
  ])("%s — 목록 미리보기 · 줄 다시 읽기 · 검색 · 대화 어디에도 코드가 없다", async (_name, capabilities) => {
    withCodes = true;
    seed();
    state.managerCapabilities = capabilities;
    const seen = await everywhere();
    for (const where of ["list", "rows", "search", "thread"] as const) {
      expect(seen[where]).toContain("Door code");
      expect(seen[where]).not.toContain(DIGIT_CODE);
      expect(seen[where]).not.toContain(STORED_CODE);
    }
    expect(seen.all).not.toContain(DIGIT_CODE);
    expect(seen.all).not.toContain(STORED_CODE);
  });

  it.each([
    ["관리 권한", ["guest_messages.view", "guest_messages.manage"]],
    ["건물 정보 편집", ["guest_messages.view", "property_info.edit"]],
    ["매니저 단계 그대로", null],
  ])("%s — 그대로 보인다", async (_name, capabilities) => {
    withCodes = true;
    seed();
    state.managerCapabilities = capabilities;
    const seen = await everywhere();
    for (const where of ["list", "rows", "search", "thread"] as const) {
      expect(seen[where]).toContain(DIGIT_CODE);
      expect(seen[where]).toContain(STORED_CODE);
    }
  });

  it.each([
    ["보기만", VIEW_ONLY, false],
    ["매니저 단계 그대로", null, true],
  ])("처리 끝 더 보기 — %s", async (_name, capabilities, visible) => {
    withCodes = true;
    seed();
    state.managerCapabilities = capabilities;
    const more = await api.more(as("manager"), DONE_CURSOR);
    expect(more.status).toBe(200);
    const line = more.body.rows.find((row: { id: string }) => row.id === A_DONE).lastLine.body as string;
    expect(line).toContain("Door code");
    expect(line.includes(DIGIT_CODE)).toBe(visible);
    expect(line.includes(STORED_CODE)).toBe(visible);
  });

  it("못 보는 사람이 코드 값으로 찾으면 결과 없음 — 검색으로 코드를 알아내지 못한다", async () => {
    withCodes = true;
    seed();
    state.managerCapabilities = VIEW_ONLY;
    for (const query of [STORED_CODE, DIGIT_CODE]) {
      const found = await api.search(as("manager"), query);
      expect(found.status).toBe(200);
      expect(found.text).not.toContain(HOST_CODE_ID);
    }
  });
});

describe("서버 기록 — 메시지 본문 · 고객 정보는 남기지 않는다", () => {
  const logged = () => JSON.stringify([...errorSpy.mock.calls, ...logSpy.mock.calls, ...warnSpy.mock.calls].map((call) => call.map((value: unknown) => (value instanceof Error ? `${value.message} ${value.stack}` : value))));

  it("성공 · 거절 · DB 실패 어느 길에서도", async () => {
    await api.list(as("admin"), { status: "all" });
    await api.conversation(as("admin"), A_AWAITING);
    await api.search(as("admin"), "Emma");
    await api.conversation(as("staff"), A_AWAITING);
    await api.searchRaw({ q: "Emma 090-1111-2222", channel: "tiktok" }, as("admin"));
    await api.searchRaw({ q: "Emma 090-1111-2222".repeat(20) }, as("admin"));
    await api.searchRaw("{\"q\":\"Emma 090-1111-2222", as("admin"));
    await api.rows(as("admin"), { ids: ["Emma 090-1111-2222"] });
    state.service = { from: () => { throw new Error("db down"); }, rpc: () => { throw new Error("db down"); } };
    for (const result of [await api.list(as("admin")), await api.search(as("admin"), "Emma"), await api.conversation(as("admin"), A_AWAITING)]) {
      expect(result).toMatchObject({ status: 500, cache: "no-store", body: { ok: false, errorKey: "failed" } });
      expect(result.text).not.toContain("db down");
    }
    const text = logged();
    for (const secret of [GUEST_TEXT, "090-1111-2222", "Emma", "check-in", tokenOf("admin")]) expect(text).not.toContain(secret);
    expect(errorSpy).toHaveBeenCalled();
  });

  it("검색이 DB 에서 실패할 때 오류 문장에 검색어가 섞여 와도 기록에는 이름 · 코드만", async () => {
    const QUERY = "Zelda 080-3333-4444";
    const failing = Object.assign(new Error(`syntax error near "${QUERY}" in tsquery`), { code: "42601" });
    state.service = { from: () => { throw failing; }, rpc: () => { throw failing; } };
    const result = await api.search(as("admin"), QUERY);
    expect(result).toMatchObject({ status: 500, cache: "no-store", body: { ok: false, errorKey: "failed" } });
    const text = logged();
    for (const secret of [QUERY, "Zelda", "080-3333-4444", "tsquery"]) expect(text).not.toContain(secret);
    expect(text).toContain("42601");
    expect(errorSpy).toHaveBeenCalled();
  });

  it("다른 갈래의 실패 기록도 같은 함수 — 자리 이름과 오류 이름 · 코드만, 원인 문장은 없다", async () => {
    state.service = { from: () => { throw new Error("db down"); }, rpc: () => { throw new Error("db down"); } };
    await api.list(as("admin"));
    expect(logged()).toContain("[guest-messages]");
    expect(logged()).toContain("Error -");
    expect(logged()).not.toContain("db down");
  });
});
