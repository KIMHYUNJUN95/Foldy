import "server-only";

import { logActivityAfterResponse } from "@/lib/activity-log";
import { activityRoomsList } from "@/lib/activity-log-model";
import type { ActivityChange } from "@/lib/activity-log-model";
import { tokyoDateOf } from "@/lib/tokyo-date";
import type { Json } from "@/types/database";

/**
 * 할 일 · 프로젝트 활동 로그(docs/product/57 §7 — 3단계 할 일).
 *
 * - **개인 할 일은 남기지 않는다** — 공유 안 됨 + 프로젝트 없음은 만든 사람만 보는 일(doc 18 「Private Task」).
 *   로그를 보는 관리자에게도 보이지 않아야 한다. 공유 · 프로젝트 할 일만 남긴다.
 * - 메모 · 설명 본문은 남기지 않는다(사진은 장 수만).
 * - 응답을 막지 않게 `logActivityAfterResponse` — 던지지 않는다.
 */

type TaskActor = { organization: { id: string }; user: { id: string; name?: string | null } };
export type TaskLogTarget = { id: string; title: string; isShared: boolean; projectId: string | null };

export function isAuditableTask(task: Pick<TaskLogTarget, "isShared" | "projectId">): boolean {
  return task.isShared || !!task.projectId;
}

type TaskLogOptions = {
  changes?: ActivityChange[];
  metadata?: Record<string, Json>;
  result?: "succeeded" | "failed";
  errorCode?: string | null;
  /** 공유 해제처럼 바뀐 뒤엔 개인 할 일이 되는 경우 — 바뀌기 전 상태로 판정한다. */
  auditable?: boolean;
};

export async function logTaskActivity(
  session: TaskActor,
  task: TaskLogTarget,
  action: string,
  options: TaskLogOptions = {},
): Promise<void> {
  if (!(options.auditable ?? isAuditableTask(task))) return;
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name ?? null,
    feature: "tasks",
    action,
    targetType: "task",
    targetId: task.id,
    targetLabel: task.title,
    changes: options.changes,
    result: options.result,
    errorCode: options.errorCode,
    metadata: { ...(task.projectId ? { project_id: task.projectId } : {}), ...(options.metadata ?? {}) },
  });
}

/** 여러 할 일을 한 번에(일괄 삭제 · 되살리기 · 일정 변경) — 한 줄. 개인 할 일은 뺀다. */
export async function logTaskBulkActivity(
  session: TaskActor,
  tasks: readonly TaskLogTarget[],
  action: string,
  options: TaskLogOptions & { groupKey?: string } = {},
): Promise<void> {
  const visible = tasks.filter(isAuditableTask);
  if (visible.length === 0) return;
  if (visible.length === 1) {
    await logTaskActivity(session, visible[0], action, options);
    return;
  }
  const titles = visible.map((t) => t.title);
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name ?? null,
    feature: "tasks",
    action,
    targetType: "task",
    targetLabel: titles.slice(0, 3).join(", ") + (titles.length > 3 ? ` +${titles.length - 3}` : ""),
    changes: options.changes,
    result: options.result,
    errorCode: options.errorCode,
    groupKey: options.groupKey ?? null,
    metadata: {
      count: visible.length,
      task_ids: visible.map((t) => t.id).slice(0, 50),
      titles: activityRoomsList(titles),
      ...(options.metadata ?? {}),
    },
  });
}

/** 프로젝트(만들기 · 지우기 · 구역 · 멤버). 프로젝트는 늘 여러 사람이 보는 곳이라 모두 남긴다. */
export async function logTaskProjectActivity(
  session: TaskActor,
  project: { id: string; name: string },
  action: string,
  options: Omit<TaskLogOptions, "auditable"> = {},
): Promise<void> {
  await logActivityAfterResponse({
    organizationId: session.organization.id,
    actorUserId: session.user.id,
    actorName: session.user.name ?? null,
    feature: "tasks",
    action,
    targetType: "task_project",
    targetId: project.id,
    targetLabel: project.name,
    changes: options.changes,
    result: options.result,
    errorCode: options.errorCode,
    metadata: options.metadata,
  });
}

export type TaskEditSnapshot = {
  title: string;
  dueAt: string | null;
  scheduledDate: string | null;
  timeLabel: string | null;
  priority: string;
  recurrenceRule: string | null;
  description: string | null;
  tags: readonly string[];
  imageCount: number;
};

/**
 * 순수 — 수정 전 · 뒤 → 바뀐 칸. 그릴 수 있는 값만 `changes` 로(제목 · 날짜 · 시각 · 중요도 · 사진 장 수),
 * 본문 · 태그 · 반복 규칙은 「바뀌었다」만 `fieldsChanged` 로(값은 남기지 않는다).
 * `after` 에 없는 칸은 이번 수정에서 건드리지 않은 칸이다.
 */
export function taskEditChanges(
  before: TaskEditSnapshot,
  after: Partial<TaskEditSnapshot>,
): { changes: ActivityChange[]; fieldsChanged: string[] } {
  const changes: ActivityChange[] = [];
  const fieldsChanged: string[] = [];
  if (after.title !== undefined && after.title !== before.title) {
    changes.push({ field: "title", before: before.title, after: after.title });
  }
  const beforeDate = tokyoDateOf(before.dueAt) ?? before.scheduledDate ?? null;
  if (after.dueAt !== undefined || after.scheduledDate !== undefined) {
    const afterDate =
      tokyoDateOf(after.dueAt !== undefined ? after.dueAt : before.dueAt) ??
      (after.scheduledDate !== undefined ? after.scheduledDate : before.scheduledDate) ??
      null;
    if (afterDate !== beforeDate) changes.push({ field: "due_date", before: beforeDate, after: afterDate });
  }
  if (after.timeLabel !== undefined && (after.timeLabel ?? null) !== (before.timeLabel ?? null)) {
    changes.push({ field: "time", before: before.timeLabel ?? null, after: after.timeLabel ?? null });
  }
  if (after.priority !== undefined && after.priority !== before.priority) {
    changes.push({ field: "priority", before: before.priority, after: after.priority });
  }
  if (after.imageCount !== undefined && after.imageCount !== before.imageCount) {
    changes.push({ field: "photos", before: before.imageCount, after: after.imageCount });
  }
  if (after.recurrenceRule !== undefined && (after.recurrenceRule ?? null) !== (before.recurrenceRule ?? null)) {
    fieldsChanged.push("repeat");
  }
  if (after.description !== undefined && (after.description || null) !== (before.description || null)) {
    fieldsChanged.push("description");
  }
  if (after.tags !== undefined && after.tags.join("\u0000") !== before.tags.join("\u0000")) {
    fieldsChanged.push("tags");
  }
  return { changes, fieldsChanged };
}

export function taskSnapshot(task: {
  title: string;
  dueAt: string | null;
  scheduledDate: string | null;
  timeLabel: string | null;
  priority: string;
  recurrenceRule: string | null;
  description: string | null;
  tags: readonly string[];
  imageUrls: readonly string[];
}): TaskEditSnapshot {
  return {
    title: task.title,
    dueAt: task.dueAt,
    scheduledDate: task.scheduledDate,
    timeLabel: task.timeLabel,
    priority: task.priority,
    recurrenceRule: task.recurrenceRule,
    description: task.description,
    tags: task.tags,
    imageCount: task.imageUrls.length,
  };
}
