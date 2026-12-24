/**
 * 유라 「업무 관리」 · 「업무일지」 로더(Y5-6b-2) — 내 할 일 · 할 일 한 건 · 프로젝트 · 내 업무일지 보내기 예약. 읽기만.
 *
 * 1. **아무것도 바꾸지 않는다.** 완료 · 순서 · 회차 기록 · 예약 상태 풀기 · 서명 주소 만들기를 부르지 않는다(테스트가 쓰기 0건을 확인한다).
 * 2. **보이는 범위 = 화면.** 화면 본체(`getVisibleTasks` · `getTaskDetail` · `getVisibleProjects` · `getProjectDetail`)를 그대로 부른다 —
 *    본체가 참여 범위(`getTaskScope`)로 좁히므로 `task.manage_any` · 운영자 예외로도 남의 할 일이 나오지 않는다.
 * 3. **오늘 · 지남 · 회차 판정은 공용 함수**(`task-predicates` · `task-directives` · `tasks-recurrence` · `tasks-today-progress`)만 쓴다.
 *    탭 안의 **정렬 · 묶음 순서**는 화면 컴포넌트(`tasks-workspace.tsx`) 안에만 있어 아래에 같은 규칙을 적었다 —
 *    `yura-tasks-real.test.tsx` 가 그 컴포넌트를 실제로 그려 줄 순서를 견준다.
 * 4. **읽기 실패는 던진다.** 본체는 참여 범위 · 참여자 · 이름 · 회차 · 완료 기록 · 섹션의 읽기 실패를 삼킨다(「없음」 처럼 보인다) —
 *    같은 조건의 확인 읽기로 가르고, 안 맞으면 한 번만 다시 읽는다(`news-loaders.ts` 와 같은 방식).
 *    한 번에 오는 줄 수(1,000)를 넘은 것은 실패가 아니라 `readCapped` 다.
 * 5. **나가는 글은 모두 가린 글이다**(`text-mask.ts`). 사진은 수만, 사람 · 예약 · 건물 id 와 손님 연락처는 내보내지 않는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-2 에서 정한 세부」.
 */
import "server-only";

import { getProjectDetail, getVisibleProjects, type ProjectSummary } from "@/lib/projects";
import type { AppSession } from "@/lib/session";
import { getSessionSupabaseClient } from "@/lib/supabase/server";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { myOwn, recvInstr, sentInstr } from "@/lib/task-directives";
import { anchorDateOf, dueDateOf, isActiveTask, isOpenOccurrenceOn, isOverdueOneOff, isTodayOneOff, isTomorrowOneOff, occursOn, overdueOccurrenceDatesOf, prioSort, showsOnTodayList } from "@/lib/task-predicates";
import {
  buildTaskScope,
  canManageAnyTask,
  getOccurrenceOrders,
  getOccurrenceStates,
  getTaskCompletions,
  getTaskDetail,
  getTaskScope,
  getVisibleTasks,
  tokyoDateOf,
  tokyoToday,
  type TaskCompletionRecord,
  type TaskRecord,
  type TaskScope,
  ymdShift,
} from "@/lib/tasks";
import { isStandardRecurrence, nextRecurringOccurrence, OCCURRENCE_STATE_WINDOW_DAYS, type OccurrenceState } from "@/lib/tasks-recurrence";
import { doneTodayEntries } from "@/lib/tasks-today-progress";
import { tokyoDayStart } from "@/lib/tokyo-date";
import type { YuraProjectRow, YuraReportScheduleRow, YuraTaskLinked, YuraTaskRow, YuraTasksLoaders, YuraTaskView } from "../tools/tasks-types";
import { screenLocalTime } from "./screen-time";
import { hostOnlyUrls, maskFree, maskShort } from "./text-mask";

/** 한 번에 오는 줄 수(PostgREST 기본 상한). */
const READ_MAX = 1000;
/** `.in(…)` 한 번에 넣는 id 수(주소 길이). */
const ID_CHUNK = 150;
/** 끝난 할 일을 읽는 창 — `src/lib/tasks.ts` 의 FINISHED_TASK_WINDOW_DAYS 와 같은 값(테스트가 견준다). */
export const TASKS_FINISHED_WINDOW_DAYS = 180;
/** 완료 기록을 읽는 창 — `getTaskCompletions` 와 같은 값. */
const COMPLETIONS_WINDOW_DAYS = 120;
/** 업무일지 예약을 되돌아보는 날 수. */
const REPORT_WINDOW_DAYS = 60;

// ── 확인 읽기 도우미(제안함 로더도 쓴다) ───────────────────────────────────────

type ReadResult = { data?: unknown; count?: number | null; error: unknown };
export function countedRead(result: ReadResult, what: string): number {
  if (result.error || typeof result.count !== "number") throw new Error(`yura_${what}_failed`);
  return result.count;
}
export function rowsRead<T>(result: ReadResult, what: string): T[] {
  if (result.error) throw new Error(`yura_${what}_failed`);
  return (result.data ?? []) as T[];
}
/** 본체가 실패를 삼켰다(확인 읽기에는 있는데 본체 결과에는 없다). */
export const swallowedRead = (what: string) => new Error(`yura_${what}_swallowed`);
/** 확인 읽기와 본체가 안 맞으면 한 번만 다시 읽는다 — 그 사이에 바뀐 것이면 두 번째에는 맞는다. */
export const retriedRead =
  <A extends unknown[], R>(load: (...args: A) => Promise<R>) =>
  async (...args: A): Promise<R> => {
    try {
      return await load(...args);
    } catch (error) {
      if (!(error instanceof Error) || !error.message.endsWith("_swallowed")) throw error;
      return load(...args);
    }
  };
