// 답장 사진 — 고르기 → 줄이기(위치 같은 사진 속 정보 지움) → 자리 받기 → 올리기 → 보낼 경로. 화면 · 기기 기능과 떨어진 순수 모듈.
//
// - 한 번에 한 대화의 사진만 든다. 대화를 바꾸거나 회사 바꾸기 · 로그아웃이면 올림을 끊고 임시 파일을 지운다(웹과 같다).
// - 원본은 올리지 않는다 — 줄인 파일만 올리고, 원본은 줄이자마자 지운다. 줄인 파일도 빼거나 · 보내거나 · 버릴 때 지운다.
// - 실패한 장만 새 자리를 받아 다시 올린다. 스스로 되풀이하지 않는다. 올림 표(token)는 로그에 찍지 않는다.
import { GUEST_WRITE_LIMITS } from '../core/contract';
import type { SlotsOutcome } from './write';

export type PhotoSource = { uri: string; width?: number; height?: number };
export type PreparedPhoto = { ok: true; uri: string; bytes: number; width: number; height: number } | { ok: false; reason: 'too_large' | 'unreadable' };
export type PhotoNotice = 'max' | 'too_large' | 'unreadable';
export type PhotoItem = {
  id: string;
  /** 줄인 임시 파일 — 미리 보기에 쓴다. */
  uri: string;
  status: 'uploading' | 'ready' | 'failed';
  progress: number;
  path: string | null;
};
export type PhotosState = { conversationId: string | null; items: PhotoItem[]; preparing: number };

export const PHOTO_MIME = 'image/jpeg';

export type PhotosDeps = {
  /** 줄이고 다시 그린 JPEG 파일을 만든다(사진 속 정보가 빠진다). */
  prepare: (source: PhotoSource) => Promise<PreparedPhoto>;
  slots: (conversationId: string, mimes: readonly string[], signal: AbortSignal) => Promise<SlotsOutcome>;
  upload: (slot: { bucket: string; path: string; token: string; mime: string }, uri: string, onProgress: (progress: number) => void, signal: AbortSignal) => Promise<boolean>;
  /** 임시 파일 지우기(실패해도 던지지 않는다). */
  discard: (uri: string) => void;
  newId: () => string;
  /** 이 대화의 사진을 지켜야 한다(보내는 중 · 결과 모름) — 떠나도 올린 사진을 버리지 않는다. */
  held?: (conversationId: string) => boolean;
};

/** 줄일 때 맞출 변 — 긴 쪽이 한도를 넘을 때만. 작은 사진 · 크기를 모르는 사진은 키우지 않는다(null). */
export function resizeFor(width: number, height: number, maxDim: number): { width: number } | { height: number } | null {
  if (Math.max(width, height) <= maxDim) return null;
  return height > width ? { height: maxDim } : { width: maxDim };
}

/** 끊기 신호에 할 일을 건다. 돌려주는 함수로 푼다 — 일이 끝난 뒤 신호에 리스너가 남지 않게. */
export function onAbort(signal: AbortSignal, fn: () => void): () => void {
  if (signal.aborted) {
    fn();
    return () => {};
  }
  signal.addEventListener('abort', fn);
  return () => signal.removeEventListener('abort', fn);
}

/** 보내도 되는가 — 줄이는 중 · 올리는 중이면 `busy`, 실패한 장이 있으면 `failed`. */
export function photoGate(state: PhotosState): 'ready' | 'busy' | 'failed' {
  if (state.preparing > 0 || state.items.some((item) => item.status === 'uploading')) return 'busy';
  return state.items.some((item) => item.status === 'failed') ? 'failed' : 'ready';
}

const EMPTY: PhotosState = { conversationId: null, items: [], preparing: 0 };

