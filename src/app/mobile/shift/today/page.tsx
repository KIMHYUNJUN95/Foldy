import { navTerms } from "@/lib/navigation-terms";
import { redirect } from "next/navigation";
import { Beds24LiveRefresh } from "@/components/shared/beds24-live-refresh";
import { MobileShell } from "@/components/shell/mobile-shell";
import { TodayRoomsView } from "@/components/mobile/shift/today-rooms-view";
import { getCleaningAssignCopy } from "@/lib/cleaning-assign-i18n";
import { canUseMyRooms, loadMyRoomsToday } from "@/lib/cleaning-my-rooms";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";

/** 배정 · 신청이 바뀌면 새로고침 없이 다시 읽는다(PC ↔ 모바일 실시간, `src/lib/cleaning-assign/live.ts`). */
const LIVE_KINDS = ["cleaning_assign"] as const;

/**
 * 오늘 내 방(모바일 · 알바) — 배정된 방만 순서대로, 누르면 지금 청소 시작(타이머)으로. 「어젯밤 바뀜」 · 오늘 같이 일하는 사람 · 내일 상태.
 * 폰 · 폴드 · 태블릿(태블릿 가로는 오른쪽에 고른 방 칸). docs/product/37-cleaning-shift-assignment.md 「4-3」
 */
export default async function MobileShiftTodayPage() {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session] = await Promise.all([getOnboardingState(), getCurrentAppSession()]);
  if (state.status === "unauthenticated") redirect("/auth/login?next=/mobile/shift/today");
  if (state.status !== "ready" || !session) redirect("/onboarding");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  if (!canUseMyRooms(session)) redirect("/mobile");

  const locale = session.user.preferredLanguage;
  const copy = { ...getCleaningAssignCopy(locale), todayTitle: navTerms.mobile.myRooms[locale] };
  // 읽기 조립은 `cleaning-my-rooms` 한 곳 — 직원 앱 API(`/api/app/v1/cleaning/my-rooms`)와 같은 함수(planning/23a §7-25).
  const { data, stale } = await loadMyRoomsToday(session, locale, { withDoorCodes: true });
  const navBadges = await navBadgesPromise;

  return (
    <MobileShell activeItem="my-rooms" badges={navBadges} title={copy.todayTitle} wide>
      <Beds24LiveRefresh kinds={LIVE_KINDS} organizationId={session.organization.id} />
      <TodayRoomsView copy={copy} locale={locale} data={data} stale={stale} />
    </MobileShell>
  );
}
