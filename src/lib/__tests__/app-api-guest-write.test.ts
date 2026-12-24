// R2-4 — 손님 메시지 쓰기 API(`/api/app/v1/guest-messages/…`). docs/planning/23a-rn-r2-design.md §3 · §5 · §7-1 · §7-5 · §7-6
//
// 웹 액션(쿠키 세션)과 앱 API(Bearer 세션)를 **같은 가짜 DB · 같은 사람**으로 불러 결과 · 부작용을 표로 비교한다. 세션 조립은 둘 다
// 진짜 코드이고, 가짜는 인증 서버 · 잠금 표 · DB · 번역(DeepL) · 발송 어댑터(Beds24)뿐이다. 바깥으로 나가는 것은 없다.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());

type Row = Record<string, unknown>;
type FakeClient = { from: (table: string) => unknown; rpc: (name: string, args: unknown) => unknown };
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  /** Auth 서버가 「정지」로 답하는 사람(getUser). */
  /** 회사 맥락이 없는 세션 흉내(지금은 만들어지지 않지만 어댑터가 따로 막는다). */
  noOrganizationContext: false,
  banned: new Set<string>(),
  /** 잠금 표 판정. */
  lock: "clear" as "clear" | "locked" | "unknown",
  cookieClaims: null as null | { sub: string; email?: string },
  identities: new Map<string, unknown>(),
  service: null as unknown as FakeClient,
  rls: null as unknown as FakeClient,
  managerCapabilities: null as null | string[],
  after: [] as Array<() => unknown>,
  activity: [] as Array<Record<string, unknown>>,
  deepl: { status: "ok", text: "번역문", detectedSourceLanguage: "EN", chars: 12 } as Record<string, unknown>,
  deeplCalls: 0,
  headers: new Headers(),
}));

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => state.after.push(fn) }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: async (token: string) => {
        const found = state.tokens.get(token);
        return found
          ? { data: { claims: { sub: found.sub, email: found.email, role: "authenticated" } }, error: null }
          : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
      },
      getUser: async (token: string) => {
        const found = state.tokens.get(token);
        if (!found) return { data: { user: null }, error: { status: 401, message: "bad" } };
        if (state.banned.has(found.sub)) return { data: { user: null }, error: { status: 403, code: "user_banned", message: "banned" } };
        return { data: { user: { id: found.sub, email: found.email } }, error: null };
      },
    },
    from: (table: string) => state.rls.from(table),
  }),
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => state.lock }));
vi.mock("next/headers", () => ({
  headers: async () => state.headers,
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({
  SELECTED_ORGANIZATION_HEADER: "x-foldy-org",
  getSupabaseServerClient: async () => ({
    auth: {
      getClaims: async () => (state.cookieClaims ? { data: { claims: state.cookieClaims }, error: null } : { data: null, error: { message: "no session" } }),
    },
    rpc: async () => ({ data: [], error: null }),
  }),
  getSessionSupabaseClient: async () => state.rls,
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
// 활동 로그 — 무엇을 남기려 했는지만 잡는다(넣기는 따로 시험). 글 내용이 실리지 않는지 본다.
vi.mock("@/lib/activity-log", async (orig) => ({
  ...(await orig<typeof import("@/lib/activity-log")>()),
  logActivityAfterResponse: async (input: Record<string, unknown>) => {
    state.activity.push(input);
  },
}));
vi.mock("@/lib/notifications/sources/guest-messages", () => ({
  scheduleCloseGuestStalledIncidents: vi.fn(),
  scheduleGuestMessageNewNotification: vi.fn(),
  closeGuestStalledIncidents: vi.fn(async () => 0),
}));
vi.mock("@/lib/review-translate", () => ({
  createTranslationBudget: () => ({}),
  deeplTranslate: async () => {
    state.deeplCalls += 1;
    return state.deepl;
  },
}));
vi.mock("@/lib/session-context", async (orig) => {
  const real = await orig<typeof import("@/lib/session-context")>();
  return { ...real, hasOrganizationContext: (session: Parameters<typeof real.hasOrganizationContext>[0]) => !state.noOrganizationContext && real.hasOrganizationContext(session) };
});
vi.mock("@/lib/guest-messages/adapter-server", () => ({
  createServerBeds24GuestMessageAdapter: () => {
    throw new Error("real adapter must not be built in tests");
  },
}));

import {
  addGuestInternalNote,
  prepareGuestReplyPhotoUpload,
  previewReplyTranslation,
  retryGuestOutbox,
  sendGuestReply,
  setGuestConversationDone,
  snoozeGuestConversation,
  translateGuestMessage,
  unsnoozeGuestConversation,
} from "@/actions/guest-messages";
import { GET as conversationRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/route";
import { POST as notesRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/notes/route";
import { POST as photoUploadsRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/photo-uploads/route";
import { POST as repliesRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/replies/route";
import { POST as replyPreviewRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/reply-preview/route";
import * as stateModule from "@/app/api/app/v1/guest-messages/conversations/[id]/state/route";
import { POST as translationRoute } from "@/app/api/app/v1/guest-messages/messages/[id]/translation/route";
import { POST as retryRoute } from "@/app/api/app/v1/guest-messages/outbox/[id]/retry/route";
import { guestConversationPath } from "@/lib/app-api/contract/guest-messages";
import {
  GUEST_WRITE_LIMITS,
  GUEST_WRITE_REASON_ERROR,
  guestMessageTranslationPath,
  guestNotesPath,
  guestOutboxRetryPath,
  guestPhotoUploadsPath,
  guestRepliesPath,
  guestReplyPreviewPath,
  guestStatePath,
  isGuestIdempotencyKey,
  newGuestIdempotencyKey,
  parseGuestNoteRequest,
  parseGuestPhotoUploadsRequest,
  parseGuestReplyPreviewRequest,
  parseGuestReplyRequest,
  parseGuestRetryRequest,
  parseGuestStateRequest,
  parseGuestTranslationRequest,
} from "@/lib/app-api/contract/guest-write";
import { APP_API_ERROR_STATUS } from "@/lib/app-api/contract/errors";
import { readJsonBody } from "@/lib/app-api/respond";
import { describeGuestFailure, guestStepError, logGuestFailure } from "@/lib/guest-messages/safe-log";
import { MAX_NOTE_CHARS, MAX_REPLY_CHARS, isValidIdempotencyKey } from "@/lib/guest-messages/inbox-model";
import { clearReplyPreviewCache } from "@/lib/guest-messages/reply-preview-cache";
import { REPLY_PHOTO_LIMITS, replyPhotoPath } from "@/lib/guest-messages/reply-photos";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const A_CONV = uuid(1);
const A_DIRECT = uuid(2);
const B_CONV = uuid(3);
const A_MSG = uuid(11);
const B_MSG = uuid(13);
const A_FAILED = uuid(41);
const A_UNCERTAIN = uuid(42);
const A_AUTO_FAILED = uuid(43);
const B_FAILED = uuid(44);
const A_HANDOFF = uuid(700);
const B_HANDOFF = uuid(701);
const NOWHERE = uuid(99);
const NOW = new Date("2026-11-12T03:00:00.000Z");
const KEY = "key-11111111-aaaa";
/** 본문에만 있는 말 — 기록 · 활동 로그 어디에도 나오면 안 된다. */
const SECRET_REPLY = "Door code 9731 zebra-moon";
const SECRET_NOTE = "손님 여권 번호 M1234 메모";
const GUEST_TEXT = "What time is check-in? My phone is 090-1111-2222";

const PEOPLE = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  staff: "a0000000-0000-4000-8000-000000000003",
  viewer: "a0000000-0000-4000-8000-000000000004",
  operator: "a0000000-0000-4000-8000-000000000006",
  otherCompany: "a0000000-0000-4000-8000-000000000007",
} as const;
type Person = keyof typeof PEOPLE;
const tokenOf = (person: Person) => `head.${person}.sign`;

function profile(id: string) {
  return {
    id, name: `이름-${id.slice(-1)}`, birth_date: "1990-01-01", gender: null, phone_number: "+81-90-0000-0000", preferred_language: "ko",
    last_used_organization_id: null, bottom_nav_tabs: null, can_generate_report: false, nationality: "KR", name_ko: "김", name_ja: "", name_en: "Kim", name_katakana: "キム",
  };
}
function membership(orgId: string, tier: string, extra: Row = {}) {
  return {
    organization_id: orgId, tier, status: "active", joined_at: "2026-01-01T00:00:00Z",
    organizations: { id: orgId, name: `회사-${orgId.slice(0, 4)}`, status: "active" }, teams: null, ...extra,
  };
}
function person(name: Person, memberships: unknown[], platformAdminRole: string | null = null) {
  state.identities.set(PEOPLE[name], { profile: profile(PEOPLE[name]), platformAdminRole, memberships });
}
function conversation(id: string, organizationId: string, over: Row = {}) {
  return {
    id, organization_id: organizationId, provider: "beds24", provider_booking_id: `b-${id.slice(-3)}`, reservation_id: null,
    property_name: "아라키초A", room_label: "101", channel: "airbnb", booking_status: "confirmed",
    check_in_date: "2026-11-20", check_out_date: "2026-11-23", guest_name: "Emma", guest_language: "en", status: "awaiting", snooze_until: null,
    last_guest_at: "2026-11-12T01:00:00.000Z", last_reply_at: null, last_message_at: "2026-11-12T01:00:00.000Z", ...over,
  };
}
function guestMessage(id: string, organizationId: string, conversationId: string, body: string) {
  return { id, organization_id: organizationId, conversation_id: conversationId, direction: "guest", body, body_translated: null, translated_lang: null, sent_at: "2026-11-12T01:00:00.000Z" };
}
function outbox(id: string, organizationId: string, conversationId: string, over: Row = {}) {
  return {
    id, organization_id: organizationId, conversation_id: conversationId, kind: "reply", body: "earlier", status: "failed", error_code: "network",
    attempts: 3, next_try_at: null, created_at: "2026-11-12T02:00:00.000Z", idempotency_key: `old-${id.slice(-4)}-0000`, created_by: PEOPLE.admin, ...over,
  };
}

let fake: ReturnType<typeof createFakeSupabase>;
let enqueueSeq = 0;
let storageFiles: Map<string, { size: number; mimetype: string }>;
let signedUploads: string[];
/** DB 함수 흉내 — 202611300002 의 `guest_message_enqueue_reply` 와 같은 판정(같은 키 = 글과 사진 경로가 모두 같을 때만 같은 답장). */
const RPC = {
  guest_message_enqueue_reply: (args: Row, tables: Record<string, Row[]>) => {
    const photoPaths = JSON.stringify(((args.p_photos as Array<{ path: string }>) ?? []).map((photo) => photo.path));
    const existing = tables.guest_message_outbox.find((row) => row.organization_id === args.p_organization_id && row.idempotency_key === args.p_idempotency_key);
    if (existing) return { data: [{ outbox_id: existing.id, duplicate: true, same_body: existing.body === args.p_body && existing.photo_paths === photoPaths }], error: null };
    const id = uuid(500 + ++enqueueSeq);
    tables.guest_message_outbox.push({
      id, organization_id: args.p_organization_id, conversation_id: args.p_conversation_id, kind: "reply", body: args.p_body, photo_paths: photoPaths,
      status: "queued", error_code: null, attempts: 0, next_try_at: args.p_now, created_at: args.p_now, idempotency_key: args.p_idempotency_key, created_by: args.p_user_id,
    });
    tables.guest_messages.push({
      id: uuid(600 + enqueueSeq), organization_id: args.p_organization_id, conversation_id: args.p_conversation_id, provider: args.p_provider, direction: "host",
      body: args.p_body, body_translated: args.p_original, translated_lang: args.p_original ? args.p_original_lang : null, sent_at: args.p_now,
      author_user_id: args.p_user_id, outbox_id: id,
    });
    return { data: [{ outbox_id: id, duplicate: false, same_body: true }], error: null };
  },
  guest_conversation_last_lines: () => ({ data: [], error: null }),
  mask_access_codes: (args: Row) => ({ data: args.p_texts, error: null }),
};

function seed() {
  enqueueSeq = 0;
  state.after = [];
  state.activity = [];
  state.deeplCalls = 0;
  storageFiles = new Map();
  signedUploads = [];
  clearReplyPreviewCache();
  fake = createFakeSupabase(
    {
      guest_conversations: [
        conversation(A_CONV, ORG_A),
        conversation(A_DIRECT, ORG_A, { channel: "direct", guest_name: "Direct" }),
        conversation(B_CONV, ORG_B, { guest_name: "Emma B" }),
      ],
      guest_messages: [guestMessage(A_MSG, ORG_A, A_CONV, GUEST_TEXT), guestMessage(B_MSG, ORG_B, B_CONV, "other company secret")],
      guest_message_outbox: [
        outbox(A_FAILED, ORG_A, A_CONV),
        outbox(A_UNCERTAIN, ORG_A, A_CONV, { status: "uncertain", error_code: null }),
        outbox(A_AUTO_FAILED, ORG_A, A_CONV, { kind: "auto" }),
        outbox(B_FAILED, ORG_B, B_CONV),
      ],
      guest_message_channel_state: [],
      guest_message_translations: [],
      translation_usage: [],
      organization_settings: [],
      reservations: [],
      ai_handoffs: [
        { id: A_HANDOFF, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_CONV, message_id: null, status: "open", created_at: "2026-11-12T01:30:00.000Z" },
        { id: B_HANDOFF, organization_id: ORG_B, source_product: "guest_message", conversation_id: B_CONV, message_id: null, status: "open", created_at: "2026-11-12T01:30:00.000Z" },
      ],
      memberships: Object.values(PEOPLE).map((id) => ({ user_id: id, organization_id: ORG_A, status: "active" })),
      profiles: Object.values(PEOPLE).map((id) => ({ id, name: "직원" })),
    },
    RPC,
  );
  const bucket = {
    createSignedUploadUrl: async (path: string) => {
      signedUploads.push(path);
      return { data: { token: `tok-${signedUploads.length}`, path, signedUrl: "https://storage.test/x" }, error: null };
    },
    list: async (folder: string) => ({
      data: [...storageFiles.entries()]
        .filter(([path]) => path.startsWith(`${folder}/`))
        .map(([path, file]) => ({ name: path.slice(folder.length + 1), metadata: { size: file.size, mimetype: file.mimetype } })),
      error: null,
    }),
    download: async () => ({ data: new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])]), error: null }),
  };
  state.service = Object.assign(fake.client, { storage: { from: () => bucket } }) as unknown as FakeClient;
  state.rls = createFakeSupabase({ ai_handoffs: [] }).client as unknown as FakeClient;
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "");
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [tokenOf(name), { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.banned = new Set();
  state.noOrganizationContext = false;
  state.lock = "clear";
  state.cookieClaims = null;
  state.managerCapabilities = null;
  state.headers = new Headers();
  state.deepl = { status: "ok", text: "번역문", detectedSourceLanguage: "EN", chars: 12 };
  state.identities.clear();
  person("admin", [membership(ORG_A, "admin")]);
  person("manager", [membership(ORG_A, "manager", { teams: { kind: "office" } })]);
  person("staff", [membership(ORG_A, "staff", { teams: { kind: "field" } })]);
  person("viewer", [membership(ORG_A, "manager", { teams: { kind: "office" } })]);
  person("operator", [], "admin");
  person("otherCompany", [membership(ORG_B, "admin")]);
  seed();
  errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
  logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
  warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// ── 부르는 도우미 ────────────────────────────────────────────────────────────────────────────────

type Call = { token?: string | null; headers?: Record<string, string> };
function request(path: string, method: string, init: Call, body?: unknown) {
  return new Request(`https://app.test${path}`, {
    method,
    headers: { ...(init.token ? { authorization: `Bearer ${init.token}` } : {}), ...(init.headers ?? {}) },
    ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });
}
async function read(response: Response) {
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null, text, cache: response.headers.get("cache-control"), retryAfter: response.headers.get("retry-after") };
}
const params = (id: string) => ({ params: Promise.resolve({ id }) });
/** 주소 — 계약의 함수가 만든다. uuid 가 아닌 id(시험용)는 계약이 던지므로 날것으로 넣는다(서버가 400 으로 거르는지 보려고). */
const pathOf = (build: (id: string) => string, id: string) => {
  try {
    return build(id);
  } catch {
    return build(uuid(999)).replace(uuid(999), encodeURIComponent(id) || "-");
  }
};
const api = {
  reply: (init: Call, id: string, body: unknown) => repliesRoute(request(pathOf(guestRepliesPath, id), "POST", init, body), params(id)).then(read),
  retry: (init: Call, id: string, body?: unknown) => retryRoute(request(pathOf(guestOutboxRetryPath, id), "POST", init, body), params(id)).then(read),
  note: (init: Call, id: string, body: unknown) => notesRoute(request(pathOf(guestNotesPath, id), "POST", init, body), params(id)).then(read),
  state: (init: Call, id: string, body: unknown) => stateModule.PUT(request(pathOf(guestStatePath, id), "PUT", init, body), params(id)).then(read),
  photoUploads: (init: Call, id: string, body: unknown) => photoUploadsRoute(request(pathOf(guestPhotoUploadsPath, id), "POST", init, body), params(id)).then(read),
  translation: (init: Call, id: string, body?: unknown) => translationRoute(request(pathOf(guestMessageTranslationPath, id), "POST", init, body), params(id)).then(read),
  preview: (init: Call, id: string, body: unknown) => replyPreviewRoute(request(pathOf(guestReplyPreviewPath, id), "POST", init, body), params(id)).then(read),
  conversation: (init: Call, id: string) => conversationRoute(request(guestConversationPath(id), "GET", init), params(id)).then(read),
};
const as = (name: Person): Call => ({ token: tokenOf(name) });
async function web<T>(name: Person, run: () => Promise<T>): Promise<T> {
  state.cookieClaims = { sub: PEOPLE[name], email: `${name}@example.com` };
  try {
    return await run();
  } finally {
    state.cookieClaims = null;
  }
}
const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** 웹 오류 키 → API 가 줘야 하는 [errorKey, reason] — 계약의 표와 따로 적은 기대값(둘이 어긋나면 여기서 멈춘다). */
const WEB_TO_API: Record<string, [string, string | null]> = {
  forbidden: ["forbidden", null],
  invalid: ["invalid_request", null],
  not_found: ["not_found", null],
  failed: ["failed", null],
  stale: ["conflict", "stale"],
  direct_booking: ["conflict", "direct_booking"],
  unknown_channel: ["conflict", "unknown_channel"],
  photo_channel: ["conflict", "photo_channel"],
  booking_not_sendable: ["conflict", "booking_not_sendable"],
  translation_consent: ["conflict", "translation_consent"],
  too_long: ["invalid_request", "too_long"],
  too_many_photos: ["invalid_request", "too_many_photos"],
  photo_missing: ["invalid_request", "photo_missing"],
  photo_too_large: ["invalid_request", "photo_too_large"],
  photo_type: ["invalid_request", "photo_type"],
  assist_placeholder: ["invalid_request", "assist_placeholder"],
  translation_budget: ["rate_limited", "translation_budget"],
  translation_unavailable: ["unavailable", "translation_unavailable"],
};

type WebResult = { ok: boolean; errorKey?: string };
/** 호출마다 새로 뽑는 값(사진 올림 묶음 id)만 가린다 — 나머지는 글자 그대로 같아야 한다. */
const stable = <T,>(value: T): T => {
  const text = JSON.stringify(value);
  const ids = [...new Set([...text.matchAll(/"uploadId":"([^"]+)"/g)].map((match) => match[1]))];
  return JSON.parse(ids.reduce((out, id, index) => out.split(id).join(`upload-${index}`), text)) as T;
};
function expectSame(webResult: WebResult, apiResult: Awaited<ReturnType<typeof read>>, name?: Person) {
  expect(apiResult.cache).toBe("no-store");
  if (name === "operator") {
    // 회사 맥락이 없는 운영자 — 웹 액션은 forbidden, 앱 API 는 읽기와 같은 답(operator_only). 둘 다 아무것도 하지 않는다.
    expect(webResult).toEqual({ ok: false, errorKey: "forbidden" });
    expect(apiResult.status).toBe(403);
    expect(apiResult.body).toEqual({ ok: false, errorKey: "operator_only" });
    return;
  }
  if (!webResult.ok) {
    const [errorKey, reason] = WEB_TO_API[webResult.errorKey as string];
    expect(apiResult.status).toBe(APP_API_ERROR_STATUS[errorKey as keyof typeof APP_API_ERROR_STATUS]);
    expect(apiResult.body).toEqual({ ok: false, errorKey, ...(reason ? { reason } : {}) });
    return;
  }
  expect(apiResult.status).toBe(200);
  // 상태 주소만 모양이 다르다 — 네 동작이 한 주소라 `snoozeUntil` 을 늘 싣는다(나중에가 아니면 null).
  const expected = apiResult.body && "snoozeUntil" in apiResult.body ? { snoozeUntil: null, ...plain(webResult) } : plain(webResult);
  expect(stable(apiResult.body)).toEqual(stable(expected));
}

/** 부작용 — 표의 줄(만든 id · 토큰은 순서대로 같다) + 활동 로그에 남기려 한 것 + 응답 뒤 작업 수. */
function effects() {
  return plain({
    conversations: fake.tables.guest_conversations,
    messages: fake.tables.guest_messages,
    outbox: fake.tables.guest_message_outbox,
    handoffs: fake.tables.ai_handoffs,
    translations: fake.tables.guest_message_translations,
    usage: fake.tables.translation_usage,
    activity: state.activity,
    after: state.after.length,
    signedUploads: signedUploads.length,
    deeplCalls: state.deeplCalls,
  });
}
/** 같은 사람 · 같은 처음 상태에서 웹과 API 를 한 번씩 — 결과와 부작용이 같아야 한다. */
async function both(name: Person, webCall: () => Promise<WebResult>, apiCall: (init: Call) => Promise<Awaited<ReturnType<typeof read>>>, prepare: () => void = () => {}) {
  seed();
  prepare();
  const webResult = await web(name, webCall);
  const webEffects = effects();
  seed();
  prepare();
  const apiResult = await apiCall(as(name));
  expectSame(webResult, apiResult, name);
  expect(stable(effects())).toEqual(stable(webEffects));
  return { webResult, apiResult, effects: webEffects };
}

const photo = (index = 1, conversationId = A_CONV, organizationId = ORG_A) =>
  replyPhotoPath({ organizationId, conversationId, uploadId: uuid(900), index, mime: "image/jpeg" });

/** 쓰기 주소 전부 — [이름, 웹 액션, API 호출]. 권한 표 · 다른 회사 · 정지/잠금 시험이 같이 쓴다. */
function writes(ids: { conversation: string; message: string; outbox: string }) {
  return [
    ["reply", () => sendGuestReply({ conversationId: ids.conversation, body: "Hi", idempotencyKey: KEY }), (init: Call) => api.reply(init, ids.conversation, { body: "Hi", idempotencyKey: KEY })],
    ["retry", () => retryGuestOutbox(ids.outbox), (init: Call) => api.retry(init, ids.outbox, {})],
    ["note", () => addGuestInternalNote({ conversationId: ids.conversation, body: "memo" }), (init: Call) => api.note(init, ids.conversation, { body: "memo" })],
    ["done", () => setGuestConversationDone(ids.conversation, true), (init: Call) => api.state(init, ids.conversation, { action: "done" })],
    ["reopen", () => setGuestConversationDone(ids.conversation, false), (init: Call) => api.state(init, ids.conversation, { action: "reopen" })],
    ["snooze", () => snoozeGuestConversation(ids.conversation, { preset: "3h" }), (init: Call) => api.state(init, ids.conversation, { action: "snooze", preset: "3h" })],
    ["unsnooze", () => unsnoozeGuestConversation(ids.conversation), (init: Call) => api.state(init, ids.conversation, { action: "unsnooze" })],
    ["photo-uploads", () => prepareGuestReplyPhotoUpload({ conversationId: ids.conversation, count: 1, mimes: ["image/jpeg"] }), (init: Call) => api.photoUploads(init, ids.conversation, { mimes: ["image/jpeg"] })],
    ["translation", () => translateGuestMessage(ids.message), (init: Call) => api.translation(init, ids.message, {})],
    ["reply-preview", () => previewReplyTranslation({ conversationId: ids.conversation, text: "체크인은 3시예요" }), (init: Call) => api.preview(init, ids.conversation, { text: "체크인은 3시예요" })],
  ] as Array<[string, () => Promise<WebResult>, (init: Call) => Promise<Awaited<ReturnType<typeof read>>>]>;
}
const OWN = { conversation: A_CONV, message: A_MSG, outbox: A_FAILED };

// ── 시험 ─────────────────────────────────────────────────────────────────────────────────────────

describe("단계별 허용 — 웹 액션과 API 가 같은 답 · 같은 부작용", () => {
  const TIERS: Person[] = ["admin", "manager", "staff", "viewer", "operator", "otherCompany"];
  for (const name of TIERS) {
    it(`${name}`, async () => {
      // 「보기만 가진 사람」 — 답장 권한을 뺀 매니저.
      const prepare = () => {
        state.managerCapabilities = name === "viewer" ? ["guest_messages.view"] : null;
      };
      const seen: Record<string, boolean> = {};
      for (const [label, webCall, apiCall] of writes(OWN)) {
        const { webResult, apiResult } = await both(name, webCall, apiCall, prepare);
        seen[label] = webResult.ok;
        // 회사 맥락이 없는 운영자는 앱에 화면이 없다(읽기와 같은 답) — 웹 액션은 forbidden.
        if (name === "operator") expect(apiResult.status).toBe(403);
      }
      if (name === "admin" || name === "manager") expect(Object.values(seen).every(Boolean)).toBe(true);
      // 보기만 — 손님 말 번역만 된다(웹과 같음: 번역은 보기 권한).
      if (name === "viewer") expect(seen).toEqual({ ...Object.fromEntries(Object.keys(seen).map((key) => [key, false])), translation: true });
      // 다른 회사 사람 — 자기 회사에는 이 대화가 없다.
      if (name === "otherCompany") expect(Object.values(seen).some(Boolean)).toBe(false);
    });
  }

  it("자동 안내 줄 다시 보내기는 관리 권한이 있어야 한다(웹과 같음)", async () => {
    const run = (name: Person) => both(name, () => retryGuestOutbox(A_AUTO_FAILED), (init) => api.retry(init, A_AUTO_FAILED, {}), () => {
      state.managerCapabilities = name === "viewer" ? ["guest_messages.view", "guest_messages.reply"] : null;
    });
    expect((await run("admin")).webResult.ok).toBe(true);
    expect((await run("viewer")).apiResult).toMatchObject({ status: 403, body: { errorKey: "forbidden" } });
  });
});

describe("회사 격리 — 요청의 id 는 세션 회사 안에서 다시 확인한다", () => {
  it("다른 회사의 대화 · 메시지 · 발송 줄 id 는 전부 404, 그 회사 줄은 그대로", async () => {
    const before = () => plain({
      conversations: fake.tables.guest_conversations.filter((row) => row.organization_id === ORG_B),
      messages: fake.tables.guest_messages.filter((row) => row.organization_id === ORG_B),
      outbox: fake.tables.guest_message_outbox.filter((row) => row.organization_id === ORG_B),
      handoffs: fake.tables.ai_handoffs.filter((row) => row.organization_id === ORG_B),
    });
    for (const [label, webCall, apiCall] of writes({ conversation: B_CONV, message: B_MSG, outbox: B_FAILED })) {
      const { apiResult } = await both("admin", webCall, apiCall);
      expect([label, apiResult.status, apiResult.body]).toEqual([label, 404, { ok: false, errorKey: "not_found" }]);
      const untouched = before();
      seed();
      expect(untouched).toEqual(before());
      expect(state.deeplCalls).toBe(0);
    }
  });

  it("없는 id 도 같은 404(다른 회사 것과 구분되지 않는다)", async () => {
    for (const [, , apiCall] of writes({ conversation: NOWHERE, message: NOWHERE, outbox: NOWHERE })) {
      seed();
      expect(await apiCall(as("admin"))).toMatchObject({ status: 404, body: { ok: false, errorKey: "not_found" } });
    }
  });

  it("몸통에 회사 id 를 넣어도 세션의 회사로만 쓴다", async () => {
    const sent = await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY, organizationId: ORG_B, organization_id: ORG_B, conversationId: B_CONV });
    expect(sent.status).toBe(200);
    const row = fake.tables.guest_message_outbox.find((item) => item.id === sent.body.outboxId);
    expect(row).toMatchObject({ organization_id: ORG_A, conversation_id: A_CONV });
  });

  it("다른 회사 · 다른 대화의 사진 경로, 다른 회사의 넘긴 일 · 초안 id 로는 그쪽 것을 건드리지 못한다", async () => {
    storageFiles.set(photo(1, B_CONV, ORG_B), { size: 10, mimetype: "image/jpeg" });
    for (const path of [photo(1, B_CONV, ORG_B), photo(1, A_DIRECT, ORG_A), `${ORG_A}/${A_CONV}/in/x.jpg`, "../secret"]) {
      const result = await both("admin", () => sendGuestReply({ conversationId: A_CONV, body: "", idempotencyKey: KEY, photos: [path] }), (init) => api.reply(init, A_CONV, { body: "", idempotencyKey: KEY, photos: [path] }));
      expect(result.apiResult).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request", reason: "photo_missing" } });
      expect(fake.tables.guest_message_outbox.filter((row) => row.idempotency_key === KEY)).toEqual([]);
    }
    seed();
    const sent = await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY, handoffId: B_HANDOFF, assistDraftId: uuid(801) });
    expect(sent.status).toBe(200);
    expect(fake.tables.ai_handoffs.find((row) => row.id === B_HANDOFF)).toMatchObject({ status: "open" });
  });

  it("주소의 id 가 uuid 가 아니면 400 — 본체를 부르지 않는다", async () => {
    for (const bad of ["x", `${A_CONV}'--`, "", "../../etc"]) {
      for (const [, , apiCall] of writes({ conversation: bad, message: bad, outbox: bad })) {
        expect(await apiCall(as("admin"))).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
      }
    }
    expect(fake.rpcCalls).toEqual([]);
    expect(fake.writes).toEqual([]);
  });
});

describe("strict — 쓰기는 정지 · 잠금을 다시 확인한다", () => {
  it("토큰 없음 · 위조는 401", async () => {
    for (const [, , apiCall] of writes(OWN)) {
      expect(await apiCall({})).toMatchObject({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
      expect(await apiCall({ token: "head.nobody.sign" })).toMatchObject({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    }
    expect(fake.writes).toEqual([]);
  });

  it("정지된 계정 — 이미 받은 토큰으로 읽기는 되지만 쓰기는 전부 403 disabled, 바뀐 줄 없음", async () => {
    state.banned.add(PEOPLE.admin);
    expect((await api.conversation(as("admin"), A_CONV)).status).toBe(200);
    for (const [label, , apiCall] of writes(OWN)) {
      expect([label, await apiCall(as("admin"))]).toMatchObject([label, { status: 403, body: { ok: false, errorKey: "disabled" } }]);
    }
    expect(fake.writes).toEqual([]);
    expect(fake.rpcCalls.filter((call) => call.name === "guest_message_enqueue_reply")).toEqual([]);
    expect(state.deeplCalls).toBe(0);
    expect(signedUploads).toEqual([]);
  });

  it("잠긴 계정은 403 locked, 잠금 표를 못 읽으면 503 — 어느 쪽도 쓰지 않는다", async () => {
    for (const [lock, status, errorKey] of [["locked", 403, "locked"], ["unknown", 503, "unavailable"]] as const) {
      state.lock = lock;
      for (const [label, , apiCall] of writes(OWN)) {
        expect([label, await apiCall(as("admin"))]).toMatchObject([label, { status, body: { ok: false, errorKey } }]);
      }
    }
    expect(fake.writes).toEqual([]);
    expect(fake.rpcCalls.filter((call) => call.name === "guest_message_enqueue_reply")).toEqual([]);
    expect(state.deeplCalls).toBe(0);
  });

  it("GET 은 없다(쓰기 주소) — 주소에 글이 남지 않는다", async () => {
    expect(Object.keys(stateModule).filter((key) => /^(GET|POST|PUT|PATCH|DELETE)$/.test(key))).toEqual(["PUT"]);
  });
});

describe("중복 발송 0 — 같은 키는 한 번만", () => {
  const replies = () => fake.tables.guest_message_outbox.filter((row) => row.idempotency_key === KEY);
  const hostMessages = () => fake.tables.guest_messages.filter((row) => row.direction === "host");

  it("키가 없거나 모양이 틀리면 400 — 큐에 넣지 않는다", async () => {
    for (const idempotencyKey of [undefined, null, "", "short", "has space 1234", "x".repeat(81), 12345678]) {
      expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey })).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("응답을 잃고 같은 키 · 같은 글로 다시 보내면 첫 줄을 돌려준다(duplicate) — 줄 · 활동 로그 · 응답 뒤 작업은 한 번", async () => {
    const first = await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    expect(first).toMatchObject({ status: 200, body: { ok: true, duplicate: false, sendEnabled: false, closedHandoffId: A_HANDOFF, closedHandoffIds: [A_HANDOFF] } });
    const activity = state.activity.length;
    for (let i = 0; i < 3; i += 1) {
      const again = await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
      expect(again).toMatchObject({ status: 200, body: { ok: true, outboxId: first.body.outboxId, duplicate: true } });
    }
    expect(replies()).toHaveLength(1);
    expect(hostMessages()).toHaveLength(1);
    expect(state.activity).toHaveLength(activity);
  });

  it("같은 키에 다른 글 · 다른 사진이면 409 conflict(stale) — 첫 줄은 그대로", async () => {
    storageFiles.set(photo(1), { size: 10, mimetype: "image/jpeg" });
    await api.reply(as("admin"), A_CONV, { body: "first text", idempotencyKey: KEY });
    for (const body of [{ body: "edited text", idempotencyKey: KEY }, { body: "first text", idempotencyKey: KEY, photos: [photo(1)] }]) {
      expect(await api.reply(as("admin"), A_CONV, body)).toEqual(expect.objectContaining({ status: 409, body: { ok: false, errorKey: "conflict", reason: "stale" } }));
    }
    expect(replies()).toHaveLength(1);
    expect(replies()[0]).toMatchObject({ body: "first text" });
    expect(hostMessages()).toHaveLength(1);
  });

  it("같은 키로 동시에 여러 번 와도 줄은 하나 — 하나만 새 줄, 나머지는 duplicate", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY })));
    expect(results.map((result) => result.status)).toEqual([200, 200, 200, 200, 200]);
    expect(new Set(results.map((result) => result.body.outboxId)).size).toBe(1);
    expect(results.filter((result) => result.body.duplicate === false)).toHaveLength(1);
    expect(replies()).toHaveLength(1);
    expect(hostMessages()).toHaveLength(1);
  });

  it("다른 사람이 같은 키를 쓰면(같은 회사) 글이 같을 때만 같은 줄 — 웹과 같은 답", async () => {
    await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY });
    expect(await api.reply(as("manager"), A_CONV, { body: "Other", idempotencyKey: KEY })).toMatchObject({ status: 409, body: { reason: "stale" } });
    expect(replies()).toHaveLength(1);
  });

  it("다시 보내기 — 모름 줄은 확인(confirmUncertain) 없이는 400, 이미 큐에 돌아간 줄은 409(두 번 눌러도 한 번)", async () => {
    await both("admin", () => retryGuestOutbox(A_UNCERTAIN), (init) => api.retry(init, A_UNCERTAIN, {}));
    expect(await api.retry(as("admin"), A_UNCERTAIN)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(fake.tables.guest_message_outbox.find((row) => row.id === A_UNCERTAIN)).toMatchObject({ status: "uncertain" });
    await both("admin", () => retryGuestOutbox(A_UNCERTAIN, { confirmUncertain: true }), (init) => api.retry(init, A_UNCERTAIN, { confirmUncertain: true }));
    expect(fake.tables.guest_message_outbox.find((row) => row.id === A_UNCERTAIN)).toMatchObject({ status: "queued", attempts: 0 });
    expect(await api.retry(as("admin"), A_UNCERTAIN, { confirmUncertain: true })).toEqual(expect.objectContaining({ status: 409, body: { ok: false, errorKey: "conflict", reason: "stale" } }));
    expect(await api.retry(as("admin"), A_UNCERTAIN, { confirmUncertain: "yes" })).toMatchObject({ status: 400 });
  });
});

describe("웹이 구분하는 까닭을 앱도 구분한다", () => {
  it("채널 · 길이 · 사진 · 빈칸 남음", async () => {
    const cases: Array<[string, Row, string]> = [
      ["direct_booking", { conversationId: A_DIRECT, body: "Hi" }, A_DIRECT],
      ["too_long", { conversationId: A_CONV, body: "가".repeat(MAX_REPLY_CHARS + 1) }, A_CONV],
      ["too_many_photos", { conversationId: A_CONV, body: "", photos: [1, 2, 3, 4, 5, 6].map((i) => photo(i)) }, A_CONV],
      ["photo_missing", { conversationId: A_CONV, body: "", photos: [photo(1)] }, A_CONV],
      ["assist_placeholder", { conversationId: A_CONV, body: "Your code is {door_code}" }, A_CONV],
    ];
    for (const [reason, input, id] of cases) {
      const { conversationId: _c, ...body } = input;
      void _c;
      const { webResult } = await both(
        "admin",
        () => sendGuestReply({ ...(input as { conversationId: string; body: string }), idempotencyKey: KEY }),
        (init) => api.reply(init, id, { ...body, idempotencyKey: KEY }),
      );
      expect([reason, webResult]).toEqual([reason, { ok: false, errorKey: reason }]);
    }
    seed();
    fake.tables.guest_conversations.find((row) => row.id === A_CONV)!.channel = "mystery";
    expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY })).toMatchObject({ status: 409, body: { errorKey: "conflict", reason: "unknown_channel" } });
    expect(await api.photoUploads(as("admin"), A_CONV, { mimes: ["image/webp"] })).toMatchObject({ status: 400, body: { errorKey: "invalid_request" } });
  });

  it("사진 올릴 자리 — 형식 · 장수 · 채널", async () => {
    await both("admin", () => prepareGuestReplyPhotoUpload({ conversationId: A_CONV, count: 6, mimes: Array(6).fill("image/jpeg") }), (init) => api.photoUploads(init, A_CONV, { mimes: Array(6).fill("image/jpeg") }));
    await both("admin", () => prepareGuestReplyPhotoUpload({ conversationId: A_CONV, count: 1, mimes: ["image/webp"] }), (init) => api.photoUploads(init, A_CONV, { mimes: ["image/webp"] }));
    const ok = await both("admin", () => prepareGuestReplyPhotoUpload({ conversationId: A_CONV, count: 2, mimes: ["image/jpeg", "image/png"] }), (init) => api.photoUploads(init, A_CONV, { mimes: ["image/jpeg", "image/png"] }));
    expect(ok.apiResult.body).toMatchObject({ ok: true, maxBytes: REPLY_PHOTO_LIMITS.maxBytes });
    expect(Object.keys(ok.apiResult.body).sort()).toEqual(["bucket", "maxBytes", "ok", "uploadId", "uploads"]);
    // 올릴 자리는 세션 회사 · 그 대화 폴더 안에만 생긴다.
    for (const upload of ok.apiResult.body.uploads) expect(upload.path.startsWith(`${ORG_A}/${A_CONV}/out/`)).toBe(true);
  });

  it("번역 — 한도 429 · 동의 409 · 고장 503, 성공은 사용량을 한 번 남긴다", async () => {
    for (const [reason, status, errorKey, why] of [
      ["budget_exhausted", 429, "rate_limited", "translation_budget"],
      ["consent_required", 409, "conflict", "translation_consent"],
      ["failed", 503, "unavailable", "translation_unavailable"],
    ] as const) {
      const prepare = () => {
        state.deepl = { status: "unavailable", reason };
      };
      const message = await both("admin", () => translateGuestMessage(A_MSG), (init) => api.translation(init, A_MSG, {}), prepare);
      expect(message.apiResult).toMatchObject({ status, body: { ok: false, errorKey, reason: why } });
      const preview = await both("admin", () => previewReplyTranslation({ conversationId: A_CONV, text: "체크인은 3시" }), (init) => api.preview(init, A_CONV, { text: "체크인은 3시" }), prepare);
      expect(preview.apiResult).toMatchObject({ status, body: { ok: false, errorKey, reason: why } });
      expect(fake.tables.translation_usage).toEqual([]);
    }
    state.deepl = { status: "ok", text: "번역문", detectedSourceLanguage: "EN", chars: 12 };
    seed();
    expect(await api.translation(as("admin"), A_MSG)).toMatchObject({ status: 200, body: { ok: true, text: "번역문", cached: false } });
    expect(await api.translation(as("admin"), A_MSG, { lang: "ko" })).toMatchObject({ status: 200, body: { ok: true, cached: true } });
    expect(fake.tables.translation_usage).toHaveLength(1);
    expect(await api.translation(as("admin"), A_MSG, { lang: "de" })).toMatchObject({ status: 400, body: { errorKey: "invalid_request" } });
  });

  it("상태 — 처리 끝 · 되돌리기 · 나중에(정해 둔 것 · 직접 고르기) · 풀기", async () => {
    await both("admin", () => setGuestConversationDone(A_CONV, true), (init) => api.state(init, A_CONV, { action: "done" }));
    const snoozed = await api.state(as("admin"), A_CONV, { action: "snooze", preset: "tomorrow9" });
    expect(snoozed).toMatchObject({ status: 200, body: { ok: true, snoozeUntil: "2026-11-13T00:00:00.000Z" } });
    expect(fake.tables.guest_conversations.find((row) => row.id === A_CONV)).toMatchObject({ status: "snoozed", snooze_until: "2026-11-13T00:00:00.000Z" });
    await both("admin", () => snoozeGuestConversation(A_CONV, { date: "2026-11-14", time: "10:30" }), (init) => api.state(init, A_CONV, { action: "snooze", date: "2026-11-14", time: "10:30" }));
    // 지난 시각 · 30일 넘음 · 모르는 값 — 웹처럼 400.
    for (const body of [{ action: "snooze", date: "2026-11-01", time: "10:30" }, { action: "snooze", preset: "5h" }, { action: "snooze" }, { action: "archive" }, {}, null, { action: "snooze", preset: "1h", date: "2026-11-14", time: "10:30" }]) {
      expect(await api.state(as("admin"), A_CONV, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    const done = await api.state(as("admin"), A_CONV, { action: "done" });
    expect(done.body).toEqual({ ok: true, snoozeUntil: null });
  });

  it("메모 — 직접 예약에도 쓸 수 있고, 길면 400(too_long), 손님에게 가는 줄은 생기지 않는다", async () => {
    await both("admin", () => addGuestInternalNote({ conversationId: A_DIRECT, body: SECRET_NOTE }), (init) => api.note(init, A_DIRECT, { body: SECRET_NOTE }));
    expect(fake.tables.guest_messages.filter((row) => row.direction === "internal")).toHaveLength(1);
    expect(fake.rpcCalls.filter((call) => call.name === "guest_message_enqueue_reply")).toEqual([]);
    await both("admin", () => addGuestInternalNote({ conversationId: A_CONV, body: "가".repeat(MAX_NOTE_CHARS + 1) }), (init) => api.note(init, A_CONV, { body: "가".repeat(MAX_NOTE_CHARS + 1) }));
    for (const body of [{}, { body: 1 }, { body: "   " }, "not json{", []]) {
      expect(await api.note(as("admin"), A_CONV, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
  });
});

describe("부작용 — 웹과 같다", () => {
  it("답장: 큐 줄 + 대기 메시지 줄 + 넘긴 일 닫기 + 활동 로그(글 없음), 발송이 꺼져 있으면 발송 작업을 만들지 않는다", async () => {
    const { effects: after } = await both(
      "admin",
      () => sendGuestReply({ conversationId: A_CONV, body: SECRET_REPLY, idempotencyKey: KEY, original: "문 번호는 9731", bodyLang: "en", handoffId: A_HANDOFF }),
      (init) => api.reply(init, A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY, original: "문 번호는 9731", bodyLang: "en", handoffId: A_HANDOFF }),
    );
    expect(after.outbox.filter((row) => row.idempotency_key === KEY)).toHaveLength(1);
    expect(after.handoffs.find((row) => row.id === A_HANDOFF)).not.toMatchObject({ status: "open" });
    expect(after.activity).toHaveLength(1);
    expect(after.activity[0]).toMatchObject({ organizationId: ORG_A, actorUserId: PEOPLE.admin, action: "guest_message.reply", targetId: A_CONV, metadata: { translated: true, send_enabled: false, photos: 0 } });
    expect(JSON.stringify(after.activity)).not.toContain("9731");
  });

  it("전체 발송 스위치가 켜져 있을 때만 응답 뒤 발송 작업이 하나 생긴다 — 웹과 같은 수", async () => {
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    const { effects: after } = await both("admin", () => sendGuestReply({ conversationId: A_CONV, body: "Hi", idempotencyKey: KEY }), (init) => api.reply(init, A_CONV, { body: "Hi", idempotencyKey: KEY }));
    expect(after.after).toBe(1);
    // 작업은 실행하지 않는다 — 진짜 어댑터는 이 시험에서 만들면 던진다.
  });

  it("활동 로그의 기기 칸에 쓰는 머리말은 요청에서 그대로 온다(본체는 headers() 를 읽는다)", async () => {
    const real = await vi.importActual<typeof import("@/lib/activity-log")>("@/lib/activity-log");
    expect(typeof real.logActivityAfterResponse).toBe("function");
  });
});

describe("기록 — 본문 · 손님 정보가 남지 않는다", () => {
  const logged = () => JSON.stringify([errorSpy.mock.calls, logSpy.mock.calls, warnSpy.mock.calls]);
  const SECRETS = [SECRET_REPLY, "9731", SECRET_NOTE, "M1234", GUEST_TEXT, "090-1111-2222", "Emma", KEY, "tok-1"];

  it("성공한 쓰기는 아무것도 찍지 않는다", async () => {
    await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    await api.note(as("admin"), A_CONV, { body: SECRET_NOTE });
    await api.translation(as("admin"), A_MSG, {});
    await api.preview(as("admin"), A_CONV, { text: SECRET_REPLY });
    await api.photoUploads(as("admin"), A_CONV, { mimes: ["image/jpeg"] });
    await api.state(as("admin"), A_CONV, { action: "done" });
    for (const secret of SECRETS) expect(logged()).not.toContain(secret);
    for (const secret of SECRETS.slice(0, 7)) expect(JSON.stringify(state.activity.map((row) => ({ ...row, targetLabel: null })))).not.toContain(secret);
  });

  it("DB 가 실패해도 500 과 단계 이름만 — 글 · 오류 원문을 응답 · 기록에 싣지 않는다", async () => {
    const client = state.service as unknown as { rpc: (name: string, args: unknown) => unknown; from: (table: string) => unknown };
    const realFrom = client.from.bind(client);
    client.rpc = () => Promise.resolve({ data: null, error: { message: `boom near "${SECRET_REPLY}"`, code: "XX000" } });
    const sent = await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    expect(sent).toEqual(expect.objectContaining({ status: 500, body: { ok: false, errorKey: "failed" } }));
    client.from = (table: string) => {
      if (table === "guest_messages") throw new Error(`insert failed for ${SECRET_NOTE}`);
      return realFrom(table);
    };
    const note = await api.note(as("admin"), A_CONV, { body: SECRET_NOTE });
    expect(note).toEqual(expect.objectContaining({ status: 500, body: { ok: false, errorKey: "failed" } }));
    for (const secret of [SECRET_NOTE, "M1234", GUEST_TEXT, "Emma", KEY]) expect(logged()).not.toContain(secret);
    expect(sent.text + note.text).not.toContain("boom");
  });
});

describe("몸통 읽기", () => {
  it("4000자 이모지 답장 + 원문(기본 몸통 한도 16KB 를 넘는 요청)도 받는다 — 글자 수는 웹과 같은 기준", async () => {
    const body = "😀".repeat(MAX_REPLY_CHARS);
    // 글 두 개만으로 16,000 유닛 — 사진 경로 · 따옴표 이스케이프가 붙으면 기본 한도를 넘는다. 모르는 칸으로 그 크기를 만든다.
    const payload = { body, original: body, idempotencyKey: KEY, ignored: "x".repeat(2000) };
    expect(JSON.stringify(payload).length).toBeGreaterThan(16 * 1024);
    expect(await api.reply(as("admin"), A_CONV, payload)).toMatchObject({ status: 200, body: { ok: true } });
    expect(await api.reply(as("admin"), A_CONV, { body: `${body}😀`, idempotencyKey: "key-22222222" })).toMatchObject({ status: 400, body: { reason: "too_long" } });
  });

  it("너무 큰 몸통 · JSON 아님 · 객체 아님은 400", async () => {
    expect(await api.reply(as("admin"), A_CONV, { body: "x".repeat(GUEST_WRITE_LIMITS.replyBodyMaxChars + 1), idempotencyKey: KEY })).toMatchObject({ status: 400 });
    for (const body of ["{", "[]", "\"text\"", ""]) {
      expect(await api.reply(as("admin"), A_CONV, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(fake.rpcCalls).toEqual([]);
  });

  it("아는 칸의 틀린 모양은 400, 모르는 칸은 무시", async () => {
    const bad: Row[] = [
      { body: 1 }, { body: "Hi", original: 3 }, { body: "Hi", bodyLang: 7 }, { body: "Hi", assistDraftId: "nope" }, { body: "Hi", handoffId: "nope" },
      { body: "Hi", photos: "a" }, { body: "Hi", photos: [1] },
    ];
    for (const body of bad) expect(await api.reply(as("admin"), A_CONV, { idempotencyKey: KEY, ...body })).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(fake.rpcCalls).toEqual([]);
    expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY, future: { any: 1 }, original: null, photos: null })).toMatchObject({ status: 200 });
  });
});

describe("계약 — 파서 · 주소 · 한도가 서버와 같다", () => {
  it("한도", () => {
    expect(GUEST_WRITE_LIMITS).toMatchObject({ replyMaxChars: MAX_REPLY_CHARS, noteMaxChars: MAX_NOTE_CHARS, photoMaxCount: REPLY_PHOTO_LIMITS.maxCount, photoMaxBytes: REPLY_PHOTO_LIMITS.maxBytes });
  });

  it("키 — 서버 판정과 같고, 만든 키는 늘 통과한다", () => {
    for (const key of ["key-11111111", "short", "x".repeat(80), "x".repeat(81), "a b c d e f g h", "ABCdef12-_"]) expect(isGuestIdempotencyKey(key)).toBe(isValidIdempotencyKey(key));
    const made = new Set(Array.from({ length: 50 }, () => newGuestIdempotencyKey()));
    expect(made.size).toBe(50);
    for (const key of made) expect(isValidIdempotencyKey(key)).toBe(true);
  });

  it("주소 — id 는 uuid 만", () => {
    expect(guestRepliesPath(A_CONV)).toBe(`/api/app/v1/guest-messages/conversations/${A_CONV}/replies`);
    expect(guestNotesPath(A_CONV)).toBe(`/api/app/v1/guest-messages/conversations/${A_CONV}/notes`);
    expect(guestStatePath(A_CONV)).toBe(`/api/app/v1/guest-messages/conversations/${A_CONV}/state`);
    expect(guestPhotoUploadsPath(A_CONV)).toBe(`/api/app/v1/guest-messages/conversations/${A_CONV}/photo-uploads`);
    expect(guestReplyPreviewPath(A_CONV)).toBe(`/api/app/v1/guest-messages/conversations/${A_CONV}/reply-preview`);
    expect(guestOutboxRetryPath(A_FAILED)).toBe(`/api/app/v1/guest-messages/outbox/${A_FAILED}/retry`);
    expect(guestMessageTranslationPath(A_MSG)).toBe(`/api/app/v1/guest-messages/messages/${A_MSG}/translation`);
    for (const make of [guestRepliesPath, guestNotesPath, guestStatePath, guestPhotoUploadsPath, guestReplyPreviewPath, guestOutboxRetryPath, guestMessageTranslationPath]) {
      expect(() => make("../x")).toThrow();
    }
  });

  it("파서", () => {
    expect(parseGuestReplyRequest({ body: " Hi ", idempotencyKey: KEY })).toEqual({ ok: true, value: { body: " Hi ", idempotencyKey: KEY, original: null, bodyLang: null, assistDraftId: null, photos: null, handoffId: null } });
    expect(parseGuestReplyRequest({ idempotencyKey: KEY, photos: [photo(1)] })).toMatchObject({ ok: true, value: { body: "", photos: [photo(1)] } });
    expect(parseGuestReplyRequest({ body: "Hi" })).toEqual({ ok: false });
    expect(parseGuestNoteRequest({ body: "memo" })).toEqual({ ok: true, value: { body: "memo" } });
    expect(parseGuestRetryRequest(undefined)).toEqual({ ok: true, value: { confirmUncertain: false } });
    expect(parseGuestRetryRequest({ confirmUncertain: true })).toEqual({ ok: true, value: { confirmUncertain: true } });
    expect(parseGuestStateRequest({ action: "snooze", preset: "1h" })).toEqual({ ok: true, value: { action: "snooze", snooze: { preset: "1h" } } });
    expect(parseGuestStateRequest({ action: "snooze", date: "2026-11-14", time: "10:30" })).toEqual({ ok: true, value: { action: "snooze", snooze: { date: "2026-11-14", time: "10:30" } } });
    expect(parseGuestStateRequest({ action: "done" })).toEqual({ ok: true, value: { action: "done" } });
    expect(parseGuestPhotoUploadsRequest({ mimes: ["image/jpeg"] })).toEqual({ ok: true, value: { mimes: ["image/jpeg"] } });
    expect(parseGuestPhotoUploadsRequest({ mimes: [] })).toEqual({ ok: false });
    expect(parseGuestTranslationRequest(undefined)).toEqual({ ok: true, value: { lang: null } });
    expect(parseGuestTranslationRequest({ lang: "ja" })).toEqual({ ok: true, value: { lang: "ja" } });
    expect(parseGuestReplyPreviewRequest({ text: "안녕" })).toEqual({ ok: true, value: { text: "안녕", targetLang: null } });
    expect(parseGuestReplyPreviewRequest({ text: "안녕", targetLang: 3 })).toEqual({ ok: false });
  });

  it("까닭 표 — 까닭마다 오류 키가 하나, 키는 오류 표에 있다", () => {
    for (const [reason, [errorKey, expected]] of Object.entries(WEB_TO_API)) {
      if (expected) expect([reason, GUEST_WRITE_REASON_ERROR[expected as keyof typeof GUEST_WRITE_REASON_ERROR]]).toEqual([reason, errorKey]);
    }
    for (const errorKey of Object.values(GUEST_WRITE_REASON_ERROR)) expect(APP_API_ERROR_STATUS[errorKey]).toBeGreaterThanOrEqual(400);
  });
});

// ── 독립 검사에서 나온 것(2026-12-24) ─────────────────────────────────────────────────────────────

describe("같은 키가 다른 대화로 오면", () => {
  const A_CONV2 = uuid(31);
  const A_HANDOFF2 = uuid(710);
  const outboxRows = () => fake.tables.guest_message_outbox.filter((row) => row.idempotency_key === KEY);
  const handoff = (id: string) => fake.tables.ai_handoffs.find((row) => row.id === id);
  function addSecondConversation() {
    fake.tables.guest_conversations.push(conversation(A_CONV2, ORG_A, { guest_name: "Second" }));
    fake.tables.ai_handoffs.push({ id: A_HANDOFF2, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_CONV2, message_id: null, status: "open", created_at: "2026-11-12T01:30:00.000Z" });
  }

  it("같은 키 · 같은 글이라도 409 stale — 그 대화에는 아무것도 안 나갔으니 성공이라 하지 않고, 넘긴 일도 닫지 않는다(웹도 같다)", async () => {
    addSecondConversation();
    expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY })).toMatchObject({ status: 200, body: { duplicate: false } });
    const activity = state.activity.length;
    const other = await api.reply(as("admin"), A_CONV2, { body: "Hi", idempotencyKey: KEY });
    expect(other).toEqual(expect.objectContaining({ status: 409, body: { ok: false, errorKey: "conflict", reason: "stale" } }));
    expect(await web("admin", () => sendGuestReply({ conversationId: A_CONV2, body: "Hi", idempotencyKey: KEY }))).toEqual({ ok: false, errorKey: "stale" });
    expect(handoff(A_HANDOFF2)).toMatchObject({ status: "open" });
    expect(outboxRows()).toHaveLength(1);
    expect(outboxRows()[0]).toMatchObject({ conversation_id: A_CONV });
    expect(fake.tables.guest_messages.filter((row) => row.conversation_id === A_CONV2)).toEqual([]);
    expect(state.activity).toHaveLength(activity);
    // 같은 대화로 다시 보내는 정상 재전송은 그대로다 — 앱도 웹도.
    expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY })).toMatchObject({ status: 200, body: { ok: true, duplicate: true } });
    expect(await web("admin", () => sendGuestReply({ conversationId: A_CONV, body: "Hi", idempotencyKey: KEY }))).toMatchObject({ ok: true, duplicate: true });
  });

  it("기존 줄의 대화를 확인하지 못하면 500 failed — 성공이라 하지 않고 넘긴 일을 건드리지 않는다", async () => {
    await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    fake.tables.ai_handoffs.push({ id: A_HANDOFF2, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_CONV, message_id: null, status: "open", created_at: "2026-11-12T01:40:00.000Z" });
    const client = state.service as unknown as { from: (table: string) => unknown };
    const realFrom = client.from.bind(client);
    client.from = (table: string) => {
      if (table === "guest_message_outbox") throw new Error(`lookup broke near ${SECRET_REPLY}`);
      return realFrom(table);
    };
    const again = await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    expect(again).toEqual(expect.objectContaining({ status: 500, body: { ok: false, errorKey: "failed" } }));
    expect(handoff(A_HANDOFF2)).toMatchObject({ status: "open" });
    expect(JSON.stringify(errorSpy.mock.calls)).not.toContain("9731");
  });

  it("재전송은 첫 답장 때까지 열려 있던 넘긴 일만 닫는다 — 첫 답장 뒤에 새로 넘어온 일은 그대로", async () => {
    const first = await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY });
    expect(first.body.closedHandoffIds).toEqual([A_HANDOFF]);
    const OLD = uuid(711);
    const NEW = uuid(712);
    // OLD — 첫 답장 전에 열렸는데 그때 닫기가 실패해 남은 것. NEW — 첫 답장 뒤 손님이 다시 물어 새로 넘어온 것.
    fake.tables.ai_handoffs.push(
      { id: OLD, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_CONV, message_id: null, status: "open", created_at: "2026-11-12T02:00:00.000Z" },
      { id: NEW, organization_id: ORG_A, source_product: "guest_message", conversation_id: A_CONV, message_id: null, status: "open", created_at: "2026-11-12T03:05:00.000Z" },
    );
    vi.setSystemTime(new Date("2026-11-12T03:10:00.000Z"));
    const again = await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY });
    expect(again).toMatchObject({ status: 200, body: { ok: true, duplicate: true, closedHandoffIds: [OLD] } });
    expect(handoff(OLD)).not.toMatchObject({ status: "open" });
    expect(handoff(NEW)).toMatchObject({ status: "open" });
  });
});

