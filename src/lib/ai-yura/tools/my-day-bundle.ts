/**
 * 유라 「오늘 할 일 한 번에」 묶음(Y5-6b-3) — 묻는 사람 본인의 오늘(근무 · 청소 배정 · 할 일 · 안 읽은 소식)을 한 번에 모은다. 읽기만.
 *
 * - **새로 읽거나 계산하지 않는다.** 조각마다 원래 묶음의 도구를 그대로 부르고(같은 문 · 수 · 순서 · 가리기) 결과를 줄이기만 한다.
 *   할 일만 `readMyTasksToday` — `my_tasks` 의 「오늘」 에 화면이 따로 두는 프로젝트 할 일(`projectTasks`)을 더한 것이다.
 * - **조각의 문은 원래 묶음의 문이다.** `ctx.openBundles`(= `loadableYuraBundles` 의 결과 — 회사의 유라 스위치 · 기능 스위치 · 권한 · 화면 쪽 · 지원 보기)에
 *   그 묶음이 없으면 부르지 않는다. 정보가 없으면 닫힌다. 그 뒤 도구가 자기 문(권한 · 기능)을 한 번 더 본다.
 * - 못 읽은 조각(`sectionsFailed`)과 해당 없는 조각(`sectionsNotIncluded`)은 「없음」 과 다르다 — 칸을 비우지 않고 이름으로 알린다.
 * - 회사 전체의 일(미배정 방 · 승인 대기 · 다른 사람의 일정)은 다루지 않는다.
 * 문서: docs/product/51c-yura-actions-plan.md §8-1 「Y5-6b-3 에서 정한 세부」.
 */
import { withTimeout } from "@/lib/checkin/staff-call-flow";
import { hasOrganizationContext } from "@/lib/session-context";
import type { YuraEvidenceRef } from "../chat/chat-model";
import { YURA_CLEANING_BUNDLE } from "./cleaning-bundle";
import { refuse } from "./core-bundle";
import { YURA_MATERIAL_NOTE } from "./guest-messages-bundle";
import { MY_WORK_WHOSE_NOTE, YURA_MY_WORK_BUNDLE } from "./my-work-bundle";
import { YURA_NEWS_BUNDLE } from "./news-bundle";
import { readMyTasksToday, TASK_ROW_NOTE, YURA_TASKS_BUNDLE } from "./tasks-bundle";
import type { YuraBundle, YuraTool, YuraToolContext, YuraToolLoaders, YuraToolResult } from "./types";

/** 조각마다 보여 주는 줄 수(나머지는 수만). 근거 칩은 줄마다 하나라 모두 더해도 한 답의 저장 상한(20) 안이다. */
export const MY_DAY_TASKS_MAX = 8;
export const MY_DAY_PROJECT_TASKS_MAX = 4;
export const MY_DAY_ANNOUNCEMENTS_MAX = 5;
export const MY_DAY_ROOMS_MAX = 20;
/** 조각 하나를 기다리는 시간 — 하나가 멈춰도 답 전체의 한도(45초)까지 붙잡지 않고 그 조각만 `sectionsFailed` 로 둔다. */
export const MY_DAY_SECTION_TIMEOUT_MS = 10_000;

type Data = Record<string, unknown>;
type Row = Data & { id?: string; material?: Data };
type Section = {
  key: string;
  bundle: YuraBundle;
  tool: string;
  input: Data;
  /** 원래 도구에 더 실을 것이 있을 때만 — 없으면 도구의 `run`. */
  read?: (ctx: YuraToolContext, loaders: YuraToolLoaders) => Promise<YuraToolResult>;
  /** 원래 도구의 결과 → 이 조각에 실을 것. */
  brief: (data: Data, evidence: YuraEvidenceRef[]) => { data: Data; evidence: YuraEvidenceRef[] };
};

/** 있는 칸만 옮긴다(원래 도구가 뺀 칸은 뺀 채로 — 모르는 것을 0 · 거짓으로 만들지 않는다). */
const keep = (data: Data, keys: readonly string[]): Data => Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]));
const evidenceOf = (rows: readonly Row[], evidence: readonly YuraEvidenceRef[]) => evidence.filter((item) => rows.some((row) => row.id === item.id));

