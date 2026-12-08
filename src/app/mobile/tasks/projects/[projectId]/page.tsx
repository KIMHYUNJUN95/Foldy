import { redirect } from "next/navigation";
import { MobileShell } from "@/components/shell/mobile-shell";
import { SplitList } from "@/components/shell/split-list";
import { LiveRefresh } from "@/components/shared/live-refresh";
import { taskLiveSources } from "@/lib/live-sources";
import { ProjectDetailView } from "@/components/tasks/project-detail-view";
import { getDictionary } from "@/lib/i18n";
import { getMobileNavBadges } from "@/lib/nav-badges";
import { getOnboardingState } from "@/lib/onboarding";
import { getProjectDetail } from "@/lib/projects";
import { sessionHasFeature } from "@/config/features";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getShareableUsers } from "@/lib/tasks";
import { getSessionBuildingNames } from "@/lib/buildings/catalog";

type PageProps = {
  params: Promise<{ projectId: string }>;
};

export default async function ProjectDetailPage({ params }: PageProps) {
  const navBadgesPromise = getMobileNavBadges();
  const [state, session, { projectId }] = await Promise.all([
    getOnboardingState(),
    getCurrentAppSession(),
    params,
  ]);

  if (state.status === "unauthenticated") {
    redirect(
      `/auth/login?next=${encodeURIComponent(`/mobile/tasks/projects/${projectId}`)}`,
    );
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

  const locale = session.user.preferredLanguage;
  const dict = getDictionary(locale);
  const buildingNames = await getSessionBuildingNames(session, locale);
  const [project, shareableUsers, navBadges] = await Promise.all([
    getProjectDetail(session, projectId),
    getShareableUsers(session),
    navBadgesPromise,
  ]);

  // 참여자가 아니거나 프로젝트가 없으면 → 프로젝트 탭으로 돌려보낸다.
  if (!project) {
    redirect("/mobile/tasks?view=projects");
  }

  return (
    <MobileShell activeItem="tasks" badges={navBadges} title={dict.tasks.title} split>
      <LiveRefresh sources={taskLiveSources(session.organization.id, session.user.id)} />
      <SplitList detail="tasks">
        <ProjectDetailView
          buildingLabels={buildingNames}
          copy={dict.tasks}
          currentUserId={session.user.id}
          locale={locale}
          project={project}
          shareableUsers={shareableUsers}
        />
      </SplitList>
    </MobileShell>
  );
}
