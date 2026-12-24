import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { promisify } from "node:util";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 0-I D 웹훅 2단계(서버) — 서버 액션을 **로컬 Supabase 에 실제로 붙여**(service_role · Vault 까지) 네 경우로 돌린다:
 *   회사 A 관리자(integrations.manage) · 회사 A 읽기 전용(integrations.read 만) · 권한 없는 직원 · 회사 B 관리자(A 의 id 로 시도).
 * 세션만 가짜다(로그인 쿠키 대신) — 권한 판정(`getAdminSessionForApi` → 액션의 capability 확인)과 DB 는 실제 코드다.
 * 바깥으로는 나가지 않는다: 이름 풀이는 시험용 공인 주소를 돌려주고, 연결은 127.0.0.1 가짜 수신 서버가 받는다.
 * 가상 회사 둘 · 계정 넷을 만들고 끝나면 지운다. 로컬 주소가 아니면 돌지 않는다.
 *
 *   NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SERVICE_ROLE_KEY=<로컬 키> \
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb npx vitest run src/lib/__tests__/webhook-server-actions-local.test.ts
 */

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  session: null as unknown,
  port: 0,
  /** 이름 풀이 — 호스트별로 바꿔 끼운다(없으면 시험용 공인 주소). */
  resolve: null as null | ((host: string) => Promise<{ address: string; family: 4 | 6 }[]>),
  failRpc: new Set<string>(),
  /** 이 표의 「줄 수만 세기」(head count) 읽기를 실패시킨다. */
  failCountOn: null as null | string,
  failSecretWrite: null as null | string,
  activity: [] as unknown[],
}));

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => state.session,
  hasOrganizationContext: (s: { organization?: { id?: string } } | null) => Boolean(s?.organization?.id),
}));
// 건물 목록은 요청 사이 캐시(Next) 뒤에 있다 — 시험에서는 캐시 없이 로컬 DB 를 바로 읽는다.
vi.mock("next/cache", async (original) => ({
  ...(await original<typeof import("next/cache")>()),
  unstable_cache: <T extends (...args: never[]) => unknown>(fn: T) => fn,
  revalidateTag: () => {},
}));
vi.mock("@/lib/onboarding", () => ({ getOnboardingState: async () => ({ status: state.session ? "ready" : "unauthenticated" }) }));
vi.mock("@/lib/activity-log", () => ({
  logActivityAfterResponse: async (entry: unknown) => {
    state.activity.push(entry);
  },
}));
vi.mock("@/lib/supabase/service", async (original) => {
  const actual = await original<typeof import("@/lib/supabase/service")>();
  return {
    getSupabaseServiceClient: () => {
      const client = actual.getSupabaseServiceClient();
      return new Proxy(client, {
        get(target, prop, receiver) {
          if (prop === "rpc") {
            return (name: string, ...rest: unknown[]) =>
              state.failRpc.has(name)
                ? Promise.resolve({ data: null, error: { code: "XX000", message: "injected" } })
                : (target.rpc as (...args: unknown[]) => unknown)(name, ...rest);
          }
          if (prop === "from") {
            return (table: string) => {
              const builder = (target.from as unknown as (name: string) => Record<string, unknown>)(table);
              if (state.failCountOn !== table) return builder;
              return new Proxy(builder, {
                get(inner, key, innerReceiver) {
                  if (key !== "select") return Reflect.get(inner, key, innerReceiver);
                  return (columns: string, options?: { head?: boolean }) => {
                    if (!options?.head) return (inner.select as (...args: unknown[]) => unknown)(columns, options);
                    const failed: Record<string, unknown> = new Proxy(
                      {},
                      {
                        get: (_t, method) =>
                          method === "then"
                            ? (resolve: (value: unknown) => unknown) => resolve({ data: null, count: null, error: { code: "XX000", message: "injected" } })
                            : () => failed,
                      },
                    );
                    return failed;
                  };
                },
              });
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
    },
  };
});
vi.mock("@/lib/org-secrets", async (original) => {
  const actual = await original<typeof import("@/lib/org-secrets")>();
  return {
    ...actual,
    writeOrgSecret: async (organizationId: string, purpose: string, secret: string, actorId: string | null) =>
      state.failSecretWrite && purpose.startsWith(state.failSecretWrite)
        ? { ok: false as const, error: "write_failed" as const }
        : actual.writeOrgSecret(organizationId, purpose, secret, actorId),
  };
});
vi.mock("@/lib/net/webhook-post", async (original) => {
  const actual = await original<typeof import("@/lib/net/webhook-post")>();
  const localTransport: import("@/lib/net/webhook-post").WebhookTransport = (url, _addresses, request) =>
    new Promise((resolve, reject) => {
      const req = httpRequest(
        { host: "127.0.0.1", port: state.port, path: `${url.pathname}${url.search}`, method: "POST", headers: request.headers, signal: request.signal },
        (res) => {
          resolve({ status: res.statusCode ?? 0, retryAfter: null });
          res.destroy();
        },
      );
      req.on("error", reject);
      req.end(request.body);
    });
  return {
    ...actual,
    postWebhook: (rawUrl: string, request: { body: string; headers: Readonly<Record<string, string>> }) =>
      actual.postWebhook(rawUrl, request, {
        resolve: (host) => (state.resolve ? state.resolve(host) : Promise.resolve([{ address: "93.184.216.34", family: 4 as const }])),
        transport: localTransport,
        timeoutMs: 3_000,
      }),
  };
});

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const URL_OK = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/.test(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
const RUN = Boolean(CONTAINER) && URL_OK && Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY);
const run = promisify(execFile);

async function psql(sql: string): Promise<string[]> {
  const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql]);
  return stdout.split("\n").filter(Boolean);
}

type Who = "adminA" | "readerA" | "staffA" | "adminB";
const CASES: Who[] = ["adminA", "readerA", "staffA", "adminB"];

describe.skipIf(!RUN)("웹훅 서버 액션 — 로컬 Supabase · Vault, 실제 역할 네 경우", () => {
  let mods: {
    db: ReturnType<typeof import("@/lib/supabase/service").getSupabaseServiceClient>;
    hooks: typeof import("@/actions/notification-webhooks");
    channels: typeof import("@/actions/notification-channels");
    computeCapabilities: typeof import("@/lib/capabilities-server").computeCapabilities;
    attemptHash: typeof import("@/lib/auth-attempt-limit").attemptHash;
    signWebhook: typeof import("@/lib/notification-channels/webhook-sign").signWebhook;
  };
  const TAG = `whact-${Date.now().toString(36)}`;
  const ORG_A = randomUUID();
  const ORG_B = randomUUID();
  const users: Partial<Record<Who, string>> = {};
  const sessions: Partial<Record<Who, unknown>> = {};
  const hits: Array<{ path: string; headers: Record<string, unknown>; body: string }> = [];
  let server: Server;

  /** 보고용 표 — 액션 × 경우 → 결과. */
  const matrix = new Map<string, Partial<Record<Who, string>>>();
  const note = (action: string, who: Who, result: { ok: boolean; error?: string }) => {
    const row = matrix.get(action) ?? {};
    row[who] = result.ok ? "ok" : String(result.error);
    matrix.set(action, row);
  };
  const as = (who: Who) => {
    state.session = sessions[who];
  };

  const URL_A1 = "https://hooks.example.test/ok/a1-first-address";
  const URL_A2 = "https://hooks.example.test/ok/a2-second-address";
  const URL_B = "https://hooks-b.example.test/ok/b-address";
  let hookA = "";
  let hookA2 = "";
  let hookB = "";
  let refA = "";
  let secretA = "";
  const everSecret: string[] = [];

  const readSecret = async (org: string, purpose: string) => {
    const res = await mods.db.rpc("read_org_secret", { p_organization_id: org, p_purpose: purpose });
    if (res.error) throw new Error("read_org_secret failed");
    return (res.data as string | null) ?? null;
  };
  const hookRow = async (org: string, id: string) =>
    (await mods.db.from("notification_webhooks").select("*").eq("organization_id", org).eq("channel_id", id).maybeSingle()).data;
  const clearLimiter = async () => {
    for (const org of [ORG_A, ORG_B]) await psql(`delete from public.auth_attempts where action = 'webhook_test' and key_hash = '${mods.attemptHash("user", org)}'`);
  };
  const limiterRows = async (org: string) =>
    Number((await psql(`select count(*) from public.auth_attempts where action = 'webhook_test' and key_hash = '${mods.attemptHash("user", org)}'`))[0]);

  beforeAll(async () => {
    server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        hits.push({ path: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks).toString() });
        res.writeHead((req.url ?? "").startsWith("/ok") ? 200 : 500).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    state.port = (server.address() as AddressInfo).port;

    mods = {
      db: (await import("@/lib/supabase/service")).getSupabaseServiceClient(),
      hooks: await import("@/actions/notification-webhooks"),
      channels: await import("@/actions/notification-channels"),
      computeCapabilities: (await import("@/lib/capabilities-server")).computeCapabilities,
      attemptHash: (await import("@/lib/auth-attempt-limit")).attemptHash,
      signWebhook: (await import("@/lib/notification-channels/webhook-sign")).signWebhook,
    };
    const { db } = mods;
    for (const [id, name] of [
      [ORG_A, `Zz ${TAG} Harbor Stays`],
      [ORG_B, `Zz ${TAG} Ridge Lodges`],
    ] as const) {
      const org = await db.from("organizations").insert({ id, name, timezone: "Pacific/Auckland", currency_code: "NZD", country_code: "NZ", default_locale: "en" });
      if (org.error) throw new Error(`org: ${org.error.message}`);
    }
    const make = async (who: Who, org: string, tier: "admin" | "staff", capabilities: readonly string[]) => {
      const created = await db.auth.admin.createUser({ email: `${TAG}-${who}@example.invalid`, password: `pw-${TAG}-${who}-X9!`, email_confirm: true });
      if (created.error || !created.data.user) throw new Error(`user ${who}: ${created.error?.message}`);
      const id = created.data.user.id;
      users[who] = id;
      const profile = await db.from("profiles").upsert({ id, name: `Zz${who}`, phone_number: `+1-555-${Math.floor(1_000_000 + Math.random() * 8_999_999)}`, preferred_language: "en" });
      if (profile.error) throw new Error(`profile ${who}: ${profile.error.message}`);
      const member = await db.from("memberships").insert({ organization_id: org, user_id: id, role: tier === "admin" ? "office_admin" : "staff", tier, status: "active" });
      if (member.error) throw new Error(`membership ${who}: ${member.error.message}`);
      sessions[who] = { user: { id, name: `Zz${who}` }, organization: { id: org }, capabilities, enabledFeatures: [] };
    };
    await make("adminA", ORG_A, "admin", mods.computeCapabilities("admin"));
    // 읽기 전용 = 단계만으로는 나오지 않는 조합(개인 부여) — 관리 화면 입장 + integrations.read 만.
    await make("readerA", ORG_A, "staff", ["admin_web.access", "integrations.read"]);
    await make("staffA", ORG_A, "staff", mods.computeCapabilities("staff"));
    await make("adminB", ORG_B, "admin", mods.computeCapabilities("admin"));
  }, 60_000);

  afterAll(async () => {
    if (mods) {
      await clearLimiter();
      await mods.db.from("organizations").delete().in("id", [ORG_A, ORG_B]);
      for (const id of Object.values(users)) if (id) await mods.db.auth.admin.deleteUser(id);
    }
    server?.closeAllConnections();
    await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
    const lines = [...matrix.entries()].map(([action, row]) => `${action} | ${CASES.map((who) => row[who] ?? "-").join(" | ")}`);
    console.log(`[report] actions (adminA | readerA | staffA | adminB→A)\n${lines.join("\n")}`);
  }, 60_000);

  beforeEach(async () => {
    hits.length = 0;
    state.resolve = null;
    state.failRpc.clear();
    state.failCountOn = null;
    state.failSecretWrite = null;
    await clearLimiter();
  });

  it("관리자 구성 확인 — 관리자 단계는 integrations.read · manage, 직원 단계는 둘 다 없음", () => {
    expect(mods.computeCapabilities("admin")).toEqual(expect.arrayContaining(["integrations.read", "integrations.manage", "admin_web.access"]));
    expect(mods.computeCapabilities("staff")).not.toEqual(expect.arrayContaining(["integrations.read"]));
    expect(mods.computeCapabilities("staff")).not.toEqual(expect.arrayContaining(["integrations.manage"]));
  });

  it("개수 한도를 못 읽으면 — 만들기는 테스트를 보내지 않고 save_failed, 목록은 load_failed", async () => {
    as("adminA");
    state.failRpc.add("notification_webhook_max_per_org");
    expect(await mods.hooks.createNotificationWebhook({ url: URL_A1 })).toEqual({ ok: false, error: "save_failed" });
    expect(hits).toHaveLength(0);
    expect(await mods.hooks.loadNotificationWebhooks()).toEqual({ ok: false, error: "load_failed" });
    const channels = await mods.db.from("notification_channels").select("id").eq("organization_id", ORG_A);
    expect(channels.data).toEqual([]);
  });

  it("만들기 — 테스트가 2xx 면 저장, 주소 · 서명 키는 Vault 에만. 반환값에 주소 원문 없음", async () => {
    as("adminA");
    const failed = await mods.hooks.createNotificationWebhook({ url: "https://hooks.example.test/fail/x" });
    expect(failed).toMatchObject({ ok: false, error: "test_failed" });
    expect((await mods.db.from("notification_channels").select("id").eq("organization_id", ORG_A)).data).toEqual([]);

    hits.length = 0;
    const created = await mods.hooks.createNotificationWebhook({ url: URL_A1, displayName: "Zap one" });
    note("createNotificationWebhook", "adminA", created);
    if (!created.ok) throw new Error(`create: ${created.error}`);
    hookA = created.id;
    secretA = created.secret;
    everSecret.push(secretA);
    expect(JSON.stringify({ ...created, secret: "" })).not.toContain("a1-first-address");
    expect(hits).toHaveLength(1);
    const body = JSON.parse(hits[0].body);
    expect(body.type).toBe("webhook.test");
    expect(hits[0].headers["webhook-signature"]).toBe(
      mods.signWebhook(secretA, String(hits[0].headers["webhook-id"]), Number(hits[0].headers["webhook-timestamp"]), hits[0].body),
    );

    const channel = await mods.db.from("notification_channels").select("provider, provider_ref").eq("organization_id", ORG_A).eq("id", hookA).single();
    expect(channel.data?.provider).toBe("webhook");
    refA = channel.data!.provider_ref;
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(URL_A1);
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(secretA);
    // 표에는 원문이 없다 — 호스트 · 끝 4자만.
    const row = await hookRow(ORG_A, hookA);
    expect(row).toMatchObject({ status: "draft", url_host: "hooks.example.test" });
    expect(JSON.stringify(row)).not.toContain("a1-first-address");
    expect(JSON.stringify(row)).not.toContain(secretA);

    as("adminB");
    const other = await mods.hooks.createNotificationWebhook({ url: URL_B });
    if (!other.ok) throw new Error(`create B: ${other.error}`);
    hookB = other.id;
    everSecret.push(other.secret);
  });

  it("목록 — 그 회사 것만, 주소 · 키 원문 없음. 읽기 전용은 canManage=false", async () => {
    as("adminA");
    const mine = await mods.hooks.loadNotificationWebhooks();
    note("loadNotificationWebhooks", "adminA", mine);
    if (!mine.ok) throw new Error("load");
    expect(mine.webhooks.map((hook) => hook.id)).toEqual([hookA]);
    expect(mine.canManage).toBe(true);
    expect(mine.limit).toBeGreaterThan(0);
    expect(JSON.stringify(mine)).not.toContain("a1-first-address");
    expect(JSON.stringify(mine)).not.toContain(secretA);

    as("readerA");
    const read = await mods.hooks.loadNotificationWebhooks();
    note("loadNotificationWebhooks", "readerA", read);
    expect(read).toMatchObject({ ok: true, canManage: false });

    as("adminB");
    const theirs = await mods.hooks.loadNotificationWebhooks();
    note("loadNotificationWebhooks", "adminB", theirs.ok && theirs.webhooks.some((hook) => hook.id === hookA) ? { ok: true } : { ok: false, error: "A 것 안 보임" });
    if (!theirs.ok) throw new Error("load B");
    expect(theirs.webhooks.map((hook) => hook.id)).toEqual([hookB]);
  });

  it("사건 고르기 · 묶음 · 예약 정보 포함 — 기존 채널 액션이 웹훅 채널에도 그대로", async () => {
    as("adminA");
    const event = await mods.channels.setChannelEvent({ channelId: hookA, eventKey: "reservation.new", enabled: true });
    note("setChannelEvent", "adminA", event);
    expect(event).toEqual({ ok: true });
    const bundle = await mods.channels.applyChannelBundle({ channelId: hookA, bundle: "operations" });
    note("applyChannelBundle", "adminA", bundle);
    expect(bundle.ok).toBe(true);
    const include = await mods.channels.setNotificationChannelIncludeBooking(hookA, true);
    note("setNotificationChannelIncludeBooking", "adminA", include);
    expect(include).toEqual({ ok: true });
    const subs = await mods.db.from("notification_channel_subscriptions").select("event_key").eq("organization_id", ORG_A).eq("channel_id", hookA);
    expect((subs.data ?? []).map((sub) => sub.event_key)).toContain("reservation.new");
    const channel = await mods.db.from("notification_channels").select("include_booking_details").eq("organization_id", ORG_A).eq("id", hookA).single();
    expect(channel.data?.include_booking_details).toBe(true);
    // 웹훅 채널을 만져도 Slack 자리(회사 연동 설정)는 건드리지 않는다.
    expect((await mods.db.from("notification_webhooks").select("channel_id").eq("organization_id", ORG_A)).data).toHaveLength(1);
  });

  it("켜기 · 멈추기 · 테스트 보내기", async () => {
    as("adminA");
    const on = await mods.hooks.activateNotificationWebhook(hookA);
    note("activateNotificationWebhook", "adminA", on);
    expect(on).toEqual({ ok: true });
    expect((await hookRow(ORG_A, hookA))?.status).toBe("active");
    const off = await mods.hooks.pauseNotificationWebhook(hookA);
    note("pauseNotificationWebhook", "adminA", off);
    expect((await hookRow(ORG_A, hookA))?.status).toBe("paused");
    expect(await mods.hooks.activateNotificationWebhook(hookA)).toEqual({ ok: true });

    hits.length = 0;
    const test = await mods.hooks.sendNotificationWebhookTest(hookA);
    note("sendNotificationWebhookTest", "adminA", test);
    expect(test).toEqual({ ok: true, test: { sent: true, responseCode: 200, errorCode: null } });
    expect(hits).toHaveLength(1);
    expect(hits[0].path).toBe("/ok/a1-first-address");
    const rows = await mods.db.from("notification_webhook_deliveries").select("status, event_key").eq("organization_id", ORG_A).eq("channel_id", hookA);
    expect(rows.data).toEqual([{ status: "sent", event_key: "webhook.test" }]);
  });

  it("테스트 제한은 DB 제한기(webhook_test) 하나 — 저장된 웹훅 · 저장 전 주소가 같은 회사 1분 5번을 나눠 쓴다", async () => {
    as("adminA");
    for (let i = 0; i < 4; i += 1) expect((await mods.hooks.sendNotificationWebhookTest(hookA)).ok).toBe(true);
    expect(await limiterRows(ORG_A)).toBe(4);
    // 다섯 번째는 저장 전 주소 테스트(주소 바꾸기 — 실패하는 주소라 아무것도 안 바뀐다)
    expect(await mods.hooks.changeNotificationWebhookUrl(hookA, "https://hooks.example.test/fail/limit")).toMatchObject({ ok: false, error: "test_failed" });
    expect(await limiterRows(ORG_A)).toBe(5);
    hits.length = 0;
    expect(await mods.hooks.sendNotificationWebhookTest(hookA)).toEqual({ ok: false, error: "rate_limited" });
    expect(await mods.hooks.changeNotificationWebhookUrl(hookA, URL_A2)).toEqual({ ok: false, error: "rate_limited" });
    expect(await mods.hooks.createNotificationWebhook({ url: "https://hooks.example.test/ok/another" })).toEqual({ ok: false, error: "rate_limited" });
    expect(hits).toHaveLength(0);
    // 회사 단위 — 다른 회사는 그대로 보낼 수 있다
    as("adminB");
    expect((await mods.hooks.sendNotificationWebhookTest(hookB)).ok).toBe(true);
  });

  it("주소 바꾸기 — 새 주소 테스트 성공 뒤에만 Vault 값이 바뀌고, 실패 표시(failing_since)를 비운다. 상태는 그대로", async () => {
    as("adminA");
    await psql(`update public.notification_webhooks set failing_since = now() - interval '2 days' where organization_id = '${ORG_A}' and channel_id = '${hookA}'`);
    const bad = await mods.hooks.changeNotificationWebhookUrl(hookA, "https://hooks.example.test/fail/new");
    expect(bad).toMatchObject({ ok: false, error: "test_failed" });
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(URL_A1);
    expect((await hookRow(ORG_A, hookA))?.failing_since).not.toBeNull();

    const changed = await mods.hooks.changeNotificationWebhookUrl(hookA, URL_A2);
    note("changeNotificationWebhookUrl", "adminA", changed);
    expect(changed).toMatchObject({ ok: true });
    expect(JSON.stringify(changed)).not.toContain("a2-second-address");
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(URL_A2);
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(secretA);
    const row = await hookRow(ORG_A, hookA);
    expect(row).toMatchObject({ status: "active", failing_since: null });
  });

  it("막힌 주소 · 이름 풀이 실패는 화면에 하나로(address_not_allowed) — 로그에서만 구분", async () => {
    as("adminA");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    state.resolve = async () => [{ address: "10.0.0.7", family: 4 }];
    expect(await mods.hooks.changeNotificationWebhookUrl(hookA, "https://inside.example.test/hook")).toEqual({ ok: false, error: "address_not_allowed" });
    await clearLimiter();
    state.resolve = async () => {
      throw new Error("ENOTFOUND");
    };
    expect(await mods.hooks.changeNotificationWebhookUrl(hookA, "https://nowhere.example.test/hook")).toEqual({ ok: false, error: "address_not_allowed" });
    const reasons = warn.mock.calls.map((call) => JSON.stringify(call));
    expect(reasons.some((line) => line.includes("blocked_address"))).toBe(true);
    expect(reasons.some((line) => line.includes("dns_failed"))).toBe(true);
    expect(reasons.join("\n")).not.toContain("example.test");
    warn.mockRestore();
    expect(hits).toHaveLength(0);
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(URL_A2);
  });

  it("서명 키 바꾸기 — 예전 키 → 겹침 시각 → 새 키 → 끝 4자 순서. 겹침 중에는 확인 없이는 overlap_active", async () => {
    as("adminA");
    // 새 키 저장이 실패해도: 겹침 시각은 이미 적혔고(예전 자리 = 지금 키라 서명은 그대로 맞는다), 끝 4자 · 지금 키는 그대로.
    const before = await hookRow(ORG_A, hookA);
    state.failSecretWrite = "webhook.secret.";
    expect(await mods.hooks.rotateNotificationWebhookSecret(hookA)).toEqual({ ok: false, error: "save_failed" });
    state.failSecretWrite = null;
    const half = await hookRow(ORG_A, hookA);
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(secretA);
    expect(await readSecret(ORG_A, `webhook.secret_prev.${refA}`)).toBe(secretA);
    expect(half?.secret_last4).toBe(before?.secret_last4);
    expect(half?.secret_rotated_at).not.toBeNull();
    await psql(`update public.notification_webhooks set secret_rotated_at = null where organization_id = '${ORG_A}' and channel_id = '${hookA}'`);

    const first = await mods.hooks.rotateNotificationWebhookSecret(hookA);
    note("rotateNotificationWebhookSecret", "adminA", first);
    if (!first.ok) throw new Error(`rotate: ${first.error}`);
    everSecret.push(first.secret);
    expect(first.secret).not.toBe(secretA);
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(first.secret);
    expect(await readSecret(ORG_A, `webhook.secret_prev.${refA}`)).toBe(secretA);
    const rotated = await hookRow(ORG_A, hookA);
    expect(rotated?.secret_last4).toBe(first.secretLast4);
    expect(first.secret.endsWith(first.secretLast4)).toBe(true);
    expect(rotated?.secret_rotated_at).not.toBeNull();

    // 24시간 겹침 중에 또 바꾸면 예전 키(받는 쪽이 아직 쓰고 있을 수 있는)가 바로 죽는다 → 확인을 받는다.
    expect(await mods.hooks.rotateNotificationWebhookSecret(hookA)).toEqual({ ok: false, error: "overlap_active" });
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(first.secret);
    expect(await readSecret(ORG_A, `webhook.secret_prev.${refA}`)).toBe(secretA);
    const second = await mods.hooks.rotateNotificationWebhookSecret(hookA, { confirmOverlap: true });
    if (!second.ok) throw new Error(`rotate again: ${second.error}`);
    everSecret.push(second.secret);
    expect(await readSecret(ORG_A, `webhook.secret.${refA}`)).toBe(second.secret);
    expect(await readSecret(ORG_A, `webhook.secret_prev.${refA}`)).toBe(first.secret);

    // 겹침 동안의 발송은 두 서명
    hits.length = 0;
    expect((await mods.hooks.sendNotificationWebhookTest(hookA)).ok).toBe(true);
    const hit = hits[0];
    const ts = Number(hit.headers["webhook-timestamp"]);
    const id = String(hit.headers["webhook-id"]);
    expect(String(hit.headers["webhook-signature"]).split(" ")).toEqual([mods.signWebhook(second.secret, id, ts, hit.body), mods.signWebhook(first.secret, id, ts, hit.body)]);
    secretA = second.secret;
  });

  let failedDelivery = "";
  it("기록 보기 — 같은 시각 줄이 여러 장에 걸쳐도 「더 보기」가 빠뜨리거나 겹치지 않는다((시각, id) 커서) · 막힌 주소 오류는 하나로", async () => {
    as("adminA");
    await psql(
      `select count(*) from (select public.notification_webhook_enqueue(p_organization_id => '${ORG_A}', p_channel_id => '${hookA}', p_event_key => 'cleaning.completed', p_dedupe_key => 'page-' || g, p_payload => '{"type":"cleaning.completed","timestamp":"2030-01-10T01:02:03.000Z","data":{}}'::jsonb) from generate_series(1, 70) g) t`,
    );
    await psql(
      `update public.notification_webhook_deliveries set created_at = date_trunc('second', now()) - interval '1 hour', status = 'failed', lease_expires_at = null where organization_id = '${ORG_A}' and channel_id = '${hookA}' and event_key = 'cleaning.completed'`,
    );
    const first = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed" });
    note("listNotificationWebhookDeliveries", "adminA", first);
    if (!first.ok) throw new Error("list");
    expect(first.deliveries).toHaveLength(50);
    expect(first.hasMore).toBe(true);
    expect(first.nextCursor).toEqual({ createdAt: first.deliveries[49].createdAt, id: first.deliveries[49].id });
    const second = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed", before: first.nextCursor });
    if (!second.ok) throw new Error("list 2");
    expect(second.deliveries).toHaveLength(20);
    expect(second.hasMore).toBe(false);
    expect(second.nextCursor).toBeNull();
    expect(new Set([...first.deliveries, ...second.deliveries].map((row) => row.id)).size).toBe(70);
    expect(JSON.stringify(first)).not.toContain("a2-second-address");
    failedDelivery = first.deliveries[0].id;

    // 기록 줄의 오류도 화면에는 하나로 — DB 의 last_error(진단용)는 그대로 둔다
    const [blockedId, dnsId, otherId] = first.deliveries.slice(1, 4).map((row) => row.id);
    await psql(`update public.notification_webhook_deliveries set last_error = case id when '${blockedId}' then 'blocked_address' when '${dnsId}' then 'dns_failed' else 'http_500' end where id in ('${blockedId}', '${dnsId}', '${otherId}')`);
    const shown = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed" });
    if (!shown.ok) throw new Error("list 3");
    const codeOf = (id: string) => shown.deliveries.find((row) => row.id === id)?.errorCode;
    expect([codeOf(blockedId), codeOf(dnsId), codeOf(otherId)]).toEqual(["address_not_allowed", "address_not_allowed", "http_500"]);
    expect(JSON.stringify(shown)).not.toMatch(/blocked_address|dns_failed/);
    expect(await psql(`select last_error from public.notification_webhook_deliveries where id in ('${blockedId}', '${dnsId}') order by last_error`)).toEqual(["blocked_address", "dns_failed"]);

    as("readerA");
    const read = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA });
    note("listNotificationWebhookDeliveries", "readerA", read);
    expect(read.ok).toBe(true);
  });

  it("다시 보내기 · 자동 중지 뒤 테스트 후 재개", async () => {
    as("adminA");
    hits.length = 0;
    const again = await mods.hooks.resendNotificationWebhookDelivery(failedDelivery);
    note("resendNotificationWebhookDelivery", "adminA", again);
    expect(again).toMatchObject({ ok: true, test: { sent: true, responseCode: 200 } });
    expect(hits).toHaveLength(1);
    expect(JSON.parse(hits[0].body).type).toBe("cleaning.completed");

    await psql(
      `update public.notification_webhooks set status = 'paused_auto', paused_reason = 'failing_3d', paused_at = now() where organization_id = '${ORG_A}' and channel_id = '${hookA}'`,
    );
    expect(await mods.hooks.activateNotificationWebhook(hookA)).toEqual({ ok: false, error: "test_required" });
    const resumed = await mods.hooks.resumeNotificationWebhookAfterTest(hookA);
    note("resumeNotificationWebhookAfterTest", "adminA", resumed);
    expect(resumed).toMatchObject({ ok: true, resumed: true });
    expect((await hookRow(ORG_A, hookA))?.status).toBe("active");
  });

  it("읽기 전용 · 권한 없는 직원 — 바꾸는 액션은 모두 forbidden, 아무것도 나가지 않고 바뀌지 않는다", async () => {
    const before = JSON.stringify(await hookRow(ORG_A, hookA));
    const urlBefore = await readSecret(ORG_A, `webhook.url.${refA}`);
    const { hooks, channels } = mods;
    const writes: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
      ["createNotificationWebhook", () => hooks.createNotificationWebhook({ url: "https://hooks.example.test/ok/nope" })],
      ["activateNotificationWebhook", () => hooks.activateNotificationWebhook(hookA)],
      ["pauseNotificationWebhook", () => hooks.pauseNotificationWebhook(hookA)],
      ["sendNotificationWebhookTest", () => hooks.sendNotificationWebhookTest(hookA)],
      ["resumeNotificationWebhookAfterTest", () => hooks.resumeNotificationWebhookAfterTest(hookA)],
      ["changeNotificationWebhookUrl", () => hooks.changeNotificationWebhookUrl(hookA, "https://hooks.example.test/ok/nope")],
      ["rotateNotificationWebhookSecret", () => hooks.rotateNotificationWebhookSecret(hookA, { confirmOverlap: true })],
      ["removeNotificationWebhook", () => hooks.removeNotificationWebhook(hookA)],
      ["resendNotificationWebhookDelivery", () => hooks.resendNotificationWebhookDelivery(failedDelivery)],
      ["setChannelEvent", () => channels.setChannelEvent({ channelId: hookA, eventKey: "reservation.new", enabled: false })],
      ["applyChannelBundle", () => channels.applyChannelBundle({ channelId: hookA, bundle: "cleaning" })],
      ["setNotificationChannelIncludeBooking", () => channels.setNotificationChannelIncludeBooking(hookA, false)],
      ["removeNotificationChannel", () => channels.removeNotificationChannel(hookA)],
    ];
    hits.length = 0;
    for (const who of ["readerA", "staffA"] as const) {
      as(who);
      for (const [name, call] of writes) {
        const result = await call();
        note(name, who, result);
        expect([who, name, result]).toEqual([who, name, { ok: false, error: "forbidden" }]);
      }
    }
    as("staffA");
    const load = await hooks.loadNotificationWebhooks();
    note("loadNotificationWebhooks", "staffA", load);
    expect(load).toEqual({ ok: false, error: "forbidden" });
    const list = await hooks.listNotificationWebhookDeliveries({ channelId: hookA });
    note("listNotificationWebhookDeliveries", "staffA", list);
    expect(list).toEqual({ ok: false, error: "forbidden" });
    // 로그인하지 않은 호출도 같다
    state.session = null;
    expect(await hooks.loadNotificationWebhooks()).toEqual({ ok: false, error: "forbidden" });
    expect(await hooks.removeNotificationWebhook(hookA)).toEqual({ ok: false, error: "forbidden" });

    expect(hits).toHaveLength(0);
    expect(JSON.stringify(await hookRow(ORG_A, hookA))).toBe(before);
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(urlBefore);
    expect(await limiterRows(ORG_A)).toBe(0);
  });

  it("회사 B 관리자가 회사 A 의 id 로 — 모두 not_found, A 의 웹훅 · Vault 값 · 구독은 그대로", async () => {
    const before = JSON.stringify(await hookRow(ORG_A, hookA));
    const urlBefore = await readSecret(ORG_A, `webhook.url.${refA}`);
    const subsBefore = (await mods.db.from("notification_channel_subscriptions").select("id").eq("organization_id", ORG_A).eq("channel_id", hookA)).data?.length;
    const { hooks, channels } = mods;
    as("adminB");
    hits.length = 0;
    const tries: Array<[string, () => Promise<{ ok: boolean; error?: string }>]> = [
      ["activateNotificationWebhook", () => hooks.activateNotificationWebhook(hookA)],
      ["pauseNotificationWebhook", () => hooks.pauseNotificationWebhook(hookA)],
      ["sendNotificationWebhookTest", () => hooks.sendNotificationWebhookTest(hookA)],
      ["resumeNotificationWebhookAfterTest", () => hooks.resumeNotificationWebhookAfterTest(hookA)],
      ["changeNotificationWebhookUrl", () => hooks.changeNotificationWebhookUrl(hookA, "https://hooks-b.example.test/ok/steal")],
      ["rotateNotificationWebhookSecret", () => hooks.rotateNotificationWebhookSecret(hookA, { confirmOverlap: true })],
      ["removeNotificationWebhook", () => hooks.removeNotificationWebhook(hookA)],
      ["listNotificationWebhookDeliveries", () => hooks.listNotificationWebhookDeliveries({ channelId: hookA })],
      ["resendNotificationWebhookDelivery", () => hooks.resendNotificationWebhookDelivery(failedDelivery)],
      ["setChannelEvent", () => channels.setChannelEvent({ channelId: hookA, eventKey: "reservation.new", enabled: false })],
      ["applyChannelBundle", () => channels.applyChannelBundle({ channelId: hookA, bundle: "cleaning" })],
      ["setNotificationChannelIncludeBooking", () => channels.setNotificationChannelIncludeBooking(hookA, false)],
      ["removeNotificationChannel", () => channels.removeNotificationChannel(hookA)],
    ];
    for (const [name, call] of tries) {
      const result = await call();
      note(name, "adminB", result);
      expect([name, result]).toEqual([name, { ok: false, error: "not_found" }]);
    }
    // 만들기는 id 를 받지 않는다 — B 가 만들면 B 회사에만 생긴다(위 시험). 표에는 그렇게 적는다.
    note("createNotificationWebhook", "adminB", { ok: false, error: "B 회사에만 생김" });
    expect(hits).toHaveLength(0);
    expect(JSON.stringify(await hookRow(ORG_A, hookA))).toBe(before);
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBe(urlBefore);
    expect((await mods.db.from("notification_channel_subscriptions").select("id").eq("organization_id", ORG_A).eq("channel_id", hookA)).data?.length).toBe(subsBefore);
    // B 의 Vault 에서 A 의 자리 이름으로 읽어도 없다(회사별 자리).
    expect(await readSecret(ORG_B, `webhook.url.${refA}`)).toBeNull();
  });

  it("구독 보기 — 웹훅도 Slack 과 같은 꼴(건물 · 조건 · 지워진 건물). 고치지 않고 저장하면 조건 · 건물 범위가 그대로", async () => {
    const [b1, b2] = await psql(
      `insert into public.buildings (organization_id, building_key, canonical_name) values ('${ORG_A}', 'zz_${TAG.replace(/-/g, "_")}_1', 'Zz ${TAG} One'), ('${ORG_A}', 'zz_${TAG.replace(/-/g, "_")}_2', 'Zz ${TAG} Two') returning id`,
    );
    const gone = randomUUID();
    const slackA = (await psql(`insert into public.notification_channels (organization_id, provider, provider_ref) values ('${ORG_A}', 'slack', 'ops_alert') returning id`))[0];
    const conditions = `{"channels":["airbnb"],"minNights":2,"maxAmount":50000}`;
    for (const channel of [hookA, slackA]) {
      await psql(`
        delete from public.notification_channel_subscriptions where organization_id = '${ORG_A}' and channel_id = '${channel}';
        insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key, building_ids, locale, conditions) values
          ('${ORG_A}', '${channel}', 'reservation.new', '{${b1},${b2}}', 'ja', '${conditions}'::jsonb),
          ('${ORG_A}', '${channel}', 'reservation.cancelled', '{${b1},${gone}}', null, '{}'::jsonb),
          ('${ORG_A}', '${channel}', 'cleaning.completed', '{${gone}}', null, '{}'::jsonb),
          ('${ORG_A}', '${channel}', 'not.a_real_event', '{}', null, '{}'::jsonb)`);
    }
    await psql(`insert into public.notification_channel_subscriptions (organization_id, channel_id, event_key) values ('${ORG_B}', '${hookB}', 'maintenance.urgent') on conflict do nothing`);
    const stored = (channel: string) =>
      psql(`select event_key || '|' || building_ids::text || '|' || coalesce(locale, '-') || '|' || conditions::text from public.notification_channel_subscriptions where organization_id = '${ORG_A}' and channel_id = '${channel}' order by event_key`);

    const expected = [
      { eventKey: "cleaning.completed", buildingIds: [], scopeLost: true, locale: null, conditions: {} },
      { eventKey: "reservation.cancelled", buildingIds: [b1], scopeLost: false, locale: null, conditions: {} },
      { eventKey: "reservation.new", buildingIds: [b1, b2], scopeLost: false, locale: "ja", conditions: { channels: ["airbnb"], minNights: 2, maxAmount: 50000 } },
    ];
    const byKey = <T extends { eventKey: string }>(list: T[]) => [...list].sort((x, y) => x.eventKey.localeCompare(y.eventKey));

    for (const who of ["adminA", "readerA"] as const) {
      as(who);
      const hooks = await mods.hooks.loadNotificationWebhooks();
      if (!hooks.ok) throw new Error("load webhooks");
      expect(byKey(hooks.webhooks.find((hook) => hook.id === hookA)!.subscriptions)).toEqual(expected);
      expect(JSON.stringify(hooks)).not.toContain("maintenance.urgent"); // 다른 회사 구독
      const settings = await mods.channels.loadNotificationChannelSettings();
      if (!settings.ok) throw new Error("load channels");
      // Slack 채널도 같은 함수로 같은 결과
      expect(byKey(settings.settings.channels.find((channel) => channel.id === slackA)!.subscriptions)).toEqual(expected);
    }
    as("adminB");
    const theirs = await mods.hooks.loadNotificationWebhooks();
    if (!theirs.ok) throw new Error("load B");
    expect(theirs.webhooks.find((hook) => hook.id === hookB)!.subscriptions.map((sub) => sub.eventKey)).toEqual(["maintenance.urgent"]);
    expect(JSON.stringify(theirs)).not.toContain(b1);

    // 읽은 값 그대로 저장 — 건물이 모두 살아 있는 구독은 DB 값이 한 글자도 안 바뀐다
    as("adminA");
    const loaded = await mods.hooks.loadNotificationWebhooks();
    const loadedSlack = await mods.channels.loadNotificationChannelSettings();
    if (!loaded.ok || !loadedSlack.ok) throw new Error("reload");
    const views = {
      [hookA]: loaded.webhooks.find((hook) => hook.id === hookA)!.subscriptions,
      [slackA]: loadedSlack.settings.channels.find((channel) => channel.id === slackA)!.subscriptions,
    };
    for (const channel of [hookA, slackA]) {
      const before = await stored(channel);
      const sub = views[channel].find((row) => row.eventKey === "reservation.new")!;
      const saved = await mods.channels.saveChannelEventOptions({ channelId: channel, eventKey: sub.eventKey, buildingIds: sub.buildingIds, locale: sub.locale, conditions: sub.conditions });
      expect(saved).toEqual({ ok: true });
      expect(await stored(channel)).toEqual(before);
    }
    await psql(`delete from public.notification_channels where id = '${slackA}'; delete from public.notification_channel_subscriptions where organization_id = '${ORG_A}' and event_key = 'not.a_real_event'`);
  });

  it("최근 7일 건수 — 멈춤 · 초안으로 닫힌 줄은 전체에도 실패에도 세지 않는다(실패 필터 숫자는 목록 그대로)", async () => {
    await psql(`delete from public.notification_webhook_deliveries where organization_id = '${ORG_A}'`);
    const add = (key: string, status: string, error: string) =>
      `insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, status, attempts, last_attempt_at, last_error)
       values ('${ORG_A}', '${hookA}', 'reservation.new', '${key}', 'msg_' || replace(gen_random_uuid()::text, '-', ''), '{}'::jsonb, '${status}', 1, now(), ${error});`;
    await psql([add("ok", "sent", "null"), add("cut-paused", "failed", "'webhook_paused'"), add("cut-draft", "failed", "'webhook_draft'")].join("\n"));
    as("adminA");
    const mine = await mods.hooks.loadNotificationWebhooks();
    if (!mine.ok) throw new Error("load");
    const hook = mine.webhooks.find((item) => item.id === hookA)!;
    expect(hook.recent7d).toEqual({ total: 1, failed: 0 });
    expect(hook.lastFailure).toBeNull();
    const list = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed" });
    if (!list.ok) throw new Error("list");
    expect(list.failedCount).toBe(2);
    expect(list.deliveries).toHaveLength(2);
  });

  it("최근 7일 건수 — http_500 으로 실패한 뒤 멈춤으로 닫힌 줄은 원래 오류 그대로 실패로 센다", async () => {
    await psql(`delete from public.notification_webhook_deliveries where organization_id = '${ORG_A}'`);
    await psql(
      `insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload, status, attempts, last_attempt_at, last_response_code, last_error)
       values ('${ORG_A}', '${hookA}', 'reservation.new', 'real', 'msg_' || replace(gen_random_uuid()::text, '-', ''), '{}'::jsonb, 'retry_wait', 2, now(), 500, 'http_500');`,
    );
    // 멈출 때 DB 가 부르는 닫기 함수를 그대로 부른다(웹훅 상태는 건드리지 않는다)
    await psql(`select public.notification_webhook_close_open('${hookA}', 'webhook_paused')`);
    expect(await psql(`select status || '/' || last_error from public.notification_webhook_deliveries where organization_id = '${ORG_A}' and dedupe_key = 'real'`)).toEqual(["failed/http_500"]);
    as("adminA");
    const mine = await mods.hooks.loadNotificationWebhooks();
    if (!mine.ok) throw new Error("load");
    const hook = mine.webhooks.find((item) => item.id === hookA)!;
    expect(hook.recent7d).toEqual({ total: 1, failed: 1 });
    expect(hook.lastFailure).toMatchObject({ responseCode: 500, errorCode: "http_500" });
  });

  it("최근 7일 건수 · 마지막 실패 · 실패 필터 건수 — 회사 시간대의 7일, 테스트 · 보내지 않음은 빼고, 다른 회사 줄은 세지 않는다", async () => {
    await psql(`delete from public.notification_webhook_deliveries where organization_id in ('${ORG_A}', '${ORG_B}')`);
    const edge = `((now() at time zone 'Pacific/Auckland')::date - 6)::timestamp at time zone 'Pacific/Auckland'`;
    const row = (org: string, channel: string, key: string, rest: string, cols = "") =>
      `insert into public.notification_webhook_deliveries (organization_id, channel_id, event_key, dedupe_key, webhook_id, payload${cols ? `, ${cols}` : ""})
       values ('${org}', '${channel}', ${key.startsWith("test") ? "'webhook.test'" : "'reservation.new'"}, '${key}', 'msg_' || replace(gen_random_uuid()::text, '-', ''), '{}'::jsonb${rest ? `, ${rest}` : ""});`;
    await psql(
      [
        row(ORG_A, hookA, "sent", `'sent', 1, now() - interval '9 minutes', 200, null, now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "f404", `'failed', 10, now() - interval '2 minutes', 404, 'http_404', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "retry", `'retry_wait', 3, now() - interval '1 minute', null, 'dns_failed', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "notsent", `'not_sent', 0, null, null, 'webhook_paused', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "test-failed", `'failed', 1, now(), 500, 'http_500', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "closed", `'failed', 1, now(), null, 'webhook_paused', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "sent", `'sent', 1, now() - interval '8 minutes', 200, null, now(), true`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at, is_resend"),
        row(ORG_A, hookA, "old", `'failed', 10, now() - interval '8 days', 500, 'http_500', now() - interval '8 days'`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "edge-in", `'failed', 10, ${edge}, 500, 'http_500', ${edge} + interval '1 minute'`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        row(ORG_A, hookA, "edge-out", `'failed', 10, ${edge} - interval '1 hour', 500, 'http_500', ${edge} - interval '1 minute'`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at"),
        ...[1, 2, 3].map((n) => row(ORG_B, hookB, `b${n}`, `'failed', 10, now(), 503, 'http_503', now()`, "status, attempts, last_attempt_at, last_response_code, last_error, created_at")),
      ].join("\n"),
    );

    for (const who of ["adminA", "readerA"] as const) {
      as(who);
      const mine = await mods.hooks.loadNotificationWebhooks();
      if (!mine.ok) throw new Error("load");
      const hook = mine.webhooks.find((item) => item.id === hookA)!;
      // 센 것: sent · f404 · retry · 다시 보내기 · edge-in = 5, 그중 failed = f404 · edge-in = 2(멈춰서 닫힌 줄은 세지 않는다)
      expect(hook.recent7d).toEqual({ total: 5, failed: 2 });
      // 마지막 실패 = 다시 시도 대기 줄(응답 없음). 테스트 줄 · 멈춰서 닫힌 줄이 더 늦지만 고르지 않는다
      expect(hook.lastFailure).toMatchObject({ responseCode: null, errorCode: "address_not_allowed" });
      expect(Number.isNaN(Date.parse(hook.lastFailure!.at))).toBe(false);
      expect(Object.keys(hook.lastFailure!).sort()).toEqual(["at", "errorCode", "responseCode"]);
      const list = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed" });
      if (!list.ok) throw new Error("list");
      // 필터 숫자 = 목록 줄 수(30일 · failed, 테스트 포함): f404 · test-failed · closed · old · edge-in · edge-out
      expect(list.failedCount).toBe(6);
      expect(list.deliveries).toHaveLength(6);
      // 「전체」로 봐도 실패 필터 숫자는 같다
      expect(await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA })).toMatchObject({ ok: true, failedCount: 6 });
    }

    await psql(`update public.notification_webhook_deliveries set status = 'sent', last_error = null, last_response_code = 200 where organization_id = '${ORG_A}' and dedupe_key = 'retry'`);
    as("adminA");
    const after = await mods.hooks.loadNotificationWebhooks();
    if (!after.ok) throw new Error("load 2");
    expect(after.webhooks.find((item) => item.id === hookA)!.lastFailure).toMatchObject({ responseCode: 404, errorCode: "http_404" });

    as("adminB");
    const theirs = await mods.hooks.loadNotificationWebhooks();
    if (!theirs.ok) throw new Error("load B");
    expect(theirs.webhooks.find((item) => item.id === hookB)).toMatchObject({ recent7d: { total: 3, failed: 3 }, lastFailure: { responseCode: 503, errorCode: "http_503" } });
    const listB = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookB, filter: "failed" });
    expect(listB).toMatchObject({ ok: true, failedCount: 3 });
  });

  it("숫자 하나를 못 읽어도 목록 · 기록은 그대로 — 그 숫자만 비운다(null)", async () => {
    as("adminA");
    state.failRpc.add("notification_webhook_recent_stats");
    const mine = await mods.hooks.loadNotificationWebhooks();
    if (!mine.ok) throw new Error("load");
    const hook = mine.webhooks.find((item) => item.id === hookA)!;
    expect(hook.recent7d).toBeNull();
    expect(hook.lastFailure).toBeNull();
    expect(hook.subscriptions.length).toBeGreaterThan(0);
    state.failRpc.clear();

    state.failCountOn = "notification_webhook_deliveries";
    const list = await mods.hooks.listNotificationWebhookDeliveries({ channelId: hookA, filter: "failed" });
    if (!list.ok) throw new Error("list");
    expect(list.failedCount).toBeNull();
    expect(list.deliveries).toHaveLength(6);
  });

  const loggedFor = (id: string) => (state.activity as Array<{ action: string; targetId: string; metadata?: Record<string, unknown> }>).filter((entry) => entry.targetId === id);

  it("처음부터 끝까지(2xx) — 만들기(테스트 성공 · 키) → 사건 저장 → 켜기 → 목록. 활동 기록의 「추가」는 처음 켤 때 한 번", async () => {
    as("adminB");
    const made = await mods.hooks.createNotificationWebhook({ url: "https://hooks-b.example.test/ok/b-flow-address", displayName: "Flow" });
    if (!made.ok) throw new Error(`create: ${made.error}`);
    everSecret.push(made.secret);
    expect(made.test).toEqual({ sent: true, responseCode: 200, errorCode: null });
    expect(made.secret).toMatch(/^whsec_/);
    // 가짜 수신 서버가 서명된 테스트 이벤트를 받았다
    expect(hits).toHaveLength(1);
    expect(hits[0].path).toBe("/ok/b-flow-address");
    expect(JSON.parse(hits[0].body).type).toBe("webhook.test");
    expect(String(hits[0].headers["webhook-signature"])).toBe(
      mods.signWebhook(made.secret, String(hits[0].headers["webhook-id"]), Number(hits[0].headers["webhook-timestamp"]), hits[0].body),
    );
    expect((await hookRow(ORG_B, made.id))?.status).toBe("draft");
    // 초안을 만든 것만으로는 「추가」를 남기지 않는다
    expect(loggedFor(made.id)).toEqual([]);

    expect(await mods.channels.setChannelEvent({ channelId: made.id, eventKey: "reservation.new", enabled: true })).toMatchObject({ ok: true });
    expect(await mods.channels.saveChannelEventOptions({ channelId: made.id, eventKey: "reservation.new", buildingIds: [], locale: null, conditions: { minNights: 2 } })).toMatchObject({ ok: true });
    expect(loggedFor(made.id).filter((entry) => entry.action === "integration.channel_add")).toEqual([]);

    expect(await mods.hooks.activateNotificationWebhook(made.id)).toEqual({ ok: true });
    const adds = () => loggedFor(made.id).filter((entry) => entry.action === "integration.channel_add");
    expect(adds()).toHaveLength(1);
    expect(adds()[0].metadata).toMatchObject({ provider: "webhook", host: "hooks-b.example.test" });

    const listed = await mods.hooks.loadNotificationWebhooks();
    if (!listed.ok) throw new Error("load");
    const mine = listed.webhooks.find((hook) => hook.id === made.id)!;
    expect(mine).toMatchObject({ status: "active", displayName: "Flow", eventKeys: ["reservation.new"] });
    expect(mine.activatedAt).not.toBeNull();
    expect(mine.subscriptions).toEqual([{ eventKey: "reservation.new", buildingIds: [], scopeLost: false, locale: null, conditions: { minNights: 2 } }]);

    // 멈췄다 다시 켜도 「추가」는 늘지 않는다
    expect(await mods.hooks.pauseNotificationWebhook(made.id)).toEqual({ ok: true });
    expect(await mods.hooks.activateNotificationWebhook(made.id)).toEqual({ ok: true });
    expect(adds()).toHaveLength(1);
    // 켠 적 있는 웹훅을 지우면 「삭제」가 남는다
    expect(await mods.hooks.removeNotificationWebhook(made.id)).toEqual({ ok: true });
    expect(loggedFor(made.id).filter((entry) => entry.action === "integration.channel_remove")).toHaveLength(1);
  });

  it("한 번도 켜지 않은 초안을 지우면 활동 기록이 없다 — 직접 지우기 · 30분 청소 모두", async () => {
    as("adminB");
    const manual = await mods.hooks.createNotificationWebhook({ url: "https://hooks-b.example.test/ok/b-draft-one" });
    const stale = await mods.hooks.createNotificationWebhook({ url: "https://hooks-b.example.test/ok/b-draft-two" });
    if (!manual.ok || !stale.ok) throw new Error("create");
    everSecret.push(manual.secret, stale.secret);
    expect(await mods.hooks.removeNotificationWebhook(manual.id)).toEqual({ ok: true });
    expect(await hookRow(ORG_B, manual.id)).toBeNull();
    expect(loggedFor(manual.id)).toEqual([]);

    // 31분 지난 초안 — 청소가 지운다(created_at 은 트리거가 지키므로 시험에서만 끈다)
    await psql(`set session_replication_role = replica; update public.notification_webhooks set created_at = now() - interval '31 minutes' where channel_id = '${stale.id}';`);
    const before = state.activity.length;
    expect(Number((await psql(`select public.notification_webhook_drop_stale_drafts('${ORG_B}')`))[0])).toBe(1);
    expect(await hookRow(ORG_B, stale.id)).toBeNull();
    expect(loggedFor(stale.id)).toEqual([]);
    expect(state.activity.length).toBe(before);
  });

  it("한도는 켠 적 있는 웹훅만 — 켠 것 4 + 초안 2: 동시에 켜도 하나만 켜지고 하나는 limit. 5개가 차면 만들기는 테스트 전에 limit, 자동 중지 재개는 그대로", async () => {
    as("adminB");
    const direct = async (activate: boolean) => {
      const id = (await psql(`select channel_id from public.notification_webhook_create('${ORG_B}', 'Limit', 'hooks-b.example.test', 'ab12')`))[0];
      if (activate) expect(await psql(`select public.notification_webhook_set_status('${ORG_B}', '${id}', 'active')`)).toEqual(["active"]);
      return id;
    };
    // 켠 것: hookB + 3개 = 4
    expect(await psql(`select public.notification_webhook_set_status('${ORG_B}', '${hookB}', 'active')`)).toEqual(["active"]);
    for (let i = 0; i < 3; i += 1) await direct(true);
    const drafts = [await direct(false), await direct(false)];
    // 줄은 6개지만 켠 것은 4개 — 새로 만들 수 있다
    const extra = await mods.hooks.createNotificationWebhook({ url: "https://hooks-b.example.test/ok/b-limit-extra" });
    if (!extra.ok) throw new Error(`create under limit: ${extra.error}`);
    everSecret.push(extra.secret);

    const raced = await Promise.all(drafts.map((id) => mods.hooks.activateNotificationWebhook(id)));
    expect(raced.map((result) => (result.ok ? "ok" : result.error)).sort()).toEqual(["limit", "ok"]);
    const loser = drafts[raced.findIndex((result) => !result.ok)];
    expect(await hookRow(ORG_B, loser)).toMatchObject({ status: "draft", activated_at: null });
    expect(loggedFor(loser)).toEqual([]);
    expect(await mods.hooks.activateNotificationWebhook(extra.id)).toEqual({ ok: false, error: "limit" });

    // 켠 것이 5개 — 만들기는 바깥으로 테스트를 보내기 전에 limit
    hits.length = 0;
    expect(await mods.hooks.createNotificationWebhook({ url: "https://hooks-b.example.test/ok/b-limit-full" })).toEqual({ ok: false, error: "limit" });
    expect(hits).toHaveLength(0);

    // 자동 중지된 웹훅은 이미 자리를 가진 것 — 테스트 후 재개가 한도에 막히지 않는다
    expect(await psql(`select public.notification_webhook_set_status('${ORG_B}', '${hookB}', 'paused_auto', 'failing_3d')`)).toEqual(["paused_auto"]);
    expect(await mods.hooks.resumeNotificationWebhookAfterTest(hookB)).toMatchObject({ ok: true, resumed: true });
    expect((await hookRow(ORG_B, hookB))?.status).toBe("active");

    await psql(`delete from public.notification_channels where organization_id = '${ORG_B}' and provider = 'webhook' and id <> '${hookB}'`);
    await psql(`delete from public.notification_webhook_deliveries where organization_id = '${ORG_B}' and event_key = 'webhook.test'`);
  });

  it("지우기 — 웹훅 지우기 · 채널 지우기 모두 구독 · 기록 · Vault 값까지 지운다", async () => {
    as("adminA");
    const extra = await mods.hooks.createNotificationWebhook({ url: "https://hooks.example.test/ok/a-extra" });
    if (!extra.ok) throw new Error(`create extra: ${extra.error}`);
    hookA2 = extra.id;
    everSecret.push(extra.secret);
    const refs = async () => (await mods.db.from("organization_secret_refs").select("purpose, vault_secret_id").eq("organization_id", ORG_A).like("purpose", "webhook.%")).data ?? [];
    const allRefs = await refs();
    expect(allRefs.length).toBe(5); // 첫 웹훅 주소 · 키 · 예전 키 + 둘째 주소 · 키
    const vaultIds = allRefs.map((ref) => `'${ref.vault_secret_id}'`).join(", ");
    expect(Number((await psql(`select count(*) from vault.secrets where id in (${vaultIds})`))[0])).toBe(5);

    const viaChannel = await mods.channels.removeNotificationChannel(hookA2);
    note("removeNotificationChannel", "adminA", viaChannel);
    expect(viaChannel).toEqual({ ok: true });
    expect((await refs()).length).toBe(3);

    const removed = await mods.hooks.removeNotificationWebhook(hookA);
    note("removeNotificationWebhook", "adminA", removed);
    expect(removed).toEqual({ ok: true });
    expect(await refs()).toEqual([]);
    expect(Number((await psql(`select count(*) from vault.secrets where id in (${vaultIds})`))[0])).toBe(0);
    expect(await readSecret(ORG_A, `webhook.url.${refA}`)).toBeNull();
    for (const table of ["notification_webhooks", "notification_webhook_deliveries", "notification_channel_subscriptions", "notification_channels"] as const) {
      expect([table, (await mods.db.from(table).select("organization_id").eq("organization_id", ORG_A)).data]).toEqual([table, []]);
    }
    // 다른 회사 것은 그대로
    expect((await hookRow(ORG_B, hookB))?.channel_id).toBe(hookB);
  });

  it("활동 기록에 주소 경로 · 서명 키가 들어가지 않는다", () => {
    const logged = JSON.stringify(state.activity);
    expect(state.activity.length).toBeGreaterThan(5);
    for (const fragment of ["a1-first-address", "a2-second-address", "b-address", "a-extra", "b-flow-address", "b-draft", "b-limit", ...everSecret]) expect(logged.includes(fragment)).toBe(false);
  });
});
