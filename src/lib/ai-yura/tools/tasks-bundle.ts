/**
 * 유라 「업무 관리」 · 「업무일지」 묶음(Y5-6b-2) — 내 할 일 · 할 일 한 건 · 프로젝트 · 내 업무일지 보내기 예약. 읽기만.
 *
 * - **회사가 켠 기능에만 있다.** 새 회사의 기본은 꺼짐 — 꺼진 회사에는 묶음 이름도 실리지 않고, 직접 불러도 실행 전에 거절한다.
 *   업무일지는 업무 관리와 스위치가 달라 묶음도 따로다(켜지 않은 회사의 모델에 이름이 보이지 않게).
 * - 보이는 범위 = 화면. 할 일은 참여자에게만, 프로젝트는 구성원에게만 — `task.manage_any` 로도 넓어지지 않는다. 사람을 고르는 입력이 없다.
 * - 글(제목 · 메모 · 업데이트 · 이름 · 태그 · 프로젝트 · 섹션 · 건물 · 방 · 손님)은 `material` 안에만 — 로더가 가리고 여기서 자른다.
 * - 사진은 수만. 사람 · 예약 · 건물 id 와 손님 연락처, 일지 본문 · 보내기 실패 글은 넘기지 않는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-2 에서 정한 세부」.
 */
import { hasAdminWebAccess } from "@/config/capabilities";
import { type FeatureKey, sessionHasFeature } from "@/config/features";
import { hasOrganizationContext } from "@/lib/session-context";
import { isUuid, type YuraEvidenceRef } from "../chat/chat-model";
import { isDateKey, refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { cleanLabel, cutText } from "./outside-text";
import type { YuraProjectRow, YuraTaskRow, YuraTasksMine, YuraTaskView } from "./tasks-types";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolLoaders, YuraToolResult } from "./types";

/** 목록 도구가 넘기는 줄 수(나머지는 수만). */
export const TASKS_LIST_MAX = 20;
/** 프로젝트 한 건에서 넘기는 할 일 줄 수 · 할 일 한 건에서 넘기는 업데이트 수(최근 것). */
export const TASKS_PROJECT_TASKS_MAX = 30;
export const TASKS_UPDATES_MAX = 20;
/** 목록의 메모 앞부분 · 한 건의 메모 · 업데이트 글 · 제목 · 이름의 글자 상한. */
export const TASKS_PREVIEW_MAX = 160;
export const TASKS_BODY_MAX = 4000;
export const TASKS_UPDATE_MAX = 500;
export const TASKS_TITLE_MAX = 120;
export const TASKS_NAME_MAX = 40;

const VIEWS = ["today", "tomorrow", "inbox", "received", "sent", "date", "completed"] as const satisfies readonly YuraTaskView[];
const READ = { capability: "own", guard: "loader", outside: "none", permissionSource: "own", risk: "read", secretOutput: false } as const;
const NO_INPUT = { additionalProperties: false, properties: {}, type: "object" } as const;
const ID_INPUT = { additionalProperties: false, properties: { id: { type: "string" } }, required: ["id"], type: "object" } as const;
const HREF = { admin: "/admin/tasks", mobile: "/mobile/tasks", project: "/mobile/tasks/projects" } as const;

const compact = <T extends Record<string, unknown>>(row: T) =>
  Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined && value !== "" && value !== false && value !== 0)) as Partial<T>;

