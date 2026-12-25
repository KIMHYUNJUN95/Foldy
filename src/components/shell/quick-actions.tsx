import Link from "next/link";
import { ChevronRight, Package, Search, SlidersHorizontal, Sparkles, Wrench } from "lucide-react";
import { mobileQuickActions, visibleMobileQuickActions, type MobileQuickAction } from "@/config/navigation";
import { getDictionary, type Locale } from "@/lib/i18n";

/** 그림만 여기 — 목록 · 주소 · 누가 보는지는 `config/navigation.ts` 한 곳(직원 앱과 공용). */
const QUICK_ACTION_LOOK = {
  cleaning: { Icon: Sparkles, colorClass: "a" },
  maintenance: { Icon: Wrench, colorClass: "b" },
  lostItem: { Icon: Search, colorClass: "c" },
  order: { Icon: Package, colorClass: "d" },
} as const satisfies Record<MobileQuickAction["id"], { Icon: typeof Sparkles; colorClass: string }>;

export const homeQuickActions = mobileQuickActions.map(({ id, href }) => ({ id, href, ...QUICK_ACTION_LOOK[id] }));

type QuickActionsProps = {
  locale: Locale;
  capabilities: readonly string[];
  onNavigate: () => void;
  onEdit: () => void;
};

export function QuickActions({ locale, capabilities, onNavigate, onEdit }: QuickActionsProps) {
  const { mobile, common } = getDictionary(locale);

  return (
    <>
      <nav
        className="quick-actions"
        aria-label={mobile.homeQuickActionsTitle}
      >
        {visibleMobileQuickActions(capabilities).map(({ id, href }) => {
          const { Icon } = QUICK_ACTION_LOOK[id];
          return (
            <Link key={id} className="quick-actions__item" href={href} onClick={onNavigate}>
              <span className="quick-actions__icon"><Icon aria-hidden="true" /></span>
              <span className="quick-actions__label">{mobile.homeQuickLabels[id]}</span>
            </Link>
          );
        })}
      </nav>
      <button className="quick-actions__edit" type="button" onClick={onEdit}>
        <SlidersHorizontal aria-hidden="true" />
        {common.editBottomBar}
        <ChevronRight aria-hidden="true" />
      </button>
    </>
  );
}
