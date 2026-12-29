import { inboxAutoCloseCopy } from "@/components/handoffs/inbox-auto-close-copy";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getGuestMessageBackfillStatus } from "@/actions/guest-messages-backfill";
import { sessionHasFeature } from "@/config/features";
import { getGuestConversation, listGuestConversations } from "@/actions/guest-messages";
import { AutoMessagesManager } from "@/components/admin/messages/auto-messages-manager";
import { MessagesConsole } from "@/components/admin/messages/messages-console";
import { MessagesSettings } from "@/components/admin/messages/messages-settings";
import { SavedRepliesManager } from "@/components/admin/messages/saved-replies-manager";
import { AdminReplyCandidates, ReplyCandidatesEntryBand } from "@/components/guest-messages/reply-candidates";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { navTerms } from "@/lib/navigation-terms";
import { resolveAdminSectionTabs } from "@/config/navigation";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { loadChannelOverview, loadStallNotice } from "@/lib/guest-messages/channel-overview-server";
import { inboxListKey, inboxSearchSlotKey, normalizeSearchQuery } from "@/lib/guest-messages/inbox-search";
import { INBOX_STATUS_FILTERS, UUID_RE, parseChannelFilter, type InboxStatusFilter } from "@/lib/guest-messages/inbox-model";
import { loadAutoPreviewBookings, loadAutoRuleSummaries, loadUpcomingAutoRuns } from "@/lib/guest-messages/auto-rules-server";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { creatableKinds } from "@/lib/guest-messages/task-link-model";
import { countPendingCandidates } from "@/lib/guest-messages/reply-candidates-server";
import { loadSavedReplies } from "@/lib/guest-messages/saved-replies-server";
import { loadResolvedSavedReply } from "@/lib/guest-messages/task-link-server";
import { localizeBuildingName } from "@/lib/room-label-normalization";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { autoReplyStarted } from "@/lib/ai/auto-reply-server";
import { getDictionary } from "@/lib/i18n";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { canSeeStaffCodes } from "@/lib/guest-messages/access-codes";
import { InboxSearchProvider } from "@/components/guest-messages/inbox-search-provider";
import "@/components/guest-messages/guest-messages.css";
import { getSessionBuildingCatalog, getSessionBuildingNames } from "@/lib/buildings/catalog";

export const dynamic = "force-dynamic";
// 설정 탭 「과거 메시지 가져오기」 — 서버 액션의 `after()` 실행이 이 페이지 함수 시간 안에서 돈다(47 §4-0-2, 시간 예산 240초).
export const maxDuration = 300;

type Tab = "conversations" | "auto" | "replies" | "settings";

/**
 * 손님 메시지함(PC) — 탭: 대화 · 정해 둔 문구 · 설정(관리 권한만, 시안 R2Main · R2Settings). docs/product/47-guest-messaging.md §5-1 · §6
 * 탭 순서: 대화 · 자동 안내(5단계) · 정해 둔 문구 · 설정. 관리 권한이 없으면 탭 줄 없이 대화만.
 * 읽기 · 쓰기 권한은 서버 액션 · 액션 안 게이트가 다시 거른다 — 여기서는 볼 권한 없으면 「권한 없음」만.
 */
