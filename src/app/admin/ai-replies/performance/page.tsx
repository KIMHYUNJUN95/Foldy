import Link from "next/link";
import { AiRepliesTabs } from "@/components/admin/ai-auto-reply/ai-replies-tabs";
import { PerformanceConsole } from "@/components/admin/ai-performance/performance-console";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { AdminSectionTabs } from "@/components/admin/shared/admin-section-tabs";
import { AdminShell } from "@/components/shell/admin-shell";
import { resolveAdminSectionTabs } from "@/config/navigation";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { aiAutoReplyDictionary } from "@/lib/ai-auto-reply-i18n";
import { aiPerformanceDictionary } from "@/lib/ai-performance-i18n";
import { AI_PERFORMANCE_PATH, performanceHref } from "@/lib/ai/performance-format";
import { readPeriod } from "@/lib/ai/performance-model";
import { loadPerformance } from "@/lib/ai/performance-server";
import { getDictionary } from "@/lib/i18n";
import { navTerms } from "@/lib/navigation-terms";
import { getOrgLocale } from "@/lib/org-locale";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import "@/components/guest-messages/guest-messages.css";
import "@/components/admin/ai-auto-reply/ai-auto-reply.css";
import "@/components/admin/ai-performance/ai-performance.css";

export const dynamic = "force-dynamic";

/** AI 응대 관리 › 성과(PC) — docs/product/51e. 보기 · 내보내기 = `guest_messages.view`. 기간은 주소(`from` · `to`)에 있다. */
export default async function AdminAiPerformancePage({ searchParams }: { searchParams: Promise<{ from?: string | string[]; to?: string | string[] }> }) {
  const [session, { from, to }] = await Promise.all([requireAdminPageSession({ nextPath: AI_PERFORMANCE_PATH }), searchParams]);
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

  const copy = aiPerformanceDictionary[locale];
  const autoCopy = aiAutoReplyDictionary[locale];
  const view = await loadPerformance(
    getSupabaseServiceClient(),
    { organizationId: session.organization.id, locale, capabilities: session.capabilities, supportMode: session.supportMode },
    { from, to },
  ).catch((error: unknown) => {
    console.error("[ai-performance] read failed", error instanceof Error ? error.message : "unknown");
    return null;
  });
  // 다시 시도해도 고른 기간 그대로 — 시간대도 못 읽었으면 UTC 로 거른다(열릴 때 회사 시간대로 다시 본다).
  const retryPeriod = view ? null : readPeriod(from, to, (await getOrgLocale(session.organization.id).catch(() => null))?.timezone ?? "UTC", new Date());
  const sectionTabs = resolveAdminSectionTabs("messages", session, locale);

  return (
    <AdminShell activeItem="messages" title={title}>
      <div className="gm-root gm-page">
        {sectionTabs.length > 1 ? (
          <div className="gm-sectabs">
            <AdminSectionTabs ariaLabel={title} currentId="ai-replies" tabs={sectionTabs} />
          </div>
        ) : null}
        <AiRepliesTabs current="performance" ariaLabel={autoCopy.tabsAria} labels={{ kb: dict.knowledgeBase.subKb, auto: autoCopy.tab, performance: copy.tab }} />
        <div className="gm-tabpage">
          {view ? (
            <PerformanceConsole view={view} copy={copy} modes={autoCopy.modes} shared={dict.admin.shared} locale={locale} />
          ) : (
            <div className="ar">
              <header className="ar-head">
                <div className="ar-head__text">
                  <h2>{copy.load.title}</h2>
                  <p>{copy.load.body}</p>
                </div>
                <Link className="gm-btn ar-head__btn" href={performanceHref(retryPeriod)}>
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
