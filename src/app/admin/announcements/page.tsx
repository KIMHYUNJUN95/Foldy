import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { AnnouncementsConsole } from "@/components/admin/announcements/announcements-console";
import { adminSectionTitle, resolveAdminSectionTabs } from "@/config/navigation";
import { getAdminAnnouncements } from "@/lib/admin-announcements";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { hasOrganizationContext } from "@/lib/session";

// 공지 관리 콘솔 — 게시 중/초안/보관 탭 + 한 줄 요약 + 목록 + 우측 상세 패널(읽음 명단) + 작성 화면(화이트 리디자인 2026-10-15).
// 모바일 공지의 배포·감사 관리 표면. AdminShell 이 사이드바/탑바를 소유한다.
// `?id=<공지>` 로 들어오면 그 공지를 패널로 연다(예전 상세 주소 `/admin/announcements/[id]` 가 여기로 넘어온다, 2026-11-20).
// 패널은 콘솔이 주소(useSearchParams)를 직접 따라간다 — 여기서 `?id` 를 읽지 않는다(2차).
// 참고: docs/product/11-announcement-workflow.md → "Admin Dashboard Management Console".
export default async function AdminAnnouncementsPage() {
  const session = await requireAdminPageSession({
    nextPath: "/admin/announcements",
  });
  const locale = session.user.preferredLanguage;
  const data = await getAdminAnnouncements(session);
  // 메뉴 합치기(0-H 4/4) — 「공지 · 게시판」 줄 안 공지 탭. 게시판 신고 탭은 `board.moderate` 가 있을 때만(없으면 탭 줄 없음).
  const title = adminSectionTitle("announcements", session, locale);

  return (
    <AdminShell activeItem="announcements" title={title}>
      <AdminSectionTabs ariaLabel={title} currentId="announcements" tabs={resolveAdminSectionTabs("announcements", session, locale)} />
      <AnnouncementsConsole
        locale={locale}
        data={data}
        currentOrgId={hasOrganizationContext(session) ? session.organization.id : null}
      />
    </AdminShell>
  );
}
