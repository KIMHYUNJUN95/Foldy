import { describe, expect, it, vi } from "vitest";
import { checkUrl, isBlockedAddress, isChannelHost, isLoginRedirect, looksLikeLoginPage, safeFetch, type PinnedRequest, type ResolvedAddress } from "@/lib/ai/safe-fetch";

vi.mock("server-only", () => ({}));

const PUBLIC = "93.184.216.34";

function resolver(map: Record<string, string[]>) {
  return vi.fn(async (host: string): Promise<ResolvedAddress[]> => {
    const list = map[host];
    if (!list) throw new Error("ENOTFOUND");
    return list.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
  });
}

type Route = { status: number; headers?: Record<string, string>; body?: string | Uint8Array | ReadableStream<Uint8Array> | null };

function server(routes: Record<string, Route>) {
  const calls: Array<{ url: string; address: string }> = [];
  const request: PinnedRequest = vi.fn(async (url, addresses) => {
    calls.push({ url: url.href, address: addresses[0].address });
    const route = routes[url.href];
    if (!route) return new Response("nf", { status: 404 });
    const body = route.body instanceof Uint8Array ? new Blob([new Uint8Array(route.body)]) : (route.body ?? null);
    return new Response(body, { status: route.status, headers: route.headers });
  });
  return { request, calls };
}

const html = (body: string) => ({ status: 200, headers: { "content-type": "text/html; charset=utf-8" }, body });

describe("isBlockedAddress — 내부 주소는 모두 막는다", () => {
  it.each([
    "127.0.0.1",
    "127.255.255.254",
    "10.1.2.3",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "100.100.100.200",
    "0.0.0.0",
    "224.0.0.1",
    "255.255.255.255",
    "198.18.0.1",
    "::1",
    "::",
    "fe80::1",
    "fc00::1",
    "fd00:ec2::254",
    "ff02::1",
    "::ffff:127.0.0.1",
    "::ffff:7f00:1",
    "::ffff:8.8.8.8",
    "64:ff9b::a9fe:a9fe",
    "2002:7f00:1::",
    "2001:0:4136:e378::1",
    "2001:db8::1",
    "::127.0.0.1",
    "fe80::1%eth0",
    "not-an-ip",
  ])("%s 막음", (ip) => {
    expect(isBlockedAddress(ip)).toBe(true);
  });

  it.each(["93.184.216.34", "8.8.8.8", "172.32.0.1", "100.128.0.1", "2606:4700::1111", "2001:4860:4860::8888"])("%s 통과", (ip) => {
    expect(isBlockedAddress(ip)).toBe(false);
  });
});

describe("checkUrl", () => {
  it("https · 기본 포트만, 계정 금지", () => {
    expect(checkUrl("http://example.com")).toEqual({ ok: false, error: "not_https" });
    expect(checkUrl("ftp://example.com")).toEqual({ ok: false, error: "not_https" });
    expect(checkUrl("https://user:pw@example.com")).toEqual({ ok: false, error: "invalid_url" });
    expect(checkUrl("https://example.com:8443/x")).toEqual({ ok: false, error: "invalid_url" });
    expect(checkUrl("not a url")).toEqual({ ok: false, error: "invalid_url" });
    const ok = checkUrl("https://Example.com:443/a#frag");
    expect(ok.ok && ok.url.href).toBe("https://example.com/a");
    expect(ok.ok && ok.host).toBe("example.com");
  });

  it("IPv6 대괄호는 벗긴 이름 · 숫자 꼴 IPv4 는 URL 이 점 표기로 고침", () => {
    const v6 = checkUrl("https://[::1]/");
    expect(v6.ok && v6.host).toBe("::1");
    const hex = checkUrl("https://0x7f.1/");
    expect(hex.ok && hex.host).toBe("127.0.0.1");
  });
});

