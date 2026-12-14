import { cookies } from "next/headers";

import { PlatformNoticeBannerList } from "@/components/shared/platform-notice-banner";
import { SupportAccessHomeBand } from "@/components/support-access/support-access-home-band";
import { getDictionary, type Locale } from "@/lib/i18n";
import { PLATFORM_NOTICE_DISMISS_COOKIE, parseDismissCookieValue } from "@/lib/platform-notice-dismiss";
import { platformNoticeDismissKey, type PlatformNoticeBanner } from "@/lib/platform-notices";
import { getActivePlatformNotices } from "@/lib/platform-notices-server";
import type { AppSession } from "@/lib/session";
import { canManageSupportAccess, type SupportAccessItem } from "@/lib/support-access";
import { loadSupportAccessView } from "@/lib/support-access-server";

export type HomeBands = { notices: PlatformNoticeBanner[]; supportPending: SupportAccessItem[] };

/** 홈 띠 자료를 미리 시작해 둔다 — 페이지 위쪽에서 await 없이 부르고 아래 `HomeNoticeBands` 에 약속(promise)을 넘긴다(다른 읽기와 병렬). */
export async function loadHomeBands(session: AppSession): Promise<HomeBands> {
  const [notices, support] = await Promise.all([
    getActivePlatformNotices(session.user.preferredLanguage).catch(() => []),
    canManageSupportAccess(session) ? loadSupportAccessView(session) : Promise.resolve(null),
  ]);
  return { notices, supportPending: support?.ok ? support.view.pending : [] };
}

/**
 * 서버 자리 — 홈 위 띠(Foldy 안내 + 지원 접근 요청). **Suspense 로 감싸지 않는다**: 첫 그림에 자리가 있어야 뒤늦게 나타나 화면이 밀리지 않는다
 * (0-G G5 결정 1). 닫은 안내는 쿠키로 서버가 먼저 거른다.
 */
export async function HomeNoticeBands({ bands, locale, supportHref }: { bands: Promise<HomeBands>; locale: Locale; supportHref: string }) {
  const [{ notices, supportPending }, jar] = await Promise.all([bands, cookies()]);
  const dismissed = parseDismissCookieValue(jar.get(PLATFORM_NOTICE_DISMISS_COOKIE)?.value);
  const shown = notices.filter((n) => !dismissed.has(platformNoticeDismissKey(n.id, n.updatedAt)));
  const hiddenKeys = notices.filter((n) => !shown.includes(n)).map((n) => platformNoticeDismissKey(n.id, n.updatedAt));
  const dictionary = getDictionary(locale);
  if (shown.length === 0 && supportPending.length === 0) return null;
  return (
    <>
      {supportPending.length > 0 ? <SupportAccessHomeBand copy={dictionary.supportAccess} href={supportHref} pending={supportPending} /> : null}
      {shown.length > 0 ? <PlatformNoticeBannerList copy={dictionary.platformNotice} notices={shown} hiddenKeys={hiddenKeys} /> : null}
    </>
  );
}
