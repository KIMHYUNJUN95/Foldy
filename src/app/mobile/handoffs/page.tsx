import { handoffTerms } from "@/lib/navigation-terms";
import type { HandoffQueue } from "@/lib/ai-handoffs/types";
import { redirect } from "next/navigation";
import { listHandoffs } from "@/actions/ai-handoffs";
import { HandoffMobileList } from "@/components/handoffs/handoff-mobile";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { isOrgGuestAiEnabled } from "@/lib/ai-yura/yura-server";
import { canManageYura } from "@/lib/ai-yura/yura-access";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import "@/components/guest-messages/guest-messages.css";
import "@/components/handoffs/handoffs.css";

export const dynamic = "force-dynamic";

/**
 * 「넘긴 일」(모바일) — 목록 → `/mobile/handoffs/[id]`. 태블릿 가로는 공용 `SplitList`(목록 | 한 건 칸). docs/product/51a §9 · 16.
 * 볼 · 답할 권한(`guest_messages.view` + `reply`)이 없으면 홈으로(메뉴도 숨김). 쓰기는 서버 액션이 다시 거른다.
 */
export default async function MobileHandoffsPage() {
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);
  if (state.status === "unauthenticated") redirect(`/auth/login?next=${encodeURIComponent("/mobile/handoffs")}`);
  if (state.status !== "ready" || !session) redirect("/onboarding");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  if (!session.capabilities.includes("guest_messages.view") || !session.capabilities.includes("guest_messages.reply")) redirect("/mobile");

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const copy = { ...dict.handoffs, ...handoffTerms(locale) };
  const [badges, result, aiEnabled] = await Promise.all([
    getMobileNavBadges(),
    listHandoffs(),
    isOrgGuestAiEnabled(getSupabaseServiceClient(), session.organization.id),
  ]);
  const queue: HandoffQueue | null = result.ok ? result : null;

  return (
    <MobileShell activeItem="handoffs" badges={badges} title={copy.title} split>
      <SplitList detail="handoffs">
        <HandoffMobileList
          copy={copy}
          gmCopy={dict.guestMessages}
          locale={locale}
          initial={queue}
          myName={session.user.name || null}
          readOnly={Boolean(session.supportMode)}
          aiEnabled={aiEnabled}
          canManage={canManageYura(session.capabilities)}
        />
      </SplitList>
    </MobileShell>
  );
}
