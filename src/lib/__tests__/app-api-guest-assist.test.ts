// R2-4 2차 — 손님 메시지 도움 기능 API(`/api/app/v1/guest-messages/…`). docs/planning/23a-rn-r2-design.md §5 · §7
//
// 웹 액션(쿠키 세션)과 앱 API(Bearer 세션)를 **같은 가짜 DB · 같은 사람**으로 불러 결과 · 부작용을 표로 비교한다. 세션 조립과 본체(권한 ·
// 회사 안 id 확인)는 진짜 코드이고, 가짜는 인증 서버 · 잠금 표 · DB · AI(초안 · 추천) · Beds24 조회 · 번호 저장소 · 업무 만들기뿐이다.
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
  banned: new Set<string>(),
  lock: "clear" as "clear" | "locked" | "unknown",
  cookieClaims: null as null | { sub: string; email?: string },
  identities: new Map<string, unknown>(),
  service: null as unknown as FakeClient,
  rls: null as unknown as FakeClient,
  managerCapabilities: null as null | string[],
  activity: [] as Array<Record<string, unknown>>,
  headers: new Headers(),
  /** 바깥으로 나갈 뻔한 호출들(가짜가 받는다). */
  calls: [] as Array<{ name: string; organizationId?: unknown; userId?: unknown; extra?: unknown }>,
  draft: null as unknown,
  feedback: "ok" as "ok" | "not_found",
  createError: null as null | string,
  ownFresh: true,
}));

const created = vi.hoisted(() => (name: string) => async (session: { user: { id: string }; organization: { id: string } }, input: Row, deps?: { supabase?: { __appUserClient?: boolean } }) => {
  state.calls.push({ name, organizationId: session.organization.id, userId: session.user.id, extra: { input, tokenClient: deps?.supabase?.__appUserClient === true } });
  return state.createError ? { ok: false, error: state.createError } : { ok: true, id: "00000000-0000-4000-8000-000000000900" };
});