const SECTIONS: readonly Section[] = [
  {
    brief: (data, evidence) => ({ data: keep(data, ["operatingDate", "state", "clockInAt", "breakStartedAt", "today", "missedClockOut", "missedClockOutMore"]), evidence }),
    bundle: YURA_MY_WORK_BUNDLE,
    input: {},
    key: "attendance",
    tool: "my_attendance_today",
  },
  {
    // `upcoming` 은 어느 달을 물어도 배정 화면의 「오늘」 부터다 — 그 가운데 오늘 하루만.
    brief: (data, evidence) => {
      const day = (data.upcoming as Row[]).find((row) => row.date === data.today);
      if (!day) return { data: { date: data.today, nothingToday: true }, evidence };
      const rooms = day.rooms as Data[];
      return {
        data: {
          date: day.date,
          ...(day.cancelRequested ? { cancelRequested: true } : {}),
          ...(day.cancelledByManager ? { cancelledByManager: true } : {}),
          rooms: rooms.slice(0, MY_DAY_ROOMS_MAX).map((room) => keep(room, ["property", "room"])),
          roomsOmitted: Math.max(0, rooms.length - MY_DAY_ROOMS_MAX),
          start: day.start,
          state: day.state,
        },
        evidence,
      };
    },
    bundle: YURA_CLEANING_BUNDLE,
    input: {},
    key: "cleaning",
    tool: "my_work_schedule",
  },
  {
    brief: (data, evidence) => {
      const items = (data.items as Row[]).slice(0, MY_DAY_TASKS_MAX);
      const matched = data.matched as number;
      const projectTasks = data.projectTasks as { items: Row[] };
      return {
        data: { items, matched, omitted: matched - items.length, projectTasks, ...keep(data, ["readCapped", "today"]), ...keep(data.counts as Data, ["receivedUnconfirmed", "doneToday", "doneTodayInProjectsByMe"]) },
        evidence: evidenceOf([...items, ...projectTasks.items], evidence),
      };
    },
    bundle: YURA_TASKS_BUNDLE,
    input: { view: "today" },
    key: "tasks",
    read: (ctx, loaders) => readMyTasksToday(ctx, loaders, MY_DAY_PROJECT_TASKS_MAX),
    tool: "my_tasks",
  },
  {
    // 제목만 — 본문은 `announcement` 로 읽는다.
    brief: (data, evidence) => {
      const items = (data.items as Row[]).slice(0, MY_DAY_ANNOUNCEMENTS_MAX);
      const importantUnread = data.matched as number;
      return {
        data: {
          importantUnread,
          items: items.map((row) => ({ ...keep(row, ["id", "publishedAt"]), material: keep(row.material ?? {}, ["title", "titleCut"]) })),
          omitted: importantUnread - items.length,
          ...keep(data, ["readCapped", "unread"]),
        },
        evidence: evidenceOf(items, evidence),
      };
    },
    bundle: YURA_NEWS_BUNDLE,
    input: { importantOnly: true, unreadOnly: true },
    key: "announcements",
    tool: "announcements",
  },
  {
    brief: (data, evidence) => ({ data: { unread: data.unreadTotal }, evidence }),
    bundle: YURA_NEWS_BUNDLE,
    input: { unreadOnly: true },
    key: "notifications",
    tool: "my_notifications",
  },
];

/** 조각 하나 — 묶음이 닫혀 있으면 부르지 않고(`off`), 실패 · 시간 넘김은 던지지 않고 `failed` 로(타이머 정리 · 늦은 거절은 `withTimeout` 이 맡는다). */
async function readSection(section: Section, ctx: YuraToolContext, loaders: YuraToolLoaders): Promise<{ state: "off" | "failed" } | { state: "ok"; data: Data; evidence: YuraEvidenceRef[] }> {
  const tool = section.bundle.tools.find((item) => item.name === section.tool);
  if (!tool || !ctx.openBundles?.has(section.bundle.key)) return { state: "off" };
  try {
    const result = await withTimeout(section.read ? section.read(ctx, loaders) : tool.run(section.input, ctx, loaders), MY_DAY_SECTION_TIMEOUT_MS);
    if (!result.ok) return { state: result.error === "no_permission" ? "off" : "failed" };
    return { state: "ok", ...section.brief(result.data, result.evidence) };
  } catch (error) {
    console.error("[yura-chat] my_day section failed", section.key, error instanceof Error ? error.name : "unknown");
    return { state: "failed" };
  }
}

