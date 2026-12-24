import "server-only";

/**
 * 웹훅 보내기 전송(0-I D · 56b §5) — 회사가 넣은 남의 주소로 서버가 POST 한다.
 *
 * - 주소 검사는 `address-guard.ts` 한 벌: https · 443 · 계정 없음 · 이름이 푸는 **모든** 주소가 공개 주소.
 *   저장할 때도 보낼 때도 매번 이 함수를 지난다(따로 「저장 때만 검사」하는 길이 없다).
 * - 연결은 검사한 IP 로만(`lookup` 고정, SNI · Host · 인증서는 원래 이름) — DNS 리바인딩을 막는다.
 * - 3xx 는 따라가지 않는다(코드 그대로 돌려준다 — 부르는 쪽이 실패로 센다). 전체 10초.
 * - 응답 본문은 읽지 않는다 — 헤더를 받는 즉시 연결을 끊는다(남의 서버가 큰 본문으로 우리를 붙잡지 못하게).
 * - 결과에는 상태 코드 · `retry-after` 초 · 짧은 오류 코드만. 주소 · 본문 · 헤더 값은 돌려주지도 남기지도 않는다.
 *
 * `deps` 는 시험용 주입구(가짜 이름 풀기 · 가짜 전송)다. 주소 검사 자체를 끄는 옵션은 없다 —
 * 운영 코드(`webhook-delivery.ts` · 서버 액션)는 `deps` 를 넘기지 않는다.
 */

import { Agent as HttpsAgent, request as httpsRequest } from "node:https";
import { isIP } from "node:net";
import { checkUrl, defaultResolve, resolveChecked, type ResolvedAddress } from "@/lib/net/address-guard";

export const WEBHOOK_POST_TIMEOUT_MS = 10_000;
/** `retry-after` 로 받아들이는 가장 긴 기다림(초) — 그보다 길면 이 값으로 자른다. */
export const WEBHOOK_RETRY_AFTER_MAX_SECONDS = 24 * 60 * 60;

/** 발송 기록(`last_error`)에 그대로 들어가는 코드 — DB 제약 `^[a-z0-9_.:-]{1,80}$` 안. */
export type WebhookPostError = "invalid_url" | "not_https" | "blocked_address" | "dns_failed" | "timeout" | "connect_failed";

export type WebhookPostResult =
  | { ok: true; status: number }
  | { ok: false; status: number; error: `http_${number}`; retryAfterSeconds: number | null }
  | { ok: false; status: null; error: WebhookPostError; retryAfterSeconds: null };

export type WebhookTransportResponse = { status: number; retryAfter: string | null };

/** 검사를 지난 주소로 POST 하나 — 응답 본문은 읽지 않는다. */
export type WebhookTransport = (
  url: URL,
  addresses: readonly ResolvedAddress[],
  request: { body: string; headers: Readonly<Record<string, string>>; signal: AbortSignal },
) => Promise<WebhookTransportResponse>;

export type WebhookPostDeps = {
  resolve?: (hostname: string) => Promise<ResolvedAddress[]>;
  transport?: WebhookTransport;
  timeoutMs?: number;
  now?: () => number;
};

/** `retry-after` — 초(정수) 또는 HTTP 날짜. 못 읽거나 지난 시각이면 null. */
export function parseRetryAfter(header: string | null | undefined, nowMs: number): number | null {
  const value = header?.trim();
  if (!value) return null;
  let seconds: number;
  if (/^\d{1,9}$/.test(value)) seconds = Number(value);
  else {
    const at = Date.parse(value);
    if (!Number.isFinite(at)) return null;
    seconds = Math.ceil((at - nowMs) / 1000);
  }
  if (seconds <= 0) return null;
  return Math.min(seconds, WEBHOOK_RETRY_AFTER_MAX_SECONDS);
}

/** 연결에 쓰는 이름 — IPv6 대괄호와 끝의 점(`example.com.`)을 뗀다. 점이 남으면 인증서 이름 · Host 헤더와 어긋난다. */
export function webhookTlsHost(url: URL): { hostname: string; servername: string | undefined } {
  const hostname = url.hostname.replace(/^\[(.*)\]$/, "$1").replace(/\.$/, "");
  return { hostname, servername: isIP(hostname) ? undefined : hostname };
}

export const pinnedHttpsPost: WebhookTransport = (url, addresses, request) =>
  new Promise<WebhookTransportResponse>((resolve, reject) => {
    const { hostname, servername } = webhookTlsHost(url);
    const req = httpsRequest(
      {
        protocol: "https:",
        hostname,
        servername,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: "POST",
        signal: request.signal,
        // 전역 Agent 를 쓰지 않는다 — 프록시 환경 변수가 켜져 있으면 프록시가 이름을 다시 풀어 IP 고정이 풀린다.
        agent: new HttpsAgent({ keepAlive: false }),
        headers: { ...request.headers, "content-length": String(Buffer.byteLength(request.body)) },
        lookup: (_hostname, options, callback) => {
          if ((options as { all?: boolean }).all) {
            (callback as unknown as (err: null, list: readonly ResolvedAddress[]) => void)(null, addresses);
          } else {
            callback(null, addresses[0].address, addresses[0].family);
          }
        },
      },
      (res) => {
        const retryAfter = res.headers["retry-after"];
        resolve({ status: res.statusCode ?? 0, retryAfter: typeof retryAfter === "string" ? retryAfter : null });
        res.destroy();
      },
    );
    req.on("error", reject);
    req.end(request.body);
  });

/** 웹훅 주소가 보낼 수 있는 모양인가(https · 443 · 계정 없음) — 화면 입력을 받자마자 보는 싼 검사. 내부망 판정은 보낼 때 한다. */
export function checkWebhookUrl(raw: string): ReturnType<typeof checkUrl> {
  return checkUrl(raw);
}

/** 웹훅 한 번 보내기. 던지지 않는다. */
export async function postWebhook(
  rawUrl: string,
  request: { body: string; headers: Readonly<Record<string, string>> },
  deps: WebhookPostDeps = {},
): Promise<WebhookPostResult> {
  const fail = (error: WebhookPostError): WebhookPostResult => ({ ok: false, status: null, error, retryAfterSeconds: null });
  const checked = checkUrl(rawUrl);
  if (!checked.ok) return fail(checked.error);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("timeout", "TimeoutError")), deps.timeoutMs ?? WEBHOOK_POST_TIMEOUT_MS);
  try {
    const resolved = await resolveChecked(checked.host, deps.resolve ?? defaultResolve, controller.signal);
    if (!resolved.ok) return fail(resolved.error === "invalid_url" ? "dns_failed" : resolved.error);
    let response: WebhookTransportResponse;
    try {
      response = await (deps.transport ?? pinnedHttpsPost)(checked.url, resolved.addresses, {
        body: request.body,
        headers: request.headers,
        signal: controller.signal,
      });
    } catch {
      return fail(controller.signal.aborted ? "timeout" : "connect_failed");
    }
    const status = Number.isInteger(response.status) && response.status >= 100 && response.status <= 599 ? response.status : 0;
    if (status >= 200 && status < 300) return { ok: true, status };
    if (status === 0) return fail("connect_failed");
    return {
      ok: false,
      status,
      error: `http_${status}`,
      retryAfterSeconds: parseRetryAfter(response.retryAfter, (deps.now ?? Date.now)()),
    };
  } finally {
    clearTimeout(timer);
  }
}
