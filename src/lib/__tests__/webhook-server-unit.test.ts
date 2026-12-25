import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { isBlockedAddress } from "@/lib/net/address-guard";
import { checkWebhookUrl, parseRetryAfter, postWebhook, webhookTlsHost, WEBHOOK_POST_TIMEOUT_MS, type WebhookTransport } from "@/lib/net/webhook-post";
import {
  WEBHOOK_EVENT_FIELDS,
  WEBHOOK_MAX_BODY_BYTES,
  buildWebhookBody,
  buildWebhookTestBody,
  stripBookingDetails,
  webhookBodyBytes,
  webhookDedupeKey,
  webhookServiceOf,
  webhookUrlParts,
  type WebhookBooking,
} from "@/lib/notification-channels/webhook-payload";
import {
  generateWebhookId,
  generateWebhookSecret,
  inSecretOverlap,
  isWebhookId,
  isWebhookSecret,
  signWebhook,
  webhookHeaders,
  webhookSecretLast4,
} from "@/lib/notification-channels/webhook-sign";

/** 0-I D 웹훅 2단계(서버) — 서명 · 주소 판정 · 본문 허용 칸 · 서비스 판별. 바깥으로 나가는 호출은 없다. */

const ORG = { timezone: "Pacific/Auckland", currencyCode: "NZD" };
const BOOKING: WebhookBooking = {
  reservationNumber: "HMTEST12345",
  guestName: "Sample Guest",
  amount: 420.5,
  adults: 2,
  children: 1,
  checkInDate: "2030-01-15",
  checkOutDate: "2030-01-17",
  channel: "Airbnb",
};

