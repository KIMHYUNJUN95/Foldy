import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { YuraFloatCompanion } from "@/components/ai/yura-float-companion";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { getHomePopupAnnouncements } from "@/lib/announcements";
import { getDictionary } from "@/lib/i18n";
import { requestLiveSources } from "@/lib/live-sources";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getCurrentAppSession, hasOrganizationContext, type AppSession } from "@/lib/session";
import { isStaffAppUserAgent } from "@/lib/staff-app";
import { CompanionBadges } from "./companion-badges";
import { CompanionPopup } from "./companion-popup";

/**
 * 직원 앱의 네이티브 홈 앞에 투명하게 놓이는 빈 화면(`STAFF_APP_COMPANION_PATH`, 설계 23a §7-19).
 * 이름 · 카드 안내 · 직원 통화 · 알림 실시간은 모바일 레이아웃이 그대로 맡고, 여기서는 셸이 보내던 배지 숫자와 웹 홈이 띄우던
 * 팝업 공지, 그리고 네이티브 화면 위 유라의 판(§7-29)을 맡는다(공지 사진은 웹 로그인 쿠키로만 열려 네이티브가 그리지 못한다).
 * `Suspense` 를 안에 둔 까닭: 밖에서 기다리면 `/mobile/loading.tsx` 의 흰 셸 자리가 대신 그려져 뒤의 네이티브 홈을 가린다.
 */
export default function AppCompanionPage() {
  return (
    <>
      <style>{"html, body { background: transparent !important; }"}</style>
      <Suspense fallback={null}>
        <CompanionContent />
      </Suspense>
    </>
  );
}

async function CompanionContent() {
  const [requestHeaders, session, badges] = await Promise.all([headers(), getCurrentAppSession(), getMobileNavBadges()]);
  // 브라우저로 열면 빈 화면이라 홈으로 보낸다(권한 판정이 아니다).
  if (!isStaffAppUserAgent(requestHeaders.get("user-agent"))) redirect("/mobile");
  if (!session) redirect("/onboarding?next=/mobile");
  if (!hasOrganizationContext(session)) redirect("/mobile/unavailable");
  return (
    <>
      {/* 웹 홈과 같은 신호 — 주문 · 수리 · 분실물이 바뀌면 배지를 다시 센다(알림은 레이아웃이 맡는다). */}
      <LiveRefresh sources={requestLiveSources(session.organization.id)} />
      <CompanionBadges badges={badges} />
      {/* 네이티브 화면 위의 유라(§7-29) — 그려도 되는지를 앱에 알리고, 누르면 웹과 같은 유라 판을 연다. 여기서 유라를 그리지는 않는다. */}
      <YuraFloatCompanion
        userId={session.user.id}
        organizationId={session.organization.id}
        copy={getDictionary(session.user.preferredLanguage).guestMessages}
        canView={session.capabilities.includes("guest_messages.view")}
      />
      {/* 배지 신호를 늦추지 않게 따로 기다린다. */}
      <Suspense fallback={null}>
        <PopupAnnouncements session={session} />
      </Suspense>
    </>
  );
}

/** 웹 홈의 `HomeAnnouncementPopup` 과 같은 읽기 · 같은 부품이라 7일 숨김 · 읽음 · 「1 / 2」 규칙이 갈라지지 않는다. 빈 목록도 건넨다 — 「새로 읽었다」는 뜻이다. */
async function PopupAnnouncements({ session }: { session: AppSession }) {
  const announcements = await getHomePopupAnnouncements(session);
  return <CompanionPopup announcements={announcements} locale={session.user.preferredLanguage} userId={session.user.id} />;
}
