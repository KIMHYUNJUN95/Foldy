import { randomUUID } from "node:crypto";
import { createServer, request as httpRequest, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { WebhookTransport } from "@/lib/net/webhook-post";
import {
  runWebhookPauseNotices,
  runWebhookQueue,
  sendClaimedWebhook,
  type ClaimedWebhookDelivery,
  type WebhookDeliveryDeps,
} from "@/lib/notification-channels/webhook-delivery";
import { buildWebhookBody } from "@/lib/notification-channels/webhook-payload";
import { generateWebhookSecret, signWebhook } from "@/lib/notification-channels/webhook-sign";

/**
 * 0-I D 웹훅 2단계(서버) — 로컬 가짜 수신 서버(127.0.0.1)로 실제 HTTP 를 주고받는다. 바깥으로는 나가지 않는다.
 * 주소 검사는 끄지 않는다 — 이름은 가짜 공인 주소로 풀리고(검사 통과), 연결만 시험용 transport 가 로컬 서버로 돌린다.
 */

type Hit = { path: string; headers: Record<string, string | string[] | undefined>; body: string; at: number };
const hits: Hit[] = [];
let server: Server;
let port = 0;
let slowMs = 1_500;

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const path = req.url ?? "";
      hits.push({ path, headers: req.headers, body, at: Date.now() });
      if (path.startsWith("/ok")) return void res.writeHead(200).end("ok");
      if (path.startsWith("/slow")) return void setTimeout(() => res.writeHead(200).end("late"), slowMs);
      if (path.startsWith("/redirect")) return void res.writeHead(302, { location: `http://127.0.0.1:${port}/followed` }).end();
      if (path.startsWith("/gone")) return void res.writeHead(410).end();
      if (path.startsWith("/busy")) return void res.writeHead(429, { "retry-after": "120" }).end();
      if (path.startsWith("/big")) return void res.writeHead(200).end("x".repeat(2_000_000));
      return void res.writeHead(500).end("boom");
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = (server.address() as AddressInfo).port;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});
beforeEach(() => {
  hits.length = 0;
  slowMs = 1_500;
});

/** 검사를 통과한 주소 대신 로컬 수신 서버로 보낸다. 응답 본문은 읽지 않는다. */
const localTransport: WebhookTransport = (url, _addresses, request) =>
  new Promise((resolve, reject) => {
    const req = httpRequest(
      { host: "127.0.0.1", port, path: `${url.pathname}${url.search}`, method: "POST", headers: request.headers, signal: request.signal },
      (res) => {
        const retryAfter = res.headers["retry-after"];
        resolve({ status: res.statusCode ?? 0, retryAfter: typeof retryAfter === "string" ? retryAfter : null });
        res.destroy();
      },
    );
    req.on("error", reject);
    req.end(request.body);
  });

const SECRET = generateWebhookSecret();
const publicResolve = async () => [{ address: "93.184.216.34", family: 4 as const }];

function depsFor(urls: Record<string, string>, timeoutMs = 600): WebhookDeliveryDeps {
  return {
    post: { resolve: publicResolve, transport: localTransport, timeoutMs },
    readSecrets: async (_org, providerRef) => ({ url: urls[providerRef] ?? null, secret: SECRET, previousSecret: null }),
  };
}

function row(providerRef: string, patch: Partial<ClaimedWebhookDelivery> = {}): ClaimedWebhookDelivery {
  return {
    id: randomUUID(),
    organization_id: "00000000-0000-4000-8000-0000000000aa",
    channel_id: `ch-${providerRef}`,
    provider_ref: providerRef,
    secret_rotated_at: null,
    event_key: "cleaning.completed",
    webhook_id: `msg_${randomUUID().replace(/-/g, "")}`,
    payload: { type: "cleaning.completed", timestamp: "2030-01-10T01:02:03.000Z", data: { buildingName: "Harbor House", timezone: "Pacific/Auckland", currency: "NZD" } },
    attempts: 1,
    lease_token: randomUUID(),
    created_at: new Date().toISOString(),
    include_booking_details: false,
    ...patch,
  } as ClaimedWebhookDelivery;
}

