import type { AppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { canManageAnyTask, getProjectTasks, getTaskScope, type TaskRecord } from "@/lib/tasks";
import type { Database } from "@/types/database";

type ProjectRow = Database["public"]["Tables"]["projects"]["Row"];
type ProjectParticipantRow = Database["public"]["Tables"]["project_participants"]["Row"];
type ProjectSectionRow = Database["public"]["Tables"]["project_sections"]["Row"];

export type ProjectRole = "owner" | "member";

export type ProjectMemberInfo = {
  userId: string;
  name: string;
  role: ProjectRole;
  isFirstRecipient: boolean;
};

export type ProjectSummary = {
  id: string;
  title: string;
  description: string | null;
  isShared: boolean;
  createdByUserId: string;
  viewerRole: ProjectRole;
  members: ProjectMemberInfo[];
  totalTasks: number;
  completedTasks: number;
  sortOrder: number | null;
  createdAt: string;
};

export type ProjectSectionInfo = {
  id: string;
  title: string;
  sortOrder: number | null;
};

export type ProjectDetailData = {
  id: string;
  title: string;
  description: string | null;
  isShared: boolean;
  createdByUserId: string;
  viewerRole: ProjectRole;
  /** 진짜 소유자(owner 역할 또는 생성자). 「소유자는 나가지 못한다」 같은 소유자 자신의 규칙에 쓴다. */
  viewerIsOwner: boolean;
  /** 소유자 전용 관리(섹션 · 멤버 · 프로젝트 삭제)를 할 수 있는가 — 소유자 또는 플랫폼 개발자(2026-10-23). */
  viewerCanManage: boolean;
  members: ProjectMemberInfo[];
  sections: ProjectSectionInfo[];
  tasks: TaskRecord[];
  /**
   * 멤버별 「아직 열린(open · in_progress) 내가 쓴 할 일」 수와 제목 최대 5개(2026-10-28) — 나가기 · 빼기
   * 확인 시트가 「할 일 N개는 프로젝트에 남아요」 를 서버 값으로 그린다.
   */
  openTasksByAuthor: Record<string, { count: number; titles: string[] }>;
};

type ProfileName = { id: string; name: string };

function isMissingTable(message: string): boolean {
  return message.includes("does not exist") || message.includes("schema cache");
}

function normalizeRole(role: string): ProjectRole {
  return role === "owner" ? "owner" : "member";
}

async function resolveNames(
  supabase: Awaited<ReturnType<typeof getSessionSupabaseClient>>,
  ids: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  const unique = Array.from(new Set(ids.filter(Boolean)));
  if (unique.length === 0) return names;
  const { data } = await supabase.from("profiles").select("id, name").in("id", unique);
  for (const p of (data ?? []) as ProfileName[]) names.set(p.id, p.name);
  return names;
}

function buildMembers(
  rows: Pick<ProjectParticipantRow, "user_id" | "role" | "is_first_recipient">[],
  names: Map<string, string>,
): ProjectMemberInfo[] {
  return rows
    .map((r) => ({
      userId: r.user_id,
      name: names.get(r.user_id) ?? "",
      role: normalizeRole(r.role),
      isFirstRecipient: r.is_first_recipient,
    }))
    // 소유자 먼저, 그다음 구성원을 이름순으로.
    .sort((a, b) => {
      if (a.role !== b.role) return a.role === "owner" ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
}

/** 작성자별 열린 할 일 수 + 제목 최대 5개(목록 순서 그대로 — 최근 것부터). 소프트 삭제된 작업은 `tasks` 에 이미 없다. */
export function countOpenTasksByAuthor(
  tasks: Pick<TaskRecord, "createdByUserId" | "status" | "title">[],
): Record<string, { count: number; titles: string[] }> {
  const out: Record<string, { count: number; titles: string[] }> = {};
  for (const t of tasks) {
    if (t.status !== "open" && t.status !== "in_progress") continue;
    const entry = (out[t.createdByUserId] ??= { count: 0, titles: [] });
    entry.count += 1;
    if (entry.titles.length < 5) entry.titles.push(t.title);
  }
  return out;
}

/**
 * 현재 사용자가 속한 프로젝트.
 *
 * 참여 판정은 `getTaskScope` 하나로 모은다 — RLS 의 `is_platform_admin()` 예외가 조직 전체
 * 프로젝트를 통과시키므로, 투두와 같은 규칙으로 앱에서 다시 좁힌다(2026-09-09).
 */
export async function getVisibleProjects(session: AppSession): Promise<ProjectSummary[]> {
  const supabase = await getSessionSupabaseClient(session);
  const scope = await getTaskScope(session);
  if (scope.projectIds.size === 0) return [];
  const { data, error } = await supabase
    .from("projects")
    .select("*")
    .eq("organization_id", session.organization.id)
    .order("sort_order", { ascending: true, nullsFirst: false })
    .order("created_at", { ascending: false });
  if (error) {
    if (isMissingTable(error.message ?? "")) return [];
    throw new Error(error.message);
  }
  const projects = ((data ?? []) as ProjectRow[]).filter((p) => scope.projectIds.has(p.id));
  if (projects.length === 0) return [];
  const projectIds = projects.map((p) => p.id);

  const [{ data: partData }, { data: taskData }] = await Promise.all([
    supabase
      .from("project_participants")
      .select("project_id, user_id, role, is_first_recipient")
      .in("project_id", projectIds),
    supabase
      .from("tasks")
      .select("project_id, status")
      .eq("organization_id", session.organization.id)
      .in("project_id", projectIds)
      .is("deleted_at", null),
  ]);

  const parts = (partData ?? []) as Array<
    Pick<ProjectParticipantRow, "project_id" | "user_id" | "role" | "is_first_recipient">
  >;
  const names = await resolveNames(
    supabase,
    parts.map((p) => p.user_id),
  );

  const partsByProject = new Map<string, typeof parts>();
  for (const p of parts) {
    partsByProject.set(p.project_id, [...(partsByProject.get(p.project_id) ?? []), p]);
  }

  const counts = new Map<string, { total: number; completed: number }>();
  for (const t of (taskData ?? []) as Array<{ project_id: string | null; status: string }>) {
    if (!t.project_id) continue;
    const c = counts.get(t.project_id) ?? { total: 0, completed: 0 };
    c.total += 1;
    if (t.status === "completed") c.completed += 1;
    counts.set(t.project_id, c);
  }

  return projects.map((p) => {
    const memberRows = partsByProject.get(p.id) ?? [];
    const members = buildMembers(memberRows, names);
    const mine = memberRows.find((m) => m.user_id === session.user.id);
    const count = counts.get(p.id) ?? { total: 0, completed: 0 };
    return {
      id: p.id,
      title: p.title,
      description: p.description,
      isShared: p.is_shared,
      createdByUserId: p.created_by_user_id,
      viewerRole: mine ? normalizeRole(mine.role) : "member",
      members,
      totalTasks: count.total,
      completedTasks: count.completed,
      sortOrder: p.sort_order,
      createdAt: p.created_at,
    };
  });
}

/** 구성원, 섹션, 할 일을 가진 프로젝트 하나 (RLS 로 멤버십 범위가 제한됨). */
export async function getProjectDetail(
  session: AppSession,
  projectId: string,
): Promise<ProjectDetailData | null> {
  const supabase = await getSessionSupabaseClient(session);
  // 비참여 프로젝트는 «없음» — id 를 알아도 열리지 않는다(getTaskDetail 과 같은 판단).
  const scope = await getTaskScope(session);
  if (!scope.projectIds.has(projectId)) return null;
  const { data, error } = await supabase
    .from("projects")
    .select("*")
    .eq("id", projectId)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (error) {
    if (isMissingTable(error.message ?? "")) return null;
    throw new Error(error.message);
  }
  if (!data) return null;
  const project = data as ProjectRow;

  const [{ data: partData }, { data: sectionData }, tasks] = await Promise.all([
    supabase
      .from("project_participants")
      .select("project_id, user_id, role, is_first_recipient")
      .eq("project_id", projectId),
    supabase
      .from("project_sections")
      .select("id, title, sort_order")
      .eq("project_id", projectId)
      .order("sort_order", { ascending: true, nullsFirst: false })
      .order("created_at", { ascending: true }),
    getProjectTasks(session, projectId),
  ]);

  const parts = (partData ?? []) as Array<
    Pick<ProjectParticipantRow, "project_id" | "user_id" | "role" | "is_first_recipient">
  >;
  const names = await resolveNames(
    supabase,
    parts.map((p) => p.user_id),
  );
  const members = buildMembers(parts, names);
  const mine = parts.find((m) => m.user_id === session.user.id);
  const viewerRole: ProjectRole = mine ? normalizeRole(mine.role) : "member";
  const viewerIsOwner =
    viewerRole === "owner" || project.created_by_user_id === session.user.id;
  // 프로젝트 주인 또는 회사 권한 키 `task.manage_any`(0-G G1 — 예전 개발자 갈래).
  const viewerCanManage = viewerIsOwner || canManageAnyTask(session);

  const sections: ProjectSectionInfo[] = (
    (sectionData ?? []) as Pick<ProjectSectionRow, "id" | "title" | "sort_order">[]
  ).map((s) => ({ id: s.id, title: s.title, sortOrder: s.sort_order }));

  return {
    id: project.id,
    title: project.title,
    description: project.description,
    isShared: project.is_shared,
    createdByUserId: project.created_by_user_id,
    viewerRole,
    viewerIsOwner,
    viewerCanManage,
    members,
    sections,
    tasks,
    openTasksByAuthor: countOpenTasksByAuthor(tasks),
  };
}
