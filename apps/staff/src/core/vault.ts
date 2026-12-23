// 기기에 둔 로그인 한 덩어리 — 누구인지 · 앱 토큰 · 웹 화면용 토큰(또는 「이미 들어감」) · 마지막 회사를 **함께** 저장한다.
// 따로 저장하면 중간에 꺼졌을 때 「웹 토큰이 없음」과 「이미 들어감」을 가릴 수 없다. 순수 로직(저장소는 밖에서 넣는다).
// 세대(generation): 로그인 · 로그아웃마다 오른다. 늦게 끝난 갱신은 세대가 다르면 저장되지 않는다.
import { looksLikeJwt, type AppSessionTokens } from './contract';

export type SessionRecord = {
  v: 1;
  userId: string;
  /** 마지막으로 `/me` 가 알려 준 회사. 다음에 다른 회사가 오면 웹 저장소를 비운다. */
  orgId: string | null;
  app: AppSessionTokens;
  /** pending = 아직 웹에 넘기지 않은 토큰이 있다. entered = 웹 쿠키가 심겼다(토큰은 지웠다). */
  web: { state: 'pending'; tokens: AppSessionTokens } | { state: 'entered' };
};

export type VaultStorage = {
  get: () => Promise<string | null>;
  set: (value: string) => Promise<void>;
  remove: () => Promise<void>;
  /** 앱을 (다시) 깐 뒤 처음 켜는가 — 앱을 지우면 같이 사라지는 저장소로 판정한다(iOS 키체인은 지워도 남는다). */
  isFirstRun: () => Promise<boolean>;
  setFirstRunDone: (done: boolean) => Promise<void>;
};

export type OpenResult =
  | { kind: 'ok' }
  | { kind: 'none'; firstRun: boolean }
  /** 저장된 값이 어긋나 있다 — 누구인지 확신할 수 없으므로 지우고 다시 로그인. */
  | { kind: 'invalid' }
  /** 읽지 못했다 — 「없음」이 아니다. 지우지 말고 다시 시도. */
  | { kind: 'error' };

const EMPTY = JSON.stringify({ v: 1, none: true });

/** 접근 토큰(JWT)이 말하는 주인. 서명 확인이 아니다 — 저장한 것끼리 같은 사람인지 맞춰 보는 데만 쓴다. */
export function jwtSubject(token: unknown): string | null {
  if (!looksLikeJwt(token)) return null;
  try {
    const part = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(part.padEnd(Math.ceil(part.length / 4) * 4, '='))) as { sub?: unknown } | null;
    return typeof payload?.sub === 'string' && payload.sub ? payload.sub : null;
  } catch {
    return null;
  }
}

export function readTokens(value: unknown): AppSessionTokens | null {
  const t = value as Partial<AppSessionTokens> | null | undefined;
  if (!t || typeof t !== 'object' || !looksLikeJwt(t.accessToken) || typeof t.refreshToken !== 'string' || !t.refreshToken) return null;
  return {
    accessToken: t.accessToken,
    refreshToken: t.refreshToken,
    expiresAt: typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt) ? t.expiresAt : null,
  };
}

