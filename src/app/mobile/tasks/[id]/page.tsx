import { GuestMessageBackLink } from "@/components/guest-messages/guest-message-back-link";
import { redirect } from "next/navigation";
import { TaskDetailView } from "@/components/tasks/task-detail-view";
import { MobileShell } from "@/components/shell/mobile-shell";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { taskDetailLiveSources } from "@/lib/live-sources";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { sessionHasFeature } from "@/config/features";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { canEditTaskCore, getShareableUsers, getTaskDetail, taskAnchorDate } from "@/lib/tasks";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { occurrenceStatesForTask } from "@/lib/task-occurrences";
import { selectRecentSkippedDays, selectUpcomingSkippedDays } from "@/lib/task-skipped-days";
import { isRecurringOccurrenceDate, isStandardRecurrence } from "@/lib/tasks-recurrence";
import { tokyoToday } from "@/lib/tokyo-date";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

type PageProps = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ occurrence?: string; view?: string }>;
};

export default async function MobileTaskDetailPage({ params, searchParams }: PageProps) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, { id }, query] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
    params,
    searchParams,
  ]);

  if (state.status === "unauthenticated") {
    redirect(`/auth/login?next=${encodeURIComponent(`/mobile/tasks/${id}`)}`);
  }
  if (state.status !== "ready" || !session) {
    redirect("/onboarding");
  }
  if (!hasOrganizationContext(session)) {
    redirect("/mobile/unavailable");
  }
  // 회사별 기능 스위치(D11) — 이 회사에서 꺼진 기능이면 모바일 홈으로(메뉴에도 없다).
  if (!sessionHasFeature(session, "tasks")) {
    redirect("/mobile");
  }

  const task = await getTaskDetail(session, id);
  if (!task) {
    redirect("/mobile/tasks");
  }

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const candidateOccurrence = typeof query.occurrence === "string" ? query.occurrence : "";
  const matchesRule = isRecurringOccurrenceDate(
    task.recurrenceRule,
    taskAnchorDate(task),
    candidateOccurrence,
  );
  // 「관리함으로 옮기기」 부제에 프로젝트 이름을 보여 주려고, 프로젝트 작업일 때만 한 줄 읽는다.
  const projectTitlePromise = task.projectId
    ? getSupabaseServiceClient()
        .from("projects")
        .select("title")
        .eq("id", task.projectId)
        .eq("organization_id", session.organization.id)
        .maybeSingle()
        .then(({ data }) => (data as { title: string } | null)?.title ?? "")
    : Promise.resolve("");
  const [users, navBadges, occurrenceStates, projectTitle] = await Promise.all([
    getShareableUsers(session),
    navBadgesPromise,
    // 이 작업 한 건의 회차 상태만 읽어, 아래 두 값을 같은 결과에서 뽑는다. 조직 전체 회차 상태를
    // 끌어오면 날짜 한 건을 알려고 400일치 org 데이터를 읽게 된다.
    matchesRule || isStandardRecurrence(task.recurrenceRule)
      ? occurrenceStatesForTask(task.id, session.organization.id)
      : Promise.resolve(new Map<string, string>()),
    projectTitlePromise,
  ]);
  // "Still open" — unchanged meaning relied on by the detail view's "이 날짜만 건너뛰기" gate.
  const occurrenceDate =
    matchesRule && !occurrenceStates.has(candidateOccurrence) ? candidateOccurrence : null;
  // 완료 버튼용: 이 회차가 실제로 "완료"로 기록됐을 때만 그 날짜를 넘긴다(건너뛰기/이동은 완료가
  // 아니므로 제외 — 그 경우 아래에서 회차 컨텍스트가 없는 것과 동일하게 취급된다).
  const completedOccurrenceDate =
    matchesRule && occurrenceStates.get(candidateOccurrence) === "completed" ? candidateOccurrence : null;
  // 「건너뛴 날」 — 반복 업무의 최근 30일 건너뜀. 반복이 아니면 비어 구역이 안 그려진다.
  const skippedDays = isStandardRecurrence(task.recurrenceRule)
    ? selectRecentSkippedDays(occurrenceStates, tokyoToday())
    : [];
  // 「앞으로 건너뛸 날」(2026-10-29) — 미리 건너뛰어 둔 회차, 가까운 날부터.
  const upcomingSkippedDays = isStandardRecurrence(task.recurrenceRule)
    ? selectUpcomingSkippedDays(occurrenceStates, tokyoToday())
    : [];
  const returnView = ["today", "tomorrow", "calendar"].includes(query.view ?? "")
    ? (query.view as "today" | "tomorrow" | "calendar")
    : "today";
  // 빵부스러기(「오늘 · 투두이스트」) — 어느 목록에서 열었는지. 모르면 「투두이스트」만.
  const crumbLabels: Record<string, string> = {
    today: dict.tasks.viewToday,
    tomorrow: dict.tasks.viewTomorrow,
    inbox: dict.tasks.viewInbox,
    projects: dict.tasks.viewProjects,
    instr: dict.tasks.viewInstr,
    completed: dict.tasks.viewCompleted,
    calendar: dict.tasks.viewCalendar,
  };
  const crumbView = crumbLabels[query.view ?? ""] ?? null;

  return (
    <MobileShell activeItem="tasks" badges={navBadges} title={dict.tasks.detailTitle}>
      <LiveRefresh sources={taskDetailLiveSources(session.organization.id, session.user.id, task.id)} />
      {session.capabilities.includes("guest_messages.view") ? (
        <div className="gm-backlink-row">
          <GuestMessageBackLink targetType="task" targetId={task.id} surface="mobile" locale={locale} />
        </div>
      ) : null}
      <TaskDetailView
        buildingLabels={buildingNames}
        canEditCore={canEditTaskCore(session, task)}
        copy={dict.tasks}
        completedOccurrenceDate={completedOccurrenceDate}
        crumbView={crumbView}
        currentUserId={session.user.id}
        imgCopy={dict.requestImages}
        locale={locale}
        occurrenceDate={occurrenceDate}
        projectTitle={projectTitle}
        returnView={returnView}
        skippedDays={skippedDays}
        upcomingSkippedDays={upcomingSkippedDays}
        task={task}
        users={users}
      />
    </MobileShell>
  );
}
