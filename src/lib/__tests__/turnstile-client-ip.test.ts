import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { clientIpFromHeaders } from "@/lib/client-ip";
import { turnstileSiteKey, verifyTurnstileToken } from "@/lib/turnstile";

describe("clientIpFromHeaders", () => {
  it("Vercel 위에서는 x-vercel-forwarded-for 를 먼저", () => {
    const h = new Headers({ "x-vercel-forwarded-for": "198.51.100.9", "x-forwarded-for": "6.6.6.6, 10.0.0.1" });
    expect(clientIpFromHeaders(h, true)).toBe("198.51.100.9");
    expect(clientIpFromHeaders(h, false)).toBe("6.6.6.6");
  });

  it("x-forwarded-for 첫 값 → x-real-ip → 없으면 null", () => {
    expect(clientIpFromHeaders(new Headers({ "x-forwarded-for": " 203.0.113.7 , 10.0.0.1" }), true)).toBe("203.0.113.7");
    expect(clientIpFromHeaders(new Headers({ "x-real-ip": "203.0.113.8" }), false)).toBe("203.0.113.8");
    expect(clientIpFromHeaders(new Headers(), false)).toBeNull();
  });
});

describe("verifyTurnstileToken", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockReset();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.useRealTimers();
  });

  it("토큰이 없으면 Cloudflare 를 부르지 않고 실패", async () => {
    expect(await verifyTurnstileToken("", "1.2.3.4")).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("siteverify 가 success:true 일 때만 통과, 토큰 · IP 를 보낸다", async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: true })));
    expect(await verifyTurnstileToken("tok", "1.2.3.4")).toBe(true);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://challenges.cloudflare.com/turnstile/v0/siteverify");
    const body = init.body as URLSearchParams;
    expect(body.get("response")).toBe("tok");
    expect(body.get("remoteip")).toBe("1.2.3.4");

    fetchMock.mockResolvedValue(new Response(JSON.stringify({ success: false, "error-codes": ["invalid-input-response"] })));
    expect(await verifyTurnstileToken("tok", null)).toBe(false);
  });

  it("Cloudflare 오류 · 연결 실패면 실패로 본다", async () => {
    fetchMock.mockResolvedValue(new Response("oops", { status: 500 }));
    expect(await verifyTurnstileToken("tok", null)).toBe(false);
    fetchMock.mockRejectedValue(new TypeError("fetch failed"));
    expect(await verifyTurnstileToken("tok", null)).toBe(false);
  });

  it("5초 안에 답이 없으면 끊고 실패", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(
      (_url: string, init: RequestInit) =>
        new Promise((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))),
    );
    const pending = verifyTurnstileToken("tok", null);
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toBe(false);
  });

  it("운영에서 키가 없으면 시험 키로 대신하지 않는다(닫힘)", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("TURNSTILE_SECRET_KEY", "");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    expect(turnstileSiteKey()).toBeNull();
    expect(await verifyTurnstileToken("tok", null)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("개발에서는 Cloudflare 항상 통과 시험 키", () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("NEXT_PUBLIC_TURNSTILE_SITE_KEY", "");
    expect(turnstileSiteKey()).toBe("1x00000000000000000000AA");
  });
});