export function createPhotos(deps: PhotosDeps) {
  let state: PhotosState = EMPTY;
  /** 대화를 떠날 때마다 오른다 — 늦게 끝난 줄이기 · 자리 받기 · 올림이 새 대화를 건드리지 않게. */
  let round = 0;
  let aborts = new Map<string, AbortController>();
  /** 지켜야 하는 대화를 떠날 때 맡아 둔, 다 올린 사진. 돌아오면 돌려주고 보내졌으면 치운다. */
  let parked = new Map<string, PhotoItem[]>();
  const listeners = new Set<() => void>();

  function set(next: PhotosState) {
    state = next;
    for (const listener of [...listeners]) listener();
  }
  const patch = (id: string, change: Partial<PhotoItem>) => {
    if (!state.items.some((item) => item.id === id)) return;
    set({ ...state, items: state.items.map((item) => (item.id === id ? { ...item, ...change } : item)) });
  };
  const has = (id: string) => state.items.some((item) => item.id === id);

  async function upload(batch: PhotoItem[]) {
    const conversationId = state.conversationId;
    if (!conversationId || batch.length === 0) return;
    const mine = round;
    const batchControl = new AbortController();
    for (const item of batch) aborts.set(item.id, batchControl);
    const slots = await deps.slots(
      conversationId,
      batch.map(() => PHOTO_MIME),
      batchControl.signal,
    );
    if (mine !== round || slots.kind === 'dropped') return;
    if (slots.kind !== 'ok') {
      for (const item of batch) patch(item.id, { status: 'failed', progress: 0 });
      return;
    }
    const { bucket, uploads } = slots.data;
    await Promise.all(
      batch.map(async (item, i) => {
        const slot = uploads[i];
        if (!has(item.id)) return;
        if (!slot) return patch(item.id, { status: 'failed', progress: 0 });
        const controller = new AbortController();
        aborts.set(item.id, controller);
        let ok = false;
        try {
          ok = await deps.upload(
            { bucket, path: slot.path, token: slot.token, mime: PHOTO_MIME },
            item.uri,
            (progress) => {
              if (mine === round) patch(item.id, { progress });
            },
            controller.signal,
          );
        } catch {
          ok = false;
        }
        if (mine !== round || !has(item.id)) return;
        if (aborts.get(item.id) === controller) aborts.delete(item.id);
        patch(item.id, ok ? { status: 'ready', progress: 1, path: slot.path } : { status: 'failed', progress: 0 });
      }),
    );
  }

  function clear(next: PhotosState, keep: readonly PhotoItem[] = []) {
    round += 1;
    for (const controller of aborts.values()) controller.abort();
    aborts = new Map();
    for (const item of state.items) if (!keep.includes(item)) deps.discard(item.uri);
    if (state !== next) set(next);
  }

  return {
    getState: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    /**
     * 대화를 연다(닫으면 `null`). 다른 대화였고 붙여 둔 사진을 버렸으면 `true`.
     * 떠나는 대화가 보내는 중이거나 결과를 모르면 다 올린 사진은 맡아 두고, 그 대화로 돌아오면 돌려준다.
     */
    open(conversationId: string | null): boolean {
      const from = state.conversationId;
      if (from === conversationId) return false;
      const keep = from && deps.held?.(from) ? state.items.filter((item) => item.status === 'ready' && item.path) : [];
      const lost = state.items.length - keep.length > 0 || state.preparing > 0;
      if (from && keep.length > 0) parked.set(from, keep);
      const back = conversationId ? (parked.get(conversationId) ?? []) : [];
      if (conversationId) parked.delete(conversationId);
      clear(conversationId ? { conversationId, items: back, preparing: 0 } : EMPTY, keep);
      return lost;
    },
    /** 고른 사진을 넣는다. 알릴 것이 있으면 돌려준다. */
    async add(sources: readonly PhotoSource[]): Promise<PhotoNotice | null> {
      if (!state.conversationId) {
        for (const source of sources) deps.discard(source.uri);
        return null;
      }
      const mine = round;
      const room = Math.max(0, GUEST_WRITE_LIMITS.photoMaxCount - state.items.length - state.preparing);
      let notice: PhotoNotice | null = sources.length > room ? 'max' : null;
      for (const source of sources.slice(room)) deps.discard(source.uri);
      const taken = sources.slice(0, room);
      if (taken.length === 0) return notice;
      set({ ...state, preparing: state.preparing + taken.length });
      const added: PhotoItem[] = [];
      for (const source of taken) {
        let prepared: PreparedPhoto;
        try {
          prepared = await deps.prepare(source);
        } catch {
          prepared = { ok: false, reason: 'unreadable' };
        }
        deps.discard(source.uri);
        if (mine !== round) {
          if (prepared.ok) deps.discard(prepared.uri);
          continue;
        }
        if (!prepared.ok) {
          notice = notice === 'max' || notice === null ? prepared.reason : notice;
          set({ ...state, preparing: state.preparing - 1 });
          continue;
        }
        const item: PhotoItem = { id: deps.newId(), uri: prepared.uri, status: 'uploading', progress: 0, path: null };
        added.push(item);
        set({ ...state, preparing: state.preparing - 1, items: [...state.items, item] });
      }
      if (mine === round) void upload(added);
      return notice;
    },
    remove(id: string) {
      const item = state.items.find((current) => current.id === id);
      if (!item) return;
      const controller = aborts.get(id);
      aborts.delete(id);
      // 묶음 자리 받기 중이면 다른 장까지 끊지 않는다 — 그 장은 줄에서 빠졌으니 올리지 않는다.
      if (controller && ![...aborts.values()].includes(controller)) controller.abort();
      deps.discard(item.uri);
      set({ ...state, items: state.items.filter((current) => current.id !== id) });
    },
    retry(id: string) {
      const item = state.items.find((current) => current.id === id);
      if (!item || item.status !== 'failed') return;
      patch(id, { status: 'uploading', progress: 0 });
      void upload([{ ...item, status: 'uploading', progress: 0 }]);
    },
    /** 보낸 사진을 뺀다. `conversationId` 를 주면 그 대화의 사진만 — 떠나 있는 사이 보내졌으면 맡아 둔 것을 치운다. */
    sent(ids: readonly string[], conversationId?: string) {
      if (conversationId && conversationId !== state.conversationId) {
        const waiting = parked.get(conversationId);
        if (!waiting) return;
        for (const item of waiting) if (ids.includes(item.id)) deps.discard(item.uri);
        const rest = waiting.filter((item) => !ids.includes(item.id));
        if (rest.length > 0) parked.set(conversationId, rest);
        else parked.delete(conversationId);
        return;
      }
      const gone = state.items.filter((item) => ids.includes(item.id));
      if (gone.length === 0) return;
      for (const item of gone) deps.discard(item.uri);
      set({ ...state, items: state.items.filter((item) => !ids.includes(item.id)) });
    },
    /** 서버가 보낼 때 사진이 없다고 했다(`photo_missing`) — 실패로 돌려 「다시 올리기」가 되게 한다. 떠나 있으면 맡아 둔 것을. */
    missing(ids: readonly string[], conversationId?: string) {
      const lost = (item: PhotoItem): PhotoItem => (ids.includes(item.id) && item.status === 'ready' ? { ...item, status: 'failed', progress: 0, path: null } : item);
      if (conversationId && conversationId !== state.conversationId) {
        const waiting = parked.get(conversationId);
        if (waiting) parked.set(conversationId, waiting.map(lost));
        return;
      }
      if (state.items.some((item) => lost(item) !== item)) set({ ...state, items: state.items.map(lost) });
    },
    ready: () => state.items.filter((item) => item.status === 'ready' && item.path).map((item) => ({ id: item.id, path: item.path as string })),
    /** 회사 바꾸기 · 로그아웃 · 세션 끝. */
    drop() {
      for (const waiting of parked.values()) for (const item of waiting) deps.discard(item.uri);
      parked = new Map();
      clear(EMPTY);
    },
  };
}

export type Photos = ReturnType<typeof createPhotos>;
