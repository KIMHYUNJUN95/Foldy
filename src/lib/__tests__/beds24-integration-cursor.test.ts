import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

import { withBeds24Credential } from "@/lib/beds24/credential-context";
import { readBeds24ModifiedCursor, writeBeds24ModifiedCursor } from "@/lib/beds24/reservations-backfill";
import type { Database } from "@/types/database";

/** 0-C-2b-1 — 예약 증분 커서: 범위 밖 = 옛 한 줄(beds24_sync_state), 범위 안 = 그 연결 줄(beds24_integration_sync_state). */

const INTEGRATION = "0c2b1000-0000-4000-8000-000000000001";
const ORG = "aaaaaaaa-0000-4000-8000-000000000001";

function fake(rows: Record<string, Record<string, unknown> | null>) {
  const calls: Array<{ table: string; op: string; value?: unknown; filters: Array<[string, unknown]> }> = [];
  const client = {
    from(table: string) {
      const filters: Array<[string, unknown]> = [];
      const chain = {
        select: () => chain,
        eq: (col: string, v: unknown) => {
          filters.push([col, v]);
          return chain;
        },
        maybeSingle: async () => {
          calls.push({ table, op: "select", filters });
          return { data: rows[table] ?? null, error: null };
        },
        update: (value: unknown) => {
          const u = {
            eq: async (col: string, v: unknown) => {
              calls.push({ table, op: "update", value, filters: [[col, v]] });
              return { error: null };
            },
          };
          return u;
        },
        upsert: async (value: unknown) => {
          calls.push({ table, op: "upsert", value, filters });
          return { error: null };
        },
      };
      return chain;
    },
  } as unknown as SupabaseClient<Database>;
  return { client, calls };
}

const cred = {
  organizationId: ORG,
  integrationId: INTEGRATION,
  baseUrl: "https://beds24.test/v2",
  resolveToken: async () => ({ ok: true as const, token: "t" }),
};

describe("예약 커서", () => {
  it("범위 밖: beds24_sync_state id=true 그대로", async () => {
    const { client, calls } = fake({ beds24_sync_state: { last_modified_cursor: "2026-12-01T00:00:00Z" } });
    expect(await readBeds24ModifiedCursor(client)).toBe("2026-12-01T00:00:00Z");
    await writeBeds24ModifiedCursor(client, "2026-12-02T00:00:00Z", true);
    expect(calls.map((c) => [c.table, c.op])).toEqual([
      ["beds24_sync_state", "select"],
      ["beds24_sync_state", "update"],
    ]);
    expect(calls[1].filters).toEqual([["id", true]]);
  });

  it("범위 안: 그 연결 줄(연결 id + 회사)만 읽고 upsert", async () => {
    const { client, calls } = fake({ beds24_integration_sync_state: { bookings_modified_cursor: "2026-11-30T00:00:00Z" } });
    await withBeds24Credential(cred, async () => {
      expect(await readBeds24ModifiedCursor(client)).toBe("2026-11-30T00:00:00Z");
      await writeBeds24ModifiedCursor(client, "2026-12-02T00:00:00Z", false);
    });
    expect(calls[0]).toMatchObject({
      table: "beds24_integration_sync_state",
      op: "select",
      filters: [
        ["integration_id", INTEGRATION],
        ["organization_id", ORG],
      ],
    });
    expect(calls[1]).toMatchObject({ table: "beds24_integration_sync_state", op: "upsert" });
    expect(calls[1].value).toMatchObject({
      integration_id: INTEGRATION,
      organization_id: ORG,
      bookings_modified_cursor: "2026-12-02T00:00:00Z",
    });
    expect(calls[1].value).not.toHaveProperty("last_full_sweep_at");
    expect(calls.some((c) => c.table === "beds24_sync_state")).toBe(false);
  });
});
