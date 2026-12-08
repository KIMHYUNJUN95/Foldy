import "server-only";

import type { AppSession } from "@/lib/session";
import { sessionHasFeature } from "@/config/features";
import {
  getCleaningOperatingDateKey,
  getCleaningSessionsForDate,
} from "@/lib/cleaning";
import { getDisplaySessionRoomLabel, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { joinPlace, resolveCleaningTaskLabel, splitSessionRoomLabel } from "@/lib/dashboard-format";
import { getOrgMaintenanceReports } from "@/lib/maintenance-reports";
import { getOrgLostItems } from "@/lib/lost-found";
import { getOrgOrderRequests } from "@/lib/order-requests";
import { getVisibleAnnouncements } from "@/lib/announcements";
import { getVisibleTasks } from "@/lib/tasks";
import { getHomeCheckInOutReservations, type HomeReservationRow } from "@/lib/home";
import { getDictionary } from "@/lib/i18n";
import { countDistinctRooms } from "@/lib/cleaning-record-rules";
import {
  buildDashboardBuildingMap,
  fetchBuildingMapSource,
  type BuildingMapSource,
  type DashboardBuildingMap,
} from "@/lib/admin-building-map";
import { getSessionBuildingCatalog, getSessionBuildingNames } from "@/lib/buildings/catalog";

/**
 * 관리자 대시보드 홈 집계 — 데스크톱 운영 콘솔이 모든
 * 최우선 블록을 서버 호출 한 번으로 읽는다. 각 블록은 하나의
 * 소스가 실패해도 콘솔 전체가 비지 않도록 감싸져 있다 (그 블록만 빈 값을 반환).
 *
 * 실제 도메인 쿼리를 연결한다 (청소 / 유지보수 / 분실물 / 주문 /
 * 근태 검토 / 공지 / 할 일 / 예약). 구조는
 * 자동 새로고침을 받을 수 있게 만들어져 있다 (서버에서 다시 가져와 다시 렌더).
 *
 * 참고: docs/product/05-admin-web-ia.md → "Dashboard Home".
 */

export type CleaningLive = {
  id: string;
  /** 건물 + 방 전체(패널 제목). */
  room: string;
  /** 방 번호 — 방이 하나뿐인 건물은 빈 글자. */
  roomNo: string;
  building: string;
  taskLabel: string;
  staff: string;
  startedAt: string | null;
};

export type QueueKind = "maintenance" | "lost" | "order";

export type QueueEntry = {
  id: string;
  kind: QueueKind;
  title: string;
  location: string;
  createdAt: string;
  urgent: boolean;
};

export type NoticeItem = {
  id: string;
  title: string;
  important: boolean;
  createdAt: string;
};

export type TodoItem = {
  id: string;
  title: string;
  done: boolean;
  priority: string;
  /** 행 상태 — 완료 실행 취소가 완료 전 상태(진행 중)로 돌아가게 넘긴다(2026-11-25). */
  status: string;
  /** 반복 할 일이면 이 날짜(도쿄 운영일 = 오늘) 회차를 체크한다 — 대시보드 체크(2026-10-28). */
  occurrenceDate: string;
};

export type AdminDashboardData = {
  ops: {
    occupiedRooms: number;
    totalRooms: number;
    checkIns: number;
    checkOuts: number;
    cleaningInProgress: number;
    openRequests: number;
  };
  cleaning: CleaningLive[];
  queue: QueueEntry[];
  notices: NoticeItem[];
  /** 오늘 할 일. 이 회사에서 할 일 기능이 꺼져 있으면(D11) null — 카드째 그리지 않는다. */
  todos: TodoItem[] | null;
  reservations: {
    checkIns: HomeReservationRow[];
    checkOuts: HomeReservationRow[];
  };
  /** 「오늘의 건물」 지도 카드 — 읽기 실패면 null(카드를 숨긴다). */
  buildingMap: DashboardBuildingMap | null;
};

const EMPTY: AdminDashboardData = {
  ops: { occupiedRooms: 0, totalRooms: 0, checkIns: 0, checkOuts: 0, cleaningInProgress: 0, openRequests: 0 },
  cleaning: [],
  queue: [],
  notices: [],
  todos: [],
  reservations: { checkIns: [], checkOuts: [] },
  buildingMap: null,
};

async function safe<T>(label: string, run: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await run();
  } catch (error) {
    console.warn(`[admin-dashboard] ${label} failed`, error);
    return fallback;
  }
}

