/**
 * 연결 주소(0-C-2a) — 숙소 번호만이 아니라 **방 번호**도 본다.
 * B 회사가 자기 숙소 번호 + Haru 의 방 번호를 실은 가짜 예약을 연결 주소로 보내면, 받지 않고(null)
 * 방 자동 생성(`syncBeds24PropertyAndRoom`)도 돌지 않는다 — 같은 방 번호가 두 회사에 생겨 옛 주소 가격 배달이 막히지 않게.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

const roomSync = vi.hoisted(() => ({ calls: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/beds24/room-sync", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/beds24/room-sync")>();
  return {
    ...actual,
    syncBeds24PropertyAndRoom: async () => {
      roomSync.calls += 1;
      throw new Error("room sync must not run in this test");
    },
  };
});

import { processBeds24WebhookBooking, resolveWebhookOrganizationId } from "@/lib/beds24/process-webhook-booking";

const ORG_HARU = "org-haru";
const ORG_B = "org-b";

type Mapping = { properties: Record<string, string[]>; rooms: Record<string, string[]> };

function fakeSupabase(mapping: Mapping) {
  const reads: string[] = [];
  const client = {
    from(table: string) {
      const filters: Record<string, unknown> = {};
      const chain = {
        select: () => chain,
        eq: (column: string, value: unknown) => {
          filters[column] = value;
          return chain;
        },
        then: (resolve: (value: { data: unknown; error: null }) => unknown) => {
          reads.push(table);
          const key = String(table === "properties" ? filters.external_property_id : filters.external_room_id);
          const orgs = (table === "properties" ? mapping.properties : mapping.rooms)[key] ?? [];
          return resolve({ data: orgs.map((organization_id) => ({ organization_id })), error: null });
        },
      };
      return chain;
    },
  };
  return { supabase: client as unknown as SupabaseClient<Database>, reads };
}

const payload = (propertyId: string, roomId: string) => ({
  id: 900001,
  propertyId,
  roomId,
  arrival: "2026-12-10",
  departure: "2026-12-12",
  firstName: "Test",
  lastName: "Guest",
});

const MAPPING: Mapping = {
  properties: { "B-PROP": [ORG_B], "HARU-PROP": [ORG_HARU] },
  rooms: { "HARU-ROOM": [ORG_HARU], "B-ROOM": [ORG_B] },
};

beforeEach(() => {
  roomSync.calls = 0;
});

describe("연결 주소 — 방 번호도 본다", () => {
  it("B 숙소 + Haru 방 번호 → null · 방 자동 생성 안 돎 · 로그는 코드만", async () => {
    const { supabase } = fakeSupabase(MAPPING);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pin = { propertyIds: ["B-PROP"] };
    expect(
      await resolveWebhookOrganizationId({ payload: payload("B-PROP", "HARU-ROOM"), organizationIdDefault: ORG_B, supabase, pinOrganization: pin }),
    ).toBeNull();
    const result = await processBeds24WebhookBooking({
      payload: payload("B-PROP", "HARU-ROOM"),
      organizationIdDefault: ORG_B,
      supabase,
      pinOrganization: pin,
    });
    expect(result.ok).toBe(false);
    expect(roomSync.calls).toBe(0);
    const logged = warn.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toContain("pinned_room_other_organization");
    expect(logged).not.toContain("HARU-ROOM");
    warn.mockRestore();
  });

  it("같은 회사 방 · 아직 어디에도 없는 방 번호는 숙소 조건이 맞으면 받는다", async () => {
    const { supabase } = fakeSupabase(MAPPING);
    const pin = { propertyIds: [] as string[] };
    expect(
      await resolveWebhookOrganizationId({ payload: payload("B-PROP", "B-ROOM"), organizationIdDefault: ORG_B, supabase, pinOrganization: pin }),
    ).toBe(ORG_B);
    expect(
      await resolveWebhookOrganizationId({ payload: payload("B-PROP", "NEW-ROOM"), organizationIdDefault: ORG_B, supabase, pinOrganization: pin }),
    ).toBe(ORG_B);
    expect(
      await resolveWebhookOrganizationId({
        payload: payload("B-NEW-PROP", "NEW-ROOM"),
        organizationIdDefault: ORG_B,
        supabase,
        pinOrganization: { propertyIds: ["B-NEW-PROP"] },
      }),
    ).toBe(ORG_B);
  });

  it("옛 주소(pin 없음)는 그대로 — 숙소 매핑이 있으면 방은 읽지도 않는다", async () => {
    const { supabase, reads } = fakeSupabase(MAPPING);
    expect(
      await resolveWebhookOrganizationId({ payload: payload("HARU-PROP", "B-ROOM"), organizationIdDefault: ORG_HARU, supabase }),
    ).toBe(ORG_HARU);
    expect(reads).toEqual(["properties"]);
    expect(
      await resolveWebhookOrganizationId({ payload: payload("B-PROP", "HARU-ROOM"), organizationIdDefault: ORG_HARU, supabase }),
    ).toBe(ORG_B);
  });
});