const chunks = <T>(items: readonly T[]): T[][] => Array.from({ length: Math.ceil(items.length / ID_CHUNK) }, (_, index) => items.slice(index * ID_CHUNK, (index + 1) * ID_CHUNK));

/**
 * 가릴 글을 모아 한 번에 가린다 — `free` 는 자유 글(제목 · 메모), `short` 는 이름 · 태그 · 섹션 · 건물 · 방.
 * 짧은 글도 주소는 도메인만 남긴다(프로젝트 이름에 붙여 넣은 링크). 돌려준 함수는 `run()` 뒤에 부른다.
 */
export function maskBatch(session: AppSession) {
  const frees: string[] = [];
  const shorts: string[] = [];
  let freeOut: string[] = [];
  let shortOut: { text: string }[] = [];
  return {
    free(text: string | null | undefined): () => string {
      const at = frees.push(text ?? "") - 1;
      return () => freeOut[at] ?? "";
    },
    async run(): Promise<void> {
      [freeOut, shortOut] = await Promise.all([maskFree(session, frees), maskShort(session, shorts)]);
    },
    short(text: string | null | undefined): () => string {
      const at = shorts.push(hostOnlyUrls(text ?? "")) - 1;
      return () => shortOut[at]?.text ?? "";
    },
  };
}

// ── 참여 범위 ────────────────────────────────────────────────────────────────

/**
 * 화면의 참여 범위(`getTaskScope`)를 그대로 쓰되, 본체가 삼키는 읽기 실패를 가른다 —
 * 같은 조건으로 다시 읽어 공용 규칙(`buildTaskScope`)으로 만든 범위가 본체 범위에 다 들어 있어야 한다.
 */
async function checkedScope(session: AppSession): Promise<{ capped: boolean; scope: TaskScope }> {
  const organizationId = session.organization.id;
  const userId = session.user.id;
  const supabase = await getSessionSupabaseClient(session);
  const [scope, participants, projects] = await Promise.all([
    getTaskScope(session),
    supabase.from("task_participants").select("task_id, role, tasks!inner(project_id, organization_id)", { count: "exact" }).eq("user_id", userId).eq("tasks.organization_id", organizationId).limit(READ_MAX),
    supabase.from("project_participants").select("project_id, projects!inner(organization_id)", { count: "exact" }).eq("user_id", userId).eq("projects.organization_id", organizationId).limit(READ_MAX),
  ]);
  type PartRow = { role: string; task_id: string; tasks: { project_id: string | null } | { project_id: string | null }[] | null };
  const partRows = rowsRead<PartRow>(participants, "tasks_scope");
  const projectRows = rowsRead<{ project_id: string }>(projects, "tasks_scope");
  const memberProjectIds = projectRows.map((row) => row.project_id);
  let projectTaskIds: string[] = [];
  let capped = countedRead(participants, "tasks_scope") > partRows.length || countedRead(projects, "tasks_scope") > projectRows.length;
  if (memberProjectIds.length > 0) {
    const found = await supabase.from("tasks").select("id", { count: "exact" }).eq("organization_id", organizationId).in("project_id", memberProjectIds).limit(READ_MAX);
    projectTaskIds = rowsRead<{ id: string }>(found, "tasks_scope").map((row) => row.id);
    capped ||= countedRead(found, "tasks_scope") > projectTaskIds.length;
  }
  if (!capped) {
    const expected = buildTaskScope({
      memberProjectIds,
      participantRows: partRows.map((row) => ({ projectId: (Array.isArray(row.tasks) ? row.tasks[0] : row.tasks)?.project_id ?? null, role: row.role, taskId: row.task_id })),
      projectTaskIds,
    });
    if ([...expected.taskIds].some((id) => !scope.taskIds.has(id)) || [...expected.projectIds].some((id) => !scope.projectIds.has(id))) throw swallowedRead("tasks_scope");
  }
  return { capped, scope };
}

/**
 * 참여자를 직접 읽어 채운다 — 본체(`hydrate`)는 모든 할 일의 참여자를 한 번에 읽어, 1,000줄에서 잘리거나 실패하면
 * 보낸 지시가 「내 할 일」 로 섞인다(지시 · 공유 판정이 참여자에 달렸다). 할 일을 나눠, 묶음 안에서도 끝까지 이어 읽고,
 * 센 수만큼 못 모으면 던진다(잘린 채로 분류하지 않는다). 이름은 줄을 만들 때 채운다(`taskRows`).
 */
async function withParticipants(session: AppSession, tasks: readonly TaskRecord[]): Promise<TaskRecord[]> {
  const supabase = await getSessionSupabaseClient(session);
  type Row = { is_first_recipient: boolean; role: string; task_id: string; user_id: string };
  const parts = await Promise.all(
    chunks(tasks.map((task) => task.id)).map(async (ids) => {
      const out: Row[] = [];
      for (;;) {
        const page = await supabase
          .from("task_participants")
          .select("task_id, user_id, role, is_first_recipient, tasks!inner(organization_id)", { count: "exact" })
          .eq("tasks.organization_id", session.organization.id)
          .in("task_id", ids)
          .order("task_id", { ascending: true })
          .order("user_id", { ascending: true })
          .range(out.length, out.length + READ_MAX - 1);
        const rows = rowsRead<Row>(page, "tasks_participants");
        out.push(...rows);
        if (out.length >= countedRead(page, "tasks_participants")) return out;
        if (rows.length === 0) throw swallowedRead("tasks_participants");
      }
    }),
  );
  const names = new Map(tasks.flatMap((task) => task.participants.map((person) => [person.userId, person.name] as const)));
  const byTask = new Map<string, TaskRecord["participants"]>();
  for (const row of parts.flat()) {
    const list = byTask.get(row.task_id) ?? [];
    list.push({ isFirstRecipient: row.is_first_recipient, name: names.get(row.user_id) ?? "", role: row.role, userId: row.user_id });
    byTask.set(row.task_id, list);
  }
  return tasks.map((task) => ({ ...task, participants: byTask.get(task.id) ?? [] }));
}