export default async function AdminMessagesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; building?: string; channel?: string; c?: string; tab?: string; q?: string; cand?: string; r?: string }>;
}) {
  const [session, params] = await Promise.all([requireAdminPageSession({ nextPath: "/admin/messages" }), searchParams]);
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const copy = dict.guestMessages;
  // 메뉴 합치기(0-H 4/4) — 「손님 메시지」 줄 안 메시지 탭. 피드백 탭은 전원이라 볼 권한이 있으면 늘 탭 줄이 있다.
  const title = navTerms.admin.messages[locale];
  const sectionTabs = resolveAdminSectionTabs("messages", session, locale);

  // 메시지 권한이 없으면 이 줄은 「게스트 피드백」(관리자 전원) — 주소로 들어와도 「권한 없음」 대신 피드백 화면으로.
  if (!session.capabilities.includes("guest_messages.view")) redirect("/admin/complaints");

  const canManage = session.capabilities.includes("guest_messages.manage");
  const canEditInfo = session.capabilities.includes("property_info.edit");
  // 건물 손님용 칸만 고칠 수 있는 사람(관리 권한 없음)도 「건물 정보 후보」(`?tab=replies&cand=info`)는 연다 — 49 §9-6.
  // 정해 둔 문구 목록 · 다른 탭은 그대로 관리 권한만.
  const infoOnly = !canManage && canEditInfo && params.tab === "replies" && params.cand === "info";
  const tab: Tab =
    canManage && (params.tab === "auto" || params.tab === "replies" || params.tab === "settings")
      ? params.tab
      : infoOnly
        ? "replies"
        : "conversations";
  const tabs: Array<{ id: Tab; href: string; label: string }> = canManage
    ? [
        { id: "conversations", href: "/admin/messages", label: copy.tabConversations },
        { id: "auto", href: "/admin/messages?tab=auto", label: copy.tabAutoMessages },
        { id: "replies", href: "/admin/messages?tab=replies", label: copy.tabSavedReplies },
        { id: "settings", href: "/admin/messages?tab=settings", label: copy.tabSettings },
      ]
    : [];
  const db = getSupabaseServiceClient();
  const organizationId = session.organization.id;

  let content: React.ReactNode;
  if (tab === "auto") {
    const logFail = (what: string) => (error: unknown) => {
      console.error(`[guest-messages] auto ${what} read failed`, error instanceof Error ? error.message : "unknown");
      return null;
    };
    const [rules, upcoming, previewBookings, sendEnabled] = await Promise.all([
      loadAutoRuleSummaries(db, organizationId).catch(logFail("rules")),
      loadUpcomingAutoRuns(db, organizationId).catch(logFail("upcoming")),
      loadAutoPreviewBookings(db, organizationId).catch(logFail("preview bookings")),
      isGuestMessageSendEnabledForOrg(db, organizationId),
    ]);
    // 대상 건물 고르기 — 이 회사 카탈로그의 활성 건물(0-D ②). 빈 회사면 빈 목록(「모든 건물」만).
    const buildings = (await getSessionBuildingCatalog(session)).list.map((building) => ({
      key: building.key,
      label: localizeBuildingName(building.canonicalName, buildingNames),
    }));
    content = (
      <div className="gm-tabpage">
        <AutoMessagesManager
          organizationId={organizationId}
          copy={copy}
          locale={locale}
          rules={rules}
          upcoming={upcoming}
          previewBookings={previewBookings ?? []}
          buildings={buildings}
          sendEnabled={sendEnabled}
        />
      </div>
    );
  } else if (tab === "settings") {
    const [overview, backfill] = await Promise.all([
      loadChannelOverview(db, organizationId).catch((error) => {
        console.error("[guest-messages] overview read failed", error instanceof Error ? error.message : "unknown");
        return null;
      }),
      getGuestMessageBackfillStatus(),
    ]);
    content = (
      <div className="gm-tabpage">
        <MessagesSettings copy={copy} locale={locale} overview={overview} backfill={backfill.ok ? backfill.status : null} />
      </div>
    );
  } else if (tab === "replies") {
    // 과거 답장 후보 — 볼 수 있는 종류는 서버 액션 판정과 같게(정해 둔 문구 관리 · 건물 손님용 칸 고치기).
    const candidateKinds = [
      ...(session.capabilities.includes("guest_messages.manage") ? (["saved_reply"] as const) : []),
      ...(session.capabilities.includes("property_info.edit") ? (["guest_info"] as const) : []),
    ];
    const candView = params.cand === "phrase" || params.cand === "info" ? params.cand : null;
    const [replies, resolved, candCounts] = await Promise.all([
      loadSavedReplies(db, organizationId).catch((error) => {
        console.error("[guest-messages] saved replies read failed", error instanceof Error ? error.message : "unknown");
        return null;
      }),
      candView ? Promise.resolve(null) : loadResolvedSavedReply(db, organizationId).catch(() => null),
      candView ? Promise.resolve({ replies: 0, info: 0 }) : countPendingCandidates(db, organizationId, candidateKinds).catch(() => ({ replies: 0, info: 0 })),
    ]);
    if (candView) {
      const similarTitles: Record<string, string> = {};
      for (const reply of replies ?? []) similarTitles[reply.id] = reply.title;
      content = (
        <div className="gm-tabpage">
          <AdminReplyCandidates copy={copy} locale={locale} view={candView} similarTitles={similarTitles} />
        </div>
      );
    } else {
      const openId = typeof params.r === "string" && UUID_RE.test(params.r) ? params.r : null;
      content = (
        <div className="gm-tabpage">
          <SavedRepliesManager
            copy={copy}
            locale={locale}
            replies={replies}
            resolvedId={resolved?.id ?? null}
            openId={openId}
            entry={<ReplyCandidatesEntryBand key="cand-entry" copy={copy} replies={candCounts.replies} info={candCounts.info} />}
          />
        </div>
      );
    }
  } else {
    const status: InboxStatusFilter = (INBOX_STATUS_FILTERS as readonly string[]).includes(params.status ?? "")
      ? (params.status as InboxStatusFilter)
      : "all";
    const building = typeof params.building === "string" && params.building.trim() ? params.building.trim().slice(0, 120) : null;
    const channel = parseChannelFilter(params.channel);
    const requested = typeof params.c === "string" && UUID_RE.test(params.c) ? params.c : null;

    // 고른 대화가 주소에 있으면 목록과 같이 읽는다(기다림 줄이기). 없으면 목록 첫 줄을 이어서 읽는다.
    // 관리 권한 없이 건물 칸만 고치는 사람 — 「정해 둔 문구」 탭이 없으니 첫 화면 위에 건물 정보 후보 입구를 둔다(49 §9-6).
    const [list, requestedThread, stall, infoCounts, autoStarted] = await Promise.all([
      listGuestConversations({ status, building, channel }),
      requested ? getGuestConversation(requested) : Promise.resolve(null),
      canManage ? loadStallNotice(db, organizationId) : Promise.resolve(null),
      !canManage && canEditInfo
        ? countPendingCandidates(db, organizationId, ["guest_info"]).catch(() => ({ replies: 0, info: 0 }))
        : Promise.resolve(null),
      autoReplyStarted(db, organizationId),
    ]);
    const data = list.ok ? list : null;
    const selectedId = requested ?? data?.rows[0]?.id ?? null;
    const threadResult = requested ? requestedThread : selectedId ? await getGuestConversation(selectedId) : null;
    const initialThread = threadResult && threadResult.ok ? threadResult.thread : null;
    // 검색은 상태 탭을 보지 않는다 — 검색 자리는 건물 · 채널로만 새로 만들고, 목록만 상태 탭으로 다시 그린다(47 §5-10).
    const console_ = (
      <InboxSearchProvider
        key={inboxSearchSlotKey({ building, channel })}
        building={building}
        channel={channel}
        initialQuery={normalizeSearchQuery(params.q) ?? ""}
        listPath="/admin/messages"
        organizationId={organizationId}
        userId={session.user.id}
      >
        <MessagesConsole
          key={inboxListKey(status)}
          organizationId={organizationId}
          copy={copy}
          autoCopy={aiAutoReplyDictionary[locale].thread}
          autoStarted={autoStarted}
          clockCopy={dict.worldClock}
          shared={dict.admin.shared}
          locale={locale}
          data={data}
          status={status}
          building={building}
          channel={channel}
          selectedId={selectedId}
          initialThread={initialThread}
          canReply={session.capabilities.includes("guest_messages.reply")}
          canManage={canManage}
          canSeeAccessCodes={canSeeStaffCodes(session.capabilities)}
          stall={stall}
          taskKinds={creatableKinds(session.capabilities, { tasksEnabled: sessionHasFeature(session, "tasks") })}
          taskCategoryCopy={{ maintenance: dict.maintenance.form.categories, lostFound: dict.lostFound.categoryLabels }}
          handoffCopy={session.capabilities.includes("guest_messages.reply") ? inboxAutoCloseCopy(dict.handoffs) : null}
        />
      </InboxSearchProvider>
    );
    content =
      infoCounts && infoCounts.info > 0 ? (
        <>
          <div className="gm-page__entry">
            <ReplyCandidatesEntryBand copy={copy} replies={0} info={infoCounts.info} />
          </div>
          {console_}
        </>
      ) : (
        console_
      );
  }

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        {/* 3단 전체 높이 화면이라 탭 줄도 이 기둥 안 맨 위 한 줄(flex: none) — 아래 대화 · 자동 안내 탭 줄 위. */}
        {sectionTabs.length > 1 ? (
          <div className="gm-sectabs">
            <AdminSectionTabs ariaLabel={title} currentId="messages" tabs={sectionTabs} />
          </div>
        ) : null}
        {tabs.length > 1 ? (
          <nav className="gm-tabs" aria-label={copy.tabsLabel}>
            {tabs.map((item) => (
              <Link key={item.id} href={item.href} className="gm-tab" aria-current={item.id === tab ? "page" : undefined}>
                {item.label}
              </Link>
            ))}
          </nav>
        ) : null}
        {content}
      </div>
    </AdminShell>
  );
}