export async function readMyDay(input: Data, ctx: YuraToolContext, loaders: YuraToolLoaders): Promise<YuraToolResult> {
  if (!hasOrganizationContext(ctx.session)) return refuse("no_permission");
  if (Object.keys(input).length > 0) return refuse("invalid_input");
  const read = await Promise.all(SECTIONS.map(async (section) => ({ key: section.key, ...(await readSection(section, ctx, loaders)) })));
  const failed = read.filter((item) => item.state === "failed").map((item) => item.key);
  const off = read.filter((item) => item.state === "off").map((item) => item.key);
  const done = read.flatMap((item) => (item.state === "ok" ? [item] : []));
  if (done.length === 0) return refuse(failed.length > 0 ? "failed" : "no_permission");
  return {
    data: {
      whose: "self",
      whoseNote: MY_WORK_WHOSE_NOTE,
      date: ctx.today,
      ...Object.fromEntries(done.map((item) => [item.key, item.data])),
      ...(failed.length > 0 ? { sectionsFailed: failed } : {}),
      ...(off.length > 0 ? { sectionsNotIncluded: off } : {}),
      materialNote: YURA_MATERIAL_NOTE,
    },
    evidence: done.flatMap((item) => item.evidence),
    ok: true,
  };
}

/** 「오늘」 과 묻는 말을 붙인 구절 — 「오늘」 이 없는 「뭐 해야 해」(방법을 묻는 말) · 다른 날은 고르지 않는다. */
const join = (heads: readonly string[], tails: readonly string[]) => heads.flatMap((head) => tails.map((tail) => head + tail));
const KO_ASK = ["뭐 해야", "뭐해야", "뭘 해야", "뭘해야", "무엇을 해야", "뭐 하면", "뭐하면", "뭘 하면", "뭘하면", "뭐부터", "뭐 먼저", "뭘 먼저"];
const KO_THING = ["할 일", "할일", ...join(["할 거 ", "할거 ", "할 게 ", "할게 "], ["뭐", "있어", "있나", "있니", "있을", "있는지"]), "해야 할", "해야할", "해야 하는", "일정", "스케줄", "업무 뭐", "업무 알려"];
const JA_ASK = ["何すれ", "何をすれ", "何したら", "何をしたら", "何をやれ", "何から", "何をするべき", "何をすべき"];
const JA_THING = ["やること", "すること", "タスク", "予定", "スケジュール"];

