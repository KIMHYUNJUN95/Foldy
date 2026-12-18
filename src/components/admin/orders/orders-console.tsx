"use client";

// 관리자 주문·비품 콘솔 — /admin/orders 의 콘텐츠 영역 (사이드바/상단바는 AdminShell 이 맡는다).
// 화이트 리디자인(2026-10-14, 시안 Order-PC · OrderCal-PC · OrderAll-PC): 보기 셋 — 처리 중 / 배송 캘린더 / 전체 기록.
// 예전 「현황 보드」 · 「완료」는 처리 중 큐와 전체 기록(상태 고르기)으로 합쳤다. 처리형 콘솔: 승인 → 주문 처리 →
// 배송일 기입 → 캘린더 반영을 사무실에서 직접 진행하고, 예외 개입(요청 수정/상태 정정/다시 열기/삭제)도 여기서 한다.
// 참고: docs/product/10-order-request-workflow.md.
import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Search, X } from "lucide-react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminDateRangePicker } from "@/components/admin/shared/admin-date-range-picker";
import { adminActionErrorMessage } from "@/components/admin/shared/admin-action-error";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { getDictionary, type Locale } from "@/lib/i18n";
import type { RequestDeleteAccess } from "@/lib/request-delete-rule";
import type { AdminOrderVM } from "@/lib/admin-orders";
import {
  rejectOrder,
  reopenOrder,
  correctOrderStatus,
  editOrder,
} from "@/app/admin/orders/actions";
import { updateOrderRequestStatus, updateOrderDeliveryDate } from "@/actions/orders";
import { deleteOrderRequest } from "@/actions/request-delete";
import "@/components/admin/maintenance/maintenance-console.css";
import "@/components/admin/lost-found/lost-found-console.css";
import { ORDER_ITEM_LIMITS } from "@/lib/order-item-rules";
import "./orders-console.css";
import {
  LIST_STATUS,
  STATUS,
  dateToNum,
  delivOnDate,
  delivStart,
  inThisMonth,
  iso,
  isActiveStatus,
  isDelivThisWeek,
  parseTs,
  tpl,
  type OrderStatus,
} from "./orders-console-data";
import { buildingOptionsOf, copyOf, localeTagOf, type OrdersFilters } from "./orders-console-shared";
import { OrdersExportBar } from "./orders-export-bar";
import { OrdersQueue } from "./orders-queue";
import { OrdersList } from "./orders-list";
import { OrdersCalendar, OrdersMonthNav, type CalMonth } from "./orders-calendar";
import { OrdersDetailPanel, type OrdActionKind } from "./orders-detail-panel";
import { OrdersActionModal, type OrdActionPayload } from "./orders-action-modal";

type OrdersConsoleProps = {
  /** 패널 휴지통 규칙(본인 id · `request.delete_any`). */
  deleteAccess: RequestDeleteAccess;
  locale: Locale;
  orders: AdminOrderVM[];
  loadError: boolean;
  todayKey: string;
  /** 처음부터 열어 둘 주문(`?order=` — 알림에서 들어올 때, N2.5). 목록에 없으면 페이지가 null 로 넘긴다. */
  initialOrderId?: string | null;
};

type OrdView = "queue" | "cal" | "all";

function defaultRange(todayKey: string): { from: string; to: string } {
  // 전체 기록 기본 기간 = 오늘까지 30일(시안 OrderAll-PC 「9월 10일 – 10월 9일」).
  const n = dateToNum(todayKey) - 29;
  const d = new Date(n * 86400000);
  return { from: iso(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()), to: todayKey };
}

