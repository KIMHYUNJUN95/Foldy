import "server-only";

import { hasAdminWebAccess } from "@/config/capabilities";
import { buildDashboardBuildingMap, fetchBuildingMapSource } from "@/lib/admin-building-map";
import { getHomeImportantAnnouncement, getHomePopupAnnouncements } from "@/lib/announcements";
import { requireAppSession, type AppRequestContext } from "@/lib/app-api/auth";
import { loadAppBuildingCatalog } from "@/lib/app-api/building-catalog";
import type {
  AppHomeActivity,
  AppHomeBuildingMapSuccess,
  AppHomeCleaning,
  AppHomeCleaningTask,
  AppHomeClock,
  AppHomeImportantNotice,
  AppHomeLive,
  AppHomePlatformNotice,
  AppHomePopupNotice,
  AppHomeReservationList,
  AppHomeSection,
  AppHomeSuccess,
  AppHomeSupportRequest,
} from "@/lib/app-api/contract/home";
import { appError, appJson } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import { getCurrentOpenSession } from "@/lib/attendance-sessions";
import { BEDS24_DATA_KINDS, BEDS24_LIVE_EVENT, beds24LiveTopic } from "@/lib/beds24-live";
import {
  buildingNamesFor,
  buildingOrderOf,
  EMPTY_BUILDING_NAMES,
  type BuildingCatalog,
} from "@/lib/buildings/catalog-model";
import { getCleaningOperatingDateKey, getCleaningSessionsForDate } from "@/lib/cleaning";
import { formatActivityTimeJst, getHomeActiveCleaningSession, getHomeCheckInOutReservations, getHomeTodayActivity } from "@/lib/home";
import { formatTokyoDateTitle } from "@/lib/home-date-title";
import { homeActivityPlace, localizeHomeRoomLabel, toHomeReservationGroups } from "@/lib/home-view";
import { requestLiveSources } from "@/lib/live-sources";
import { getOrgLocale } from "@/lib/org-locale";
import { getActivePlatformNotices } from "@/lib/platform-notices-server";
import { requestImageSrc } from "@/lib/request-image-src";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";
import { canManageSupportAccess, oneLineReason } from "@/lib/support-access";
import { loadSupportAccessView } from "@/lib/support-access-server";

/**
 * 앱 홈 읽기 API 의 몸통(planning/23a §7-18). **값은 웹 모바일 홈(`src/app/mobile/page.tsx`)과 같은 읽기 함수 · 같은 이름 규칙**에서 온다.
 * 다른 것은 셋: ① 쿠키 대신 토큰으로 만든 사용자 권한(RLS) 클라이언트를 넘긴다 — 안 넘기면 쿠키 클라이언트가 되어 오류 없이
 * 「기록 없음」이 나온다 ② 웹이 조용히 넘기는 읽기 실패를 구역의 `error` 로 알린다 ③ 문구는 키로 준다.
 * 기록에는 구역 이름과 오류 종류만 남긴다(손님 이름 · 공지 글 없음).
 */

const ACTIVITY_LIMIT = 10;
const SUPPORT_ACCESS_HREF = "/mobile/settings/integrations/support-access";

type Section<T> = AppHomeSection<T>;
const EMPTY = { status: "empty" } as const;
const ERROR = { status: "error" } as const;

function logFailure(section: string, error: unknown) {
  console.error("[app-api] home section failed", { section, name: error instanceof Error ? error.name : typeof error });
}

/** 구역 하나를 읽는다 — 던져도 그 구역만 `error`. `failed()` 는 읽기 함수가 실패를 삼키고 빈 값을 줄 때 부른다. */
async function section<T>(name: string, read: (failed: () => void) => Promise<Section<T>>): Promise<Section<T>> {
  let readFailed = false;
  try {
    const result = await read(() => {
      readFailed = true;
    });
    if (!readFailed && result.status !== "error") return result;
    logFailure(name, null);
  } catch (error) {
    logFailure(name, error);
  }
  return ERROR;
}

/** 저장된 청소 종류 — 키 모양이면 키, 아니면 적힌 글자(웹 `resolveCleaningTaskLabel` 과 같은 가르기). */
function cleaningTaskOf(raw: string | null | undefined): AppHomeCleaningTask {
  const value = raw?.trim();
  if (!value || value === "-") return null;
  return /^[a-z][a-z0-9_]*$/.test(value) ? { key: value } : { text: value };
}

/** 지도 소식의 시각 글자(`09:05`) — 모양은 웹 지도 카드(`dashboard-building-map.tsx` 의 `Feed`)와 같고, 시간대는 회사의 것. */
const feedTimeFor = (timeZone: string) => new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone });

async function allow(request: Request): Promise<{ ok: true; value: AppRequestContext } | { ok: false; response: Response }> {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context;
  if (!hasOrganizationContext(context.value.session)) return { ok: false, response: appError("operator_only") };
  return context;
}

