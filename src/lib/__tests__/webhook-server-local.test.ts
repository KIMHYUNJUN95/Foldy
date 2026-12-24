import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { WebhookTransport } from "@/lib/net/webhook-post";
import { runWebhookPauseNotices, runWebhookQueue, type WebhookDeliveryDeps } from "@/lib/notification-channels/webhook-delivery";
import { buildWebhookBody } from "@/lib/notification-channels/webhook-payload";
import { generateWebhookSecret } from "@/lib/notification-channels/webhook-sign";

/**
 * 0-I D 웹훅 2단계(서버) — **로컬 Supabase 전용**. 서버의 보내기 코드(runWebhookQueue · runWebhookPauseNotices)를
 * 실제 DB 함수에 service_role 로 붙여 돌린다. 바깥으로는 나가지 않는다(연결은 시험용 transport 가 받아 적는다).
 * 주의: 가져가기는 제품 설계대로 회사를 가리지 않으므로, 로컬 대기열에 다른 세션 줄이 많으면 흔들릴 수 있다.
 * 가짜 회사 둘을 만들고 끝나면 지운다. 컨테이너 이름을 줄 때만 돈다.
 *   FOLDY_LOCAL_DB_CONTAINER=supabase_db_local-sb npx vitest run src/lib/__tests__/webhook-server-local.test.ts
 * 가져가기(claim)는 회사를 가리지 않는다 — 다른 로컬 웹훅 시험과 같이 돌릴 때는 `--no-file-parallelism` 으로 한 파일씩.
 */

const CONTAINER = process.env.FOLDY_LOCAL_DB_CONTAINER;
const run = promisify(execFile);

async function psql(sql: string): Promise<{ lines: string[]; error: string | null }> {
  try {
    const { stdout } = await run("docker", ["exec", "-i", CONTAINER!, "psql", "-U", "postgres", "-X", "-At", "-q", "-v", "ON_ERROR_STOP=1", "-c", sql]);
    return { lines: stdout.split("\n").filter(Boolean), error: null };
  } catch (error) {
    return { lines: [], error: (error as { stderr?: string }).stderr ?? String(error) };
  }
}

const literal = (value: unknown): string => {
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`;
  return `'${JSON.stringify(value).replace(/'/g, "''")}'::jsonb`;
};
const SET_RETURNING = new Set(["notification_webhook_claim", "notification_webhook_pending_pause_notices", "notification_webhook_enqueue", "notification_webhook_resend", "notification_webhook_create", "notification_webhook_recheck"]);

/** service_role 로 실제 함수를 부르는 얇은 rpc — 서버 코드가 쓰는 `service.rpc(name, args)` 꼴 그대로. */
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const named = Object.entries(args)
    .filter(([, value]) => value !== undefined && value !== null)
    .map(([key, value]) => `${key} => ${literal(value)}`)
    .join(", ");
  const sql = SET_RETURNING.has(name)
    ? `set role service_role; select coalesce(json_agg(t), '[]'::json) from public.${name}(${named}) t;`
    : `set role service_role; select to_json(public.${name}(${named}));`;
  const res = await psql(sql);
  if (res.error) return { data: null, error: { code: "XX000", message: res.error } };
  return { data: JSON.parse(res.lines.join("\n")), error: null };
}
const service = { rpc } as never;

