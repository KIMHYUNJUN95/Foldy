import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { servicePauseScreenCopy } from "@/components/service-pause/copy";
import { ServicePausePageClient } from "@/components/service-pause/service-pause-page-client";
import { getDictionary } from "@/lib/i18n";
import { resolveRequestLocale } from "@/lib/request-locale";
import { getCurrentAppSession } from "@/lib/session";
import { getServicePauseState } from "@/lib/service-pause/state";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * 서비스 점검 화면(docs/product/58) — 미들웨어가 막힌 화면 요청을 이 주소로 rewrite 한다(주소창은 그대로 · 200 · no-store). multipart 문서 이동 POST 만 303 으로 이 주소에 온다.
 * 점검이 아닌데 직접 열면 홈으로.
 */
export default async function ServicePausePage() {
  const state = await getServicePauseState();
  if (!state.active) redirect("/");
  const session = await getCurrentAppSession();
  const locale = await resolveRequestLocale(session);
  return (
    <ServicePausePageClient copy={servicePauseScreenCopy(getDictionary(locale).servicePause)} initial={state} locale={locale} signedIn={session !== null} />
  );
}