/** 이름 확인 — 본체는 이름 읽기 실패를 빈 이름으로 준다. 이름이 있는 사람인데 비었으면 던진다. */
async function assertNames(session: AppSession, people: readonly { id: string; name: string }[]): Promise<void> {
  const ids = [...new Set(people.map((person) => person.id))];
  if (ids.length === 0) return;
  const names = await profileNames(session, ids);
  if (people.some((person) => !person.name && names.get(person.id))) throw swallowedRead("tasks_names");
}
async function profileNames(session: AppSession, ids: readonly string[]): Promise<Map<string, string>> {
  const supabase = await getSessionSupabaseClient(session);
  const names = new Map<string, string>();
  for (const part of chunks(ids)) {
    for (const row of rowsRead<{ id: string; name: string | null }>(await supabase.from("profiles").select("id, name").in("id", part).limit(part.length), "tasks_names")) names.set(row.id, row.name ?? "");
  }
  return names;
}

// ── 회차 · 완료 기록 ─────────────────────────────────────────────────────────

type Occurrences = { orderOf: (taskId: string, date: string) => number | null; resolved: (taskId: string) => ReadonlySet<string>; stateOf: (taskId: string, date: string) => OccurrenceState | undefined };

/** 회차 기록 · 회차 순서 — 본체는 실패하면 빈 목록을 줘서 끝낸 회차가 모두 「밀림」 이 된다. 보이는 반복 할 일로 수를 맞춘다. */
async function checkedOccurrences(session: AppSession, tasks: readonly TaskRecord[], today: string): Promise<Occurrences> {
  const organizationId = session.organization.id;
  const recurring = tasks.filter((task) => isStandardRecurrence(task.recurrenceRule)).map((task) => task.id);
  const states = new Map<string, Map<string, OccurrenceState>>();
  const orders = new Map<string, number>();
  if (recurring.length > 0) {
    const supabase = await getSessionSupabaseClient(session);
    const since = ymdShift(today, -OCCURRENCE_STATE_WINDOW_DAYS);
    const [stateRows, orderRows, checks] = await Promise.all([
      getOccurrenceStates(session),
      getOccurrenceOrders(session),
      Promise.all(
        chunks(recurring).map(async (part) => {
          const [state, order] = await Promise.all([
            supabase.from("task_occurrence_state").select("task_id", { count: "exact", head: true }).eq("organization_id", organizationId).in("task_id", part).gte("occurrence_date", since),
            supabase.from("task_occurrence_order").select("task_id", { count: "exact", head: true }).eq("organization_id", organizationId).in("task_id", part).gte("occurrence_date", since),
          ]);
          return [countedRead(state, "tasks_occurrences"), countedRead(order, "tasks_occurrences")] as const;
        }),
      ),
    ]);
    const mine = new Set(recurring);
    const have = (rows: readonly { taskId: string }[]) => rows.filter((row) => mine.has(row.taskId)).length;
    if (have(stateRows) < checks.reduce((sum, [count]) => sum + count, 0) || have(orderRows) < checks.reduce((sum, [, count]) => sum + count, 0)) throw swallowedRead("tasks_occurrences");
    for (const row of stateRows) states.set(row.taskId, (states.get(row.taskId) ?? new Map()).set(row.occurrenceDate, row.state));
    for (const row of orderRows) orders.set(`${row.taskId}|${row.occurrenceDate}`, row.sortOrder);
  }
  return {
    orderOf: (taskId, date) => orders.get(`${taskId}|${date}`) ?? null,
    resolved: (taskId) => new Set(states.get(taskId)?.keys() ?? []),
    stateOf: (taskId, date) => states.get(taskId)?.get(date),
  };
}

/**
 * 완료 기록 — 본체는 읽기 실패를 빈 목록으로, 참여 범위 읽기의 실패를 빠진 줄로 만든다. 같은 창의 기록을 직접 읽어
 * (할 일, 날짜)마다 완료가 다시 열기보다 많은 것이 본체 결과에 다 있는지 본다.
 */
