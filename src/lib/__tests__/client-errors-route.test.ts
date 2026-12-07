import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * /api/client-errors — 로그인 없이 받는 입구라 횟수 · 본문 크기를 둘 다 막는다(2026-12-07, 2026-11-26 보안 점검 「낮음」).
 * 횟수: IP 당 10분 60번(`RATE_LIMITS.client_error`). 크기: 16KB — 그보다 큰 본문은 끝까지 읽지도 않는다.
 */

const takeRateLimit = vi.fn();
vi.mock("@/lib/auth-attempt-limit", () => ({ takeRateLimit: (...args: unknown[]) => takeRateLimit(...args) }));

const { POST } = await import("@/app/api/client-errors/route");

const URL = "https://example.test/api/client-errors";
const IP_HEADERS = { "x-forwarded-for": "203.0.113.7", "content-type": "application/json" };

let logged: string[];
beforeEach(() => {
  logged = [];
  takeRateLimit.mockReset();
  takeRateLimit.mockResolvedValue({ allowed: true });
  vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => {
    logged.push(String(args[0]));
  });
});
afterEach(() => vi.restoreAllMocks());

/** 64KB 조각을 `chunks` 번 내보내는 본문 — 몇 조각을 읽었는지 센다. content-length 없음(chunked). */
function countingStream(chunks: number) {
  let pulled = 0;
  const piece = new TextEncoder().encode("x".repeat(64 * 1024));
  const stream = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (pulled >= chunks) return controller.close();
      pulled += 1;
      controller.enqueue(piece);
    },
  });
  return { stream, pulled: () => pulled };
}

describe("/api/client-errors 횟수 · 크기 제한", () => {
  it("정상 오류는 한 줄 로그로 남긴다", async () => {
    const res = await POST(new Request(URL, { method: "POST", headers: IP_HEADERS, body: JSON.stringify({ message: "boom", path: "/m?code=secret" }) }));
    expect(res.status).toBe(204);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toContain('"message":"boom"');
    expect(logged[0]).not.toContain("secret");
    expect(takeRateLimit).toHaveBeenCalledWith("client_error", { ip: "203.0.113.7" });
  });

  it("횟수를 넘으면 429 + Retry-After, 본문은 읽지 않는다", async () => {
    takeRateLimit.mockResolvedValue({ allowed: false, retryAfterSeconds: 120 });
    const req = new Request(URL, { method: "POST", headers: IP_HEADERS, body: JSON.stringify({ message: "boom" }) });
    const res = await POST(req);
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("120");
    expect(req.bodyUsed).toBe(false);
    expect(logged).toHaveLength(0);
  });

  it("content-length 가 16KB 를 넘으면 본문을 읽지 않고 버린다", async () => {
    const req = new Request(URL, {
      method: "POST",
      headers: { ...IP_HEADERS, "content-length": String(16 * 1024 + 1) },
      body: JSON.stringify({ message: "x".repeat(17 * 1024) }),
    });
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(req.bodyUsed).toBe(false);
    expect(logged).toHaveLength(0);
  });

  it("길이를 안 밝힌 큰 본문은 16KB 를 넘는 순간 읽기를 멈춘다(끝까지 메모리에 올리지 않음)", async () => {
    const body = countingStream(64); // 4MB
    const req = new Request(URL, { method: "POST", headers: IP_HEADERS, body: body.stream, duplex: "half" } as RequestInit);
    const res = await POST(req);
    expect(res.status).toBe(413);
    expect(body.pulled()).toBeLessThanOrEqual(3);
    expect(logged).toHaveLength(0);
  });

  it("여러 바이트 글자도 바이트로 센다 — 16KB 글자 수 아래여도 바이트가 넘으면 버린다", async () => {
    const message = "가".repeat(6 * 1024); // 6K 글자 = 18KB
    const res = await POST(new Request(URL, { method: "POST", headers: IP_HEADERS, body: JSON.stringify({ message }) }));
    expect(res.status).toBe(413);
    expect(logged).toHaveLength(0);
  });
});
