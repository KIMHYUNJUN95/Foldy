import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lookupGuestLink, readGuestLink } from "../buildings/link";
import { LINK_MISS_MAX, LINK_MISS_WINDOW_MS } from "../guest/limits";
import type { CheckinServiceClient } from "../supabase/service";
import { fakeCheckinDb } from "./fake-checkin-db";
import { buildingRow } from "./fixtures/buildings";

vi.mock("server-only", () => ({}));

// 손님 주소 `/p/<링크 id>` → 회사 + 건물(0-D ⑤ S3-3). 건물은 가짜(어느 회사 것도 아님).
const SECRET = "test-secret";
const NOW = new Date("2026-12-21T03:00:00Z");
const asDb = (db: unknown) => db as CheckinServiceClient;

function seed() {
  return fakeCheckinDb({
    buildings: [
      buildingRow("org-1", "tower", { guest_link_id: "aaaa000001", name_en: "Tower" }),
      // 다른 회사가 같은 건물 키를 쓴다 — 링크 id 만 다르다.
      buildingRow("org-2", "tower", { guest_link_id: "bbbb000002", name_en: "Harbor" }),
      buildingRow("org-1", "old", { guest_link_id: "cccc000003", status: "archived" }),
      buildingRow("org-1", "off", { guest_link_id: "dddd000004", checkin_enabled: false }),
      buildingRow("org-1", "excluded", { guest_link_id: "eeee000005", operational_excluded: true }),
    ],
    buildings_retired_guest_links: [{ guest_link_id: "ffff000006", organization_id: "org-1", building_id: "org-1-tower" }],
  });
}

describe("손님 링크 id → 건물", () => {
  it("링크 id 하나가 회사와 건물을 정한다 — 같은 건물 키를 쓰는 다른 회사와 섞이지 않는다", async () => {
    const db = asDb(seed());
    const one = await readGuestLink(db, "aaaa000001");
    const two = await readGuestLink(db, "bbbb000002");
    expect(one).toMatchObject({ kind: "open", building: { organizationId: "org-1", key: "tower", nameEn: "Tower" } });
    expect(two).toMatchObject({ kind: "open", building: { organizationId: "org-2", key: "tower", nameEn: "Harbor" } });
  });

  it("보관한 건물 · 셀프 체크인을 끈 건물 · 현장 운영에서 뺀 건물은 닫힌 링크", async () => {
    const db = asDb(seed());
    for (const id of ["cccc000003", "dddd000004", "eeee000005"]) expect(await readGuestLink(db, id), id).toEqual({ kind: "closed" });
  });

  it("다시 만들어 버린 옛 id 는 닫힌 링크 — 어느 회사 · 건물이었는지 내보내지 않는다", async () => {
    const result = await readGuestLink(asDb(seed()), "ffff000006");
    expect(result).toEqual({ kind: "closed" });
    expect(JSON.stringify(result)).not.toMatch(/org-1|tower/);
  });

  it("없는 id 는 unknown, 모양이 틀린 id 는 DB 를 읽지 않고 unknown", async () => {
    const db = seed();
    expect(await readGuestLink(asDb(db), "zzzz999999")).toEqual({ kind: "unknown" });
    db.hooks.selectError = () => ({ code: "XX000", message: "should not read" });
    for (const id of ["", "ab", "Tower", "a b", "../etc", "%", "a".repeat(41), "-abc"]) {
      expect(await readGuestLink(asDb(db), id), id).toEqual({ kind: "unknown" });
    }
  });

  it("읽기에 실패하면 던진다(닫힌 쪽으로)", async () => {
    const db = seed();
    db.hooks.selectError = (table) => (table === "buildings" ? { code: "XX000", message: "down" } : null);
    await expect(readGuestLink(asDb(db), "aaaa000001")).rejects.toThrow("buildings 읽기 실패");
  });
});