/** 바깥 글 — 칸마다 `[글, 상한]`. 잘렸으면 `<칸>Cut: true`. 글이 하나도 없으면 칸 자체가 없다. */
function material(fields: Record<string, readonly [string | null | undefined, number]>) {
  const out: Record<string, string | true> = {};
  for (const [key, [raw, max]] of Object.entries(fields)) {
    if (!raw) continue;
    const { cut, text } = cutText(raw, max);
    if (!text) continue;
    out[key] = text;
    if (cut) out[`${key}Cut`] = true;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}
const oneLine = (text: string) => cleanLabel(text);
const names = (list: readonly string[]) => list.map(oneLine).filter(Boolean).join(", ");
const label = (text: string) => cutText(cleanLabel(text), TASKS_TITLE_MAX).text || "–";

/** 회사 · 기능 스위치 · 모르는 입력 — 로더를 부르기 전에. */
function gate(input: Record<string, unknown>, ctx: YuraToolContext, features: readonly FeatureKey[], allowed: readonly string[] = []): YuraToolResult | null {
  if (!hasOrganizationContext(ctx.session)) return refuse("no_permission");
  if (!features.every((key) => sessionHasFeature(ctx.session, key))) return refuse("no_permission");
  if (Object.keys(input).some((key) => !allowed.includes(key))) return refuse("invalid_input");
  return null;
}
/** PC 화면은 PC 에 들어갈 수 있는 사람에게만 — 모바일 화면으로 넘기지 않는다. */
const adminOpen = (ctx: YuraToolContext) => ctx.surface === "admin" && hasAdminWebAccess(ctx.session);

function taskLine(row: YuraTaskRow, detail: boolean) {
  return compact({
    checkIn: row.linked?.checkIn,
    checkOut: row.linked?.checkOut,
    completedAt: row.completedAt,
    completedByMe: row.completedByMe,
    completedDay: row.completedDay,
    date: row.date,
    dateKind: row.dateKind,
    directive: row.directive,
    id: row.id,
    images: row.imageCount,
    linkedUnknown: row.linked?.unknown,
    material: material({
      author: [oneLine(row.author), TASKS_NAME_MAX],
      building: [oneLine(row.linked?.building ?? ""), TASKS_NAME_MAX],
      guest: [oneLine(row.linked?.guest ?? ""), TASKS_NAME_MAX],
      note: detail ? [row.note, TASKS_BODY_MAX] : [oneLine(row.note), TASKS_PREVIEW_MAX],
      people: [names(row.people), TASKS_TITLE_MAX],
      project: [oneLine(row.project), TASKS_TITLE_MAX],
      room: [oneLine(row.linked?.room ?? ""), TASKS_NAME_MAX],
      section: [oneLine(row.section), TASKS_TITLE_MAX],
      tags: [names(row.tags), TASKS_TITLE_MAX],
      title: [oneLine(row.title), TASKS_TITLE_MAX],
    }),
    mine: row.mine,
    notParticipant: row.notParticipant,
    occurrence: row.occurrence,
    overdue: row.overdue,
    overdueOccurrences: row.overdueOccurrences,
    priority: row.priority,
    projectHidden: row.projectHidden,
    recurrence: row.recurrence,
    startDate: row.startDate,
    // 반복 줄의 상태는 회차의 상태(occurrence)로 말한다 — 할 일의 「열림」 을 같이 주면 끝낸 회차가 안 끝난 것으로 읽힌다.
    status: row.occurrence && row.status === "open" ? null : row.status,
    time: row.time,
  });
}
function taskEvidence(ctx: YuraToolContext, row: YuraTaskRow): YuraEvidenceRef {
  const base = { id: row.id, kind: "tasks", label: label(row.title) } as const;
  if (ctx.surface === "mobile") return { ...base, href: `${HREF.mobile}/${row.id}` };
  return adminOpen(ctx) ? { ...base, href: HREF.admin, params: { task: row.id } } : base;
}

/** 전체 · 끝난 것 · 안 끝난 것을 이름으로 가른다 — PC 의 프로젝트 옆 숫자는 안 끝난 것(tasksOpen)이다. */
const taskNumbers = (total: number | null, done: number | null) => (total === null || done === null ? {} : { tasksDone: done, tasksOpen: total - done, tasksTotal: total });
/** 할 일 수는 0 도 뜻이 있어 그대로 두고, 모르면(null) 칸을 뺀다. */
function projectLine(row: YuraProjectRow, detail: boolean) {
  return {
    ...compact({
      id: row.id,
      material: material({
        members: [names(row.members), TASKS_PREVIEW_MAX],
        note: detail ? [row.note, TASKS_BODY_MAX] : [oneLine(row.note), TASKS_PREVIEW_MAX],
        title: [oneLine(row.title), TASKS_TITLE_MAX],
      }),
      membersUnknown: row.membersUnknown,
      role: row.role,
      shared: row.shared,
    }),
    ...taskNumbers(row.totalTasks, row.completedTasks),
  };
}
const countsUnknown = (rows: readonly YuraProjectRow[]) => rows.some((row) => row.totalTasks === null || row.completedTasks === null);
/** 프로젝트는 PC 에 주소가 없다(업무 관리 화면 안의 탭) — PC 에서는 링크 없이 근거만. */
const projectEvidence = (ctx: YuraToolContext, row: YuraProjectRow): YuraEvidenceRef => ({
  id: row.id,
  kind: "projects",
  label: label(row.title),
  ...(ctx.surface === "mobile" ? { href: `${HREF.project}/${row.id}` } : {}),
});

/**
 * `my_day` 의 할 일 조각 — `my_tasks` 의 「오늘」 과 같은 문 · 줄 · 수에 프로젝트 할 일(`projectTasks`)을 더한다.
 * 화면의 「오늘」 은 프로젝트를 빼므로 `my_tasks` 에는 없다. 한 번의 읽기에서 나온다.
 */
export async function readMyTasksToday(ctx: YuraToolContext, loaders: YuraToolLoaders, projectLimit: number): Promise<YuraToolResult> {
  let inProjects: YuraTasksMine["projectToday"];
  const tasksMine: YuraToolLoaders["tasksMine"] = async (session, args) => {
    const found = await loaders.tasksMine(session, { ...args, projectLimit });
    inProjects = found.projectToday;
    return found;
  };
  const result = await RUN.my_tasks({ view: "today" }, ctx, { ...loaders, tasksMine });
  if (!result.ok) return result;
  if (!inProjects) return refuse("failed");
  const { matched, rows } = inProjects;
  return {
    data: { ...result.data, projectTasks: { items: rows.map((row) => taskLine(row, false)), matched, omitted: Math.max(0, matched - rows.length) } },
    evidence: [...result.evidence, ...rows.map((row) => taskEvidence(ctx, row))],
    ok: true,
  };
}

const RUN = {
  my_tasks: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["tasks"], ["view", "date"]);
    if (denied) return denied;
    const view = input.view === undefined ? "today" : VIEWS.find((value) => value === input.view);
    if (!view) return refuse("invalid_input");
    // 날짜는 날짜 보기에만 — 다른 보기에 붙이면 거른 줄로 잘못 읽는다.
    if (view === "date" ? !isDateKey(input.date) : input.date !== undefined) return refuse("invalid_input");
    const date = isDateKey(input.date) ? input.date : null;
    const found = await loaders.tasksMine(ctx.session, { date, limit: TASKS_LIST_MAX, view });
    return {
      data: {
        ...compact({ date, readCapped: found.readCapped }),
        counts: found.counts,
        items: found.rows.map((row) => taskLine(row, false)),
        matched: found.matched,
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.matched - found.rows.length),
        // 날짜 보기에는 끝낸 · 건너뛴 회차도 줄로 있다 — matched 를 남은 일로 읽지 않게 따로 준다.
        ...(view === "date" ? { resolvedOccurrences: found.resolvedOccurrences } : {}),
        self: true,
        today: found.today,
        view,
      },
      evidence: found.rows.map((row) => taskEvidence(ctx, row)),
      ok: true,
    };
  },

  task: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["tasks"], ["id"]);
    if (denied) return denied;
    if (!isUuid(input.id)) return refuse("invalid_input");
    const found = await loaders.tasksTask(ctx.session, { id: input.id, updatesLimit: TASKS_UPDATES_MAX });
    if (!found) return refuse("not_found");
    return {
      data: {
        ...taskLine(found.task, true),
        materialNote: YURA_MATERIAL_NOTE,
        updates: found.updates.map((update) =>
          compact({
            at: update.at,
            images: update.imageCount,
            material: material({ author: [oneLine(update.author), TASKS_NAME_MAX], body: [update.body, TASKS_UPDATE_MAX] }),
            mine: update.mine,
            statusTo: update.statusTo,
            type: update.type,
          }),
        ),
        updatesOmitted: Math.max(0, found.updatesTotal - found.updates.length),
      },
      evidence: [taskEvidence(ctx, found.task)],
      ok: true,
    };
  },

  projects: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["tasks"]);
    if (denied) return denied;
    const found = await loaders.tasksProjects(ctx.session, { limit: TASKS_LIST_MAX });
    return {
      data: {
        ...compact({ readCapped: found.readCapped, taskCountsUnknown: countsUnknown(found.rows) }),
        items: found.rows.map((row) => projectLine(row, false)),
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.total - found.rows.length),
        total: found.total,
      },
      evidence: found.rows.map((row) => projectEvidence(ctx, row)),
      ok: true,
    };
  },

  project: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["tasks"], ["id"]);
    if (denied) return denied;
    if (!isUuid(input.id)) return refuse("invalid_input");
    const found = await loaders.tasksProject(ctx.session, { id: input.id, limit: TASKS_PROJECT_TASKS_MAX });
    if (!found) return refuse("not_found");
    return {
      data: {
        ...projectLine(found.project, true),
        ...compact({ readCapped: found.readCapped, taskCountsUnknown: countsUnknown([found.project]) }),
        matched: found.taskTotal,
        materialNote: YURA_MATERIAL_NOTE,
        omitted: Math.max(0, found.taskTotal - found.tasks.length),
        sections: found.sections.map((section) => ({ material: material({ title: [oneLine(section.title), TASKS_TITLE_MAX] }), ...taskNumbers(section.total, section.completed) })),
        tasks: found.tasks.map((row) => taskLine(row, false)),
        unsectioned: found.unsectioned,
      },
      evidence: [projectEvidence(ctx, found.project)],
      ok: true,
    };
  },

  my_report_schedule: async (input, ctx, loaders) => {
    const denied = gate(input, ctx, ["tasks", "work_report"]);
    if (denied) return denied;
    const found = await loaders.tasksReportSchedule(ctx.session, { limit: TASKS_LIST_MAX });
    // 업무일지는 완료 탭에서 연다. PC 는 업무 관리 화면까지만(탭 주소가 없다).
    const link = ctx.surface === "mobile" ? { href: HREF.mobile, params: { view: "completed" } } : adminOpen(ctx) ? { href: HREF.admin } : {};
    return {
      data: {
        from: found.from,
        items: found.rows.map((row) => compact({ date: row.date, sendAt: row.sendAt, sentAt: row.sentAt, status: row.status })),
        omitted: Math.max(0, found.total - found.rows.length),
        self: true,
        // 「지금 보내기」 로 보낸 일지는 이 기록에 없다 — 없는 날짜는 모름이다.
        sentNowNotListed: true,
        total: found.total,
      },
      evidence: found.rows.slice(0, 1).map((row) => ({ ...link, kind: "report_schedule", label: row.date })),
      ok: true,
    };
  },
} satisfies Record<string, YuraTool["run"]>;

