import "server-only";

import { APP_API_ERROR_STATUS, type AppApiErrorKey } from "@/lib/app-api/contract/errors";

/** 앱 API 응답 공용 — 늘 JSON · `Cache-Control: no-store`. 토큰 · 고객 정보가 중간 캐시에 남지 않게. */
const BASE_HEADERS = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
} as const;

export function appJson(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { ...BASE_HEADERS, ...extraHeaders } });
}

/**
 * `{ok:false, errorKey}` — 상태 코드는 약속 표(`APP_API_ERROR_STATUS`)에서. 문장을 넣지 않는다(문구는 앱 사전).
 * `reason` 은 같은 상태 안에서 까닭을 가르는 **정해진 키**다(예: 손님 메시지 쓰기 — `contract/guest-write.ts`). 자유 글을 넣지 않는다.
 */
export function appError(errorKey: AppApiErrorKey, extra: { retryAfterSeconds?: number; reason?: string } = {}): Response {
  const retry = extra.retryAfterSeconds && extra.retryAfterSeconds > 0 ? Math.ceil(extra.retryAfterSeconds) : null;
  return appJson(
    { ok: false, errorKey, ...(extra.reason ? { reason: extra.reason } : {}), ...(retry ? { retryAfterSeconds: retry } : {}) },
    APP_API_ERROR_STATUS[errorKey],
    retry ? { "Retry-After": String(retry) } : {},
  );
}

const MAX_BODY_BYTES = 16 * 1024;

/**
 * JSON 몸통 읽기. 비었으면 `undefined`, 너무 크거나 JSON 이 아니면 `invalid`. 내용을 기록하지 않는다.
 * `maxBytes` — 몸통 크기 한도(**UTF-8 바이트**, 기본 16KB). 긴 글을 받는 주소만 넓힌다.
 *
 * - `Content-Length` 가 한도를 넘으면 **읽기 전에** 거절한다.
 * - 머리말이 없거나 실제보다 작게 적혀 있어도 믿지 않는다 — 조각으로 흘려 읽다가 한도를 넘는 순간 멈춘다(끝까지 받지 않는다).
 */
export async function readJsonBody(request: Request, maxBytes: number = MAX_BODY_BYTES): Promise<{ ok: true; value: unknown } | { ok: false }> {
  const declared = request.headers.get("content-length");
  if (declared !== null && /^\d+$/.test(declared.trim()) && Number(declared) > maxBytes) return { ok: false };
  let text: string;
  try {
    const stream = request.body;
    if (!stream) return { ok: true, value: undefined };
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    text = new TextDecoder().decode(bytes);
  } catch {
    return { ok: false };
  }
  if (!text.trim()) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}
