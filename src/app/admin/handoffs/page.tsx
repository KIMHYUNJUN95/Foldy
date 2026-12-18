import { handoffTerms } from "@/lib/navigation-terms";
import type { HandoffQueue } from "@/lib/ai-handoffs/types";
import { listHandoffs } from "@/actions/ai-handoffs";
import { getGuestConversation } from "@/actions/guest-messages";
import { AdminNoAccess } from "@/components/admin/shared/admin-no-access";
import { HandoffConsole } from "@/components/handoffs/handoff-console";
import { initialSelection } from "@/components/handoffs/handoff-view";
import { AdminShell } from "@/components/shell/admin-shell";
import { sessionHasFeature } from "@/config/features";
import { requireAdminPageSession } from "@/lib/admin-page-auth";
import { isOrgGuestAiEnabled } from "@/lib/ai-yura/yura-server";
import { canManageYura } from "@/lib/ai-yura/yura-access";
import { canSeeStaffCodes } from "@/lib/guest-messages/access-codes";
import { UUID_RE } from "@/lib/guest-messages/inbox-model";
import { creatableKinds } from "@/lib/guest-messages/task-link-model";
import { getDictionary } from "@/lib/i18n";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import "@/components/guest-messages/guest-messages.css";
import "@/components/handoffs/handoffs.css";

export const dynamic = "force-dynamic";

/**
 * 「넘긴 일」(PC) — AI 가 사람에게 넘긴 손님 메시지 대기함. docs/product/51a §9 · 05-admin-web-ia.
 * 볼 · 답할 권한(`guest_messages.view` + `reply`)이 없으면 「권한 없음」(메뉴도 숨김). 쓰기는 서버 액션이 다시 거른다.
 * `?handoff=<id>` — 알림 · 새로고침이 같은 일을 연다.
 */
export default async function AdminHandoffsPage({ searchParams }: { searchParams: Promise<{ handoff?: string }> }) {
  const [session, params] = await Promise.all([requireAdminPageSession({ nextPath: "/admin/handoffs" }), searchParams]);
  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const copy = { ...dict.handoffs, ...handoffTerms(locale) };
  const allowed = session.capabilities.includes("guest_messages.view") && session.capabilities.includes("guest_messages.reply");
  if (!allowed) {
    return (
      <AdminShell activeItem="handoffs" title={copy.title}>
        <AdminNoAccess title={dict.admin.shared.noAccessTitle} body={dict.admin.shared.noAccessBody} />
      </AdminShell>
    );
  }

  const requested = typeof params.handoff === "string" && UUID_RE.test(params.handoff) ? params.handoff : null;
  const [result, aiEnabled] = await Promise.all([listHandoffs(), isOrgGuestAiEnabled(getSupabaseServiceClient(), session.organization.id)]);
  const queue: HandoffQueue | null = result.ok ? result : null;
  const selectedId = initialSelection(queue, requested);
  const selected = queue && selectedId ? [...queue.unclaimed, ...queue.mine, ...queue.others, ...queue.done].find((item) => item.id === selectedId) : null;
  const threadResult = selected?.conversationId ? await getGuestConversation(selected.conversationId) : null;

  return (
    <AdminShell activeItem="handoffs" title={copy.title}>
      <div className="gm-root gm-page">
        <HandoffConsole
          organizationId={session.organization.id}
          copy={copy}
          gmCopy={dict.guestMessages}
          clockCopy={dict.worldClock}
          locale={locale}
          initial={queue}
          requestedId={requested}
          initialThread={threadResult && threadResult.ok ? threadResult.thread : null}
          myName={session.user.name || null}
          readOnly={Boolean(session.supportMode)}
          aiEnabled={aiEnabled}
          canManage={canManageYura(session.capabilities)}
          canSeeAccessCodes={canSeeStaffCodes(session.capabilities)}
          taskKinds={creatableKinds(session.capabilities, { tasksEnabled: sessionHasFeature(session, "tasks") })}
          taskCategoryCopy={{ maintenance: dict.maintenance.form.categories, lostFound: dict.lostFound.categoryLabels }}
        />
      </div>
    </AdminShell>
  );
}