describe.skipIf(!CONTAINER)("웹훅 서버 — 로컬 Supabase(실제 함수 · 실제 역할)", () => {
  const ORG_X = randomUUID();
  const ORG_Y = randomUUID();
  const hook: Record<string, { channelId: string; providerRef: string }> = {};
  const urls: Record<string, string> = {};
  const received: Array<{ host: string; body: string; id: string }> = [];
  let goneHost: string | null = null;

  const transport: WebhookTransport = async (url, _addresses, request) => {
    received.push({ host: url.hostname, body: request.body, id: String((request.headers as Record<string, string>)["webhook-id"]) });
    return { status: url.hostname === goneHost ? 410 : 200, retryAfter: null };
  };
  const secret = generateWebhookSecret();
  const deps: WebhookDeliveryDeps = {
    post: { resolve: async () => [{ address: "93.184.216.34", family: 4 as const }], transport, timeoutMs: 2_000 },
    readSecrets: async (_org, providerRef) => ({ url: urls[providerRef] ?? null, secret, previousSecret: null }),
  };
  const drain = () => runWebhookQueue(service, { deadline: Date.now() + 40_000, sendBudgetMs: 3_000, deps });
  const bodyFor = (label: string, org: { timezone: string; currencyCode: string }) =>
    buildWebhookBody({
      eventKey: "reservation.new",
      payload: { buildingName: label, roomLabel: "301", checkInDate: "2030-01-15" },
      occurredAt: new Date("2030-01-10T01:02:03Z"),
      org,
      includeBookingDetails: true,
      booking: { reservationNumber: `HM${label.replace(/\s/g, "").toUpperCase()}`, guestName: `${label} Guest`, amount: 420.5, adults: 2, children: 0, checkInDate: "2030-01-15", checkOutDate: "2030-01-17", channel: "Airbnb" },
    });

  beforeAll(async () => {
    const made = await psql(`
      insert into public.organizations (id, name, timezone, currency_code, country_code, default_locale) values
        ('${ORG_X}', 'Webhook Server Inn', 'Pacific/Auckland', 'NZD', 'NZ', 'en'),
        ('${ORG_Y}', 'Webhook Server Lodge', 'America/Los_Angeles', 'USD', 'US', 'en');`);
    expect(made.error).toBeNull();
    for (const [org, host] of [[ORG_X, "x.example.test"], [ORG_Y, "y.example.test"]] as const) {
      const created = await rpc("notification_webhook_create", { p_organization_id: org, p_display_name: "Ops", p_url_host: host, p_url_last4: "ab12", p_include_booking_details: true });
      expect(created.error).toBeNull();
      const row = created.data[0] as { channel_id: string; provider_ref: string };
      hook[org] = { channelId: row.channel_id, providerRef: row.provider_ref };
      urls[row.provider_ref] = `https://${host}/hook/ab12`;
      const on = await rpc("notification_webhook_set_status", { p_organization_id: org, p_channel_id: row.channel_id, p_status: "active" });
      expect(on.error).toBeNull();
    }
  }, 60_000);

  afterAll(async () => {
    await psql(`delete from public.organizations where id in ('${ORG_X}', '${ORG_Y}');`);
  }, 30_000);

  it("두 회사 — 각자 자기 주소로 자기 본문만 간다", async () => {
    for (const [org, label, locale] of [[ORG_X, "Harbor House", { timezone: "Pacific/Auckland", currencyCode: "NZD" }], [ORG_Y, "Canyon Lodge", { timezone: "America/Los_Angeles", currencyCode: "USD" }]] as const) {
      const queued = await rpc("notification_webhook_enqueue", { p_organization_id: org, p_channel_id: hook[org].channelId, p_event_key: "reservation.new", p_dedupe_key: "srv:1", p_payload: bodyFor(label, locale) });
      expect(queued.data[0].result).toBe("queued");
    }
    // 다른 회사의 채널 id 로는 넣을 수 없다
    const crossed = await rpc("notification_webhook_enqueue", { p_organization_id: ORG_X, p_channel_id: hook[ORG_Y].channelId, p_event_key: "reservation.new", p_dedupe_key: "srv:cross", p_payload: { type: "reservation.new" } });
    expect(crossed.data[0].result).toBe("unknown_channel");

    const summary = await drain();
    expect(summary).toMatchObject({ claimed: 2, sent: 2, failed: 0, unsent: 0 });
    const x = received.filter((r) => r.host === "x.example.test");
    const y = received.filter((r) => r.host === "y.example.test");
    expect(x).toHaveLength(1);
    expect(y).toHaveLength(1);
    expect(x[0].body).toContain("Harbor House Guest");
    expect(x[0].body).not.toContain("Canyon");
    expect(y[0].body).toContain("Canyon Lodge Guest");
    expect(y[0].body).not.toContain("Harbor");
    const state = await psql(`select organization_id, status, last_response_code, attempts from public.notification_webhook_deliveries where organization_id in ('${ORG_X}','${ORG_Y}') order by organization_id;`);
    expect(state.lines.sort()).toEqual([`${ORG_X}|sent|200|1`, `${ORG_Y}|sent|200|1`].sort());
  }, 60_000);

  it("「예약 정보 포함」을 끈 뒤 다시 보내기 — 저장된 본문에는 있어도 나가는 본문에는 없다 · webhook-id 는 같다", async () => {
    const off = await psql(`update public.notification_channels set include_booking_details = false where id = '${hook[ORG_X].channelId}' and organization_id = '${ORG_X}';`);
    expect(off.error).toBeNull();
    const first = received.find((r) => r.host === "x.example.test")!;
    const sentRow = await psql(`select id from public.notification_webhook_deliveries where organization_id = '${ORG_X}' and status = 'sent';`);
    // 다른 회사는 이 줄을 다시 보낼 수 없다
    const foreign = await rpc("notification_webhook_resend", { p_organization_id: ORG_Y, p_delivery_id: sentRow.lines[0] });
    expect(foreign.data[0].result).toBe("not_found");
    const again = await rpc("notification_webhook_resend", { p_organization_id: ORG_X, p_delivery_id: sentRow.lines[0] });
    expect(again.data[0].result).toBe("queued");
    received.length = 0;
    expect(await drain()).toMatchObject({ claimed: 1, sent: 1 });
    expect(received).toHaveLength(1);
    console.info("[report] resend body after turning booking details off:", received[0].body);
    expect(JSON.parse(received[0].body)).toEqual({
      type: "reservation.new",
      timestamp: "2030-01-10T01:02:03.000Z",
      data: { buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15", timezone: "Pacific/Auckland", currency: "NZD" },
    });
    expect(received[0].id).toBe(first.id);
    const stored = await psql(`select payload->'data' ? 'booking' from public.notification_webhook_deliveries where organization_id = '${ORG_X}' and is_resend;`);
    expect(stored.lines).toEqual(["t"]);
  }, 60_000);

  it("410 → 자동 중지 → 알림은 저장된 뒤에만 표시(멈춘 시각 글자 그대로)", async () => {
    goneHost = "y.example.test";
    received.length = 0;
    const queued = await rpc("notification_webhook_enqueue", { p_organization_id: ORG_Y, p_channel_id: hook[ORG_Y].channelId, p_event_key: "cleaning.completed", p_dedupe_key: "srv:gone", p_payload: { type: "cleaning.completed", timestamp: "2030-01-10T01:02:03.000Z", data: {} } });
    expect(queued.data[0].result).toBe("queued");
    expect(await drain()).toMatchObject({ claimed: 1, sent: 0, failed: 1 });
    const paused = await psql(`select status, paused_reason, pause_notified_at is null from public.notification_webhooks where channel_id = '${hook[ORG_Y].channelId}';`);
    expect(paused.lines).toEqual(["paused_auto|gone_410|t"]);

    const mine = (n: { organization_id: string }) => n.organization_id === ORG_X || n.organization_id === ORG_Y;
    // 저장 실패 → 표시 안 함
    const seenFail: unknown[] = [];
    await runWebhookPauseNotices(service, async (notice) => (mine(notice) && seenFail.push(notice), false));
    expect(seenFail).toHaveLength(1);
    const still = await psql(`select pause_notified_at is null from public.notification_webhooks where channel_id = '${hook[ORG_Y].channelId}';`);
    expect(still.lines).toEqual(["t"]);
    // 저장 성공 → 표시, 다음에는 다시 나오지 않는다
    const seenOk: Array<{ organization_id: string; channel_id: string; paused_reason: string }> = [];
    await runWebhookPauseNotices(service, async (notice) => (mine(notice) ? (seenOk.push(notice), true) : false));
    expect(seenOk).toMatchObject([{ organization_id: ORG_Y, channel_id: hook[ORG_Y].channelId, paused_reason: "gone_410" }]);
    const marked = await psql(`select pause_notified_at is not null from public.notification_webhooks where channel_id = '${hook[ORG_Y].channelId}';`);
    expect(marked.lines).toEqual(["t"]);
    const seenAgain: unknown[] = [];
    await runWebhookPauseNotices(service, async (notice) => (mine(notice) && seenAgain.push(notice), false));
    expect(seenAgain).toHaveLength(0);
    // 멈춘 웹훅에는 새 사건이 들어가지 않는다
    const blocked = await rpc("notification_webhook_enqueue", { p_organization_id: ORG_Y, p_channel_id: hook[ORG_Y].channelId, p_event_key: "cleaning.completed", p_dedupe_key: "srv:after", p_payload: { type: "cleaning.completed" } });
    expect(blocked.data[0].result).toBe("not_sent");
  }, 60_000);

  it("로그인한 직원(authenticated)은 기록 · 웹훅 표를 직접 읽지 못한다 · 함수도 못 부른다", async () => {
    const claims = JSON.stringify({ sub: randomUUID(), role: "authenticated" });
    const asUser = (sql: string) => psql(`set role authenticated; set request.jwt.claims = '${claims}'; ${sql}`);
    for (const table of ["notification_webhook_deliveries", "notification_webhook_daily_counts"]) {
      const read = await asUser(`select count(*) from public.${table};`);
      expect(read.error ?? "").toMatch(/permission denied/);
    }
    // 웹훅 표는 읽기 권한이 있지만(RLS), 그 회사 사람이 아니면 한 줄도 안 보인다 · 쓰기는 못 한다
    const outsider = await asUser(`select count(*) from public.notification_webhooks where organization_id in ('${ORG_X}', '${ORG_Y}');`);
    expect(outsider.lines).toEqual(["0"]);
    expect((await asUser(`update public.notification_webhooks set status = 'active' where organization_id = '${ORG_Y}';`)).error ?? "").toMatch(/permission denied/);
    for (const call of [
      `select * from public.notification_webhook_claim(5, 2, 60);`,
      `select * from public.notification_webhook_resend('${ORG_X}', '${randomUUID()}');`,
      `select * from public.notification_webhook_pending_pause_notices(5);`,
    ]) {
      expect((await asUser(call)).error ?? "").toMatch(/permission denied/);
    }
    expect((await psql(`set role anon; select count(*) from public.notification_webhook_deliveries;`)).error ?? "").toMatch(/permission denied/);
  }, 60_000);

  const enqueueX = async (key: string) => {
    const queued = await rpc("notification_webhook_enqueue", { p_organization_id: ORG_X, p_channel_id: hook[ORG_X].channelId, p_event_key: "cleaning.completed", p_dedupe_key: key, p_payload: { type: "cleaning.completed", data: {} } });
    expect(queued.error).toBeNull();
    return queued.data[0] as { result: string; delivery_id: string | null };
  };
  type Claimed = { id: string; channel_id: string; lease_token: string; attempts: number };
  const mineOf = (data: Claimed[]) => data.filter((r) => r.channel_id === hook[ORG_X].channelId);
  const clearX = () => psql(`delete from public.notification_webhook_deliveries where organization_id = '${ORG_X}';`);

  it("가져가기 — 임대 중인 줄 수를 웹훅 몫에서 뺀다 · 끝난 임대는 세지 않는다 · p_only 는 몫과 상관없이", async () => {
    await clearX();
    const ids: string[] = [];
    for (let i = 0; i < 6; i += 1) ids.push((await enqueueX(`quota:${i}`)).delivery_id!);
    const first = mineOf((await rpc("notification_webhook_claim", { p_limit: 10, p_per_webhook: 2 })).data);
    expect(first).toHaveLength(2);
    // 두 줄이 임대 중 → 겹쳐 도는 다른 크론은 이 웹훅에서 더 집지 못한다
    expect(mineOf((await rpc("notification_webhook_claim", { p_limit: 10, p_per_webhook: 2 })).data)).toHaveLength(0);
    // 테스트 · 지금 다시 보내기(p_only)는 몫과 상관없이 집힌다
    const leased = new Set(first.map((r) => r.id));
    const other = ids.find((id) => !leased.has(id))!;
    const only = mineOf((await rpc("notification_webhook_claim", { p_limit: 1, p_only: other })).data);
    expect(only.map((r) => r.id)).toEqual([other]);
    // 하나를 끝내면 한 자리가 난다
    expect((await rpc("notification_webhook_finish", { p_id: first[0].id, p_lease_token: first[0].lease_token, p_response_code: 200 })).data).toBe("sent");
    expect((await rpc("notification_webhook_finish", { p_id: other, p_lease_token: only[0].lease_token, p_response_code: 200 })).data).toBe("sent");
    expect(mineOf((await rpc("notification_webhook_claim", { p_limit: 10, p_per_webhook: 2 })).data)).toHaveLength(1);
    // 임대가 끝난 줄은 세지 않는다 → 두 줄 모두 임대가 끝나면 다시 두 자리
    await psql(`update public.notification_webhook_deliveries set lease_expires_at = now() - interval '1 second' where organization_id = '${ORG_X}' and lease_token is not null;`);
    expect(mineOf((await rpc("notification_webhook_claim", { p_limit: 10, p_per_webhook: 2 })).data)).toHaveLength(2);
    await clearX();
  }, 60_000);

  it("보내기 직전 다시 확인 — 그사이 멈추면 보내지 않고 닫는다 · 「예약 정보 포함」은 지금 값 · 미루기는 시도 수를 쓰지 않는다", async () => {
    await clearX();
    await enqueueX("recheck:1");
    await enqueueX("recheck:2");
    const claimed = mineOf((await rpc("notification_webhook_claim", { p_limit: 10, p_per_webhook: 2 })).data);
    expect(claimed).toHaveLength(2);
    await psql(`update public.notification_channels set include_booking_details = true where id = '${hook[ORG_X].channelId}' and organization_id = '${ORG_X}';`);
    expect((await rpc("notification_webhook_recheck", { p_id: claimed[0].id, p_lease_token: claimed[0].lease_token })).data).toEqual([{ state: "ok", include_booking_details: true }]);
    await psql(`update public.notification_channels set include_booking_details = false where id = '${hook[ORG_X].channelId}' and organization_id = '${ORG_X}';`);
    expect((await rpc("notification_webhook_recheck", { p_id: claimed[0].id, p_lease_token: claimed[0].lease_token })).data).toEqual([{ state: "ok", include_booking_details: false }]);
    expect((await rpc("notification_webhook_recheck", { p_id: claimed[0].id, p_lease_token: randomUUID() })).data[0].state).toBe("stale");
    // 미루기 — 시도 수를 되돌리고 임대를 푼다
    expect((await rpc("notification_webhook_defer", { p_id: claimed[0].id, p_lease_token: claimed[0].lease_token, p_delay_seconds: 60 })).data).toBe("deferred");
    expect((await psql(`select status, attempts, lease_token is null, next_attempt_at > now() from public.notification_webhook_deliveries where id = '${claimed[0].id}';`)).lines).toEqual(["pending|0|t|t"]);
    // 멈춘 뒤의 다시 확인 — 임대 중이던 줄은 보내지 않고 닫는다(멈출 때 임대 중인 줄은 그대로 남는다)
    expect((await rpc("notification_webhook_set_status", { p_organization_id: ORG_X, p_channel_id: hook[ORG_X].channelId, p_status: "paused" })).data).toBe("paused");
    expect((await rpc("notification_webhook_recheck", { p_id: claimed[1].id, p_lease_token: claimed[1].lease_token })).data[0].state).toBe("closed");
    expect((await psql(`select status, attempts, last_error, lease_token is null from public.notification_webhook_deliveries where id = '${claimed[1].id}';`)).lines).toEqual(["not_sent|0|webhook_paused|t"]);
    await clearX();
  }, 60_000);

  it("멈춘 웹훅의 「보내지 않음」 기록은 하루 한도를 쓰지 않는다", async () => {
    const count = async () => (await psql(`select coalesce(sum(delivery_count), 0) from public.notification_webhook_daily_counts where organization_id = '${ORG_X}';`)).lines[0];
    const before = await count();
    expect((await enqueueX("nolimit:1")).result).toBe("not_sent");
    expect(await count()).toBe(before);
    expect((await rpc("notification_webhook_set_status", { p_organization_id: ORG_X, p_channel_id: hook[ORG_X].channelId, p_status: "active" })).data).toBe("active");
    expect((await enqueueX("nolimit:2")).result).toBe("queued");
    expect(Number(await count())).toBe(Number(before) + 1);
    await clearX();
  }, 60_000);

  it("상태 바꾸기는 그 회사의 웹훅만 — 다른 회사 id 로는 not_found, 줄도 그대로", async () => {
    expect((await rpc("notification_webhook_set_status", { p_organization_id: ORG_Y, p_channel_id: hook[ORG_X].channelId, p_status: "paused" })).data).toBe("not_found");
    expect((await psql(`select status from public.notification_webhooks where channel_id = '${hook[ORG_X].channelId}';`)).lines).toEqual(["active"]);
  }, 60_000);

  it("service_role 이 새 표 3개에 가진 권한은 읽기 · 넣기 · 고치기 · 지우기뿐", async () => {
    for (const table of ["notification_webhooks", "notification_webhook_deliveries", "notification_webhook_daily_counts"]) {
      const res = await psql(`select string_agg(p || '=' || has_table_privilege('service_role', 'public.${table}', p)::text, ',' order by p) from unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p;`);
      expect([table, res.lines[0]]).toEqual([table, "DELETE=true,INSERT=true,REFERENCES=false,SELECT=true,TRIGGER=false,TRUNCATE=false,UPDATE=true"]);
    }
    expect((await psql(`set role service_role; truncate public.notification_webhook_daily_counts;`)).error ?? "").toMatch(/permission denied/);
  }, 60_000);

  it("테스트 보내기 제한 — 기존 제한기에 webhook_test 종류(회사 단위 1분 5번)", async () => {
    const key = randomUUID().replace(/-/g, "").repeat(2);
    const take = () => psql(`set role service_role; select public.take_rate_limit('webhook_test', 'user', '${key}', null, 60, 5, 1000);`);
    for (let i = 0; i < 5; i += 1) expect((await take()).lines).toEqual(["0"]);
    const sixth = await take();
    expect(sixth.error).toBeNull();
    expect(Number(sixth.lines[0])).toBeGreaterThan(0);
    await psql(`delete from public.auth_attempts where action = 'webhook_test' and key_hash = '${key}';`);
  }, 60_000);
});
