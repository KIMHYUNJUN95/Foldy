import "server-only";

import { requireAppSession } from "@/lib/app-api/auth";
import {
  parseRequestId,
  type AppLostItemDetail,
  type AppMaintenanceDetail,
  type AppOrderDetail,
  type AppRequestBuilding,
  type AppRequestDetailSuccess,
  type AppRequestRow,
  type AppRequestRows,
  type AppRequestsListSuccess,
  type AppRequestTabGroup,
} from "@/lib/app-api/contract/requests";
import type { AppHomeSection } from "@/lib/app-api/contract/home";
import { appError, appJson } from "@/lib/app-api/respond";
import { createAppUserClient } from "@/lib/app-api/supabase";
import { getSessionBuildingNames, type BuildingNames } from "@/lib/buildings/catalog";
import { tokyoHm } from "@/lib/dashboard-format";
import { getDictionary, type Dictionary, type Locale } from "@/lib/i18n";
import { requestLiveSources } from "@/lib/live-sources";
import { getLostItemById, getOrgLostItems, type LostItemWithReporter } from "@/lib/lost-found";
import { distinctRoom, isLostItemTerminal, lostDueLine, lostItemClock } from "@/lib/lost-found-constants";
import { lostItemFieldTargets, splitLostFoundHandlingMemo } from "@/lib/lost-found-handling";
import { localizeLostFoundMemo } from "@/lib/lost-found-memo";
import { canHandleMaintenance } from "@/lib/maintenance-access";
import { isMaintenanceTerminal } from "@/lib/maintenance-constants";
import { getMaintenanceReportById, getOrgMaintenanceReports, type MaintenanceReportWithReporter } from "@/lib/maintenance-reports";
import { canProcessOrders } from "@/lib/order-permissions";
import { getOrderRequestById, getOrgOrderRequests, parseOrderItemsForDisplay, type OrderRequestWithReporter } from "@/lib/order-requests";
import { canDeleteRequestRecord } from "@/lib/request-delete-rule";
import { parseRequestDatePreset, parseRequestDateRange } from "@/lib/request-filters";
import { requestImageSrc } from "@/lib/request-image-src";
import { resolveRequestCatalogLocation, resolveRequestLocation } from "@/lib/request-location";
import {
  activeLostStatuses,
  activeMaintenanceStatuses,
  activeOrderStatuses,
  lostRowTone,
  maintenanceRowTone,
  orderRowTone,
  tokyoMonthDayLabel,
} from "@/lib/request-status-groups";
import { getCanonicalPropertyName, getDisplayRoomLabel, localizePropertyName, localizeRoomPlaceLabel } from "@/lib/room-label-normalization";
import { getActiveRoomCatalog, type ActiveRoomCatalogItem } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import { hasOrganizationContext } from "@/lib/session-context";
import { tokyoDateOf, tokyoToday, ymdShift } from "@/lib/tokyo-date";

/**
 * 앱 「업무 요청」 **읽기** 몸통 — 목록 하나 · 종류별 상세 셋(docs/planning/23a §7-31). route 파일은 이 함수들만 부른다.
 *
 * - 읽기는 웹과 **같은 함수**(`getOrg…` · `get…ById`)에 앱 사용자 클라이언트를 넘긴다. 회사 조건은 그 함수들이 코드로 건다
 *   (`.eq("organization_id", 세션 회사)`) — 두 회사에 속한 사람이 고르지 않은 회사의 줄을 받지 않는다.
 * - 상태 글자 · 색 · 보관 시계 · 삭제 판정 · 위치 · 건물 이름은 웹과 같은 순수 함수를 부른다. 웹 목록 **화면 컴포넌트 안에** 있던
 *   줄 조립(둘째 줄 조각 차례 · 주문 묶음 · 정렬)만 여기 옮겨 적었다 — 그 컴포넌트가 이 규칙을 같이 쓰게 하는 것은 후속.
 * - 손님 이름 · 송장번호는 상세에서만 내보낸다. 목록 줄(`AppRequestRow`)에는 그 칸이 없다.
 * - 날짜는 웹과 같은 운영 날짜 도우미(`tokyo-date` · `dashboard-format`)를 쓴다 — 회사 시간대로 바뀌면 그 도우미와 함께 바뀐다.
 * - 줄 내용 · 사람 · 경로는 기록하지 않는다.
 */

