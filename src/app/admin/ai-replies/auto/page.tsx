import Link from "next/link";
import { getAutoReplyView } from "@/actions/ai-auto-reply";
import { AiRepliesTabs } from "@/components/admin/ai-auto-reply/ai-replies-tabs";
import { AutoReplyConsole } from "@/components/admin/ai-auto-reply/auto-reply-console";
import { AUTO_REPLY_PATH } from "@/components/admin/ai-auto-reply/auto-reply-view";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { viewLangOptions } from "@/components/guest-messages/gm-format";
import { AdminShell } from "@/components/shell/admin-shell";
import { resolveAdminSectionTabs } from "@/config/navigation";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { getDictionary } from "@/lib/i18n";
import { navTerms } from "@/lib/navigation-terms";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/knowledge-base/knowledge-base.css";
import "@/components/admin/ai-auto-reply/ai-auto-reply.css";

export const dynamic = "force-dynamic";

/**
 * AI 응대 관리 › 자동 응답(PC) — 주제 · 건물별 · 운영 조건. docs/product/51d.
 * 보기 = `guest_messages.view`. 바꾸기 · 멈추기 권한은 서버 액션이 다시 거르고, 화면은 `view.canManage` · `canPause` 를 따를 뿐이다.
 */
export default async function AdminAiAutoReplyPage() {
  const session = await requireAdminPageSession({ nextPath: AUTO_REPLY_PATH });
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const title = navTerms.admin.aiRepliesTab[locale];
  const noAccess = (
    <AdminShell activeItem="messages" title={title}>
      <AdminNoAccess title={dict.admin.shared.noAccessTitle} body={dict.admin.shared.noAccessBody} />
    </AdminShell>
  );
  if (!session.capabilities.includes("guest_messages.view")) return noAccess;

  const copy = aiAutoReplyDictionary[locale];
  const result = await getAutoReplyView().catch(() => null);
  if (result && !result.ok && result.error === "forbidden") return noAccess;
  const sectionTabs = resolveAdminSectionTabs("messages", session, locale);

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        {sectionTabs.length > 1 ? (
          <div className="gm-sectabs">
            <AdminSectionTabs ariaLabel={title} currentId="ai-replies" tabs={sectionTabs} />
          </div>
        ) : null}
        <AiRepliesTabs current="auto" ariaLabel={copy.tabsAria} labels={{ kb: dict.knowledgeBase.subKb, auto: copy.tab, performance: aiPerformanceDictionary[locale].tab }} />
        <div className="gm-tabpage">
          {result?.ok ? (
            <AutoReplyConsole
              copy={copy}
              locale={locale}
              initialView={result.view}
              viewLangOptions={viewLangOptions(dict.guestMessages, locale)}
              supportMode={Boolean(session.supportMode)}
            />
          ) : (
            <div className="ar">
              <header className="ar-head">
                <div className="ar-head__text">
                  <h2>{copy.load.title}</h2>
                  <p>{copy.load.body}</p>
                </div>
                <Link className="gm-btn ar-head__btn" href={AUTO_REPLY_PATH}>
                  {copy.load.retry}
                </Link>
              </header>
            </div>
          )}
        </div>
      </div>
    </AdminShell>
  );
}