/** 건물 이름 · 순서 — 못 읽으면 웹처럼 저장된 이름 그대로(이름만 대신할 뿐 구역을 막지 않는다). */
async function loadCatalogForNames(session: AppSession): Promise<BuildingCatalog> {
  const { catalog, failed } = await loadAppBuildingCatalog(session);
  if (failed) logFailure("buildings", null);
  return catalog;
}

const namesOf = (catalog: BuildingCatalog, session: AppSession) =>
  catalog.all.length === 0 ? EMPTY_BUILDING_NAMES : buildingNamesFor(catalog.all, session.user.preferredLanguage);

/** 웹 홈이 구독하는 것과 같은 신호(`Beds24LiveRefresh` · `LiveRefresh(requestLiveSources)`). */
function liveOf(session: AppSession): AppHomeLive {
  const organizationId = session.organization.id;
  return {
    broadcast: { topic: beds24LiveTopic(organizationId), event: BEDS24_LIVE_EVENT, kinds: [...BEDS24_DATA_KINDS] },
    tables: requestLiveSources(organizationId).map(({ table, filter }) => ({ table, filter })),
  };
}

/** `GET /home`. 서로 기대지 않는 읽기는 동시에, 건물 카탈로그는 한 번만. */
export async function handleHome(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const { session, accessToken } = allowed.value;
  const db = createAppUserClient(session, accessToken);
  const now = new Date();
  const locale = session.user.preferredLanguage;
  const catalogPromise = loadCatalogForNames(session);
  const namesPromise = catalogPromise.then((catalog) => namesOf(catalog, session));

  const [clock, important, popups, checkInOut, cleaning, activity, platformNotices, supportRequests] = await Promise.all([
    section<AppHomeClock>("clock", async (failed) => {
      const open = await getCurrentOpenSession(session.organization.id, session.user.id, locale, {
        onReadError: failed,
        buildingNames: namesPromise,
        now,
      });
      if (!open) return EMPTY;
      return {
        status: "ok",
        data: {
          state: open.openBreakStartedAt ? "on_break" : "working",
          clockInAt: open.clockInAt,
          clockInTimeLabel: open.clockInTimeLabel,
          siteName: open.siteName,
        },
      };
    }),
    section<AppHomeImportantNotice>("notice.important", async (failed) => {
      const row = await getHomeImportantAnnouncement(session, { db, onReadError: failed });
      return row ? { status: "ok", data: { id: row.id, title: row.title, href: `/mobile/announcements/${row.id}` } } : EMPTY;
    }),
    section<AppHomePopupNotice[]>("notice.popups", async (failed) => {
      const rows = await getHomePopupAnnouncements(session, { db, now, onReadError: failed });
      if (rows.length === 0) return EMPTY;
      return {
        status: "ok",
        data: rows.map((row) => ({
          id: row.id,
          title: row.title,
          content: row.content,
          imageUrls: (row.imageUrls ?? []).map(requestImageSrc),
          isImportant: row.isImportant,
          publishedAt: row.publishedAt,
          href: `/mobile/announcements/${row.id}`,
        })),
      };
    }),
    section<{ checkIns: AppHomeReservationList; checkOuts: AppHomeReservationList }>("checkInOut", async () => {
      const [result, catalog, names] = await Promise.all([getHomeCheckInOutReservations(session, { db, now, strict: true }), catalogPromise, namesPromise]);
      if (result.status !== "ok") return result;
      const order = buildingOrderOf(catalog);
      const list = (rows: typeof result.data.checkIns): AppHomeReservationList => ({
        count: rows.length,
        groups: toHomeReservationGroups(rows, names, order),
      });
      const checkIns = list(result.data.checkIns);
      const checkOuts = list(result.data.checkOuts);
      return checkIns.count + checkOuts.count === 0 ? EMPTY : { status: "ok", data: { checkIns, checkOuts } };
    }),
    section<AppHomeCleaning>("cleaning", async () => {
      const [result, names] = await Promise.all([getHomeActiveCleaningSession(session, { db, now }), namesPromise]);
      if (result.status !== "ok") return result;
      const row = result.data;
      return {
        status: "ok",
        data: { id: row.id, place: localizeHomeRoomLabel(row.room_label, names), task: cleaningTaskOf(row.task_label), startedAt: row.started_at },
      };
    }),
    section<AppHomeActivity[]>("activity", async () => {
      const [result, names] = await Promise.all([getHomeTodayActivity(session, ACTIVITY_LIMIT, { db, now }), namesPromise]);
      if (result.status !== "ok") return result;
      return {
        status: "ok",
        data: result.data.map((event) => ({
          id: event.id,
          type: event.type,
          task: cleaningTaskOf(event.taskLabel),
          place: homeActivityPlace(event.room, names),
          at: event.timestamp,
          timeLabel: formatActivityTimeJst(event.timestamp),
        })),
      };
    }),
    section<AppHomePlatformNotice[]>("bands.platformNotices", async (failed) => {
      const rows = await getActivePlatformNotices(locale, now, { db, onReadError: failed });
      if (rows.length === 0) return EMPTY;
      return { status: "ok", data: rows.map(({ id, title, body, severity, updatedAt }) => ({ id, title, body, severity, updatedAt })) };
    }),
    section<AppHomeSupportRequest>("bands.supportRequests", async () => {
      if (!canManageSupportAccess(session)) return EMPTY;
      const loaded = await loadSupportAccessView(session, db);
      if (!loaded.ok) return ERROR;
      const [first] = loaded.view.pending;
      if (!first) return EMPTY;
      return {
        status: "ok",
        data: {
          count: loaded.view.pending.length,
          operatorName: first.operatorName,
          reason: oneLineReason(first.reason),
          durationHours: first.durationHours,
          href: SUPPORT_ACCESS_HREF,
        },
      };
    }),
  ]);

  return appJson({
    ok: true,
    serverNow: now.toISOString(),
    today: getCleaningOperatingDateKey(now),
    dateTitle: formatTokyoDateTitle(locale, now),
    clock,
    notice: { important, popups },
    checkInOut,
    cleaning,
    activity,
    bands: { platformNotices, supportRequests },
    live: liveOf(session),
  } satisfies AppHomeSuccess);
}

