// 앱 「청소 현황」(현황판) API(`/api/app/v1/cleaning/board*`) — docs/planning/23a-rn-r2-design.md §7-27
//
// 토큰 → 세션 조립, 넣기 · 빼기 본체(`cleaning-assign-ops`), 현황판 조립(`cleaning-board-load`)은 진짜 코드다(가짜는 인증 서버 · DB ·
// 방 목록 · 하루 보기 읽기). 보는 것: 웹 액션과 API 가 같은 본체를 부르고 결과 · 기록 · 알림 · 신호가 같은지, 권한 없는 사람 · 다른 회사를
// 막는지, 두 번 보내면 `already_recorded` 인지, 읽기 실패를 「없음」 · 「이미 됨」으로 바꾸지 않는지, 손님 이름 · 전화번호가 실리지 않는지.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  identities: new Map<string, unknown>(),
  service: null as unknown,
  webSession: null as unknown,
  coreCalls: [] as { what: string; org: string; actor: string; input: unknown }[],
  dayRooms: new Map<string, Row[] | null>(),
  members: new Map<string, string[]>(),
  board: null as Row | null,
  boardFor: [] as string[],
  activity: [] as unknown[],
  notified: [] as unknown[],
  signals: [] as string[],
  cookieWrites: 0,
}));