/** PostgREST 가 한 번에 주는 줄 수 — 웹 목록 읽기도 같은 상한에 걸린다(쪽 나누기 없음). */
const READ_ROW_CAP = 1000;

/** 웹 목록과 같은 규칙 — 제목이 비면 저장된 첫 품목의 이름 그대로. */
function firstItemName(items: unknown): string | null {
  const first: unknown = Array.isArray(items) ? items[0] : null;
  const name = first && typeof first === "object" ? (first as Record<string, unknown>).name : null;
  return typeof name === "string" && name ? name : null;
}

function logFailure(what: string, error: unknown) {
  // 오류 이름만 — 메시지에 줄 내용이 섞일 수 있다.
  console.error("[app-api] requests read failed", { what, name: error instanceof Error ? error.name : typeof error });
}

type Catalog = ActiveRoomCatalogItem[] | undefined;

type ListContext = {
  session: AppSession;
  dictionary: Dictionary;
  locale: Locale;
  names: BuildingNames;
  catalog: Catalog;
  today: string;
  canDeleteAny: boolean;
};

/** 만드는 중인 줄 — 차례 번호를 매길 재료를 같이 든다. */
type Draft = Omit<AppRequestRow, "allOrder" | "tabOrder"> & { daysLeft: number; sortKey: string };

function buildingKeyOf(name: string | null | undefined): string | null {
  const trimmed = name?.trim();
  return trimmed ? getCanonicalPropertyName(trimmed) : null;
}

/** 둘째 줄 조각 — 웹 줄 카드와 같게 빈 값 · "-" · 중복을 뺀다. */
function cleanMeta(parts: readonly (string | null | undefined)[]): string[] {
  const out: string[] = [];
  for (const part of parts) {
    if (!part || part === "-" || out.includes(part)) continue;
    out.push(part);
  }
  return out;
}

/** 저장된 사진 주소 → 버킷 안 경로. 웹과 같은 함수로 우리 버킷 사진인지 가리고, 아니면 뺀다(앱은 `photo-urls` 로만 연다). */
const IMAGE_ROUTE_PREFIX = "/api/request-images/";
function photoPaths(urls: readonly (string | null | undefined)[] | null | undefined): string[] {
  const out: string[] = [];
  for (const url of urls ?? []) {
    const src = requestImageSrc(url);
    if (!src.startsWith(IMAGE_ROUTE_PREFIX)) continue;
    try {
      out.push(src.slice(IMAGE_ROUTE_PREFIX.length).split("/").map(decodeURIComponent).join("/"));
    } catch {
      // 풀 수 없는 주소는 뺀다.
    }
  }
  return out;
}

/** 상세의 날짜 글자 — 웹 상세와 같다: 올해면 `M/D HH:mm`, 아니면 `YYYY/M/D HH:mm`. */
function stampLabel(iso: string, today: string, alwaysShort = false): string {
  const key = tokyoDateOf(iso);
  if (!key) return "";
  const [y, m, d] = key.split("-");
  const md = `${Number(m)}/${Number(d)} ${tokyoHm(iso)}`;
  return alwaysShort || y === today.slice(0, 4) ? md : `${y}/${md}`;
}