describe("로그인 판정", () => {
  it("로그인 경로 · 이름으로 다시 보내면 로그인 필요", () => {
    expect(isLoginRedirect(new URL("https://example.com/login?next=/x"))).toBe(true);
    expect(isLoginRedirect(new URL("https://example.com/users/sign-in"))).toBe(true);
    expect(isLoginRedirect(new URL("https://accounts.google.com/ServiceLogin"))).toBe(true);
    expect(isLoginRedirect(new URL("https://example.com/oauth2/authorize"))).toBe(true);
    expect(isLoginRedirect(new URL("https://example.com/authors/kim"))).toBe(false);
    expect(isLoginRedirect(new URL("https://example.com/house-rules"))).toBe(false);
  });

  it("비밀번호 칸이 있는 HTML", () => {
    expect(looksLikeLoginPage('<form><input name="p" type="password"></form>')).toBe(true);
    expect(looksLikeLoginPage("<INPUT TYPE=password>")).toBe(true);
    expect(looksLikeLoginPage('<input type="text"> password reset')).toBe(false);
  });
});

describe("safeFetch", () => {
  it("공개 https 페이지를 읽고, 검사한 IP 로 연결한다", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const { request, calls } = server({ "https://example.com/rules": html("<p>Check-in 15:00</p>") });
    const out = await safeFetch("https://example.com/rules", { resolve, request });
    expect(out.ok).toBe(true);
    if (!out.ok) return;
    expect(out.contentType).toBe("text/html");
    expect(out.charset).toBe("utf-8");
    expect(new TextDecoder().decode(out.bytes)).toContain("Check-in");
    expect(calls).toEqual([{ url: "https://example.com/rules", address: PUBLIC }]);
  });

  it("http · 잘못된 주소는 요청 없이 거절", async () => {
    const { request } = server({});
    expect(await safeFetch("http://example.com", { resolve: resolver({}), request })).toEqual({ ok: false, error: "not_https" });
    expect(await safeFetch("::::", { resolve: resolver({}), request })).toEqual({ ok: false, error: "invalid_url" });
    expect(request).not.toHaveBeenCalled();
  });

  it("이름이 내부 IP 로 풀리면 막음 — 하나라도 섞이면", async () => {
    const { request } = server({});
    expect(await safeFetch("https://intra.example.com/", { resolve: resolver({ "intra.example.com": ["10.0.0.5"] }), request })).toEqual({
      ok: false,
      error: "blocked_address",
    });
    expect(
      await safeFetch("https://mixed.example.com/", { resolve: resolver({ "mixed.example.com": [PUBLIC, "169.254.169.254"] }), request }),
    ).toEqual({ ok: false, error: "blocked_address" });
    expect(await safeFetch("https://[::ffff:127.0.0.1]/", { resolve: resolver({}), request })).toEqual({ ok: false, error: "blocked_address" });
    expect(await safeFetch("https://127.0.0.1/", { resolve: resolver({}), request })).toEqual({ ok: false, error: "blocked_address" });
    expect(request).not.toHaveBeenCalled();
  });

  it("이름을 못 풀면 invalid_url", async () => {
    expect(await safeFetch("https://nowhere.invalid/", { resolve: resolver({}), request: server({}).request })).toEqual({
      ok: false,
      error: "invalid_url",
    });
  });

  it("다시 보내기는 매 걸음 다시 검사 — 내부 주소로 보내면 막음", async () => {
    const resolve = resolver({ "example.com": [PUBLIC], "evil.example.net": ["192.168.0.10"] });
    const { request, calls } = server({ "https://example.com/a": { status: 302, headers: { location: "https://evil.example.net/x" } } });
    expect(await safeFetch("https://example.com/a", { resolve, request })).toEqual({ ok: false, error: "blocked_address" });
    expect(calls).toHaveLength(1);
  });

  it("다시 보내기로 http 로 내려가면 not_https", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const { request } = server({ "https://example.com/a": { status: 301, headers: { location: "http://example.com/b" } } });
    expect(await safeFetch("https://example.com/a", { resolve, request })).toEqual({ ok: false, error: "not_https" });
  });

  it("상대 경로 다시 보내기 3번까지 따라가고, 4번째는 too_many_redirects", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const ok = server({
      "https://example.com/1": { status: 301, headers: { location: "/2" } },
      "https://example.com/2": { status: 302, headers: { location: "/3" } },
      "https://example.com/3": { status: 307, headers: { location: "/4" } },
      "https://example.com/4": { status: 200, headers: { "content-type": "text/plain" }, body: "done" },
    });
    const out = await safeFetch("https://example.com/1", { resolve, request: ok.request });
    expect(out.ok && out.url).toBe("https://example.com/4");
    const loop = server({
      "https://example.com/1": { status: 301, headers: { location: "/2" } },
      "https://example.com/2": { status: 301, headers: { location: "/3" } },
      "https://example.com/3": { status: 301, headers: { location: "/4" } },
      "https://example.com/4": { status: 301, headers: { location: "/5" } },
    });
    expect(await safeFetch("https://example.com/1", { resolve, request: loop.request })).toEqual({ ok: false, error: "too_many_redirects" });
    expect(loop.calls).toHaveLength(4);
  });

  it("로그인 필요 — 401/403 · 로그인으로 다시 보냄 · 비밀번호 칸", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const { request } = server({
      "https://example.com/401": { status: 401 },
      "https://example.com/403": { status: 403 },
      "https://example.com/r": { status: 302, headers: { location: "/users/login?next=/r" } },
      "https://example.com/form": html('<form><input type="password" name="pw"></form>'),
    });
    for (const path of ["401", "403", "r", "form"]) {
      const out = await safeFetch(`https://example.com/${path}`, { resolve, request });
      expect(out.ok ? null : out.error).toBe("login_required");
    }
  });

  it("그 밖의 오류 상태는 http_error + 상태", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const { request } = server({ "https://example.com/x": { status: 500 } });
    expect(await safeFetch("https://example.com/x", { resolve, request })).toEqual({ ok: false, error: "http_error", status: 500 });
    expect(await safeFetch("https://example.com/missing", { resolve, request })).toEqual({ ok: false, error: "http_error", status: 404 });
  });

  it("형식은 html · text · pdf 만", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const { request } = server({
      "https://example.com/img": { status: 200, headers: { "content-type": "image/png" }, body: "x" },
      "https://example.com/none": { status: 200, body: "x" },
      "https://example.com/pdf": { status: 200, headers: { "content-type": "Application/PDF" }, body: "%PDF-1.4" },
    });
    expect(await safeFetch("https://example.com/img", { resolve, request })).toEqual({ ok: false, error: "unsupported_type" });
    const none = await safeFetch("https://example.com/none", { resolve, request });
    // Response 가 문자열 본문에 text/plain 을 붙인다 — 형식이 실제로 없으면 거절되는지는 아래 직접 응답으로 본다.
    expect(none.ok ? none.contentType : none.error).toBe("text/plain");
    const pdf = await safeFetch("https://example.com/pdf", { resolve, request });
    expect(pdf.ok && pdf.contentType).toBe("application/pdf");
    const bare: PinnedRequest = async () => new Response(new Uint8Array([1, 2]), { status: 200 });
    expect(await safeFetch("https://example.com/x", { resolve, request: bare })).toEqual({ ok: false, error: "unsupported_type" });
  });

  it("크기 상한 — content-length 로도, 스트림으로 읽다가도", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const declared = server({
      "https://example.com/big": { status: 200, headers: { "content-type": "text/plain", "content-length": "5000" }, body: "x" },
    });
    expect(await safeFetch("https://example.com/big", { resolve, request: declared.request, maxBytes: 100 })).toEqual({
      ok: false,
      error: "too_large",
    });
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64));
        if (pulled > 1000) controller.close();
      },
    });
    const streamed = server({ "https://example.com/s": { status: 200, headers: { "content-type": "text/plain" }, body: stream } });
    expect(await safeFetch("https://example.com/s", { resolve, request: streamed.request, maxBytes: 100 })).toEqual({
      ok: false,
      error: "too_large",
    });
    expect(pulled).toBeLessThan(10);
  });

  it("시간 초과 — 요청이 멈추면 timeout", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const hang: PinnedRequest = (_url, _address, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
    expect(await safeFetch("https://example.com/", { resolve, request: hang, timeoutMs: 20 })).toEqual({ ok: false, error: "timeout" });
  });

  it("연결 오류는 http_error(주소 · 이유를 돌려주지 않음)", async () => {
    const resolve = resolver({ "example.com": [PUBLIC] });
    const broken: PinnedRequest = async () => {
      throw new Error("ECONNREFUSED 93.184.216.34:443");
    };
    expect(await safeFetch("https://example.com/", { resolve, request: broken })).toEqual({ ok: false, error: "http_error" });
  });
});

