import { redirect } from "next/navigation";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { BoardReportsConsole } from "@/components/admin/board-reports/board-reports-console";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { canModerateBoard, listPendingBoardReports } from "@/lib/board-moderation";
import { adminSectionTitle, resolveAdminSectionTabs } from "@/config/navigation";
import { getDictionary } from "@/lib/i18n";

// Admin · 게시판 신고 (2026-10-06, 앱 출시 준비 B4 · 2026-10-15 화이트 리디자인). 대기 신고 표 + 우측 상세 패널에서
// 문제없음으로 닫기 / 휴지통 → 삭제.
// 처리 권한 = `board.moderate`. 모바일 `/mobile/board/reports` 와 같은 데이터 · 같은 서버 액션.
// 메뉴 합치기(0-H 4/4) — 사이드바 「공지 · 게시판」 줄 안 두 번째 탭(주소 그대로). 권한 문은 아래 그대로 둔다.
// docs/product/23-board-workflow.md §12-C
export default async function AdminBoardReportsPage() {
  const session = await requireAdminPageSession({ nextPath: "/admin/board-reports" });
  if (!canModerateBoard(session)) redirect("/admin");

  const locale = session.user.preferredLanguage;
  const dictionary = getDictionary(locale);
  const { reports, loadFailed } = await listPendingBoardReports(session);
  const title = adminSectionTitle("announcements", session, locale);

  return (
    <AdminShell activeItem="announcements" title={title}>
      <AdminSectionTabs ariaLabel={title} currentId="board-reports" tabs={resolveAdminSectionTabs("announcements", session, locale)} />
      <BoardReportsConsole copy={dictionary.board} loadFailed={loadFailed} reports={reports} w={dictionary.boardReportsWhite} />
    </AdminShell>
  );
}

