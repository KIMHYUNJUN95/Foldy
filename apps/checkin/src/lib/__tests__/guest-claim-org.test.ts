import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { hashGuestToken } from "../guest/token";
import { fakeCheckinDb, type FakeDb } from "./fake-checkin-db";
import { buildingRow } from "./fixtures/buildings";

// POST /api/guest/claim — 예약 찾기와 잠금이 회사를 구분하는지(0-D ⑤ S3-3). 저장소(store)는 진짜, DB 만 가짜.
// 두 회사가 같은 건물 키 · 같은 날짜 · 같은 손님 이름을 가진다.
const state = vi.hoisted(() => ({ db: null as unknown }));

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ createCheckinServiceClient: () => state.db }));

import { POST } from "@/app/api/guest/claim/route";
import { readClaimCandidates } from "@/lib/guest/store";
import type { CheckinServiceClient } from "@/lib/supabase/service";

const NOW = new Date("2026-11-13T03:00:00Z");
let db: FakeDb;
let ipCounter = 0;

function claim(body: Record<string, unknown>, ip = `203.0.113.${++ipCounter}`) {
  return POST(
    new Request("https://checkin.example/api/guest/claim", {
      method: "POST",
      headers: { "x-forwarded-for": ip },
      body: JSON.stringify({ lastName: "Tanaka", firstName: "Yuki", checkInDate: "2026-11-13", ...body }),
    }),
  );
}

const stay = (id: string, org: string) => ({ id, organization_id: org, property_key: "tower", check_in_date: "2026-11-13", status: "pre_registered" });
const reservation = (id: string, org: string, phone: string) => ({ id, organization_id: org, guest_name: "Yuki Tanaka", api_reference: null, phone, mobile: null, guest_phone: null, guestPhone: null });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.stubEnv("CHECKIN_HASH_SECRET", "test-secret");
  db = fakeCheckinDb({
    buildings: [
      buildingRow("org-1", "tower", { guest_link_id: "aaaa000001" }),
      buildingRow("org-2", "tower", { guest_link_id: "bbbb000002" }),
      buildingRow("org-1", "off", { guest_link_id: "dddd000004", checkin_enabled: false }),
    ],
    buildings_retired_guest_links: [{ guest_link_id: "ffff000006", organization_id: "org-1", building_id: null }],
    stays: [stay("stay-1", "org-1"), stay("stay-2", "org-2")],
    stay_rooms: [
      { stay_id: "stay-1", organization_id: "org-1", reservation_id: "r-1" },
      { stay_id: "stay-2", organization_id: "org-2", reservation_id: "r-2" },
    ],
    reservations: [reservation("r-1", "org-1", "+81-90-0000-1111"), reservation("r-2", "org-2", "+81-90-0000-2222")],
  });
  state.db = db;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

describe("예약 찾기 — 회사 기준", () => {
  it("후보는 그 회사의 숙박만", async () => {
    const one = await readClaimCandidates(db as unknown as CheckinServiceClient, "org-1", "tower", "2026-11-13");
    expect(one.map((candidate) => candidate.stayId)).toEqual(["stay-1"]);
    expect(one[0].rows.map((row) => row.phone)).toEqual(["+81-90-0000-1111"]);
    expect(await readClaimCandidates(db as unknown as CheckinServiceClient, "org-empty", "tower", "2026-11-13")).toEqual([]);
  });

  it("회사 1 주소로는 회사 1 예약만 찾고, 회사 2 손님의 전화 뒷자리로는 못 찾는다", async () => {
    const own = await claim({ link: "aaaa000001", phoneLast4: "1111" });
    expect(own.status).toBe(200);
    const token = (await own.json()).token as string;
    expect(db.tables.stay_tokens).toEqual([{ token_hash: hashGuestToken(token), organization_id: "org-1", stay_id: "stay-1" }]);

    expect((await claim({ link: "aaaa000001", phoneLast4: "2222" })).status).toBe(404);
    expect(db.tables.stay_tokens).toHaveLength(1);
  });

  it("회사 2 주소로는 회사 2 예약을 찾는다", async () => {
    expect((await claim({ link: "bbbb000002", phoneLast4: "2222" })).status).toBe(200);
    expect(db.tables.stay_tokens).toMatchObject([{ organization_id: "org-2", stay_id: "stay-2" }]);
  });

  it("한 회사에서 잠겨도 같은 건물 키 · 이름의 다른 회사는 잠기지 않는다", async () => {
    for (let i = 0; i < 5; i++) await claim({ link: "aaaa000001", phoneLast4: String(3000 + i) });
    expect((await claim({ link: "aaaa000001", phoneLast4: "1111" })).status).toBe(429);
    expect((await claim({ link: "bbbb000002", phoneLast4: "2222" })).status).toBe(200);
  });

  it("옛 화면이 보내는 `building` 칸도 링크 id 로 받는다", async () => {
    expect((await claim({ building: "aaaa000001", phoneLast4: "1111" })).status).toBe(200);
  });

  it("없는 주소 · 버린 주소 · 꺼진 건물은 모두 같은 400 — 숙박을 읽지 않는다", async () => {
    db.hooks.selectError = (table) => (table === "stays" ? { code: "XX000", message: "should not read" } : null);
    for (const link of ["zzzz999999", "ffff000006", "dddd000004", "Tower", ""]) {
      const response = await claim({ link, phoneLast4: "1111" });
      expect(response.status, link).toBe(400);
      expect(await response.json()).toMatchObject({ ok: false, error: "invalid" });
    }
    expect(await (await claim({ phoneLast4: "1111" })).json()).toMatchObject({ ok: false, error: "invalid" });
  });

  it("없는 주소로 계속 넣으면 그 IP 는 없는 · 닫힌 주소에서 막힌다 — 열린 주소의 예약 찾기는 그대로", async () => {
    const ip = "198.51.100.77";
    let last = 400;
    for (let i = 0; i < 40 && last === 400; i++) last = (await claim({ link: `zzzz${String(i).padStart(6, "0")}`, phoneLast4: "1111" }, ip)).status;
    expect(last).toBe(429);
    expect((await claim({ link: "ffff000006", phoneLast4: "1111" }, ip)).status).toBe(429);
    expect((await claim({ link: "aaaa000001", phoneLast4: "1111" }, ip)).status).toBe(200);
  });

  it("경고 로그에는 회사 id 와 건물 키만", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    for (let i = 0; i < 30; i++) {
      await claim({ link: "aaaa000001", lastName: `Name${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`, phoneLast4: "0000" });
    }
    expect(warn).toHaveBeenCalled();
    expect(JSON.stringify(warn.mock.calls)).not.toMatch(/tanaka|yuki|aaaa000001|203\.0\.113/i);
    warn.mockRestore();
  });
});
