// `/api/app/v1` 호출 — Bearer · 클라이언트 헤더 · 401 `unauthorized` 일 때만 한 번 갱신 뒤 다시.
// 순수 로직(fetch · 토큰 · 갱신은 밖에서 넣는다). 응답 몸통이나 토큰을 오류 글에 싣지 않는다.
import { APP_CLIENT_HEADER, isAppApiErrorKey, type AppApiErrorKey } from './contract';
import type { RefreshOutcome } from './refresh';

export type ApiResult<T> =
  | { kind: 'ok'; data: T }
  /** `reason` — 쓰기 주소가 같은 오류 키 안에서 까닭을 가를 때만 온다(계약 `guest-write`). */
  | { kind: 'error'; errorKey: AppApiErrorKey; retryAfterSeconds: number | null; reason?: string }
  /** 서비스 점검(미들웨어의 503 — 계약 오류 키가 없다). */
  | { kind: 'maintenance' }
  /** 연결 실패 · 시간 초과 · 읽지 못한 응답 — 로그아웃하지 않는다. */
  | { kind: 'network' }
  | { kind: 'aborted' };

type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body?: string; signal?: AbortSignal },
) => Promise<{ status: number; headers: { get(name: string): string | null }; json(): Promise<unknown> }>;

export type ApiDeps = {
  origin: string;
  clientHeader: string;
  fetch: FetchLike;
  /** 지금 접근 토큰. 없으면 null. */
  accessToken: () => Promise<string | null>;
  refresh: (usedAccessToken: string) => Promise<RefreshOutcome>;
  /** 요청 하나의 제한 시간(몸통을 다 읽을 때까지). */
  timeoutMs?: number;
};

export const API_TIMEOUT_MS = 20_000;

export type ApiRequest = {
  method: 'GET' | 'POST' | 'PUT';
  path: string;
  body?: unknown;
  signal?: AbortSignal;
  /** 로그인처럼 토큰 없이 부르는 요청. */
  anonymous?: boolean;
  /** 저장된 토큰 대신 이 토큰으로 한 번만 부른다(갱신하지 않는다) — 이미 버린 세션을 닫을 때. */
  token?: string;
};

function seconds(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : value;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.ceil(n) : null;
}

export function createApi(deps: ApiDeps) {
  async function once<T>(request: ApiRequest, token: string | null): Promise<ApiResult<T>> {
    const headers: Record<string, string> = { accept: 'application/json', [APP_CLIENT_HEADER]: deps.clientHeader };
    if (token) headers.authorization = `Bearer ${token}`;
    if (request.body !== undefined) headers['content-type'] = 'application/json';
    if (request.signal?.aborted) return { kind: 'aborted' };

    // 제한 시간 · 부른 쪽의 취소를 한 신호로. fetch 가 신호를 무시해도 여기서 끝난다.
    const controller = new AbortController();
    let stop: () => void = () => undefined;
    const stopped = new Promise<never>((_, reject) => {
      stop = () => {
        controller.abort();
        reject(new Error('stopped'));
      };
    });
    stopped.catch(() => undefined);
    const timer = setTimeout(stop, deps.timeoutMs ?? API_TIMEOUT_MS);
    request.signal?.addEventListener('abort', stop);

    const exchange = async () => {
      const response = await deps.fetch(`${deps.origin}/api/app/v1/${request.path}`, {
        method: request.method,
        headers,
        ...(request.body !== undefined ? { body: JSON.stringify(request.body) } : {}),
        signal: controller.signal,
      });
      return { response, body: await response.json().catch(() => null) };
    };
    let response: Awaited<ReturnType<FetchLike>>;
    let body: unknown;
    try {
      ({ response, body } = await Promise.race([exchange(), stopped]));
    } catch {
      return request.signal?.aborted ? { kind: 'aborted' } : { kind: 'network' };
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener('abort', stop);
    }
    const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : null;
    if (response.status >= 200 && response.status < 300 && record?.ok === true) return { kind: 'ok', data: record as T };
    if (record && record.ok === false && isAppApiErrorKey(record.errorKey)) {
      return {
        kind: 'error',
        errorKey: record.errorKey,
        retryAfterSeconds: seconds(record.retryAfterSeconds) ?? seconds(response.headers.get('retry-after')),
        ...(typeof record.reason === 'string' ? { reason: record.reason } : {}),
      };
    }
    if (response.status === 503) return { kind: 'maintenance' };
    return { kind: 'network' };
  }

  async function authorized<T>(request: ApiRequest): Promise<ApiResult<T>> {
    const token = await deps.accessToken();
    if (!token) return { kind: 'error', errorKey: 'unauthorized', retryAfterSeconds: null };
    const first = await once<T>(request, token);
    if (first.kind !== 'error' || first.errorKey !== 'unauthorized') return first;
    const refreshed = await deps.refresh(token);
    if (refreshed === 'network') return { kind: 'network' };
    // 그 사이 사람이 바뀌었다 — 새 사람의 토큰으로 앞 사람의 요청을 다시 보내지 않는다.
    if (refreshed === 'stale') return { kind: 'aborted' };
    if (refreshed !== 'ok') return first;
    if (request.signal?.aborted) return { kind: 'aborted' };
    const next = await deps.accessToken();
    if (!next) return first;
    return once<T>(request, next);
  }

  return async function call<T>(request: ApiRequest): Promise<ApiResult<T>> {
    try {
      if (request.anonymous) return await once<T>(request, null);
      if (request.token) return await once<T>(request, request.token);
      return await authorized<T>(request);
    } catch {
      // 토큰 저장소 오류 등 — 로그아웃으로 보지 않는다.
      return { kind: 'network' };
    }
  };
}

export type Api = ReturnType<typeof createApi>;