/** 할 일 한 줄의 칸 뜻 — `my_day` 도 같은 줄을 실어 같이 쓴다. */
export const TASK_ROW_NOTE = "dateKind says what date is: due (deadline), scheduled (planned day without a deadline, never overdue) or occurrence (repeating). A repeating task has occurrence, the state of that date's occurrence (open, completed, skipped, moved); its status is given only when it is not open (in_progress = started) and is about the whole task, not that date; startDate = when a repeating task began, not a deadline; overdue = past its due day; overdueOccurrences = missed occurrences of a repeating task; recurrence custom:1,3 = weekdays, 0 Sunday to 6 Saturday; projectHidden = belongs to a project the asker cannot open; linkedUnknown = linked to a place or booking that could not be read.";
const SCREEN = "Numbers and order follow the mobile Task Management screen;";
const PARTIAL = "readCapped = some rows were not read, so numbers may be low.";

const TOOLS: readonly YuraTool[] = [
  {
    description: `The asker's own tasks, by view. view: today (default; overdue first, then today; finished ones are only counted), tomorrow, inbox (every unfinished own task), received / sent (work directives), date (one day of the calendar, needs date; finished one-off tasks are not in it, resolvedOccurrences = rows whose occurrence is already completed, skipped or moved), completed (latest finished first, last 120 days; excludes cleaning, repair, linen and order activity). matched = rows in this view; counts = the tab numbers whatever the view (receivedUnconfirmed = received directives not yet started; sentOpen = sent ones not finished, cancelled included). doneToday leaves out project tasks and includes shared ones finished by others; how many were finished today = doneToday + doneTodayInProjectsByMe. ${SCREEN} the PC console counts directives and sorts overdue tasks differently. Project tasks appear only in completed; use project for the rest. ${TASK_ROW_NOTE} ${PARTIAL} Up to ${TASKS_LIST_MAX} rows; omitted = the rest.`,
    input_schema: {
      additionalProperties: false,
      properties: { date: { description: "YYYY-MM-DD, only with view date.", type: "string" }, view: { enum: VIEWS, type: "string" } },
      type: "object",
    },
    name: "my_tasks",
    action: "src/lib/tasks.ts#getVisibleTasks",
    ...READ,
    run: RUN.my_tasks,
  },
  {
    description: `One task in full (id from my_tasks or project): note, people, linked place and booking dates, and its updates, oldest first (latest ${TASKS_UPDATES_MAX}; updatesOmitted = older ones). Update types: note (written by a person), completed, reopened, status_changed (statusTo), others are system records. Images are counts only. notParticipant = seen only as a project member: people and updates may be hidden from the asker, and occurrence and overdueOccurrences are left out, so missing ones are unknown. Other fields as in my_tasks. not_found = it does not exist, was deleted, or the asker is not part of it.`,
    input_schema: ID_INPUT,
    name: "task",
    action: "src/lib/tasks.ts#getTaskDetail",
    ...READ,
    run: RUN.task,
  },
  {
    description: `Projects the asker belongs to: title, note, members, role (owner / member), tasksTotal, tasksDone, tasksOpen (not finished; a repeating task always counts here). ${SCREEN} the PC console shows tasksOpen beside a project. taskCountsUnknown = a row without those numbers is unknown, not zero. ${PARTIAL} Up to ${TASKS_LIST_MAX} rows; omitted = the rest.`,
    input_schema: NO_INPUT,
    name: "projects",
    action: "src/lib/projects.ts#getVisibleProjects",
    ...READ,
    run: RUN.projects,
  },
  {
    description: `One project (id from projects): matched = number of tasks, tasksDone, tasksOpen, sections with their own numbers, unsectioned = tasks outside any section, and the task rows in screen order (up to ${TASKS_PROJECT_TASKS_MAX}; omitted = the rest). Each row names its section; fields as in my_tasks and task. not_found = it does not exist or the asker is not a member.`,
    input_schema: ID_INPUT,
    name: "project",
    action: "src/lib/projects.ts#getProjectDetail",
    ...READ,
    run: RUN.project,
  },
];

