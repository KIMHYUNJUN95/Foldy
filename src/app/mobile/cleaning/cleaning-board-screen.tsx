import { CleaningBoardView } from "@/components/mobile/cleaning-board/cleaning-board-view";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { MobileShell } from "@/components/shell/mobile-shell";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { CLEANING_BOARD_LIVE_KINDS, loadCleaningBoardToday } from "@/lib/cleaning-board-load";
import { getMobileNavBadges } from "@/lib/nav-badges";
import type { AppSession } from "@/lib/session";

/**
 * 모바일 청소 현황판(배정 담당 · `cleaning.assign`, 2026-10-28 · 시안 2riUcpk…). 시작 버튼 없이 보기 · 배정만.
 * 데이터는 PC 배정 하루 보기(`loadDayBoard`) + 오늘 청소 기록(시작 · 끝난 시각). 폰 · 폴드 · 태블릿은 화면(`CleaningBoardView`)이 나눈다.
 * 읽기 조립은 `loadCleaningBoardToday`(`src/lib/cleaning-board-load.ts`) — 앱 API 와 같은 함수다(23a §7-27).
 * docs/product/07-cleaning-workflow.md 「모바일 청소 현황판」
 */
export async function CleaningBoardScreen({ session }: { session: AppSession }) {
  const navBadgesPromise = getMobileNavBadges();
  const locale = session.user.preferredLanguage;
  const copy = getCleaningAssignCopy(locale);
  const { today, rows, summary, people } = await loadCleaningBoardToday(session);
  const navBadges = await navBadgesPromise;

  return (
    <MobileShell activeItem="cleaning" badges={navBadges} title={copy.boardTitle} wide>
      <Beds24LiveRefresh kinds={CLEANING_BOARD_LIVE_KINDS} organizationId={session.organization.id} />
      <CleaningBoardView copy={copy} date={today} locale={locale} people={people} rows={rows} summary={summary} />
    </MobileShell>
  );
}