/** 대기열 흉내 — claim 은 웹훅을 돌아가며 한 번에 웹훅당 p_per_webhook 줄까지, finish 는 받은 값을 적는다. */
/**
 * DB 함수 흉내. claim 은 실제 SQL 과 같은 규칙 — 웹훅당 몫에서 「지금 임대 중이고 아직 끝나지 않은」 그 웹훅의 줄 수를 뺀다
 * (겹쳐 도는 크론 사이에서도 웹훅당 동시 2건).
 */
function fakeQueue(
  rows: ClaimedWebhookDelivery[],
  options: { ignoreLeases?: boolean; recheck?: (id: string) => { state: string; include_booking_details: boolean } } = {},
) {
  const pending = [...rows];
  const deferred: string[] = [];
  const rechecked: string[] = [];
  const finished: Array<{ id: string; code: number | null; error: string | null; retryAfter: number | null; at: number }> = [];
  const claims: number[] = [];
  const leasedChannel = new Map<string, string>();
  const leasedCount = (channelId: string) => [...leasedChannel.values()].filter((c) => c === channelId).length;
  const service = {
    rpc: async (name: string, args: Record<string, unknown>) => {
      if (name === "notification_webhook_claim") {
        const limit = Number(args.p_limit ?? 20);
        const per = Number(args.p_per_webhook ?? 5);
        const taken: ClaimedWebhookDelivery[] = [];
        const count = new Map<string, number>();
        const quota = new Map<string, number>();
        for (const candidate of pending) if (!quota.has(candidate.channel_id)) quota.set(candidate.channel_id, per - (options.ignoreLeases ? 0 : leasedCount(candidate.channel_id)));
        for (let round = 0; round < per && taken.length < limit; round += 1) {
          const seen = new Set<string>();
          for (const candidate of [...pending]) {
            if (taken.length >= limit) break;
            if (seen.has(candidate.channel_id) || (count.get(candidate.channel_id) ?? 0) >= (quota.get(candidate.channel_id) ?? 0)) continue;
            seen.add(candidate.channel_id);
            count.set(candidate.channel_id, (count.get(candidate.channel_id) ?? 0) + 1);
            taken.push(candidate);
            pending.splice(pending.indexOf(candidate), 1);
          }
        }
        for (const row of taken) leasedChannel.set(row.id, row.channel_id);
        claims.push(taken.length);
        return { data: taken, error: null };
      }
      if (name === "notification_webhook_finish") {
        const code = (args.p_response_code as number | undefined) ?? null;
        leasedChannel.delete(String(args.p_id));
        finished.push({ id: String(args.p_id), code, error: (args.p_error as string | undefined) ?? null, retryAfter: (args.p_retry_after_seconds as number | undefined) ?? null, at: Date.now() });
        return { data: code !== null && code >= 200 && code < 300 ? "sent" : code === 410 ? "failed" : "retry_wait", error: null };
      }
      if (name === "notification_webhook_recheck") {
        rechecked.push(String(args.p_id));
        const state = options.recheck?.(String(args.p_id)) ?? { state: "ok", include_booking_details: false };
        if (state.state !== "ok") leasedChannel.delete(String(args.p_id));
        return { data: [state], error: null };
      }
      if (name === "notification_webhook_defer") {
        leasedChannel.delete(String(args.p_id));
        deferred.push(String(args.p_id));
        return { data: "deferred", error: null };
      }
      throw new Error(`unexpected rpc ${name}`);
    },
  };
  return { service: service as never, finished, claims, pending, deferred, rechecked };
}

