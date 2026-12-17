import Link from "next/link";
import { getAiSetupState } from "@/actions/ai-setup";
import { listKnowledgeBase } from "@/actions/knowledge-base";
import { AiSetupWizard } from "@/components/admin/ai-setup/ai-setup-wizard";
import { AI_SETUP_PATH } from "@/components/admin/ai-setup/ai-setup-view";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminShell } from "@/components/shell/admin-shell";
import { adminSectionTitle } from "@/config/navigation";
import { adminLocaleTag } from "@/lib/admin-export-meta";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { getDictionary } from "@/lib/i18n";
import { getOrgLocale } from "@/lib/org-locale";
import { zonedToday } from "@/lib/zoned-date";

import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/knowledge-base/knowledge-base.css";
import "@/components/admin/ai-setup/ai-setup.css";

export const dynamic = "force-dynamic";
/** Beds24 안내글 가져오기 · 지난 대화 저장이 이 화면의 서버 액션으로 돈다. */
export const maxDuration = 300;

export default async function AdminAiSetupPage({ searchParams }: { searchParams: Promise<{ step?: string | string[] }> }) {
  const session = await requireAdminPageSession({ nextPath: AI_SETUP_PATH });
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const title = adminSectionTitle("messages", session, locale);
  const can = (capability: (typeof session.capabilities)[number]) => session.capabilities.includes(capability);

  // 보기 권한만으로는 열지 않는다 — 어드민은 세팅, 매니저는 보기와 시험 채팅.
  // 지원 보기(운영자)는 보기 권한만 있어도 읽기로 연다.
  if (!can("guest_messages.view") || !(can("guest_messages.manage") || can("guest_messages.reply") || session.supportMode)) {
    return (
      <AdminShell activeItem="messages" title={title}>
        <AdminNoAccess title={dict.admin.shared.noAccessTitle} body={dict.admin.shared.noAccessBody} />
      </AdminShell>
    );
  }

  const copy = dict.aiSetup;
  const [query, setup, knowledge, orgLocale] = await Promise.all([
    searchParams,
    getAiSetupState().catch(() => null),
    listKnowledgeBase().catch(() => null),
    getOrgLocale(session.organization.id).catch(() => null),
  ]);
  const step = typeof query.step === "string" ? Number(query.step) : NaN;
  const grid = knowledge?.ok ? knowledge.grid : null;
  const shared = dict.admin.shared;

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        <div className="gm-tabpage">
          {/* 지식베이스를 못 읽은 것을 건물 0개로 보여 주지 않는다. */}
          {setup?.ok && grid ? (
            <AiSetupWizard
              copy={copy}
              kbCopy={dict.knowledgeBase}
              topicNames={dict.guestMessages.aiState.topics}
              samples={{ ko: getDictionary("ko").aiSetup.samples, ja: getDictionary("ja").aiSetup.samples, en: getDictionary("en").aiSetup.samples }}
              rangeLabels={{
                prevMonth: shared.datePrevMonth,
                nextMonth: shared.dateNextMonth,
                thisMonth: shared.dateThisMonth,
                reset: shared.dateReset,
                apply: shared.dateApply,
                pickYear: shared.datePickYear,
                pickMonth: shared.datePickMonth,
                typeStart: shared.dateTypeStart,
                typeEnd: shared.dateTypeEnd,
              }}
              locale={locale}
              localeTag={adminLocaleTag(locale)}
              timeZone={orgLocale?.timezone ?? null}
              today={orgLocale ? zonedToday(orgLocale.timezone) : grid.today}
              initialState={setup.state}
              grid={grid}
              buildings={grid.buildings}
              requestedStep={Number.isInteger(step) ? step : null}
              supportMode={Boolean(session.supportMode)}
            />
          ) : (
            <div className="as-note as-note--error as-loaderr" role="alert">
              <h1>{copy.loadErrorTitle}</h1>
              <p>{copy.loadErrorBody}</p>
              <Link className="gm-btn" href={AI_SETUP_PATH}>
                {copy.retry}
              </Link>
            </div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
