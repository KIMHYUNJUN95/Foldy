// 앱 청소 「오늘 내 방」 API(`/api/app/v1/cleaning/my-rooms*`) — docs/planning/23a-rn-r2-design.md §7-25
//
// 토큰 → 세션 조립과 저장 본체(`cleaning-session-ops`)는 진짜 코드다(가짜는 인증 서버 · DB · 방 목록 읽기). 보는 것:
// 웹 액션과 같은 결과인지, 두 번 보내면 `already_recorded` 인지, 다른 회사 · 다른 사람 기록을 건드리지 못하는지,
// 읽기 실패를 「없음」으로 바꾸지 않는지, 출입 번호가 목록에 실리지 않는지.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

type Row = Record<string, unknown>;
const state = vi.hoisted(() => ({
  tokens: new Map<string, { sub: string; email: string }>(),
  identities: new Map<string, unknown>(),
  service: null as unknown,
  userClientFor: [] as string[],
  webSession: null as unknown,
  assignments: [] as Row[],
  assignmentsFail: false,
  dayRooms: [] as Row[] | null,
  todayRooms: null as Row | null,
  workState: "working" as "working" | "done" | "none" | "unknown",
  catalogDown: false,
  codes: new Map<string, string>(),
  codesFail: false,
  codeReads: [] as string[][],
  mapClients: [] as unknown[],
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
// 토큰 클라이언트 — 가짜 DB 를 주고, 어느 회사로 만들었는지만 적어 둔다(회사는 세션에서만 온다).
vi.mock("@/lib/app-api/supabase", async (orig) => ({
  ...(await orig<typeof import("@/lib/app-api/supabase")>()),
  createAppUserClient: (session: { organization: { id: string } }) => {
    state.userClientFor.push(session.organization.id);
    state.webSession = session;
    return state.service;
  },
}));
vi.mock("@/lib/session", async (orig) => ({ ...(await orig<typeof import("@/lib/session")>()), getCurrentAppSession: async () => state.webSession }));
vi.mock("@/lib/identity-rows", async (orig) => ({
  ...(await orig<typeof import("@/lib/identity-rows")>()),
  getIdentityRows: async (userId: string) => state.identities.get(userId) ?? { profile: null, platformAdminRole: null, memberships: [] },
}));
vi.mock("@/lib/features", async (orig) => ({ ...(await orig<typeof import("@/lib/features")>()), getOrganizationFeatures: async () => [] }));
vi.mock("@/lib/activity-log", async (orig) => ({ ...(await orig<typeof import("@/lib/activity-log")>()), logActivityAfterResponse: async () => undefined }));
vi.mock("@/lib/notifications/sources/activity-feed", () => ({ scheduleCleaningProgress: () => undefined }));
vi.mock("@/lib/cleaning-assign/live", () => ({ signalCleaningAssignChange: async () => undefined }));
vi.mock("@/lib/rooms", async (orig) => ({ ...(await orig<typeof import("@/lib/rooms")>()), fetchRoomCatalogRows: async () => ({ data: [], error: null }) }));
vi.mock("@/lib/buildings/catalog", async (orig) => ({
  ...(await orig<typeof import("@/lib/buildings/catalog")>()),
  getOrgBuildingCatalog: async () => ({ list: state.catalogDown ? [] : [{ canonicalName: "테스트빌딩", id: "b-1" }], all: [] }),
  getSessionBuildingNames: async () => ({}),
}));
vi.mock("@/lib/property-operation-info", () => ({
  loadPropertyMapMeta: async (_session: unknown, client: unknown) => {
    state.mapClients.push(client);
    return { items: [{ canonicalName: "테스트빌딩", googleMapsUrl: "https://maps.test/b" }], loadFailed: false };
  },
}));
vi.mock("@/lib/attendance-sessions", async (orig) => ({ ...(await orig<typeof import("@/lib/attendance-sessions")>()), 
  // 읽기 오류: 예전 함수는 "none" 으로 접고(웹), 새 함수는 "unknown" 으로 구분한다(앱 API).
  getTodayWorkState: async () => (state.workState === "unknown" ? "none" : state.workState),
  readTodayWorkState: async () => state.workState,
}));
vi.mock("@/lib/ai/access-codes-server", () => ({
  loadDutyRoomCodes: async (_s: unknown, _o: string, _u: string, rows: { roomKey: string }[]) => {
    state.codeReads.push(rows.map((row) => row.roomKey));
    if (state.codesFail) throw new Error("code 4821 leaked?");
    return new Map(rows.filter((row) => state.codes.has(row.roomKey)).map((row) => [row.roomKey, state.codes.get(row.roomKey)!]));
  },
}));
vi.mock("@/lib/cleaning-assign/rooms", async (orig) => ({
  ...(await orig<typeof import("@/lib/cleaning-assign/rooms")>()),
  loadAssignDayRooms: async () => {
    if (!state.dayRooms) throw new Error("day rooms down");
    return state.dayRooms;
  },
  loadStayKeysOrEmpty: async () => ({ staying: new Set<string>(), arriving: new Set<string>() }),
}));
vi.mock("@/lib/cleaning-assign/data", async (orig) => ({
  ...(await orig<typeof import("@/lib/cleaning-assign/data")>()),
  loadAssignments: async (_c: unknown, org: string, _f: string, _t: string, userId?: string) => {
    if (state.assignmentsFail) throw new Error("assignments down");
    return state.assignments.filter((row) => row.org === org && (!userId || row.userId === userId));
  },
  loadTodayRooms: async () => {
    if (!state.todayRooms) throw new Error("today rooms down");
    return state.todayRooms;
  },
}));

import { GET as codesRoute } from "@/app/api/app/v1/cleaning/my-rooms/codes/route";
import { POST as finishRoute } from "@/app/api/app/v1/cleaning/my-rooms/finish/route";
import { GET as myRoomsRoute } from "@/app/api/app/v1/cleaning/my-rooms/route";
import { POST as staleCloseRoute } from "@/app/api/app/v1/cleaning/my-rooms/stale-close/route";
import { POST as startRoute } from "@/app/api/app/v1/cleaning/my-rooms/start/route";
import { POST as undoRoute } from "@/app/api/app/v1/cleaning/my-rooms/undo/route";
import { closeStaleMyRoom, finishMyRoom, startMyRoom, undoFinishMyRoom } from "@/app/mobile/shift/today/actions";
import type { AppMyRoomsSuccess } from "@/lib/app-api/contract/cleaning";
import { checkMyRoomStart, loadMyRoomDoorCode } from "@/lib/cleaning-my-rooms";
import type { AppSession } from "@/lib/session";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const PEOPLE = { aki: uuid(1), beth: uuid(2), cho: uuid(3), operator: uuid(4) } as const;
type Person = keyof typeof PEOPLE;
const DAY = "2026-12-17";
const YESTERDAY = "2026-12-16";
const at = (hms: string, day = DAY) => new Date(`${day}T${hms}+09:00`).toISOString();
const ROOM = "테스트빌딩 101";
const ROOM_KEY = "테스트빌딩::101";
const ROOM2 = "테스트빌딩 102";

let tables: Record<string, Row[]>;
let failRead: Set<string>;
/** 다음 읽기 한 번만 실패 — 본체의 첫 읽기만 실패하고 뒤 읽기는 되는 경우. */
let failOnce: Set<string>;
let nextId: number;

function client() {
  const fake = createFakeSupabase(tables).client;
  const failed = (error: Row = { code: "57014", message: "secret detail" }): unknown => {
    const query: unknown = new Proxy({}, {
      get: (_t, key) => (key === "then" ? (resolve: (v: unknown) => unknown) => Promise.resolve(resolve({ data: null, error })) : () => query),
    });
    return query;
  };
  return {
    from: (table: string) => {
      const query = fake.from(table);
      return {
        select: (...args: [string?]) => (failRead.has(table) || failOnce.delete(table) ? failed() : query.select(...args)),
        // 진짜 DB 처럼 — 한 사람 진행 중 기록은 하나(실행될 때 본다), 기본값은 DB 가 채운다.
        insert: (row: Row) => {
          const taken = tables[table].some((r) => r.organization_id === row.organization_id && r.staff_user_id === row.staff_user_id && r.status === "in_progress");
          if (taken) return failed({ code: "23505", message: 'duplicate key value violates unique constraint "cleaning_sessions_one_active_per_org_user_idx"' });
          return query.insert({ id: uuid((nextId += 1)), status: "in_progress", started_at: new Date().toISOString(), completed_at: null, duration_seconds: null, closed_without_cleaning: false, ...row });
        },
        update: (row: Row) => query.update(row),
      };
    },
  };
}

const record = (n: number, over: Row = {}): Row => ({
  id: uuid(n), organization_id: ORG_A, staff_user_id: PEOPLE.aki, cleaning_date: DAY, room_label: ROOM, room_key: ROOM_KEY, status: "in_progress", started_at: at("09:30:00"),
  completed_at: null, duration_seconds: null, closed_without_cleaning: false, task_label: "checkout", ...over,
});
const assigned = (org: string, userId: string, roomLabel = "101"): Row => ({ org, userId, workDate: DAY, roomKey: `테스트빌딩::${roomLabel}`, propertyName: "테스트빌딩", roomLabel, id: `a-${roomLabel}`, createdBy: null, createdAt: at("08:00:00") });
const dayRoom = (roomLabel = "101", over: Row = {}): Row => ({
  roomKey: `테스트빌딩::${roomLabel}`, propertyName: "테스트빌딩", roomLabel, sessionRoomLabel: `테스트빌딩 ${roomLabel}`, status: "pending", deferredUntil: null, resolvedHold: false, hasTurnover: false,
  arrivingGuests: null, arrivingGuestName: null, nextCheckInDate: null, nextGuests: null, nextGuestName: null, note: null, usualHeadcount: 1, carriedFrom: null, manual: false, ...over,
});
const todayRoom = (roomLabel = "101", over: Row = {}): Row => ({ ...dayRoom(roomLabel), mates: [], changed: false, taskKey: "checkout", ...over });
const today = (rooms: Row[]): Row => ({ date: DAY, startMinutes: 570, rooms, mates: [{ name: "베스", rooms: [{ propertyName: "테스트빌딩", roomLabel: "102" }] }], changedLastNight: [], state: "assigned", cancelled: false, tomorrow: { date: "2026-12-18", state: "none", rooms: 0 } });

function person(name: Person, orgs: string[]) {
  state.identities.set(PEOPLE[name], {
    profile: {
      id: PEOPLE[name], name, birth_date: null, gender: null, phone_number: "", preferred_language: "ko", last_used_organization_id: null, bottom_nav_tabs: null,
      can_generate_report: false, nationality: "KR", name_ko: "", name_ja: "", name_en: "", name_katakana: "",
    },
    platformAdminRole: name === "operator" ? "admin" : null,
    memberships: orgs.map((id) => ({ organization_id: id, tier: "staff", status: "active", joined_at: "2026-01-01T00:00:00Z", organizations: { id, name: "회사", status: "active" }, teams: null })),
  });
}

let errorLog: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at("10:00:00")));
  failRead = new Set();
  nextId = 500;
  tables = { cleaning_sessions: [], cleaning_assignments: [], cleaning_room_holds: [], organizations: [ORG_A, ORG_B].map((id) => ({ id, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: "ko" })) };
  state.service = client();
  state.tokens = new Map((Object.keys(PEOPLE) as Person[]).map((name) => [`head.${name}.sign`, { sub: PEOPLE[name], email: `${name}@example.com` }]));
  state.userClientFor = [];
  state.webSession = null;
  state.assignments = [assigned(ORG_A, PEOPLE.aki), assigned(ORG_A, PEOPLE.cho, "102"), assigned(ORG_B, PEOPLE.beth)];
  state.assignmentsFail = false;
  state.dayRooms = [dayRoom("101"), dayRoom("102")];
  state.todayRooms = today([todayRoom("101")]);
  state.workState = "working";
  state.catalogDown = false;
  failOnce = new Set();
  state.codes = new Map([[ROOM_KEY, "4821"], ["테스트빌딩::102", "9999"]]);
  state.codesFail = false;
  state.codeReads = [];
  state.mapClients = [];
  state.cookieWrites = 0;
  person("aki", [ORG_A]);
  person("cho", [ORG_A]);
  person("beth", [ORG_B]);
  person("operator", []);
  errorLog = vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => {
  expect(state.cookieWrites).toBe(0);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Who = Person | "nobody" | null;
async function call(route: (request: Request) => Promise<Response>, who: Who, body?: unknown, query = "") {
  const response = await route(
    new Request(`https://app.test/api/app/v1/cleaning/my-rooms${query}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(who ? { authorization: `Bearer head.${who}.sign` } : {}), "x-foldy-client": "ios/1.0.1", "user-agent": "FoldyStaff/5" },
      ...(body === undefined ? {} : { body: typeof body === "string" ? body : JSON.stringify(body) }),
    }),
  );
  expect(response.headers.get("cache-control")).toBe("no-store");
  return { status: response.status, body: (await response.json()) as Row };
}
const post = async (route: (request: Request) => Promise<Response>, body: unknown, who: Person = "aki") => {
  const out = await call(route, who, body);
  expect(out.status).toBe(200);
  return (out.body.start ?? out.body.finish ?? out.body.undo ?? out.body.staleClose) as Row;
};
const load = async (who: Person = "aki") => {
  const out = await call(myRoomsRoute, who);
  expect(out.status).toBe(200);
  return out.body as unknown as AppMyRoomsSuccess;
};
const records = () => tables.cleaning_sessions;
const START = { roomLabel: ROOM, date: DAY };

describe("들어올 수 있는 사람", () => {
  const routes = [
    ["GET my-rooms", myRoomsRoute, undefined, ""],
    ["GET codes", codesRoute, undefined, `/codes?roomKey=${encodeURIComponent(ROOM_KEY)}`],
    ["POST start", startRoute, START, ""],
    ["POST finish", finishRoute, { sessionId: uuid(11) }, ""],
    ["POST undo", undoRoute, { sessionId: uuid(11) }, ""],
    ["POST stale-close", staleCloseRoute, { sessionId: uuid(11), cleaned: true }, ""],
  ] as const;
  it.each(routes)("%s — 토큰 없음 · 모르는 토큰은 401, 회사 없는 운영자는 403, 아무것도 읽지 · 쓰지 않는다", async (_name, route, body, query) => {
    records().push(record(11));
    const before = structuredClone(tables);
    for (const who of [null, "nobody"] as const) expect(await call(route, who, body, query)).toEqual({ status: 401, body: { ok: false, errorKey: "unauthorized" } });
    expect(await call(route, "operator", body, query)).toEqual({ status: 403, body: { ok: false, errorKey: "operator_only" } });
    expect(tables).toEqual(before);
    expect(state.codeReads).toEqual([]);
  });

  it.each([
    ["start", startRoute, [{}, { roomLabel: "", date: DAY }, { roomLabel: ROOM }, { roomLabel: ROOM, date: "17/12/2026" }, { roomLabel: ROOM, date: "2027-02-31" }, { roomLabel: ROOM, date: "2026-13-99" }, { roomLabel: "가".repeat(101), date: DAY }, "not json"]],
    ["finish", finishRoute, [{}, { sessionId: "sess-1" }, { sessionId: 3 }]],
    ["undo", undoRoute, [{}, { sessionId: "" }]],
    ["stale-close", staleCloseRoute, [{ sessionId: uuid(11) }, { sessionId: uuid(11), cleaned: "yes" }, { cleaned: true }]],
  ] as const)("%s — 모양이 틀린 요청은 400", async (_name, route, bodies) => {
    records().push(record(11));
    const before = structuredClone(tables);
    for (const body of bodies) expect(await call(route, "aki", body)).toEqual({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
    expect(tables).toEqual(before);
  });
});

describe("GET my-rooms", () => {
  it("웹 화면과 같은 방 · 상태 · 기록을 서버가 만든 글자와 함께 준다 — 출입 번호와 다른 사람 id 는 없다", async () => {
    records().push(record(11));
    state.todayRooms = today([todayRoom("101", { mates: [{ userId: PEOPLE.cho, name: "초", trainee: true }], usualHeadcount: 2 })]);
    const body = await load();
    expect(body).toMatchObject({ ok: true, today: DAY, serverNow: at("10:00:00"), stale: { status: "empty" } });
    expect(body.day).toEqual({
      status: "ok",
      data: {
        state: "assigned", cancelled: false, startLabel: "9:30",
        rooms: [{
          roomKey: ROOM_KEY, startLabel: ROOM, roomName: "101", buildingLabel: "테스트빌딩", status: "progress", taskKey: "checkout", skipReason: null, checkInText: expect.any(String), note: null,
          bigRoom: true, mapsUrl: "https://maps.test/b", mates: [{ name: "초", trainee: true, state: null }],
          session: { id: uuid(11), status: "in_progress", mine: true, startedAt: at("09:30:00"), startedTimeLabel: "9:30", completedAt: null, durationSeconds: null },
        }],
        mates: [{ name: "베스", roomNames: ["테스트빌딩 102"] }], changedLastNight: [],
        tomorrow: { date: "2026-12-18", dateLabel: expect.any(String), state: "none", rooms: 0 },
      },
    });
    const text = JSON.stringify(body);
    expect(text).not.toContain("4821");
    expect(text).not.toContain("doorCode");
    expect(text).not.toContain(PEOPLE.cho);
    expect(state.codeReads).toEqual([]);
    // 지도 링크는 쿠키가 아니라 토큰 클라이언트로 읽는다.
    expect(state.mapClients).toEqual([state.service]);
    expect(state.userClientFor).toEqual([ORG_A]);
  });

  it("지난 날 끝내지 못한 내 청소는 stale 로 — 다른 회사 · 다른 사람 것은 아니다", async () => {
    records().push(record(21, { cleaning_date: YESTERDAY, started_at: at("15:00:00", YESTERDAY) }), record(22, { cleaning_date: YESTERDAY, staff_user_id: PEOPLE.cho }), record(23, { cleaning_date: YESTERDAY, organization_id: ORG_B, staff_user_id: PEOPLE.beth }));
    expect((await load()).stale).toEqual({ status: "ok", data: { sessionId: uuid(21), roomName: ROOM, cleaningDate: YESTERDAY, dateLabel: expect.any(String), startedAt: at("15:00:00", YESTERDAY), startedTimeLabel: "15:00" } });
  });

  it("기록을 못 읽으면 「대기」로 그리지 않는다 — day 와 stale 이 error", async () => {
    records().push(record(11));
    failRead.add("cleaning_sessions");
    const body = await load();
    expect(body.day).toEqual({ status: "error" });
    expect(body.stale).toEqual({ status: "error" });
    expect(body.today).toBe(DAY);
  });

  it("방 목록을 못 읽어도 200 — 구역이 error, 오류 글자는 싣지 않는다", async () => {
    state.todayRooms = null;
    const body = await load();
    expect([body.day, body.stale]).toEqual([{ status: "error" }, { status: "error" }]);
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("today rooms down");
  });
});

describe("GET codes", () => {
  const code = async (roomKey: string, who: Person = "aki") => (await call(codesRoute, who, undefined, `/codes?roomKey=${encodeURIComponent(roomKey)}`)).body;
  it("오늘 내 배정 방 하나만 — 그 방만 꺼낸다", async () => {
    expect(await code(ROOM_KEY)).toEqual({ ok: true, code: { kind: "ok", roomKey: ROOM_KEY, doorCode: "4821" } });
    expect(state.codeReads).toEqual([[ROOM_KEY]]);
  });
  it("남의 방 · 다른 회사 사람 · 배정이 풀린 방은 거절하고 꺼내지 않는다", async () => {
    expect(await code("테스트빌딩::102")).toEqual({ ok: true, code: { kind: "refused", reason: "not_assigned" } });
    state.assignments = state.assignments.filter((row) => row.userId !== PEOPLE.aki);
    expect(await code(ROOM_KEY)).toEqual({ ok: true, code: { kind: "refused", reason: "not_assigned" } });
    expect(state.codeReads).toEqual([]);
  });
  it("저장된 번호가 없으면 none, 못 읽으면 failed(값 · 오류 글자는 기록하지 않는다)", async () => {
    state.codes.clear();
    expect(await code(ROOM_KEY)).toEqual({ ok: true, code: { kind: "none" } });
    state.codesFail = true;
    expect(await call(codesRoute, "aki", undefined, `/codes?roomKey=${encodeURIComponent(ROOM_KEY)}`)).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("4821");
    expect(await call(codesRoute, "aki", undefined, "/codes")).toEqual({ status: 400, body: { ok: false, errorKey: "invalid_request" } });
  });
  it("건물 목록을 못 읽어 내 방의 건물을 못 찾으면 「번호 없음」이 아니라 failed", async () => {
    state.catalogDown = true;
    expect(await call(codesRoute, "aki", undefined, `/codes?roomKey=${encodeURIComponent(ROOM_KEY)}`)).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(state.codeReads).toEqual([]);
  });
  it("지원 보기에서는 꺼내지 않는다", async () => {
    await load();
    const session = { ...(state.webSession as AppSession), supportMode: { reason: "test" } } as unknown as AppSession;
    expect(await loadMyRoomDoorCode(session, ROOM_KEY)).toEqual({ kind: "support_mode" });
    expect(state.codeReads).toEqual([]);
  });
});

describe("시작", () => {
  it("기록하고, 같은 요청을 다시 보내면 already_recorded 와 같은 기록 — 한 줄만 남는다", async () => {
    state.workState = "none";
    const first = await post(startRoute, START);
    expect(first).toEqual({ kind: "recorded", sessionId: uuid(501), startedAt: at("10:00:00"), startedTimeLabel: "10:00", noClockIn: true });
    expect(await post(startRoute, START)).toEqual({ ...first, kind: "already_recorded" });
    expect(records()).toHaveLength(1);
    expect(records()[0]).toMatchObject({ organization_id: ORG_A, staff_user_id: PEOPLE.aki, cleaning_date: DAY, room_label: ROOM, task_label: "checkout" });
    // 답을 잃어도 GET 으로 가린다.
    expect((await load()).day).toMatchObject({ data: { rooms: [{ status: "progress", session: { id: uuid(501), mine: true } }] } });
  });

  it("출근 기록을 못 읽었으면 「출근 안 함」 안내를 띄우지 않는다 — 첫 답과 다시 보낸 답이 같다", async () => {
    state.workState = "unknown";
    const first = await post(startRoute, START);
    expect(first).toMatchObject({ kind: "recorded", noClockIn: false });
    expect(await post(startRoute, START)).toEqual({ ...first, kind: "already_recorded" });
    // 웹 액션은 예전 그대로(못 읽으면 안내를 띄운다).
    tables.cleaning_sessions.length = 0;
    expect(await startMyRoom(START)).toMatchObject({ ok: true, noClockIn: true });
  });

  it("다른 방을 청소 중이면 already_active — 그 방 기록을 already_recorded 로 주지 않는다", async () => {
    state.assignments.push(assigned(ORG_A, PEOPLE.aki, "102"));
    records().push(record(11, { room_label: ROOM2, room_key: "테스트빌딩::102" }));
    expect(await post(startRoute, START)).toEqual({ kind: "refused", reason: "already_active" });
    expect(records()).toHaveLength(1);
  });

  it("이미 끝낸 방은 already_processed_today", async () => {
    records().push(record(11, { status: "completed", completed_at: at("09:50:00"), duration_seconds: 1200 }));
    expect(await post(startRoute, START)).toEqual({ kind: "refused", reason: "already_processed_today" });
  });

  // 시작 전 확인 표 — 웹 액션(`startMyRoom`)과 API 가 같은 함수(`checkMyRoomStart`)라 이유도 같다.
  const cases: [string, () => void, Row, string, string][] = [
    ["운영일이 넘어감", () => undefined, { roomLabel: ROOM, date: YESTERDAY }, "day_changed", "state_changed"],
    ["내 배정이 아님", () => undefined, { roomLabel: ROOM2, date: DAY }, "not_assigned", "state_changed"],
    ["목록에서 빠진 방", () => void (state.dayRooms = [dayRoom("102")]), START, "room_changed", "state_changed"],
    ["미룬 방", () => void (state.dayRooms = [dayRoom("101", { deferredUntil: "2026-12-19" })]), START, "room_held", "room_held"],
    ["처리 끝 방", () => void (state.dayRooms = [dayRoom("101", { resolvedHold: true })]), START, "room_resolved", "room_resolved"],
    ["배정을 못 읽음", () => void (state.assignmentsFail = true), START, "start_failed", "start_failed"],
  ];
  it.each(cases)("%s — 웹 액션과 같은 이유로 거절하고 기록하지 않는다", async (_name, arrange, input, webError, appReason) => {
    arrange();
    expect(await post(startRoute, input)).toEqual({ kind: "refused", reason: appReason });
    expect(await checkMyRoomStart(state.webSession as AppSession, input as never)).toEqual({ ok: false, error: webError });
    expect(await startMyRoom(input as never)).toEqual({ ok: false, error: webError });
    expect(records()).toEqual([]);
  });

  it("하루 목록을 못 읽으면 체크아웃 청소로 시작한다(문서 37 「4-3」 — 의도된 동작)", async () => {
    state.dayRooms = null;
    expect(await post(startRoute, START)).toMatchObject({ kind: "recorded" });
    expect(records()[0]).toMatchObject({ task_label: "checkout" });
  });

  it("웹 액션과 API 가 같은 기록을 남긴다", async () => {
    const app = await post(startRoute, START);
    const appRow = { ...records()[0] };
    tables.cleaning_sessions.length = 0;
    const web = await startMyRoom(START);
    expect(web).toEqual({ ok: true, sessionId: uuid(502), startedAt: app.startedAt, noClockIn: app.noClockIn });
    expect({ ...records()[0], id: null }).toEqual({ ...appRow, id: null });
  });
});

describe("끝내기 · 되돌리기", () => {
  it("끝내고, 다시 보내면 already_recorded 와 저장된 소요 — 웹 액션과 같은 값", async () => {
    records().push(record(11));
    expect(await post(finishRoute, { sessionId: uuid(11) })).toEqual({ kind: "recorded", sessionId: uuid(11), durationSeconds: 1800 });
    const saved = { ...records()[0] };
    expect(saved).toMatchObject({ status: "completed", duration_seconds: 1800, completed_at: at("10:00:00") });
    vi.setSystemTime(new Date(at("10:00:30")));
    expect(await post(finishRoute, { sessionId: uuid(11) })).toEqual({ kind: "already_recorded", sessionId: uuid(11), durationSeconds: 1800 });
    expect(records()[0]).toEqual(saved);
    // 웹 액션
    Object.assign(records()[0], record(11));
    vi.setSystemTime(new Date(at("10:00:00")));
    expect(await finishMyRoom({ sessionId: uuid(11) })).toEqual({ ok: true, durationSeconds: 1800 });
    expect(records()[0]).toEqual(saved);
  });

  it("다른 사람 · 다른 회사 기록은 끝내지도, already_recorded 로 알려 주지도 않는다", async () => {
    records().push(record(11, { staff_user_id: PEOPLE.cho }), record(12, { organization_id: ORG_B, staff_user_id: PEOPLE.beth }), record(13, { staff_user_id: PEOPLE.cho, status: "completed", completed_at: at("09:59:00"), duration_seconds: 60 }));
    const before = structuredClone(records());
    for (const id of [uuid(11), uuid(12), uuid(13), uuid(99)]) {
      expect(await post(finishRoute, { sessionId: id })).toEqual({ kind: "refused", reason: "active_not_found" });
      expect(await post(undoRoute, { sessionId: id })).toEqual({ kind: "refused", reason: "undo_failed" });
      expect(await post(staleCloseRoute, { sessionId: id, cleaned: true })).toEqual({ kind: "refused", reason: "active_not_found" });
    }
    expect(records()).toEqual(before);
    expect(new Set(state.userClientFor)).toEqual(new Set([ORG_A]));
  });

  it("관리자 「처리 끝」 기록은 끝낸 것으로 알려 주지 않는다", async () => {
    records().push(record(11, { status: "completed", completed_at: at("09:50:00"), duration_seconds: 0, closed_without_cleaning: true }));
    expect(await post(finishRoute, { sessionId: uuid(11) })).toEqual({ kind: "refused", reason: "active_not_found" });
  });

  it("2분 안 되돌리기 — 다시 보내면 already_recorded, 2분이 지났으면 거절", async () => {
    records().push(record(11, { status: "completed", completed_at: at("09:59:00"), duration_seconds: 1740 }));
    const undone = { kind: "recorded", sessionId: uuid(11), startedAt: at("09:30:00"), startedTimeLabel: "9:30" };
    expect(await post(undoRoute, { sessionId: uuid(11) })).toEqual(undone);
    expect(records()[0]).toMatchObject({ status: "in_progress", completed_at: null, duration_seconds: null });
    expect(await post(undoRoute, { sessionId: uuid(11) })).toEqual({ ...undone, kind: "already_recorded" });
    Object.assign(records()[0], { status: "completed", completed_at: at("09:57:00"), duration_seconds: 1620 });
    expect(await post(undoRoute, { sessionId: uuid(11) })).toEqual({ kind: "refused", reason: "undo_failed" });
    expect(await undoFinishMyRoom({ sessionId: uuid(11) })).toEqual({ ok: false, error: "undo_failed" });
    expect(records()[0]).toMatchObject({ status: "completed" });
  });

  it("본체의 첫 읽기만 실패해도 거절이 아니라 failed(쓰기 전이라 저장된 것 없음) — 웹 액션이 받는 값은 그대로", async () => {
    records().push(record(11));
    failOnce.add("cleaning_sessions");
    expect(await call(finishRoute, "aki", { sessionId: uuid(11) })).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    failOnce.add("cleaning_sessions");
    expect(await finishMyRoom({ sessionId: uuid(11) })).toEqual({ ok: false, error: "active_not_found" });
    expect(records()[0]).toMatchObject({ status: "in_progress" });

    Object.assign(records()[0], { status: "completed", completed_at: at("09:59:00"), duration_seconds: 1740 });
    failOnce.add("cleaning_sessions");
    expect(await call(undoRoute, "aki", { sessionId: uuid(11) })).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    failOnce.add("cleaning_sessions");
    expect(await undoFinishMyRoom({ sessionId: uuid(11) })).toEqual({ ok: false, error: "undo_failed" });
    expect(records()[0]).toMatchObject({ status: "completed" });

    Object.assign(records()[0], record(11, { cleaning_date: YESTERDAY }));
    failOnce.add("cleaning_sessions");
    expect(await call(staleCloseRoute, "aki", { sessionId: uuid(11), cleaned: true })).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(records()[0]).toMatchObject({ status: "in_progress" });
  });

  it("기록을 못 읽으면 「없음」이 아니라 failed", async () => {
    records().push(record(11, { status: "completed", completed_at: at("09:59:00"), duration_seconds: 1740 }));
    failRead.add("cleaning_sessions");
    expect(await call(finishRoute, "aki", { sessionId: uuid(11) })).toEqual({ status: 500, body: { ok: false, errorKey: "failed" } });
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain("secret detail");
  });
});

describe("지난 기록 닫기", () => {
  it.each([[true, "completed"], [false, "cancelled"]] as const)("cleaned=%s → %s, 다시 보내면 실제로 기록된 쪽을 already_recorded 로", async (cleaned, status) => {
    records().push(record(21, { cleaning_date: YESTERDAY, started_at: at("15:00:00", YESTERDAY) }));
    expect(await post(staleCloseRoute, { sessionId: uuid(21), cleaned })).toEqual({ kind: "recorded", sessionId: uuid(21), cleaned });
    expect(records()[0]).toMatchObject({ status, duration_seconds: 0 });
    // 반대로 다시 보내도 저장된 쪽을 준다(덮어쓰지 않는다).
    expect(await post(staleCloseRoute, { sessionId: uuid(21), cleaned: !cleaned })).toEqual({ kind: "already_recorded", sessionId: uuid(21), cleaned });
    expect(records()[0]).toMatchObject({ status });
    expect((await load()).stale).toEqual({ status: "empty" });
  });

  it("오늘 기록은 닫지 않는다 — 웹 액션과 같은 거절", async () => {
    records().push(record(11));
    expect(await post(staleCloseRoute, { sessionId: uuid(11), cleaned: true })).toEqual({ kind: "refused", reason: "close_failed" });
    expect(await closeStaleMyRoom({ sessionId: uuid(11), cleaned: true })).toEqual({ ok: false, error: "close_failed" });
    // 오늘 끝낸 기록을 「지난 기록 닫힘」으로 알려 주지 않는다.
    Object.assign(records()[0], { status: "completed", completed_at: at("09:50:00"), duration_seconds: 1200 });
    expect(await post(staleCloseRoute, { sessionId: uuid(11), cleaned: true })).toEqual({ kind: "refused", reason: "active_not_found" });
  });
});
