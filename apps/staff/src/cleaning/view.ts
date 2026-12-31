// 「오늘 내 방」 화면이 무엇을 그릴지 — 웹(src/components/mobile/shift/today-rooms-view.tsx)과 같은 순서 · 같은 고르기. 순수 로직.
// 방의 상태(대기 · 청소 중 · 끝남 · 안 하는 방)는 서버가 정한다. 여기서는 그 값으로 줄을 가르고 글을 고를 뿐이다.
import type { AppCleaningRefusal, AppMyRoom, AppMyRoomsDay } from '../core/contract';
import { fill, type CleaningCopy, type Copy } from '../i18n/copy';

import type { MyRoomsData } from './parse';

export type Panel =
  | { kind: 'loading' }
  /** `denied` = 이 화면이 없는 사람(403). */
  | { kind: 'problem'; why: 'denied' | 'offline' | 'maintenance' }
  | { kind: 'unread' }
  | { kind: 'ready'; data: MyRoomsData };

type PanelState = { phase: 'idle' | 'loading' | 'ready' | 'denied' | 'offline' | 'maintenance' | 'error'; data: MyRoomsData | null };

export function panelOf({ phase, data }: PanelState): Panel {
  if (phase === 'denied') return { kind: 'problem', why: 'denied' };
  if (data) return { kind: 'ready', data };
  if (phase === 'offline' || phase === 'maintenance') return { kind: 'problem', why: phase };
  return phase === 'error' ? { kind: 'unread' } : { kind: 'loading' };
}

/**
 * 본문 위 안내는 하나만 — 저장됐는지 모름이 새로 읽지 못함보다 먼저다(둘이 겹치면 앞의 것이 뒤의 것을 품는다).
 * 「오늘 방을 읽지 못했어요」는 보여 줄 방 목록이 전혀 없을 때만 본문 자리에 따로 나온다.
 */
export function noticeOf({ unsure, stale }: { unsure: unknown; stale: unknown }): 'unsure' | 'notFresh' | null {
  return unsure ? 'unsure' : stale ? 'notFresh' : null;
}

export type RoomGroups = {
  /** 오늘 청소하는 방 — 번호(1부터)는 이 안의 순서다. */
  work: AppMyRoom[];
  /** 오늘 청소하지 않는 방(예약이 바뀜 · 보류 · 해결됨). */
  blocked: AppMyRoom[];
  done: number;
  /** 지금 방 — 청소 중인 방이 먼저, 없으면 첫 대기 방. */
  current: AppMyRoom | null;
  rest: AppMyRoom[];
  doneRooms: AppMyRoom[];
};

export function groupRooms(rooms: readonly AppMyRoom[]): RoomGroups {
  const work = rooms.filter((room) => !room.skipReason);
  const current = work.find((room) => room.status === 'progress') ?? work.find((room) => room.status === 'pending') ?? null;
  const doneRooms = work.filter((room) => room.status === 'done');
  return {
    work,
    blocked: rooms.filter((room) => room.skipReason),
    done: doneRooms.length,
    current,
    rest: work.filter((room) => room.status !== 'done' && room !== current),
    doneRooms,
  };
}

/** 줄 앞의 번호. 청소하지 않는 방은 「–」. */
export function numberOf(groups: RoomGroups, room: AppMyRoom): string {
  const index = groups.work.indexOf(room);
  return index < 0 ? '–' : String(index + 1);
}

/** 넓은 화면에서 처음 고르는 방. 고른 방이 목록에서 사라지면 다시 이것으로 간다. */
export function pickRoom(rooms: readonly AppMyRoom[], picked: string | null): AppMyRoom | null {
  const kept = rooms.find((room) => room.roomKey === picked);
  if (kept) return kept;
  const work = rooms.filter((room) => !room.skipReason);
  return work.find((room) => room.status !== 'done') ?? work[0] ?? rooms[0] ?? null;
}

/** 방 하나에서 할 수 있는 일. `mate` = 같이 하는 사람이 청소 중(내가 누를 것이 없다). */
export type RoomAction = 'blocked' | 'start' | 'finish' | 'mate' | 'record';

export function actionOf(room: AppMyRoom): RoomAction {
  if (room.skipReason) return 'blocked';
  if (room.status === 'pending') return 'start';
  if (room.status === 'done') return 'record';
  return room.session?.status === 'in_progress' && room.session.mine ? 'finish' : 'mate';
}

/** 내가 청소 중인 방 — 시간을 세고, 분실물 · 고장을 올릴 수 있다. */
export const isMine = (room: AppMyRoom) => actionOf(room) === 'finish';

export function stateText(room: AppMyRoom, c: CleaningCopy): string {
  if (room.skipReason === 'held') return c.stateHeldRoom;
  if (room.skipReason === 'resolved') return c.stateResolvedRoom;
  if (room.skipReason) return c.stateChangedRoom;
  return room.status === 'done' ? c.stateDoneRoom : room.status === 'progress' ? c.stateProgressRoom : c.stateWaitingRoom;
}

