import Link from "next/link";
import { listKnowledgeBase, listKnowledgeCandidates } from "@/actions/knowledge-base";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { KbConsole } from "@/components/admin/knowledge-base/kb-console";
import { AdminShell } from "@/components/shell/admin-shell";
import { adminSectionTitle, resolveAdminSectionTabs } from "@/config/navigation";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { getDictionary } from "@/lib/i18n";
import { getOrgLocale } from "@/lib/org-locale";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/knowledge-base/knowledge-base.css";

export const dynamic = "force-dynamic";
// 「지금 가져오기」(runBeds24ImportNow)의 after() 가 이 페이지 함수 시간 안에서 돈다 — Beds24 읽기 마감 45초 + 뒷일.
export const maxDuration = 60;

/**
 * AI 답장 › 지식베이스(PC, 묶음 E0) — 주제 × 건물 답 표 · 오른쪽 패널 · 승인 대기. docs/product/51a §10 · 05-admin-web-ia.
 * 보기 = `guest_messages.view`, 쓰기 · 지우기는 서버 액션이 다시 거른다(화면은 `grid.canWrite` · `canDelete` 를 따를 뿐).
 */
export default async function AdminAiRepliesPage() {
  const session = await requireAdminPageSession({ nextPath: "/admin/ai-replies" });
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const title = adminSectionTitle("messages", session, locale);
  if (!session.capabilities.includes("guest_messages.view")) {
    return (
      <AdminShell activeItem="messages" title={title}>
        <AdminNoAccess title={dict.admin.shared.noAccessTitle} body={dict.admin.shared.noAccessBody} />
      </AdminShell>
    );
  }
  const sectionTabs = resolveAdminSectionTabs("messages", session, locale);
  const copy = dict.knowledgeBase;
  const [grid, candidates, orgLocale] = await Promise.all([
    listKnowledgeBase(),
    listKnowledgeCandidates(),
    getOrgLocale(session.organization.id).catch(() => null),
  ]);

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        {sectionTabs.length > 1 ? (
          <div className="gm-sectabs">
            <AdminSectionTabs ariaLabel={title} currentId="ai-replies" tabs={sectionTabs} />
          </div>
        ) : null}
        {/* AI 답장 안의 화면 줄 — 지금은 지식베이스 하나(자동 정책 · 사용량은 다음 묶음). */}
        <nav className="gm-tabs" aria-label={copy.tabsAria}>
          <Link href="/admin/ai-replies" className="gm-tab" aria-current="page">
            {copy.subKb}
          </Link>
        </nav>
        <div className="gm-tabpage">
          <KbConsole
            copy={copy}
            topicNames={dict.guestMessages.aiState.topics}
            locale={locale}
            initialGrid={grid.ok ? grid.grid : null}
            initialCandidates={candidates.ok ? candidates.candidates : []}
            supportMode={Boolean(session.supportMode)}
            timeZone={orgLocale?.timezone ?? null}
            shared={{
              pickRange: dict.admin.shared.pickRange,
              datePrevMonth: dict.admin.shared.datePrevMonth,
              dateNextMonth: dict.admin.shared.dateNextMonth,
              dateThisMonth: dict.admin.shared.dateThisMonth,
              dateReset: dict.admin.shared.dateReset,
              dateApply: dict.admin.shared.dateApply,
              datePickYear: dict.admin.shared.datePickYear,
              datePickMonth: dict.admin.shared.datePickMonth,
              dateTypeStart: dict.admin.shared.dateTypeStart,
              dateTypeEnd: dict.admin.shared.dateTypeEnd,
              dateToday: dict.admin.shared.dateToday,
            }}
          />
        </div>
      </div>
    </AdminShell>
  );
}
