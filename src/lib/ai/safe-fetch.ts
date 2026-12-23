import "server-only";

/**
 * 링크 안전 읽기(묶음 E2 참고 자료 · 51a §4-6 · §10-13) — 서버가 회사가 넣은 남의 주소를 대신 여는 일이라 SSRF 를 막는다.
 *
 * - `https` 만 · 기본 포트(443)만 · 주소에 계정(user:pass@) 금지.
 * - 이름을 DNS 로 모두 풀어(`lookup all`) 하나라도 사설 · 루프백 · 링크 로컬 · CGNAT · 메타데이터 · 멀티캐스트 · 예약 ·
 *   IPv6 ULA · IPv4 를 품은 IPv6(mapped · NAT64 · 6to4 · Teredo)이면 거절.
 * - **DNS 리바인딩**: 기본 전송(`https.request`)은 검사한 IP 로만 연결한다(`lookup` 을 그 IP 로 고정, SNI · 인증서는 원래 이름).
 *   그래서 검사와 연결 사이에 DNS 가 바뀌어도 내부 주소로 가지 않는다. 다시 보내기(redirect)는 수동 · 최대 3번 · 매번 같은 검사.
 * - 시간 10초(전체) · 크기 2MB(풀린 본문 기준, 스트림으로 읽다 끊음) · 형식 text/html · text/plain · application/pdf 만.
 * - 로그인 필요(401/403 · 로그인 경로로 다시 보냄 · 비밀번호 칸이 있는 HTML)는 `login_required` — 읽지 않는다(결정 17).
 * 주소 · 본문은 로그에 남기지 않는다.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { Readable } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";

export const SAFE_FETCH_DEFAULTS = {
  timeoutMs: 10_000,
  maxBytes: 2 * 1024 * 1024,
  maxRedirects: 3,
} as const;

export const SAFE_FETCH_TYPES = ["text/html", "text/plain", "application/pdf"] as const;
export type SafeFetchType = (typeof SAFE_FETCH_TYPES)[number];

export type SafeFetchError =
  | "invalid_url"
  | "not_https"
  | "blocked_address"
  | "too_many_redirects"
  | "timeout"
  | "too_large"
  | "unsupported_type"
  | "login_required"
  | "http_error";

export type SafeFetchResult =
  | { ok: true; url: string; contentType: SafeFetchType; charset: string | null; bytes: Uint8Array }
  | { ok: false; error: SafeFetchError; status?: number };

export type ResolvedAddress = { address: string; family: 4 | 6 };

/** 검사를 지난 IP 하나로 요청을 보낸다 — `Response` 를 돌려준다(본문은 풀린 바이트). */
/** `addresses` = 검사를 통과한 주소 전체(첫 주소 우선, 연결이 안 되면 Node 가 다음 주소로). */
export type PinnedRequest = (url: URL, addresses: readonly ResolvedAddress[], signal: AbortSignal) => Promise<Response>;

export type SafeFetchDeps = {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  request?: PinnedRequest;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
};

// ── 주소 검사 ─────────────────────────────────────────────────────────────────

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    out = out * 256 + n;
  }
  return out;
}

const V4_BLOCKS: ReadonlyArray<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10], // CGNAT(클라우드 메타데이터 100.100.100.200 포함)
  ["127.0.0.0", 8],
  ["169.254.0.0", 16], // 링크 로컬 · 메타데이터 169.254.169.254
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.88.99.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4], // 멀티캐스트
  ["240.0.0.0", 4], // 예약 · 255.255.255.255
];

function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  return V4_BLOCKS.some(([base, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return ((value & mask) >>> 0) === ((ipv4ToInt(base)! & mask) >>> 0);
  });
}

/** IPv6 → 16비트 8칸. 끝 IPv4 점 표기 · `::` 줄임 · `%zone` 을 받는다. 못 읽으면 null. */
function parseIpv6(raw: string): number[] | null {
  if (raw.includes("%")) return null; // zone id 가 붙은 주소는 링크 로컬 — 받지 않음
  let ip = raw;
  const lastColon = ip.lastIndexOf(":");
  if (ip.slice(lastColon + 1).includes(".")) {
    const v4 = ipv4ToInt(ip.slice(lastColon + 1));
    if (v4 === null) return null;
    ip = `${ip.slice(0, lastColon + 1)}${((v4 >>> 16) & 0xffff).toString(16)}:${(v4 & 0xffff).toString(16)}`;
  }
  const halves = ip.split("::");
  if (halves.length > 2) return null;
  const toGroups = (part: string) => (part === "" ? [] : part.split(":"));
  const head = toGroups(halves[0]);
  const rest = halves.length === 2 ? toGroups(halves[1]) : [];
  if (halves.length === 2 && head.length + rest.length > 7) return null;
  const groups = halves.length === 2 ? [...head, ...Array<string>(8 - head.length - rest.length).fill("0"), ...rest] : head;
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    out.push(parseInt(group, 16));
  }
  return out;
}

