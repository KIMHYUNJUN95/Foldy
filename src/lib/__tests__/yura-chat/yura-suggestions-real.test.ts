/**
 * 유라 「업무 개선 제안」(Y5-6b-2) — 화면 본체(`suggestions-queries.ts`)를 대역하지 않고 가짜 DB 위에서 도구를 돌린다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, type FakeCall, resetDb } from "./yura-fake-db";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fakeClient } = await import("./yura-fake-db");
  return { getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) };
});
vi.mock("@/lib/supabase/service", async () => {
  const { fakeClient } = await import("./yura-fake-db");
  return { getSupabaseServiceClient: () => fakeClient(false) };
});
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingNames: async () => new Map() }));
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: async () => ({ timezone: "Asia/Tokyo" }), readOrgLocale: async () => ({ currencyCode: "USD", timezone: "Asia/Tokyo" }) }));

import { suggestionsLoaders } from "@/lib/ai-yura/chat/suggestions-loaders";
import { runYuraTool } from "@/lib/ai-yura/tools/registry";
import { SUGGESTIONS_COMMENTS_MAX, YURA_SUGGESTIONS_BUNDLE } from "@/lib/ai-yura/tools/suggestions-bundle";
import { getSuggestionListData } from "@/lib/suggestions-queries";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const ME = id(1);
const ANNA = id(2);
const BEN = id(3);
const DOOR = "4471#";
type Db = Record<string, unknown>;
const at = (day: string, hm = "10:00") => new Date(`${day}T${hm}:00+09:00`).toISOString();
// 이 파일의 자료 번호는 짧은 글자다.
db.strictUuids = false;
const session = (over: Record<string, unknown> = {}) => ({ capabilities: [], enabledFeatures: ["suggestions"], organization: { id: ORG, name: "" }, supportMode: null, user: { id: ME, preferredLanguage: "ko" }, ...over }) as never;
type Out = { data: Record<string, unknown> & { items: (Db & { material: Record<string, string> })[]; commentItems: (Db & { material: Record<string, string> })[] }; error?: string; ok: boolean };
const run = async (name: string, input: Db = {}, over: Record<string, unknown> = {}) =>
  (await runYuraTool(name, input, { context: null, session: session(over), surface: "mobile", today: "2026-12-24" } as never, suggestionsLoaders as never, YURA_SUGGESTIONS_BUNDLE.tools)) as unknown as Out;
const ok = async (...args: Parameters<typeof run>) => {
  const out = await run(...args);
  expect(out.ok, JSON.stringify(out)).toBe(true);
  return out;
};
const ids = (out: Out) => out.data.items.map((item) => item.id);

const S = (n: number, author: string, recipient: string, over: Db = {}): Db => ({
  body: `본문 ${n}`, category: null, completion_note: null, created_at: at(`2026-12-${String(n).padStart(2, "0")}`), created_by_user_id: author, hold_reason: null, id: id(100 + n), image_urls: [], organization_id: ORG, property_id: null, property_name: null,
  recipient_user_id: recipient, room_id: null, room_label: null, status: "submitted", title: `제안 ${n}`, updated_at: at(`2026-12-${String(n).padStart(2, "0")}`), ...over,
});
const ref = (n: number, user: string, over: Db = {}): Db => ({ created_at: at("2026-12-10", `10:${String(n).padStart(2, "0")}`), organization_id: ORG, suggestion_id: id(100 + n), user_id: user, ...over });
const comment = (n: number, suggestion: number, by: string, over: Db = {}): Db => ({ body: `댓글 ${n}`, created_at: new Date(Date.parse(at("2026-12-20")) + n * 60_000).toISOString(), created_by_user_id: by, id: id(3000 + n), image_urls: [], organization_id: ORG, suggestion_id: id(100 + suggestion), ...over });

let quiet: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  resetDb();
  quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
  const people: [string, string][] = [[ME, "Me"], [ANNA, "Anna"], [BEN, "Ben"]];
  db.tables = {
    memberships: people.map(([user]) => ({ organization_id: ORG, user_id: user })),
    profiles: people.map(([user, name]) => ({ id: user, name })),
    staff_suggestion_comments: [comment(1, 1, ANNA), comment(2, 1, ME), comment(3, 5, ANNA)],
    staff_suggestion_events: [{ actor_user_id: ANNA, created_at: at("2026-12-21"), id: id(4001), organization_id: ORG, status: "reviewing", suggestion_id: id(101) }],
    staff_suggestion_references: [ref(1, BEN), ref(4, ME), ref(6, ME, { organization_id: OTHER_ORG })],
    staff_suggestions: [
      S(1, ME, ANNA, { status: "reviewing" }), S(2, ME, BEN, { status: "completed" }),
      S(3, ANNA, ME), S(4, ANNA, BEN), S(5, ANNA, BEN),
      S(6, ANNA, BEN, { organization_id: OTHER_ORG }), S(7, ME, BEN, { organization_id: OTHER_ORG }),
    ],
  };
});
afterEach(() => {
  expect(db.writes).toEqual([]);
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  quiet.mockRestore();
});

describe("목록 = 제안함 화면", () => {
  it("보낸 · 받은 · 참조된 — 화면 본체와 같은 줄 · 순서 · 수, 남의 것과 다른 회사 것은 없다", async () => {
    const screen = await getSuggestionListData(session());
    for (const box of ["sent", "received", "referenced"] as const) expect(ids(await ok("my_suggestions", { box })), box).toEqual(screen[box].map((item) => item.id));
    expect(ids(await ok("my_suggestions"))).toEqual([id(102), id(101)]);
    expect(ids(await ok("my_suggestions", { box: "received" }))).toEqual([id(103)]);
    expect(ids(await ok("my_suggestions", { box: "referenced" }))).toEqual([id(104)]);
    const active = await ok("my_suggestions", { activeOnly: true });
    expect(active.data).toMatchObject({ counts: { received: { active: 1, all: 1 }, referenced: { active: 1, all: 1 }, sent: { active: 1, all: 2 } }, matched: 1, omitted: 0 });
    expect(active.data.items[0]).toMatchObject({ comments: 2, id: id(101), material: { author: "Me", preview: "본문 1", recipient: "Anna", title: "제안 1" }, references: 1, status: "reviewing" });
    expect(active.data).not.toHaveProperty("companyWide");
  });

  it("모두 다루는 권한은 화면처럼 회사 전체가 받은 칸에 — 그렇다고 알리고, 다른 회사 것은 없다", async () => {
    const over = { capabilities: ["suggestion.manage_any"] };
    const out = await ok("my_suggestions", { box: "received" }, over);
    expect(ids(out)).toEqual((await getSuggestionListData(session(over))).received.map((item) => item.id));
    expect(ids(out)).toEqual([id(105), id(104), id(103)]);
    expect(out.data).toMatchObject({ companyWide: true, counts: { received: { active: 3, all: 3 }, referenced: { all: 0 } } });
    expect((await ok("suggestion", { id: id(105) }, over)).data).toMatchObject({ canChangeStatus: true, myRole: "managerView" });
    expect((await ok("suggestion", { id: id(104) }, over)).data).toMatchObject({ canChangeStatus: true, myRole: "referenced" });
    expect(await run("suggestion", { id: id(106) }, over)).toEqual({ error: "not_found", ok: false });
  });

  it("빈 회사는 0 — 실패가 아니다", async () => {
    db.tables = {};
    expect((await ok("my_suggestions")).data).toMatchObject({ counts: { sent: { active: 0, all: 0 } }, items: [], matched: 0 });
  });

  it("한 번에 오는 줄 상한을 넘으면 readCapped", async () => {
    db.tables.staff_suggestions = Array.from({ length: 1005 }, (_, n) => S(1, ME, ANNA, { id: id(10_000 + n) }));
    db.tables.staff_suggestion_comments = [];
    db.tables.staff_suggestion_references = [];
    expect((await ok("my_suggestions")).data).toMatchObject({ counts: { sent: { all: 1005 } }, readCapped: true });
  });
});

describe("제안 한 건", () => {
  it("본문 · 댓글 · 상태 이력 — 비밀값은 가리고 사진 주소 · 사람 id 는 없다", async () => {
    Object.assign(db.tables.staff_suggestions![0]!, { body: `문 ${DOOR}`, category: `분류 ${DOOR}`, completion_note: `메모 ${DOOR}`, hold_reason: `사유 ${DOOR}`, image_urls: ["org-1/s/photo.jpg"], property_name: `North ${DOOR}`, room_label: `Room A ${DOOR}`, title: `제목 ${DOOR}` });
    Object.assign(db.tables.staff_suggestion_comments![0]!, { body: `댓글 ${DOOR}`, image_urls: ["org-1/s/c.jpg"] });
    db.tables.profiles!.forEach((row) => (row.name = `${String(row.name)} ${DOOR}`));
    const out = await ok("suggestion", { id: id(101) });
    expect(out.data).toMatchObject({
      commentItems: [{ at: "2026-12-20T10:01+09:00", images: 1, material: { author: "Anna [code]", body: "댓글 [code]" }, role: "recipient" }, { mine: true, role: "author" }],
      commentsOmitted: 0,
      events: [{ material: { actor: "Anna [code]" }, status: "reviewing" }],
      images: 1,
      material: { body: "문 [code]", building: "North [code]", category: "분류 [code]", completionNote: "메모 [code]", holdReason: "사유 [code]", references: "Ben [code]", room: "Room A [code]", title: "제목 [code]" },
      myRole: "author",
    });
    const text = JSON.stringify([out.data, (await ok("my_suggestions")).data]);
    for (const hidden of [DOOR, "photo.jpg", "c.jpg", ME, ANNA, BEN]) expect(text).not.toContain(hidden);
  });

  it("가린 뒤 자른다 — 화면 본체가 200자에서 먼저 자른 글을 쓰지 않는다", async () => {
    for (const pad of [157, 158, 159, 197, 198, 199]) {
      db.tables.staff_suggestions![0]!.body = `${"가".repeat(pad)}${DOOR}`;
      expect(JSON.stringify((await ok("my_suggestions")).data), String(pad)).not.toMatch(/가4/);
    }
  });

  it("목록 미리보기는 원문을 가린 글에서 — 본체의 200자 발췌를 쓰면 가린 뒤 남는 글이 빠진다", async () => {
    db.tables.staff_suggestions![0]!.body = `https://files.example.com/${"a".repeat(190)} ${"나".repeat(60)}`;
    const item = (await ok("my_suggestions")).data.items.find((row) => row.id === id(101))!;
    expect(item.material.preview).toContain("나".repeat(60));
    db.tables.staff_suggestions![0]!.body = `https://files.example.com/${"a".repeat(171)} ${DOOR} 끝`; // 200자 경계가 비밀값 가운데
    expect(JSON.stringify((await ok("my_suggestions")).data)).not.toMatch(/\b44?7?1?…?"/);
  });

  it("관계없는 것 · 다른 회사 것 · 없는 것은 not_found", async () => {
    for (const n of [5, 6, 7, 99]) expect(await run("suggestion", { id: id(100 + n) }), String(n)).toEqual({ error: "not_found", ok: false });
  });

  it("댓글이 많으면 최근 것만 — 나머지는 수로", async () => {
    db.tables.staff_suggestion_comments = Array.from({ length: SUGGESTIONS_COMMENTS_MAX + 4 }, (_, n) => comment(n, 1, ANNA));
    const out = await ok("suggestion", { id: id(101) });
    expect(out.data.commentsOmitted).toBe(4);
    expect(out.data.commentItems[0]!.material.body).toBe("댓글 4");
  });
});

/** 유라가 직접 읽는 것 — 수를 세거나(count) 줄 수를 정해(limit) 읽는다. 화면 본체는 둘 다 쓰지 않는다. */
const isCheck = (call: FakeCall) => call.head || call.ops.some(([name, , options]) => name === "limit" || (name === "select" && Boolean((options as { count?: string } | undefined)?.count)));