export function OrdersConsole({ deleteAccess, locale, orders, loadError, todayKey, initialOrderId = null }: OrdersConsoleProps) {
  const router = useRouter();
  const dictionary = getDictionary(locale);
  const t = dictionary.admin.orders.console;
  const shared = dictionary.admin.shared;
  const { toast, showToast, dismiss } = useAdminToast();

  const [view, setView] = useState<OrdView>("queue");
  const [filters, setFilters] = useState<OrdersFilters>(() => {
    const range = defaultRange(todayKey);
    return { status: "all", urgency: "all", prop: "all", reporter: "all", from: range.from, to: range.to, query: "" };
  });
  const [calSel, setCalSel] = useState<string | null>(todayKey);
  const [calMonth, setCalMonth] = useState<CalMonth>(() => ({
    y: +todayKey.slice(0, 4),
    m: +todayKey.slice(5, 7) - 1,
  }));
  const [selectedId, setSelectedId] = useState<string | null>(initialOrderId);
  const [confirm, setConfirm] = useState<{ kind: OrdActionKind; id: string } | null>(null);
  const [isPending, startTransition] = useTransition();

  // 건물 고르기는 처리 중 · 배송 캘린더 · 전체 기록이 함께 쓴다.
  const scoped = useMemo(
    () => (filters.prop === "all" ? orders : orders.filter((o) => o.buildingKey === filters.prop)),
    [orders, filters.prop],
  );

  const kpi = useMemo(() => {
    const requested = scoped.filter((o) => o.status === "requested");
    const oldest = requested.reduce<number | null>((min, o) => {
      const n = dateToNum(o.reqDate);
      return min === null || n < min ? n : min;
    }, null);
    return {
      requested: requested.length,
      oldestDays: oldest === null ? null : dateToNum(todayKey) - oldest,
      approved: scoped.filter((o) => o.status === "approved").length,
      urgent: scoped.filter((o) => o.urgency === "high" && isActiveStatus(o.status)).length,
      delivWeek: scoped.filter((o) => isDelivThisWeek(o, todayKey)).length,
      delivToday: scoped.filter((o) => o.status === "ordered" && delivOnDate(o.deliv, todayKey)).length,
      orderedMo: scoped.filter((o) => o.status === "ordered" && inThisMonth(delivStart(o.deliv), todayKey)).length,
    };
  }, [scoped, todayKey]);

  const selected = selectedId ? (orders.find((o) => o.id === selectedId) ?? null) : null;
  const confirmOrder = confirm ? (orders.find((o) => o.id === confirm.id) ?? null) : null;

  function handleFilterChange<K extends keyof OrdersFilters>(key: K, value: OrdersFilters[K]) {
    setFilters((prev) => ({ ...prev, [key]: value }));
  }

  function handleClearFilters() {
    setFilters((prev) => ({ ...prev, status: "all", urgency: "all", prop: "all", reporter: "all", query: "" }));
  }

  function handleViewChange(next: OrdView) {
    if (next === view) return;
    setView(next);
    setFilters((prev) => ({ ...prev, query: "" }));
    setSelectedId(null);
  }

  function handleSync() {
    router.refresh();
    showToast(t.tSynced);
  }

  /**
   * 액션 뒤에 `router.refresh()` 를 부르지 않는다 — 모든 처리 액션이 서버에서 `/admin/orders` 를 재검증한다(2026-11-10 —
   * `updateOrderRequestStatus` · `updateOrderDeliveryDate` 에도 넣었다. 그 전엔 이 두 갈래만 여기서 새로고침했다).
   * 서버 액션이 경로를 재검증하면 응답에 갱신된 화면이 같이 오므로 추가 새로고침은 같은 데이터를 한 번 더 받을 뿐이다.
   *
   * 실패 토스트는 서버가 돌려준 이유대로(권한 · 그 사이 바뀜 · 저장 못 함) — `adminActionErrorMessage`.
   */
  function handleConfirmAction(kind: OrdActionKind, id: string, payload: OrdActionPayload) {
    startTransition(async () => {
      if (kind === "approve") {
        const result = await updateOrderRequestStatus({ orderId: id, targetStatus: "approved" });
        if (!result.ok) {
          showToast(adminActionErrorMessage(result.error, shared));
          return;
        }
        setConfirm(null);
        showToast(t.tApprove);
        return;
      }

      if (kind === "reject") {
        const result = await rejectOrder({ orderId: id, reason: payload.memo ?? "" });
        if (!result.ok) {
          showToast(adminActionErrorMessage(result.reason, shared));
          return;
        }
        setConfirm(null);
        showToast(t.tReject);
        return;
      }

      if (kind === "process" || kind === "editdeliv") {
        const delivery = {
          deliveryMode: payload.mode === "range" ? ("range" as const) : ("exact" as const),
          deliveryDate: payload.date,
          deliveryStartDate: payload.start,
          deliveryEndDate: payload.end,
        };
        const result =
          kind === "process"
            ? await updateOrderRequestStatus({ orderId: id, targetStatus: "ordered", ...delivery })
            : await updateOrderDeliveryDate({ orderId: id, ...delivery, expectedDelivery: payload.expectedDelivery });
        if (!result.ok) {
          if (kind === "editdeliv" && result.error === "invalid_transition") router.refresh();
          showToast(adminActionErrorMessage(result.error, shared));
          return;
        }
        setConfirm(null);
        showToast(kind === "process" ? t.tProcess : t.tEditDeliv);
        return;
      }

      if (kind === "reopen") {
        const result = await reopenOrder({ orderId: id });
        if (!result.ok) {
          showToast(adminActionErrorMessage(result.reason, shared));
          return;
        }
        setConfirm(null);
        showToast(t.tReopen);
        return;
      }

      if (kind === "correct") {
        const result = await correctOrderStatus({
          orderId: id,
          status: payload.newStatus ?? "requested",
          memo: payload.memo ?? "",
        });
        if (!result.ok) {
          showToast(adminActionErrorMessage(result.reason, shared));
          return;
        }
        setConfirm(null);
        showToast(t.tCorrect);
        return;
      }

      if (kind === "edit") {
        const result = await editOrder({
          orderId: id,
          expectedUpdatedAt: payload.expectedUpdatedAt ?? "",
          title: payload.title ?? "",
          urgency: payload.urgency ?? "normal",
          reason: payload.reason ?? "",
          items: payload.items ?? [],
        });
        if (!result.ok) {
          // 새로 넣거나 고친 품목이 규칙에 안 맞으면 무엇을 고칠지 알려 준다.
          showToast(
            result.reason === "invalid_item"
              ? t.wInvalidItem
              : result.reason === "too_many_items"
                ? tpl(t.wTooManyItems, { max: ORDER_ITEM_LIMITS.maxItems })
                : adminActionErrorMessage(result.reason, shared),
          );
          return;
        }
        setConfirm(null);
        showToast(t.tEdit);
        return;
      }

      // 삭제
      const result = await deleteOrderRequest(id);
      if (!result.ok) {
        showToast(adminActionErrorMessage(result.error, shared));
        return;
      }
      setConfirm(null);
      setSelectedId(null);
      showToast(t.tDel);
    });
  }

  // 전체 기록 행 — 고르기 · 검색 · 기간을 모두 적용, 요청일 최신 순.
  const listRows = useMemo(() => {
    const q = filters.query.trim().toLowerCase();
    return scoped
      .filter((o) => {
        if (o.reqDate < filters.from || o.reqDate > filters.to) return false;
        if (filters.status !== "all" && o.status !== filters.status) return false;
        if (filters.urgency !== "all" && o.urgency !== filters.urgency) return false;
        if (
          q &&
          !(
            o.title.toLowerCase().includes(q) ||
            o.reporterName.toLowerCase().includes(q) ||
            o.items.some((it) => it.name.toLowerCase().includes(q))
          )
        ) {
          return false;
        }
        return true;
      })
      .sort((a, b) => (parseTs(b.reqAt) ?? 0) - (parseTs(a.reqAt) ?? 0));
  }, [scoped, filters]);

  const V = (value: number) => (loadError ? "–" : value);
  const buildings = buildingOptionsOf(orders);
  const views: { key: OrdView; label: string }[] = [
    { key: "queue", label: t.wVQueue },
    { key: "cal", label: t.wVCal },
    { key: "all", label: t.wVAll },
  ];

  const exportBar = (
    <OrdersExportBar
      disabled={loadError || (view === "all" && listRows.length === 0)}
      // 처리 중 보기는 기간 고르기가 없다 — 숨은 기본 30일을 보내지 않고 「종결 안 된 주문 전부」(scope: "open")를 담는다(2026-11-10).
      filters={
        view === "all"
          ? {
              startDate: filters.from,
              endDate: filters.to,
              status: filters.status !== "all" ? filters.status : undefined,
              urgency: filters.urgency !== "all" ? filters.urgency : undefined,
              building: filters.prop !== "all" ? filters.prop : undefined,
              query: filters.query.trim() ? filters.query.trim() : undefined,
            }
          : { scope: "open", building: filters.prop !== "all" ? filters.prop : undefined }
      }
      labels={shared}
    />
  );

  return (
    <>
      {/* 화이트 리디자인(2026-10-14): 보기 탭 셋(아이콘 없음) + 보기마다 고르기가 한 줄에. */}
      <div className="cviewbar mw-viewbar lfw-viewbar ow-viewbar">
        <div className="lviews" style={{ margin: 0 }}>
          {views.map((v) => (
            <button key={v.key} type="button" className={view === v.key ? "on" : ""} onClick={() => handleViewChange(v.key)}>
              {v.label}
            </button>
          ))}
        </div>
        {view === "queue" ? (
          <button type="button" className="mw-live" onClick={handleSync}>
            <i aria-hidden="true" />
            {t.syncLabel} · {t.syncAgo}
          </button>
        ) : null}
        {view === "cal" ? (
          <OrdersMonthNav
            t={t}
            locale={locale}
            todayKey={todayKey}
            calMonth={calMonth}
            onCalMonthChange={setCalMonth}
            labels={{
              prevMonth: shared.datePrevMonth,
              nextMonth: shared.dateNextMonth,
              prevYear: shared.datePrevYear,
              nextYear: shared.dateNextYear,
              open: shared.dateSelect,
              thisMonth: shared.dateThisMonth,
            }}
            onToday={() => {
              setCalMonth({ y: +todayKey.slice(0, 4), m: +todayKey.slice(5, 7) - 1 });
              setCalSel(todayKey);
            }}
          />
        ) : null}
        {view === "all" ? (
          <AdminDateRangePicker
            from={filters.from}
            to={filters.to}
            onChange={(from, to) => setFilters((prev) => ({ ...prev, from, to }))}
            localeTag={localeTagOf(locale)}
            ariaLabel={shared.pickRange}
            labels={{
              prevMonth: shared.datePrevMonth,
              nextMonth: shared.dateNextMonth,
              thisMonth: shared.dateThisMonth,
              reset: shared.dateReset,
              typeStart: shared.dateTypeStart,
              typeEnd: shared.dateTypeEnd,
              pickYear: shared.datePickYear,
              pickMonth: shared.datePickMonth,
              apply: shared.dateApply,
            }}
          />
        ) : null}
        <span className="lfw-viewbar__sp" />
        {view !== "all" ? (
          <AdmDropdown
            size="sm"
            value={filters.prop}
            onChange={(v) => handleFilterChange("prop", v)}
            ariaLabel={t.calBuilding}
            options={[{ value: "all", label: t.allProp }, ...buildings.map((b) => ({ value: b.key, label: b.label }))]}
          />
        ) : null}
        {view !== "cal" ? exportBar : null}
      </div>

      {view === "all" ? (
        <div className="ow-filters">
          <div className="qsearch qsearch--inline ow-search">
            <span className="ic">
              <Search aria-hidden="true" />
            </span>
            <input
              placeholder={t.search}
              aria-label={t.search}
              value={filters.query}
              onChange={(e) => handleFilterChange("query", e.target.value)}
            />
            {filters.query ? (
              <button type="button" className="qsearch__clear" onClick={() => handleFilterChange("query", "")} aria-label={t.clearFilter}>
                <span className="ic">
                  <X aria-hidden="true" />
                </span>
              </button>
            ) : null}
          </div>
          <AdmDropdown
            size="sm"
            value={filters.status}
            onChange={(v) => handleFilterChange("status", v as OrderStatus | "all")}
            ariaLabel={t.colStatus}
            options={[
              { value: "all", label: t.allStatus },
              ...LIST_STATUS.map((s) => ({ value: s, label: s === "closed" ? t.wStClosed : copyOf(t, STATUS[s].key) })),
            ]}
          />
          <AdmDropdown
            size="sm"
            value={filters.prop}
            onChange={(v) => handleFilterChange("prop", v)}
            ariaLabel={t.allProp}
            options={[{ value: "all", label: t.allProp }, ...buildings.map((b) => ({ value: b.key, label: b.label }))]}
          />
          <AdmDropdown
            size="sm"
            value={filters.urgency}
            onChange={(v) => handleFilterChange("urgency", v as OrdersFilters["urgency"])}
            ariaLabel={t.allUrgency}
            options={[
              { value: "all", label: t.allUrgency },
              { value: "high", label: t.urgent },
              { value: "normal", label: t.normal },
            ]}
          />
          <span className="ow-filters__count">{loadError ? null : tpl(t.wCountLine, { n: listRows.length })}</span>
        </div>
      ) : null}

      {view === "queue" ? (
        <div className="wkpis lfw-kpis">
          <div className="wkpi">
            <span className="wkpi__k">{t.kpiRequested}</span>
            <span className="wkpi__v">
              {V(kpi.requested)}
              <small>{t.wCountUnit}</small>
            </span>
            <span className="wkpi__d">
              {kpi.oldestDays === null ? t.clear : kpi.oldestDays === 0 ? t.wKpiOldestToday : tpl(t.wKpiOldest, { n: kpi.oldestDays })}
            </span>
          </div>
          <div className="wkpi">
            <span className="wkpi__k">{t.kpiApproved}</span>
            <span className="wkpi__v">
              {V(kpi.approved)}
              <small>{t.wCountUnit}</small>
            </span>
            <span className="wkpi__d">{t.wKpiApprovedSub}</span>
          </div>
          <div className="wkpi">
            <span className="wkpi__k">{t.kpiUrgent}</span>
            <span className={`wkpi__v${!loadError && kpi.urgent > 0 ? " is-danger" : ""}`}>
              {V(kpi.urgent)}
              <small>{t.wCountUnit}</small>
            </span>
            <span className="wkpi__d">{t.wKpiUrgentSub}</span>
          </div>
          <div className="wkpi">
            <span className="wkpi__k">{t.kpiDelivWeek}</span>
            <span className="wkpi__v">
              {V(kpi.delivWeek)}
              <small>{t.wCountUnit}</small>
            </span>
            <span className="wkpi__d">{tpl(t.wKpiWeekSub, { n: kpi.delivToday })}</span>
          </div>
          <div className="wkpi">
            <span className="wkpi__k">{t.kpiOrderedMo}</span>
            <span className="wkpi__v">
              {V(kpi.orderedMo)}
              <small>{t.wCountUnit}</small>
            </span>
            <span className="wkpi__d">{t.wKpiMonthSub}</span>
          </div>
        </div>
      ) : null}

      <div className="cbody lfw-body">
        {view === "queue" ? (
          <OrdersQueue
            orders={scoped}
            t={t}
            locale={locale}
            todayKey={todayKey}
            selectedId={selectedId}
            loadError={loadError}
            onRetry={handleSync}
            onSelect={setSelectedId}
            onAction={(kind, id) => setConfirm({ kind, id })}
            onOpenCalendar={() => handleViewChange("cal")}
          />
        ) : view === "cal" ? (
          <OrdersCalendar
            orders={scoped}
            t={t}
            locale={locale}
            todayKey={todayKey}
            calMonth={calMonth}
            calSel={calSel}
            onCalSelChange={setCalSel}
            onSelectOrder={setSelectedId}
            loadError={loadError}
            onRetry={handleSync}
          />
        ) : (
          <OrdersList
            rows={listRows}
            t={t}
            locale={locale}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onClearFilters={handleClearFilters}
            loadError={loadError}
            onRetry={handleSync}
          />
        )}
      </div>

      <OrdersDetailPanel
        order={selected}
        t={t}
        locale={locale}
        todayKey={todayKey}
        onClose={() => setSelectedId(null)}
        onAction={(kind, id) => setConfirm({ kind, id })}
        deleteAccess={deleteAccess}
        disabled={confirm !== null}
      />

      {confirm && confirmOrder ? (
        <OrdersActionModal
          key={`${confirm.id}:${confirm.kind}`}
          kind={confirm.kind}
          order={confirmOrder}
          t={t}
          locale={locale}
          todayKey={todayKey}
          shared={shared}
          pending={isPending}
          onCancel={() => setConfirm(null)}
          onConfirm={handleConfirmAction}
          onValidationError={(message) => showToast(message)}
        />
      ) : null}

      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </>
  );
}