describe("웹훅 보내기 — 로컬 수신 서버", () => {
  it("2xx — 서명 헤더가 본문과 맞고, 본문은 대기열 그대로", async () => {
    const delivery = row("wh_ok");
    const outcome = await sendClaimedWebhook(delivery, depsFor({ wh_ok: "https://hooks.example.test/ok" }));
    expect(outcome).toEqual({ ok: true, responseCode: 200, error: null, retryAfterSeconds: null });
    expect(hits).toHaveLength(1);
    const hit = hits[0];
    expect(hit.headers["webhook-id"]).toBe(delivery.webhook_id);
    expect(hit.headers["content-type"]).toBe("application/json");
    expect(JSON.parse(hit.body)).toEqual(delivery.payload);
    expect(hit.headers["webhook-signature"]).toBe(signWebhook(SECRET, delivery.webhook_id, Number(hit.headers["webhook-timestamp"]), hit.body));
  });

  it("키를 바꾼 지 24시간 안 — 새 · 예전 키 두 서명", async () => {
    const previous = generateWebhookSecret();
    const delivery = row("wh_ok", { secret_rotated_at: new Date(Date.now() - 3_600_000).toISOString() });
    const deps: WebhookDeliveryDeps = {
      ...depsFor({}),
      readSecrets: async (_org, _ref, withPrevious) => ({ url: "https://hooks.example.test/ok", secret: SECRET, previousSecret: withPrevious ? previous : null }),
    };
    await sendClaimedWebhook(delivery, deps);
    const signatures = String(hits[0].headers["webhook-signature"]).split(" ");
    const ts = Number(hits[0].headers["webhook-timestamp"]);
    expect(signatures).toEqual([signWebhook(SECRET, delivery.webhook_id, ts, hits[0].body), signWebhook(previous, delivery.webhook_id, ts, hits[0].body)]);
  });

  it("「예약 정보 포함」을 끈 뒤의 다시 시도 — 대기열에는 예약 칸이 있어도 나가는 본문에는 없다", async () => {
    const stored = buildWebhookBody({
      eventKey: "reservation.new",
      payload: { buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15" },
      occurredAt: new Date("2030-01-10T01:02:03Z"),
      org: { timezone: "Pacific/Auckland", currencyCode: "NZD" },
      includeBookingDetails: true,
      booking: { reservationNumber: "HMTEST12345", guestName: "Sample Guest", amount: 420.5, adults: 2, children: 1, checkInDate: "2030-01-15", checkOutDate: "2030-01-17", channel: "Airbnb" },
    });
    const urls = { wh_ok: "https://hooks.example.test/ok" };
    // 켜져 있을 때의 첫 시도
    await sendClaimedWebhook(row("wh_ok", { event_key: "reservation.new", payload: stored as never, include_booking_details: true }), depsFor(urls));
    expect(JSON.parse(hits[0].body).data.booking.guestName).toBe("Sample Guest");
    // 끈 뒤 같은 줄의 다시 시도(claim 이 지금 설정 false 를 준다)
    await sendClaimedWebhook(row("wh_ok", { event_key: "reservation.new", payload: stored as never, include_booking_details: false, attempts: 2 }), depsFor(urls));
    const sent = JSON.parse(hits[1].body);
    console.info("[report] body after turning booking details off:", hits[1].body);
    expect(sent).toEqual({
      type: "reservation.new",
      timestamp: "2030-01-10T01:02:03.000Z",
      data: { buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15", timezone: "Pacific/Auckland", currency: "NZD" },
    });
    for (const leak of ["Sample Guest", "HMTEST12345", "420.5", "adults"]) expect(hits[1].body).not.toContain(leak);
  });

  it("3xx — 따라가지 않는다", async () => {
    const outcome = await sendClaimedWebhook(row("wh_r"), depsFor({ wh_r: "https://hooks.example.test/redirect" }));
    expect(outcome).toEqual({ ok: false, responseCode: 302, error: "http_302", retryAfterSeconds: null });
    expect(hits.map((hit) => hit.path)).toEqual(["/redirect"]);
  });

  it("410 · 429(Retry-After) · 500 — 코드와 기다릴 초를 그대로 넘긴다", async () => {
    const urls = { wh_g: "https://hooks.example.test/gone", wh_b: "https://hooks.example.test/busy", wh_f: "https://hooks.example.test/fail" };
    expect(await sendClaimedWebhook(row("wh_g"), depsFor(urls))).toEqual({ ok: false, responseCode: 410, error: "http_410", retryAfterSeconds: null });
    expect(await sendClaimedWebhook(row("wh_b"), depsFor(urls))).toEqual({ ok: false, responseCode: 429, error: "http_429", retryAfterSeconds: 120 });
    expect(await sendClaimedWebhook(row("wh_f"), depsFor(urls))).toEqual({ ok: false, responseCode: 500, error: "http_500", retryAfterSeconds: null });
  });

  it("느린 주소 — 시간 제한에서 끊는다(운영 값은 10초, 여기서는 줄여서)", async () => {
    const started = Date.now();
    const outcome = await sendClaimedWebhook(row("wh_s"), depsFor({ wh_s: "https://hooks.example.test/slow" }, 300));
    const took = Date.now() - started;
    expect(outcome).toEqual({ ok: false, responseCode: null, error: "timeout", retryAfterSeconds: null });
    expect(took).toBeGreaterThanOrEqual(280);
    expect(took).toBeLessThan(1_000);
  });

  it("큰 응답 본문은 읽지 않는다 — 상태만 보고 끊는다", async () => {
    const started = Date.now();
    const outcome = await sendClaimedWebhook(row("wh_big"), depsFor({ wh_big: "https://hooks.example.test/big" }));
    expect(outcome.ok).toBe(true);
    expect(Date.now() - started).toBeLessThan(500);
  });

  it("주소 · 서명 키가 없거나 본문이 깨졌으면 보내지 않는다", async () => {
    expect((await sendClaimedWebhook(row("wh_none"), depsFor({}))).error).toBe("url_missing");
    expect((await sendClaimedWebhook(row("wh_ok", { payload: "broken" as never }), depsFor({ wh_ok: "https://hooks.example.test/ok" }))).error).toBe("invalid_payload");
    const noSecret: WebhookDeliveryDeps = { ...depsFor({}), readSecrets: async () => ({ url: "https://hooks.example.test/ok", secret: null, previousSecret: null }) };
    expect((await sendClaimedWebhook(row("wh_ok"), noSecret)).error).toBe("secret_missing");
    expect(hits).toHaveLength(0);
  });

  it("내부망으로 풀리는 주소 — 저장된 웹훅도 보낼 때마다 막는다", async () => {
    const deps = depsFor({ wh_in: "https://internal.example.test/ok" });
    deps.post = { ...deps.post, resolve: async () => [{ address: "10.0.0.8", family: 4 as const }] };
    expect((await sendClaimedWebhook(row("wh_in"), deps)).error).toBe("blocked_address");
    expect(hits).toHaveLength(0);
  });
});

describe("웹훅 대기열 — 작업자 방식", () => {
  it("느린 주소 1개 + 빠른 웹훅 여러 개 — 빠른 것들이 먼저 끝난다", async () => {
    slowMs = 5_000;
    const urls: Record<string, string> = { wh_slow: "https://slow.example.test/slow" };
    const rows: ClaimedWebhookDelivery[] = [];
    for (let i = 0; i < 6; i += 1) rows.push(row("wh_slow"));
    for (let org = 0; org < 5; org += 1) {
      urls[`wh_fast${org}`] = `https://fast${org}.example.test/ok/${org}`;
      for (let i = 0; i < 4; i += 1) rows.push(row(`wh_fast${org}`, { organization_id: `00000000-0000-4000-8000-00000000000${org}` }));
    }
    const slowIds = new Set(rows.filter((r) => r.provider_ref === "wh_slow").map((r) => r.id));
    const queue = fakeQueue(rows);
    const started = Date.now();
    let maxSlowActive = 0;
    let slowActive = 0;
    const deps = depsFor(urls, 700);
    const transport = deps.post!.transport!;
    deps.post!.transport = async (url, addresses, request) => {
      const slow = url.pathname.startsWith("/slow");
      if (slow) maxSlowActive = Math.max(maxSlowActive, ++slowActive);
      try {
        return await transport(url, addresses, request);
      } finally {
        if (slow) slowActive -= 1;
      }
    };
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 30_000, sendBudgetMs: 1_000, deps });
    const total = Date.now() - started;
    const fastDone = Math.max(...queue.finished.filter((f) => !slowIds.has(f.id)).map((f) => f.at)) - started;
    const slowFirst = Math.min(...queue.finished.filter((f) => slowIds.has(f.id)).map((f) => f.at)) - started;
    const slowDone = Math.max(...queue.finished.filter((f) => slowIds.has(f.id)).map((f) => f.at)) - started;
    console.info(`[report] fast 20 rows done at ${fastDone}ms · slow first ${slowFirst}ms · slow 6 rows done at ${slowDone}ms · total ${total}ms`);
    expect(summary).toMatchObject({ claimed: 26, sent: 20, retried: 6, unsent: 0 });
    expect(fastDone).toBeLessThan(slowFirst);
    expect(fastDone).toBeLessThan(600);
    expect(maxSlowActive).toBeLessThanOrEqual(2);
    // 느린 줄 6개 = 2개씩 3번 × 시간 제한 0.7초
    expect(slowDone).toBeGreaterThanOrEqual(2_000);
    expect(queue.finished.filter((f) => slowIds.has(f.id)).every((f) => f.code === null && f.error === "timeout")).toBe(true);
  }, 20_000);

  it("느린 웹훅에 60줄이 밀려 있어도 빠른 웹훅 200줄은 모두 나간다 — 집었는데 안 보낸 줄 없음(시간 1/20)", async () => {
    slowMs = 5_000;
    const urls: Record<string, string> = { wh_slow: "https://slow.example.test/slow" };
    const rows: ClaimedWebhookDelivery[] = [];
    for (let i = 0; i < 60; i += 1) rows.push(row("wh_slow"));
    for (let org = 0; org < 20; org += 1) {
      urls[`wh_fast${org}`] = `https://fast${org}.example.test/ok/${org}`;
      for (let i = 0; i < 10; i += 1) rows.push(row(`wh_fast${org}`, { organization_id: `00000000-0000-4000-8000-0000000001${String(org).padStart(2, "0")}` }));
    }
    const slowIds = new Set(rows.filter((r) => r.provider_ref === "wh_slow").map((r) => r.id));
    const queue = fakeQueue(rows);
    // 운영 값의 1/20: 시간 제한 10초 → 0.5초, 한 번 도는 시간 50초 → 2.5초, 보내기 하나의 몫 12초 → 0.6초
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 2_500, sendBudgetMs: 600, deps: depsFor(urls, 500) });
    const fastSent = queue.finished.filter((f) => !slowIds.has(f.id) && f.code === 200).length;
    const slowTried = queue.finished.filter((f) => slowIds.has(f.id)).length;
    console.info(`[report] starvation: fast ${fastSent}/200 · slow tried ${slowTried}/60 · claimed ${summary.claimed} · finished ${queue.finished.length} · unsent ${summary.unsent}`);
    expect(fastSent).toBe(200);
    expect(summary.unsent).toBe(0);
    expect(summary.claimed).toBe(queue.finished.length);
    expect(slowTried).toBeGreaterThanOrEqual(2);
    expect(queue.pending.every((r) => slowIds.has(r.id))).toBe(true);
  }, 20_000);

  it("기다렸다 나가는 줄은 보내기 직전에 다시 묻는다 — 그사이 멈춘 웹훅은 보내지 않고, 예약 칸은 지금 값으로 거른다", async () => {
    slowMs = 200;
    const booking = { reservationNumber: "HMTEST12345", guestName: "Sample Guest" };
    const payload = { type: "reservation.new", timestamp: "2030-01-10T01:02:03.000Z", data: { buildingName: "Harbor House", booking } };
    const make = (ref: string) => row(ref, { event_key: "reservation.new", payload: payload as never, include_booking_details: true });
    // 웹훅마다 4줄 — 앞 2줄은 바로 나가고(느린 응답), 뒤 2줄은 메모리에서 기다린다(임대를 세지 않던 예전 DB 꼴을 흉내)
    const rows = [...Array.from({ length: 4 }, () => make("wh_a")), ...Array.from({ length: 4 }, () => make("wh_b"))];
    const waitedA = new Set(rows.slice(2, 4).map((r) => r.id));
    const waitedB = new Set(rows.slice(6, 8).map((r) => r.id));
    const queue = fakeQueue(rows, {
      ignoreLeases: true,
      // 기다리는 사이: wh_a 는 멈췄고, wh_b 는 「예약 정보 포함」을 껐다
      recheck: (id) => (waitedA.has(id) ? { state: "closed", include_booking_details: false } : { state: "ok", include_booking_details: false }),
    });
    const summary = await runWebhookQueue(queue.service, {
      deadline: Date.now() + 20_000,
      sendBudgetMs: 1_000,
      deps: depsFor({ wh_a: "https://a.example.test/slow/a", wh_b: "https://b.example.test/slow/b" }, 2_000),
    });
    expect(summary).toMatchObject({ claimed: 8, sent: 6, closed: 2, unsent: 0 });
    // 바로 시작한 4줄은 다시 묻지 않는다(claim 이 방금 확인한 값) — 기다린 4줄만
    expect(new Set(queue.rechecked)).toEqual(new Set([...waitedA, ...waitedB]));
    expect(hits.filter((h) => h.path.startsWith("/slow/a"))).toHaveLength(2);
    const sentB = hits.filter((h) => h.path.startsWith("/slow/b")).map((h) => JSON.parse(h.body).data.booking);
    expect(sentB.filter((b) => b !== undefined)).toHaveLength(2);
    expect(sentB.filter((b) => b === undefined)).toHaveLength(2);
    expect(queue.finished.some((f) => waitedA.has(f.id))).toBe(false);
  }, 20_000);

  it("주소 · 서명 키 읽기 오류 — 캐시하지 않고, 그 줄은 시도 수를 쓰지 않고 미룬다", async () => {
    const rows = [row("wh_flaky"), row("wh_flaky"), row("wh_flaky"), row("wh_flaky")];
    const queue = fakeQueue(rows);
    let reads = 0;
    const deps = depsFor({});
    deps.readSecrets = async () => {
      reads += 1;
      if (reads === 1) throw new Error("vault down");
      return { url: "https://ok.example.test/ok", secret: SECRET, previousSecret: null };
    };
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 20_000, sendBudgetMs: 1_000, perWebhook: 1, deps });
    // 첫 줄만 미뤄지고(끝내기 = finish 로 적지 않는다 → 시도 수 · 실패 표시 없음), 다음 줄부터는 다시 읽어 나간다
    expect(summary).toMatchObject({ claimed: 4, postponed: 1, sent: 3, retried: 0, failed: 0 });
    expect(queue.deferred).toEqual([rows[0].id]);
    expect(queue.finished.map((f) => f.id)).toEqual(rows.slice(1).map((r) => r.id));
    expect(queue.finished.every((f) => f.code === 200)).toBe(true);
    expect(reads).toBe(2);
  }, 20_000);

  it("전체 동시 상한을 넘지 않는다", async () => {
    slowMs = 150;
    const urls: Record<string, string> = {};
    const rows: ClaimedWebhookDelivery[] = [];
    for (let i = 0; i < 12; i += 1) {
      urls[`wh_${i}`] = `https://h${i}.example.test/slow/${i}`;
      rows.push(row(`wh_${i}`), row(`wh_${i}`));
    }
    const queue = fakeQueue(rows);
    const deps = depsFor(urls, 2_000);
    const transport = deps.post!.transport!;
    let active = 0;
    let maxActive = 0;
    deps.post!.transport = async (url, addresses, request) => {
      maxActive = Math.max(maxActive, ++active);
      try {
        return await transport(url, addresses, request);
      } finally {
        active -= 1;
      }
    };
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 30_000, sendBudgetMs: 2_500, concurrency: 4, deps });
    expect(summary).toMatchObject({ claimed: 24, sent: 24, unsent: 0 });
    expect(maxActive).toBe(4);
  }, 20_000);

  it("시간이 모자라면 더 집지 않는다 — 집은 적 없는 줄은 그대로 남는다", async () => {
    const rows = [row("wh_ok"), row("wh_ok")];
    const queue = fakeQueue(rows);
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 500, sendBudgetMs: 1_000, deps: depsFor({ wh_ok: "https://hooks.example.test/ok" }) });
    expect(summary).toMatchObject({ claimed: 0, sent: 0, deferred: true });
    expect(queue.pending).toHaveLength(2);
    expect(hits).toHaveLength(0);
  });

  it("410 · 429 · 계속 실패 — finish 에 코드 · 짧은 오류 · 기다릴 초가 간다", async () => {
    const urls = { wh_g: "https://g.example.test/gone", wh_b: "https://b.example.test/busy", wh_f: "https://f.example.test/fail" };
    const queue = fakeQueue([row("wh_g"), row("wh_b"), row("wh_f")]);
    const logs: unknown[][] = [];
    const warn = vi.spyOn(console, "warn").mockImplementation((...args) => void logs.push(args));
    const summary = await runWebhookQueue(queue.service, { deadline: Date.now() + 30_000, sendBudgetMs: 1_000, deps: depsFor(urls) });
    warn.mockRestore();
    expect(summary).toMatchObject({ claimed: 3, sent: 0, retried: 2, failed: 1 });
    const byCode = new Map(queue.finished.map((f) => [f.code, f]));
    expect(byCode.get(410)).toMatchObject({ error: "http_410", retryAfter: null });
    expect(byCode.get(429)).toMatchObject({ error: "http_429", retryAfter: 120 });
    expect(byCode.get(500)).toMatchObject({ error: "http_500", retryAfter: null });
    // 기록에는 채널 id · 상태 코드 · 오류 코드만
    const text = JSON.stringify(logs);
    for (const leak of ["example.test", SECRET, "Harbor House", "whsec_"]) expect(text).not.toContain(leak);
    expect(text).toContain("ch-wh_g");
  });
});

