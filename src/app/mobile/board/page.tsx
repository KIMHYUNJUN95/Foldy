import { redirect } from "next/navigation";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getOnboardingState } from "@/lib/onboarding";
import { getBoardFeed, getBoardTags } from "@/lib/board-queries";
import { countPendingBoardReports } from "@/lib/board-moderation";
import { getDictionary } from "@/lib/i18n";
import { resolveMobileSection } from "@/config/navigation";
import { SectionTabs } from "@/components/shell/section-tabs";
import { BoardFeedClient } from "./board-feed-client";

const PAGE_SIZE = 15;

type PageProps = {
  searchParams: Promise<{ category?: string }>;
};

export default async function MobileBoardPage({ searchParams }: PageProps) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, params] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
    searchParams,
  ]);

  if (state.status === "unauthenticated") {
    redirect("/auth/login?next=/mobile/board");
  }

  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }

  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }

  const category = params.category?.trim() || null;

  const [feed, tags, navBadges, pendingReportCount] = await Promise.all([
    getBoardFeed({ session, category, limit: PAGE_SIZE }),
    getBoardTags(session),
    navBadgesPromise,
    countPendingBoardReports(session),
  ]);

  const locale = session.user.preferredLanguage;
  const copy = getDictionary(locale).board;
  // 메뉴 합치기(0-H) — 「공지 · 게시판」 메뉴의 게시판 탭. 보이는 탭이 하나뿐이면 탭 줄 없이 「게시판」.
  const section = resolveMobileSection("announcements", session, locale);
  const title = section.title ?? copy.title;

  return (
    <MobileShell activeItem="announcements" title={title} badges={navBadges} split>
      <SplitList detail="board">
        <BoardFeedClient
          key={category ?? "__all__"}
          locale={locale}
          copy={copy}
          title={title}
          sectionTabs={<SectionTabs ariaLabel={title} currentId="board" tabs={section.tabs} />}
          initialPosts={feed.posts}
          initialCursor={feed.nextCursor}
          loadFailed={feed.loadFailed}
          tags={tags}
          selectedCategory={category}
          pendingReportCount={pendingReportCount}
        />
      </SplitList>
    </MobileShell>
  );
}
