"use server";

import { revalidatePath } from "next/cache";
import type { ActivityChange } from "@/lib/activity-log-model";
import { logActivityAfterResponse } from "@/lib/activity-log";
import { requireAdminSession } from "@/lib/admin-session";
import { buildAdminExportMeta, compactRangePart, type AdminExportMeta } from "@/lib/admin-export-meta";
import type { AdminReportExportResult, AdminWorkbookExportResult } from "@/lib/admin-export-result";
import { buildAdminTableReportHtml } from "@/lib/admin-table-report";
import {
  buildAdminTableWorkbookBase64,
  type AdminTableColumn,
  type AdminTableSheet,
} from "@/lib/admin-table-workbook";
import { getDictionary, getLocalizedText, localizedNavigationLabels } from "@/lib/i18n";
import { canProcessOrders } from "@/lib/order-permissions";
import { isOrderItemTextWithinLimits, normalizeOrderQuantity, ORDER_ITEM_LIMITS } from "@/lib/order-item-rules";
import { getOrgOrderRequests, parseOrderItems, type OrderRequestItem } from "@/lib/order-requests";
import {
  filterOrdersForExport,
  isOpenScope,
  ordersExportQuery,
  type OrdersExportFilters,
} from "@/lib/orders-export-filter";
import { resolveRequestLocation } from "@/lib/request-location";
import { getActiveRoomCatalogServer } from "@/lib/rooms";
import type { AppSession } from "@/lib/session";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/types/database";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";
import { scheduleOrderRejectedNotification } from "@/lib/notifications/sources/orders";

// 주문·비품 Excel / PDF 내보내기. 2026-07-14 에 예전 CSV 다운로드를 대체했다 — 클라이언트는
// 현재 필터 값만 보내고 이 액션이 서버에서 목록을 다시 조회하므로, 파일은 항상
// 필터링된 화면이 보여 주는 것과 정확히 같다. 렌더링은 모든 /admin/* 내보내기가 공유하는 공용 관리자 표
// 내보내기 도구(src/lib/admin-table-workbook.ts / admin-table-report.ts)를 거친다.
// 참고: docs/product/10-order-request-workflow.md.

function rangeSuffix(filters: OrdersExportFilters): string {
  if (isOpenScope(filters)) return "_open";
  const parts = [filters.startDate, filters.endDate]
    .filter((v): v is string => Boolean(v))
    .map(compactRangePart);
  return parts.length ? `_${parts.join("_")}` : "";
}

