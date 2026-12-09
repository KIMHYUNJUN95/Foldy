import { PlatformNoticeBannerList } from "@/components/shared/platform-notice-banner";
import { getDictionary, type Locale } from "@/lib/i18n";
import { getActivePlatformNotices } from "@/lib/platform-notices-server";

/** 서버 자리 — 지금 기간 안 Foldy 안내를 읽어 띠로 그린다(없으면 아무것도 안 그림). `<Suspense fallback={null}>` 안에서 쓴다. */
export async function PlatformNoticeSlot({ locale }: { locale: Locale }) {
  const notices = await getActivePlatformNotices(locale);
  if (notices.length === 0) return null;
  return <PlatformNoticeBannerList copy={getDictionary(locale).platformNotice} notices={notices} />;
}