async function checkedCompletions(session: AppSession, scope: TaskScope, today: string): Promise<TaskCompletionRecord[]> {
  const supabase = await getSessionSupabaseClient(session);
  const since = new Date(tokyoDayStart(ymdShift(today, -COMPLETIONS_WINDOW_DAYS))).toISOString();
  type Row = { created_at: string | null; task_id: string; update_type: string };
  const [found, parts] = await Promise.all([
    getTaskCompletions(session),
    Promise.all(
      chunks([...scope.taskIds]).map(async (part) =>
        rowsRead<Row>(
          await supabase
            .from("task_updates")
            .select("task_id, update_type, created_at, tasks!inner(organization_id)")
            .eq("tasks.organization_id", session.organization.id)
            .in("task_id", part)
            .in("update_type", ["completed", "reopened"])
            .gte("created_at", since)
            .limit(READ_MAX),
          "tasks_completions",
        ),
      ),
    ),
  ]);
  const have = new Set(found.map((row) => `${row.taskId}|${row.day}`));
  // 줄 상한에 걸린 묶음은 완료와 다시 열기의 짝이 끊겨 견줄 수 없다 — 하나도 없을 때만 실패로 본다(본체는 스스로 끝까지 이어 읽는다).
  const whole = parts.filter((rows) => rows.length < READ_MAX);
  const net = new Map<string, number>();
  for (const row of whole.flat()) {
    const key = `${row.task_id}|${tokyoDateOf(row.created_at) ?? ""}`;
    net.set(key, (net.get(key) ?? 0) + (row.update_type === "completed" ? 1 : -1));
  }
  const capped = whole.length < parts.length;
  if ((capped && found.length === 0) || [...net].some(([key, count]) => count > 0 && !have.has(key))) throw swallowedRead("tasks_completions");
  return found;
}

// ── 화면의 탭 ────────────────────────────────────────────────────────────────

type Board = { capped: boolean; completions: TaskCompletionRecord[]; occurrences: Occurrences; tasks: TaskRecord[]; today: string };
/** 한 줄 — 반복이면 어느 날짜의 회차로 그리는지, 완료 탭이면 완료 기록. */
type Picked = { completion?: TaskCompletionRecord; date?: string; task: TaskRecord };

async function loadBoard(session: AppSession): Promise<Board> {
  const organizationId = session.organization.id;
  const { capped, scope } = await checkedScope(session);
  const today = tokyoToday();
  const supabase = await getSessionSupabaseClient(session);
  const since = new Date(tokyoDayStart(ymdShift(today, -TASKS_FINISHED_WINDOW_DAYS))).toISOString();
  const inWindow = `status.eq.open,status.eq.in_progress,completed_at.gte.${since},created_at.gte.${since}`;
  const [visible, expected] = await Promise.all([
    getVisibleTasks(session),
    Promise.all(chunks([...scope.taskIds]).map((part) => supabase.from("tasks").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).in("id", part).is("deleted_at", null).or(inWindow))),
  ]);
  const missing = visible.length < expected.reduce((sum, count) => sum + countedRead(count, "tasks"), 0);
  if (missing) {
    // 본체는 회사의 할 일을 읽고 나서 내 것만 남긴다 — 회사 할 일이 줄 상한을 넘으면 내 것이 빠진다(실패가 아니라 일부). 안 넘는데 빠졌으면 읽기 실패다.
    const all = await supabase.from("tasks").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).is("deleted_at", null).or(inWindow);
    if (countedRead(all, "tasks") <= READ_MAX) throw swallowedRead("tasks");
  }
  const [tasks, occurrences, completions] = await Promise.all([withParticipants(session, visible), checkedOccurrences(session, visible, today), checkedCompletions(session, scope, today)]);
  return { capped: capped || missing, completions, occurrences, tasks, today };
}

const oldestFirst = (a: TaskRecord, b: TaskRecord) => a.createdAt.localeCompare(b.createdAt);
/** 손으로 정한 순서가 먼저(작은 수부터), 없으면 `fallback` — 화면의 `orderSort` · `inboxOrderSort` · `mergeByDateOrder` 가 같은 틀이다. */
const byManualOrder = (orderOf: (task: TaskRecord) => number | null, fallback: (a: TaskRecord, b: TaskRecord) => number) => (a: TaskRecord, b: TaskRecord) => {
  const [x, y] = [orderOf(a), orderOf(b)];
  if (x !== null && y !== null && x !== y) return x - y;
  if ((x === null) !== (y === null)) return x === null ? 1 : -1;
  return fallback(a, b);
};
const orderSort = byManualOrder((task) => task.sortOrder, (a, b) => prioSort(a, b) || oldestFirst(a, b));
const inboxSort = byManualOrder((task) => task.sortOrder, oldestFirst);
const byDueThenPrio = (a: TaskRecord, b: TaskRecord) => (dueDateOf(a) ?? "9999").localeCompare(dueDateOf(b) ?? "9999") || prioSort(a, b);
const byTimeThenPrio = (a: TaskRecord, b: TaskRecord) => (a.timeLabel ?? "99").localeCompare(b.timeLabel ?? "99") || prioSort(a, b);

