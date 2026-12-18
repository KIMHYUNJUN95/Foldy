import Link from "next/link";
import { ChevronRight, Package, Search, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import { getDictionary, type Locale } from "@/lib/i18n";

export const homeQuickActions = [
  { id: "cleaning", href: "/mobile/cleaning", Icon: Sparkles, colorClass: "a" },
  { id: "maintenance", href: "/mobile/maintenance/new", Icon: Wrench, colorClass: "b" },
  { id: "lostItem", href: "/mobile/lost-found/new", Icon: Search, colorClass: "c" },
  { id: "order", href: "/mobile/orders/new", Icon: Package, colorClass: "d" },
] as const;

type QuickActionsProps = {
  locale: Locale;
  capabilities: readonly string[];
  onNavigate: () => void;
  onEdit: () => void;
};

export function QuickActions({ locale, capabilities, onNavigate, onEdit }: QuickActionsProps) {
  const { mobile, common } = getDictionary(locale);
  // /mobile/cleaning은 배정 담당에게 현황판, 청소 작업자에게 작업 목록을 보여 준다.
  const canClean = capabilities.includes("cleaning.assign") || capabilities.includes("cleaning.work");
  const actions = homeQuickActions.filter(({ id }) => id !== "cleaning" || canClean);

  return (
    <>
      <nav
        className="quick-actions"
        aria-label={mobile.homeQuickActionsTitle}
      >
        {actions.map(({ id, href, Icon }) => (
          <Link key={id} className="quick-actions__item" href={href} onClick={onNavigate}>
            <span className="quick-actions__icon"><Icon aria-hidden="true" /></span>
            <span className="quick-actions__label">{mobile.homeQuickLabels[id]}</span>
          </Link>
        ))}
      </nav>
      <button className="quick-actions__edit" type="button" onClick={onEdit}>
        <SlidersHorizontal aria-hidden="true" />
        {common.editBottomBar}
        <ChevronRight aria-hidden="true" />
      </button>
    </>
  );
}
