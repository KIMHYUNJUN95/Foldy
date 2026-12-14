import { NotificationSettingsScreen } from "@/components/notification-settings/notification-settings-screen";
import "@/components/notification-settings/notification-settings.css";
import { MobileShell } from "@/components/shell/mobile-shell";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { loadNotificationSettingsView } from "@/lib/notifications/settings-view";

import { requireNotificationSettingsSession } from "./gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 알림(N4, 문서 24a) — 내 알림(누구나) + 회사 알림(`automation.manage`).
// 폰 · 폴드 = 한 줄(폴드는 가운데 640px), 태블릿 + 회사 칸 = 두 칸. 편집은 공용 BottomSheet(태블릿은 가운데 카드).
export default async function MobileNotificationSettingsPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireNotificationSettingsSession("/mobile/settings/notifications");
  const dictionary = getDictionary(session.user.preferredLanguage);
  const copy = dictionary.notificationSettings;
  const [navBadges, view] = await Promise.all([navBadgesPromise, loadNotificationSettingsView(session)]);
  // 「이 기기」 줄 — 켜기 안내(intro) 없이 한 줄만. 필요한 글만 넘긴다.
  const { pushOff, pushOn, pushTurnOn, pushTurnOff, pushDenied, pushFailed } = dictionary.mobile.notifications.w;
  const pushCopy = { pushOff, pushOn, pushTurnOn, pushTurnOff, pushDenied, pushFailed };

  return (
    <MobileShell activeItem="notification-settings" badges={navBadges} title={copy.title} wide>
      <NotificationSettingsScreen copy={copy} pushCopy={pushCopy} variant="mobile" view={view} />
    </MobileShell>
  );
}