describe("주소 찾기 횟수 제한 — IP 마다, 없는 주소만 센다", () => {
  const lookup = (db: unknown, id: string, ip = "203.0.113.7") => lookupGuestLink(asDb(db), id, ip, SECRET, new Date());

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("맞는 주소는 몇 번 열어도 기록이 남지 않는다", async () => {
    const db = seed();
    for (let i = 0; i < LINK_MISS_MAX + 5; i++) expect((await lookup(db, "aaaa000001")).kind).toBe("open");
    expect(db.tables.claim_attempts ?? []).toHaveLength(0);
  });

  it("없는 주소를 상한만큼 열면 그 IP 는 없는 · 닫힌 주소를 더 확인하지 못한다 — 열린 주소는 그대로 열린다", async () => {
    const db = seed();
    for (let i = 0; i < LINK_MISS_MAX; i++) expect((await lookup(db, `zzzz${String(i).padStart(6, "0")}`)).kind).toBe("unknown");
    expect(await lookup(db, "zzzz999999")).toEqual({ kind: "limited" });
    expect(await lookup(db, "ffff000006")).toEqual({ kind: "limited" });
    expect(await lookup(db, "dddd000004")).toEqual({ kind: "limited" });
    // 같은 와이파이를 쓰는 다른 손님의 맞는 주소는 막지 않는다.
    expect((await lookup(db, "aaaa000001")).kind).toBe("open");
    // 막힌 동안의 요청은 기록을 늘리지 않는다.
    expect(db.tables.claim_attempts).toHaveLength(LINK_MISS_MAX);
  });

  it("닫힌 링크(버린 id · 보관 · 꺼진 건물)는 세지 않는다 — 옛 QR 을 찍은 손님들이 같은 IP 를 막지 않게", async () => {
    const db = seed();
    for (let i = 0; i < LINK_MISS_MAX + 5; i++) {
      expect((await lookup(db, "ffff000006")).kind).toBe("closed");
      expect((await lookup(db, "dddd000004")).kind).toBe("closed");
    }
    expect(db.tables.claim_attempts ?? []).toHaveLength(0);
    expect((await lookup(db, "zzzz999999")).kind).toBe("unknown");
  });

  it("창이 지나면 다시 열린다", async () => {
    const db = seed();
    for (let i = 0; i < LINK_MISS_MAX; i++) await lookup(db, `zzzz${String(i).padStart(6, "0")}`);
    vi.setSystemTime(new Date(NOW.getTime() + LINK_MISS_WINDOW_MS - 1000));
    expect((await lookup(db, "ffff000006")).kind).toBe("limited");
    vi.setSystemTime(new Date(NOW.getTime() + LINK_MISS_WINDOW_MS + 1000));
    expect((await lookup(db, "ffff000006")).kind).toBe("closed");
  });

  it("기록에 IP 원문 · 링크 id 가 없고 IP 분당 횟수 칸을 쓰지 않는다", async () => {
    const db = seed();
    await lookup(db, "zzzz999999");
    const rows = db.tables.claim_attempts as { key_hash: string; ip_hash: string }[];
    expect(JSON.stringify(rows)).not.toMatch(/203\.0\.113\.7|zzzz999999/);
    expect(rows[0].ip_hash).toBe("-");
  });

  it("한꺼번에 보내도 판정까지 가는 것은 상한 이하", async () => {
    const db = seed();
    const results = await Promise.all(Array.from({ length: LINK_MISS_MAX * 3 }, (_, i) => lookup(db, `zzzz${String(i).padStart(6, "0")}`)));
    expect(results.filter((result) => result.kind !== "limited").length).toBeLessThanOrEqual(LINK_MISS_MAX);
  });

  it("기록을 못 남기면 찾지 않는다", async () => {
    const db = seed();
    db.hooks.insertError = (table) => (table === "claim_attempts" ? { code: "XX", message: "down" } : null);
    await expect(lookup(db, "aaaa000001")).rejects.toThrow("claim_attempts 쓰기 실패");
  });
});
