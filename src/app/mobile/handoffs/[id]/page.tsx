import { handoffTerms } from "@/lib/navigation-terms";
import { notFound, redirect } from "next/navigation";
import { getHandoff } from "@/actions/ai-handoffs";
import { getGuestConversation } from "@/actions/guest-messages";
import { HandoffMobileDetail } from "@/components/handoffs/handoff-mobile";
import { handoffErrorText } from "@/components/handoffs/handoff-view";
import { MobileShell } from "@/components/shell/mobile-shell";
import { sessionHasFeature } from "@/config/features";
import { canSeeStaffCodes } from "@/lib/guest-messages/access-codes";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { creatableKinds } from "@/lib/guest-messages/task-link-model";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import "@/components/guest-messages/guest-messages.css";
import "@/components/handoffs/handoffs.css";

export const dynamic = "force-dynamic";

/** 「넘긴 일」 한 건(모바일) — 폰 · 폴드는 이 화면, 태블릿 가로는 목록 오른쪽 칸 안에서 같은 화면. docs/product/51a §9. */
export default async function MobileHandoffPage({ params }: { params: Promise<{ id: string }> }) {
  const [state, session, { id }] = await Promise.all([getOnboardingState(), getCurrentAppSession(), params]);
  if (state.status === "unauthenticated") redirect(`/auth/login?next=${encodeURIComponent(`/mobile/handoffs/${id}`)}`);
  if (state.status !== "ready" || !session) redirect("/onboarding");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  if (!session.capabilities.includes("guest_messages.view") || !session.capabilities.includes("guest_messages.reply")) redirect("/mobile");
  if (!UUID_RE.test(id)) notFound();

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const copy = { ...dict.handoffs, ...handoffTerms(locale) };
  const [badges, result] = await Promise.all([getMobileNavBadges(), getHandoff(id)]);
  if (!result.ok && result.error === "not_found") notFound();
  const threadResult = result.ok && result.item.conversationId ? await getGuestConversation(result.item.conversationId) : null;

  return (
    <MobileShell activeItem="handoffs" badges={badges} title={copy.title}>
      {result.ok ? (
        <HandoffMobileDetail
          key={id}
          organizationId={session.organization.id}
          copy={copy}
          gmCopy={dict.guestMessages}
          clockCopy={dict.worldClock}
          locale={locale}
          initialItem={result.item}
          serverNow={result.serverNow}
          initialThread={threadResult && threadResult.ok ? threadResult.thread : null}
          myName={session.user.name || null}
          readOnly={Boolean(session.supportMode)}
          canSeeAccessCodes={canSeeStaffCodes(session.capabilities)}
          taskKinds={creatableKinds(session.capabilities, { tasksEnabled: sessionHasFeature(session, "tasks") })}
          taskCategoryCopy={{ maintenance: dict.maintenance.form.categories, lostFound: dict.lostFound.categoryLabels }}
        />
      ) : (
        <p className="gm-root gm-empty">{handoffErrorText(result.error, dict.handoffs)}</p>
      )}
    </MobileShell>
  );
}
