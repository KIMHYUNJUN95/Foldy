import type { BoardPerson, BoardRoom } from "@/lib/cleaning-assign/data";
import { canAddPerson, canRemovePerson } from "@/lib/cleaning-assign/room-rules";

/**
 * 모바일 청소 현황판(관리자 · 2026-10-28, 시안 2riUcpk…) — 배정 하루 보기(`loadDayBoard`)와 오늘 청소 기록을 합쳐
 * 방마다 한 상태로 정리한다. 화면은 이것만 그린다(계산은 여기 한 곳, 테스트: `__tests__/cleaning-board.test.ts`).
 *
 * - 끝남: 오늘 끝낸 기록이 있음
 * - 청소 중: 진행 중 기록 — 흐른 분. 2인 방에서 일부만 끝냈으면 「1/2 끝남」(`partial`, 흐른 분 없음)
 * - 대기: 담당이 있고 아직 시작 전. 출근 시각이 지나도 「늦음」으로 따로 표시하지 않는다(2026-12-15 사용자 결정)
 * - 담당 없음: 담당이 아무도 없음
 *
 * 그리는 방은 PC 청소 현황과 같은 기준(`isBoardRoom`, 2026-12-15 사용자 결정) — 그날 체크아웃 방 + 그날 청소 기록이 있는 방.
 * 다른 날로 미룬 방 · 「처리 끝」으로 둔 방 · 기록 없이 예약이 취소된 방은 그리지 않는다(PC 배정 화면에서 다룬다).
 */

export type BoardKind = "done" | "progress" | "waiting" | "open";
export type BoardFilter = "all" | BoardKind;

export type BoardSessionInfo = { startedAt: string; completedAt: string | null };

export type CleaningBoardRow = {
  roomKey: string;
  propertyName: string;
  roomLabel: string;
  kind: BoardKind;
  /** `removable` — 이 사람을 뺄 수 있나(기록 있는 사람은 못 뺀다, 문서 45 표 2). */
  people: { userId: string; name: string; removable: boolean }[];
  /** 청소 중 — 흐른 분. */
  elapsedMinutes: number | null;
  /** 2인 방 일부만 끝냄(「1/2 끝남」) — `kind` 는 progress. 계산은 `roomShareState`(방 상태와 같은 곳). */
  partial: { done: number; need: number } | null;
  /** 끝남 — 끝난 시각(ISO). */
  completedAt: string | null;
  arrivingGuests: number | null;
  hasTurnover: boolean;
  usualHeadcount: number;
  /** 사람을 더 넣을 수 있나 — 대기 방만(문서 45 A1~A4). */
  canAdd: boolean;
  /** 담당을 여기서 바꿀 수 있나 — 넣을 수 있거나 뺄 수 있는 사람이 있을 때. 청소 중 · 끝난 방도 기록 없는 사람은 뺄 수 있다. */
  editable: boolean;
};

export type CleaningBoardSummary = { total: number; done: number; progress: number; waiting: number; open: number };

/**
 * 현황판에 그릴 방인가 — PC 청소 현황(`getAdminCleaningToday`)과 같은 기준: 그날 체크아웃 방, 그 밖의 방(지난 날에서 밀려 온 방 ·
 * 수기 추가)은 그날 청소 기록이 있을 때만. 기록 없는 나머지는 PC 배정 하루 보기에서 다룬다(문서 45 R2).
 */
export function isBoardRoom(room: BoardRoom): boolean {
  if (room.deferredUntil || room.resolvedHold) return false;
  return (room.source === "checkout" && !room.cancelled) || room.status !== "pending";
}