function isBlockedIpv6(ip: string): boolean {
  const g = parseIpv6(ip);
  if (!g) return true;
  const allZeroBefore = (n: number) => g.slice(0, n).every((x) => x === 0);
  if (allZeroBefore(8)) return true; // ::
  if (allZeroBefore(7) && g[7] === 1) return true; // ::1
  if (allZeroBefore(6)) return true; // ::a.b.c.d (IPv4 호환, 폐기)
  if (allZeroBefore(5) && g[5] === 0xffff) return true; // ::ffff:a.b.c.d (IPv4 mapped)
  if (allZeroBefore(4) && g[4] === 0xffff && g[5] === 0) return true; // ::ffff:0:a.b.c.d (IPv4 translated)
  if (g[0] === 0x64 && g[1] === 0xff9b) return true; // 64:ff9b::/96 · /48 NAT64
  if (g[0] === 0x100 && g[1] === 0 && g[2] === 0 && g[3] === 0) return true; // 100::/64 버림
  if (g[0] === 0x2001 && g[1] < 0x200) return true; // 2001::/23 IETF 예약(Teredo 2001::/32 포함)
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 문서용
  if (g[0] === 0x2002) return true; // 6to4
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA(메타데이터 fd00:ec2::254 포함)
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 링크 로컬
  if ((g[0] & 0xffc0) === 0xfec0) return true; // fec0::/10 사이트 로컬(폐기)
  if ((g[0] & 0xff00) === 0xff00) return true; // 멀티캐스트
  return false;
}

/** 공개 인터넷 주소가 아니면 true. 못 읽는 글자도 true(닫힌 쪽으로). */
export function isBlockedAddress(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) return isBlockedIpv4(ip);
  if (kind === 6) return isBlockedIpv6(ip);
  return true;
}

// ── 주소 · 로그인 판정 ─────────────────────────────────────────────────────────

/** URL 검사 — https · 기본 포트 · 계정 없음. 통과하면 이름(대괄호 없는 IPv6). */
export function checkUrl(raw: string | URL): { ok: true; url: URL; host: string } | { ok: false; error: "invalid_url" | "not_https" } {
  let url: URL;
  try {
    url = typeof raw === "string" ? new URL(raw.trim()) : new URL(raw.href);
  } catch {
    return { ok: false, error: "invalid_url" };
  }
  if (url.protocol !== "https:") return { ok: false, error: "not_https" };
  if (url.username || url.password) return { ok: false, error: "invalid_url" };
  if (url.port && url.port !== "443") return { ok: false, error: "invalid_url" };
  const host = url.hostname.replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  if (!host) return { ok: false, error: "invalid_url" };
  url.hash = "";
  return { ok: true, url, host };
}

const LOGIN_PATH_RE = /(^|[/._-])(login|log-in|logon|signin|sign-in|sso|saml|oauth2?|auth|authorize|authenticate|session\/new)([/._?=-]|$)/i;
const LOGIN_HOST_RE = /^(login|signin|sso|auth|accounts|account|id)\./i;

/** 다시 보내는 곳이 로그인 화면인가(경로 · 이름). */
/**
 * 예약 채널(에어비앤비 각 나라 도메인 · 짧은 주소 · 부킹닷컴 등)의 페이지 — 직접 읽지 않는다(채널 약관 · 로그인 벽).
 * 도메인 끝이 정확히 채널일 때만 — `myairbnb-guide.com` 처럼 이름만 비슷한 일반 도메인은 막지 않는다.
 */
const CHANNEL_HOST_RE =
  /(?:^|\.)(?:airbnb\.(?:[a-z]{2,3}|com?\.[a-z]{2})|abnb\.me|booking\.com|agoda\.com|vrbo\.com|expedia\.(?:[a-z]{2,3}|com?\.[a-z]{2}))$/;
export function isChannelHost(host: string): boolean {
  return CHANNEL_HOST_RE.test(host.trim().toLowerCase().replace(/\.$/, ""));
}