async function buildOrdersSheet(
  session: AppSession,
  filters: OrdersExportFilters,
  meta: AdminExportMeta,
): Promise<AdminTableSheet> {
  const dictionary = getDictionary(meta.locale);
  const buildingNames = await getSessionBuildingNames(session, meta.locale);
  const form = dictionary.mobile.orderForm;
  const detail = dictionary.mobile.orderDetail;
  const { dateRange, status } = ordersExportQuery(filters);

  const [allOrders, roomCatalog] = await Promise.all([
    getOrgOrderRequests(session, { ...dateRange, status }),
    getActiveRoomCatalogServer(session.organization.id).catch(() => undefined),
  ]);

  // 화면에 보이는 것과 같은 결과가 나가도록 긴급도 · 건물 · 검색어(처리 중 보기는 종결 빼기 · 건물만)도 서버에서 거른다.
  const orders = filterOrdersForExport(
    allOrders.map((order) => ({ ...order, itemNames: parseOrderItems(order.items).map((item) => item.name) })),
    filters,
  );

  const columns: AdminTableColumn[] = [
    { key: "building", label: dictionary.cleaning.manualBuildingLabel, width: 15, printWidth: 12 },
    { key: "location", label: detail.locationTitle, width: 12, printWidth: 9 },
    { key: "title", label: detail.title, width: 24, printWidth: 17, wrap: true },
    { key: "status", label: dictionary.common.status, width: 13, printWidth: 10 },
    { key: "urgency", label: form.urgency, width: 10, printWidth: 8 },
    { key: "requester", label: detail.requesterTitle, width: 15, printWidth: 11 },
    { key: "createdAt", label: detail.createdLabel, width: 18, printWidth: 14 },
    { key: "items", label: form.itemsTitle, width: 34, printWidth: 15, wrap: true },
  ];

  const formatter = new Intl.DateTimeFormat(meta.localeTag, {
    timeZone: "Asia/Tokyo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });

  // 메뉴 줄 이름은 「비품 · 리넨」(0-H 3/4)이라 파일 제목은 주문 탭 이름으로.
  const title = getLocalizedText(localizedNavigationLabels.admin.ordersTab, meta.locale);

  return {
    sheetName: title,
    title,
    rangeLabel:
      dateRange.startDate && dateRange.endDate
        ? `${dateRange.startDate} – ${dateRange.endDate}`
        : undefined,
    colNoLabel: meta.shared.colNo,
    totalLabel: meta.shared.exportTotalLabel,
    columns,
    rows: orders.map((order) => {
      const location = resolveRequestLocation(
        order.room_label,
        roomCatalog,
        buildingNames,
      );
      const items = parseOrderItems(order.items);
      return {
        building: location.buildingLabel ?? order.building_name,
        location: location.roomLabel,
        title: order.title,
        status: dictionary.mobile.orderStatusLabels[order.status],
        urgency: order.urgency === "high" ? form.urgencyHigh : form.urgencyNormal,
        requester: order.reporter_name,
        createdAt: formatter.format(new Date(order.created_at)),
        items: items.map((item) => `${item.name} x${item.quantity}`).join("; "),
      };
    }),
  };
}

export async function exportOrdersWorkbook(
  filters: OrdersExportFilters,
): Promise<AdminWorkbookExportResult> {
  const session = await requireAdminSession();
  try {
    const meta = buildAdminExportMeta(session);
    const sheet = await buildOrdersSheet(session, filters, meta);
    if (sheet.rows.length === 0) return { ok: false, reason: "empty" };

    const base64 = await buildAdminTableWorkbookBase64({
      orgName: meta.orgName,
      generatedLabel: meta.generatedLabel,
      sheets: [sheet],
    });
    return {
      ok: true,
      filename: `orders${rangeSuffix(filters)}.xlsx`,
      base64,
      rowCount: sheet.rows.length,
    };
  } catch {
    return { ok: false, reason: "error" };
  }
}

export async function exportOrdersReport(
  filters: OrdersExportFilters,
): Promise<AdminReportExportResult> {
  const session = await requireAdminSession();
  try {
    const meta = buildAdminExportMeta(session);
    const sheet = await buildOrdersSheet(session, filters, meta);
    if (sheet.rows.length === 0) return { ok: false, reason: "empty" };

    const html = buildAdminTableReportHtml({
      orgName: meta.orgName,
      generatedLabel: meta.generatedLabel,
      printLabel: meta.shared.exportPrint,
      localeTag: meta.localeTag,
      sheets: [sheet],
    });
    return { ok: true, html, rowCount: sheet.rows.length };
  } catch {
    return { ok: false, reason: "error" };
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// 어드민 주문·비품 콘솔 — 예외 개입 액션(거절/재오픈/상태 정정/내용 수정).
//
// 일반 처리(승인/주문처리/배송일수정/삭제)는 기존 액션을 콘솔 클라이언트가 직접 재사용한다:
// updateOrderRequestStatus·updateOrderDeliveryDate(src/actions/orders.ts),
// deleteOrderRequest(src/actions/request-delete.ts). 아래는 관리자 예외 경로다.
// 권한은 모바일 주문 처리와 같은 `canProcessOrders`(사무실 쪽 역할 + `order_processor` 예외)다.
// 2026-10-19 까지는 청소 강제완료 게이트(canForceCompleteCleaning)를 잘못 써서 현장 관리자는 거절·정정이
// 되고 CS 직원은 막혀 있었다(문서 10 과 반대).
// See docs/product/10-order-request-workflow.md.

type OrderActionResult =
  | { ok: true }
  // stale = 읽은 뒤 다른 사람이 바꿨다(새로 보고 다시). invalid_item = 내용 수정의 품목이 수량(0 초과 9999 이하 숫자) ·
  // 글자 길이 규칙에 안 맞다, too_many_items = 품목이 40개를 넘는다(editOrder 만).
  | { ok: false; reason: "forbidden" | "invalid" | "invalid_item" | "too_many_items" | "not_found" | "failed" | "stale" };

function isValidUUID(value: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

function revalidateOrders() {
  revalidatePath("/admin/orders");
  revalidatePath("/mobile/requests");
}

/** 활동 로그(docs/product/57) — 사유 · 메모 · 품목 글은 넣지 않는다. */
async function logOrderAction(
  session: AppSession,
  action: string,
  orderId: string,
  changes: ActivityChange[],
  targetLabel: string | null = null,
) {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name,
    feature: "orders",
    action,
    targetType: "order_requests",
    targetId: orderId,
    targetLabel,
    changes,
  });
}

// 예외 개입의 공통 진입 가드: 세션 · 역할 게이트 · UUID.
async function requireOrderAction(orderId: string) {
  const session = await requireAdminSession();
  if (!(await canProcessOrders(session.organization.id, session.user.id, session.user.role))) {
    return { ok: false as const, result: { ok: false, reason: "forbidden" } as OrderActionResult };
  }
  if (!isValidUUID(orderId)) {
    return { ok: false as const, result: { ok: false, reason: "invalid" } as OrderActionResult };
  }
  return { ok: true as const, session };
}

// 진행 중인 건을 거절/종결한다. admin_memo에 거절 사유를 남기고 배송 정보는 초기화한다.
export async function rejectOrder(input: {
  orderId: string;
  reason: string;
}): Promise<OrderActionResult> {
  const gate = await requireOrderAction(input.orderId);
  if (!gate.ok) return gate.result;
  const { session } = gate;

  const supabase = await getSupabaseServerClient();
  const { data: existing } = await supabase
    .from("order_requests")
    .select("id, status, admin_memo, title")
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!existing) return { ok: false, reason: "not_found" };
  const current = existing as {
    status: Database["public"]["Tables"]["order_requests"]["Row"]["status"];
    admin_memo: string | null;
    title: string;
  };
  if (current.status === "closed") {
    return { ok: false, reason: "stale" };
  }

  const { data: updated, error } = await supabase
    .from("order_requests")
    .update({
      status: "closed",
      // 사유를 안 적었으면 기존 메모를 지우지 않는다.
      admin_memo: input.reason.trim() || current.admin_memo,
      delivery_date: null,
      delivery_start_date: null,
      delivery_end_date: null,
    })
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .eq("status", current.status)
    .select("id");

  if (error) return { ok: false, reason: "failed" };
  // 0행 = 읽은 뒤 다른 사람이 상태를 바꿨다.
  if (!updated || updated.length === 0) return { ok: false, reason: "stale" };

  await logOrderAction(session, "order.reject", input.orderId, [{ field: "status", before: current.status, after: "closed" }], current.title);
  scheduleOrderRejectedNotification({
    organizationId: session.organization.id,
    orderId: input.orderId,
    rejecterUserId: session.user.id,
  });
  revalidateOrders();
  return { ok: true };
}

// 종결된 건을 다시 승인 대기로 되돌린다. 배송 정보와 거절 사유를 초기화한다.
export async function reopenOrder(input: {
  orderId: string;
}): Promise<OrderActionResult> {
  const gate = await requireOrderAction(input.orderId);
  if (!gate.ok) return gate.result;
  const { session } = gate;

  const supabase = await getSupabaseServerClient();
  const { data: existing } = await supabase
    .from("order_requests")
    .select("id, status, title")
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!existing) return { ok: false, reason: "not_found" };
  if ((existing as { status: string }).status !== "closed") {
    return { ok: false, reason: "stale" };
  }

  const { data: updated, error } = await supabase
    .from("order_requests")
    .update({
      status: "requested",
      delivery_date: null,
      delivery_start_date: null,
      delivery_end_date: null,
      admin_memo: null,
    })
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .eq("status", "closed")
    .select("id");

  if (error) return { ok: false, reason: "failed" };
  if (!updated || updated.length === 0) return { ok: false, reason: "stale" };

  await logOrderAction(
    session,
    "order.reopen",
    input.orderId,
    [{ field: "status", before: "closed", after: "requested" }],
    (existing as { title: string }).title,
  );
  revalidateOrders();
  return { ok: true };
}

// 관리자가 잘못된 상태를 임의 상태로 되돌리는 예외 경로. requested/approved면 배송 정보를 비우고,
// closed가 아니면 거절 사유(admin_memo)를 지운다.
export async function correctOrderStatus(input: {
  orderId: string;
  status: "requested" | "approved" | "ordered" | "closed";
  memo: string;
}): Promise<OrderActionResult> {
  const gate = await requireOrderAction(input.orderId);
  if (!gate.ok) return gate.result;
  const { session } = gate;

  if (!["requested", "approved", "ordered", "closed"].includes(input.status)) {
    return { ok: false, reason: "invalid" };
  }

  const supabase = await getSupabaseServerClient();
  const { data: existing } = await supabase
    .from("order_requests")
    .select("id, status, admin_memo, delivery_date, delivery_start_date, title")
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!existing) return { ok: false, reason: "not_found" };
  const current = existing as {
    status: Database["public"]["Tables"]["order_requests"]["Row"]["status"];
    admin_memo: string | null;
    delivery_date: string | null;
    delivery_start_date: string | null;
    title: string;
  };
  if (current.status === input.status) return { ok: false, reason: "invalid" };

  const updatePayload: Database["public"]["Tables"]["order_requests"]["Update"] = { status: input.status };
  if (input.status === "requested" || input.status === "approved") {
    updatePayload.delivery_date = null;
    updatePayload.delivery_start_date = null;
    updatePayload.delivery_end_date = null;
  } else if (input.status === "ordered" && !current.delivery_date && !current.delivery_start_date) {
    // 주문처리(ordered)는 배송일이 있어야 한다 — 없으면 정정이 아니라 배송일 지정부터.
    return { ok: false, reason: "invalid" };
  }
  const memo = input.memo.trim();
  if (input.status === "closed") {
    // 종결은 거절(rejectOrder)과 같은 규칙 — 배송일을 비운다. 남겨 두면 종결 건이 배송 캘린더 · 이번 주 배송에 계속 뜬다(2026-11-10).
    updatePayload.delivery_date = null;
    updatePayload.delivery_start_date = null;
    updatePayload.delivery_end_date = null;
    if (memo) updatePayload.admin_memo = memo;
  } else if (current.status === "closed") {
    // 종결(거절) 건을 되돌릴 때만 거절 사유를 지운다. 그 외 상태 사이 정정은 메모를 건드리지 않는다.
    updatePayload.admin_memo = null;
  }

  const { data: updated, error } = await supabase
    .from("order_requests")
    .update(updatePayload)
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .eq("status", current.status)
    .select("id");

  if (error) return { ok: false, reason: "failed" };
  if (!updated || updated.length === 0) return { ok: false, reason: "stale" };

  await logOrderAction(
    session,
    "order.status_correct",
    input.orderId,
    [{ field: "status", before: current.status, after: input.status }],
    current.title,
  );
  revalidateOrders();
  return { ok: true };
}

