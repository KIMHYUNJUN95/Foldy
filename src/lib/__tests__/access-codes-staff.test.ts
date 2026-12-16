import { beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

/**
 * 직원 화면 · 자동 안내가 옛 room_access 칸 대신 저장소(access_codes · Vault)에서 방 출입 번호를 읽는 길(E0g, 51a §10-9).
 * 방 이름 맞추기는 DB `reveal_access_codes` 의 다시 확인과 같은 규칙이어야 한다. 값은 모두 시험용 가짜.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", async () => (await import("./fixtures/building-catalog")).buildingCatalogModuleMock());

import {
  autoCodeRefResolver,
  conversationRoomCodes,
  loadCalendarRoomCodes,
  loadConversationRoomCodes,
  loadDutyRoomCodes,
  loadGuestAccessValues,
  roomMatchesLabel,
  staffRoomLabel,
  uniqueRoomForLabel,
} from "@/lib/ai/access-codes-server";

const ORG = "00000000-0000-4000-8000-000000000900";
const OTHER = "00000000-0000-4000-8000-000000000901";
const ME = "00000000-0000-4000-8000-000000000800";
const CONV = "00000000-0000-4000-8000-0000000000c1";
const B1 = "bld-1";
const B2 = "bld-2";

type Rows = Array<Record<string, unknown>>;
const code = (id: string, over: Record<string, unknown>) => ({
  id,
  organization_id: ORG,
  audience: "guest",
  building_id: B1,
  room_id: null,
  kind: "entry",
  last2: "00",
  needs_review: false,
  source_label: null,
  updated_at: null,
  ...over,
});

let vault: Record<string, string> = {};
let reveals: Array<Record<string, unknown>> = [];
let revealError: null | { code: string; message: string } = null;

function db(tables: Record<string, Rows>) {
  return createFakeSupabase(tables, {
    reveal_access_codes: (args: Record<string, unknown>) => {
      reveals.push(args);
      if (revealError) return { data: null, error: revealError };
      const ids = args.p_code_ids as string[];
      const own = new Set((tables.access_codes ?? []).filter((row) => row.organization_id === args.p_organization_id).map((row) => row.id));
      return { data: ids.filter((id) => own.has(id) && vault[id]).map((id) => ({ code_id: id, secret: vault[id] })), error: null };
    },
  }).client as never;
}

const BASE_TABLES = (): Record<string, Rows> => ({
  properties: [
    { id: "p1", organization_id: ORG, building_id: B1 },
    { id: "p2", organization_id: ORG, building_id: B2 },
    { id: "px", organization_id: OTHER, building_id: "bld-x" },
  ],
  rooms: [
    { id: "r201", organization_id: ORG, property_id: "p1", name: "201", room_label: "가부키초 201" },
    { id: "r202", organization_id: ORG, property_id: "p1", name: "202", room_label: "가부키초 202" },
    { id: "r301", organization_id: ORG, property_id: "p2", name: "301", room_label: "오쿠보 301" },
    { id: "rx", organization_id: OTHER, property_id: "px", name: "201", room_label: "남의건물 201" },
  ],
  access_codes: [
    code("c201", { room_id: "r201" }),
    code("c202", { room_id: "r202" }),
    code("c301", { building_id: B2, room_id: "r301" }),
    code("crev", { needs_review: true, source_label: "203" }),
    code("cshared", {}),
    code("cwifi", { kind: "wifi_password" }),
    code("cx", { organization_id: OTHER, building_id: "bld-x", room_id: "rx" }),
  ],
  guest_conversations: [{ id: CONV, organization_id: ORG, room_id: null }],
});

beforeEach(() => {
  vault = { c201: "2010*", c202: "2020*", c301: "3010*", crev: "2030*", cshared: "9999*", cwifi: "wifi-pass", cx: "other-org" };
  reveals = [];
  revealError = null;
});

describe("방 이름 맞추기(DB 다시 확인과 같은 규칙)", () => {
  const room = { name: "201", roomLabel: "가부키초 201" };

  it("name · room_label · room_label 마지막 토막 중 하나, 대소문자 무시", () => {
    expect(roomMatchesLabel(room, "201")).toBe(true);
    expect(roomMatchesLabel(room, " 가부키초 201 ")).toBe(true);
    expect(roomMatchesLabel({ name: "K202", roomLabel: "" }, "k202")).toBe(true);
    expect(roomMatchesLabel(room, "20")).toBe(false);
    expect(roomMatchesLabel(room, "  ")).toBe(false);
  });

  it("공백류(NBSP · 전각 공백 · 탭)는 스페이스 하나와 같다 — DB access_code_label_key 와 같게", () => {
    expect(roomMatchesLabel(room, "가부키초\u3000201")).toBe(true);
    expect(roomMatchesLabel(room, "\u00a0201\u3000")).toBe(true);
    expect(roomMatchesLabel({ name: "x", roomLabel: "가부키초\u00a0\t201" }, "가부키초 201")).toBe(true);
    expect(staffRoomLabel({ name: "x", roomLabel: "가부키초\u3000201" })).toBe("201");
  });

  it("정확히 하나일 때만 그 방", () => {
    const rooms = [room, { name: "201", roomLabel: "다른 201" }];
    expect(uniqueRoomForLabel(rooms, "201")).toBeNull();
    expect(uniqueRoomForLabel(rooms, "다른 201")).toBe(rooms[1]);
  });

  it("직원에게 보일 이름은 room_label 마지막 토막, 없으면 name", () => {
    expect(staffRoomLabel(room)).toBe("201");
    expect(staffRoomLabel({ name: "독채", roomLabel: "" })).toBe("독채");
  });
});

describe("오늘 청소 — staff_duty", () => {
  const assignments = [
    { roomKey: "k201", propertyName: "가부키초", roomLabel: "201" },
    { roomKey: "k203", propertyName: "가부키초", roomLabel: "203" },
    { roomKey: "k999", propertyName: "모르는 건물", roomLabel: "201" },
  ];
  const ids = (name: string) => (name === "가부키초" ? B1 : null);

  it("배정된 방 번호만 한 번에 꺼낸다 — 확인 필요 줄도 같은 이름이면", async () => {
    const out = await loadDutyRoomCodes(db(BASE_TABLES()), ORG, ME, assignments, ids);
    expect(Object.fromEntries(out)).toEqual({ k201: "2010*", k203: "2030*" });
    expect(reveals).toHaveLength(1);
    expect(reveals[0]).toMatchObject({ p_organization_id: ORG, p_reason: "staff_duty", p_actor: ME });
    expect(reveals[0].p_code_ids).toEqual(["c201", "crev"]);
  });

  it("배정이 없으면 읽지도 꺼내지도 않는다", async () => {
    expect((await loadDutyRoomCodes(db(BASE_TABLES()), ORG, ME, [], ids)).size).toBe(0);
    expect(reveals).toHaveLength(0);
  });

  it("DB 가 거절하면 던진다(화면은 번호 없이 뜨고 로그 — 부르는 쪽)", async () => {
    revealError = { code: "42501", message: "forbidden" };
    await expect(loadDutyRoomCodes(db(BASE_TABLES()), ORG, ME, assignments, ids)).rejects.toThrow();
  });
});

describe("모바일 캘린더 — staff_calendar", () => {
  it("이 회사 방 번호만 건물별로(공용 · 와이파이 · 다른 회사 제외), 이름 순", async () => {
    const out = await loadCalendarRoomCodes(db(BASE_TABLES()), ORG, ME, new Set([B1, B2]));
    expect(Object.fromEntries(out)).toEqual({
      [B1]: [
        { roomLabel: "201", code: "2010*" },
        { roomLabel: "202", code: "2020*" },
        { roomLabel: "203", code: "2030*" },
      ],
      [B2]: [{ roomLabel: "301", code: "3010*" }],
    });
    expect(reveals).toHaveLength(1);
    expect(reveals[0]).toMatchObject({ p_reason: "staff_calendar", p_actor: ME });
    expect(reveals[0].p_code_ids).not.toContain("cx");
    expect(reveals[0].p_code_ids).not.toContain("cshared");
  });

  it("200개씩 나눠 부른다(화면 한 번에 한 묶음)", async () => {
    const tables = BASE_TABLES();
    tables.access_codes = Array.from({ length: 450 }, (_, i) => code(`n${i}`, { needs_review: true, source_label: `R${i}` }));
    for (let i = 0; i < 450; i++) vault[`n${i}`] = `${1000 + i}*`;
    const out = await loadCalendarRoomCodes(db(tables), ORG, ME, new Set([B1, B2]));
    expect(reveals.map((call) => (call.p_code_ids as string[]).length)).toEqual([200, 200, 50]);
    expect(out.get(B1)).toHaveLength(450);
  });

  it("화면이 그리는 건물만 — 다른 건물 줄은 꺼내지 않는다", async () => {
    const out = await loadCalendarRoomCodes(db(BASE_TABLES()), ORG, ME, new Set([B2]));
    expect(Object.fromEntries(out)).toEqual({ [B2]: [{ roomLabel: "301", code: "3010*" }] });
    expect(reveals[0].p_code_ids).toEqual(["c301"]);
    expect((await loadCalendarRoomCodes(db(BASE_TABLES()), ORG, ME, new Set())).size).toBe(0);
    expect(reveals).toHaveLength(1);
  });

  it("1,000줄이 넘어도 끝까지 읽는다(저장소 줄 · 방)", async () => {
    const tables = BASE_TABLES();
    tables.rooms = Array.from({ length: 1100 }, (_, i) => ({ id: `rr${i}`, organization_id: ORG, property_id: "p1", name: `N${i}`, room_label: `가부키초 N${i}` }));
    tables.access_codes = Array.from({ length: 1100 }, (_, i) => code(`m${i}`, { room_id: `rr${i}` }));
    for (let i = 0; i < 1100; i++) vault[`m${i}`] = `${5000 + i}*`;
    const out = await loadCalendarRoomCodes(db(tables), ORG, ME, new Set([B1]));
    expect(out.get(B1)).toHaveLength(1100);
    expect(out.get(B1)).toContainEqual({ roomLabel: "N1099", code: "6099*" });
  });

  it("저장소에 방 줄이 없으면 꺼내지 않는다", async () => {
    const tables = BASE_TABLES();
    tables.access_codes = [code("cshared", {})];
    expect((await loadCalendarRoomCodes(db(tables), ORG, ME, new Set([B1, B2]))).size).toBe(0);
    expect(reveals).toHaveLength(0);
  });
});

describe("대화 방 — staff_conversation", () => {
  it("room_id 가 있으면 그 방 줄만", async () => {
    const tables = BASE_TABLES();
    tables.guest_conversations[0].room_id = "r202";
    const out = await loadConversationRoomCodes(db(tables), ORG, ME, { id: CONV, roomLabel: "201" }, B1);
    expect(out).toEqual([{ roomLabel: "202", code: "2020*" }]);
    expect(reveals[0]).toMatchObject({ p_reason: "staff_conversation", p_actor: ME, p_conversation_id: CONV, p_code_ids: ["c202"], p_building_id: B1 });
  });

  it("room_id 가 없으면 방 이름이 하나에만 맞을 때 · 같은 이름 확인 필요 줄", async () => {
    expect(await loadConversationRoomCodes(db(BASE_TABLES()), ORG, ME, { id: CONV, roomLabel: "201" }, B1)).toEqual([
      { roomLabel: "201", code: "2010*" },
    ]);
    expect(await loadConversationRoomCodes(db(BASE_TABLES()), ORG, ME, { id: CONV, roomLabel: "203" }, B1)).toEqual([
      { roomLabel: "203", code: "2030*" },
    ]);
  });

  it("느슨한 표기(K201 등)는 직원 화면에선 맞추지 않는다 — DB 다시 확인과 같게", async () => {
    expect(await loadConversationRoomCodes(db(BASE_TABLES()), ORG, ME, { id: CONV, roomLabel: "K201" }, B1)).toEqual([]);
    expect(reveals).toHaveLength(0);
  });

  it("건물을 모르면 빈 목록", async () => {
    expect(await loadConversationRoomCodes(db(BASE_TABLES()), ORG, ME, { id: CONV, roomLabel: "201" }, null)).toEqual([]);
  });

  it("conversationRoomCodes — 실패하면 빈 목록 + 로그(번호 값 없음)", async () => {
    revealError = { code: "XX000", message: "vault down" };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const out = await conversationRoomCodes(db(BASE_TABLES()), ORG, ME, { id: CONV, room_label: "201" }, "아라키초A");
    expect(out).toEqual([]);
    expect(JSON.stringify(spy.mock.calls)).not.toContain("2010*");
    spy.mockRestore();
  });
});

describe("자동 안내 참조 — 방 › 건물 공용", () => {
  const rows = [
    { id: "c201", building_id: B1, room_id: "r201", kind: "entry" as const, needs_review: false },
    { id: "cshared", building_id: B1, room_id: null, kind: "entry" as const, needs_review: false },
    { id: "crev", building_id: B1, room_id: null, kind: "entry" as const, needs_review: true },
    { id: "cwifi", building_id: B1, room_id: null, kind: "wifi_password" as const, needs_review: false },
  ];
  const rooms = [
    { id: "r201", buildingId: B1, name: "201", roomLabel: "가부키초 201" },
    { id: "r202", buildingId: B1, name: "202", roomLabel: "가부키초 202" },
    { id: "r301", buildingId: B2, name: "201", roomLabel: "오쿠보 201" },
  ];
  const resolve = autoCodeRefResolver(rows, rooms, (name) => (name === "가부키초" ? B1 : name === "오쿠보" ? B2 : null));

  it("그 방 줄이 있으면 그 줄 — 방 번호 줄이 있는 건물에선 그 방 줄이 없으면 공용 번호로 채우지 않는다", () => {
    expect(resolve("가부키초", "201")).toEqual({ entry: "c201", wifiName: null, wifiPassword: "cwifi" });
    expect(resolve("가부키초", "202")).toEqual({ entry: null, wifiName: null, wifiPassword: "cwifi" });
    expect(resolve("가부키초", "999")).toEqual({ entry: null, wifiName: null, wifiPassword: "cwifi" });
    expect(resolve("가부키초", null)).toEqual({ entry: null, wifiName: null, wifiPassword: "cwifi" });
  });

  it("방 번호 줄이 없는 건물은 건물 공용 줄(확인 필요 줄도 방 번호 줄로 친다)", () => {
    const sharedOnly = autoCodeRefResolver(
      [{ id: "cs", building_id: B1, room_id: null, kind: "entry", needs_review: false }],
      rooms,
      () => B1,
    );
    expect(sharedOnly("가부키초", "999").entry).toBe("cs");
    const withReview = autoCodeRefResolver(
      [
        { id: "cs", building_id: B1, room_id: null, kind: "entry", needs_review: false },
        { id: "cr", building_id: B1, room_id: null, kind: "entry", needs_review: true },
      ],
      rooms,
      () => B1,
    );
    expect(withReview("가부키초", "999").entry).toBeNull();
  });

  it("정확히 맞는 방이 둘이면 못 찾음 — 느슨한 맞추기로 넘어가지 않는다", () => {
    const twin = autoCodeRefResolver(
      [
        { id: "ca", building_id: B1, room_id: "ra", kind: "entry", needs_review: false },
        { id: "cb", building_id: B1, room_id: "rb", kind: "entry", needs_review: false },
      ],
      [
        { id: "ra", buildingId: B1, name: "201", roomLabel: "본관 201" },
        { id: "rb", buildingId: B1, name: "B201", roomLabel: "별관 201" },
      ],
      () => B1,
    );
    expect(twin("가부키초", "201").entry).toBeNull();
    expect(twin("가부키초", "B201").entry).toBe("cb");
  });

  it("느슨한 표기(K201)는 후보가 하나일 때만", () => {
    expect(resolve("가부키초", "K201").entry).toBe("c201");
  });

  it("다른 건물 · 모르는 건물은 줄 없음", () => {
    expect(resolve("오쿠보", "201")).toEqual({ entry: null, wifiName: null, wifiPassword: null });
    expect(resolve("모르는 건물", "201")).toEqual({ entry: null, wifiName: null, wifiPassword: null });
    expect(resolve(null, "201")).toEqual({ entry: null, wifiName: null, wifiPassword: null });
  });
});

describe("답장 채우기 — 방 연결 없는 대화는 방 이름으로(ai_fill)", () => {
  it("방 이름이 맞으면 그 방 번호 · 건물에 방 줄이 있음을 알린다", async () => {
    const values = await loadGuestAccessValues(
      db(BASE_TABLES()),
      ORG,
      { roomId: null, buildingId: B1, roomLabel: "202" },
      { actorId: ME, conversationId: CONV, includeEntry: true },
    );
    expect(values).toEqual({ entryCode: "2020*", wifiName: null, wifiPassword: "wifi-pass", buildingHasRoomEntries: true });
    expect(reveals[0]).toMatchObject({ p_reason: "ai_fill", p_actor: ME, p_conversation_id: CONV });
  });

  it("방을 못 찾으면 — 건물에 방 번호 줄이 있으니 공용 번호로 채우지 않는다(꺼내지도 않음)", async () => {
    const values = await loadGuestAccessValues(
      db(BASE_TABLES()),
      ORG,
      { roomId: null, buildingId: B1, roomLabel: "999" },
      { actorId: ME, conversationId: CONV, includeEntry: true },
    );
    expect(values.entryCode).toBeNull();
    expect(values.buildingHasRoomEntries).toBe(true);
    expect(reveals[0].p_code_ids).not.toContain("cshared");
  });

  it("방 번호 줄이 없는 건물은 건물 공용 번호", async () => {
    const tables = BASE_TABLES();
    tables.access_codes = [code("cshared", {})];
    const values = await loadGuestAccessValues(
      db(tables),
      ORG,
      { roomId: null, buildingId: B1, roomLabel: "999" },
      { actorId: ME, conversationId: CONV, includeEntry: true },
    );
    expect(values).toMatchObject({ entryCode: "9999*", buildingHasRoomEntries: false });
  });
});