vi.mock("server-only", () => ({}));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T>(fn: T) => fn }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn(), unstable_cache: <T>(fn: T) => fn }));
vi.mock("@supabase/supabase-js", () => ({
  createClient: () => ({
    auth: {
      getClaims: async (token: string) => {
        const found = state.tokens.get(token);
        return found
          ? { data: { claims: { ...found, role: "authenticated" } }, error: null }
          : { data: null, error: { name: "AuthInvalidJwtError", status: 400, message: "invalid JWT" } };
      },
      getUser: async (token: string) => {
        const found = state.tokens.get(token);
        return found ? { data: { user: { id: found.sub, email: found.email } }, error: null } : { data: { user: null }, error: { status: 401, message: "bad" } };
      },
    },
  }),
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://x.supabase.test", anonKey: "anon" }) }));
vi.mock("@/lib/auth-attempt-limit", () => ({ readAccountLock: async () => "clear" }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, getAll: () => [], set: () => void (state.cookieWrites += 1), delete: () => void (state.cookieWrites += 1) }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.service }));
vi.mock("@/lib/supabase/server", async (orig) => ({ ...(await orig<typeof import("@/lib/supabase/server")>()), getSupabaseServerClient: async () => state.service }));
vi.mock("@/lib/session", async (orig) => ({ ...(await orig<typeof import("@/lib/session")>()), getCurrentAppSession: async () => state.webSession }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
vi.mock("@/lib/buildings/catalog", async (orig) => ({ ...(await orig<typeof import("@/lib/buildings/catalog")>()), getSessionBuildingNames: async () => ({ 테스트빌딩: "Test Bldg" }) }));
vi.mock("@/lib/cleaning-activity", () => ({
  cleaningPersonNames: async (_org: string, ids: string[]) => new Map(ids.map((id) => [id, `이름-${id.slice(-2)}`])),
  logCleaningActivity: async (session: { user: { id: string }; organization: { id: string } }, action: string, detail: unknown) =>
    void state.activity.push({ actor: session.user.id, org: session.organization.id, action, detail }),
}));
vi.mock("@/lib/notifications/sources/cleaning", () => ({ scheduleCleaningAssignmentChanged: (items: unknown) => void state.notified.push(items) }));
vi.mock("@/lib/cleaning-assign/live", () => ({ signalCleaningAssignChange: async (org: string) => void state.signals.push(org) }));
vi.mock("@/lib/cleaning-assign/rooms", async (orig) => ({
  ...(await orig<typeof import("@/lib/cleaning-assign/rooms")>()),
  loadAssignDayRooms: async (_client: unknown, org: string) => {
    const rooms = state.dayRooms.get(org);
    if (rooms === null) throw new Error("day rooms down");
    return rooms ?? [];
  },
}));
vi.mock("@/lib/cleaning-assign/data", async (orig) => ({
  ...(await orig<typeof import("@/lib/cleaning-assign/data")>()),
  loadFieldMembers: async (_client: unknown, org: string) => (state.members.get(org) ?? []).map((userId) => ({ userId })),
  loadDayBoard: async (_client: unknown, org: string) => {
    state.boardFor.push(org);
    if (!state.board) throw new Error("board down — guest Kim 090-1111-2222");
    return state.board;
  },
}));
// 본체는 진짜다 — 누가 불렀는지만 적어 둔다(웹 액션 · API 가 같은 함수를 부르는지). 웹 액션이 쓸 세션도 여기서 얻는다.
vi.mock("@/lib/cleaning-assign-ops", async (orig) => {
  const real = await orig<typeof import("@/lib/cleaning-assign-ops")>();
  type Core = typeof real.assignToRoomCore;
  const spy =
    (what: string, fn: Core): Core =>
    (session, supabase, input) => {
      state.webSession = session;
      state.coreCalls.push({ what, org: session.organization.id, actor: session.user.id, input });
      return fn(session, supabase, input);
    };
  return { ...real, assignToRoomCore: spy("assign", real.assignToRoomCore), unassignFromRoomCore: spy("unassign", real.unassignFromRoomCore) };
});

import { assignToRoom, unassignFromRoom } from "@/actions/cleaning-assign-room";
import { POST as assignRoute } from "@/app/api/app/v1/cleaning/board/assign/route";
import { GET as boardRoute } from "@/app/api/app/v1/cleaning/board/route";
import { POST as unassignRoute } from "@/app/api/app/v1/cleaning/board/unassign/route";
import { GET as myRoomsRoute } from "@/app/api/app/v1/cleaning/my-rooms/route";
import type { AppCleaningBoardSuccess } from "@/lib/app-api/contract/cleaning";
import { beds24LiveTopic } from "@/lib/beds24-live";
import type { AppSession } from "@/lib/session";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_EMPTY = "33333333-3333-4333-8333-333333333333";
// mia · dan = ORG_A 매니저, aki · cho = ORG_A 스태프, beth = ORG_B 매니저, eve = 빈 회사 매니저, op = 회사 없는 운영자.
const PEOPLE = { mia: uuid(1), dan: uuid(2), aki: uuid(3), cho: uuid(4), beth: uuid(5), eve: uuid(6), bob: uuid(7), op: uuid(8) } as const;
type Person = keyof typeof PEOPLE;
const DAY = "2026-12-17";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`).toISOString();
const KEY = (room: string) => `테스트빌딩::${room}`;

let tables: Record<string, Row[]>;
let failRead: Set<string>;
let failWrite: Set<string>;
let missDelete: boolean;
let nextId: number;

function client() {
  const fake = createFakeSupabase(tables).client;
  const failed = (error: Row | null = { code: "57014", message: "secret detail" }): unknown => {
    const query: unknown = new Proxy({}, {
      get: (_t, key) => (key === "then" ? (resolve: (v: unknown) => unknown) => Promise.resolve(resolve(error ? { data: null, error } : { data: [], error: null })) : () => query),
    });
    return query;
  };
  return {
    from: (table: string) => {
      const query = fake.from(table);
      return {
        select: (...args: [string?]) => (failRead.has(table) ? failed() : query.select(...args)),
        // 진짜 DB 처럼 — 같은 회사 · 날 · 방 · 사람의 배정은 하나(유일 제약). 저장이 **실행될 때** 본다(동시에 온 두 요청).
        insert: (row: Row) => ({
          then: (resolve: (v: unknown) => unknown) => {
            if (failWrite.has(table)) return Promise.resolve(resolve({ data: null, error: { code: "40001", message: "secret detail" } }));
            const same = (r: Row) =>
              table === "cleaning_assignments"
                ? r.organization_id === row.organization_id && r.work_date === row.work_date && r.room_key === row.room_key && r.user_id === row.user_id
                : r.organization_id === row.organization_id && r.work_date === row.work_date && r.user_id === row.user_id;
            if (tables[table].some(same)) return Promise.resolve(resolve({ data: null, error: { code: "23505", message: "duplicate key value" } }));
            tables[table].push({ id: uuid((nextId += 1)), cancelled_at: null, ...row });
            return Promise.resolve(resolve({ data: null, error: null }));
          },
        }),
        update: (row: Row) => query.update(row),
        // `missDelete` — 지우기가 한 줄도 못 지운 것처럼(다른 요청이 그 사이에 줄을 바꿈) 답한다. 줄은 그대로다.
        delete: () => (failWrite.has(table) ? failed({ code: "40001", message: "secret detail" }) : missDelete ? failed(null as never) : query.delete()),
      };
    },
  };
}

const dayRoom = (roomLabel = "101", over: Row = {}): Row => ({
  roomKey: KEY(roomLabel), propertyName: "테스트빌딩", roomLabel, sessionRoomLabel: `테스트빌딩 ${roomLabel}`, source: "checkout", status: "pending", deferredUntil: null, resolvedHold: false, hasTurnover: false,
  arrivingGuests: null, arrivingGuestName: null, nextCheckInDate: null, nextGuests: null, nextGuestName: null, note: null, usualHeadcount: 1, carriedFrom: null, manual: false, partial: null, ...over,
});
const boardRoom = (roomLabel: string, over: Row = {}): Row => ({ ...dayRoom(roomLabel), cancelled: false, people: [], suggested: [], ...over });
const roomPerson = (who: Person, hasRecord = false): Row => ({ userId: PEOPLE[who], name: who, trainee: false, by: null, at: at("08:00:00"), hasRecord });
const boardPerson = (who: Person, over: Row = {}): Row => ({
  userId: PEOPLE[who], name: who, phone: "090-1234-5678", memo: "비밀 메모", applied: true, source: "self", cancelled: false, cancelRequested: false, cancelRequestNote: null,
  notApplied: false, load: 0, rooms: [], startMinutes: 570, ...over,
});
const assignment = (who: Person, room = "101", org = ORG_A): Row => ({
  id: uuid((nextId += 1)), organization_id: org, work_date: DAY, room_key: KEY(room), property_name: "테스트빌딩", room_label: room, user_id: PEOPLE[who], created_by: PEOPLE.mia,
});
const record = (who: Person, room = "101", over: Row = {}): Row => ({
  id: uuid((nextId += 1)), organization_id: ORG_A, staff_user_id: PEOPLE[who], cleaning_date: DAY, room_label: `테스트빌딩 ${room}`, room_key: KEY(room), status: "in_progress",
  started_at: at("09:30:00"), completed_at: null, closed_without_cleaning: false, ...over,
});

function person(name: Person, org: string | null, tier: "manager" | "staff") {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: "ko", last_used_organization_id: null, bottom_nav_tabs: null,
      can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "",
    },
    platformAdminRole: name === "op" ? "admin" : null,
    memberships: org ? [{ organization_id: org, tier, status: "active", joined_at: "2026-01-01T00:00:00Z", organizations: { id: org, name: "회사", status: "active" }, teams: null }] : [],
  });
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("10:00:00")));
  failRead = new Set();
  failWrite = new Set();
  missDelete = false;
  nextId = 500;
  tables = {
    cleaning_sessions: [], cleaning_assignments: [], cleaning_shift_applications: [], cleaning_room_holds: [],
    organizations: [ORG_A, ORG_B, ORG_EMPTY].map((id) => ({ id, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" })),
  };
  state.service = client();
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [`head.${name}.sign`, { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.webSession = null;
  state.coreCalls = [];
  state.dayRooms = new Map([[ORG_A, [dayRoom("101"), dayRoom("102")]], [ORG_B, [dayRoom("901")]]]);
  state.members = new Map([[ORG_A, [PEOPLE.aki, PEOPLE.cho, PEOPLE.mia]], [ORG_B, [PEOPLE.bob]]]);
  state.board = { date: DAY, rooms: [], people: [] };
  state.boardFor = [];
  state.activity = [];
  state.notified = [];
  state.signals = [];
  state.cookieWrites = 0;
  person("mia", ORG_A, "manager");
  person("dan", ORG_A, "manager");
  person("aki", ORG_A, "staff");
  person("cho", ORG_A, "staff");
  person("beth", ORG_B, "manager");
  person("eve", ORG_EMPTY, "manager");
  person("bob", ORG_B, "staff");
  person("op", null, "staff");
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(state.cookieWrites).toBe(0);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Who = Person | "nobody" | null;
async function call(route: (request: Request) => Promise<Response>, who: Who, body?: unknown) {
  const response = await route(
    new Request("https://app.test/api/app/v1/cleaning/board", {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(who ? { authorization: `Bearer head.${who}.sign` } : {}), "x-foldy-client": "ios/1.0.1", "user-agent": "FoldyStaff/5" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: (await response.json()) as Row };
}
const input = (who: Person = "aki", room = "101", date = DAY) => ({ date, roomKey: KEY(room), userId: PEOPLE[who] });
const assign = async (body: unknown, who: Person = "mia") => {
  const out = await call(assignRoute, who, body);
  expect(out.status).toBe(200);
  return out.body.assign as Row;
};
const unassign = async (body: unknown, who: Person = "mia") => {
  const out = await call(unassignRoute, who, body);
  expect(out.status).toBe(200);
  return out.body.unassign as Row;
};
const board = async (who: Person = "mia") => {
  const out = await call(boardRoute, who);
  expect(out.status).toBe(200);
  return out.body as unknown as AppCleaningBoardSuccess;
};
const assignedRows = () => tables.cleaning_assignments.map((row) => `${row.organization_id === ORG_A ? "A" : "B"}:${String(row.room_key).split("::")[1]}:${row.user_id}`);
const applicationRows = () => tables.cleaning_shift_applications.map((row) => ({ ...row, id: null }));
/** 웹 액션을 부를 세션 — 같은 사람으로 API 를 한 번 불러 본체가 받은 세션을 쓴다(가짜 DB 는 건드리지 않는 요청). */
async function webSessionOf(who: Person) {
  await call(assignRoute, who, input("aki", "없는방"));
  state.coreCalls = [];
  return state.webSession as AppSession;
}
const sideEffects = () => ({ activity: state.activity, notified: state.notified, signals: state.signals });

describe("권한 · 입력", () => {
  it("토큰이 없거나 틀리면 401 — 세 주소 모두, 본체를 부르지 않는다", async () => {
    for (const who of [null, "nobody"] as const) {
      expect((await call(boardRoute, who)).status).toBe(401);
      expect((await call(assignRoute, who, input())).status).toBe(401);
      expect((await call(unassignRoute, who, input())).status).toBe(401);
    }
    expect(state.coreCalls).toEqual([]);
    expect(state.boardFor).toEqual([]);
  });

  it("배정 권한이 없는 스태프는 403 `forbidden` — 읽기도 쓰기도, 저장된 것 없음", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    for (const out of [await call(boardRoute, "aki"), await call(assignRoute, "aki", input("cho")), await call(unassignRoute, "aki", input("aki"))]) {
      expect(out.status).toBe(403);
      expect(out.body.errorKey).toBe("forbidden");
    }
    expect(state.coreCalls).toEqual([]);
    expect(state.boardFor).toEqual([]);
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
  });

  it("회사가 없는 운영자는 403 `operator_only` — 본체 · 읽기를 부르지 않는다", async () => {
    for (const out of [await call(boardRoute, "op"), await call(assignRoute, "op", input()), await call(unassignRoute, "op", input())]) {
      expect(out).toEqual({ status: 403, body: { ok: false, errorKey: "operator_only" } });
    }
    expect(state.coreCalls).toEqual([]);
    expect(state.boardFor).toEqual([]);
  });

  it("입력 형식이 틀리면 400 — 본체를 부르지 않는다", async () => {
    const bad = [
      "not json",
      [],
      {},
      { ...input(), date: "2026/12/17" },
      { ...input(), date: 20261217 },
      { ...input(), date: "2027-02-31" },
      { ...input(), date: "2026-13-99" },
      { ...input(), date: "2026-00-10" },
      { ...input(), userId: "aki" },
      { ...input(), roomKey: "" },
      { ...input(), roomKey: "가".repeat(101) },
      { ...input(), roomKey: 101 },
    ];
    for (const body of bad) {
      for (const route of [assignRoute, unassignRoute]) {
        const out = await call(route, "mia", body);
        expect(out.status).toBe(400);
        expect(out.body.errorKey).toBe("invalid_request");
      }
    }
    expect(state.coreCalls).toEqual([]);
  });

  it("지원 보기(읽기 전용) 세션은 쓰기를 거절한다 — 본체를 부르지 않는다", async () => {
    const auth = await import("@/lib/app-api/auth");
    const real = auth.requireAppSession;
    vi.spyOn(auth, "requireAppSession").mockImplementation(async (...args) => {
      const context = await real(...args);
      return context.ok ? { ...context, value: { ...context.value, session: { ...context.value.session, supportMode: { reason: "test" } as never } } } : context;
    });
    expect(await assign(input())).toEqual({ kind: "refused", reason: "forbidden" });
    expect(await unassign(input())).toEqual({ kind: "refused", reason: "forbidden" });
    expect(state.coreCalls).toEqual([]);
    expect(assignedRows()).toEqual([]);
  });
});

describe("넣기 · 빼기 — 웹 액션과 같은 본체", () => {
  it("넣기: API 와 웹 액션이 같은 본체를 같은 값으로 부르고, 줄 · 활동 기록 · 알림 · 신호가 같다", async () => {
    expect(await assign(input())).toEqual({ kind: "recorded" });
    expect(state.coreCalls).toEqual([{ what: "assign", org: ORG_A, actor: PEOPLE.mia, input: input() }]);
    const api = { rows: assignedRows(), applications: applicationRows(), ...structuredClone(sideEffects()) };
    expect(api.rows).toEqual([`A:101:${PEOPLE.aki}`]);
    expect(api.applications).toEqual([expect.objectContaining({ organization_id: ORG_A, user_id: PEOPLE.aki, work_date: DAY, source: "admin", created_by: PEOPLE.mia })]);
    expect(api.activity).toEqual([expect.objectContaining({ actor: PEOPLE.mia, org: ORG_A, action: "cleaning_assign.assign" })]);
    expect(api.notified).toEqual([[expect.objectContaining({ organizationId: ORG_A, actorUserId: PEOPLE.mia, userId: PEOPLE.aki, kind: "assigned", workDate: DAY })]]);
    expect(api.signals).toEqual([ORG_A]);

    const session = await webSessionOf("mia");
    tables.cleaning_assignments.length = 0;
    tables.cleaning_shift_applications.length = 0;
    state.activity = [];
    state.notified = [];
    state.signals = [];
    state.webSession = session;
    expect(await assignToRoom(input())).toEqual({ ok: true });
    expect(state.coreCalls).toEqual([{ what: "assign", org: ORG_A, actor: PEOPLE.mia, input: input() }]);
    expect({ rows: assignedRows(), applications: applicationRows(), ...sideEffects() }).toEqual(api);
  });

  it("빼기: API 와 웹 액션이 같은 본체를 부르고, 활동 기록 · 알림 · 신호가 같다", async () => {
    tables.cleaning_assignments.push(assignment("aki"), assignment("cho", "102"));
    expect(await unassign(input())).toEqual({ kind: "recorded" });
    expect(state.coreCalls).toEqual([{ what: "unassign", org: ORG_A, actor: PEOPLE.mia, input: input() }]);
    const api = { rows: assignedRows(), ...structuredClone(sideEffects()) };
    expect(api.rows).toEqual([`A:102:${PEOPLE.cho}`]);
    expect(api.activity).toEqual([expect.objectContaining({ action: "cleaning_assign.unassign", actor: PEOPLE.mia })]);
    expect(api.notified).toEqual([[expect.objectContaining({ kind: "unassigned", userId: PEOPLE.aki })]]);
    expect(api.signals).toEqual([ORG_A]);

    const session = await webSessionOf("mia");
    tables.cleaning_assignments.push(assignment("aki"));
    state.activity = [];
    state.notified = [];
    state.signals = [];
    state.webSession = session;
    expect(await unassignFromRoom(input())).toEqual({ ok: true });
    expect({ rows: assignedRows(), ...sideEffects() }).toEqual(api);
  });

  it("거절 까닭이 웹 액션과 같다 — 낡음 · 취소됨 · 기록 있음 · 넣을 수 없는 사람", async () => {
    tables.cleaning_shift_applications.push({ id: uuid(900), organization_id: ORG_A, work_date: DAY, user_id: PEOPLE.cho, cancelled_at: at("08:00:00") });
    tables.cleaning_assignments.push(assignment("aki", "102"));
    tables.cleaning_sessions.push(record("aki", "102"));
    state.dayRooms.set(ORG_A, [dayRoom("101", { status: "progress" }), dayRoom("102", { status: "progress" }), dayRoom("103")]);
    const cases: [typeof assignRoute, typeof assignToRoom, ReturnType<typeof input>, string][] = [
      [assignRoute, assignToRoom, input("aki", "101"), "stale"], // 방이 이미 청소 중
      [assignRoute, assignToRoom, input("aki", "999"), "stale"], // 목록에 없는 방
      [assignRoute, assignToRoom, input("cho", "103"), "cancelled"], // 그날 일정이 취소된 사람
      [assignRoute, assignToRoom, input("dan", "103"), "invalid"], // 현장 사람이 아님
      [unassignRoute, unassignFromRoom, input("aki", "102"), "has_record"], // 청소 기록이 있는 사람
    ];
    const session = await webSessionOf("mia");
    for (const [route, action, body, reason] of cases) {
      const out = await call(route, "mia", body);
      expect(out.status).toBe(200);
      expect(out.body.assign ?? out.body.unassign).toEqual({ kind: "refused", reason });
      state.webSession = session;
      expect(await action(body)).toEqual({ ok: false, reason });
    }
    expect(assignedRows()).toEqual([`A:102:${PEOPLE.aki}`]);
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("두 번 넣기 = `already_recorded`, 줄 · 알림은 한 번", async () => {
    expect(await assign(input())).toEqual({ kind: "recorded" });
    expect(await assign(input())).toEqual({ kind: "already_recorded" });
    // 넣은 뒤 그 방이 청소 중으로 넘어가도(본체는 `stale`) 그 사람이 그 방에 있으면 이미 된 것이다.
    state.dayRooms.set(ORG_A, [dayRoom("101", { status: "progress" })]);
    expect(await assign(input())).toEqual({ kind: "already_recorded" });
    // 같은 방이라도 **다른 사람**은 이미 된 것이 아니다.
    expect(await assign(input("cho"))).toEqual({ kind: "refused", reason: "stale" });
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
    expect(state.notified).toHaveLength(1);
    expect(state.activity).toHaveLength(1);
  });

  it("두 번 빼기 = `already_recorded`, 알림은 한 번", async () => {
    tables.cleaning_assignments.push(assignment("aki"), assignment("cho"));
    expect(await unassign(input())).toEqual({ kind: "recorded" });
    expect(await unassign(input())).toEqual({ kind: "already_recorded" });
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.cho}`]);
    expect(state.notified).toHaveLength(1);
  });

  it("두 사람이 동시에 같은 사람을 넣으면 줄은 하나 — 한쪽은 `recorded`, 다른 쪽은 `already_recorded`", async () => {
    const [a, b] = await Promise.all([assign(input(), "mia"), assign(input(), "dan")]);
    expect([a.kind, b.kind].sort()).toEqual(["already_recorded", "recorded"]);
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
    expect(state.notified).toHaveLength(1);
    expect(state.activity).toHaveLength(1);
  });

  it("두 사람이 동시에 같은 사람을 빼면 한쪽만 `recorded` — 알림은 한 번", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    const [a, b] = await Promise.all([unassign(input(), "mia"), unassign(input(), "dan")]);
    expect([a.kind, b.kind].sort()).toEqual(["already_recorded", "recorded"]);
    expect(assignedRows()).toEqual([]);
    expect(state.notified).toHaveLength(1);
  });

  it("빼기가 한 줄도 못 지웠는데 줄이 남아 있으면 `conflict` 거절 — 「이미 됨」이 아니다", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    missDelete = true;
    expect(await unassign(input())).toEqual({ kind: "refused", reason: "conflict" });
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
    expect(state.notified).toEqual([]);
  });

  it("줄이 없어도 넣을 수 없는 사람의 넣기는 `invalid` 거절 — 「이미 됨」은 다시 읽어 확인됐을 때만", async () => {
    expect(await assign(input("dan"))).toEqual({ kind: "refused", reason: "invalid" });
  });

  it.each([["어제", "2026-12-16"], ["내일", "2026-12-18"]])("오늘이 아닌 날(%s)은 `stale` 거절 — 본체를 부르지 않고 줄이 생기지도 지워지지도 않는다", async (_name, date) => {
    tables.cleaning_assignments.push({ ...assignment("cho"), work_date: date });
    expect(await assign(input("aki", "101", date))).toEqual({ kind: "refused", reason: "stale" });
    expect(await unassign(input("cho", "101", date))).toEqual({ kind: "refused", reason: "stale" });
    // 그 날에 줄이 없어도 「이미 됨」이 아니다.
    expect(await unassign(input("aki", "101", date))).toEqual({ kind: "refused", reason: "stale" });
    expect(state.coreCalls).toEqual([]);
    expect(tables.cleaning_assignments.map((row) => `${row.work_date}:${row.user_id}`)).toEqual([`${date}:${PEOPLE.cho}`]);
    expect(tables.cleaning_shift_applications).toEqual([]);
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("운영일이 넘어간 뒤에는 어제 화면의 요청이 `stale`", async () => {
    expect(await assign(input())).toEqual({ kind: "recorded" });
    vi.setSystemTime(new Date(at("10:00:00", "2026-12-18")));
    expect(await unassign(input())).toEqual({ kind: "refused", reason: "stale" });
    expect(assignedRows()).toHaveLength(1);
  });

  it("기록이 있는 사람은 빼지 못한다(`has_record`) — 줄이 남는다. 다시 보내도 「이미 됨」이 아니다", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    tables.cleaning_sessions.push(record("aki", "101", { status: "completed", completed_at: at("09:50:00") }));
    expect(await unassign(input())).toEqual({ kind: "refused", reason: "has_record" });
    expect(await unassign(input())).toEqual({ kind: "refused", reason: "has_record" });
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("그날 일정이 취소된 사람은 넣지 못한다(`cancelled`) — 취소가 풀리지 않는다", async () => {
    tables.cleaning_shift_applications.push({ id: uuid(900), organization_id: ORG_A, work_date: DAY, user_id: PEOPLE.aki, cancelled_at: at("08:00:00") });
    expect(await assign(input())).toEqual({ kind: "refused", reason: "cancelled" });
    expect(assignedRows()).toEqual([]);
    expect(tables.cleaning_shift_applications[0].cancelled_at).toBe(at("08:00:00"));
  });

  it("예약이 취소돼 목록에서 빠진 방 — 넣기는 `stale`, 남은 배정 빼기는 된다", async () => {
    tables.cleaning_assignments.push(assignment("aki", "103"));
    expect(await assign(input("cho", "103"))).toEqual({ kind: "refused", reason: "stale" });
    expect(await unassign(input("aki", "103"))).toEqual({ kind: "recorded" });
    expect(assignedRows()).toEqual([]);
  });
});

describe("회사 분리", () => {
  it("다른 회사 사람은 넣지 못한다(`invalid`), 다른 회사 방은 `stale` — 저장된 것 없음", async () => {
    // beth(ORG_B 매니저)가 ORG_A 의 사람 · 방을 보낸다.
    expect(await assign(input("aki", "901"), "beth")).toEqual({ kind: "refused", reason: "invalid" });
    expect(await assign({ date: DAY, roomKey: KEY("101"), userId: PEOPLE.bob }, "beth")).toEqual({ kind: "refused", reason: "stale" });
    expect(state.coreCalls.map((c) => c.org)).toEqual([ORG_B, ORG_B]);
    expect(assignedRows()).toEqual([]);
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("다른 회사의 배정은 빼지 못하고, 「이미 됨」으로도 읽히지 않게 자기 회사만 본다", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    // beth 의 회사에는 그 줄이 없다 → 본체 `conflict` → 자기 회사에서 다시 읽으면 없음 = already_recorded(남의 줄은 그대로).
    expect(await unassign(input(), "beth")).toEqual({ kind: "already_recorded" });
    expect(assignedRows()).toEqual([`A:101:${PEOPLE.aki}`]);
    // 같은 방 키 · 같은 사람이 다른 회사에 배정돼 있어도, 내 회사 넣기의 「이미 됨」 근거가 되지 않는다.
    state.dayRooms.set(ORG_B, [dayRoom("101", { status: "progress" })]);
    state.members.set(ORG_B, [PEOPLE.aki]);
    expect(await assign(input(), "beth")).toEqual({ kind: "refused", reason: "stale" });
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("현황판은 토큰의 회사만 읽는다", async () => {
    await board("beth");
    await board("mia");
    expect(state.boardFor).toEqual([ORG_B, ORG_A]);
  });
});

describe("DB 오류를 감추지 않는다", () => {
  it("넣기 저장이 모르는 오류로 실패하면 500 `failed` — 「이미 됨」 · 거절이 아니다", async () => {
    failWrite.add("cleaning_assignments");
    const out = await call(assignRoute, "mia", input());
    expect(out.status).toBe(500);
    expect(out.body.errorKey).toBe("failed");
    expect(JSON.stringify(out.body)).not.toContain("secret");
    expect(sideEffects()).toEqual({ activity: [], notified: [], signals: [] });
  });

  it("빼기 저장이 실패하면 500 — 줄이 남고 알림이 없다", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    failWrite.add("cleaning_assignments");
    expect((await call(unassignRoute, "mia", input())).status).toBe(500);
    expect(assignedRows()).toHaveLength(1);
    expect(state.notified).toEqual([]);
  });

  it("방 목록 읽기가 던지면 500", async () => {
    state.dayRooms.set(ORG_A, null);
    expect((await call(assignRoute, "mia", input())).status).toBe(500);
    expect((await call(unassignRoute, "mia", input())).status).toBe(500);
  });

  it("배정 줄 읽기가 실패하면 500 — 빼기를 「이미 됨」으로, 넣기의 `stale` 을 거절로 단정하지 않는다", async () => {
    tables.cleaning_assignments.push(assignment("aki"));
    failRead.add("cleaning_assignments");
    expect((await call(unassignRoute, "mia", input())).status).toBe(500);
    state.dayRooms.set(ORG_A, [dayRoom("101", { status: "progress" })]);
    expect((await call(assignRoute, "mia", input())).status).toBe(500);
    expect(assignedRows()).toHaveLength(1);
  });

  it("취소 여부 읽기가 실패하면 500 — 넣지 않는다", async () => {
    failRead.add("cleaning_shift_applications");
    expect((await call(assignRoute, "mia", input())).status).toBe(500);
    expect(assignedRows()).toEqual([]);
  });
});

describe("읽기", () => {
  const filled = () => {
    state.board = {
      date: DAY,
      rooms: [
        boardRoom("101", { people: [roomPerson("aki")], hasTurnover: true, arrivingGuests: 2, arrivingGuestName: "Guest Kim" }),
        boardRoom("102"),
        boardRoom("103", { status: "progress", people: [roomPerson("cho", true)] }),
        boardRoom("104", { status: "done", people: [roomPerson("cho", true)] }),
        boardRoom("테스트빌딩", { roomKey: "별채::별채", propertyName: "별채", roomLabel: "별채", sessionRoomLabel: "별채" }),
      ],
      people: [
        boardPerson("cho", { load: 2, rooms: [{ propertyName: "테스트빌딩", roomKey: KEY("103"), roomLabel: "103" }, { propertyName: "테스트빌딩", roomKey: KEY("104"), roomLabel: "104" }] }),
        boardPerson("bob", { applied: false, notApplied: true }),
        boardPerson("dan", { cancelled: true }),
        boardPerson("aki", { load: 1, rooms: [{ propertyName: "테스트빌딩", roomKey: KEY("101"), roomLabel: "101" }, { propertyName: "별채", roomKey: "별채::별채", roomLabel: "별채" }] }),
      ],
    };
    tables.cleaning_sessions.push(
      record("cho", "103", { started_at: at("09:40:00") }),
      record("cho", "104", { status: "completed", started_at: at("08:30:00"), completed_at: at("09:20:00") }),
      // 다른 회사 · 다른 날 · 「처리 끝」 기록은 섞이지 않는다.
      record("cho", "102", { organization_id: ORG_B }),
      record("cho", "102", { cleaning_date: "2026-12-16" }),
      record("cho", "102", { closed_without_cleaning: true }),
    );
  };

  it("방 줄 · 상태 · 요약 · 순서 — 서버가 정한 상태 그대로, 건물 안에서는 미배정 먼저", async () => {
    filled();
    const out = await board();
    expect(out.serverNow).toBe(at("10:00:00"));
    expect(out.today).toBe(DAY);
    expect(out.todayLabel).toEqual(expect.any(String));
    if (out.board.status !== "ok") throw new Error("board");
    expect(out.board.data.summary).toEqual({ total: 5, done: 1, progress: 1, waiting: 1, open: 2 });
    expect(out.board.data.rows.map((row) => `${row.buildingKey}/${row.roomName}:${row.kind}`)).toEqual([
      "테스트빌딩/102:open", "테스트빌딩/101:waiting", "테스트빌딩/103:progress", "테스트빌딩/104:done", "별채/별채:open",
    ]);
    const [open, waiting, progress, done] = out.board.data.rows;
    expect(open).toMatchObject({ roomKey: KEY("102"), buildingLabel: "Test Bldg", people: [], canAdd: true, editable: true, startedAt: null, completedAt: null });
    expect(waiting).toMatchObject({ people: [{ userId: PEOPLE.aki, name: "aki", removable: true }], hasTurnover: true, arrivingGuests: 2, canAdd: true });
    expect(progress).toMatchObject({ startedAt: at("09:40:00"), startedTimeLabel: "9:40", elapsedMinutes: 20, canAdd: false, editable: false, people: [{ userId: PEOPLE.cho, name: "cho", removable: false }] });
    expect(done).toMatchObject({ completedAt: at("09:20:00"), completedTimeLabel: "9:20", startedAt: null, canAdd: false });
  });

  it("넣을 수 있는 사람 — 오늘 나오는 사람 먼저(방 적은 순), 그다음 미신청, 나머지는 끝", async () => {
    filled();
    const out = await board();
    if (out.people.status !== "ok") throw new Error("people");
    expect(out.people.data.map((p) => `${p.name}:${p.working ? "w" : "-"}${p.notApplied ? "n" : "-"}${p.cancelled ? "c" : "-"}`)).toEqual(["aki:w--", "cho:w--", "bob:-n-", "dan:--c"]);
    expect(out.people.data[1]).toEqual({ userId: PEOPLE.cho, name: "cho", working: true, cancelled: false, notApplied: false, load: 2, rooms: [{ roomKey: KEY("103"), buildingKey: "테스트빌딩", buildingLabel: "Test Bldg" }, { roomKey: KEY("104"), buildingKey: "테스트빌딩", buildingLabel: "Test Bldg" }] });
    // 독채 · 이름표가 없는 건물은 들어온 이름 그대로(웹 `useBuildingName` 과 같다).
    expect(out.people.data[0].rooms).toEqual([{ roomKey: KEY("101"), buildingKey: "테스트빌딩", buildingLabel: "Test Bldg" }, { roomKey: "별채::별채", buildingKey: "별채", buildingLabel: "별채" }]);
  });

  it("손님 이름 · 직원 전화번호 · 메모는 응답에 없다", async () => {
    filled();
    const text = JSON.stringify(await board());
    for (const secret of ["Guest Kim", "090-1234-5678", "비밀 메모", "phone", "arrivingGuestName"]) expect(text).not.toContain(secret);
  });

  it("실시간 주제는 서버가 준다 — 내 회사의 주제, 현황판은 배정 + 예약 신호", async () => {
    expect((await board()).live).toEqual({ topic: beds24LiveTopic(ORG_A), event: expect.any(String), kinds: ["cleaning_assign", "reservations"] });
    expect((await board("beth")).live.topic).toBe(beds24LiveTopic(ORG_B));
  });

  it("빈 회사 — 방 · 사람 · 배정이 없으면 두 구역 모두 `empty`(오류가 아니다)", async () => {
    const out = await board("eve");
    expect(out.board).toEqual({ status: "empty" });
    expect(out.people).toEqual({ status: "empty" });
    expect(out.live.topic).toBe(beds24LiveTopic(ORG_EMPTY));
    expect(errorLog).not.toHaveBeenCalled();
    // 빈 회사에서 넣기 · 빼기 — 넣을 수 없는 사람 / 이미 없음.
    expect(await assign(input(), "eve")).toEqual({ kind: "refused", reason: "invalid" });
    expect(await unassign(input(), "eve")).toEqual({ kind: "already_recorded" });
  });

  it("방 · 사람 읽기가 실패하면 두 구역 모두 `error` — `empty` 가 아니다. 오류 글은 싣지 않는다", async () => {
    state.board = null;
    const out = await call(boardRoute, "mia");
    expect(out.status).toBe(200);
    expect(out.body.board).toEqual({ status: "error" });
    expect(out.body.people).toEqual({ status: "error" });
    expect(out.body.today).toBe(DAY);
    expect(JSON.stringify(out.body)).not.toContain("Kim");
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("Kim");
  });

  it("청소 기록 읽기만 실패하면 방 구역만 `error`(「대기」로 그리지 않는다) — 사람 목록은 그대로", async () => {
    filled();
    failRead.add("cleaning_sessions");
    const out = await board();
    expect(out.board).toEqual({ status: "error" });
    expect(out.people.status).toBe("ok");
  });

  it("방은 있는데 사람이 없으면 사람 구역만 `empty`, 사람만 있으면 방 구역만 `empty`", async () => {
    filled();
    const full = state.board as { rooms: Row[]; people: Row[] };
    state.board = { ...full, people: [] };
    let out = await board();
    expect([out.board.status, out.people.status]).toEqual(["ok", "empty"]);
    state.board = { ...full, rooms: [] };
    out = await board();
    expect([out.board.status, out.people.status]).toEqual(["empty", "ok"]);
  });
});

describe("오늘 내 방 — 실시간 주제", () => {
  it("my-rooms 응답에도 `live` 가 실린다(내 회사 주제 · 배정 신호)", async () => {
    const response = await myRoomsRoute(new Request("https://app.test/api/app/v1/cleaning/my-rooms", { headers: { authorization: "Bearer head.aki.sign", "x-foldy-client": "ios/1.0.1" } }));
    const body = (await response.json()) as Row;
    expect(response.status).toBe(200);
    expect(body.live).toEqual({ topic: beds24LiveTopic(ORG_A), event: expect.any(String), kinds: ["cleaning_assign"] });
  });
});
