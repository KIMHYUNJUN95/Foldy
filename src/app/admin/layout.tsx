import type { Metadata } from "next";
import { AdminEntry } from "@/components/admin/admin-entry";
import { AdminNavBadgesProvider } from "@/components/admin/admin-nav-badges";
import { Beds24CreditProvider } from "@/components/admin/beds24-credit-gauge";
import { canViewBeds24Credit } from "@/lib/beds24/credit-access";
import { getBeds24CreditSnapshot } from "@/lib/beds24/credit-usage-read";
import { StaffCallHost } from "@/components/checkin-call/staff-call-host";
import { BuildingNamesProvider } from "@/components/shared/building-names";
import { getSessionBuildingCatalog, toClientBuildingCatalog } from "@/lib/buildings/catalog";
import { mergeAdminSectionBadges } from "@/config/navigation";
import { getDictionary } from "@/lib/i18n";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { countAwaitingConversations } from "@/lib/guest-messages/inbox-server";
import { countPendingIdDocumentPeople } from "@/lib/staff-documents/server";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { countPendingKbCandidates, countUnclaimedHandoffs } from "@/lib/nav-badges";

// 관리자 콘솔은 모바일 앱과 완전히 분리된, 독립적으로 설치 가능한 PWA 다. Next.js 메타데이터는
// 세그먼트별로 병합되므로 여기서 `manifest` 를 덮어쓰면 모든 /admin/* 경로가 루트 모바일 매니페스트 대신
// 데스크톱용 매니페스트(standalone 창, 방향 잠금 해제,
// /admin scope + start_url)를 내보낸다. 그래서 /admin 페이지에서 설치하면
// "Foldy Admin" 앱(id "/admin")이 별도로 등록되고,
// 모바일 "Foldy" 앱(id "/")과 구분된다. 공용 서비스 워커(scope "/")는 둘 다 처리한다.
// 참고: docs/product/05-admin-web-ia.md → "Installable Admin PWA".
export const metadata: Metadata = {
  manifest: "/manifest-admin.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Foldy Admin",
  },
};

/** 렌더 밖에서 읽는 지금 시각 — 크레딧 게이지 카운트다운의 첫 그림용. */
function nowMs() {
  return Date.now();
}

// 진입 모션은 레이아웃에, 내용보다 앞(스크립트가 콘솔 HTML 보다 먼저 돈다) — 어느 관리자 화면에서 새로고침 · 다시 접속해도 나오고, 콘솔 안 이동 땐 레이아웃이 그대로라 다시 안 나온다.
export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const session = await getCurrentAppSession();
  // 회사 건물 카탈로그(0-D ②) — 화면이 `useBuildingName()` 등으로 이름 · 순서 · 지도를 읽는다. 빈 회사면 빈 목록.
  const buildingCatalog = toClientBuildingCatalog(await getSessionBuildingCatalog(session));
  const dictionary = getDictionary(session?.user.preferredLanguage ?? "ko");
  const creditEnabled = canViewBeds24Credit(session);
  // 숫자들은 서로 기다리지 않게 같이 센다.
  const [pendingIdDocs, awaitingMessages, creditSnapshot, unclaimedHandoffs, pendingKb] = await Promise.all([
    // 사용자 메뉴 숫자 = 신분 서류 확인 대기 — 서류를 볼 권한이 있는 사람에게만 계산한다.
    session && session.capabilities.includes("staff_documents.view")
      ? countPendingIdDocumentPeople(session.organization.id)
      : Promise.resolve(0),
    // 손님 메시지 메뉴 숫자 = 답장 기다림 — 보기 권한이 있는 사람에게만(RLS 가 다시 본다). docs/product/47 §5-1
    session && session.capabilities.includes("guest_messages.view")
      ? getSessionSupabaseClient(session).then((client) => countAwaitingConversations(client, session.organization.id))
      : Promise.resolve(0),
    // 상단 줄 Beds24 크레딧 게이지 첫 값 — 판매 캘린더 권한이 있는 사람만. 우리 DB 한 줄 조회(Beds24 를 부르지 않는다).
    // 읽기가 실패해도 콘솔 전체가 죽지 않게 「모름」으로.
    session && creditEnabled ? getBeds24CreditSnapshot(session.organization.id).catch(() => null) : Promise.resolve(null),
    // 「넘긴 일」 메뉴 숫자 = 안 맡은 일(51a §9).
    session ? getSessionSupabaseClient(session).then((client) => countUnclaimedHandoffs(client, session)).catch(() => 0) : Promise.resolve(0),
    // 「AI 답장」 탭 숫자 = 지식베이스 승인 대기(51a §10). 메뉴 줄 숫자에는 더하지 않는다(`excludeFromBadge`).
    session ? getSessionSupabaseClient(session).then((client) => countPendingKbCandidates(client, session)).catch(() => 0) : Promise.resolve(0),
  ]);
  const navBadges: Record<string, number> = {};
  if (pendingIdDocs > 0) navBadges.users = pendingIdDocs;
  if (awaitingMessages > 0) navBadges.messages = awaitingMessages;
  if (unclaimedHandoffs > 0) navBadges.handoffs = unclaimedHandoffs;
  if (pendingKb > 0) navBadges["ai-replies"] = pendingKb;
  // 고객 응대 메뉴는 개별 탭으로 분리되어 피드백 건수를 메시지에 합산하지 않는다.
  const badges = { ...mergeAdminSectionBadges(navBadges, session), messages: navBadges.messages };
  return (
    <>
      <AdminEntry />
      {/* 건물 이름을 보는 사람 언어로(2026-10-23) — 모바일과 같은 공급자. 데이터는 한국어 정규 명칭이라 그릴 때 `useBuildingName()` 으로 바꾼다. */}
      {/* 합친 메뉴(0-H) 줄 숫자 = 이 사람에게 보이는 탭 숫자 합. */}
      <AdminNavBadgesProvider badges={badges}>
        <Beds24CreditProvider enabled={creditEnabled} initial={creditSnapshot} serverNow={nowMs()}>
          <BuildingNamesProvider catalog={buildingCatalog} locale={session?.user.preferredLanguage ?? "ko"}>
            {children}
            {/* 직원 통화 받기(docs/product/46 §6) — 레이아웃에 붙여 화면을 옮겨도 통화가 이어진다. */}
            {session && hasOrganizationContext(session) && session.capabilities.includes("checkin.call") ? (
              <StaffCallHost userId={session.user.id} organizationId={session.organization.id} surface="admin" copy={dictionary.checkinCall} />
            ) : null}
          </BuildingNamesProvider>
        </Beds24CreditProvider>
      </AdminNavBadgesProvider>
    </>
  );
}
