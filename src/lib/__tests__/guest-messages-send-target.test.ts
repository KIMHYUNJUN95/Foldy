import { afterEach, describe, expect, it, vi } from "vitest";

import { currentBeds24Credential } from "@/lib/beds24/credential-context";
import type { OutboundItem } from "@/lib/guest-messages/types";

/**
 * 0-C-2b-1 — 손님 메시지 발송 어댑터가 회사의 연결을 고른다(`decideGuestMessagesConnection` · 대체 스위치).
 *  - env(기본 회사 · 연결 줄 없음) → 지금 그대로(범위 밖).
 *  - 연결 → 그 연결 범위 안에서 그 연결 토큰 · 주소로.
 *  - 없음 → Beds24 를 부르지 않고 pre_send(guest-messages:no-connection).
 * 대상은 한 어댑터에서 한 번만 읽는다.
 */

vi.mock("server-only", () => ({}));

const ORG = "bbbbbbbb-0000-4000-8000-000000000002";
const CONN = "0c2b1000-0000-4000-8000-00000000000b";

const state = vi.hoisted(() => ({
  target: { kind: "env" } as unknown,
  resolveCount: 0,
  fetches: [] as Array<{ url: string; token: string | null; credential: string | null }>,
}));

vi.mock("@/lib/beds24/sync-targets-server", () => ({
  resolveGuestMessagesSendTarget: vi.fn(async () => {
    state.resolveCount += 1;
    if (state.target instanceof Error) throw state.target;
    return state.target;
  }),
}));
vi.mock("@/lib/beds24/sync-control", () => ({ isBeds24SyncPaused: () => false }));
vi.mock("@/lib/beds24/sync-locks", () => ({
  getBeds24Cooldown: async () => ({ active: false, remainingSec: 0 }),
  activateBeds24Cooldown: async () => undefined,
}));
vi.mock("@/lib/guest-messages/store", () => ({ recordChannelCredit: async () => undefined }));
vi.mock("@/lib/beds24/credit-ledger", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/beds24/credit-ledger")>()),
  createBeds24LedgerFetch: () => async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    state.fetches.push({ url, token: headers.token ?? null, credential: currentBeds24Credential()?.integrationId ?? null });
    return new Response(JSON.stringify([{ success: true, new: { id: 777 } }]), { status: 200 });
  },
}));
vi.mock("@/lib/beds24/access-token", () => ({
  resolveBeds24AccessToken: async () => {
    const credential = currentBeds24Credential();
    if (credential) return credential.resolveToken();
    return { ok: true, token: "env-token" };
  },
  invalidateBeds24AccessToken: () => undefined,
}));

import { createServerBeds24GuestMessageAdapter } from "@/lib/guest-messages/adapter-server";

const item = {
  outboxId: "o1",
  providerBookingId: "123",
  channel: "airbnb",
  body: "hello",
  attachments: [],
} as unknown as OutboundItem;

afterEach(() => {
  vi.unstubAllEnvs();
  state.fetches = [];
  state.resolveCount = 0;
});

describe("createServerBeds24GuestMessageAdapter — 회사 연결 고르기", () => {
  it("env 대상 → 범위 밖 · env 토큰 · env 주소", async () => {
    vi.stubEnv("BEDS24_API_BASE_URL", "https://env.beds24.test/v2");
    vi.stubEnv("BEDS24_API_TOKEN", "env-token");
    state.target = { kind: "env" };
    const adapter = createServerBeds24GuestMessageAdapter({} as never, ORG);
    await adapter.send([item]);
    expect(state.fetches).toEqual([{ url: "https://env.beds24.test/v2/bookings/messages", token: "env-token", credential: null }]);
  });

  it("연결 대상 → 그 연결 범위 안 · 연결 토큰 · 연결 주소 · 대상은 한 번만 읽음", async () => {
    state.target = {
      kind: "integration",
      credential: {
        organizationId: ORG,
        integrationId: CONN,
        baseUrl: "https://conn.beds24.test/v2/",
        resolveToken: async () => ({ ok: true, token: "conn-token" }),
      },
    };
    const adapter = createServerBeds24GuestMessageAdapter({} as never, ORG);
    await adapter.send([item]);
    await adapter.markRead(["9"]);
    expect(state.fetches.map((f) => [f.url, f.token, f.credential])).toEqual([
      ["https://conn.beds24.test/v2/bookings/messages", "conn-token", CONN],
      ["https://conn.beds24.test/v2/bookings/messages", "conn-token", CONN],
    ]);
    expect(state.resolveCount).toBe(1);
    expect(currentBeds24Credential()).toBeUndefined();
  });

  it("연결 없음 → Beds24 를 부르지 않고 pre_send 오류 코드", async () => {
    state.target = { kind: "none", reason: "no_guest_messages_connection" };
    const adapter = createServerBeds24GuestMessageAdapter({} as never, ORG);
    const outcome = await adapter.send([item]);
    expect(state.fetches).toEqual([]);
    expect(JSON.stringify(outcome)).toContain("guest-messages:no-connection");
  });

  it("대상 읽기 실패 → 던지지 않고 다시 보낼 수 있는 pre_send · 실패는 기억하지 않아 다음 호출에서 다시 읽음", async () => {
    state.target = new Error("db down");
    const adapter = createServerBeds24GuestMessageAdapter({} as never, ORG);
    const outcome = await adapter.send([item]);
    expect(outcome).toMatchObject({ kind: "failed", phase: "pre_send", errorCode: "guest-messages:target-lookup-failed" });
    const read = await adapter.markRead(["9"]);
    expect(read).toMatchObject({ kind: "failed", errorCode: "guest-messages:target-lookup-failed" });
    expect(state.fetches).toEqual([]);
    expect(state.resolveCount).toBe(2);

    state.target = { kind: "none", reason: "no_guest_messages_connection" };
    await adapter.send([item]);
    expect(state.resolveCount).toBe(3);
  });
});