export function isLoginRedirect(target: URL): boolean {
  return LOGIN_HOST_RE.test(target.hostname) || LOGIN_PATH_RE.test(target.pathname);
}

/** HTML 에 비밀번호 칸이 있으면 로그인 화면으로 본다. */
const LOGIN_SCAN_CHARS = 256 * 1024;

export function looksLikeLoginPage(html: string): boolean {
  // 앞 256KB · 태그 안 500자까지만 — 「<input 」 반복 같은 입력에 되짚기가 길어지지 않게.
  return /<input\b[^>]{0,500}?\btype\s{0,20}=\s{0,20}["']?password\b/i.test(html.slice(0, LOGIN_SCAN_CHARS));
}

function mediaType(header: string | null): { type: string; charset: string | null } {
  const [type, ...params] = (header ?? "").split(";");
  const charset = params.map((p) => /^\s*charset\s*=\s*"?([^";\s]+)"?/i.exec(p)?.[1] ?? null).find(Boolean) ?? null;
  return { type: type.trim().toLowerCase(), charset: charset ? charset.toLowerCase() : null };
}

function isAllowedType(type: string): type is SafeFetchType {
  return (SAFE_FETCH_TYPES as readonly string[]).includes(type);
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

// ── 기본 전송(검사한 IP 로 고정) ───────────────────────────────────────────────

async function defaultResolve(hostname: string): Promise<ResolvedAddress[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({ address: row.address, family: row.family === 6 ? 6 : 4 }));
}

const NULL_BODY_STATUS = new Set([101, 204, 205, 304]);

/** `https.request` + 고정 `lookup` — 이름 대신 검사한 IP 로 연결. 압축은 풀어서(크기 상한은 풀린 바이트에). */
export const pinnedHttpsRequest: PinnedRequest = (url, addresses, signal) =>
  new Promise<Response>((resolve, reject) => {
    const req = httpsRequest(
      {
        protocol: "https:",
        hostname: url.hostname.replace(/^\[(.*)\]$/, "$1"),
        servername: isIP(url.hostname.replace(/^\[(.*)\]$/, "$1")) ? undefined : url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "GET",
        signal,
        // 전역 Agent 를 쓰지 않는다 — NODE_USE_ENV_PROXY · HTTPS_PROXY 가 켜진 환경에서 프록시가 이름을 다시 풀면 IP 고정이 풀린다.
        agent: new HttpsAgent({ keepAlive: false }),
        headers: {
          accept: "text/html,text/plain,application/pdf;q=0.9,*/*;q=0.1",
          "accept-encoding": "gzip, deflate, br",
          "user-agent": "Mozilla/5.0 (compatible; FoldyReferenceReader/1.0)",
        },
        lookup: (_hostname, options, callback) => {
          // autoSelectFamily 가 켜진 Node 는 `all: true` 로 부른다.
          if ((options as { all?: boolean }).all) {
            (callback as unknown as (err: null, list: readonly ResolvedAddress[]) => void)(null, addresses);
          } else {
            callback(null, addresses[0].address, addresses[0].family);
          }
        },
      },
      (res) => {
        const headers = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (value === undefined) continue;
          headers.set(key, Array.isArray(value) ? value.join(", ") : value);
        }
        const status = res.statusCode ?? 0;
        if (status < 200 || status > 599 || NULL_BODY_STATUS.has(status)) {
          res.resume();
          resolve(new Response(null, { status: status >= 200 && status <= 599 ? status : 502, headers }));
          return;
        }
        const encoding = (res.headers["content-encoding"] ?? "").toString().toLowerCase().trim();
        let stream: Readable = res;
        if (encoding === "gzip" || encoding === "x-gzip") stream = res.pipe(createGunzip());
        else if (encoding === "deflate") stream = res.pipe(createInflate());
        else if (encoding === "br") stream = res.pipe(createBrotliDecompress());
        if (stream !== res) {
          headers.delete("content-encoding");
          headers.delete("content-length");
          res.on("error", (error) => stream.destroy(error));
        }
        resolve(new Response(Readable.toWeb(stream) as ReadableStream<Uint8Array>, { status, headers }));
      },
    );
    req.on("error", reject);
    req.end();
  });

// ── 읽기 ──────────────────────────────────────────────────────────────────────

function isAbort(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError");
}