const NOT_STAYING = new Set(["cancelled", "no_show"]);

/**
 * 숫자 줄(재실 · 체크인 · 체크아웃)은 「오늘의 건물」 지도가 이미 읽은 예약(체크인 ≤ 오늘 ≤ 체크아웃)에서 센다(2026-10-19 속도).
 * 전에는 같은 날의 예약을 건수용 · 재실용으로 따로 두 번 더 읽었다. 그 둘의 조건은 모두 이 범위 안이라 숫자는 같다.
 * - 재실 객실: 오늘 밤 묵는(체크인 ≤ 오늘 < 체크아웃) 살아 있는 예약의 객실 수 / 활성 객실 총수.
 * - 체크인 · 체크아웃: 오늘 들어오는 · 나가는 살아 있는 예약 수(홈의 건수 카드와 같은 규칙 — 건물 제외는 하지 않는다).
 */
function countToday(source: BuildingMapSource | null, today: string) {
  if (!source) return { checkIns: 0, checkOuts: 0, occupied: 0, total: 0 };
  const live = source.reservations.filter((r) => !NOT_STAYING.has(r.status));
  const occupiedRooms = new Set(
    live
      .filter((r) => r.check_in_date <= today && r.check_out_date > today && r.room_label)
      .map((r) => r.room_label as string),
  );
  return {
    checkIns: live.filter((r) => r.check_in_date === today).length,
    checkOuts: live.filter((r) => r.check_out_date === today).length,
    occupied: occupiedRooms.size,
    total: source.catalog?.length ?? 0,
  };
}

