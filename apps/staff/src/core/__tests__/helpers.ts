// 시험에서만 쓰는 도우미 — 진짜 토큰이 아니다.
import type { AppMeSuccess, AppSessionTokens } from '../contract.ts';

const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

export function jwt(sub: string, mark = 'x'): string {
  return `${b64({ alg: 'none' })}.${b64({ sub, mark })}.sig`;
}

export function tokens(sub: string, mark = 'x', expiresAt: number | null = 4_000_000_000): AppSessionTokens {
  return { accessToken: jwt(sub, mark), refreshToken: `r-${sub}-${mark}`, expiresAt };
}

export function meOf(userId: string, orgId: string): AppMeSuccess {
  return {
    ok: true,
    user: { id: userId, name: userId, email: `${userId}@example.test`, language: 'ko', tier: 'staff', platformOperator: false },
    organization: { id: orgId, name: orgId },
    switchableOrganizations: [],
    capabilities: [],
    enabledFeatures: [],
    bottomTabs: [{ id: 'home', href: '/mobile' }],
    menu: { main: [], ops: [], pinned: [], tabCandidates: [] },
    minimumClientVersion: { ios: '0.0.0', android: '0.0.0' },
    nativeScreens: [],
  };
}

export const tick = () => new Promise<void>((resolve) => setImmediate(resolve));

export function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

/** 메모리로 만든 기기 저장소 — `fail` 로 읽기 · 쓰기 · 지우기 실패를 흉내 낸다. */
export function memoryStorage(initial: string | null = null) {
  const state = { value: initial, fail: new Set<'get' | 'set' | 'remove'>(), firstRun: false, log: [] as string[] };
  return {
    state,
    storage: {
      get: async () => {
        if (state.fail.has('get')) throw new Error('get');
        return state.value;
      },
      set: async (value: string) => {
        if (state.fail.has('set')) throw new Error('set');
        state.value = value;
        state.log.push('set');
      },
      remove: async () => {
        if (state.fail.has('remove')) throw new Error('remove');
        state.value = null;
        state.log.push('remove');
      },
      isFirstRun: async () => state.firstRun,
      setFirstRunDone: async (done: boolean) => {
        state.firstRun = !done;
      },
    },
  };
}