async function resolveChecked(
  host: string,
  resolve: (hostname: string) => Promise<ResolvedAddress[]>,
  signal: AbortSignal,
): Promise<{ ok: true; addresses: ResolvedAddress[] } | { ok: false; error: "blocked_address" | "invalid_url" | "timeout" }> {
  const literal = isIP(host);
  if (literal) return isBlockedAddress(host) ? { ok: false, error: "blocked_address" } : { ok: true, addresses: [{ address: host, family: literal === 6 ? 6 : 4 }] };
  let list: ResolvedAddress[];
  try {
    list = await untilAborted(resolve(host), signal);
  } catch {
    return signal.aborted ? { ok: false, error: "timeout" } : { ok: false, error: "invalid_url" };
  }
  if (list.length === 0) return { ok: false, error: "invalid_url" };
  // 하나라도 내부면 거절 — 섞어 돌려주는 이름으로 우회하지 못하게.
  if (list.some((entry) => isBlockedAddress(entry.address))) return { ok: false, error: "blocked_address" };
  return { ok: true, addresses: list };
}

/** 이름 풀기에는 끊을 길이 없다 — 전체 시간 제한(signal)이 오면 기다리지 않고 넘어간다. */
function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/** 공개 https 주소 하나를 안전하게 읽는다. 실패는 오류 키로만(주소 · 본문은 돌려주지 않음). */
export async function safeFetch(rawUrl: string, deps: SafeFetchDeps = {}): Promise<SafeFetchResult> {
  const resolve = deps.resolve ?? defaultResolve;
  const request = deps.request ?? pinnedHttpsRequest;
  const maxBytes = deps.maxBytes ?? SAFE_FETCH_DEFAULTS.maxBytes;
  const maxRedirects = deps.maxRedirects ?? SAFE_FETCH_DEFAULTS.maxRedirects;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), deps.timeoutMs ?? SAFE_FETCH_DEFAULTS.timeoutMs);
  const timedOut = () => controller.signal.aborted;

  try {
    let current = checkUrl(rawUrl);
    for (let hop = 0; ; hop += 1) {
      if (!current.ok) return { ok: false, error: current.error };
      // 예약 채널 페이지는 첫 주소든 다시 보내기 끝이든 읽지 않는다(요청 전에 거절).
      if (isChannelHost(current.host)) return { ok: false, error: "blocked_address" };
      const checked = await resolveChecked(current.host, resolve, controller.signal);
      if (timedOut()) return { ok: false, error: "timeout" };
      if (!checked.ok) return { ok: false, error: checked.error };

      let response: Response;
      try {
        response = await request(current.url, checked.addresses, controller.signal);
      } catch (error) {
        if (timedOut() || isAbort(error)) return { ok: false, error: "timeout" };
        return { ok: false, error: "http_error" };
      }
      const status = response.status;

      if (status >= 300 && status < 400) {
        await response.body?.cancel().catch(() => undefined);
        const location = response.headers.get("location");
        if (!location) return { ok: false, error: "http_error", status };
        if (hop >= maxRedirects) return { ok: false, error: "too_many_redirects" };
        let target: URL;
        try {
          target = new URL(location, current.url);
        } catch {
          return { ok: false, error: "invalid_url" };
        }
        if (isLoginRedirect(target)) return { ok: false, error: "login_required" };
        current = checkUrl(target);
        continue;
      }
      if (status === 401 || status === 403 || status === 407) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, error: "login_required", status };
      }
      if (status < 200 || status >= 300) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, error: "http_error", status };
      }

      const { type, charset } = mediaType(response.headers.get("content-type"));
      if (!isAllowedType(type)) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, error: "unsupported_type" };
      }
      const declared = Number(response.headers.get("content-length"));
      if (Number.isFinite(declared) && declared > maxBytes) {
        await response.body?.cancel().catch(() => undefined);
        return { ok: false, error: "too_large" };
      }
      let bytes: Uint8Array | null;
      try {
        bytes = await readCapped(response, maxBytes);
      } catch (error) {
        if (timedOut() || isAbort(error)) return { ok: false, error: "timeout" };
        return { ok: false, error: "http_error" };
      }
      if (!bytes) return { ok: false, error: "too_large" };
      if (type === "text/html" && looksLikeLoginPage(new TextDecoder("utf-8").decode(bytes.subarray(0, LOGIN_SCAN_CHARS * 4)))) return { ok: false, error: "login_required" };
      return { ok: true, url: current.url.href, contentType: type, charset, bytes };
    }
  } finally {
    clearTimeout(timer);
  }
}
