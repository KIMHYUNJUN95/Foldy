import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fakeCheckinDb, type FakeDb } from "./fake-checkin-db";
import { buildingRow } from "./fixtures/buildings";

// 체크인 완료 — 출입 번호 규칙(방 이름 · 열쇠 보관함 · 번호 표를 잇는 이름)을 그 회사의 건물 줄에서 읽는다. DB 는 가짜, 번호는 지어낸 값.
const state = vi.hoisted(() => ({ db: null as unknown, stay: null as Record<string, unknown> | null }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ createCheckinServiceClient: () => state.db }));
vi.mock("@/lib/device/auth", () => ({
  authenticateDevice: async () => ({ device: { id: "dev-1", organization_id: "org-2", property_key: "kabukicho", name: "로비" } }),
}));
vi.mock("@/lib/kiosk/store", () => ({
  openKioskStayForComplete: async () => ({ stay: state.stay, proof: { found_by: "code" } }),
}));

import { POST } from "@/app/api/kiosk/complete/route";
import { clearBuildingCache } from "@/lib/buildings/load";

const SESSION = "6f1d2c3b-4a5e-4f60-8a7b-9c0d1e2f3a4b";
const STAY = "22222222-2222-4222-8222-222222222222";
const GUEST = "33333333-3333-4333-8333-333333333333";
const ORG = "org-2";

const infoRow = (organizationId: string, canonicalName: string, tag: string) => ({
  organization_id: organizationId,
  canonical_name: canonicalName,
  address_ko: null,
  address_ja: null,
  address_en: `${tag} address`,
  shared_access: [
    { labelKey: "doorPassword", code: `${tag}-door` },
    { labelKey: "keyBox", code: `${tag}-box` },
  ],
  room_access: [
    { roomLabel: "202", code: `${tag}-202` },
    { roomLabel: "Penthouse", code: `${tag}-pent` },
  ],
});

let db: FakeDb;

function setup(buildings: Record<string, unknown>[]) {
  state.stay = {
    id: STAY,
    organizationId: ORG,
    propertyKey: "kabukicho",
    status: "pending",
    consented: true,
    partySize: 1,
    checkInDate: "2026-11-06",
    checkOutDate: "2026-11-08",
    guests: [{ id: GUEST, name_roman: "Guest", missing: [], hasFaceVideo: true, no_passport_reason: null, is_representative: true }],
  };
  db = fakeCheckinDb({
    guests: [{ id: GUEST, organization_id: ORG, stay_id: STAY, mrz_valid: true }],
    stay_rooms: [{ organization_id: ORG, stay_id: STAY, reservation_id: "r1", room_label: "K202" }],
    reservations: [{ id: "r1", organization_id: ORG, status: "confirmed", room_label: "K202" }],
    stays: [{ id: STAY, organization_id: ORG, status: "pending" }],
    sessions: [{ id: SESSION, organization_id: ORG }],
    buildings,
    // 같은 기준 이름을 다른 회사(org-1)도 쓴다 — 섞이면 안 된다.
    property_operation_infos: [infoRow("org-1", "Harbor House", "other"), infoRow(ORG, "Harbor House", "mine")],
  });
  state.db = db;
}
const complete = () => POST(new Request("https://x/api/kiosk/complete", { method: "POST", body: JSON.stringify({ session_id: SESSION }) }));

beforeEach(() => {
  clearBuildingCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("체크인 완료 — 건물 줄에서 읽는 출입 번호 규칙", () => {
  it("그 회사 건물 줄의 기준 이름 · 방 이름 규칙으로 번호를 찾고, 열쇠 보관함은 켠 건물만", async () => {
    setup([
      buildingRow("org-1", "kabukicho", { canonical_name: "Harbor House", guest_keybox_visible: true, whole_unit: true }),
      buildingRow(ORG, "kabukicho", { canonical_name: "Harbor House" }),
    ]);
    const body = await (await complete()).json();
    expect(body).toMatchObject({ ok: true, already: false, rooms: [{ label: "202", code: "mine-202", unit_name: false }] });
    expect(body.shared.map((code: { code: string }) => code.code)).toEqual(["mine-door"]);
    expect(JSON.stringify(body)).not.toContain("other-");
  });

  it("열쇠 보관함을 켠 건물 · 방 번호 예외 표", async () => {
    setup([buildingRow(ORG, "kabukicho", { canonical_name: "Harbor House", guest_keybox_visible: true, room_label_aliases: { K202: "Penthouse" } })]);
    const body = await (await complete()).json();
    expect(body.rooms).toEqual([{ label: "Penthouse", code: "mine-pent", unit_name: false }]);
    expect(body.shared.map((code: { code: string }) => code.code)).toEqual(["mine-door", "mine-box"]);
  });

  it("열쇠 보관함을 끄면 다음 완료부터 바로 닫힌다 — 캐시를 쓰지 않는다", async () => {
    setup([buildingRow(ORG, "kabukicho", { canonical_name: "Harbor House", guest_keybox_visible: true })]);
    expect((await (await complete()).json()).shared).toHaveLength(2);
    setup([buildingRow(ORG, "kabukicho", { canonical_name: "Harbor House", guest_keybox_visible: false })]);
    expect((await (await complete()).json()).shared.map((code: { code: string }) => code.code)).toEqual(["mine-door"]);
  });

  it("건물 줄이 없는 회사 — 체크인은 끝나고 번호는 하나도 나가지 않는다", async () => {
    setup([buildingRow("org-1", "kabukicho", { canonical_name: "Harbor House", guest_keybox_visible: true })]);
    const body = await (await complete()).json();
    expect(body).toMatchObject({ ok: true, already: false, rooms: [{ label: "202", code: null, unit_name: false }], shared: [] });
    expect(JSON.stringify(body)).not.toMatch(/mine-|other-/);
    expect(db.tables.stays[0].status).toBe("checked_in");
  });

  it("건물 읽기에 실패하면 500 — 체크인 상태를 바꾸지 않는다", async () => {
    setup([buildingRow(ORG, "kabukicho", { canonical_name: "Harbor House" })]);
    db.hooks.selectError = (table) => (table === "buildings" ? { code: "XX000", message: "down" } : null);
    const response = await complete();
    expect(response.status).toBe(500);
    expect(await response.json()).toMatchObject({ ok: false, error: "server_error" });
    expect(db.tables.stays[0].status).toBe("pending");
  });
});