/** 날짜만 있는 값(`YYYY-MM-DD`)을 보는 사람 언어로 — 달력 날짜 그대로(UTC 로 만들어 UTC 로 읽는다). */
function ymdLabel(ymd: string, locale: Locale, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { ...options, timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

function diffDays(from: string, to: string): number {
  const [fy, fm, fd] = from.split("-").map(Number);
  const [ty, tm, td] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

function lostDraft(item: LostItemWithReporter, ctx: ListContext): Draft {
  const location = resolveRequestLocation(item.room_label, ctx.catalog, ctx.names);
  const clock = lostItemClock(item, ctx.today);
  const tone = lostRowTone(item.status, clock);
  const mine = item.reported_by_user_id === ctx.session.user.id;
  const meta = cleanMeta([
    location.roomLabel,
    location.buildingLabel,
    item.reporter_name,
    clock ? (clock.daysLeft < 0 ? `D+${-clock.daysLeft}` : `D-${clock.daysLeft}`) : null,
  ]);
  return {
    id: item.id,
    kind: "lost",
    title: item.item_name,
    meta,
    tabMeta: meta,
    status: item.status,
    statusLabel: ctx.dictionary.lostFound.statusLabels[item.status],
    tone,
    done: tone === "done",
    active: activeLostStatuses.has(item.status),
    urgentLabel: null,
    dateLabel: tokyoMonthDayLabel(item.found_at),
    time: item.found_at,
    mine,
    canDelete: canDeleteRequestRecord({ canDeleteAny: ctx.canDeleteAny, isOwner: mine }),
    buildingKey: buildingKeyOf(
      item.property_name ?? resolveRequestCatalogLocation(item.room_label, ctx.catalog, ctx.names).buildingName,
    ),
    tabGroup: clock != null ? "active" : "closed",
    daysLeft: clock?.daysLeft ?? 0,
    sortKey: item.found_at,
  };
}

function maintenanceDraft(report: MaintenanceReportWithReporter, ctx: ListContext): Draft {
  const location = resolveRequestLocation(report.is_building_only ? "" : report.room_label, ctx.catalog, ctx.names, report.property_name);
  const tone = maintenanceRowTone(report.status);
  const mine = report.reported_by_user_id === ctx.session.user.id;
  const form = ctx.dictionary.maintenance.form;
  const meta = cleanMeta([
    report.is_building_only ? form.roomBuildingOnly : location.roomLabel,
    location.buildingLabel,
    report.reporter_name,
  ]);
  return {
    id: report.id,
    kind: "maintenance",
    title: report.issue_title,
    meta,
    tabMeta: meta,
    status: report.status,
    statusLabel: ctx.dictionary.maintenance.statusLabels[report.status],
    tone,
    done: tone === "done",
    active: activeMaintenanceStatuses.has(report.status),
    urgentLabel: report.priority === "urgent" ? form.urgencies.urgent : null,
    dateLabel: tokyoMonthDayLabel(report.created_at),
    time: report.created_at,
    mine,
    canDelete: canDeleteRequestRecord({ canDeleteAny: ctx.canDeleteAny, isOwner: mine }),
    buildingKey: buildingKeyOf(
      report.property_name ?? resolveRequestCatalogLocation(report.room_label, ctx.catalog, ctx.names).buildingName,
    ),
    tabGroup: tone === "done" ? "done" : "open",
    daysLeft: 0,
    sortKey: report.created_at,
  };
}

function orderDraft(order: OrderRequestWithReporter, ctx: ListContext): Draft {
  const copy = ctx.dictionary.mobile.orderDetail;
  const dateOptions = { year: "numeric", month: "2-digit", day: "2-digit" } as const;
  const win =
    order.delivery_start_date && order.delivery_end_date
      ? `${ymdLabel(order.delivery_start_date, ctx.locale, dateOptions)} - ${ymdLabel(order.delivery_end_date, ctx.locale, dateOptions)}`
      : order.delivery_date
        ? ymdLabel(order.delivery_date, ctx.locale, dateOptions)
        : null;
  const delivEnd = order.delivery_end_date ?? order.delivery_date;
  const delivStart = order.delivery_start_date ?? order.delivery_date;
  const isOrdered = order.status === "ordered" || order.status === "received";
  const tabGroup: AppRequestTabGroup =
    order.status === "requested" || order.status === "approved"
      ? "active"
      : isOrdered && delivEnd && delivEnd >= ctx.today
        ? "deliv"
        : "past";
  const arrive =
    !isOrdered || !delivStart
      ? null
      : delivStart === ctx.today
        ? copy.wArriveToday
        : delivStart === ymdShift(ctx.today, 1)
          ? copy.wArriveTomorrow
          : copy.wArriveOn.replace("{d}", `${Number(delivStart.slice(5, 7))}/${Number(delivStart.slice(8, 10))}`);
  const tone = orderRowTone(order.status);
  const mine = order.reported_by_user_id === ctx.session.user.id;
  const head = [
    localizeRoomPlaceLabel(order.room_label ?? "", ctx.names),
    localizePropertyName(order.building_name, ctx.names),
    order.reporter_name,
  ];
  return {
    id: order.id,
    kind: "order",
    title: order.title || firstItemName(order.items) || "-",
    meta: cleanMeta([...head, win ? `${copy.deliveryDateShort} ${win}` : null]),
    tabMeta: cleanMeta([...head, arrive]),
    status: order.status,
    statusLabel: ctx.dictionary.mobile.orderStatusLabels[order.status],
    tone,
    done: tone === "done",
    active: activeOrderStatuses.has(order.status),
    urgentLabel: null,
    dateLabel: tokyoMonthDayLabel(order.created_at),
    time: order.created_at,
    mine,
    canDelete: canDeleteRequestRecord({ canDeleteAny: ctx.canDeleteAny, isOwner: mine, orderStatus: order.status }),
    buildingKey: buildingKeyOf(order.building_name),
    tabGroup,
    daysLeft: 0,
    sortKey: tabGroup === "deliv" ? (delivStart ?? "") : order.created_at,
  };
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * 차례 번호 — 웹 목록과 같은 규칙.
 *  - `allOrder`: 세 종류를 합쳐 기준 시각이 최근인 것부터.
 *  - `tabOrder`: 분실물 = 보관 중(남은 날 적은 순) → 끝남(최근순) · 주문 = 처리 중(오래된 순) → 배송 예정(배송일 빠른 순) → 지난 요청(최근순) ·
 *    수리 = 최근순. 묶음마다 0부터 다시 세지 않고 이어서 센다.
 */
function numberRows(drafts: Draft[]): AppRequestRow[] {
  const all = [...drafts].sort((a, b) => byText(b.time, a.time));
  const allOrder = new Map(all.map((row, index) => [row, index]));

  const tabOrder = new Map<Draft, number>();
  const assign = (rows: Draft[]) => rows.forEach((row) => tabOrder.set(row, tabOrder.size));
  const of = (kind: Draft["kind"], group?: AppRequestTabGroup) => all.filter((row) => row.kind === kind && (!group || row.tabGroup === group));

  assign(of("maintenance"));
  assign(of("lost", "active").sort((a, b) => a.daysLeft - b.daysLeft));
  assign(of("lost", "closed"));
  assign(of("order", "active").sort((a, b) => byText(a.time, b.time)));
  assign(of("order", "deliv").sort((a, b) => byText(a.sortKey, b.sortKey)));
  assign(of("order", "past"));

  return all.map((draft) => {
    const { daysLeft: _daysLeft, sortKey: _sortKey, ...row } = draft;
    void _daysLeft;
    void _sortKey;
    return { ...row, allOrder: allOrder.get(draft) ?? 0, tabOrder: tabOrder.get(draft) ?? 0 };
  });
}

function sectionOf(rows: AppRequestRow[] | null, kind: AppRequestRow["kind"], rawCount: number): AppHomeSection<AppRequestRows> {
  if (rows === null) return { status: "error" };
  const own = rows.filter((row) => row.kind === kind);
  if (own.length === 0) return { status: "empty" };
  return { status: "ok", data: { rows: own, truncated: rawCount >= READ_ROW_CAP } };
}

function buildingOptions(catalog: Catalog, names: BuildingNames, locale: Locale): AppRequestBuilding[] {
  const seen = new Map<string, string>();
  for (const item of catalog ?? []) {
    const key = buildingKeyOf(item.propertyName);
    if (key && !seen.has(key)) seen.set(key, localizePropertyName(item.propertyName, names));
  }
  return [...seen].map(([key, label]) => ({ key, label })).sort((a, b) => a.label.localeCompare(b.label, locale));
}

/**
 * `GET /api/app/v1/requests?date=&startDate=&endDate=` — 세 종류의 줄 + 탭 · 묶음 이름 + 건물 선택지 + 할 수 있는 일.
 * 쿼리 이름과 해석은 웹 목록 주소와 같다(범위가 있으면 `date` 는 무시).
 */
export async function handleRequestsList(request: Request): Promise<Response> {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return context.response;
  const { session, accessToken } = context.value;
  if (!hasOrganizationContext(session)) return appError("operator_only");

  const params = new URL(request.url).searchParams;
  const datePreset = parseRequestDatePreset(params.get("date") ?? undefined);
  const dateRange = parseRequestDateRange({
    endDate: params.get("endDate") ?? undefined,
    startDate: params.get("startDate") ?? undefined,
  });
  const hasCustomRange = Boolean(dateRange.startDate || dateRange.endDate);
  const dateFilter = hasCustomRange ? dateRange : { datePreset };

  try {
    const client = createAppUserClient(session, accessToken);
    const locale = session.user.preferredLanguage;
    const organizationId = session.organization.id;
    const userId = session.user.id;

    const [lost, maintenance, orders, catalog, names, handleMaintenance, processOrders] = await Promise.all([
      getOrgLostItems(session, dateFilter, client).catch((error: unknown) => (logFailure("list.lost", error), null)),
      getOrgMaintenanceReports(session, dateFilter, client).catch((error: unknown) => (logFailure("list.maintenance", error), null)),
      getOrgOrderRequests(session, dateFilter, client).catch((error: unknown) => (logFailure("list.orders", error), null)),
      getActiveRoomCatalog(organizationId, client).catch(() => undefined),
      getSessionBuildingNames(session, locale),
      canHandleMaintenance(organizationId, userId),
      canProcessOrders(organizationId, userId),
    ]);

    const dictionary = getDictionary(locale);
    const ctx: ListContext = {
      session,
      dictionary,
      locale,
      names,
      catalog,
      today: tokyoToday(),
      canDeleteAny: session.capabilities.includes("request.delete_any"),
    };
    const rows = numberRows([
      ...(lost ?? []).map((item) => lostDraft(item, ctx)),
      ...(maintenance ?? []).map((report) => maintenanceDraft(report, ctx)),
      ...(orders ?? []).map((order) => orderDraft(order, ctx)),
    ]);

    const mobile = dictionary.mobile;
    const body: AppRequestsListSuccess = {
      ok: true,
      serverNow: new Date().toISOString(),
      today: ctx.today,
      filter: {
        preset: hasCustomRange ? "all" : datePreset,
        startDate: dateRange.startDate ?? null,
        endDate: dateRange.endDate ?? null,
      },
      can: {
        handleMaintenance,
        handleLostFound: session.capabilities.includes("lost_found.handle"),
        processOrders,
        deleteAny: ctx.canDeleteAny,
      },
      buildings: buildingOptions(catalog, names, locale),
      labels: {
        tabs: {
          all: mobile.filterAll,
          maintenance: mobile.filterMaintenance,
          lost: mobile.filterLostFound,
          orders: mobile.filterOrder,
        },
        groups: {
          all: { open: mobile.requestGroupOpen, done: mobile.requestGroupDone },
          lost: { active: dictionary.lostFound.groupActive, closed: dictionary.lostFound.groupClosed },
          orders: {
            active: mobile.orderDetail.wGroupActive,
            deliv: mobile.orderDetail.wGroupDeliv,
            past: mobile.orderDetail.wGroupPast,
          },
        },
      },
      maintenance: sectionOf(maintenance && rows, "maintenance", maintenance?.length ?? 0),
      lost: sectionOf(lost && rows, "lost", lost?.length ?? 0),
      orders: sectionOf(orders && rows, "order", orders?.length ?? 0),
      live: {
        sources: requestLiveSources(organizationId).map((source) => ({ table: source.table, filter: source.filter ?? null })),
      },
    };
    return appJson(body);
  } catch (error) {
    logFailure("list", error);
    return appError("failed");
  }
}

// ───────────────────────── 상세 ─────────────────────────

type DetailContext = {
  session: AppSession;
  client: ReturnType<typeof createAppUserClient>;
  id: string | null;
  locale: Locale;
  dictionary: Dictionary;
  today: string;
};

/** 상세 셋의 공통 앞부분 — 세션 · 회사 · id 모양. id 가 uuid 가 아니면 읽지 않고 `not_found` 로 간다(`id: null`). */
async function detailContext(request: Request, rawId: string): Promise<{ ok: true; value: DetailContext } | { ok: false; response: Response }> {
  const context = await requireAppSession(request, "read");
  if (!context.ok) return { ok: false, response: context.response };
  const { session, accessToken } = context.value;
  if (!hasOrganizationContext(session)) return { ok: false, response: appError("operator_only") };
  const locale = session.user.preferredLanguage;
  return {
    ok: true,
    value: {
      session,
      client: createAppUserClient(session, accessToken),
      id: parseRequestId(rawId),
      locale,
      dictionary: getDictionary(locale),
      today: tokyoToday(),
    },
  };
}

function detailJson<T>(data: T | null): Response {
  const body: AppRequestDetailSuccess<T> = {
    ok: true,
    serverNow: new Date().toISOString(),
    detail: data === null ? { status: "not_found" } : { status: "ok", data },
  };
  return appJson(body);
}

const canDeleteAnyOf = (session: AppSession) => session.capabilities.includes("request.delete_any");

/** `GET /api/app/v1/requests/maintenance/:id` — 웹 고장 상세가 보여 주는 값. 없는 것 · 다른 회사 · 읽기 실패는 `not_found`(웹과 같다). */
export async function handleMaintenanceDetail(request: Request, rawId: string): Promise<Response> {
  const context = await detailContext(request, rawId);
  if (!context.ok) return context.response;
  const { session, client, id, locale, dictionary, today } = context.value;
  if (!id) return detailJson<AppMaintenanceDetail>(null);

  try {
    const report = await getMaintenanceReportById(session, id, client, { throwOnError: true });
    if (!report) return detailJson<AppMaintenanceDetail>(null);

    const [catalog, names, canHandle] = await Promise.all([
      getActiveRoomCatalog(session.organization.id, client).catch(() => undefined),
      getSessionBuildingNames(session, locale),
      canHandleMaintenance(session.organization.id, session.user.id),
    ]);
    const copy = dictionary.maintenance;
    const location = resolveRequestLocation(report.is_building_only ? "" : report.room_label, catalog, names, report.property_name);
    const terminal = isMaintenanceTerminal(report.status);
    const mine = report.reported_by_user_id === session.user.id;

    const data: AppMaintenanceDetail = {
      id: report.id,
      kind: "maintenance",
      title: report.issue_title,
      status: report.status,
      statusLabel: copy.statusLabels[report.status],
      tone: maintenanceRowTone(report.status),
      terminal,
      priority: report.priority,
      priorityLabel: copy.form.urgencies[report.priority],
      urgent: report.priority === "urgent",
      categoryLabel: copy.form.categories[report.category],
      fromCleaningLabel: report.cleaning_session_id ? copy.fromCleaningTag : null,
      roomLabel: report.is_building_only
        ? copy.form.roomBuildingOnly
        : location.roomLabel && location.roomLabel !== "-"
          ? location.roomLabel
          : null,
      buildingLabel: location.buildingLabel,
      reporterName: report.reporter_name,
      createdAt: report.created_at,
      createdLabel: stampLabel(report.created_at, today),
      guestName: report.guest_name?.trim() || null,
      description: report.description?.trim() || null,
      photos: photoPaths(report.image_urls),
      completed:
        terminal && report.completed_at
          ? { at: report.completed_at, label: stampLabel(report.completed_at, today), byName: report.completed_by_name ?? null }
          : null,
      adminNote: report.completed_by_admin
        ? report.status === "cancelled"
          ? copy.handling.adminVoided
          : copy.handling.adminForced
        : null,
      // 진행 중에도 준다 — 웹 처리 폼이 미리 채우는 값이라, 다음 묶음의 처리 화면이 빈 값으로 덮어쓰지 않게. 상세에는 끝난 건에만 그린다.
      resolutionMemo: report.resolution_memo?.trim() || null,
      resolutionPhotos: photoPaths(report.resolution_image_urls),
      mine,
      can: { handle: canHandle, delete: canDeleteRequestRecord({ canDeleteAny: canDeleteAnyOf(session), isOwner: mine }) },
      basis: { status: report.status, updatedAt: report.updated_at },
    };
    return detailJson(data);
  } catch (error) {
    logFailure("detail.maintenance", error);
    return appError("failed");
  }
}

/** `GET /api/app/v1/requests/lost-found/:id` — 웹 분실물 상세가 보여 주는 값(보관 시계 · 처리 기록 포함). */
export async function handleLostItemDetail(request: Request, rawId: string): Promise<Response> {
  const context = await detailContext(request, rawId);
  if (!context.ok) return context.response;
  const { session, client, id, locale, dictionary, today } = context.value;
  if (!id) return detailJson<AppLostItemDetail>(null);

  try {
    const item = await getLostItemById(session, id, client, { throwOnError: true });
    if (!item) return detailJson<AppLostItemDetail>(null);

    const [catalog, names] = await Promise.all([
      getActiveRoomCatalog(session.organization.id, client).catch(() => undefined),
      getSessionBuildingNames(session, locale),
    ]);
    const copy = dictionary.lostFound;
    const c = copy.console;
    const location = resolveRequestLocation(item.room_label, catalog, names, item.property_name);
    const clock = lostItemClock(item, today);
    const terminal = isLostItemTerminal(item.status);
    const flag = clock?.isExpired ? c.expiredFlag : clock?.isDueSoon ? c.soonFlag : null;
    const mine = item.reported_by_user_id === session.user.id;

    const data: AppLostItemDetail = {
      id: item.id,
      kind: "lost",
      title: item.item_name,
      status: item.status,
      statusLabel: flag && item.status === "disposal_scheduled" ? null : copy.statusLabels[item.status],
      tone: lostRowTone(item.status, clock),
      terminal,
      flagLabel: flag,
      categoryLabel: copy.categoryLabels[item.category],
      fromCleaningLabel: item.cleaning_session_id ? copy.fromCleaningTag : null,
      roomLabel: distinctRoom(location.roomLabel, location.buildingLabel) || null,
      buildingLabel: location.buildingLabel,
      reporterName: item.reporter_name,
      foundAt: item.found_at,
      foundLabel: stampLabel(item.found_at, today),
      photos: photoPaths(item.image_urls),
      clock: clock
        ? {
            dueDate: clock.dueDate,
            daysLeft: clock.daysLeft,
            storedDays: clock.storedDays,
            isDueSoon: clock.isDueSoon,
            isExpired: clock.isExpired,
            isExtended: clock.isExtended,
            headLabel: c.autoDueIn,
            dueLabel: lostDueLine(clock.daysLeft, clock.dueDate, locale, c),
            storedLabel: `${c.storedNth.replace("{n}", String(clock.storedDays))} · ${copy.handling.extendHint}`,
            percent: Math.min(100, Math.round((clock.storedDays / Math.max(1, clock.storedDays + Math.max(clock.daysLeft, 0))) * 100)),
          }
        : null,
      memo: item.memo?.trim() || null,
      guestName: item.guest_name?.trim() || null,
      holdReason: clock?.isExtended ? item.hold_reason?.trim() || null : null,
      handled: terminal
        ? {
            byName: item.handled_by_name ?? (item.status === "disposed" ? c.sysAuto : "-"),
            at: item.handled_at,
            atLabel: item.handled_at ? stampLabel(item.handled_at, today) : null,
            methodLabel:
              item.status === "returned" && item.return_method
                ? item.return_method === "delivery"
                  ? c.methodDelivery
                  : c.methodPickup
                : null,
            trackingNo: item.status === "returned" && item.return_method ? item.return_tracking_no?.trim() || null : null,
            memo: localizeLostFoundMemo(item.handling_memo, copy.adminRestoreMemoLabel, copy.autoDisposeMemoLabel),
          }
        : null,
      handlingPhotos: photoPaths(item.handling_image_urls),
      editableMemo: terminal ? "" : splitLostFoundHandlingMemo(item.handling_memo).editable,
      nextStatuses: terminal ? [] : lostItemFieldTargets(item.status).map((status) => ({ status, label: copy.statusLabels[status] })),
      mine,
      can: {
        handle: session.capabilities.includes("lost_found.handle"),
        delete: canDeleteRequestRecord({ canDeleteAny: canDeleteAnyOf(session), isOwner: mine }),
      },
      basis: { status: item.status, updatedAt: item.updated_at },
    };
    return detailJson(data);
  } catch (error) {
    logFailure("detail.lost", error);
    return appError("failed");
  }
}

function linkOf(value: string): { url: string; host: string } | null {
  const trimmed = value.trim();
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return { url: trimmed, host: url.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

const ORDER_STEPS = ["requested", "approved", "ordered"] as const;

/** `GET /api/app/v1/requests/orders/:id` — 웹 주문 상세가 보여 주는 값(진행 단계 · 배송 · 품목). */
export async function handleOrderDetail(request: Request, rawId: string): Promise<Response> {
  const context = await detailContext(request, rawId);
  if (!context.ok) return context.response;
  const { session, client, id, locale, dictionary, today } = context.value;
  if (!id) return detailJson<AppOrderDetail>(null);

  try {
    const order = await getOrderRequestById(session, id, client);
    if (!order) return detailJson<AppOrderDetail>(null);

    const [names, canProcess] = await Promise.all([
      getSessionBuildingNames(session, locale),
      canProcessOrders(session.organization.id, session.user.id),
    ]);
    const copy = dictionary.mobile.orderDetail;
    const labels = dictionary.mobile.orderStatusLabels;
    const closed = order.status === "closed";
    const displayStatus = order.status === "received" ? "ordered" : order.status;

    const deliv =
      order.delivery_start_date && order.delivery_end_date
        ? { start: order.delivery_start_date, end: order.delivery_end_date }
        : order.delivery_date
          ? { start: order.delivery_date, end: order.delivery_date }
          : null;
    const dayOptions = { month: "long", day: "numeric", weekday: "short" } as const;
    const daysLeft = deliv ? diffDays(today, deliv.start) : null;
    const relativeLabel =
      daysLeft === null || closed
        ? null
        : daysLeft === 0
          ? copy.wToday
          : daysLeft === 1
            ? copy.wTomorrow
            : daysLeft > 1
              ? copy.wInDays.replace("{n}", String(daysLeft))
              : copy.wDaysPast.replace("{n}", String(-daysLeft));

    const building = localizePropertyName(order.building_name ?? "", names);
    const room = localizeRoomPlaceLabel(getDisplayRoomLabel(order.building_name ?? "", order.room_label), names);
    const mine = order.reported_by_user_id === session.user.id;
    const items = parseOrderItemsForDisplay(order.items);

    const data: AppOrderDetail = {
      id: order.id,
      kind: "order",
      title: order.title || items[0]?.name || "-",
      status: displayStatus,
      statusLabel: labels[displayStatus],
      tone: orderRowTone(order.status),
      closed,
      urgentLabel: order.urgency === "high" ? dictionary.mobile.orderForm.urgencyHigh : null,
      progress: {
        steps: ORDER_STEPS.map((status) => ({ status, label: labels[status] })),
        current: closed ? -1 : ORDER_STEPS.indexOf(displayStatus as (typeof ORDER_STEPS)[number]),
      },
      delivery: {
        start: deliv?.start ?? null,
        end: deliv?.end ?? null,
        label: !deliv
          ? copy.wDelivTbd
          : deliv.start === deliv.end
            ? ymdLabel(deliv.start, locale, dayOptions)
            : `${ymdLabel(deliv.start, locale, dayOptions)} – ${ymdLabel(deliv.end, locale, dayOptions)}`,
        daysLeft,
        relativeLabel,
      },
      placeLabel: room && room !== "-" && room !== building ? `${room} · ${building}` : building,
      reporterName: order.reporter_name,
      createdAt: order.created_at,
      createdLabel: stampLabel(order.created_at, today, true),
      reason: (order.reason || order.description)?.trim() || null,
      adminMemo: order.admin_memo?.trim() || null,
      itemCountLabel: copy.wItemCount.replace("{n}", String(items.length)),
      items: items.map((item) => ({
        id: item.id,
        name: item.name,
        quantity: item.quantity,
        memo: item.memo,
        link: linkOf(item.link),
        photos: photoPaths(item.imageUrls),
      })),
      mine,
      can: {
        handle: canProcess,
        delete: canDeleteRequestRecord({ canDeleteAny: canDeleteAnyOf(session), isOwner: mine, orderStatus: order.status }),
      },
      basis: { status: order.status, updatedAt: order.updated_at },
    };
    return detailJson(data);
  } catch (error) {
    logFailure("detail.order", error);
    return appError("failed");
  }
}
