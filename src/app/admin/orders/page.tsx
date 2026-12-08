import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { OrdersConsole } from "@/components/admin/orders/orders-console";
import { getAdminOrders } from "@/lib/admin-orders";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { getDictionary } from "@/lib/i18n";
import { getNavigationLabel, adminNavigation, resolveAdminSectionTabs } from "@/config/navigation";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { requestLiveSources } from "@/lib/live-sources";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

export default async function AdminOrdersPage() {
  const session = await requireAdminPageSession({ nextPath: "/admin/orders" });
  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const { orders, loadError, todayKey } = await getAdminOrders(session, buildingNames);
  const navItem = adminNavigation.find((i) => i.id === "orders");
  const title = navItem ? getNavigationLabel(navItem, locale) : dictionary.mobile.quickActions.order;
  return (
    <AdminShell activeItem="orders" title={title}>
      {/* 사이드바 「비품 · 리넨」 줄 안 탭(0-H 3/4) — 주문 | 리넨 반품. */}
      <AdminSectionTabs ariaLabel={title} currentId="orders" tabs={resolveAdminSectionTabs("orders", session, locale)} />
      <LiveRefresh sources={requestLiveSources(session.organization.id)} />
      <OrdersConsole
        deleteAccess={{ canDeleteAny: session.capabilities.includes("request.delete_any"), userId: session.user.id }}
        locale={locale}
        orders={orders}
        loadError={loadError}
        todayKey={todayKey}
      />
    </AdminShell>
  );
}