/** 화면(`tasks-workspace.tsx`)의 탭마다 그리는 줄 — 같은 순서로. */
function screenViews(board: Board, me: string) {
  const { completions, occurrences, today } = board;
  const { orderOf, resolved, stateOf } = occurrences;
  // 프로젝트 할 일은 프로젝트 탭에만, 보낸 지시는 지시 탭에만 있다.
  const personal = board.tasks.filter((task) => !task.projectId);
  const mine = personal.filter((task) => myOwn(task, me));
  const merge = (oneOff: TaskRecord[], recurring: TaskRecord[], date: string) =>
    [...oneOff.sort(orderSort), ...recurring.sort(orderSort)].sort(byManualOrder((task) => (isStandardRecurrence(task.recurrenceRule) ? orderOf(task.id, date) : task.sortOrder), prioSort));

  const tomorrow = ymdShift(today, 1);
  const todayOf = (list: TaskRecord[]) => [
    ...list.filter((task) => isOverdueOneOff(task, today)).sort(orderSort),
    ...merge(list.filter((task) => isTodayOneOff(task, today)), list.filter((task) => showsOnTodayList(task, today, stateOf, resolved(task.id))), today),
  ];
  const todayRows = todayOf(mine);
  const tomorrowRows = merge(mine.filter((task) => isTomorrowOneOff(task, today)), mine.filter((task) => isOpenOccurrenceOn(task, tomorrow, stateOf)), tomorrow);
  const inboxRows = mine.filter(isActiveTask).sort(inboxSort);
  const received = personal.filter((task) => recvInstr(task, me));
  const sent = personal.filter((task) => sentInstr(task, me));
  const directiveRows = (list: TaskRecord[], splitOverdue: boolean) => {
    const overdue = splitOverdue ? list.filter((task) => isOverdueOneOff(task, today)) : [];
    const rest = list.filter((task) => !overdue.includes(task));
    return [
      ...overdue.sort(byDueThenPrio),
      ...rest.filter((task) => task.status === "open").sort(byDueThenPrio),
      ...rest.filter((task) => task.status === "in_progress").sort(byDueThenPrio),
      ...rest.filter((task) => task.status === "completed").sort((a, b) => (b.completedAt ?? "").localeCompare(a.completedAt ?? "")),
    ];
  };
  // 완료 탭은 완료 **기록** 기준이다 — 반복은 끝내도 줄의 상태가 바뀌지 않는다. 보낸 지시를 상대가 끝낸 것은 내 완료가 아니다.
  const loggedIds = new Set(completions.map((row) => row.taskId));
  const byId = new Map([...mine, ...board.tasks.filter((task) => task.projectId && (task.status === "completed" || loggedIds.has(task.id)))].map((task) => [task.id, task]));
  const completed = completions
    .flatMap((completion): Picked[] => {
      const task = byId.get(completion.taskId);
      return task && !(sentInstr(task, me) && completion.byUserId !== me) ? [{ completion, task }] : [];
    })
    .sort((a, b) => b.completion!.day.localeCompare(a.completion!.day) || b.completion!.at.localeCompare(a.completion!.at));

  // 화면의 「오늘 완료」 고리는 프로젝트 할 일을 세지 않는다 — 「오늘 몇 개 끝냈어」 에 답하도록 내가 끝낸 프로젝트 할 일을 따로 센다.
  // 구성원으로만 보는 할 일은 완료 기록이 읽기 정책에 가려져, 할 일 줄의 완료 칸도 본다(반복은 줄에 남지 않아 셀 수 없다).
  const projectDone = new Set([
    ...completions.filter((row) => row.day === today && row.byUserId === me && byId.get(row.taskId)?.projectId).map((row) => row.taskId),
    ...board.tasks.filter((task) => task.projectId && task.status === "completed" && task.completedByUserId === me && tokyoDateOf(task.completedAt) === today).map((task) => task.id),
  ]);

  const plain = (tasks: TaskRecord[], date?: string): Picked[] => tasks.map((task) => ({ date, task }));
  return {
    counts: {
      doneToday: doneTodayEntries(mine, completions, today, { isMine: () => true, isRecurring: (task) => isStandardRecurrence(task.recurrenceRule) }).length,
      doneTodayInProjectsByMe: projectDone.size,
      inbox: inboxRows.length,
      receivedUnconfirmed: received.filter((task) => task.status === "open").length,
      sentOpen: sent.filter((task) => task.status !== "completed").length,
      today: todayRows.length,
      tomorrow: tomorrowRows.length,
    },
    // 참여자 줄로만 가른다 — `task.manage_any` 가 있으면 줄의 `notParticipant` 가 꺼져 있어 그것으로는 남의 일을 못 거른다.
    projectToday: () => plain(todayOf(board.tasks.filter((task) => task.projectId && myOwn(task, me) && task.participants.some((person) => person.userId === me)))),
    rowsOf(view: YuraTaskView, date: string | null): Picked[] {
      switch (view) {
        case "today":
          return plain(todayRows);
        case "tomorrow":
          return plain(tomorrowRows, tomorrow);
        case "inbox":
          return plain(inboxRows);
        case "received":
          return plain(directiveRows(received, true));
        case "sent":
          return plain(directiveRows(sent, false));
        case "completed":
          return completed;
        case "date":
          return date ? plain(mine.filter((task) => isActiveTask(task) && occursOn(task, date)).sort(byTimeThenPrio), date) : [];
      }
    },
  };
}

// ── 줄 만들기 ────────────────────────────────────────────────────────────────

const isUnknownLink = (task: TaskRecord) => {
  const linked = task.resolvedContext;
  if (!linked) return false;
  return (linked.propertyId !== null && !linked.propertyName) || (linked.roomId !== null && !linked.roomLabel) || (!linked.propertyName && !linked.roomLabel && !linked.guestName);
};

