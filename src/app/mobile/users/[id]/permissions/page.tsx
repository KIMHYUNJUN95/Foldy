import Link from "next/link";
import { notFound } from "next/navigation";
import { MobileShell } from "@/components/shell/mobile-shell";
import { TierPermissionTable } from "@/components/shared/tier-permission-table";
import { isOrgTier } from "@/lib/member-tier";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { loadMemberPanel, loadUserDirectory } from "@/lib/user-management-data";
import { requireMobileUserManagement } from "../../gate";
import "@/components/mobile/users/mobile-users.css";

/**
 * 단계별 권한 보기(0-J J5 ④ · 읽기 전용) — 사용자 상세의 「권한 보기 ›」 줄에서 들어온다. 폰 · 폴드는 새 화면(뒤로 = 스와이프),
 * 태블릿은 목록 오른쪽 칸 안에서 상세 → 이 화면으로 바뀐다(`split-pane.ts` 사용자 패턴이 `/permissions` 를 받는다).
 * 칸 안(`html[data-pane]`)에서는 스와이프 뒤로가 없어 위에 「‹ 사람 정보로 돌아가기」 링크를 둔다(상세로 replace — 칸 안 이동).
 * 칸 밖(폰 · 폴드 · 태블릿 단독 화면)에서는 CSS 로 숨긴다 — 뒤로 버튼 금지 규칙(스와이프 뒤로만).
 * 문 · 데이터는 상세와 같다(`requireMobileUserManagement` → `loadMemberPanel().tierView` — 회사가 끈 기능은 서버가 이미 뺐다).
 * docs/product/16-mobile-navigation.md 「J5 ④」
 */
export default async function MobileMemberPermissionsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const navBadgesPromise = getMobileNavBadges();
  const session = await requireMobileUserManagement(`/mobile/users/${id}/permissions`);
  const directory = await loadUserDirectory(session);
  const [panel, navBadges] = await Promise.all([loadMemberPanel(session, directory, id), navBadgesPromise]);
  if (!panel?.tierView || !isOrgTier(panel.member.tier)) notFound();
  const c = getDictionary(session.user.preferredLanguage).admin.users.console;
  return (
    <MobileShell activeItem="users" badges={navBadges} title={c.permTitle}>
      <div className="muw muw-d">
        <Link href={`/mobile/users/${encodeURIComponent(id)}`} replace className="muw-tpv-paneback">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="m15 18-6-6 6-6" />
          </svg>
          {c.tpvBack}
        </Link>
        <TierPermissionTable key={panel.member.membershipId} view={panel.tierView} initialTier={panel.member.tier} c={c} headingLevel={1} idPrefix="muw-tpv" />
      </div>
    </MobileShell>
  );
}