function parseRecord(raw: string): SessionRecord | 'empty' | null {
  let data: Record<string, unknown> | null;
  try {
    data = JSON.parse(raw) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  if (!data || typeof data !== 'object' || data.v !== 1) return null;
  if (data.none === true) return 'empty';
  const { userId } = data;
  const app = readTokens(data.app);
  if (typeof userId !== 'string' || !userId || !app || jwtSubject(app.accessToken) !== userId) return null;
  const orgId = typeof data.orgId === 'string' ? data.orgId : null;
  const web = data.web as { state?: unknown; tokens?: unknown } | null | undefined;
  if (web?.state === 'entered') return { v: 1, userId, orgId, app, web: { state: 'entered' } };
  const webTokens = web?.state === 'pending' ? readTokens(web.tokens) : null;
  if (!webTokens || jwtSubject(webTokens.accessToken) !== userId) return null;
  return { v: 1, userId, orgId, app, web: { state: 'pending', tokens: webTokens } };
}

export function createVault(storage: VaultStorage) {
  let current: SessionRecord | null = null;
  let generation = 0;
  /** 메모리 값이 기기에 아직 저장되지 않았다. */
  let dirty = false;
  // 저장 · 지우기는 한 줄로 세운다 — 늦은 저장이 지우기 뒤에 끼어들지 않게.
  let queue: Promise<unknown> = Promise.resolve();
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const next = queue.then(work, work);
    queue = next.catch(() => undefined);
    return next;
  }

  async function erase(): Promise<boolean> {
    try {
      await storage.remove();
      return true;
    } catch {
      try {
        await storage.set(EMPTY);
        return true;
      } catch {
        return false;
      }
    }
  }

  function persist(): Promise<boolean> {
    const at = generation;
    dirty = true;
    return enqueue(async () => {
      if (at !== generation || !current) return false;
      const snapshot = current;
      try {
        await storage.set(JSON.stringify(snapshot));
        if (current === snapshot) dirty = false;
        return true;
      } catch {
        return false;
      }
    });
  }

  function clear(): Promise<void> {
    generation += 1;
    current = null;
    dirty = false;
    return enqueue(async () => {
      // 지우지 못했으면 다음에 켤 때 「첫 실행」처럼 먼저 지우게 한다.
      if (!(await erase())) await storage.setFirstRunDone(false).catch(() => undefined);
    });
  }

  return {
    record: () => current,
    generation: () => generation,

    async open(): Promise<OpenResult> {
      return enqueue(async () => {
        let first = false;
        try {
          first = await storage.isFirstRun();
        } catch {
          return { kind: 'error' as const };
        }
        if (first) {
          current = null;
          if (await erase()) await storage.setFirstRunDone(true).catch(() => undefined);
          return { kind: 'none' as const, firstRun: true };
        }
        let raw: string | null;
        try {
          raw = await storage.get();
        } catch {
          return { kind: 'error' as const };
        }
        if (!raw) return { kind: 'none' as const, firstRun: false };
        const parsed = parseRecord(raw);
        if (!parsed) return { kind: 'invalid' as const };
        if (parsed === 'empty') return { kind: 'none' as const, firstRun: false };
        generation += 1;
        current = parsed;
        return { kind: 'ok' as const };
      });
    },

    /** 새 로그인. 저장하지 못하면 false — 메모리에도 남기지 않는다. */
    async begin(login: { userId: string; app: AppSessionTokens; web: AppSessionTokens }): Promise<boolean> {
      generation += 1;
      const at = generation;
      current = { v: 1, userId: login.userId, orgId: null, app: login.app, web: { state: 'pending', tokens: login.web } };
      if (await persist()) return true;
      if (at === generation) await clear();
      return false;
    },

    /**
     * 갱신한 토큰을 바꿔 넣는다. 세대 · 사람이 다르면 false(버린다).
     * 기기에 쓰지 못해도 지금 쓰는 값은 새것이다(옛 갱신 토큰은 이미 쓸 수 없다) — `flush` 때 다시 쓴다.
     */
    async replaceTokens(slot: 'app' | 'web', tokens: AppSessionTokens, at: number): Promise<boolean> {
      if (at !== generation || !current || jwtSubject(tokens.accessToken) !== current.userId) return false;
      if (slot === 'app') current = { ...current, app: tokens };
      else if (current.web.state === 'pending') current = { ...current, web: { state: 'pending', tokens } };
      else return false;
      await persist();
      return at === generation;
    },

    /** 웹 쿠키가 심겼다 — 웹 화면용 토큰을 지운다. */
    async markEntered(): Promise<void> {
      if (!current || current.web.state === 'entered') return;
      current = { ...current, web: { state: 'entered' } };
      await persist();
    },

    async setOrganization(orgId: string): Promise<void> {
      if (!current || current.orgId === orgId) return;
      current = { ...current, orgId };
      await persist();
    },

    async flush(): Promise<void> {
      if (dirty && current) await persist();
    },

    clear,
  };
}

export type Vault = ReturnType<typeof createVault>;
