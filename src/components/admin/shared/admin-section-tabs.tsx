import Link from "next/link";
import "@/components/admin/shared/admin-section-tabs.css";

/**
 * 합친 메뉴(0-H) 안의 화면 탭 줄 — 한 메뉴 줄이 품은 여러 화면(예: 비품 · 리넨 = 주문 | 리넨 반품)을 오가는 작은 알약 링크.
 * 탭은 서버가 `resolveAdminSectionTabs()` 로 권한 · 기능을 거른 것만 받는다(2개 미만이면 그리지 않는다). 주소는 화면마다 그대로.
 */
export function AdminSectionTabs({
  ariaLabel,
  currentId,
  tabs,
}: {
  ariaLabel: string;
  currentId: string;
  tabs: readonly { id: string; href: string; label: string }[];
}) {
  if (tabs.length < 2) return null;
  return (
    <nav aria-label={ariaLabel} className="adm-sectabs">
      {tabs.map((tab) => {
        const current = tab.id === currentId;
        return (
          <Link
            aria-current={current ? "page" : undefined}
            className={current ? "on" : undefined}
            href={tab.href}
            key={tab.id}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