// 주문 내용(제목/긴급도/사유/품목)을 관리자가 직접 수정한다. 화면이 보낸 품목 목록을 그대로 저장하고, 품목 사진(imageUrls)과 id 는
// 기존 항목에서 물려준다 — 이름이 같거나 같은 자리의 기존 항목을 찾는다. 이름 · 수량이 빈 예전 품목은 원래부터 화면에 안 보여
// 저장 때 빠진다(예전 동작 그대로).
// 2026-11-10: 종결(closed) 건은 고치지 않는다(다시 열기 뒤에). 품목은 모바일 등록과 같은 규칙(`@/lib/order-item-rules` —
// 이름 필수 · 수량 0 초과 9999 이하 숫자(소수 허용) · 글자 길이 · 보낸 품목 40개까지). 동시 편집은 행 전체로 본다 — 창을 연 때의
// `updated_at` 이 그대로일 때만 쓰고, 다르면 `stale`(다른 처리 액션의 「읽은 상태」 조건과 같은 방식).
const EDITABLE_ORDER_STATUSES = ["requested", "approved", "ordered", "received"] as const;
type EditableOrderStatus = (typeof EDITABLE_ORDER_STATUSES)[number];

export async function editOrder(input: {
  orderId: string;
  /** 창을 열 때 본 행의 `updated_at`. */
  expectedUpdatedAt: string;
  title: string;
  urgency: "high" | "normal";
  reason: string;
  items: { name: string; qty: string; link: string; memo: string }[];
}): Promise<OrderActionResult> {
  const gate = await requireOrderAction(input.orderId);
  if (!gate.ok) return gate.result;
  const { session } = gate;

  if (input.urgency !== "high" && input.urgency !== "normal") {
    return { ok: false, reason: "invalid" };
  }
  if (!Array.isArray(input.items) || typeof input.expectedUpdatedAt !== "string" || !input.expectedUpdatedAt) {
    return { ok: false, reason: "invalid" };
  }

  const cleaned: { link: string; memo: string; name: string; qty: string }[] = [];
  for (const item of input.items) {
    const name = String(item?.name ?? "").trim();
    if (!name) continue;
    const text = { link: String(item?.link ?? "").trim(), memo: String(item?.memo ?? "").trim(), name };
    const qty = normalizeOrderQuantity(item?.qty);
    if (qty === null || !isOrderItemTextWithinLimits(text)) return { ok: false, reason: "invalid_item" };
    cleaned.push({ ...text, qty });
  }
  if (cleaned.length === 0) return { ok: false, reason: "invalid" };
  if (cleaned.length > ORDER_ITEM_LIMITS.maxItems) return { ok: false, reason: "too_many_items" };

  const supabase = await getSupabaseServerClient();
  const { data: existing } = await supabase
    .from("order_requests")
    .select("id, status, title, items, updated_at")
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!existing) return { ok: false, reason: "not_found" };

  const existingRow = existing as { id: string; status: string; title: string; items: Json; updated_at: string };
  if (!(EDITABLE_ORDER_STATUSES as readonly string[]).includes(existingRow.status)) {
    return { ok: false, reason: "invalid" };
  }
  // 창을 연 뒤 누가 이 주문을 바꿨다 — 덮어쓰지 않는다.
  if (existingRow.updated_at !== input.expectedUpdatedAt) return { ok: false, reason: "stale" };
  const previousItems = parseOrderItems(existingRow.items);

  const used = new Set<number>();
  const nextItems: OrderRequestItem[] = cleaned.map((item, index) => {
    // 사진 보존: 같은 이름의 미사용 기존 항목을 먼저, 없으면 같은 인덱스를 매칭한다.
    let matchIndex = previousItems.findIndex((prev, i) => !used.has(i) && prev.name === item.name);
    if (matchIndex === -1 && index < previousItems.length && !used.has(index)) {
      matchIndex = index;
    }
    const match = matchIndex >= 0 ? previousItems[matchIndex] : undefined;
    if (matchIndex >= 0) used.add(matchIndex);

    const imageUrls = match?.imageUrls;
    return {
      id: match?.id || crypto.randomUUID(),
      name: item.name,
      quantity: item.qty,
      link: item.link,
      memo: item.memo,
      ...(imageUrls && imageUrls.length > 0 ? { imageUrls } : {}),
    };
  });

  const { data: updated, error } = await supabase
    .from("order_requests")
    .update({
      title: input.title.trim() || existingRow.title,
      urgency: input.urgency,
      reason: input.reason.trim(),
      items: nextItems as unknown as Json,
    })
    .eq("id", input.orderId)
    .eq("organization_id", session.organization.id)
    // 읽은 상태 · 수정 시각 그대로일 때만 — 그 사이 종결 · 정정 · 다른 수정이 있었으면 덮어쓰지 않는다.
    .eq("status", existingRow.status as EditableOrderStatus)
    .eq("updated_at", existingRow.updated_at)
    .select("id");

  if (error) return { ok: false, reason: "failed" };
  if (!updated || updated.length === 0) return { ok: false, reason: "stale" };

  const nextTitle = input.title.trim() || existingRow.title;
  await logOrderAction(
    session,
    "order.edit",
    input.orderId,
    [
      ...(nextTitle !== existingRow.title ? [{ field: "title", before: existingRow.title, after: nextTitle }] : []),
      ...(previousItems.length !== nextItems.length
        ? [{ field: "item_count", before: previousItems.length, after: nextItems.length }]
        : []),
    ],
    nextTitle,
  );
  revalidateOrders();
  return { ok: true };
}