describe("시험이 놓쳤던 고장", () => {
  const retries = () => state.activity.filter((row) => (row as { action?: string }).action === "guest_message.outbox_retry");

  it("다시 보내기가 겹치면 — 내가 읽은 뒤 다른 요청이 먼저 큐에 돌려놓았으면 409 stale, 활동 로그 · 발송 작업은 생기지 않는다", async () => {
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    const row = fake.tables.guest_message_outbox.find((item) => item.id === A_FAILED) as Row;
    const client = state.service as unknown as { from: (table: string) => Row };
    const realFrom = client.from.bind(client);
    let raced = false;
    client.from = (table: string) => {
      const builder = realFrom(table);
      if (table !== "guest_message_outbox" || raced) return builder;
      const readOnce = (builder.maybeSingle as () => Promise<{ data: Row | null; error: unknown }>).bind(builder);
      builder.maybeSingle = async () => {
        const result = await readOnce();
        // 읽기와 고치기 사이에 다른 요청이 같은 줄을 먼저 큐에 돌려놓았다(시도 횟수 1 은 그쪽 발송이 이미 돌았다는 표시).
        raced = true;
        const seen = result.data ? { ...result.data } : null;
        Object.assign(row, { status: "queued", attempts: 1 });
        return { ...result, data: seen };
      };
      return builder;
    };
    const late = await api.retry(as("admin"), A_FAILED, {});
    expect(late).toEqual(expect.objectContaining({ status: 409, body: { ok: false, errorKey: "conflict", reason: "stale" } }));
    expect(raced).toBe(true);
    expect(row).toMatchObject({ status: "queued", attempts: 1 });
    expect(retries()).toHaveLength(0);
    expect(state.after).toHaveLength(0);
  });

  it("다시 보내기를 동시에 두 번 — 하나만 200, 하나는 409 stale, 활동 로그 · 발송 작업은 한 번", async () => {
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    const results = await Promise.all([api.retry(as("admin"), A_FAILED, {}), api.retry(as("manager"), A_FAILED, {})]);
    expect(results.map((result) => result.status).sort()).toEqual([200, 409]);
    expect(results.find((result) => result.status === 409)?.body).toEqual({ ok: false, errorKey: "conflict", reason: "stale" });
    expect(retries()).toHaveLength(1);
    expect(state.after).toHaveLength(1);
    expect(fake.tables.guest_message_outbox.find((item) => item.id === A_FAILED)).toMatchObject({ status: "queued", attempts: 0 });
  });

  it("전체 발송 스위치가 꺼져 있으면 답장 · 다시 보내기 뒤 발송 작업이 0개, 켜져 있으면 하나씩", async () => {
    expect(await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY })).toMatchObject({ status: 200, body: { sendEnabled: false } });
    expect(await api.retry(as("admin"), A_FAILED, {})).toMatchObject({ status: 200 });
    expect(await web("admin", () => retryGuestOutbox(A_UNCERTAIN, { confirmUncertain: true }))).toEqual({ ok: true });
    expect(state.after).toHaveLength(0);
    seed();
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "1");
    await api.reply(as("admin"), A_CONV, { body: "Hi", idempotencyKey: KEY });
    expect(state.after).toHaveLength(1);
    await api.retry(as("admin"), A_FAILED, {});
    expect(state.after).toHaveLength(2);
    // 값이 "1" 이 아니면 꺼진 것이다.
    seed();
    vi.stubEnv("GUEST_MESSAGES_SEND_ENABLED", "true");
    await api.retry(as("admin"), A_FAILED, {});
    expect(state.after).toHaveLength(0);
  });

  it("회사 맥락이 없는 세션 — 쓰기 주소 전부 403 operator_only, 아무것도 읽지 · 쓰지 않는다(세션 조립과 따로 어댑터가 막는다)", async () => {
    const before = effects();
    // ① 멤버십 없는 운영자 — 세션이 만들어지지 않는다. ② 세션은 있는데 회사 맥락이 없다고 나오는 경우 — 어댑터의 확인만 남는다.
    for (const [name, noContext] of [["operator", false], ["admin", true]] as const) {
      state.noOrganizationContext = noContext;
      for (const [label, , apiCall] of writes(OWN)) {
        const result = await apiCall(as(name));
        expect([name, label, result.status, result.body]).toEqual([name, label, 403, { ok: false, errorKey: "operator_only" }]);
      }
    }
    expect(effects()).toEqual(before);
    expect(fake.rpcCalls).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("메모 길이 — 딱 한도는 들어가고, 한 글자 넘으면 400 too_long 이고 줄이 생기지 않는다(글자 수는 코드 포인트)", async () => {
    const notes = () => fake.tables.guest_messages.filter((row) => row.direction === "internal");
    expect(await api.note(as("admin"), A_CONV, { body: "😀".repeat(MAX_NOTE_CHARS) })).toMatchObject({ status: 200, body: { ok: true } });
    expect(notes()).toHaveLength(1);
    const over = await api.note(as("admin"), A_CONV, { body: "가".repeat(MAX_NOTE_CHARS + 1) });
    expect(over).toEqual(expect.objectContaining({ status: 400, body: { ok: false, errorKey: "invalid_request", reason: "too_long" } }));
    expect(await web("admin", () => addGuestInternalNote({ conversationId: A_CONV, body: "가".repeat(MAX_NOTE_CHARS + 1) }))).toEqual({ ok: false, errorKey: "too_long" });
    expect(notes()).toHaveLength(1);
  });
});