describe("자동 중지 알림 — 저장된 뒤에만 표시", () => {
  const notice = { organization_id: "00000000-0000-4000-8000-0000000000aa", channel_id: "00000000-0000-4000-8000-0000000000bb", paused_reason: "gone_410", paused_at: "2030-01-10T01:02:03.123456+00:00" };
  function fakeService() {
    const marks: Record<string, unknown>[] = [];
    const service = {
      rpc: async (name: string, args: Record<string, unknown>) => {
        if (name === "notification_webhook_pending_pause_notices") return { data: [notice], error: null };
        if (name === "notification_webhook_mark_pause_notified") {
          marks.push(args);
          return { data: true, error: null };
        }
        throw new Error(name);
      },
    };
    return { service: service as never, marks };
  }

  it("저장 성공 → 표시(멈춘 시각은 받은 글자 그대로)", async () => {
    const { service, marks } = fakeService();
    const result = await runWebhookPauseNotices(service, async () => true);
    expect(result).toEqual({ pending: 1, notified: 1, failed: 0 });
    expect(marks).toEqual([{ p_organization_id: notice.organization_id, p_channel_id: notice.channel_id, p_paused_at: "2030-01-10T01:02:03.123456+00:00" }]);
  });

  it("저장 실패 · 던짐 → 표시하지 않는다(다음 틱이 다시)", async () => {
    for (const notify of [async () => false, async () => Promise.reject(new Error("db down"))]) {
      const { service, marks } = fakeService();
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      const result = await runWebhookPauseNotices(service, notify);
      error.mockRestore();
      expect(result).toEqual({ pending: 1, notified: 0, failed: 1 });
      expect(marks).toHaveLength(0);
    }
  });
});