/** 업무 관리 — 회사가 켰을 때 회사 사람이면 누구나(본인이 참여한 것만). */
export const YURA_TASKS_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  // 넘긴 일 · 청소 배정 · 수리/분실물 · 체크인 업무 · 답장은 다른 묶음의 일이다. 본인을 가리키는 말이 있으면 「내 할 일」 이 이긴다.
  excludeKeywords: {
    en: ["ai hand over", "ai handed over", "ai has handed over", "handoff", "hand-off", "handed off", "assign", "reply", "repair", "maintenance", "lost", "check-in", "check in", "cleaning", "projected", "projection", "projector"],
    ja: ["引き継ぎ", "引継ぎ", "割り当て", "返信", "修理", "故障", "忘れ物", "チェックイン", "清掃"],
    ko: ["넘긴", "대기함", "배정", "답장", "수리", "고장", "분실물", "체크인", "청소"],
  },
  excludeKeywordsWeakenScreen: true,
  excludeKeywordsYieldToSelf: true,
  featureKey: "tasks",
  key: "tasks",
  keywords: {
    en: ["task", "to-do", "todo", "to do list", "project", "directive", "work instruction"],
    ja: ["タスク", "やること", "todo", "プロジェクト", "業務指示", "受けた指示", "送った指示", "受信した指示"],
    ko: ["할 일", "할일", "해야 할 것", "해야 할 거", "투두", "관리함", "프로젝트", "업무 지시", "받은 지시", "보낸 지시", "온 지시", "완료한 업무", "끝낸 업무", "반복 업무", "업무 관리", "내 업무 뭐", "내 업무 알려", "내 업무 보여", "내 업무 목록", "내 업무 있", "오늘 업무 뭐", "오늘 업무 알려", "오늘 업무 보여", "오늘 업무 목록", "오늘 업무 있", "밀린 업무", "밀린 일 ", "밀린 일이", "밀린 일은", "밀린 일?", "지난 업무"],
  },
  screens: ["/mobile/tasks", "/admin/tasks"],
  summary: "The asker's own tasks (today, tomorrow, inbox, received and sent directives, one day, completed) and the projects they belong to (read only)",
  surfaces: ["admin", "mobile"],
  tools: TOOLS,
};