/** 내 하루 — 모으는 묶음들보다 뒤(점수가 같으면 먼저 있던 묶음이 이긴다). */
export const YURA_MY_DAY_BUNDLE: YuraBundle = {
  anyCapability: [],
  combines: [...new Set(SECTIONS.map((section) => section.bundle.key))],
  defaultLevel: "read",
  // 다른 사람 · 회사 전체 · 손님 · 다른 날을 묻는 말. 본인 말이 있어도 풀지 않는다(「내 직원들 오늘 뭐 해야 해」).
  excludeKeywords: {
    en: ["guest", "staff", "employee", "team", "everyone", "everybody", "who ", "check-in", "check in", "checkin", "check-out", "check out", "checkout", "arrival", "departure", "unassigned", "booking", "reservation", "revenue", "tomorrow", "yesterday"],
    ja: ["スタッフ", "ゲスト", "お客", "チェックイン", "チェックアウト", "誰", "みんな", "全員", "会社全体", "全体の状況", "チーム", "皆さん", "さんの", "さんは", "さんが", "さんって", "さんに", "さんと", "さん、今日", "さん、本日", "さん今日", "さん本日", "未割り当て", "承認", "売上", "予約", "明日", "昨日"],
    ko: ["직원", "손님", "게스트", "고객", "체크인", "체크아웃", "입실", "퇴실", "누가", "누구", "다들", "모두들", "팀", "근무자", "있는 방", "있는 객실", "있는 건물", "있는 숙소", "있는 사람", "전체 오늘", "전체 현황", "전체 상황", "회사 전체", "매장 전체", "숙소 전체", "건물 전체", "전체 인원", "님 오늘", "님은 오늘", "씨 오늘", "씨는 오늘", "미배정", "승인", "매출", "예약", "내일", "모레", "어제"],
  },
  key: "my_day",
  keywords: {
    en: ["i need to do today", "i have to do today", "i supposed to do today", "i should do today", "i do today", "i do first today", "i start with today", "what do i have today", "what i have today", "do i have anything today", "my tasks today", "my tasks for today", "my tasks are today", "i doing today", "on my plate", "my schedule today", "my schedule for today", "my plan for today", "my agenda", "plan my day"],
    ja: [...join(["今日", "今日は", "今日、", "今日は、", "今日、私は", "今日私は", "今日は私は", "本日", "本日は", "出勤したけど", "出勤しましたが", "出勤したので"], JA_ASK), ...join(["今日", "今日の", "今日の私の", "今日の自分の", "本日の"], JA_THING)],
    ko: [...join(["오늘 ", "오늘은 ", "오늘 나 ", "오늘 내가 ", "오늘 난 ", "오늘 나는 ", "오늘 저 ", "오늘 제가 ", "오늘 저는 ", "출근했는데 ", "출근했어 "], KO_ASK), ...join(["오늘 ", "오늘의 ", "금일 ", "금일의 ", "오늘은 ", "오늘 내 ", "오늘 내가 ", "오늘 제 ", "오늘 제가 ", "오늘 나 "], KO_THING)],
  },
  // 「오늘 뭐 해?」 만으로는 누구의 일인지 모른다 — 본인을 가리키는 말이 있을 때만.
  keywordsWhenSelf: { en: [], ja: ["今日何する", "今日は何する", "今日何をする", "今日は何をする"], ko: ["오늘 뭐 해?", "오늘 뭐해?", "오늘 나 뭐 해?", "오늘 나 뭐해?", "오늘 뭐 하지", "오늘 뭐하지", "오늘 나 뭐 하지", "오늘 나 뭐하지"] },
  summary: "The asker's own today in one call: attendance state, today's cleaning assignment, overdue and today's tasks, unread announcements and notifications. Use it for \"what should I do today\"; not for other people or the whole company",
  surfaces: ["admin", "mobile"],
  tools: [
    {
      description: `The asker's own day in one call, for "what do I need to do today" or "my schedule today". Sections, each for its own day (attendance.operatingDate, cleaning.date, tasks.today): when one differs from date, name that section's day instead of calling it today. attendance (as my_attendance_today: state idle = not clocked in / working / on_break, since breakStartedAt; missedClockOut = past days without a clock-out, missedClockOutMore = how many more), cleaning (own assignment for that date: start, up to ${MY_DAY_ROOMS_MAX} rooms, state assigned / waiting = applied, no room yet / none = no assignment; whether a room is already cleaned is not known here; nothingToday = no application or assignment), tasks (as my_tasks today: overdue first, then today, up to ${MY_DAY_TASKS_MAX}; matched = all of them; receivedUnconfirmed = received directives not started yet, on any date, project tasks not counted; doneToday leaves out project tasks and includes shared ones finished by others; how many were finished today = doneToday + doneTodayInProjectsByMe; projectTasks = overdue and today's project tasks the asker takes part in, up to ${MY_DAY_PROJECT_TASKS_MAX}, NOT counted in matched: when matched is 0 but projectTasks.matched is not, never say there are no tasks; project tasks that only other members are on are not here), announcements (unread important ones, titles only, up to ${MY_DAY_ANNOUNCEMENTS_MAX}; importantUnread = all of those, unread = every unread one), notifications (unread count). omitted / roomsOmitted = the rest; readCapped = some rows were not read, so numbers may be low.
Task rows: ${TASK_ROW_NOTE}
sectionsFailed = sections that could not be read just now: say so for each, and never say there is nothing there. sectionsNotIncluded = sections that do not apply to this person: do not mention them, and never say they are empty; only if the person asked about one, say you cannot check it.
Lead with what needs doing first: missed clock-outs, overdue tasks (project ones too), unconfirmed directives, then today's cleaning and tasks. Reading here does not mark anything as read. Only the asker's own day: not other staff, guests, or the company's open work.`,
      input_schema: { additionalProperties: false, properties: {}, type: "object" },
      name: "my_day",
      action: "src/lib/ai-yura/tools/my-day-bundle.ts#readMyDay",
      capability: "own",
      guard: "loader",
      outside: "none",
      permissionSource: "own",
      risk: "read",
      secretOutput: false,
      run: readMyDay,
    },
  ] satisfies readonly YuraTool[],
};
