import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { requestLiveSources } from "@/lib/live-sources";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { isStaffAppUserAgent } from "@/lib/staff-app";
import { CompanionBadges } from "./companion-badges";

/**
 * 직원 앱의 네이티브 홈 앞에 투명하게 놓이는 빈 화면(`STAFF_APP_COMPANION_PATH`, 설계 23a §7-19).
 * 이름 · 카드 안내 · 직원 통화 · 알림 실시간은 모바일 레이아웃이 그대로 맡고, 여기서는 셸이 보내던 배지 숫자만 보낸다.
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
    </>
  );
}