/** 업무일지 — 업무 관리와 업무일지를 모두 켠 회사에만. 지금은 본인의 보내기 예약만 읽는다. */
export const YURA_WORK_REPORT_BUNDLE: YuraBundle = {
  anyCapability: [],
  defaultLevel: "read",
  featureKey: "work_report",
  key: "work_report",
  keywords: {
    en: ["daily report", "work report", "daily work report"],
    ja: ["業務日報", "日報"],
    ko: ["업무일지", "업무 일지", "일지 예약", "일지 보냈", "일지 보내", "일일 보고", "일일보고"],
  },
  summary: "The asker's own scheduled daily work reports: waiting, sent or failed (read only; reports sent right away are not recorded here)",
  surfaces: ["admin", "mobile"],
  tools: [
    {
      description: `The asker's own daily work reports that were scheduled to be sent, newest report date first, from the day in from: date = the day the report covers, sendAt = planned time, sentAt = actual time, status scheduled / sending / sent / failed. Only scheduled ones are recorded here: a report sent right away with Send now is not listed (sentNowNotListed), and neither is a cancelled one. So a missing date is unknown; never say it was not sent. failed = the scheduled sending failed; whether it was sent by hand afterwards is unknown, so do not say it was never sent. The text of the report and the reason for a failure are not available. Up to ${TASKS_LIST_MAX} rows; omitted = the rest.`,
      input_schema: NO_INPUT,
      name: "my_report_schedule",
      action: "src/actions/task-report-schedule.ts#listReportSchedules",
      ...READ,
      run: RUN.my_report_schedule,
    },
  ],
};
