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

/** `{ok:false, errorKey}` — 상태 코드는 약속 표(`APP_API_ERROR_STATUS`)에서. 문장을 넣지 않는다(문구는 앱 사전). */
export function appError(errorKey: AppApiErrorKey, extra: { retryAfterSeconds?: number } = {}): Response {
  const retry = extra.retryAfterSeconds && extra.retryAfterSeconds > 0 ? Math.ceil(extra.retryAfterSeconds) : null;
  return appJson(
    { ok: false, errorKey, ...(retry ? { retryAfterSeconds: retry } : {}) },
    APP_API_ERROR_STATUS[errorKey],
    retry ? { "Retry-After": String(retry) } : {},
  );
}

const MAX_BODY_BYTES = 16 * 1024;

/** JSON 몸통 읽기. 비었으면 `undefined`, 너무 크거나 JSON 이 아니면 `invalid`. 내용을 기록하지 않는다. */
export async function readJsonBody(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  let text: string;
  try {
    text = await request.text();
  } catch {
    return { ok: false };
  }
  if (text.length > MAX_BODY_BYTES) return { ok: false };
  if (!text.trim()) return { ok: true, value: undefined };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false };
  }
}