describe("isChannelHost — 예약 채널 페이지는 읽지 않는다", () => {
  it.each(["airbnb.com", "www.airbnb.com", "airbnb.co.kr", "www.airbnb.co.uk", "airbnb.com.au", "ja.airbnb.jp", "abnb.me", "www.abnb.me", "booking.com", "secure.booking.com", "AIRBNB.COM", "airbnb.com."])(
    "%s → 막음",
    (host) => expect(isChannelHost(host)).toBe(true),
  );
  it.each(["myairbnb-guide.com", "airbnb-guide.com", "notairbnb.com", "airbnb.example.com", "mybooking.com", "booking.com.example.org", "example.com", "abnb.me.example.com"])(
    "%s → 일반 도메인이라 안 막음",
    (host) => expect(isChannelHost(host)).toBe(false),
  );

  it("첫 주소가 채널이면 이름 풀기 · 요청 없이 거절", async () => {
    const resolve = resolver({ "www.airbnb.com": [PUBLIC] });
    const site = server({ "https://www.airbnb.com/rooms/1": html("<p>x</p>") });
    expect(await safeFetch("https://www.airbnb.com/rooms/1", { resolve, request: site.request })).toEqual({ ok: false, error: "blocked_address" });
    expect(resolve).not.toHaveBeenCalled();
    expect(site.calls).toEqual([]);
  });

  it("다시 보내기 끝이 채널이어도 거절(짧은 주소 · 두 번째 홉)", async () => {
    const resolve = resolver({ "example.com": [PUBLIC], "short.example.com": [PUBLIC], "abnb.me": [PUBLIC], "www.booking.com": [PUBLIC] });
    const site = server({
      "https://example.com/a": { status: 302, headers: { location: "https://short.example.com/b" } },
      "https://short.example.com/b": { status: 301, headers: { location: "https://www.booking.com/hotel/x.html" } },
      "https://www.booking.com/hotel/x.html": html("<p>x</p>"),
      "https://example.com/c": { status: 302, headers: { location: "https://abnb.me/xyz" } },
    });
    expect(await safeFetch("https://example.com/a", { resolve, request: site.request })).toEqual({ ok: false, error: "blocked_address" });
    expect(await safeFetch("https://example.com/c", { resolve, request: site.request })).toEqual({ ok: false, error: "blocked_address" });
    expect(site.calls.map((call) => call.url)).toEqual(["https://example.com/a", "https://short.example.com/b", "https://example.com/c"]);
  });

  it("이름만 비슷한 일반 도메인은 읽는다", async () => {
    const resolve = resolver({ "myairbnb-guide.com": [PUBLIC] });
    const site = server({ "https://myairbnb-guide.com/": html("<p>guide</p>") });
    expect((await safeFetch("https://myairbnb-guide.com/", { resolve, request: site.request })).ok).toBe(true);
  });
});
