import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * PMS 0-C-2b-2 ⑩ — 자동화의 예약 데이터 관문(24시간 안에 정합이 돌았나)은 **그 회사 연결의 커서**를 본다.
 * env 를 연결로 옮기면(adopt) 옛 한 줄 커서(`beds24_sync_state`)는 더 움직이지 않아, 그대로 두면 하루 뒤 자동화가 모두 멈춘다.
 * 연결이 없는 회사는 기본 회사의 커서로 통과하지 않는다.
 */
vi.mock("server-only", () => ({}));
const state = vi.hoisted(() => ({ scope: { kind: "env" } as Record<string, unknown> }));
vi.mock("@/lib/beds24/sync-targets-server", () => ({ resolveBeds24OrganizationScope: async () => state.scope }));

import { checkReservationGate } from "@/lib/automation/data";

const NOW = new Date("2026-12-03T03:00:00Z");
const CONN = "0c2b2000-0000-4000-8000-00000000000a";
const ORG = "aaaaaaaa-0000-4000-8000-000000000001";

function client(cursors: { global: string | null; scoped: string | null }) {
  const reads: Array<{ table: string; filters: Record<string, unknown> }> = [];
  return {
    reads,
    db: {
      from(table: string) {
        const filters: Record<string, unknown> = {};
        const chain = {
          select: () => chain,
          eq: (column: string, value: unknown) => ((filters[column] = value), chain),
          maybeSingle: async () => {
            reads.push({ table, filters });
            if (table === "beds24_sync_state") return { data: { last_modified_cursor: cursors.global }, error: null };
            return { data: { bookings_modified_cursor: cursors.scoped }, error: null };
          },
        };
        return chain;
      },
    } as never,
  };
}

beforeEach(() => {
  state.scope = { kind: "env" };
});

describe("checkReservationGate — 회사 연결의 커서", () => {
  it("연결이 있으면 그 연결 커서(연결 id · 회사로 거름)", async () => {
    state.scope = {
      kind: "integration",
      credential: { organizationId: ORG, integrationId: CONN, baseUrl: "https://beds24.test", resolveToken: async () => ({ ok: true, token: "t" }) },
    };
    const { db, reads } = client({ global: "2026-11-01T00:00:00Z", scoped: "2026-12-03T02:30:00Z" });
    const gate = await checkReservationGate(db, NOW, ORG);
    expect(gate).toMatchObject({ ok: true, lastSyncAt: "2026-12-03T02:30:00Z", ageMinutes: 30 });
    expect(reads).toEqual([{ table: "beds24_integration_sync_state", filters: { integration_id: CONN, organization_id: ORG } }]);
  });

  it("기본 회사 env 면 예전 한 줄 커서", async () => {
    const { db } = client({ global: "2026-12-03T02:00:00Z", scoped: null });
    expect(await checkReservationGate(db, NOW, ORG)).toMatchObject({ ok: true, ageMinutes: 60 });
  });

  it("연결이 없으면 남의 커서로 통과하지 않는다", async () => {
    state.scope = { kind: "none", reason: "no_connection" };
    const { db, reads } = client({ global: "2026-12-03T02:00:00Z", scoped: null });
    expect(await checkReservationGate(db, NOW, ORG)).toEqual({ ok: false, lastSyncAt: null, ageMinutes: null });
    expect(reads).toEqual([]);
  });
});