async function taskRows(session: AppSession, picked: readonly Picked[], board: { occurrences: Occurrences; today: string }, sections: ReadonlyMap<string, string> = new Map()): Promise<YuraTaskRow[]> {
  if (picked.length === 0) return [];
  const me = session.user.id;
  // 이름은 직접 읽는다 — 본체의 이름은 읽기 실패 · 줄 상한에 빈 이름이 된다.
  const names = await profileNames(session, [...new Set(picked.flatMap(({ task }) => [task.createdByUserId, ...task.participants.map((person) => person.userId)]))]);
  const projectIds = [...new Set(picked.flatMap(({ task }) => (task.projectId ? [task.projectId] : [])))];
  const projects = new Map<string, string>();
  if (projectIds.length > 0) {
    const supabase = await getSessionSupabaseClient(session);
    const found = await supabase.from("projects").select("id, title").eq("organization_id", session.organization.id).in("id", projectIds).limit(projectIds.length);
    for (const row of rowsRead<{ id: string; title: string }>(found, "tasks_projects")) projects.set(row.id, row.title);
  }
  const mask = maskBatch(session);
  const build = picked.map(({ completion, date, task }) => {
    const recurring = isStandardRecurrence(task.recurrenceRule);
    const shown = recurring ? (completion ? null : (date ?? nextRecurringOccurrence(task.recurrenceRule, anchorDateOf(task), board.today))) : anchorDateOf(task);
    // 구성원으로만 보는 할 일 — 회차 기록이 읽기 정책에 가려져, 끝낸 회차도 「열림 · 밀림」 으로 보인다. 그래서 두 칸을 모름으로 둔다.
    const notParticipant = Boolean(task.projectId) && !canManageAnyTask(session) && !task.participants.some((person) => person.userId === me);
    // 반복 줄은 그 회차의 상태를 말한다(할 일의 상태는 회차를 끝내도 바뀌지 않는다).
    const occurrence = !recurring || (notParticipant && !completion) ? null : completion ? "completed" : shown ? (board.occurrences.stateOf(task.id, shown) ?? "open") : null;
    const doneAt = completion?.at ?? task.completedAt;
    const linked = task.resolvedContext;
    const text = {
      author: mask.short(names.get(task.createdByUserId)),
      building: mask.short(linked?.propertyName),
      guest: mask.short(linked?.guestName),
      note: mask.free(task.description),
      people: task.participants.filter((person) => person.userId !== task.createdByUserId && person.userId !== me).map((person) => mask.short(names.get(person.userId))),
      project: mask.short(task.projectId ? projects.get(task.projectId) : ""),
      room: mask.short(linked?.roomLabel),
      section: mask.short(task.sectionId ? sections.get(task.sectionId) : ""),
      tags: task.tags.map((tag) => mask.short(tag)),
      title: mask.free(task.title),
    };
    return (): YuraTaskRow => ({
      author: text.author(),
      completedAt: doneAt ? screenLocalTime(doneAt) : null,
      completedByMe: (completion ? completion.byUserId : task.completedByUserId) === me,
      completedDay: completion?.day ?? null,
      date: shown,
      dateKind: !shown ? null : recurring ? "occurrence" : dueDateOf(task) ? "due" : "scheduled",
      directive: task.isDirective,
      id: task.id,
      imageCount: task.imageUrls.length,
      linked: linked ? ({ building: text.building(), checkIn: linked.checkinDate, checkOut: linked.checkoutDate, guest: text.guest(), room: text.room(), unknown: isUnknownLink(task) } satisfies YuraTaskLinked) : null,
      mine: task.createdByUserId === me,
      note: text.note(),
      notParticipant,
      occurrence,
      overdue: isOverdueOneOff(task, board.today),
      overdueOccurrences: recurring && notParticipant ? null : isActiveTask(task) ? overdueOccurrenceDatesOf(task, board.today, board.occurrences.resolved(task.id)).length : 0,
      people: text.people.map((name) => name()).filter(Boolean),
      priority: task.priority,
      project: text.project(),
      projectHidden: Boolean(task.projectId) && !projects.has(task.projectId ?? ""),
      recurrence: task.recurrenceRule,
      section: text.section(),
      startDate: recurring ? anchorDateOf(task) : null,
      status: task.status,
      tags: text.tags.map((tag) => tag()).filter(Boolean),
      time: task.timeLabel,
      title: text.title(),
    });
  });
  await mask.run();
  return build.map((row) => row());
}

// ── 프로젝트 ─────────────────────────────────────────────────────────────────

type ProjectSource = Pick<ProjectSummary, "id" | "title" | "description" | "isShared" | "members" | "viewerRole">;
type ProjectCounts = { completed: number; total: number } | null;

/** 구성원 확인 — 본체는 실패하면 구성원 없음 · 자리 「member」 로 준다. 돌려주는 값 = 줄 상한을 넘어 일부만이다. */
async function membersPartial(session: AppSession, projects: readonly ProjectSource[]): Promise<boolean> {
  const supabase = await getSessionSupabaseClient(session);
  const expected = countedRead(
    await supabase.from("project_participants").select("project_id, projects!inner(organization_id)", { count: "exact", head: true }).eq("projects.organization_id", session.organization.id).in("project_id", projects.map((project) => project.id)),
    "tasks_members",
  );
  if (projects.reduce((sum, project) => sum + project.members.length, 0) >= expected) return false;
  if (expected > READ_MAX) return true;
  throw swallowedRead("tasks_members");
}

async function projectRows(session: AppSession, projects: readonly ProjectSource[], partial: boolean, countsOf: (project: ProjectSource) => ProjectCounts): Promise<YuraProjectRow[]> {
  await assertNames(session, projects.flatMap((project) => project.members.map((member) => ({ id: member.userId, name: member.name }))));
  const mask = maskBatch(session);
  const build = projects.map((project) => {
    const text = { members: project.members.map((member) => mask.short(member.name)), note: mask.free(project.description), title: mask.short(project.title) };
    const counts = countsOf(project);
    const known = project.members.some((member) => member.userId === session.user.id);
    return (): YuraProjectRow => ({
      completedTasks: counts?.completed ?? null,
      id: project.id,
      members: text.members.map((name) => name()).filter(Boolean),
      membersUnknown: partial,
      note: text.note(),
      role: known ? project.viewerRole : "",
      shared: project.isShared,
      title: text.title(),
      totalTasks: counts?.total ?? null,
    });
  });
  await mask.run();
  return build.map((row) => row());
}