export async function getAdminDashboard(session: AppSession): Promise<AdminDashboardData> {
  if (session.organization.id === "platform") return EMPTY;

  const today = getCleaningOperatingDateKey();
  const dictionary = getDictionary(session.user.preferredLanguage);
  const buildingNames = await getSessionBuildingNames(session, session.user.preferredLanguage);
  const buildingLabels = buildingNames;

  const tasksEnabled = sessionHasFeature(session, "tasks");
  const [
    cleaningSessions,
    maintenance,
    lost,
    orders,
    announcements,
    tasks,
    reservations,
    buildingSource,
  ] = await Promise.all([
    safe("cleaning", () => getCleaningSessionsForDate(session, today), []),
    safe("maintenance", () => getOrgMaintenanceReports(session), []),
    safe("lost", () => getOrgLostItems(session), []),
    safe("orders", () => getOrgOrderRequests(session), []),
    safe("announcements", () => getVisibleAnnouncements(session), []),
    // 회사별 기능 스위치(D11) — 할 일이 꺼진 회사는 읽지 않는다.
    tasksEnabled ? safe("tasks", () => getVisibleTasks(session), []) : Promise.resolve([]),
    safe(
      "reservations",
      () => getHomeCheckInOutReservations(session),
      { status: "ok" as const, data: { checkIns: [], checkOuts: [] } },
    ),
    safe("buildingMap", () => fetchBuildingMapSource(session, today), null),
  ]);

  // 진행 중 청소
  const cleaning: CleaningLive[] = cleaningSessions
    .filter((s) => s.status === "in_progress")
    .map((s) => {
      const displayLabel = getDisplaySessionRoomLabel(s.room_label);
      const split = splitSessionRoomLabel(displayLabel, buildingLabels);
      return {
        id: s.id,
        room: localizeRoomPlaceLabel(displayLabel, buildingLabels),
        roomNo: split.room,
        building: split.building,
        // task_label 은 키(checkout)로 저장돼 있어 보는 사람 언어로 바꾼다.
        taskLabel: resolveCleaningTaskLabel(s.task_label, dictionary.cleaning.taskOptions),
        staff: s.staff_name || "",
        startedAt: s.started_at ?? null,
      };
    });

  // 즉시 처리 큐 (정비 open/in_progress · 분실물 registered · 주문 requested/approved)
  // 위치의 건물 · 독채 이름은 한국어 정규 명칭으로 저장돼 있어 보는 사람 언어로 바꾼다(2026-10-23).
  const place = (building: string | null, room: string | null) => joinPlace(building, room, buildingLabels);
  const maintenanceQueue: QueueEntry[] = maintenance
    .filter((m) => m.status === "open" || m.status === "in_progress")
    .map((m) => ({
      id: m.id,
      kind: "maintenance" as const,
      title: m.issue_title,
      location: place(m.property_name, m.is_building_only ? null : m.room_label),
      createdAt: m.created_at,
      // 2026-07-14: `priority`가 실제 컬럼이 되기 전에는 open 이면 전부 urgent로 표시했다(= 사실상
      // 전부 빨간색). 이제 신고자가 고른 우선순위를 그대로 쓴다.
      urgent: m.priority === "urgent",
    }));
  const lostQueue: QueueEntry[] = lost
    .filter((l) => l.status === "registered")
    .map((l) => ({
      id: l.id,
      kind: "lost" as const,
      title: l.item_name,
      location: place(null, l.room_label),
      createdAt: l.created_at,
      urgent: false,
    }));
  const orderQueue: QueueEntry[] = orders
    .filter((o) => o.status === "requested" || o.status === "approved")
    .map((o) => ({
      id: o.id,
      kind: "order" as const,
      title: o.title,
      location: place(o.building_name, o.room_label),
      createdAt: o.created_at,
      urgent: o.urgency === "high",
    }));
  const queue = [...maintenanceQueue, ...lostQueue, ...orderQueue].sort(
    (a, b) => +new Date(b.createdAt) - +new Date(a.createdAt),
  );

  // 중요 공지 (중요/고정 우선)
  const notices: NoticeItem[] = announcements
    .map((a) => ({
      id: a.id,
      title: a.title,
      important: Boolean(a.is_important),
      createdAt: a.published_at ?? a.created_at,
    }))
    .sort((a, b) => Number(b.important) - Number(a.important))
    .slice(0, 4);

  // 오늘 할 일 (오늘 예정 + 마감)
  const todos: TodoItem[] | null = !tasksEnabled ? null : tasks
    .filter((t) => t.scheduledDate === today || (t.dueAt ?? "").slice(0, 10) === today)
    .map((t) => ({
      id: t.id,
      title: t.title,
      done: t.status === "done" || t.status === "completed",
      priority: t.priority,
      status: t.status,
      occurrenceDate: today,
    }))
    .slice(0, 6);

  const todayCounts = countToday(buildingSource, today);
  const resvLists =
    reservations.status === "ok" ? reservations.data : { checkIns: [], checkOuts: [] };

  return {
    ops: {
      occupiedRooms: todayCounts.occupied,
      totalRooms: todayCounts.total,
      checkIns: todayCounts.checkIns,
      checkOuts: todayCounts.checkOuts,
      // 숫자는 방 수(2인 방 = 1, docs/product/45 C6) — 위 `cleaning` 목록은 사람별 그대로.
      cleaningInProgress: countDistinctRooms(cleaningSessions.filter((s) => s.status === "in_progress")),
      openRequests: queue.length,
    },
    cleaning,
    queue,
    notices,
    todos,
    reservations: resvLists,
    buildingMap: buildingSource
      ? buildDashboardBuildingMap(
          buildingSource,
          cleaningSessions,
          today,
          buildingLabels,
          await getSessionBuildingCatalog(session),
        )
      : null,
  };
}