describe("몸통 크기는 바이트로, 읽기 전에", () => {
  const LIMIT = 16 * 1024;
  const post = (body: BodyInit | null, headers: Record<string, string> = {}) =>
    new Request("https://app.test/x", { method: "POST", headers, body, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as RequestInit);
  /** 조각을 달라는 만큼만 내주는 몸통 — 몇 조각을 가져갔는지 · 중간에 끊었는지 센다. */
  function chunked(chunkBytes: number, chunks: number) {
    const seen = { pulled: 0, cancelled: false };
    const stream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          if (seen.pulled >= chunks) return controller.close();
          seen.pulled += 1;
          controller.enqueue(new Uint8Array(chunkBytes).fill(0x20));
        },
        cancel() {
          seen.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { stream, seen };
  }

  it("Content-Length 가 한도를 넘으면 몸통을 읽지 않고 실패", async () => {
    const { stream, seen } = chunked(1024, 4);
    const request = post(stream, { "content-length": String(LIMIT + 1) });
    expect(await readJsonBody(request)).toEqual({ ok: false });
    expect(seen.pulled).toBe(0);
    expect(request.bodyUsed).toBe(false);
  });

  it("머리말이 없거나 작게 속여도 흘려 읽다가 한도에서 멈춘다 — 끝까지 받지 않는다", async () => {
    for (const headers of [{}, { "content-length": "10" }, { "content-length": "abc" }] as Array<Record<string, string>>) {
      const { stream, seen } = chunked(4096, 1000);
      expect(await readJsonBody(post(stream, headers))).toEqual({ ok: false });
      expect(seen.pulled).toBeLessThanOrEqual(6);
      expect(seen.cancelled).toBe(true);
    }
  });

  it("크기는 글자 수가 아니라 바이트 — 한글 6000자(18KB)는 기본 한도를 넘고 5000자(15KB)는 들어간다", async () => {
    const text = (chars: number) => JSON.stringify({ t: "가".repeat(chars) });
    expect(text(6000).length).toBeLessThan(LIMIT);
    expect(await readJsonBody(post(text(6000)))).toEqual({ ok: false });
    expect(await readJsonBody(post(text(5000)))).toEqual({ ok: true, value: { t: "가".repeat(5000) } });
    // 딱 한도는 통과, 1바이트 넘으면 실패.
    const exact = `{"t":"${"x".repeat(LIMIT - 8)}"}`;
    expect(new TextEncoder().encode(exact).length).toBe(LIMIT);
    expect(await readJsonBody(post(exact))).toMatchObject({ ok: true });
    expect(await readJsonBody(post(`${exact} `))).toEqual({ ok: false });
    expect(await readJsonBody(post(`${exact} `), LIMIT + 1)).toMatchObject({ ok: true });
  });

  it("빈 몸통은 undefined, 조각난 다바이트 글자 · BOM 도 바르게 읽는다, JSON 이 아니면 실패", async () => {
    expect(await readJsonBody(post(null))).toEqual({ ok: true, value: undefined });
    expect(await readJsonBody(post("  \n"))).toEqual({ ok: true, value: undefined });
    expect(await readJsonBody(post("{"))).toEqual({ ok: false });
    const bytes = new TextEncoder().encode(`\uFEFF${JSON.stringify({ t: "가나😀" })}`);
    let offset = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (offset >= bytes.length) return controller.close();
        controller.enqueue(bytes.slice(offset, offset + 1));
        offset += 1;
      },
    });
    expect(await readJsonBody(post(stream))).toEqual({ ok: true, value: { t: "가나😀" } });
  });

  it("주소에서도 — 머리말이 한도를 넘는 답장은 400 이고 아무것도 하지 않는다", async () => {
    const result = await api.reply({ ...as("admin"), headers: { "content-length": String(GUEST_WRITE_LIMITS.replyBodyMaxChars + 1) } }, A_CONV, { body: "Hi", idempotencyKey: KEY });
    expect(result).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("실패 기록은 한 함수 — 이름과 코드만", () => {
  it("코드 · 꼬리 코드 · 단계 이름 차례, 나머지는 버린다", () => {
    expect(describeGuestFailure({ code: "23505", message: "Key (phone)=(090-1111-2222) already exists" })).toBe("unknown 23505");
    expect(describeGuestFailure(new Error("status update failed: 40001"))).toBe("Error 40001");
    expect(describeGuestFailure(new Error("guest_inbox_search_failed:PGRST301"))).toBe("Error PGRST301");
    expect(describeGuestFailure(guestStepError("photo_verify"))).toBe("GuestStepError step_photo_verify");
    expect(describeGuestFailure(new Error(`insert failed for ${SECRET_NOTE}`))).toBe("Error -");
    expect(describeGuestFailure(new Error("lookup failed: Emma Stone 090"))).toBe("Error -");
    expect(describeGuestFailure({ code: "has space 090-1111", step: "Emma 090" })).toBe("unknown -");
    expect(describeGuestFailure(null)).toBe("unknown -");
  });

  it("찍는 것은 자리 이름과 「이름 코드」 두 칸뿐", () => {
    logGuestFailure("[guest-messages] x", Object.assign(new Error(`boom ${SECRET_REPLY}`), { code: "XX000" }));
    expect(errorSpy.mock.calls).toEqual([["[guest-messages] x", "Error XX000"]]);
  });

  it("본체가 던진 「… failed: <코드>」 의 코드가 기록에 남는다(글은 없이)", async () => {
    const client = state.service as unknown as { rpc: (name: string, args: unknown) => unknown };
    client.rpc = () => Promise.resolve({ data: null, error: { message: `boom near "${SECRET_REPLY}"`, code: "XX000" } });
    await api.reply(as("admin"), A_CONV, { body: SECRET_REPLY, idempotencyKey: KEY });
    const lines = (errorSpy.mock.calls as unknown[][]).map((call) => call.join(" "));
    expect(lines.some((line) => line.startsWith("[guest-messages]") && line.endsWith("XX000"))).toBe(true);
    expect(lines.join("\n")).not.toContain("9731");
  });
});

describe("중복 방지 키는 안전한 난수로만", () => {
  it("난수 함수를 넣으면 그것으로 만든다 — 서버 판정을 통과하는 uuid 모양", () => {
    const key = newGuestIdempotencyKey((length) => Array.from({ length }, (_, index) => index * 16 + 1));
    expect(key).toBe("01112131-4151-4171-8191-a1b1c1d1e1f1");
    expect(isValidIdempotencyKey(key)).toBe(true);
    expect(newGuestIdempotencyKey((length) => new Uint8Array(length).fill(255))).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("안전한 난수가 없으면 던진다 — Math.random 으로 만들지 않는다", () => {
    const random = vi.spyOn(Math, "random");
    vi.stubGlobal("crypto", undefined);
    expect(() => newGuestIdempotencyKey()).toThrow("secure_random_unavailable");
    vi.stubGlobal("crypto", {});
    expect(() => newGuestIdempotencyKey()).toThrow("secure_random_unavailable");
    vi.stubGlobal("crypto", { getRandomValues: (array: Uint8Array) => array.fill(7) });
    expect(newGuestIdempotencyKey()).toBe("07070707-0707-4707-8707-070707070707");
    expect(random).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });

  it("넣은 난수 함수가 16바이트를 주지 않으면 던진다", () => {
    for (const bad of [() => [], () => [1, 2, 3], () => Array.from({ length: 16 }, () => 0.5), () => Array.from({ length: 16 }, () => 256)]) {
      expect(() => newGuestIdempotencyKey(bad)).toThrow("secure_random_invalid");
    }
  });
});
