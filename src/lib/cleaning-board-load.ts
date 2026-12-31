import "server-only";

import { boardCheckInText, checkInText } from "@/components/admin/cleaning-assign/format";
import type { BoardViewPerson, BoardViewRow } from "@/components/mobile/cleaning-board/cleaning-board-view";
import { getCleaningOperatingDateKey } from "@/lib/cleaning";
import { loadDayBoard } from "@/lib/cleaning-assign/data";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { buildCleaningBoard, type BoardSessionInfo, type CleaningBoardSummary } from "@/lib/cleaning-board";
import { tokyoNowMinutes } from "@/lib/report-schedule-time";
import { physicalRoomKeyOfSessionLabel } from "@/lib/room-label-normalization";
import type { AppSession } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

/**
 * 청소 현황판(오늘)의 읽기 조립 — 웹 화면(`/mobile/cleaning` · `cleaning-board-screen.tsx`)과 앱 API(`GET /api/app/v1/cleaning/board`)가
 * 같은 함수를 쓴다(docs/planning/23a §7-27). **서버 액션 파일이 아니다**(`"use server"` 없음).
 *
 * 데이터는 PC 배정 하루 보기(`loadDayBoard`) + 오늘 청소 기록(시작 · 끝난 시각). 부르는 쪽이 먼저 `cleaning.assign` 권한을 확인한다.
 * 회사는 `session.organization.id` 뿐이다. 방 · 사람 읽기(`loadDayBoard`)가 실패하면 던진다.
 * 청소 기록 읽기가 실패하면 `sessionsFailed` 로 알린다 — 그때 방의 상태(「청소 중」 · 「완료」)는 믿을 수 없다.
 * docs/product/07-cleaning-workflow.md 「모바일 청소 현황판」
 */

/** 배정 · 청소 시작 · 끝내기(`cleaning_assign`)와 예약(`reservations`) 신호에 새로 읽는다. */
export const CLEANING_BOARD_LIVE_KINDS = ["cleaning_assign", "reservations"] as const;

export type CleaningBoardToday = {
  today: string;
  rows: BoardViewRow[];
  summary: CleaningBoardSummary;
  people: BoardViewPerson[];
  sessionsFailed: boolean;
};

export async function loadCleaningBoardToday(session: AppSession): Promise<CleaningBoardToday> {
  const copy = getCleaningAssignCopy(session.user.preferredLanguage);
  const today = getCleaningOperatingDateKey();
  const service = getSupabaseServiceClient();
  const now = new Date();

  const [board, sessionsResult] = await Promise.all([
    loadDayBoard(service, session.organization.id, today, session.user.id),
    service
      .from("cleaning_sessions")
      .select("room_label, status, started_at, completed_at")
      .eq("organization_id", session.organization.id)
      .eq("cleaning_date", today)
      .in("status", ["in_progress", "completed"])
      // 관리자 「처리 끝」 기록은 청소가 아니다(그 방은 현황판에 그리지 않는다).
      .eq("closed_without_cleaning", false)
      .order("started_at", { ascending: false }),
  ]);
  if (sessionsResult.error) console.error("[cleaning-board] sessions read failed", { code: sessionsResult.error.code });

  // 방마다 기록 하나 — 실제 방 키로 묶는다(한 방에 Beds24 계정이 둘인 건물). 청소 중인 기록이 있으면 그것(2인 방은 각자 기록이라
  // 한 사람이 끝내도 다른 사람이 청소 중이면 방은 「청소 중」, 2026-11-02 점검 C1), 없으면 **가장 늦게 끝난** 기록 — 2인 방은 마지막
  // 사람이 끝낸 시각이 방이 끝난 시각이다.
  const sessions = new Map<string, BoardSessionInfo>();
  for (const row of sessionsResult.data ?? []) {
    const key = physicalRoomKeyOfSessionLabel(row.room_label) ?? row.room_label;
    const prev = sessions.get(key);
    const live = row.status === "in_progress";
    const later = !live && prev?.completedAt != null && (row.completed_at ?? "") > prev.completedAt;
    if (!prev || (live && prev.completedAt) || later) {
      sessions.set(key, { completedAt: live ? null : row.completed_at, startedAt: row.started_at });
    }
  }

  const { rows, summary } = buildCleaningBoard({ now, nowMinutes: tokyoNowMinutes(), rooms: board.rooms, sessions });
  const roomByKey = new Map(board.rooms.map((room) => [room.roomKey, room]));
  const viewRows: BoardViewRow[] = rows.map((row) => {
    const room = roomByKey.get(row.roomKey);
    const started = row.kind === "progress" && !row.partial ? ((sessions.get(row.roomKey) ?? (room ? sessions.get(room.sessionRoomLabel) : undefined))?.startedAt ?? null) : null;
    return { ...row, brief: room ? boardCheckInText(room, copy) : "", info: room ? checkInText(room, copy) : "", startedAt: started };
  });
  // 화면이 쓰는 값만 — 전화번호 · 메모 같은 값은 넘기지 않는다.
  const people: BoardViewPerson[] = board.people.map((p) => ({
    applied: p.applied,
    cancelled: p.cancelled,
    load: p.load,
    name: p.name,
    notApplied: p.notApplied,
    rooms: p.rooms.map((r) => ({ propertyName: r.propertyName, roomKey: r.roomKey, roomLabel: r.roomLabel })),
    userId: p.userId,
  }));
  return { today, rows: viewRows, summary, people, sessionsFailed: Boolean(sessionsResult.error) };
}