describe("서명 — Standard Webhooks", () => {
  it("표준 예제 벡터와 같은 서명", () => {
    expect(signWebhook("whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "msg_p5jXN8AQM9LWM0D4loKWxJek", 1614265330, '{"test": 2432232314}')).toBe(
      "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
    );
  });

  it("서명 키 — whsec_ + 24바이트, 끝 4자리만 화면용", () => {
    const secret = generateWebhookSecret();
    expect(isWebhookSecret(secret)).toBe(true);
    expect(Buffer.from(secret.slice("whsec_".length), "base64").byteLength).toBeGreaterThanOrEqual(24);
    expect(webhookSecretLast4(secret)).toBe(secret.slice(-4));
    expect(generateWebhookSecret()).not.toBe(secret);
    expect(isWebhookSecret("whsec_")).toBe(false);
    expect(isWebhookSecret("plain")).toBe(false);
  });

  it("webhook-id — 서버가 만든 것과 DB 가 만드는 꼴(msg_ + 32자) 모두 받는다", () => {
    expect(isWebhookId(generateWebhookId())).toBe(true);
    expect(isWebhookId("msg_0123456789abcdef0123456789abcdef")).toBe(true);
    expect(isWebhookId("msg_")).toBe(false);
    expect(isWebhookId("msg_has space")).toBe(false);
    expect(isWebhookId("msg_x\r\ninjected: 1")).toBe(false);
  });

  it("헤더 — id · 시각(초) · 서명, 키를 바꾼 뒤 24시간은 두 서명을 공백으로 잇는다", () => {
    const nowMs = 1_700_000_000_000;
    const body = '{"type":"webhook.test"}';
    const next = generateWebhookSecret();
    const prev = generateWebhookSecret();
    const single = webhookHeaders({ id: "msg_abc123", body, secret: next, nowMs });
    expect(single["webhook-id"]).toBe("msg_abc123");
    expect(single["webhook-timestamp"]).toBe("1700000000");
    expect(single["webhook-signature"]).toBe(signWebhook(next, "msg_abc123", 1_700_000_000, body));
    const both = webhookHeaders({ id: "msg_abc123", body, secret: next, previousSecret: prev, nowMs });
    expect(both["webhook-signature"].split(" ")).toEqual([
      signWebhook(next, "msg_abc123", 1_700_000_000, body),
      signWebhook(prev, "msg_abc123", 1_700_000_000, body),
    ]);
    expect(JSON.stringify(both)).not.toContain(next);
    expect(JSON.stringify(both)).not.toContain(prev);
  });

  it("겹침 기간 — 바꾼 지 24시간 안에서만", () => {
    const now = Date.parse("2030-01-02T00:00:00Z");
    expect(inSecretOverlap("2030-01-01T00:00:01Z", now)).toBe(true);
    expect(inSecretOverlap("2029-12-31T23:59:59Z", now)).toBe(false);
    expect(inSecretOverlap(null, now)).toBe(false);
    // 바꾼 시각을 못 읽으면 같이 서명한다(받는 쪽이 끊기지 않는 쪽).
    expect(inSecretOverlap("not-a-date", now)).toBe(true);
  });
});

describe("주소 판정 — 내부망 · 특수 주소는 막는다", () => {
  const blocked = [
    "127.0.0.1", "127.255.255.254", "0.0.0.0", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254",
    "100.64.0.1", "192.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
    "::", "::1", "fc00::1", "fd12:3456::1", "fe80::1", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.0.0.1", "::ffff:169.254.169.254",
    "::ffff:7f00:1", "::ffff:8.8.8.8", "64:ff9b::7f00:1", "2001:db8::1",
  ];
  const open = ["93.184.216.34", "8.8.8.8", "172.15.0.1", "172.32.0.1", "2606:4700:4700::1111"];
  it.each(blocked)("막힘 %s", (address) => expect(isBlockedAddress(address)).toBe(true));
  it.each(open)("열림 %s", (address) => expect(isBlockedAddress(address)).toBe(false));
  it("주소가 아닌 글은 막는다", () => expect(isBlockedAddress("localhost")).toBe(true));

  it("주소 모양 — https · 443 · 계정 없음만", () => {
    expect(checkWebhookUrl("https://hooks.example.test/a/b?c=1").ok).toBe(true);
    expect(checkWebhookUrl("https://hooks.example.test:443/a").ok).toBe(true);
    expect(checkWebhookUrl("http://hooks.example.test/a")).toEqual({ ok: false, error: "not_https" });
    expect(checkWebhookUrl("https://hooks.example.test:8443/a")).toEqual({ ok: false, error: "invalid_url" });
    expect(checkWebhookUrl("https://user:pw@hooks.example.test/a")).toEqual({ ok: false, error: "invalid_url" });
    expect(checkWebhookUrl("not a url")).toEqual({ ok: false, error: "invalid_url" });
  });
});

describe("보내기 — 풀어 본 주소 검사와 DNS 바꿔치기", () => {
  const request = { body: "{}", headers: { "content-type": "application/json" } };
  const neverTransport: WebhookTransport = async () => {
    throw new Error("transport must not be called");
  };

  it.each([
    ["localhost", [{ address: "127.0.0.1", family: 4 as const }]],
    ["metadata", [{ address: "169.254.169.254", family: 4 as const }]],
    ["private v6", [{ address: "fd00::1", family: 6 as const }]],
    ["mapped", [{ address: "::ffff:10.0.0.5", family: 6 as const }]],
    ["섞임(공인 + 내부망)", [{ address: "93.184.216.34", family: 4 as const }, { address: "10.0.0.5", family: 4 as const }]],
  ])("내부망으로 풀리는 이름은 연결하지 않는다 — %s", async (_name, addresses) => {
    const transport = vi.fn(neverTransport);
    const result = await postWebhook("https://hooks.example.test/x", request, { resolve: async () => addresses, transport });
    expect(result).toEqual({ ok: false, status: null, error: "blocked_address", retryAfterSeconds: null });
    expect(transport).not.toHaveBeenCalled();
  });

  it("주소를 직접 적은 내부망 URL 도 막는다", async () => {
    const transport = vi.fn(neverTransport);
    for (const url of ["https://127.0.0.1/x", "https://[::1]/x", "https://169.254.169.254/latest", "https://0.0.0.0/x", "https://[::ffff:127.0.0.1]/x"]) {
      const result = await postWebhook(url, request, { transport });
      expect(result.ok ? null : result.error, url).toBe("blocked_address");
    }
    expect(transport).not.toHaveBeenCalled();
  });

  it("DNS 바꿔치기 — 이름은 한 번만 풀고, 검사한 그 주소로만 연결한다", async () => {
    let lookups = 0;
    // 처음에는 공인 주소, 두 번째부터는 내부망 주소를 주는 이름(재바인딩).
    const resolve = async () => (++lookups === 1 ? [{ address: "93.184.216.34", family: 4 as const }] : [{ address: "127.0.0.1", family: 4 as const }]);
    const seen: string[][] = [];
    const transport: WebhookTransport = async (_url, addresses) => {
      seen.push(addresses.map((a) => a.address));
      return { status: 200, retryAfter: null };
    };
    const first = await postWebhook("https://rebind.example.test/x", request, { resolve, transport });
    expect(first).toEqual({ ok: true, status: 200 });
    expect(lookups).toBe(1);
    expect(seen).toEqual([["93.184.216.34"]]);
    // 다음 발송 때 이름이 내부망으로 바뀌어 있으면 그때 다시 막는다(매 발송마다 검사).
    const second = await postWebhook("https://rebind.example.test/x", request, { resolve, transport });
    expect(second.ok ? null : second.error).toBe("blocked_address");
    expect(seen).toHaveLength(1);
  });

  it("이름을 못 풀면 dns_failed, 3xx · 4xx · 5xx 는 코드 그대로", async () => {
    const failed = await postWebhook("https://nowhere.example.test/x", request, {
      resolve: async () => {
        throw new Error("ENOTFOUND");
      },
      transport: neverTransport,
    });
    expect(failed.ok ? null : failed.error).toBe("dns_failed");
    const resolve = async () => [{ address: "93.184.216.34", family: 4 as const }];
    for (const status of [301, 302, 404, 410, 500]) {
      const result = await postWebhook("https://hooks.example.test/x", request, { resolve, transport: async () => ({ status, retryAfter: null }) });
      expect(result).toEqual({ ok: false, status, error: `http_${status}`, retryAfterSeconds: null });
    }
  });

  it("Retry-After — 초 · 날짜, 최대 24시간", () => {
    const now = Date.parse("2030-01-01T00:00:00Z");
    expect(parseRetryAfter("120", now)).toBe(120);
    expect(parseRetryAfter("Tue, 01 Jan 2030 00:05:00 GMT", now)).toBe(300);
    expect(parseRetryAfter("999999", now)).toBe(86400);
    expect(parseRetryAfter("0", now)).toBeNull();
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
    expect(WEBHOOK_POST_TIMEOUT_MS).toBe(10_000);
  });
});

describe("본문 — 사건별 허용 칸으로만", () => {
  const dirty = {
    buildingName: "Harbor House",
    roomLabel: "301",
    checkInDate: "2030-01-15",
    reservationId: "5b1f1f4e-0000-4000-8000-000000000001",
    guestName: "Leaky Name",
    phone: "+1-415-555-0142",
    guestPhone: "+1-415-555-0142",
    message: "please call me",
    personName: "Staff Person",
    error: "raw upstream error with token=abc",
    amount: 999,
  };

  it("허용 칸 + 회사 시간대 · 통화만 — 전화 · 메시지 · 직원 이름 · 원본 오류 · 안쪽 id 없음", () => {
    const body = buildWebhookBody({ eventKey: "reservation.new", payload: dirty, occurredAt: new Date("2030-01-10T01:02:03Z"), org: ORG, includeBookingDetails: false });
    expect(body).toEqual({
      type: "reservation.new",
      timestamp: "2030-01-10T01:02:03.000Z",
      data: { buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15", timezone: "Pacific/Auckland", currency: "NZD" },
    });
  });

  it("「예약 정보 포함」 켬 — data.booking 한 칸에만 손님 이름 · 금액 · 인원 · 예약번호", () => {
    const body = buildWebhookBody({ eventKey: "reservation.new", payload: dirty, occurredAt: new Date("2030-01-10T01:02:03Z"), org: ORG, includeBookingDetails: true, booking: BOOKING });
    expect(body?.data.booking).toEqual(BOOKING);
    expect(body?.data.guestName).toBeUndefined();
    const off = buildWebhookBody({ eventKey: "reservation.new", payload: dirty, occurredAt: new Date(), org: ORG, includeBookingDetails: false, booking: BOOKING });
    expect(off?.data.booking).toBeUndefined();
    expect(JSON.stringify(off)).not.toContain("Sample Guest");
    expect(JSON.stringify(off)).not.toContain("HMTEST12345");
  });

  it("예약 사건이 아니면 켜 두어도 예약 칸이 없다", () => {
    const body = buildWebhookBody({ eventKey: "cleaning.completed", payload: dirty, occurredAt: new Date(), org: ORG, includeBookingDetails: true, booking: BOOKING });
    expect(body?.data.booking).toBeUndefined();
  });

  it("어느 사건도 전화 · 메시지 본문 · 직원 이름 · 원본 오류를 내보내지 않는다", () => {
    const banned = /phone|message|personname|staffname|username|error|body|text|email|token|secret|url/i;
    for (const [eventKey, fields] of Object.entries(WEBHOOK_EVENT_FIELDS)) {
      for (const key of Object.keys(fields)) expect(banned.test(key), `${eventKey}.${key}`).toBe(false);
      const body = buildWebhookBody({ eventKey, payload: dirty, occurredAt: new Date(), org: ORG, includeBookingDetails: false });
      const text = JSON.stringify(body);
      for (const leak of ["+1-415-555-0142", "please call me", "Staff Person", "token=abc", "Leaky Name", "5b1f1f4e"]) expect(text, eventKey).not.toContain(leak);
    }
  });

  it("표에 없는 사건은 회사 값만", () => {
    const body = buildWebhookBody({ eventKey: "future.unknown_event", payload: dirty, occurredAt: new Date(), org: ORG, includeBookingDetails: true, booking: BOOKING });
    expect(body?.data).toEqual({ timezone: "Pacific/Auckland", currency: "NZD" });
  });

  it("끈 뒤의 다시 시도 · 다시 보내기 — 대기열에 있던 본문에서 예약 칸을 뺀다", () => {
    const stored = buildWebhookBody({ eventKey: "reservation.new", payload: dirty, occurredAt: new Date("2030-01-10T01:02:03Z"), org: ORG, includeBookingDetails: true, booking: BOOKING });
    const kept = stripBookingDetails(JSON.parse(JSON.stringify(stored)), true);
    expect(kept?.data.booking).toEqual(BOOKING);
    const stripped = stripBookingDetails(JSON.parse(JSON.stringify(stored)), false);
    expect(stripped).toEqual({
      type: "reservation.new",
      timestamp: "2030-01-10T01:02:03.000Z",
      data: { buildingName: "Harbor House", roomLabel: "301", checkInDate: "2030-01-15", timezone: "Pacific/Auckland", currency: "NZD" },
    });
    expect(stripBookingDetails("nope", true)).toBeNull();
    expect(stripBookingDetails({ type: "x" }, true)).toBeNull();
    expect(stripBookingDetails({ type: "x", timestamp: "t", data: [] }, true)).toBeNull();
  });

  it("20KB 를 넘으면 만들지 않는다 · 보통 본문은 한참 아래", () => {
    const body = buildWebhookBody({ eventKey: "reservation.new", payload: dirty, occurredAt: new Date(), org: ORG, includeBookingDetails: true, booking: BOOKING });
    expect(webhookBodyBytes(body)).toBeLessThan(1024);
    const long = "가".repeat(50_000);
    const clipped = buildWebhookBody({
      eventKey: "reservation.new",
      payload: { buildingName: long, roomLabel: long },
      occurredAt: new Date(),
      org: ORG,
      includeBookingDetails: true,
      booking: { ...BOOKING, guestName: long, reservationNumber: long, channel: long },
    });
    if (clipped) expect(webhookBodyBytes(clipped)).toBeLessThanOrEqual(WEBHOOK_MAX_BODY_BYTES);
    const huge = buildWebhookBody({ eventKey: "reservation.new", payload: {}, occurredAt: new Date(), org: { timezone: "x".repeat(30_000), currencyCode: "NZD" }, includeBookingDetails: false });
    expect(huge).toBeNull();
  });

  it("테스트 사건 — 가짜 값만, 예약 칸은 설정대로", () => {
    const off = buildWebhookTestBody({ occurredAt: new Date("2030-01-10T00:00:00Z"), org: ORG, includeBookingDetails: false });
    expect(off.type).toBe("webhook.test");
    expect(off.data.booking).toBeUndefined();
    expect(off.data.timezone).toBe("Pacific/Auckland");
    const on = buildWebhookTestBody({ occurredAt: new Date("2030-01-10T00:00:00Z"), org: ORG, includeBookingDetails: true });
    expect(on.data.booking).toBeTruthy();
    expect(stripBookingDetails(on, false)?.data.booking).toBeUndefined();
  });

  it("중복 키 — 하루에 접지 않고 사건마다, 받는 사람 id 는 뗀다", () => {
    const base = { eventKey: "cleaning.completed", sourceId: "s1" };
    expect(webhookDedupeKey({ ...base, dedupeKey: "cleaning:1" })).toBe(webhookDedupeKey({ ...base, dedupeKey: "cleaning:1" }));
    expect(webhookDedupeKey({ ...base, dedupeKey: "cleaning:1" })).not.toBe(webhookDedupeKey({ ...base, dedupeKey: "cleaning:2" }));
  });
});

describe("서비스 판별 — 호스트가 정확히 맞을 때만", () => {
  it.each([
    ["hooks.zapier.com", "zapier"],
    ["HOOKS.ZAPIER.COM", "zapier"],
    ["hook.make.com", "make"],
    ["hook.we.make.com", "make"],
    ["hook.eu1.make.com", "make"],
    ["zapier.com", null],
    ["hooks.zapier.com.evil.test", null],
    ["evil-hooks.zapier.com", null],
    ["x.hooks.zapier.com", null],
    ["make.com", null],
    ["www.make.com", null],
    ["hook.make.com.evil.test", null],
    ["hook.a.b.make.com", null],
    ["myhook.make.com", null],
    ["n8n.example.test", null],
  ])("%s → %s", (host, service) => expect(webhookServiceOf(host)).toBe(service));

  it("화면용 칸 — 호스트 · 끝 4자리 · 서비스만", () => {
    expect(webhookUrlParts(new URL("https://hooks.zapier.com/hooks/catch/123456/abcdWXYZ"))).toEqual({ host: "hooks.zapier.com", last4: "WXYZ", service: "zapier" });
  });
});

describe("본문 칸 이름 — 안쪽 이름(dayKey · operatingDate · timeLabel · monthKey)은 내보내지 않는다", () => {
  const org = { timezone: "Pacific/Auckland", currencyCode: "NZD" };
  const build = (eventKey: string, payload: Record<string, unknown>) =>
    buildWebhookBody({ eventKey, payload, occurredAt: new Date("2030-01-10T01:02:03Z"), org, includeBookingDetails: false })!.data;

  it("dayKey · operatingDate → date, timeLabel → time, monthKey → month", () => {
    expect(build("attendance.late", { dayKey: "2030-01-10", startTime: "09:00" })).toEqual({ date: "2030-01-10", startTime: "09:00", timezone: "Pacific/Auckland", currency: "NZD" });
    expect(build("attendance.clock_in", { operatingDate: "2030-01-10", timeLabel: "08:55" })).toEqual({ date: "2030-01-10", time: "08:55", timezone: "Pacific/Auckland", currency: "NZD" });
    expect(build("attendance.clock_out", { operatingDate: "2030-01-10", timeLabel: "18:02" })).toMatchObject({ date: "2030-01-10", time: "18:02" });
    expect(build("cleaning.overdue", { dayKey: "2030-01-10", roomCount: 3, buildingName: "Harbor House" })).toMatchObject({ date: "2030-01-10", roomCount: 3 });
    expect(build("integration.inventory_webhook_missing", { dayKey: "2030-01-10", hours: 6 })).toMatchObject({ date: "2030-01-10", hours: 6 });
    expect(build("integration.review_sync_failed", { dayKey: "2030-01-10", ageDays: 2 })).toMatchObject({ date: "2030-01-10", ageDays: 2 });
    expect(build("guest_ai.auto_send_stopped", { dayKey: "2030-01-10", topicKey: "parking", topicName: { en: "secret" }, reason: "low_match", count: 2 })).toEqual({ date: "2030-01-10", topicKey: "parking", reason: "low_match", count: 2, timezone: "Pacific/Auckland", currency: "NZD" });
    expect(build("integration.translation_quota", { monthKey: "2030-01", limit: "500000" })).toMatchObject({ month: "2030-01", limit: "500000" });
  });

  it("어느 사건에서도 안쪽 이름이 나가지 않는다 · 나머지 칸 이름은 그대로", () => {
    const inner = ["dayKey", "operatingDate", "timeLabel", "monthKey"];
    for (const [eventKey, fields] of Object.entries(WEBHOOK_EVENT_FIELDS)) {
      const payload = Object.fromEntries(Object.entries(fields).map(([key, kind]) => [key, kind === "number" ? 1 : kind === "boolean" ? true : kind === "date" ? "2030-01-10" : "x"]));
      const data = build(eventKey, payload);
      for (const name of inner) expect([eventKey, name, name in data]).toEqual([eventKey, name, false]);
      for (const key of Object.keys(fields).filter((k) => !inner.includes(k))) expect([eventKey, key, key in data]).toEqual([eventKey, key, true]);
    }
    expect(build("reservation.new", { checkInDate: "2030-01-15", buildingName: "Harbor House" })).toMatchObject({ checkInDate: "2030-01-15", buildingName: "Harbor House" });
  });
});

describe("고정 연결의 호스트 이름 — 끝의 점을 뗀다", () => {
  it("hostname · servername 모두 점 없이", () => {
    expect(webhookTlsHost(new URL("https://hooks.example.test./x"))).toEqual({ hostname: "hooks.example.test", servername: "hooks.example.test" });
    expect(webhookTlsHost(new URL("https://hooks.example.test/x"))).toEqual({ hostname: "hooks.example.test", servername: "hooks.example.test" });
    expect(webhookTlsHost(new URL("https://93.184.216.34/x"))).toEqual({ hostname: "93.184.216.34", servername: undefined });
    expect(webhookTlsHost(new URL("https://[2606:2800:220:1::1]/x"))).toEqual({ hostname: "2606:2800:220:1::1", servername: undefined });
  });
});