/** `GET /home/building-map` — 웹 모바일 홈의 건물 지도(`HomeBuildingMap`)와 같은 권한 · 같은 자료. */
export async function handleHomeBuildingMap(request: Request): Promise<Response> {
  const allowed = await allow(request);
  if (!allowed.ok) return allowed.response;
  const { session, accessToken } = allowed.value;
  // 예약 원본과 청소 배정은 서비스 클라이언트로 읽는다 — 권한을 확인한 뒤에만.
  if (!hasAdminWebAccess(session)) return appError("forbidden");
  const now = new Date();
  const today = getCleaningOperatingDateKey(now);
  const head = { ok: true, serverNow: now.toISOString(), today } as const;
  try {
    const { catalog, failed } = await loadAppBuildingCatalog(session);
    if (failed) throw new Error("building_catalog_read_failed");
    if (!catalog.list.length) return appJson({ ...head, buildings: [], feed: [] } satisfies AppHomeBuildingMapSuccess);
    const db = createAppUserClient(session, accessToken);
    const [source, sessions, { timezone }] = await Promise.all([
      fetchBuildingMapSource(session, today, { db, strict: true }),
      getCleaningSessionsForDate(session, today, { db }),
      // 기본값이 없다 — 못 읽으면 던져 지도 전체가 `failed` 다(틀린 시각을 보이지 않는다).
      getOrgLocale(session.organization.id),
    ]);
    const feedTime = feedTimeFor(timezone);
    const map = buildDashboardBuildingMap(source, sessions, today, namesOf(catalog, session), catalog);
    const shortLabels = new Map(map.buildings.map((b) => [b.property, catalog.lookup(b.property)?.mapStyle.mapLabel ?? b.label]));
    const shortLabelOf = (property: string) => shortLabels.get(property) ?? property;
    return appJson({
      ...head,
      buildings: map.buildings.map((b) => {
        const record = catalog.lookup(b.property);
        // 방이 하나뿐인 건물은 방 이름 자리에 건물 기준 이름이 온다 — 웹처럼 지도 이름표로 바꾼다.
        const roomName = (label: string) => (label === b.property ? shortLabelOf(b.property) : label);
        return {
          property: b.property,
          label: b.label,
          shortLabel: shortLabelOf(b.property),
          house: record?.kind === "house",
          floors: record?.mapStyle.floors ?? null,
          wide: (record?.mapStyle.size?.[0] ?? 1) > 1.5,
          rooms: b.rooms.map((room) => ({ label: roomName(room.label), state: room.state })),
          checkIns: b.checkIns,
          checkOuts: b.checkOuts,
          empty: b.empty,
          cleanDone: b.cleanDone,
          cleanTotal: b.cleanTotal,
          inRooms: b.inRooms.map(roomName),
          outRooms: b.outRooms.map(roomName),
          cleanLeft: b.cleanLeft.map(roomName),
        };
      }),
      feed: map.feed.map(({ room, ...item }) => ({
        ...item,
        timeLabel: feedTime.format(new Date(item.at)),
        place: [shortLabelOf(item.property), room && room !== item.property ? room : ""].filter(Boolean).join(" "),
      })),
    } satisfies AppHomeBuildingMapSuccess);
  } catch (error) {
    logFailure("buildingMap", error);
    return appError("failed");
  }
}
