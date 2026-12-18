import { NotificationSettingsScreen } from "@/components/notification-settings/notification-settings-screen";
import "@/components/notification-settings/notification-settings.css";
import { MobileShell } from "@/components/shell/mobile-shell";
import { notificationSettingsCopy } from "@/lib/notifications/terms";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { readNativeNotificationSettingsForSession } from "@/lib/notifications/native-settings-core";
import { loadNotificationSettingsView } from "@/lib/notifications/settings-view";

import { requireNotificationSettingsSession } from "./gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 알림(N4, 문서 24a) — 내 알림(누구나) + 회사 알림(`automation.manage`).
// B1(문서 24b): 상태 카드 · 잠깐 끄기 · 「자세히」(소리 · 미리보기 · 내 기기) · 회사 알림 줄(맨 아래). 폰 · 폴드 = 다음 화면(`?sub=`), 태블릿 = 오른쪽 칸.
export default async function MobileNotificationSettingsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireNotificationSettingsSession("/mobile/settings/notifications");
  const dictionary = getDictionary(session.user.preferredLanguage);
  const copy = notificationSettingsCopy(dictionary, session.user.preferredLanguage);
  const [navBadges, view, native] = await Promise.all([
    navBadgesPromise,
    loadNotificationSettingsView(session),
    readNativeNotificationSettingsForSession(session),
  ]);
  // B1 칸(잠깐 끄기 · 소리 · 미리보기)을 못 읽으면 기본값을 지어내지 않고 오류 화면으로 — 틀린 값을 보여 주고 저장하게 두지 않는다.
  if (!native.ok) throw new Error(`notification native settings: ${native.errorKey}`);

  return (
    <MobileShell activeItem="notification-settings" badges={navBadges} title={copy.title} wide>
      <NotificationSettingsScreen copy={copy} locale={session.user.preferredLanguage} native={native.settings} variant="mobile" view={view} />
    </MobileShell>
  );
}
