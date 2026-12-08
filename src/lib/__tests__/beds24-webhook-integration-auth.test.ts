import { describe, expect, it, vi } from "vitest";

/**
 * 연결 주소 웹훅 인증(PMS 0-C-2a, K2) — 주소의 연결 id + 그 회사의 `beds24.webhook_secret`(Vault) 둘 다 맞아야 받는다.
 * 실패는 모두 같은 결과(어느 단계에서 떨어졌는지 밖에서 모름). 회사는 연결 줄에서만.
 */
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => null }));
vi.mock("@/lib/org-secrets", () => ({ readOrgSecret: async () => null }));

import {
  authorizeBeds24IntegrationWebhook,
  beds24IntegrationWebhookProvidedSecret,
  type IntegrationWebhookAuthDeps,
} from "@/lib/beds24/webhook-integration-auth";

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001";
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002";
const ID_A = "c0ffee00-0000-4000-8000-00000000000a";
const ID_B = "c0ffee00-0000-4000-8000-00000000000b";
const ID_OFF = "c0ffee00-0000-4000-8000-0000000000ff";
const SECRET_A = "secret-a-0123456789abcdefghijklmnopqrstuv";
const SECRET_B = "secret-b-0123456789abcdefghijklmnopqrstuv";

function deps(): IntegrationWebhookAuthDeps & { loads: string[]; reads: string[] } {
  const rows: Record<string, { organizationId: string; status: string; propertyIds: string[] }> = {
    [ID_A]: { organizationId: ORG_A, status: "connected", propertyIds: ["101", "102"] },
    [ID_B]: { organizationId: ORG_B, status: "needs_reconnect", propertyIds: [] },
    [ID_OFF]: { organizationId: ORG_A, status: "disconnected", propertyIds: [] },
  };
  const secrets: Record<string, string> = { [ORG_A]: SECRET_A, [ORG_B]: SECRET_B };
  const d = {
    loads: [] as string[],
    reads: [] as string[],
    async loadIntegration(id: string) {
      d.loads.push(id);
      return rows[id] ?? null;
    },
    async readWebhookSecret(organizationId: string) {
      d.reads.push(organizationId);
      return secrets[organizationId] ?? null;
    },
  };
  return d;
}

describe("authorizeBeds24IntegrationWebhook", () => {
  it("맞는 연결 id + 그 회사 비밀 → 통과 · 회사는 연결 줄의 회사", async () => {
    const d = deps();
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: SECRET_A }, d)).toEqual({
      ok: true,
      organizationId: ORG_A,
      integrationId: ID_A,
      propertyIds: ["101", "102"],
    });
    expect(d.reads).toEqual([ORG_A]);
  });

  it("needs_reconnect · error 줄도 받는다(끊긴 줄만 막음) — 대문자 id 는 소문자로", async () => {
    const d = deps();
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_B.toUpperCase(), providedSecret: SECRET_B }, d)).toEqual({
      ok: true,
      organizationId: ORG_B,
      integrationId: ID_B,
      propertyIds: [],
    });
  });

  it("회사 간 격리: B 회사 연결 id 에 A 회사 비밀 → 거절", async () => {
    const d = deps();
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_B, providedSecret: SECRET_A }, d)).toEqual({ ok: false });
    expect(d.reads).toEqual([ORG_B]);
  });

  it("끊긴 연결 id → 거절 · Vault 안 읽음", async () => {
    const d = deps();
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_OFF, providedSecret: SECRET_A }, d)).toEqual({ ok: false });
    expect(d.reads).toEqual([]);
  });

  it("없는 연결 id → 거절", async () => {
    const d = deps();
    expect(
      await authorizeBeds24IntegrationWebhook({ integrationId: "c0ffee00-0000-4000-8000-000000000999", providedSecret: SECRET_A }, d),
    ).toEqual({ ok: false });
  });

  it("uuid 가 아닌 id → 거절 · DB 안 읽음", async () => {
    const d = deps();
    for (const id of ["", "x", "1; drop table", `${ID_A}/x`, "c0ffee00000040008000000000000a"]) {
      expect(await authorizeBeds24IntegrationWebhook({ integrationId: id, providedSecret: SECRET_A }, d)).toEqual({ ok: false });
    }
    expect(d.loads).toEqual([]);
  });

  it("길이가 다른 비밀 · 빈 비밀 · 비밀 없음 → 던지지 않고 거절", async () => {
    const d = deps();
    for (const provided of ["s", `${SECRET_A}x`, SECRET_A.slice(0, -1), "", "   ", null]) {
      await expect(authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: provided }, d)).resolves.toEqual({ ok: false });
    }
  });

  it("Vault 에 그 회사 비밀이 없으면 → 거절", async () => {
    const d = deps();
    d.readWebhookSecret = async () => null;
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: SECRET_A }, d)).toEqual({ ok: false });
  });

  it("DB · Vault 읽기가 던져도 → 거절(던지지 않음)", async () => {
    const d1 = deps();
    d1.loadIntegration = async () => {
      throw new Error("db down");
    };
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: SECRET_A }, d1)).toEqual({ ok: false });
    const d2 = deps();
    d2.readWebhookSecret = async () => {
      throw new Error("vault down");
    };
    expect(await authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: SECRET_A }, d2)).toEqual({ ok: false });
  });
});

