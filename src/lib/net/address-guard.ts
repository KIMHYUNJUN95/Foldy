import "server-only";

/**
 * 바깥 주소로 나가는 서버 요청의 공용 검사(SSRF) — 링크 안전 읽기(`src/lib/ai/safe-fetch.ts`)와 웹훅 발송(`webhook-post.ts`)이 한 벌을 쓴다.
 *
 * - `https` 만 · 기본 포트(443)만 · 주소에 계정(user:pass@) 금지.
 * - 이름을 DNS 로 모두 풀어(`lookup all`) 하나라도 사설 · 루프백 · 링크 로컬 · CGNAT · 메타데이터 · 멀티캐스트 · 예약 ·
 *   IPv6 ULA · IPv4 를 품은 IPv6(mapped · NAT64 · 6to4 · Teredo)이면 거절.
 * - 연결은 여기서 검사한 주소(`ResolvedAddress`)로만 한다 — 검사와 연결 사이에 DNS 가 바뀌어도 내부 주소로 가지 않게.
 */

import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type ResolvedAddress = { address: string; family: 4 | 6 };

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

// ── 주소 판정 ─────────────────────────────────────────────────────────────────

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

// ── 이름 풀기 ─────────────────────────────────────────────────────────────────

export async function defaultResolve(hostname: string): Promise<ResolvedAddress[]> {
  const rows = await dnsLookup(hostname, { all: true, verbatim: true });
  return rows.map((row) => ({ address: row.address, family: row.family === 6 ? 6 : 4 }));
}

export async function resolveChecked(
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
export function untilAborted<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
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