export function blockedNote(room: AppMyRoom, c: CleaningCopy): string {
  return room.skipReason === 'held' ? c.myHeldNote : room.skipReason === 'resolved' ? c.myResolvedNote : c.myChangedNote;
}

export function taskText(room: AppMyRoom, c: CleaningCopy): string | null {
  return room.taskKey === 'long_stay' ? c.taskLongStay : room.taskKey === 'simple' ? c.taskSimple : null;
}

export function withText(room: AppMyRoom, c: CleaningCopy): string {
  if (!room.mates.length) return c.alone;
  return room.mates
    .map((mate) => (mate.state === 'progress' ? fill(c.mateStateProgress, { name: mate.name }) : mate.state === 'done' ? fill(c.mateStateDone, { name: mate.name }) : mate.name))
    .join(', ');
}

/** 방 없는 날의 까닭 — 못 읽은 날은 여기 오지 않는다(구역 오류로 따로 그린다). */
export function emptyBody(day: Pick<AppMyRoomsDay, 'state' | 'cancelled'>, c: CleaningCopy): string {
  if (day.cancelled) return c.emptyBodyCancelled;
  return day.state === 'none' ? c.emptyBodyNone : day.state === 'waiting' ? c.emptyBodyWaiting : c.emptyBodyFree;
}

/** 내일 줄 — 「내일 {date}」와 그 옆 글(없으면 null). */
export function tomorrowOf(tomorrow: AppMyRoomsDay['tomorrow'], c: CleaningCopy): { line: string; state: string | null } {
  const state = tomorrow.state === 'assigned' ? fill(c.roomsN, { n: tomorrow.rooms }) : tomorrow.state === 'waiting' ? c.upWaiting : tomorrow.state === 'none' ? c.upNone : null;
  return { line: fill(c.tomorrowLine, { date: tomorrow.dateLabel }), state };
}

/** 지난 시간(초). 서버 시각 기준 — 기기 시계가 틀려도 0 아래로 가지 않는다. */
export function elapsedSeconds(startedAt: string, serverNow: number): number {
  const from = Date.parse(startedAt);
  return Number.isFinite(from) ? Math.max(0, Math.floor((serverNow - from) / 1000)) : 0;
}

/** `m:ss`, 한 시간부터 `h:mm:ss`. 숫자뿐이라 언어를 타지 않는다(웹과 같다). */
export function timerText(seconds: number): string {
  const two = (value: number) => String(value).padStart(2, '0');
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  return hours ? `${hours}:${two(minutes)}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/** 다음 초까지 남은 시간(ms) — 숫자가 초의 경계에서 바뀐다. */
export const untilNextSecond = (startedAt: string) => (serverNow: number) => {
  const from = Date.parse(startedAt);
  return Number.isFinite(from) ? 1000 - (((serverNow - from) % 1000) + 1000) % 1000 : 1000;
};

/** 끝낸 뒤 알림의 분 — 1분보다 짧아도 1분(웹과 같다). */
export const finishedMinutes = (seconds: number | null) => Math.max(1, Math.round((seconds ?? 0) / 60));

/** 쓰기가 안 된 까닭 → 웹과 같은 글. `network` · `generic` 은 앱만 아는 경우다. */
export type WriteProblem = AppCleaningRefusal | 'network' | 'generic';

export function problemText(why: WriteProblem, write: 'start' | 'finish' | 'undo' | 'close', c: CleaningCopy, t: Pick<Copy, 'errNetwork' | 'roomsErrSave'>): string {
  switch (why) {
    case 'network':
      return t.errNetwork;
    case 'already_processed_today':
      return c.myErrProcessed;
    case 'already_active':
      return c.myErrActive;
    case 'complete_failed':
      return c.myErrFinish;
    case 'active_not_found':
      // 지난 기록은 이미 닫힌 것이다 — 실패가 아니라 알림이다.
      return write === 'close' ? c.staleAlreadyClosed : write === 'undo' ? c.myErrUndo : c.myErrFinish;
    case 'undo_failed':
      return c.myErrUndo;
    case 'close_failed':
      return c.myErrClose;
    case 'state_changed':
      return c.myErrChanged;
    case 'room_held':
      return c.myErrHeld;
    case 'room_resolved':
      return c.myErrResolved;
    case 'start_failed':
      return c.myErrStart;
    default:
      // 권한 · 잘못된 선택 · 서버 오류 — 웹은 쓰기마다 정해진 글을 쓴다.
      return write === 'start' ? c.myErrStart : write === 'finish' ? c.myErrFinish : write === 'undo' ? c.myErrUndo : write === 'close' ? c.myErrClose : t.roomsErrSave;
  }
}