describe("읽기 실패는 failed — 본체가 삼켜도 「없음」 으로 답하지 않는다", () => {
  it.each(["staff_suggestions", "staff_suggestion_references", "memberships"])("%s", async (table) => {
    for (const only of [false, true]) {
      db.fail = (call) => call.table === table && !(only && isCheck(call));
      expect(await run("my_suggestions"), `목록 ${only}`).toEqual({ error: "failed", ok: false });
      expect(await run("suggestion", { id: id(101) }), `한 건 ${only}`).toEqual({ error: "failed", ok: false });
    }
  });

  it("상태 이력 · 댓글", async () => {
    for (const table of ["staff_suggestion_events", "staff_suggestion_comments"]) {
      db.fail = (call) => call.table === table;
      expect(await run("suggestion", { id: id(101) }), table).toEqual({ error: "failed", ok: false });
    }
  });

  it("댓글 수 · 참조 수를 본체가 못 읽으면 0 이 아니라 모름", async () => {
    db.fail = (call) => call.table === "staff_suggestion_comments" && !isCheck(call);
    const out = await ok("my_suggestions");
    expect(out.data.countsUnknown).toBe(true);
    expect(out.data.items.find((item) => item.id === id(101))).not.toHaveProperty("comments");
    expect(out.data.items.find((item) => item.id === id(102))).toMatchObject({ comments: 0 });
  });

  it("읽기 하나만 계속 실패해도(어느 것이든) 조용히 빠진 답은 없다", async () => {
    for (const [name, input] of [["my_suggestions", {}], ["my_suggestions", { box: "received" }], ["my_suggestions", { box: "referenced" }], ["suggestion", { id: id(101) }]] as [string, Db][]) {
      db.fail = null;
      db.calls.length = 0;
      const expected = await ok(name, input);
      const total = db.calls.length;
      for (let index = 0; index < total; index += 1) {
        db.calls.length = 0;
        db.fail = (call) => db.calls.indexOf(call) % total === index;
        const out = await run(name, input);
        if (!out.ok) expect(out.error).toBe("failed");
        else if (!out.data.countsUnknown) expect(out.data, `${name} ${index} ${JSON.stringify(db.calls[index])}`).toEqual(expected.data);
      }
    }
  });

  it("한 번만 어긋나면 다시 읽는다", async () => {
    let failed = false;
    db.fail = (call) => !failed && call.table === "staff_suggestions" && !isCheck(call) && (failed = true);
    expect(ids(await ok("my_suggestions"))).toEqual([id(102), id(101)]);
    expect(failed).toBe(true);
  });
});

it("유라가 직접 읽는 것마다 회사 조건이 있다", async () => {
  await ok("my_suggestions");
  await ok("suggestion", { id: id(101) });
  const checks = db.calls.filter(isCheck);
  expect(new Set(checks.map((call) => call.table))).toEqual(new Set(["memberships", "staff_suggestions", "staff_suggestion_references", "staff_suggestion_comments", "staff_suggestion_events"]));
  for (const call of checks) expect(call.ops.some(([name, col, value]) => name === "eq" && col === "organization_id" && value === ORG), `${call.table} ${JSON.stringify(call.ops)}`).toBe(true);
});
