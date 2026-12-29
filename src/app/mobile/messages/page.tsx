import { redirect } from "next/navigation";
import { listGuestConversations } from "@/actions/guest-messages";
import { MobileInbox } from "@/components/guest-messages/mobile-messages";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SectionTabs } from "@/components/shell/section-tabs";
import { SplitList } from "@/components/shell/split-list";
import { resolveMobileSection } from "@/config/navigation";
import { INBOX_STATUS_FILTERS, parseChannelFilter, type InboxStatusFilter } from "@/lib/guest-messages/inbox-model";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { autoReplyStarted } from "@/lib/ai/auto-reply-server";
import { getDictionary } from "@/lib/i18n";
import { inboxListKey, inboxSearchSlotKey, normalizeSearchQuery } from "@/lib/guest-messages/inbox-search";
import { loadStallNotice } from "@/lib/guest-messages/channel-overview-server";
import { countPendingCandidates } from "@/lib/guest-messages/reply-candidates-server";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { InboxSearchProvider } from "@/components/guest-messages/inbox-search-provider";

export const dynamic = "force-dynamic";

/**
 * 손님 메시지(모바일) — 목록 → `/mobile/messages/[id]`. 태블릿 가로는 공용 `SplitList`(목록 | 대화 칸). docs/product/47-guest-messaging.md §5-2 · §5-4.
 * 볼 권한(`guest_messages.view`)이 없으면 홈으로. 데이터 권한은 서버 액션이 다시 거른다.
 */
export default async function MobileMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; building?: string; channel?: string; q?: string }>;
}) {
  const [state, session, params] = await Promise.all([getOnboardingState(), getCurrentAppSession(), searchParams]);
  if (state.status === "unauthenticated") redirect(`/auth/login?next=${encodeURIComponent("/mobile/messages")}`);
  if (state.status !== "ready" || !session) redirect("/onboarding");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  if (!session.capabilities.includes("guest_messages.view")) redirect("/mobile");

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const status: InboxStatusFilter = (INBOX_STATUS_FILTERS as readonly string[]).includes(params.status ?? "")
    ? (params.status as InboxStatusFilter)
    : "all";
  const building = typeof params.building === "string" && params.building.trim() ? params.building.trim().slice(0, 120) : null;
  const channel = parseChannelFilter(params.channel);

  // 「손님 메시지」 메뉴의 탭 줄(0-H 2/4) — 메시지 | 피드백. 두 탭 다 보일 때만 그린다.
  const section = resolveMobileSection("messages", session, locale);
  const title = section.title ?? dict.guestMessages.title;

  const canManage = session.capabilities.includes("guest_messages.manage");
  // 과거 답장 후보 입구 — 볼 수 있는 종류는 서버 액션 판정과 같게(문서 49 §9-6).
  const candidateKinds = [
    ...(canManage ? (["saved_reply"] as const) : []),
    ...(session.capabilities.includes("property_info.edit") ? (["guest_info"] as const) : []),
  ];
  const db = getSupabaseServiceClient();
  const [badges, list, stall, candidates, autoStarted] = await Promise.all([
    getMobileNavBadges(),
    listGuestConversations({ status, building, channel }),
    canManage ? loadStallNotice(db, session.organization.id) : Promise.resolve(null),
    candidateKinds.length > 0 ? countPendingCandidates(db, session.organization.id, candidateKinds).catch(() => null) : Promise.resolve(null),
    autoReplyStarted(db, session.organization.id),
  ]);

  return (
    <MobileShell activeItem="messages" badges={badges} title={title} split>
      <SplitList detail="messages">
        {/* 검색은 상태 탭을 보지 않는다 — 검색 자리는 건물 · 채널로만 새로 만들고, 목록만 상태 탭으로 다시 그린다(47 §5-10). */}
        <InboxSearchProvider
          key={inboxSearchSlotKey({ building, channel })}
          building={building}
          channel={channel}
          initialQuery={normalizeSearchQuery(params.q) ?? ""}
          listPath="/mobile/messages"
          organizationId={session.organization.id}
          userId={session.user.id}
        >
          <MobileInbox
            key={inboxListKey(status)}
            organizationId={session.organization.id}
            copy={dict.guestMessages}
            autoCopy={aiAutoReplyDictionary[locale].thread}
            autoStarted={autoStarted}
            locale={locale}
            data={list.ok ? list : null}
            status={status}
            building={building}
            channel={channel}
            stall={stall}
            candidates={candidates}
            title={title}
            sectionTabs={
              section.tabs.length > 1 ? <SectionTabs ariaLabel={title} currentId="messages" tabs={section.tabs} /> : undefined
            }
          />
        </InboxSearchProvider>
      </SplitList>
    </MobileShell>
  );
}
