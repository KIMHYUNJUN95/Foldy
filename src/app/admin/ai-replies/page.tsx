import { redirect } from "next/navigation";
import { getAiSetupState } from "@/actions/ai-setup";
import { listKnowledgeBase, listKnowledgeCandidates } from "@/actions/knowledge-base";
import { listKnowledgeGaps } from "@/actions/knowledge-gaps";
import { AiRepliesTabs } from "@/components/admin/ai-auto-reply/ai-replies-tabs";
import { AiOnLine } from "@/components/admin/ai-setup/ai-pause";
import { AiSetupBand } from "@/components/admin/ai-setup/ai-setup-band";
import { showsPause } from "@/components/admin/ai-setup/ai-setup-view";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { KbConsole } from "@/components/admin/knowledge-base/kb-console";
import { AdminShell } from "@/components/shell/admin-shell";
import { navTerms } from "@/lib/navigation-terms";
import { resolveAdminSectionTabs } from "@/config/navigation";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { getDictionary } from "@/lib/i18n";
import { kbGapsDictionary } from "@/lib/kb-gaps-i18n";
import { kbReviewDictionary } from "@/lib/kb-review-i18n";
import { getOrgLocale } from "@/lib/org-locale";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/knowledge-base/knowledge-base.css";
import "@/components/admin/ai-setup/ai-setup.css";

export const dynamic = "force-dynamic";
// 이 페이지 서버 액션의 after() 가 페이지 함수 시간 안에서 돈다 — 「지금 가져오기」(Beds24 마감 45초) · 참고 자료 읽기
// (글자 층 없는 PDF 는 Claude 읽기 최대 120초 × 재시도 1번 + 꺼내기 · 임베딩). 멈춘 읽기는 하루 정리가 회수한다.
export const maxDuration = 300;

/**
 * AI 답장 › 지식베이스(PC, 묶음 E0) — 주제 × 건물 답 표 · 오른쪽 패널 · 승인 대기. docs/product/51a §10 · 05-admin-web-ia.
 * 보기 = `guest_messages.view`, 쓰기 · 지우기는 서버 액션이 다시 거른다(화면은 `grid.canWrite` · `canDelete` 를 따를 뿐).
 */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AdminAiRepliesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requireAdminPageSession({ nextPath: "/admin/ai-replies" });
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const title = navTerms.admin.aiRepliesTab[locale];
  if (!session.capabilities.includes("guest_messages.view")) {
    return (
      <AdminShell activeItem="messages" title={title}>
        <AdminNoAccess title={dict.admin.shared.noAccessTitle} body={dict.admin.shared.noAccessBody} />
      </AdminShell>
    );
  }
  const sectionTabs = resolveAdminSectionTabs("messages", session, locale);
  const copy = dict.knowledgeBase;
  // 메시지 근거 칩(참고 자료) → `?view=reference&source=<id>` — 그 자료 패널을 연다(권한 · 회사는 목록 액션이 다시 거른다).
  const query = await searchParams;
  // 옛 「설비」 보기 주소 — 표는 설정 › 숙소 정보 › 편의시설로 옮겼다.
  if (query.view === "equipment") redirect("/admin/settings/properties/amenities");
  const source = query.view === "reference" && typeof query.source === "string" && UUID_RE.test(query.source) ? query.source : null;
  const view = query.view === "queue" || query.view === "gaps" || query.view === "import" ? query.view : null;
  const [grid, candidates, gaps, orgLocale, setup] = await Promise.all([
    listKnowledgeBase(),
    listKnowledgeCandidates(),
    listKnowledgeGaps().catch(() => null),
    getOrgLocale(session.organization.id).catch(() => null),
    getAiSetupState().catch(() => null),
  ]);

  const setupState = setup?.ok ? setup.state : null;
  const supportMode = Boolean(session.supportMode);

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        {sectionTabs.length > 1 ? (
          <div className="gm-sectabs">
            <AdminSectionTabs ariaLabel={title} currentId="ai-replies" tabs={sectionTabs} />
          </div>
        ) : null}
        {/* AI 응대 관리 안의 화면 줄 — 지식베이스 · 자동 응답(51d) · 성과(51e). */}
        <AiRepliesTabs current="kb" ariaLabel={copy.tabsAria} labels={{ kb: copy.subKb, auto: aiAutoReplyDictionary[locale].tab, performance: aiPerformanceDictionary[locale].tab }} />
        <div className="gm-tabpage">
          <AiSetupBand copy={dict.aiSetup} settingsCopy={dict.aiSettings} state={setupState} supportMode={supportMode} />
            <KbConsole
              copy={copy}
              review={kbReviewDictionary[locale]}
              gapsCopy={kbGapsDictionary[locale]}
              topicNames={dict.guestMessages.aiState.topics}
              locale={locale}
              initialGrid={grid.ok ? grid.grid : null}
              initialGaps={gaps?.ok ? gaps.gaps : null}
              initialCandidates={candidates.ok ? candidates.candidates : []}
              initialExcludedCount={candidates.ok ? candidates.excludedCount : 0}
              supportMode={supportMode}
              headEnd={
                showsPause(setupState) ? (
                  <AiOnLine key="ai-on" copy={dict.aiSettings} canView={Boolean(setupState?.canTest || setupState?.canManage)} />
                ) : null
              }
              timeZone={orgLocale?.timezone ?? null}
              initialReferenceId={source}
              initialView={view}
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