vi.mock("next/server", async (orig) => ({ ...(await orig<typeof import("next/server")>()), after: (fn: () => unknown) => void fn }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    __appUserClient: true,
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
vi.mock("@/lib/activity-log", async (orig) => ({
  ...(await orig<typeof import("@/lib/activity-log")>()),
  logActivityAfterResponse: async (input: Record<string, unknown>) => {
    state.activity.push(input);
  },
}));

// ── 바깥 호출(가짜) ──────────────────────────────────────────────────────────────────────────────
const SECRET_SHARED = "4417#shared";
const SECRET_ROOM = "9082#room";
const SECRET_DRAFT = "Dear Emma, the door code is zebra-moon";

vi.mock("@/lib/guest-messages/ai-assist-server", () => ({
  buildAssistOverview: async (_db: unknown, organizationId: string, conversation: { id: string }) => {
    state.calls.push({ name: "overview", organizationId, extra: conversation.id });
    return { kind: "ready", messageId: "00000000-0000-4000-8000-000000000011", suggestions: [], similar: [], capReached: false };
  },
  buildAssistDraft: async (_db: unknown, organizationId: string, conversation: { id: string }, viewer: { userId: string; canSeeCodes: boolean }) => {
    state.calls.push({ name: "draft", organizationId, userId: viewer.userId, extra: { conversationId: conversation.id, canSeeCodes: viewer.canSeeCodes } });
    return state.draft;
  },
  recordAssistFeedback: async (_db: unknown, organizationId: string, userId: string, draftId: string, kind: string, reason: string | null) => {
    state.calls.push({ name: "feedback", organizationId, userId, extra: { draftId, kind, reason } });
    return state.feedback;
  },
}));
vi.mock("@/lib/guest-messages/guest-info-server", async () => {
  const { emptyGuestInfo } = await import("@/lib/guest-messages/guest-info-model");
  return {
    loadBuildingGuestInfo: async (_db: unknown, organizationId: string, propertyName: string | null) =>
      propertyName
        ? {
            canonicalName: propertyName,
            guestInfo: emptyGuestInfo(),
            guestInfoUpdatedAt: null,
            // 회사마다 다른 값 — 다른 회사 번호가 섞이면 바로 보인다.
            sharedAccess: [{ labelKey: "doorPassword", code: `${SECRET_SHARED}-${organizationId.slice(0, 4)}` }],
            hasNote: false,
          }
        : null,
  };
});
vi.mock("@/lib/ai/access-codes-server", () => ({
  conversationRoomCodes: async (_db: unknown, organizationId: string, actorId: string, conversation: { id: string }) => {
    state.calls.push({ name: "roomCodes", organizationId, userId: actorId, extra: conversation.id });
    return [{ roomLabel: "101", code: SECRET_ROOM }];
  },
}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({ loadSavedReplies: async () => [] }));
vi.mock("@/lib/ai/provenance-server", () => ({ loadMessageProvenance: async () => new Map() }));
vi.mock("@/lib/ai/kb-search", () => ({ countKnowledgeItems: async () => 3 }));
vi.mock("@/lib/guest-messages/reconcile-targets", () => ({
  reconcileGuestMessagesByTarget: async (organizationIds: string[]) => {
    state.calls.push({ name: "reconcile", organizationId: organizationIds.join(",") });
    return { pages: 1, fetched: 4, skipped: null, stoppedEarly: null, organizations: { [organizationIds[0]]: { inserted: 2, merged: 0 } } };
  },
}));
vi.mock("@/lib/beds24/credit-ledger", () => ({
  userCreditActor: (user: { id: string }) => ({ kind: "user", id: user.id }),
  withBeds24CreditScope: async (_scope: unknown, run: () => Promise<unknown>) => ({ result: await run() }),
}));
vi.mock("@/lib/guest-messages/channel-overview-server", () => ({
  loadStallNotice: async (_db: unknown, organizationId: string) => {
    state.calls.push({ name: "stall", organizationId });
    return { stalled: true, never: false, hoursSince: 30, lastWebhookAt: "2026-11-10T21:00:00.000Z", lastReconcileAt: null, stallHours: 24 };
  },
}));
vi.mock("@/lib/rooms", () => ({
  getActiveRoomCatalog: async (organizationId: string, client: { __appUserClient?: boolean }) => {
    state.calls.push({ name: "catalog:token", organizationId, extra: client?.__appUserClient === true });
    return [{ propertyName: "아라키초A", displayRoomLabel: "101" }, { propertyName: "아라키초A", displayRoomLabel: "102" }];
  },
  getActiveRoomCatalogServer: async (organizationId: string) => {
    state.calls.push({ name: "catalog:cookie", organizationId });
    return [{ propertyName: "아라키초A", displayRoomLabel: "101" }, { propertyName: "아라키초A", displayRoomLabel: "102" }];
  },
}));
vi.mock("@/lib/maintenance-create", () => ({ createMaintenanceRecord: created("maintenance") }));
vi.mock("@/lib/lost-item-create", () => ({ createLostItemRecord: created("lost_found") }));
vi.mock("@/lib/task-create", () => ({ createTaskRecord: created("task") }));
vi.mock("@/lib/complaints", () => ({
  createComplaint: async ({ session, input }: { session: { user: { id: string }; organization: { id: string } }; input: Row }) => {
    state.calls.push({ name: "complaint", organizationId: session.organization.id, userId: session.user.id, extra: { input } });
    return { id: "00000000-0000-4000-8000-000000000900" };
  },
}));
vi.mock("@/lib/guest-messages/task-link-server", () => ({
  isOwnFreshTarget: async () => state.ownFresh,
  insertGuestMessageLink: async (_db: unknown, input: Row) => {
    state.calls.push({ name: "link", organizationId: input.organizationId, userId: input.createdBy, extra: input });
    return { ok: true, duplicate: false };
  },
  findConversationForTarget: async () => null,
}));

import { getConversationAiView, getEvidenceText, pauseConversationAi, resumeConversationAi } from "@/actions/guest-conversation-ai";
import { createTaskFromGuestMessage, getTaskFormContext } from "@/actions/guest-message-tasks";
import { getConversationAccessCodes } from "@/actions/guest-messages-access-codes";
import { draftGuestReply, getReplyAssist, markAssistDiscarded, markAssistWrong } from "@/actions/guest-messages-assist";
import { getComposerInserts } from "@/actions/guest-messages-compose";
import { checkGuestMessagesNow } from "@/actions/guest-messages-settings";
import { POST as feedbackRoute } from "@/app/api/app/v1/guest-messages/assist-drafts/[id]/feedback/route";
import { POST as checkNowRoute } from "@/app/api/app/v1/guest-messages/check-now/route";
import { POST as accessCodesRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/access-codes/route";
import * as aiModule from "@/app/api/app/v1/guest-messages/conversations/[id]/ai/route";
import { POST as draftRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/assist/draft/route";
import { GET as assistRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/assist/route";
import { GET as insertsRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/inserts/route";
import { GET as taskFormRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/task-form/route";
import { POST as tasksRoute } from "@/app/api/app/v1/guest-messages/conversations/[id]/tasks/route";
import { GET as evidenceRoute } from "@/app/api/app/v1/guest-messages/kb-evidence/[id]/route";
import { GET as stallRoute } from "@/app/api/app/v1/guest-messages/stall/route";
import { APP_API_ERROR_STATUS } from "@/lib/app-api/contract/errors";
import {
  GUEST_ASSIST_LIMITS,
  GUEST_ASSIST_REASON_ERROR,
  GUEST_CHECK_NOW_PATH,
  GUEST_STALL_PATH,
  guestAccessCodesPath,
  guestAssistDraftPath,
  guestAssistFeedbackPath,
  guestAssistPath,
  guestConversationAiPath,
  guestEvidenceTextPath,
  guestInsertsPath,
  guestTaskFormPath,
  guestTasksPath,
  isGuestAssistReason,
  parseGuestAiToggleRequest,
  parseGuestAssistFeedbackRequest,
  parseGuestTaskCreateRequest,
} from "@/lib/app-api/contract/guest-assist";
import { getGuestStallNoticeCore } from "@/lib/guest-messages/stall-core";
import { getCurrentAppSession } from "@/lib/session";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const A_CONV = uuid(1);
const B_CONV = uuid(3);
const A_MSG = uuid(11);
const A_HOST_MSG = uuid(12);
const B_MSG = uuid(13);
const A_KB = uuid(31);
const B_KB = uuid(33);
const DRAFT = uuid(801);
const SUBMISSION = uuid(950);
const NOWHERE = uuid(99);
const NOW = new Date("2026-11-12T03:00:00.000Z");
const GUEST_TEXT = "The heater is broken. My phone is 090-1111-2222";
const TASK_BODY = "히터가 고장 — 손님 전화 090-1111-2222";

const PEOPLE = {
  admin: "a0000000-0000-4000-8000-000000000001",
  manager: "a0000000-0000-4000-8000-000000000002",
  staff: "a0000000-0000-4000-8000-000000000003",
  viewer: "a0000000-0000-4000-8000-000000000004",
  operator: "a0000000-0000-4000-8000-000000000006",
  otherCompany: "a0000000-0000-4000-8000-000000000007",
} as const;
type Person = keyof typeof PEOPLE;
const EVERYONE = Object.keys(PEOPLE) as Person[];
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
    id, organization_id: organizationId, provider: "beds24", provider_booking_id: `b-${id.slice(-3)}`, reservation_id: null, property_id: null, room_id: null,
    property_name: "아라키초A", room_label: "101", channel: "airbnb", booking_status: "confirmed",
    check_in_date: "2026-11-10", check_out_date: "2026-11-14", guest_name: "Emma", guest_language: "en", status: "awaiting", snooze_until: null,
    last_guest_at: "2026-11-12T01:00:00.000Z", last_reply_at: null, last_message_at: "2026-11-12T01:00:00.000Z", ai_paused_until: null, ai_paused_by: null, ...over,
  };
}
function message(id: string, organizationId: string, conversationId: string, direction: "guest" | "host", body: string) {
  return { id, organization_id: organizationId, conversation_id: conversationId, direction, body, origin: "staff", author_user_id: null, sent_at: "2026-11-11T01:00:00.000Z" };
}

let fake: ReturnType<typeof createFakeSupabase>;
/** DB 함수 흉내 — 202611… 의 `guest_message_claim_manual_check`: 회사마다 마지막으로 누른 시각을 보고 간격 안이면 false. */
const lastCheck = new Map<string, number>();
const RPC = {
  guest_message_claim_manual_check: (args: Row) => {
    const at = Date.parse(args.p_now as string);
    const last = lastCheck.get(args.p_organization_id as string);
    if (last !== undefined && at - last < (args.p_interval_seconds as number) * 1000) return { data: false, error: null };
    lastCheck.set(args.p_organization_id as string, at);
    return { data: true, error: null };
  },
};

function seed() {
  state.activity = [];
  state.calls = [];
  state.feedback = "ok";
  state.createError = null;
  state.ownFresh = true;
  state.draft = { ok: true, kind: "draft", draftId: DRAFT, text: SECRET_DRAFT, lang: "ko", checks: [], needsHuman: false, reason: null, placeholders: [] };
  lastCheck.clear();
  fake = createFakeSupabase(
    {
      guest_conversations: [conversation(A_CONV, ORG_A), conversation(B_CONV, ORG_B, { guest_name: "Emma B" })],
      guest_messages: [
        message(A_MSG, ORG_A, A_CONV, "guest", GUEST_TEXT),
        message(A_HOST_MSG, ORG_A, A_CONV, "host", "We will check."),
        message(B_MSG, ORG_B, B_CONV, "guest", "other company secret"),
      ],
      ai_org_settings: [],
      ai_handoffs: [],
      knowledge_items: [
        { id: A_KB, organization_id: ORG_A, topic_key: "check_in", scope: "org", status: "approved" },
        { id: B_KB, organization_id: ORG_B, topic_key: "check_in", scope: "org", status: "approved" },
      ],
      knowledge_item_texts: [
        { organization_id: ORG_A, item_id: A_KB, lang: "ko", body: "체크인은 15시", machine_translated: false },
        { organization_id: ORG_B, item_id: B_KB, lang: "ko", body: "다른 회사 글", machine_translated: false },
      ],
      reservations: [],
      memberships: Object.values(PEOPLE).map((id) => ({ user_id: id, organization_id: ORG_A, status: "active" })),
      profiles: Object.values(PEOPLE).map((id) => ({ id, name: "직원" })),
    },
    RPC,
  );
  state.service = fake.client as unknown as FakeClient;
  state.rls = createFakeSupabase({}).client as unknown as FakeClient;
}

let errorSpy: ReturnType<typeof vi.spyOn>;
let logSpy: ReturnType<typeof vi.spyOn>;
let warnSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  state.tokens = new Map(EVERYONE.map((name) => [tokenOf(name), { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.banned = new Set();
  state.lock = "clear";
  state.cookieClaims = null;
  state.managerCapabilities = null;
  state.headers = new Headers();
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
const seenUrls: string[] = [];
function request(path: string, method: string, init: Call, body?: unknown) {
  seenUrls.push(path);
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
type ApiResult = Awaited<ReturnType<typeof read>>;
const params = (id: string) => ({ params: Promise.resolve({ id }) });
const pathOf = (build: (id: string) => string, id: string) => {
  try {
    return build(id);
  } catch {
    return build(uuid(999)).replace(uuid(999), encodeURIComponent(id) || "-");
  }
};
const api = {
  assist: (init: Call, id: string) => assistRoute(request(pathOf(guestAssistPath, id), "GET", init), params(id)).then(read),
  draft: (init: Call, id: string) => draftRoute(request(pathOf(guestAssistDraftPath, id), "POST", init), params(id)).then(read),
  feedback: (init: Call, id: string, body?: unknown) => feedbackRoute(request(pathOf(guestAssistFeedbackPath, id), "POST", init, body), params(id)).then(read),
  inserts: (init: Call, id: string) => insertsRoute(request(pathOf(guestInsertsPath, id), "GET", init), params(id)).then(read),
  codes: (init: Call, id: string) => accessCodesRoute(request(pathOf(guestAccessCodesPath, id), "POST", init), params(id)).then(read),
  aiView: (init: Call, id: string) => aiModule.GET(request(pathOf(guestConversationAiPath, id), "GET", init), params(id)).then(read),
  aiToggle: (init: Call, id: string, body?: unknown) => aiModule.PUT(request(pathOf(guestConversationAiPath, id), "PUT", init, body), params(id)).then(read),
  evidence: (init: Call, id: string) => evidenceRoute(request(pathOf(guestEvidenceTextPath, id), "GET", init), params(id)).then(read),
  taskForm: (init: Call, id: string) => taskFormRoute(request(pathOf(guestTaskFormPath, id), "GET", init), params(id)).then(read),
  task: (init: Call, id: string, body?: unknown) => tasksRoute(request(pathOf(guestTasksPath, id), "POST", init, body), params(id)).then(read),
  stall: (init: Call) => stallRoute(request(GUEST_STALL_PATH, "GET", init)).then(read),
  checkNow: (init: Call) => checkNowRoute(request(GUEST_CHECK_NOW_PATH, "POST", init)).then(read),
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
const taskBody = (over: Row = {}) => ({ kind: "maintenance", submissionId: SUBMISSION, title: "히터 고장", body: TASK_BODY, messageIds: [A_MSG], propertyName: "아라키초A", roomLabel: "101", ...over });
const taskInput = (conversationId: string, over: Row = {}) =>
  ({ conversationId, urgent: false, category: "", buildingOnly: false, ...taskBody(over) }) as Parameters<typeof createTaskFromGuestMessage>[0];

/** 웹 오류 키 → API 가 줘야 하는 [errorKey, reason] — 계약의 표와 따로 적은 기대값. */
const WEB_TO_API: Record<string, [string, string | null]> = {
  forbidden: ["forbidden", null],
  invalid: ["invalid_request", null],
  not_found: ["not_found", null],
  failed: ["failed", null],
  cap: ["rate_limited", "cap"],
  unavailable: ["unavailable", "assist_unavailable"],
  consent_required: ["unavailable", "consent_required"],
  too_soon: ["rate_limited", "too_soon"],
  missing_title: ["invalid_request", "missing_title"],
  missing_building: ["invalid_request", "missing_building"],
  invalid_room: ["invalid_request", "invalid_room"],
  conflict: ["conflict", "task_conflict"],
};
type WebResult = { ok: boolean; errorKey?: string; error?: string };
function expectSame(webResult: WebResult, apiResult: ApiResult, name: Person, label: string) {
  expect([label, name, apiResult.cache]).toEqual([label, name, "no-store"]);
  if (name === "operator") {
    // 회사 맥락이 없는 운영자 — 웹 액션은 forbidden, 앱 API 는 읽기와 같은 답(operator_only).
    expect([label, name, apiResult.status, apiResult.body]).toEqual([label, name, 403, { ok: false, errorKey: "operator_only" }]);
    return;
  }
  if (!webResult.ok) {
    const [errorKey, reason] = WEB_TO_API[(webResult.errorKey ?? webResult.error) as string];
    expect([label, name, apiResult.status, apiResult.body]).toEqual([
      label, name, APP_API_ERROR_STATUS[errorKey as keyof typeof APP_API_ERROR_STATUS], { ok: false, errorKey, ...(reason ? { reason } : {}) },
    ]);
    return;
  }
  expect([label, name, apiResult.status, apiResult.body]).toEqual([label, name, 200, plain(webResult)]);
}

/** 기능마다 [이름, 웹 액션, 앱 API] — 같은 대화 id 로. 쓰기는 부를 때마다 `seed()` 로 처음 상태에서. */
const FEATURES: Array<[string, (id: string) => Promise<WebResult>, (init: Call, id: string) => Promise<ApiResult>]> = [
  ["assist", async (id) => ({ ok: true, overview: await getReplyAssist(id) }) as WebResult, (init, id) => api.assist(init, id)],
  ["draft", (id) => draftGuestReply(id), (init, id) => api.draft(init, id)],
  ["feedback wrong", () => markAssistWrong({ draftId: DRAFT, reason: "tone" }), (init) => api.feedback(init, DRAFT, { kind: "wrong", reason: "tone" })],
  ["feedback discarded", () => markAssistDiscarded(DRAFT), (init) => api.feedback(init, DRAFT, { kind: "discarded" })],
  ["inserts", (id) => getComposerInserts(id), (init, id) => api.inserts(init, id)],
  ["access codes", (id) => getConversationAccessCodes(id), (init, id) => api.codes(init, id)],
  ["ai view", (id) => getConversationAiView(id), (init, id) => api.aiView(init, id)],
  ["ai pause", (id) => pauseConversationAi(id), (init, id) => api.aiToggle(init, id, { paused: true })],
  ["ai resume", (id) => resumeConversationAi(id), (init, id) => api.aiToggle(init, id, { paused: false })],
  ["evidence", () => getEvidenceText(A_KB), (init) => api.evidence(init, A_KB)],
  ["task form", (id) => getTaskFormContext(id), (init, id) => api.taskForm(init, id)],
  ["task create", (id) => createTaskFromGuestMessage(taskInput(id)), (init, id) => api.task(init, id, taskBody())],
  ["task create complaint", (id) => createTaskFromGuestMessage(taskInput(id, { kind: "complaint" })), (init, id) => api.task(init, id, taskBody({ kind: "complaint" }))],
  ["check now", () => checkGuestMessagesNow(), (init) => api.checkNow(init)],
  ["stall", async () => getGuestStallNoticeCore(await getCurrentAppSession().catch(() => null)), (init) => api.stall(init)],
];

/** 단계별 권한 — viewer 는 매니저 단계에 묶음을 좁혀 준 사람. */
const VIEWER_SETS: Array<[string, string[] | null]> = [
  ["기본", null],
  ["보기만", ["guest_messages.view"]],
  ["보기 + 답장", ["guest_messages.view", "guest_messages.reply"]],
  ["보기 + 관리", ["guest_messages.view", "guest_messages.manage"]],
  ["보기 + 건물 정보", ["guest_messages.view", "guest_messages.reply", "property_info.edit"]],
  ["권한 없음", []],
];

// ── 계약 ─────────────────────────────────────────────────────────────────────────────────────────

describe("2차 계약", () => {
  it("주소는 계약 함수가 만들고, uuid 가 아니면 던진다(번호 · 글이 주소에 실릴 길이 없다)", () => {
    const base = "/api/app/v1/guest-messages";
    expect(guestAssistPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/assist`);
    expect(guestAssistDraftPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/assist/draft`);
    expect(guestAssistFeedbackPath(DRAFT)).toBe(`${base}/assist-drafts/${DRAFT}/feedback`);
    expect(guestInsertsPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/inserts`);
    expect(guestAccessCodesPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/access-codes`);
    expect(guestConversationAiPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/ai`);
    expect(guestEvidenceTextPath(A_KB)).toBe(`${base}/kb-evidence/${A_KB}`);
    expect(guestTaskFormPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/task-form`);
    expect(guestTasksPath(A_CONV)).toBe(`${base}/conversations/${A_CONV}/tasks`);
    expect(GUEST_STALL_PATH).toBe(`${base}/stall`);
    expect(GUEST_CHECK_NOW_PATH).toBe(`${base}/check-now`);
    for (const build of [guestAssistPath, guestAssistDraftPath, guestAssistFeedbackPath, guestInsertsPath, guestAccessCodesPath, guestConversationAiPath, guestEvidenceTextPath, guestTaskFormPath, guestTasksPath]) {
      expect(() => build("../x")).toThrow();
      expect(() => build("")).toThrow();
    }
  });

  it("까닭 이름마다 상태 코드가 정해져 있다", () => {
    expect(GUEST_ASSIST_REASON_ERROR).toEqual({
      cap: "rate_limited", assist_unavailable: "unavailable", consent_required: "unavailable", too_soon: "rate_limited",
      missing_title: "invalid_request", missing_building: "invalid_request", invalid_room: "invalid_request", task_conflict: "conflict",
    });
    expect(isGuestAssistReason("cap")).toBe(true);
    expect(isGuestAssistReason("stale")).toBe(false);
    expect(GUEST_ASSIST_LIMITS.checkNowIntervalSeconds).toBe(60);
  });

  it("몸통 파서 — 아는 칸의 틀린 모양은 실패, 모르는 칸은 버린다", () => {
    expect(parseGuestAssistFeedbackRequest({ kind: "wrong", reason: "fact", organizationId: ORG_B })).toEqual({ ok: true, value: { kind: "wrong", reason: "fact" } });
    expect(parseGuestAssistFeedbackRequest({ kind: "discarded", reason: "x" })).toEqual({ ok: true, value: { kind: "discarded" } });
    for (const bad of [null, [], "x", {}, { kind: "wrong" }, { kind: "wrong", reason: "rude" }, { kind: "sent" }]) expect(parseGuestAssistFeedbackRequest(bad).ok).toBe(false);
    expect(parseGuestAiToggleRequest({ paused: true, minutes: 5 })).toEqual({ ok: true, value: { paused: true } });
    for (const bad of [null, {}, { paused: "true" }, { paused: 1 }]) expect(parseGuestAiToggleRequest(bad).ok).toBe(false);
    expect(parseGuestTaskCreateRequest({ kind: "task", submissionId: SUBMISSION, organizationId: ORG_B, conversationId: B_CONV })).toEqual({
      ok: true,
      value: { kind: "task", submissionId: SUBMISSION, title: "", body: "", messageIds: [], urgent: false, category: "", propertyName: null, roomLabel: null, buildingOnly: false },
    });
    for (const bad of [
      null, {}, { kind: "order", submissionId: SUBMISSION }, { kind: "task", submissionId: "1" }, { kind: "task", submissionId: SUBMISSION, title: 3 },
      { kind: "task", submissionId: SUBMISSION, urgent: "yes" }, { kind: "task", submissionId: SUBMISSION, messageIds: ["x"] },
      { kind: "task", submissionId: SUBMISSION, messageIds: Array.from({ length: 21 }, (_, i) => uuid(2000 + i)) },
    ]) expect(parseGuestTaskCreateRequest(bad).ok).toBe(false);
  });
});

// ── 웹 ↔ API 허용 결과 표 ────────────────────────────────────────────────────────────────────────

describe("웹 액션과 앱 API 는 같은 사람에게 같은 답을 준다", () => {
  it("사람(단계 · 다른 회사 · 운영자) × 기능 — 결과가 글자 그대로 같다", async () => {
    const seen = { ok: 0, forbidden: 0 };
    for (const [label, webCall, apiCall] of FEATURES) {
      for (const name of EVERYONE) {
        seed();
        const webResult = await web(name, () => webCall(A_CONV));
        const webCalls = state.calls.map((call) => call.name.replace("catalog:cookie", "catalog"));
        seed();
        const apiResult = await apiCall(as(name), A_CONV);
        expectSame(webResult, apiResult, name, label);
        // 바깥으로 나갈 뻔한 호출도 같다(AI · Beds24 · 번호 저장소 · 업무 만들기).
        if (name !== "operator") expect([label, name, state.calls.map((call) => call.name.replace("catalog:token", "catalog"))]).toEqual([label, name, webCalls]);
        else expect([label, state.calls]).toEqual([label, []]);
        if (webResult.ok) seen.ok += 1;
        else if ((webResult.errorKey ?? webResult.error) === "forbidden") seen.forbidden += 1;
      }
    }
    // 표가 빈 비교가 아님 — 되는 칸도 막히는 칸도 충분히 있다.
    expect(seen.ok).toBeGreaterThan(20);
    expect(seen.forbidden).toBeGreaterThan(10);
  });

  it("권한 묶음을 좁혀도 같다 — 보기만 · 답장 · 관리 · 건물 정보 · 없음", async () => {
    const allowed: Record<string, string[]> = {};
    for (const [setName, capabilities] of VIEWER_SETS) {
      for (const [label, webCall, apiCall] of FEATURES) {
        state.managerCapabilities = capabilities;
        seed();
        const webResult = await web("viewer", () => webCall(A_CONV));
        seed();
        const apiResult = await apiCall(as("viewer"), A_CONV);
        expectSame(webResult, apiResult, "viewer", `${setName} · ${label}`);
        if (webResult.ok && !(label === "assist" && (webResult as { overview?: { kind: string } }).overview?.kind === "unavailable")) (allowed[setName] ??= []).push(label);
      }
    }
    // 웹 규칙 그대로인지 몇 줄만 못 박는다(규칙은 본체에 있고 API 는 새로 쓰지 않는다).
    expect(allowed["권한 없음"]).toBeUndefined();
    expect(allowed["보기만"]).toEqual(["ai view", "evidence", "task form", "task create", "stall"]);
    expect(allowed["보기 + 답장"]).toEqual(expect.arrayContaining(["assist", "draft", "feedback wrong", "inserts", "ai pause", "ai resume"]));
    expect(allowed["보기 + 답장"]).not.toContain("access codes");
    expect(allowed["보기 + 답장"]).not.toContain("check now");
    expect(allowed["보기 + 관리"]).toEqual(expect.arrayContaining(["access codes", "check now", "stall"]));
    expect(allowed["보기 + 건물 정보"]).toContain("access codes");
  });

  it("토큰이 없거나 틀리면 401 — 본체를 부르지 않는다", async () => {
    for (const [label, , apiCall] of FEATURES) {
      for (const init of [{}, { token: "head.nobody.sign" }]) {
        expect([label, await apiCall(init, A_CONV)]).toMatchObject([label, { status: 401, body: { ok: false, errorKey: "unauthorized" }, cache: "no-store" }]);
      }
    }
    expect(state.calls).toEqual([]);
    expect(fake.writes).toEqual([]);
  });
});

// ── 회사 분리 ────────────────────────────────────────────────────────────────────────────────────

describe("다른 회사의 id", () => {
  it("대화 id — 없는 것과 똑같이 답하고 아무것도 읽지 · 쓰지 않는다", async () => {
    for (const target of [B_CONV, NOWHERE]) {
      expect((await api.assist(as("admin"), target)).body).toEqual({ ok: true, overview: { kind: "unavailable" } });
      for (const [label, call] of [
        ["draft", () => api.draft(as("admin"), target)],
        ["inserts", () => api.inserts(as("admin"), target)],
        ["codes", () => api.codes(as("admin"), target)],
        ["ai view", () => api.aiView(as("admin"), target)],
        ["ai pause", () => api.aiToggle(as("admin"), target, { paused: true })],
        ["ai resume", () => api.aiToggle(as("admin"), target, { paused: false })],
        ["task form", () => api.taskForm(as("admin"), target)],
        ["task", () => api.task(as("admin"), target, taskBody({ messageIds: [] }))],
      ] as Array<[string, () => Promise<ApiResult>]>) {
        expect([label, await call()]).toMatchObject([label, { status: 404, body: { ok: false, errorKey: "not_found" } }]);
      }
    }
    expect(state.calls).toEqual([]);
    expect(fake.tables.guest_conversations.find((row) => row.id === B_CONV)).toMatchObject({ ai_paused_until: null, ai_paused_by: null });
    expect(state.activity).toEqual([]);
  });

  it("근거 글 id · 손님 말 id — 다른 회사 것은 404 · 400", async () => {
    expect(await api.evidence(as("admin"), A_KB)).toMatchObject({ status: 200, body: { ok: true, item: { id: A_KB, body: "체크인은 15시" } } });
    expect(await api.evidence(as("admin"), B_KB)).toMatchObject({ status: 404, body: { ok: false, errorKey: "not_found" } });
    expect(await api.evidence(as("otherCompany"), A_KB)).toMatchObject({ status: 404 });
    // 다른 회사 손님 말 · 이 대화의 직원 말을 골라 업무를 만들 수 없다.
    for (const messageIds of [[B_MSG], [A_HOST_MSG], [A_MSG, B_MSG]]) {
      expect(await api.task(as("admin"), A_CONV, taskBody({ messageIds }))).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(state.calls.filter((call) => call.name === "maintenance")).toEqual([]);
  });

  it("몸통에 회사 id · 대화 id 를 넣어도 쓰지 않는다 — 세션 회사와 주소의 대화로만", async () => {
    const made = await api.task(as("admin"), A_CONV, taskBody({ organizationId: ORG_B, organization_id: ORG_B, conversationId: B_CONV }));
    expect(made).toMatchObject({ status: 200, body: { ok: true, kind: "maintenance", linkFailed: false } });
    expect(state.calls.every((call) => call.organizationId === ORG_A)).toBe(true);
    expect(state.calls.find((call) => call.name === "link")?.extra).toMatchObject({ conversationId: A_CONV, messageId: A_MSG, createdBy: PEOPLE.admin });
    await api.feedback(as("admin"), DRAFT, { kind: "wrong", reason: "fact", organizationId: ORG_B, userId: PEOPLE.otherCompany });
    expect(state.calls.find((call) => call.name === "feedback")).toMatchObject({ organizationId: ORG_A, userId: PEOPLE.admin, extra: { draftId: DRAFT, kind: "wrong", reason: "fact" } });
    await api.checkNow(as("otherCompany"));
    expect(state.calls.find((call) => call.name === "reconcile")).toMatchObject({ organizationId: ORG_B });
  });

  it("출입 번호 — 내 회사 건물 것만, 번호 저장소도 내 회사 · 나로 부른다", async () => {
    const mine = await api.codes(as("admin"), A_CONV);
    expect(mine.body.codes.map((code: { kind: string; code: string }) => [code.kind, code.code])).toEqual([["shared", `${SECRET_SHARED}-1111`], ["room", SECRET_ROOM]]);
    expect(Object.keys(mine.body.codes[0]).sort()).toEqual(["code", "kind", "label"]);
    expect(state.calls).toEqual([{ name: "roomCodes", organizationId: ORG_A, userId: PEOPLE.admin, extra: A_CONV }]);
    expect((await api.codes(as("otherCompany"), B_CONV)).text).not.toContain("-1111");
  });
});

// ── 계정 상태 ────────────────────────────────────────────────────────────────────────────────────

describe("정지 · 잠긴 계정", () => {
  const STRICT: Array<[string, () => Promise<ApiResult>]> = [
    ["assist", () => api.assist(as("admin"), A_CONV)],
    ["draft", () => api.draft(as("admin"), A_CONV)],
    ["feedback", () => api.feedback(as("admin"), DRAFT, { kind: "discarded" })],
    ["inserts", () => api.inserts(as("admin"), A_CONV)],
    ["codes", () => api.codes(as("admin"), A_CONV)],
    ["ai toggle", () => api.aiToggle(as("admin"), A_CONV, { paused: true })],
    ["task", () => api.task(as("admin"), A_CONV, taskBody())],
    ["check now", () => api.checkNow(as("admin"))],
    // 근거 글 — 회사 지식 원문이 실려 나간다(읽기지만 strict).
    ["evidence", () => api.evidence(as("admin"), A_KB)],
  ];

  it("쓰기 · 출입 번호 · 바깥 호출은 호출마다 다시 확인한다 — 정지 403 · 잠김 403 · 확인 못 함 503", async () => {
    for (const [mode, status, errorKey] of [["banned", 403, "disabled"], ["locked", 403, "locked"], ["unknown", 503, "unavailable"]] as const) {
      seed();
      state.banned = mode === "banned" ? new Set([PEOPLE.admin]) : new Set();
      state.lock = mode === "banned" ? "clear" : mode;
      for (const [label, call] of STRICT) {
        expect([mode, label, await call()]).toMatchObject([mode, label, { status, body: { ok: false, errorKey }, cache: "no-store" }]);
      }
      expect(state.calls).toEqual([]);
      expect(fake.writes).toEqual([]);
      expect(state.activity).toEqual([]);
    }
  });
});

// ── 부작용 ───────────────────────────────────────────────────────────────────────────────────────

describe("부작용이 웹과 같다", () => {
  it("AI 멈추기 · 다시 켜기 — 같은 줄을 같은 값으로 바꾼다", async () => {
    const run = async (toggle: () => Promise<unknown>) => {
      seed();
      const result = await toggle();
      return { result: plain(result), row: plain(fake.tables.guest_conversations.find((row) => row.id === A_CONV)), other: plain(fake.tables.guest_conversations.find((row) => row.id === B_CONV)) };
    };
    const webPause = await run(() => web("manager", () => pauseConversationAi(A_CONV)));
    const apiPause = await run(async () => (await api.aiToggle(as("manager"), A_CONV, { paused: true })).body);
    expect(apiPause).toEqual(webPause);
    expect(apiPause.row).toMatchObject({ ai_paused_by: PEOPLE.manager });
    expect(apiPause.row?.ai_paused_until).toBeTruthy();
    expect(apiPause.other).toMatchObject({ ai_paused_until: null });

    seed();
    await api.aiToggle(as("manager"), A_CONV, { paused: true });
    expect((await api.aiView(as("manager"), A_CONV)).body).toMatchObject({ ok: true, view: { paused: true, canToggle: true, kbEmpty: false, supportView: false } });
    expect((await api.aiToggle(as("manager"), A_CONV, { paused: false })).body).toEqual({ ok: true, pausedUntil: null });
    expect(fake.tables.guest_conversations.find((row) => row.id === A_CONV)).toMatchObject({ ai_paused_until: null, ai_paused_by: null });
  });

  it("몸통이 틀리면 400 — 권한 없는 사람에게는 403 이 먼저(웹과 같은 순서), 아무것도 쓰지 않는다", async () => {
    state.managerCapabilities = ["guest_messages.view"];
    for (const body of [undefined, "{", {}, { paused: "yes" }]) {
      expect(await api.aiToggle(as("admin"), A_CONV, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
      expect(await api.aiToggle(as("viewer"), A_CONV, body)).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
      expect(await api.feedback(as("admin"), DRAFT, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
      expect(await api.feedback(as("viewer"), DRAFT, body)).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
      expect(await api.task(as("admin"), A_CONV, body)).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
      expect(await api.task(as("admin"), "not-a-uuid", taskBody())).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect(await api.task(as("admin"), A_CONV, "x".repeat(GUEST_ASSIST_LIMITS.taskBodyMaxChars + 1))).toMatchObject({ status: 400 });
    for (const call of [api.draft, api.inserts, api.codes, api.aiView, api.taskForm, api.evidence]) {
      expect(await call(as("admin"), "not-a-uuid")).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    }
    expect((await api.assist(as("admin"), "not-a-uuid")).body).toEqual({ ok: true, overview: { kind: "unavailable" } });
    expect(await api.feedback(as("admin"), "not-a-uuid", { kind: "discarded" })).toMatchObject({ status: 400 });
    expect(state.calls).toEqual([]);
    expect(fake.writes).toEqual([]);
  });

  it("초안 — 한도 429 · AI 못 씀 503 · 직접 확인(초안 없음)은 200 그대로", async () => {
    state.draft = { ok: false, errorKey: "cap" };
    expect(await api.draft(as("admin"), A_CONV)).toMatchObject({ status: 429, body: { ok: false, errorKey: "rate_limited", reason: "cap" } });
    state.draft = { ok: false, errorKey: "unavailable" };
    expect(await api.draft(as("admin"), A_CONV)).toMatchObject({ status: 503, body: { ok: false, errorKey: "unavailable", reason: "assist_unavailable" } });
    state.draft = { ok: true, kind: "direct", draftId: DRAFT, reason: "예약 확인 필요" };
    expect((await api.draft(as("admin"), A_CONV)).body).toEqual({ ok: true, kind: "direct", draftId: DRAFT, reason: "예약 확인 필요" });
    state.feedback = "not_found";
    expect(await api.feedback(as("admin"), DRAFT, { kind: "discarded" })).toMatchObject({ status: 404, body: { ok: false, errorKey: "not_found" } });
    // 본체가 넘긴 것: 내 회사 · 나 · 직원용 번호를 볼 수 있는지(웹과 같은 기준).
    expect(state.calls.filter((call) => call.name === "draft").at(-1)).toMatchObject({ organizationId: ORG_A, userId: PEOPLE.admin, extra: { conversationId: A_CONV, canSeeCodes: true } });
  });

  it("업무 만들기 — 웹과 같은 입력으로 같은 기능을 부르고, 활동 로그도 같다(본문 없음). 앱은 토큰 클라이언트를 넘긴다", async () => {
    seed();
    const webResult = await web("admin", () => createTaskFromGuestMessage(taskInput(A_CONV, { urgent: true })));
    const webCalls = plain(state.calls);
    const webActivity = plain(state.activity);
    seed();
    const apiResult = await api.task(as("admin"), A_CONV, taskBody({ urgent: true }));
    expect(apiResult.body).toEqual(plain(webResult));
    const strip = (calls: typeof state.calls) => plain(calls).map((call) => ({ ...call, extra: { ...(call.extra as Row), tokenClient: undefined } }));
    expect(strip(state.calls)).toEqual(strip(webCalls));
    expect(state.calls.find((call) => call.name === "maintenance")?.extra).toMatchObject({ tokenClient: true, input: { id: SUBMISSION, priority: "urgent", propertyName: "아라키초A", roomLabel: "101" } });
    expect(webCalls.find((call) => call.name === "maintenance")?.extra).toMatchObject({ tokenClient: false });
    expect(plain(state.activity)).toEqual(webActivity);
    expect(state.activity).toHaveLength(1);
    expect(state.activity[0]).toMatchObject({ organizationId: ORG_A, actorUserId: PEOPLE.admin, action: "guest_message.task_create", targetId: A_CONV, metadata: { kind: "maintenance" } });
    expect(JSON.stringify(state.activity)).not.toContain("090-1111-2222");

    // 양식 — 앱은 쿠키 대신 토큰 클라이언트로 방 목록을 읽는다.
    state.calls = [];
    const form = await api.taskForm(as("admin"), A_CONV);
    expect(form.body).toMatchObject({ ok: true, places: [{ propertyName: "아라키초A", rooms: ["101", "102"] }], place: { propertyName: "아라키초A", roomLabel: "101" }, stayingNow: true });
    expect(state.calls).toEqual([{ name: "catalog:token", organizationId: ORG_A, extra: true }]);
  });

  it("업무 만들기의 까닭 — 제목 없음 · 건물 없음 · 방 틀림 400", async () => {
    expect(await api.task(as("admin"), A_CONV, taskBody({ title: "  " }))).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request", reason: "missing_title" } });
    for (const [error, reason] of [["missing_building", "missing_building"], ["invalid_room", "invalid_room"], ["missing_issue_title", "missing_title"]]) {
      state.createError = error;
      expect(await api.task(as("admin"), A_CONV, taskBody())).toMatchObject({ status: 400, body: { ok: false, errorKey: "invalid_request", reason } });
    }
    expect(state.activity).toEqual([]);
  });

  it("같은 요청 id 의 업무가 이 사람이 방금 만든 것이 아니면 409 `task_conflict` — 대화에 잇지 않고 활동 로그도 없다", async () => {
    seed();
    state.ownFresh = false;
    const webResult = await web("admin", () => createTaskFromGuestMessage(taskInput(A_CONV)));
    expect(webResult).toEqual({ ok: false, errorKey: "conflict" });
    expect(await api.task(as("admin"), A_CONV, taskBody())).toMatchObject({ status: 409, body: { ok: false, errorKey: "conflict", reason: "task_conflict" } });
    expect(state.calls.filter((call) => call.name === "link")).toEqual([]);
    expect(state.activity).toEqual([]);
  });

  it("지금 확인하기 — 회사마다 1분에 한 번(동시에 눌러도 조회는 한 번), 너무 이르면 429 + Retry-After", async () => {
    // 앱 두 번 + 웹 한 번이 한꺼번에 — 누가 이기든 하나만 조회하고 나머지는 「너무 이름」.
    const [apiA, apiB, webC] = await Promise.all([api.checkNow(as("admin")), api.checkNow(as("admin")), web("admin", () => checkGuestMessagesNow())]);
    const wins = [apiA.status === 200, apiB.status === 200, webC.ok].filter(Boolean);
    expect(wins).toHaveLength(1);
    for (const result of [apiA, apiB]) {
      if (result.status === 200) expect(result.body).toEqual({ ok: true, pages: 1, fetched: 4, added: 2, skipped: null, stoppedEarly: null });
      else expect(result).toMatchObject({ status: 429, body: { ok: false, errorKey: "rate_limited", reason: "too_soon" }, retryAfter: "60" });
    }
    if (!webC.ok) expect(webC).toEqual({ ok: false, errorKey: "too_soon" });
    expect(await api.checkNow(as("admin"))).toMatchObject({ status: 429, body: { ok: false, errorKey: "rate_limited", reason: "too_soon" }, retryAfter: "60" });
    expect(state.calls.filter((call) => call.name === "reconcile")).toEqual([{ name: "reconcile", organizationId: ORG_A }]);
    // 다른 회사는 따로 센다.
    expect((await api.checkNow(as("otherCompany"))).status).toBe(200);
    vi.setSystemTime(new Date(NOW.getTime() + 61_000));
    expect((await api.checkNow(as("admin"))).status).toBe(200);
    expect(state.calls.filter((call) => call.name === "reconcile").map((call) => call.organizationId)).toEqual([ORG_A, ORG_B, ORG_A]);
  });

  it("멈춤 경고 — 관리 권한이 있어야 재료가 온다(없으면 null, 보기 권한도 없으면 403)", async () => {
    expect((await api.stall(as("admin"))).body).toEqual({
      ok: true, stall: { stalled: true, never: false, hoursSince: 30, lastWebhookAt: "2026-11-10T21:00:00.000Z", lastReconcileAt: null, stallHours: 24 },
    });
    expect(state.calls).toEqual([{ name: "stall", organizationId: ORG_A }]);
    state.calls = [];
    state.managerCapabilities = ["guest_messages.view", "guest_messages.reply"];
    expect((await api.stall(as("viewer"))).body).toEqual({ ok: true, stall: null });
    state.managerCapabilities = [];
    expect(await api.stall(as("viewer"))).toMatchObject({ status: 403, body: { ok: false, errorKey: "forbidden" } });
    expect(state.calls).toEqual([]);
  });
});

// ── 새지 않음 ────────────────────────────────────────────────────────────────────────────────────

describe("기록 · 주소에 번호와 글이 남지 않는다", () => {
  it("출입 번호 · 초안 · 손님 말 · 업무 본문은 응답 몸통에만 있다", async () => {
    seenUrls.length = 0;
    const codes = await api.codes(as("admin"), A_CONV);
    const inserts = await api.inserts(as("admin"), A_CONV);
    const draft = await api.draft(as("admin"), A_CONV);
    await api.task(as("admin"), A_CONV, taskBody());
    await api.assist(as("admin"), A_CONV);
    await api.aiView(as("admin"), A_CONV);
    expect(codes.text).toContain(SECRET_ROOM);
    expect(inserts.body.data.building.staffCodes).toEqual(expect.arrayContaining([expect.objectContaining({ code: SECRET_ROOM })]));
    expect(draft.text).toContain("zebra-moon");
    // 실패도 한 번씩 — 실패 기록에도 없어야 한다.
    (state.service as unknown as { from: unknown }).from = () => {
      throw new Error(`boom ${SECRET_SHARED} ${GUEST_TEXT}`);
    };
    for (const call of [api.codes, api.inserts, api.draft, api.aiView, api.taskForm]) expect((await call(as("admin"), A_CONV)).status).toBe(500);

    const logged = JSON.stringify([errorSpy.mock.calls, logSpy.mock.calls, warnSpy.mock.calls, state.activity, seenUrls]);
    for (const secret of [SECRET_ROOM, "zebra-moon", "090-1111-2222", "히터가 고장"]) expect([secret, logged.includes(secret)]).toEqual([secret, false]);
    // 실패 응답에도 오류 문장이 실리지 않는다.
    seed();
    (state.service as unknown as { from: unknown }).from = () => {
      throw new Error(`boom ${SECRET_SHARED}`);
    };
    expect((await api.codes(as("admin"), A_CONV)).body).toEqual({ ok: false, errorKey: "failed" });
  });

  it("직원용 번호를 볼 수 없는 사람의 넣기 목록에는 번호가 없고, 저장소도 부르지 않는다", async () => {
    state.managerCapabilities = ["guest_messages.view", "guest_messages.reply"];
    const inserts = await api.inserts(as("viewer"), A_CONV);
    expect(inserts.body).toMatchObject({ ok: true, data: { building: { canonicalName: "아라키초A", staffCodes: [] }, canEditBuilding: false } });
    expect(inserts.text).not.toContain(SECRET_SHARED);
    expect(state.calls).toEqual([]);
  });
});
