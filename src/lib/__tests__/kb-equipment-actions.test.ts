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
const state = { aiOn: true, claim: true, fetchOk: true };
const calls = {
  fetch: vi.fn(),
  fillListing: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ok: true })),
  fills: vi.fn<(...args: unknown[]) => Promise<unknown>>(async () => ({ ran: 0 })),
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
vi.mock("@/lib/ai/org-settings-server", () => ({
  overseasBlock: vi.fn(async () => null),
  isOrgAiOn: vi.fn(async () => state.aiOn),
}));
vi.mock("@/lib/ai/equipment-server", () => ({
  listingRoomIds: vi.fn(async () => [ROOM]),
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
  runEquipmentFills: (...args: unknown[]) => calls.fills(...args),
  claimListingFill: (...args: unknown[]) => calls.claim(...args),
  releaseListingFill: (...args: unknown[]) => calls.release(...args),
}));

import { addEquipmentLink, runEquipmentFill, setEquipment } from "@/actions/knowledge-equipment";

beforeEach(() => {
  service = createFakeSupabase({ equipment_fill_runs: [] }, { ai_equipment_set: () => ({ data: 1, error: null }) });
  afterCallbacks.length = 0;
  Object.assign(state, { aiOn: true, claim: true, fetchOk: true });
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