describe("beds24IntegrationWebhookProvidedSecret — 헤더 먼저, 없으면 ?secret= (Beds24 커스텀 헤더 칸은 내용이 있으면 배달을 멈춤)", () => {
  function req(headers: Record<string, string>, query: string) {
    return { headers: new Headers(headers), nextUrl: new URL(`https://app.example.test/api/beds24/webhook/${ID_A}${query}`) };
  }
  async function authorize(headers: Record<string, string>, query: string) {
    return authorizeBeds24IntegrationWebhook({ integrationId: ID_A, providedSecret: beds24IntegrationWebhookProvidedSecret(req(headers, query)) }, deps());
  }

  it("?secret= 로 맞는 비밀 → 통과", async () => {
    expect(await authorize({}, `?secret=${encodeURIComponent(SECRET_A)}`)).toMatchObject({ ok: true, organizationId: ORG_A });
  });

  it("헤더도 그대로 받는다", async () => {
    expect(await authorize({ "x-beds24-webhook-secret": SECRET_A }, "")).toMatchObject({ ok: true, organizationId: ORG_A });
  });

  it("둘 다 있으면 헤더가 이긴다", async () => {
    expect(beds24IntegrationWebhookProvidedSecret(req({ "x-beds24-webhook-secret": "from-header" }, "?secret=from-query"))).toBe("from-header");
    expect(await authorize({ "x-beds24-webhook-secret": SECRET_A }, "?secret=wrong")).toMatchObject({ ok: true });
    expect(await authorize({ "x-beds24-webhook-secret": "wrong" }, `?secret=${encodeURIComponent(SECRET_A)}`)).toEqual({ ok: false });
  });

  it("빈 헤더는 없는 것으로 보고 ?secret= 을 쓴다", async () => {
    expect(await authorize({ "x-beds24-webhook-secret": "   " }, `?secret=${encodeURIComponent(SECRET_A)}`)).toMatchObject({ ok: true });
  });

  it("틀린 ?secret= · 다른 회사 비밀 · 빈 값 · 둘 다 없음 → 거절", async () => {
    expect(await authorize({}, "?secret=wrong")).toEqual({ ok: false });
    expect(await authorize({}, `?secret=${encodeURIComponent(SECRET_B)}`)).toEqual({ ok: false });
    expect(await authorize({}, "?secret=")).toEqual({ ok: false });
    expect(await authorize({ "x-beds24-webhook-secret": "" }, "")).toEqual({ ok: false });
    expect(beds24IntegrationWebhookProvidedSecret(req({}, ""))).toBeNull();
  });
});