export function buildCleaningBoard(input: {
  rooms: BoardRoom[];
  sessions: Map<string, BoardSessionInfo>;
  /** 지금 시각(도쿄, 자정부터 분) — 오늘이 아니면 null(흐른 분을 그리지 않는다). */
  nowMinutes: number | null;
  now: Date;
}): { rows: CleaningBoardRow[]; summary: CleaningBoardSummary } {
  // 이름표 규칙이 없는 새 건물은 기록이 「건물 방」 라벨로 묶여 온다 — 방 키로 못 찾으면 그 라벨로 찾는다.
  const sessionOf = (room: BoardRoom) => input.sessions.get(room.roomKey) ?? input.sessions.get(room.sessionRoomLabel) ?? null;
  // 예약이 취소된 방은 하루 보기가 늘 「시작 전」으로 준다(`ghostAssignRoom`) — 이미 시작 · 끝낸 방은 기록으로 상태를 정한다.
  const withRecordStatus = (room: BoardRoom): BoardRoom => {
    const session = room.cancelled ? sessionOf(room) : null;
    return session ? { ...room, status: session.completedAt ? "done" : "progress" } : room;
  };
  const visible = input.rooms.map(withRecordStatus).filter(isBoardRoom);

  const rows = visible.map((room): CleaningBoardRow => {
    const session = sessionOf(room);
    const people = room.people.map((p) => ({ name: p.name, removable: canRemovePerson(room, p.hasRecord), userId: p.userId }));
    const canAdd = canAddPerson(room);
    let kind: BoardKind;
    let elapsedMinutes: number | null = null;

    if (room.status === "done") kind = "done";
    else if (room.status === "progress") {
      kind = "progress";
      // 「1/2 끝남」은 지금 청소 중인 사람이 없다 — 끝난 기록의 시작 시각으로 흐른 분을 세지 않는다.
      if (session && input.nowMinutes !== null && !room.partial) {
        elapsedMinutes = Math.max(0, Math.floor((input.now.getTime() - new Date(session.startedAt).getTime()) / 60000));
      }
    } else kind = people.length === 0 ? "open" : "waiting";

    return {
      arrivingGuests: room.arrivingGuests,
      canAdd,
      completedAt: kind === "done" ? (session?.completedAt ?? null) : null,
      editable: canAdd || people.some((p) => p.removable),
      elapsedMinutes,
      partial: kind === "progress" ? room.partial : null,
      hasTurnover: room.hasTurnover,
      kind,
      people,
      propertyName: room.propertyName,
      roomKey: room.roomKey,
      roomLabel: room.roomLabel,
      usualHeadcount: room.usualHeadcount,
    };
  });

  const summary: CleaningBoardSummary = {
    done: rows.filter((r) => r.kind === "done").length,
    open: rows.filter((r) => r.kind === "open").length,
    progress: rows.filter((r) => r.kind === "progress").length,
    total: rows.length,
    waiting: rows.filter((r) => r.kind === "waiting").length,
  };
  return { rows, summary };
}

export function matchesFilter(row: CleaningBoardRow, filter: BoardFilter): boolean {
  return filter === "all" || row.kind === filter;
}

export type BoardGroup<R extends CleaningBoardRow> = { propertyName: string; rows: R[]; total: number; done: number };

/**
 * 건물별 묶음(2026-12-15 — 「먼저 챙길 방」을 따로 두지 않고 목록 하나로) — 건물은 처음 나온 순서, 안에서는 담당 없는 방 먼저 ·
 * 나머지는 원래 순서. `total` · `done` 은 거르기 전 전체 수다. 거른 뒤 방이 없는 건물은 빠진다.
 */
export function groupBoardRows<R extends CleaningBoardRow>(rows: R[], filter: BoardFilter): BoardGroup<R>[] {
  const groups = new Map<string, BoardGroup<R>>();
  for (const row of rows) {
    let group = groups.get(row.propertyName);
    if (!group) groups.set(row.propertyName, (group = { done: 0, propertyName: row.propertyName, rows: [], total: 0 }));
    group.total += 1;
    if (row.kind === "done") group.done += 1;
    if (matchesFilter(row, filter)) group.rows.push(row);
  }
  return [...groups.values()]
    .filter((group) => group.rows.length > 0)
    .map((group) => ({ ...group, rows: [...group.rows.filter((row) => row.kind === "open"), ...group.rows.filter((row) => row.kind !== "open")] }));
}

/**
 * 담당 넣기 시트의 사람 순서 — 오늘 나온 사람(신청 · 배정)과 이미 이 방에 든 사람(`inRoom` — 빼기를 할 수 있게)만 위에,
 * 그 방 건물에 이미 방이 있는 사람 먼저, 그다음 방이 적은 사람.
 * `others`(시트에서 접어 둔다)는 PC 배정과 같은 「미신청」(`notApplied`, 서버 판정)만 — 사무실 사람 · 그날 일정이 취소된 사람은 넣지 않는다.
 */
export type AssignCandidate = Pick<BoardPerson, "userId" | "name" | "applied" | "cancelled" | "notApplied"> & { rooms: { propertyName: string }[] };

export function orderAssignCandidates<P extends AssignCandidate>(people: P[], propertyName: string, inRoom: readonly string[]): { today: P[]; others: P[] } {
  const working = (p: P) => (p.applied && !p.cancelled) || p.rooms.length > 0 || inRoom.includes(p.userId);
  const sameBuilding = (p: P) => p.rooms.some((r) => r.propertyName === propertyName);
  const today = people
    .filter(working)
    .sort((a, b) => Number(sameBuilding(b)) - Number(sameBuilding(a)) || a.rooms.length - b.rooms.length || a.name.localeCompare(b.name));
  const others = people.filter((p) => p.notApplied && !working(p)).sort((a, b) => a.name.localeCompare(b.name));
  return { others, today };
}
