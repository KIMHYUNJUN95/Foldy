/** 설비 체크표 액션(51a §10-18) — AI 꺼짐 · 리스팅 반복 호출 · https 없는 주소 · 설비 단위. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";

vi.mock("server-only", () => ({}));

const ORG = "11111111-1111-4111-8111-111111111111";
const BLD = "b1000000-0000-4000-8000-000000000001";
const ROOM = "d1000000-0000-4000-8000-000000000001";
const CAPS = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];

let service: ReturnType<typeof createFakeSupabase>;
const afterCallbacks: Array<() => unknown> = [];
const state = { aiOn: true, claim: true, fetchOk: true, linked: true, mismatched: false, recent: false, sync: { added: [] as string[], mismatched: [] as string[], read: true, complete: true } };
const calls = {
  fetch: vi.fn(),
  sync: vi.fn(),
  fillListing: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true })),
  fills: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ran: 0 })),
  beds24: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true, skipped: false, filled: 0 })),
  listings: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ran: 0 })),
  release: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => undefined),
  claim: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => state.claim),
  addLink: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true })),
};

vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterCallbacks.push(cb) }));
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => ({ organization: { id: ORG }, user: { id: "admin", preferredLanguage: "ko" }, capabilities: CAPS, supportMode: null })),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/actions/knowledge-reference", () => ({ addReferenceLink: (input: unknown) => calls.addLink(input) }));
const revalidate = vi.fn();
vi.mock("@/lib/room-links-write", () => ({ revalidateRoomLinks: () => revalidate() }));
vi.mock("@/lib/ai/org-settings-server", () => ({
  overseasBlock: vi.fn(async () => null),
  isOrgAiOn: vi.fn(async () => state.aiOn),
}));
vi.mock("@/lib/ai/equipment-server", () => ({
  listingRoomIds: vi.fn(async () => (state.linked ? [ROOM] : [])),
  hasLinkedListings: vi.fn(async () => state.linked),
  syncedListingLinksRecently: vi.fn(async () => state.recent),
  isListingMismatched: vi.fn(async () => state.mismatched),
  syncListingLinks: vi.fn(async (_deps: unknown, org: string) => {
    calls.sync(org);
    if (state.sync.added.length > 0) state.linked = true;
    return { ...state.sync, added: new Set(state.sync.added), mismatched: new Set(state.sync.mismatched), matched: new Set() };
  }),
  loadEquipmentGrid: vi.fn(),
  loadEquipmentContext: vi.fn(async () => ({
    kinds: [
      { key: "elevator", level: "building", custom: false, names: {} },
      { key: "washer", level: "room", custom: false, names: {} },
    ],
    buildings: [{ id: BLD, name: "A", rooms: [{ key: "r1", label: "101", roomIds: [ROOM] }] }],
  })),
  defaultEquipmentDeps: () => ({
    service: service.client,
    now: () => new Date(),
    fetchListing: async (...args: unknown[]) => {
      calls.fetch(...args);
      return state.fetchOk ? { ok: true, amenities: ["Washer"] } : { ok: false };
    },
  }),
  fillEquipmentFromListing: (...args: unknown[]) => calls.fillListing(...args),
  fillEquipmentFromListings: (...args: unknown[]) => calls.listings(...args),
  fillEquipmentFromBeds24: (...args: unknown[]) => calls.beds24(...args),
  runEquipmentFills: (...args: unknown[]) => calls.fills(...args),
  claimListingFill: (...args: unknown[]) => calls.claim(...args),
  releaseListingFill: (...args: unknown[]) => calls.release(...args),
}));

import { addEquipmentLink, createEquipmentKind, deleteEquipmentKind, runEquipmentFill, setEquipment } from "@/actions/knowledge-equipment";

beforeEach(() => {
  service = createFakeSupabase({ equipment_fill_runs: [] }, { ai_equipment_set: () => ({ data: 1, error: null }) });
  afterCallbacks.length = 0;
  Object.assign(state, { aiOn: true, claim: true, fetchOk: true, linked: true, mismatched: false, recent: false, sync: { added: [], mismatched: [], read: true, complete: true } });
  revalidate.mockClear();
  Object.values(calls).forEach((fn) => fn.mockClear());
});

describe("AI 꺼짐이면 자동 채우기를 시작하지 않는다(§10-18)", () => {
  it("다시 채우기 · 리스팅 주소는 ai_disabled — 뒤에서 도는 일도 Beds24 읽기도 없다", async () => {
    state.aiOn = false;
    expect(await runEquipmentFill()).toEqual({ ok: false, error: "ai_disabled" });
    expect(await addEquipmentLink({ url: "https://www.airbnb.com/rooms/12345678" })).toEqual({ ok: false, error: "ai_disabled" });
    expect(afterCallbacks).toHaveLength(0);
    expect(calls.fetch).not.toHaveBeenCalled();
    expect(calls.claim).not.toHaveBeenCalled();
  });

  it("켜져 있으면 다시 채우기가 뒤에서 돈다", async () => {
    expect(await runEquipmentFill()).toEqual({ ok: true });
    expect(afterCallbacks).toHaveLength(1);
  });
});

describe("등록된 리스팅에서 입력", () => {
  it("뒤에서 우리 회사의 남은 리스팅만 읽는다", async () => {
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: true });
    await afterCallbacks[0]();
    expect(calls.listings.mock.calls[0][1]).toBe(ORG);
    expect(calls.listings.mock.calls[0][2]).toMatchObject({ mode: "remaining" });
    expect(calls.fills).not.toHaveBeenCalled();
  });

  it("모르는 값은 받지 않는다", async () => {
    expect(await runEquipmentFill({ from: "all" } as never)).toEqual({ ok: false, error: "invalid" });
    expect(afterCallbacks).toHaveLength(0);
  });

  it("AI 꺼짐 · 이미 도는 중이면 시작하지 않는다", async () => {
    state.aiOn = false;
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "ai_disabled" });
    state.aiOn = true;
    service.tables.equipment_fill_runs.push({ id: "r1", organization_id: ORG, status: "running", started_at: new Date().toISOString() });
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "busy" });
    expect(afterCallbacks).toHaveLength(0);
  });
});

describe("룸 링크가 비어 있는 회사 — Beds24 에서 잇기", () => {
  const url = "https://www.airbnb.com/rooms/12345678";
  it("등록된 리스팅이 있으면 기다리게 하지 않는다", async () => {
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: true });
    expect(calls.sync).not.toHaveBeenCalled();
  });
  it("하나도 없으면 먼저 잇고, 이은 것을 채우기에 넘긴다", async () => {
    state.linked = false;
    state.sync.added = ["12345678"];
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: true });
    expect(calls.sync).toHaveBeenCalledWith(ORG);
    expect(revalidate).toHaveBeenCalled();
    await afterCallbacks[0]();
    expect((calls.listings.mock.calls[0][2] as { synced: { added: Set<string> } }).synced.added.has("12345678")).toBe(true);
  });
  it("Beds24 에도 없으면 no_listings, 못 읽으면 beds24_unavailable — 뒤에서 도는 일은 없다", async () => {
    state.linked = false;
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "no_listings" });
    state.sync.complete = false; // 일부 숙소만 읽었다 — 없다고 말하지 않는다.
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "beds24_unavailable" });
    state.sync.read = false;
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "beds24_unavailable" });
    expect(afterCallbacks).toHaveLength(0);
  });
  it("룸 링크에 없는 주소도 Beds24 가 우리 객실에 이어 두었으면 받고, 아니면 listing_not_linked", async () => {
    state.linked = false;
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "listing_not_linked" });
    expect(calls.fetch).not.toHaveBeenCalled();
    state.sync.added = ["12345678"];
    expect(await addEquipmentLink({ url })).toEqual({ ok: true, kind: "listing" });
  });
  it("방금 확인했으면 주소를 또 넣어도 Beds24 를 다시 부르지 않는다", async () => {
    Object.assign(state, { linked: false, recent: true });
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "listing_not_linked" });
    Object.assign(state, { linked: true, mismatched: true });
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "listing_mismatch" });
    expect(calls.sync).not.toHaveBeenCalled();
  });
  it("객실이 엇갈린 리스팅은 주소로도 채우지 않는다 — 풀렸으면 받는다", async () => {
    state.mismatched = true;
    state.sync.mismatched = ["12345678"];
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "listing_mismatch" });
    expect(calls.claim).not.toHaveBeenCalled();
    state.sync.mismatched = [];
    expect(await addEquipmentLink({ url })).toEqual({ ok: true, kind: "listing" });
  });
});

describe("리스팅 주소 반복 호출", () => {
  const url = "https://www.airbnb.com/rooms/12345678";

  it("자리를 잡은 뒤에만 Beds24 를 읽고, 잡은 채로 채우기에 넘긴다", async () => {
    expect(await addEquipmentLink({ url })).toEqual({ ok: true, kind: "listing" });
    expect(calls.claim).toHaveBeenCalledTimes(1);
    expect(calls.fetch).toHaveBeenCalledTimes(1);
    await afterCallbacks[0]();
    expect(calls.fillListing.mock.calls[0][2]).toBe("12345678");
    expect(calls.fillListing.mock.calls[0][3]).toEqual({ claimed: true });
  });

  it("진행 중 · 직전 실행이 있으면 busy — Beds24 를 읽지 않는다", async () => {
    state.claim = false;
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "busy" });
    expect(calls.fetch).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(0);
  });

  it("Beds24 가 못 읽으면 잡은 자리를 실패로 닫는다", async () => {
    state.fetchOk = false;
    expect(await addEquipmentLink({ url })).toEqual({ ok: false, error: "listing_unreadable" });
    expect(calls.release.mock.calls[0].slice(1)).toEqual([ORG, "12345678", "listing_unreadable"]);
    expect(afterCallbacks).toHaveLength(0);
  });
});

describe("일반 링크", () => {
  it("https 없는 「www.site.com」 도 https 로 보고 참고 자료로 넣는다", async () => {
    expect(await addEquipmentLink({ url: "www.site.com/guide" })).toEqual({ ok: true, kind: "reference" });
    expect(calls.addLink).toHaveBeenCalledWith({ url: "https://www.site.com/guide", scope: "org" });
    expect(await addEquipmentLink({ url: "  site.com  " })).toEqual({ ok: true, kind: "reference" });
    expect(calls.addLink).toHaveBeenLastCalledWith({ url: "https://site.com/", scope: "org" });
  });

  it("http:// 로 적은 주소 · 글자뿐인 입력은 받지 않는다", async () => {
    expect(await addEquipmentLink({ url: "http://site.com" })).toEqual({ ok: false, error: "invalid_url" });
    expect(await addEquipmentLink({ url: "hello" })).toEqual({ ok: false, error: "invalid_url" });
    expect(calls.addLink).not.toHaveBeenCalled();
  });
});

describe("일반 링크 — 넣어도 안 되는 때", () => {
  it("AI 가 꺼져 있으면 넣지 않고 알려 준다", async () => {
    state.aiOn = false;
    expect(await addEquipmentLink({ url: "https://site.com/guide" })).toEqual({ ok: false, error: "ai_disabled" });
    expect(calls.addLink).not.toHaveBeenCalled();
  });

  it("이미 있는 주소는 「같은 이름의 설비」가 아니라 link_exists", async () => {
    calls.addLink.mockResolvedValueOnce({ ok: false, error: "duplicate" });
    expect(await addEquipmentLink({ url: "https://site.com/guide" })).toEqual({ ok: false, error: "link_exists" });
  });
});

describe("설비 단위", () => {
  it("DB 함수에 설비 단위를 넘긴다 — 단위가 안 맞는 칸은 DB 까지 가지 않는다", async () => {
    expect(await setEquipment({ kindKey: "washer", value: "present", targets: [{ roomIds: [ROOM] }] })).toEqual({ ok: true });
    const call = service.rpcCalls.find((entry) => entry.name === "ai_equipment_set");
    expect(call?.args).toMatchObject({ p_kind_key: "washer", p_level: "room", p_room_ids: [ROOM], p_building_ids: [] });
    expect(await setEquipment({ kindKey: "washer", value: "present", targets: [{ buildingId: BLD }] })).toEqual({ ok: false, error: "invalid" });
    expect(await setEquipment({ kindKey: "elevator", value: "present", targets: [{ roomIds: [ROOM] }] })).toEqual({ ok: false, error: "invalid" });
    expect(service.rpcCalls.filter((entry) => entry.name === "ai_equipment_set")).toHaveLength(1);
  });
});

describe("기본 항목 숨기기 · 다시 표시", () => {
  const rows = () => service.tables.equipment_kinds_custom as Array<Record<string, unknown>>;
  beforeEach(() => {
    service = createFakeSupabase({ equipment_fill_runs: [], equipment_kinds_custom: [] }, {});
  });
  it("숨기면 이름 없는 줄만 남기고 값은 지우지 않는다 · 다시 표시하면 그 줄만 지운다", async () => {
    expect(await deleteEquipmentKind("bidet")).toEqual({ ok: true });
    expect(rows()).toHaveLength(1);
    expect(rows()[0]).toMatchObject({ organization_id: ORG, key: "bidet", level: "room", name: {} });
    expect(service.rpcCalls).toEqual([]);
    rows().push({ organization_id: "22222222-2222-4222-8222-222222222222", key: "bidet", level: "room", name: {} });
    expect(await createEquipmentKind({ restoreKey: "bidet" })).toEqual({ ok: true });
    expect(rows().map((row) => row.organization_id)).toEqual(["22222222-2222-4222-8222-222222222222"]);
  });
  it("모르는 키는 받지 않는다", async () => {
    expect(await deleteEquipmentKind("sauna")).toEqual({ ok: false, error: "invalid" });
    expect(await createEquipmentKind({ restoreKey: "custom_abc123" })).toEqual({ ok: false, error: "invalid" });
    expect(rows()).toEqual([]);
  });
});

describe("Beds24 설정만 있는 회사", () => {
  it("리스팅이 없어도 설정에서 채운 것이 있으면 성공", async () => {
    state.linked = false;
    calls.beds24.mockResolvedValueOnce({ ok: true, skipped: false, filled: 12 });
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: true });
    calls.beds24.mockResolvedValueOnce({ ok: false, reason: "unavailable" });
    expect(await runEquipmentFill({ from: "listings" })).toEqual({ ok: false, error: "beds24_unavailable" });
  });
});
