// 대화 화면의 줄 · 사진 칸 상태 — 순수 로직(React · 네이티브 없음).
import type { AppGuestMessage, AppGuestMessageImage } from '../core/contract';

import { tokyoDateKey } from './model';

export type ThreadRow =
  | { type: 'day'; key: string; ymd: string }
  | { type: 'message'; key: string; message: AppGuestMessage };

/**
 * 뒤집힌 목록에 넣을 줄 — 최신 메시지가 0번이다. 날짜 줄은 그날 가장 옛 메시지 다음(화면에서는 바로 위)에 둔다.
 * `messages` 는 서버가 준 순서(옛 → 최신) 그대로다.
 */
export function threadRows(messages: readonly AppGuestMessage[]): ThreadRow[] {
  const rows: ThreadRow[] = [];
  let day: string | null = null;
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    const ymd = tokyoDateKey(message.sentAt);
    if (day !== null && ymd !== day) rows.push({ type: 'day', key: `day:${day}`, ymd: day });
    day = ymd;
    rows.push({ type: 'message', key: message.id, message });
  }
  if (day !== null) rows.push({ type: 'day', key: `day:${day}`, ymd: day });
  return rows;
}

/**
 * 사진 한 칸의 상태.
 *  - primary: 서버가 준 주소(작은 그림 · 큰 그림)
 *  - fallback: 보관본이 안 열려 원래 주소를 쓰는 중
 *  - waiting: 대화를 다시 읽어 새 주소를 기다리는 중
 *  - broken: 다 해 봤다 — 웹과 같은 대체 모양
 */
export type PhotoState = { stage: 'primary' | 'fallback' | 'waiting' | 'broken'; epoch: number };

export function initialPhoto(epoch: number): PhotoState {
  return { stage: 'primary', epoch };
}

/** 지금 그릴 주소 — 없으면 그림 대신 글(대체 모양 · 기다리는 칸)을 그린다. */
export function photoSource(image: AppGuestMessageImage, state: PhotoState, size: 'thumb' | 'full'): string | null {
  if (image.unavailable) return null;
  if (state.stage === 'primary') return size === 'thumb' ? image.thumb : image.full;
  if (state.stage === 'fallback') return image.fallback;
  return null;
}

/**
 * 그림을 못 불러왔다. 보관본이면 원래 주소를 먼저 쓰고, 그다음에는 대화를 다시 읽어 달라고 한다(`ask` = store.imageFailed).
 * 같은 사진은 저장소가 한 번만 다시 읽으므로, 두 번째부터는 대체 모양에서 멈춘다 — 끝없이 되풀이하지 않는다.
 */
export function photoAfterError(
  state: PhotoState,
  image: AppGuestMessageImage,
  ask: (sourceUrl: string) => 'retrying' | 'gave-up',
): PhotoState {
  if (state.stage === 'broken' || state.stage === 'waiting') return state;
  if (state.stage === 'primary' && image.stored && image.fallback) return { ...state, stage: 'fallback' };
  return { ...state, stage: ask(image.sourceUrl) === 'retrying' ? 'waiting' : 'broken' };
}

/** 다시 읽기가 끝났다(`mediaEpoch` 가 올랐다) — 기다리던 칸만 새 주소로 다시 그린다. */
export function photoAfterEpoch(state: PhotoState, epoch: number): PhotoState {
  if (state.stage !== 'waiting' || epoch === state.epoch) return state;
  return { stage: 'primary', epoch };
}
