import { MobileShell } from "@/components/shell/mobile-shell";
import { SupportAccessScreen } from "@/components/support-access/support-access-screen";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { loadSupportAccessView } from "@/lib/support-access-server";

import { requireSupportAccessSession } from "../gate";

export const dynamic = "force-dynamic";

// 모바일 설정 › 연결 › Foldy 지원 접근(0-G G5, 17e §6-4) — 어드민 단계만. 태블릿은 연결 목록(SplitList) 오른쪽 칸에 열린다.
// 지원 보기(운영자 읽기 세션)는 미들웨어가 `/mobile/settings/integrations/**` 를 막으므로 이 화면도 운영자에게 안 열린다(의도).
export default async function MobileSupportAccessPage() {
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireSupportAccessSession("/mobile/settings/integrations/support-access");
  const dictionary = getDictionary(session.user.preferredLanguage);
  const copy = dictionary.supportAccess;
  const [navBadges, loaded] = await Promise.all([navBadgesPromise, loadSupportAccessView(session)]);

  return (
    <MobileShell activeItem="integrations" badges={navBadges} title={copy.title} wide>
      {loaded.ok ? (
        <SupportAccessScreen copy={copy} language={session.user.preferredLanguage} variant="mobile" view={loaded.view} />
      ) : (
        <p className="m-4 text-center text-[13px] text-[#6b6878]" role="alert">
          {loaded.reason === "forbidden" ? dictionary.admin.settings.errors.forbidden : copy.loadFailed}
        </p>
      )}
    </MobileShell>
  );
}