const loaders: YuraTasksLoaders = {
  async tasksMine(session, { date, limit, projectLimit, view }) {
    const board = await loadBoard(session);
    const screen = screenViews(board, session.user.id);
    const rows = screen.rowsOf(view, date);
    const resolved = (state: OccurrenceState) => rows.filter(({ date: day, task }) => day && isStandardRecurrence(task.recurrenceRule) && board.occurrences.stateOf(task.id, day) === state).length;
    const resolvedOccurrences = { completed: resolved("completed"), moved: resolved("moved"), skipped: resolved("skipped") };
    const base = { counts: screen.counts, matched: rows.length, readCapped: board.capped, resolvedOccurrences, today: board.today };
    const shown = rows.slice(0, limit);
    if (projectLimit === undefined) return { ...base, rows: await taskRows(session, shown, board) };
    // 이름 · 가리기를 한 번에 하려고 두 목록을 붙여 줄로 만든 뒤 나눈다(늘어나는 읽기는 프로젝트 제목 하나).
    const inProjects = screen.projectToday();
    const lines = await taskRows(session, [...shown, ...inProjects.slice(0, projectLimit)], board);
    return { ...base, projectToday: { matched: inProjects.length, rows: lines.slice(shown.length) }, rows: lines.slice(0, shown.length) };
  },

  async tasksTask(session, { id, updatesLimit }) {
    const { scope } = await checkedScope(session);
    const supabase = await getSessionSupabaseClient(session);
    const organizationId = session.organization.id;
    const [found, check] = await Promise.all([getTaskDetail(session, id), supabase.from("tasks").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("id", id).is("deleted_at", null)]);
    const exists = countedRead(check, "tasks_task") > 0;
    if (!found) {
      if (exists && scope.taskIds.has(id)) throw swallowedRead("tasks_task");
      return null;
    }
    const [task] = await withParticipants(session, [found]);
    if (!task) return null;
    const today = tokyoToday();
    // 업데이트는 직접 읽는다 — 본체는 실패를 「기록 없음」 으로 삼키고, 줄 상한을 넘으면 최근 것이 빠진다.
    const [occurrences, log] = await Promise.all([
      checkedOccurrences(session, [task], today),
      supabase
        .from("task_updates")
        .select("body, created_at, created_by_user_id, image_urls, update_type, tasks!inner(organization_id)", { count: "exact" })
        .eq("tasks.organization_id", organizationId)
        .eq("task_id", id)
        .order("created_at", { ascending: false })
        .limit(updatesLimit),
    ]);
    const updates = rowsRead<{ body: string | null; created_at: string; created_by_user_id: string | null; image_urls: string[] | null; update_type: string }>(log, "tasks_updates").reverse();
    const names = await profileNames(session, [...new Set(updates.flatMap((update) => (update.created_by_user_id ? [update.created_by_user_id] : [])))]);
    const sections = new Map<string, string>();
    if (task.sectionId) {
      const section = await supabase.from("project_sections").select("id, title, projects!inner(organization_id)").eq("projects.organization_id", organizationId).eq("id", task.sectionId).limit(1);
      for (const row of rowsRead<{ id: string; title: string }>(section, "tasks_sections")) sections.set(row.id, row.title);
    }
    const [row] = await taskRows(session, [{ task }], { occurrences, today }, sections);
    if (!row) return null;
    const mask = maskBatch(session);
    const build = updates.map((update) => {
      const author = mask.short(update.created_by_user_id ? names.get(update.created_by_user_id) : "");
      // 사람이 쓴 글은 메모뿐이다 — 다른 종류의 본문은 앱이 적은 값(바뀐 상태 · 회차 날짜)이라 글로 넘기지 않는다.
      const body = mask.free(update.update_type === "note" ? update.body : "");
      return () => ({
        at: screenLocalTime(update.created_at),
        author: author(),
        body: body(),
        imageCount: update.image_urls?.length ?? 0,
        mine: update.created_by_user_id === session.user.id,
        statusTo: update.update_type === "status_changed" ? (update.body === "in_progress" ? "in_progress" : "open") : null,
        type: update.update_type,
      });
    });
    await mask.run();
    return { task: row, updates: build.map((update) => update()), updatesTotal: countedRead(log, "tasks_updates") };
  },

  async tasksProjects(session, { limit }) {
    const { capped, scope } = await checkedScope(session);
    if (scope.projectIds.size === 0) return { readCapped: capped, rows: [], total: 0 };
    const organizationId = session.organization.id;
    const supabase = await getSessionSupabaseClient(session);
    const ids = [...scope.projectIds];
    const [projects, checks, tasks] = await Promise.all([
      getVisibleProjects(session),
      Promise.all(chunks(ids).map((part) => supabase.from("projects").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).in("id", part))),
      supabase.from("tasks").select("project_id, status", { count: "exact" }).eq("organization_id", organizationId).in("project_id", ids).is("deleted_at", null).limit(READ_MAX),
    ]);
    const total = checks.reduce((sum, check) => sum + countedRead(check, "tasks_projects"), 0);
    // 본체는 회사의 프로젝트를 읽고 나서 내 것만 남긴다 — 회사 프로젝트가 줄 상한을 넘으면 일부만 온다.
    const short = projects.length < total;
    if (short) {
      const all = countedRead(await supabase.from("projects").select("id", { count: "exact", head: true }).eq("organization_id", organizationId), "tasks_projects");
      if (all <= READ_MAX) throw swallowedRead("tasks_projects");
    }
    if (projects.length === 0) return { readCapped: capped || short, rows: [], total };
    const taskRowsFound = rowsRead<{ project_id: string | null; status: string }>(tasks, "tasks_projects");
    const countsCapped = countedRead(tasks, "tasks_projects") > taskRowsFound.length;
    const shown = projects.slice(0, limit);
    const partial = await membersPartial(session, projects);
    const rows = await projectRows(session, shown, partial, (project) => {
      const expected = taskRowsFound.filter((row) => row.project_id === project.id);
      const found = projects.find((item) => item.id === project.id);
      // 본체가 할 일 수 읽기 실패를 삼키면 0 이 된다 — 직접 센 수와 다르면 모름.
      if (countsCapped || !found || found.totalTasks !== expected.length) return null;
      return { completed: found.completedTasks, total: found.totalTasks };
    });
    return { readCapped: capped || short, rows, total };
  },

  async tasksProject(session, { id, limit }) {
    const { scope } = await checkedScope(session);
    const organizationId = session.organization.id;
    const supabase = await getSessionSupabaseClient(session);
    const [project, exists, sections, taskCount] = await Promise.all([
      getProjectDetail(session, id),
      supabase.from("projects").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("id", id),
      supabase.from("project_sections").select("id, projects!inner(organization_id)", { count: "exact", head: true }).eq("projects.organization_id", organizationId).eq("project_id", id),
      supabase.from("tasks").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("project_id", id).is("deleted_at", null),
    ]);
    const found = countedRead(exists, "tasks_project") > 0;
    if (!project) {
      if (found && scope.projectIds.has(id)) throw swallowedRead("tasks_project");
      return null;
    }
    const taskTotal = countedRead(taskCount, "tasks_project");
    const readCapped = project.tasks.length < taskTotal;
    if (readCapped && taskTotal <= READ_MAX) throw swallowedRead("tasks_project");
    if (project.sections.length < Math.min(countedRead(sections, "tasks_sections"), READ_MAX)) throw swallowedRead("tasks_sections");
    const today = tokyoToday();
    const [partial, occurrences] = await Promise.all([membersPartial(session, [project]), checkedOccurrences(session, project.tasks, today)]);
    // 화면 순서: 섹션 밖 → 섹션 순서. 섹션 안은 본체가 준 순서 그대로.
    const unsectioned = project.tasks.filter((task) => !task.sectionId);
    const grouped = project.sections.map((section) => ({ section, tasks: project.tasks.filter((task) => task.sectionId === section.id) }));
    const ordered = [...unsectioned, ...grouped.flatMap((group) => group.tasks)];
    const isDone = (task: TaskRecord) => task.status === "completed";
    const mask = maskBatch(session);
    const titles = project.sections.map((section) => mask.short(section.title));
    const [rows, [row]] = await Promise.all([
      withParticipants(session, ordered.slice(0, limit)).then((tasks) => taskRows(session, tasks.map((task) => ({ task })), { occurrences, today }, new Map(project.sections.map((section) => [section.id, section.title])))),
      projectRows(session, [project], partial, () => (readCapped ? null : { completed: project.tasks.filter(isDone).length, total: taskTotal })),
      mask.run(),
    ]);
    if (!row) return null;
    return {
      project: row,
      readCapped,
      sections: grouped.map((group, index) => ({ completed: group.tasks.filter(isDone).length, title: titles[index]?.() ?? "", total: group.tasks.length })),
      taskTotal,
      tasks: rows,
      unsectioned: unsectioned.length,
    };
  },

  async tasksReportSchedule(session, { limit }) {
    const from = ymdShift(tokyoToday(), -REPORT_WINDOW_DAYS);
    // 화면 액션(`listReportSchedules`)은 읽기 실패를 삼켜 같은 조건으로 직접 읽는다 — 본문 · 실패 글은 읽지도 않는다.
    const found = await getSupabaseServiceClient()
      .from("task_report_schedules")
      .select("report_date, status, send_at, sent_at")
      .eq("user_id", session.user.id)
      .eq("organization_id", session.organization.id)
      .neq("status", "cancelled")
      .gte("report_date", from)
      .order("report_date", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(READ_MAX);
    const latest = new Map<string, YuraReportScheduleRow>();
    for (const row of rowsRead<{ report_date: string; send_at: string | null; sent_at: string | null; status: string }>(found, "tasks_report")) {
      if (latest.has(row.report_date)) continue;
      latest.set(row.report_date, { date: row.report_date, sendAt: row.send_at ? screenLocalTime(row.send_at) : null, sentAt: row.sent_at ? screenLocalTime(row.sent_at) : null, status: row.status as YuraReportScheduleRow["status"] });
    }
    return { from, rows: [...latest.values()].slice(0, limit), total: latest.size };
  },
};

export const tasksLoaders: YuraTasksLoaders = {
  tasksMine: retriedRead(loaders.tasksMine),
  tasksProject: retriedRead(loaders.tasksProject),
  tasksProjects: retriedRead(loaders.tasksProjects),
  tasksReportSchedule: loaders.tasksReportSchedule,
  tasksTask: retriedRead(loaders.tasksTask),
};
