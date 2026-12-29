/**
 * 유라 「내 하루」(Y5-6b-3) — 할 일 · 공지 · 알림은 진짜 로더와 화면 본체를 가짜 DB 위에서 돌린다(근무 · 청소는 대역 — 그 로더의 시험이 따로 있다).
 * 다른 사람 · 다른 회사 것이 섞이지 않는지, 읽어도 쓰기가 0건인지, 한 조각의 읽기 실패가 「없음」 이 되지 않는지 본다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, resetDb } from "./yura-fake-db";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", async () => {
  const { fakeClient } = await import("./yura-fake-db");
  return { getSessionSupabaseClient: async () => fakeClient(true), getSupabaseServerClient: async () => fakeClient(true) };
});
vi.mock("@/lib/supabase/service", async () => {
  const { fakeClient } = await import("./yura-fake-db");
  return { getSupabaseServiceClient: () => fakeClient(false) };
});
vi.mock("@/actions/ai-handoffs", () => ({}));
vi.mock("@/actions/reservation-messages", () => ({}));
vi.mock("@/app/admin/messages/auto-actions", () => ({}));
vi.mock("@/lib/guest-messages/inbox-server", () => ({}));
vi.mock("@/lib/guest-messages/saved-replies-server", () => ({}));
vi.mock("@/lib/ai/access-codes-server", () => ({ maskStoredAccessCodes: async (_db: unknown, _org: string, texts: string[]) => texts.map((text) => text.replaceAll("4471#", "[code]")) }));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({ loadBuildingGuestInfos: async () => [] }));
vi.mock("@/lib/buildings/catalog", async () => {
  const model = await vi.importActual<typeof import("@/lib/buildings/catalog-model")>("@/lib/buildings/catalog-model");
  return { getOrgBuildingNames: async () => new Map(), notificationBuildingsFor: async () => ({ catalog: model.EMPTY_BUILDING_CATALOG, names: model.EMPTY_BUILDING_NAMES }) };
});
vi.mock("@/lib/org-locale", () => ({ getOrgLocale: async () => ({ timezone: "Asia/Tokyo" }), readOrgLocale: async () => ({ currencyCode: "USD", timezone: "Asia/Tokyo" }) }));

import { newsLoaders } from "@/lib/ai-yura/chat/news-loaders";
import { tasksLoaders } from "@/lib/ai-yura/chat/tasks-loaders";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { YURA_MY_DAY_BUNDLE } from "@/lib/ai-yura/tools/my-day-bundle";
import { YURA_NEWS_BUNDLE } from "@/lib/ai-yura/tools/news-bundle";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { YURA_TASKS_BUNDLE } from "@/lib/ai-yura/tools/tasks-bundle";

const ORG = "org-1";
const OTHER_ORG = "org-2";
const id = (n: number) => `${String(n).padStart(8, "0")}-0000-4000-8000-000000000000`;
const [ME, ANNA] = [id(1), id(2)];
const TODAY = "2026-12-24";
const at = (day: string, hm = "10:00") => new Date(`${day}T${hm}:00+09:00`).toISOString();
const TOOLS = [YURA_MY_DAY_BUNDLE, YURA_TASKS_BUNDLE, YURA_NEWS_BUNDLE].flatMap((bundle) => bundle.tools);
const loaders = {
  ...newsLoaders,
  ...tasksLoaders,
  myAttendanceToday: async () => ({ missedClockOut: [], missedClockOutMore: 0, open: null, operatingDate: TODAY, state: "idle", today: { breakTotalSec: 0, date: TODAY, hasOpenSession: false, sessionCount: 0, workedSec: 0 } }),
};
function ctx() {
  const session = { capabilities: [], enabledFeatures: ["tasks"], organization: { id: ORG, name: "" }, supportMode: null, user: { id: ME, preferredLanguage: "ko" } } as never;
  const open = loadableYuraBundles({ levels: resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true }), session, surface: "mobile" });
  return { context: null, openBundles: new Set(open.map((bundle) => bundle.key)), session, surface: "mobile" as const, today: TODAY };
}
type Out = { data: Record<string, Record<string, unknown> & { items: { id: string }[] }> & { sectionsFailed?: string[] }; error?: string; ok: boolean };
const run = async (name: string, input: Record<string, unknown> = {}) => (await runYuraTool(name, input, ctx(), loaders as never, TOOLS)) as unknown as Out;

const task = (n: number, title: string, over: Record<string, unknown> = {}) => ({
  id: id(1000 + n), organization_id: ORG, created_by_user_id: ME, title, description: null, scheduled_date: null, due_at: at(TODAY, "00:00"), all_day: true, time_label: null, duration_minutes: null, priority: "normal", sort_order: null,
  status: "open", project_id: null, section_id: null, is_inbox: true, is_directive: false, recurrence_rule: null, recurrence_series_id: null, recurrence_instance_date: null, tags: [], image_urls: [], completed_at: null, completed_by_user_id: null,
  created_at: at("2026-12-01", `10:${String(n).padStart(2, "0")}`), updated_at: at("2026-12-01"), property_id: null, room_id: null, reservation_id: null, guest_name: null, deleted_at: null, ...over,
});
const ann = (n: number, title: string, over: Record<string, unknown> = {}) => ({
  id: id(100 + n), organization_id: ORG, status: "published", title, content: "본문", is_important: true, is_pinned: false, image_urls: [], published_at: at("2026-12-20", `0${n}:00`), created_at: at("2026-12-20", `0${n}:00`), created_by_user_id: ANNA, ...over,
});
const notification = (n: number, over: Record<string, unknown> = {}) => ({
  id: id(300 + n), organization_id: ORG, recipient_user_id: ME, actor_user_id: null, title: "새 알림", body: null, category: "announcement", href: null, payload: {}, read_at: null, source_type: null, created_at: at(TODAY, `0${n}:00`), ...over,
});

// 이 파일의 자료 번호는 짧은 글자다.
db.strictUuids = false;
beforeEach(() => {
  resetDb();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(at(TODAY, "14:00")));
  db.tables.profiles = [{ id: ME, name: "Me" }, { id: ANNA, name: "Anna" }];
  db.tables.tasks = [
    task(1, "내 지난 일", { due_at: at("2026-12-20", "00:00") }),
    task(2, "문 번호 4471# 확인"),
    task(3, "받은 지시", { created_by_user_id: ANNA, is_directive: true }),
    task(4, "남의 할 일", { created_by_user_id: ANNA }),
    task(5, "다른 회사 할 일", { organization_id: OTHER_ORG }),
    task(6, "내일 할 일", { due_at: at("2026-12-25", "00:00") }),
  ];
  db.tables.task_participants = [
    ...db.tables.tasks.map((row) => ({ is_first_recipient: false, role: "author", task_id: row.id, user_id: row.created_by_user_id })),
    { is_first_recipient: true, role: "shared", task_id: id(1003), user_id: ME },
  ];
  db.tables.announcements = [ann(1, "안 읽은 중요"), ann(2, "읽은 중요"), ann(3, "안 읽은 보통", { is_important: false }), ann(4, "다른 회사 공지", { organization_id: OTHER_ORG })];
  db.tables.announcement_reads = [
    { announcement_id: id(102), organization_id: ORG, user_id: ME },
    { announcement_id: id(101), organization_id: ORG, user_id: ANNA },
  ];
  db.tables.notifications = [notification(1), notification(2), notification(3, { read_at: at(TODAY, "09:00") }), notification(4, { recipient_user_id: ANNA }), notification(5, { organization_id: OTHER_ORG })];
});
afterEach(() => {
  // 읽어 줘도 읽음 표시 · 본 기록 · RPC 가 없다.
  expect(db.writes).toEqual([]);
  expect([...db.unknownOps]).toEqual([]);
  expect([...db.missingColumns]).toEqual([]);
  vi.useRealTimers();
});

describe("내 하루 — 진짜 로더", () => {
  it("할 일 · 공지 · 안 읽은 수가 원래 도구와 같고, 남의 것 · 다른 회사 것은 없다", async () => {
    const { data } = await run("my_day");
    const mine = (await run("my_tasks")).data as unknown as { items: { id: string }[]; matched: number };
    expect(data.tasks!.items).toEqual(mine.items);
    expect(data.tasks!.items.map((item) => item.id)).toEqual([id(1001), id(1002), id(1003)]);
    expect(data.tasks).toMatchObject({ matched: 3, receivedUnconfirmed: 1 });
    expect(data.announcements).toMatchObject({ importantUnread: 1, unread: 2 });
    expect(data.announcements!.items.map((item) => item.id)).toEqual([id(101)]);
    expect(data.notifications).toEqual({ unread: 2 });
    const text = JSON.stringify(data);
    for (const hidden of ["남의 할 일", "다른 회사", "내일 할 일", "4471#", ME, ANNA]) expect(text, hidden).not.toContain(hidden);
    expect(text).toContain("[code]");
  });

  it("프로젝트 할 일: 내가 직접 참여한 밀린 것 · 오늘 것만 따로, my_tasks 의 값은 그대로", async () => {
    const before = (await run("my_tasks")).data;
    const P = id(701);
    const added = [
      task(11, "프로젝트 오늘 4471#", { project_id: P }),
      task(12, "프로젝트 밀림", { due_at: at("2026-12-19", "00:00"), project_id: P }),
      task(13, "프로젝트 남의 것", { created_by_user_id: ANNA, project_id: P }),
      task(14, "프로젝트 내가 맡음", { created_by_user_id: ANNA, project_id: P }),
      task(15, "프로젝트 내일", { due_at: at("2026-12-25", "00:00"), project_id: P }),
      task(16, "프로젝트 끝남", { completed_at: at(TODAY, "09:00"), completed_by_user_id: ME, project_id: P, status: "completed" }),
      task(17, "프로젝트 매일", { due_at: at("2026-12-24", "00:00"), project_id: P, recurrence_rule: "daily" }),
      task(18, "프로젝트로 보낸 지시", { is_directive: true, project_id: P }),
    ].map((row, n) => ({ ...row, created_at: at("2026-12-02", `10:${10 + n}`) }));
    db.tables.projects = [{ created_at: at("2026-12-01"), created_by_user_id: ANNA, deleted_at: null, description: null, id: P, organization_id: ORG, title: "봄맞이" }];
    db.tables.project_participants = [{ is_first_recipient: true, project_id: P, role: "member", user_id: ME }];
    db.tables.tasks!.push(...added);
    db.tables.task_participants!.push(
      ...added.map((row) => ({ is_first_recipient: false, role: "author", task_id: row.id, user_id: row.created_by_user_id })),
      { is_first_recipient: true, role: "shared", task_id: id(1014), user_id: ME },
      { is_first_recipient: true, role: "shared", task_id: id(1018), user_id: ANNA },
    );
    const { data } = await run("my_day");
    const projectTasks = data.tasks!.projectTasks as { items: { id: string; material: { project: string } }[]; matched: number; omitted: number };
    expect(projectTasks.items.map((item) => item.id)).toEqual([1012, 1011, 1014, 1017].map(id));
    expect(projectTasks).toMatchObject({ matched: 4, omitted: 0 });
    expect(projectTasks.items[0]).toMatchObject({ material: { project: "봄맞이", title: "프로젝트 밀림" }, overdue: true });
    expect(JSON.stringify(projectTasks)).not.toContain("4471#");
    const after = (await run("my_tasks")).data as unknown as { counts: Record<string, number> };
    expect({ ...after, counts: { ...after.counts, doneTodayInProjectsByMe: 0 } }).toEqual(before);
    expect(data.tasks).toMatchObject({ doneTodayInProjectsByMe: 1, matched: 3 });
    // 상한(4)보다 많으면 앞의 넷만 싣고 나머지는 수로 — 일반 할 일의 줄과 섞이지 않는다.
    db.tables.tasks!.push(task(19, "프로젝트 다섯째", { created_at: at("2026-12-03"), project_id: P }));
    db.tables.task_participants!.push({ is_first_recipient: false, role: "author", task_id: id(1019), user_id: ME });
    const five = (await run("my_day")).data.tasks!;
    expect(five.projectTasks).toMatchObject({ matched: 5, omitted: 1 });
    expect((five.projectTasks as { items: unknown[] }).items).toHaveLength(4);
    expect(five.items.map((item) => item.id)).toEqual([1001, 1002, 1003].map(id));
    db.tables.tasks!.pop();
    db.tables.task_participants!.pop();
    // 회사의 모든 할 일을 다루는 권한이 있어도 남의 프로젝트 할 일을 내 일로 치지 않는다.
    const wide = ctx();
    (wide.session as { capabilities: string[] }).capabilities = ["task.manage_any"];
    const managed = (await runYuraTool("my_day", {}, wide, loaders as never, TOOLS)) as unknown as Out;
    expect(managed.data.tasks!.projectTasks).toMatchObject({ matched: 4 });
  });

  it("두 번 물어도 안 읽은 수가 그대로다(읽음으로 바뀌지 않는다)", async () => {
    const first = (await run("my_day")).data;
    expect((await run("my_day")).data).toEqual(first);
  });

  it("본체가 삼키는 읽기 실패도 그 조각만 「읽지 못함」 이 된다", async () => {
    const quiet = vi.spyOn(console, "error").mockImplementation(() => undefined);
    for (const [table, section] of [["task_participants", "tasks"], ["announcement_reads", "announcements"], ["notifications", "notifications"]] as const) {
      db.fail = (call) => call.table === table;
      const { data, ok } = await run("my_day");
      expect(ok, table).toBe(true);
      expect(data.sectionsFailed, table).toEqual([section]);
      expect(data, table).not.toHaveProperty(section);
    }
    quiet.mockRestore();
  });

  it("빈 회사(첫날) — 실패 없이 0 으로 답한다", async () => {
    db.tables = { profiles: [{ id: ME, name: "Me" }] };
    const { data } = await run("my_day");
    expect(data).not.toHaveProperty("sectionsFailed");
    expect(data.tasks).toMatchObject({ items: [], matched: 0, omitted: 0, receivedUnconfirmed: 0 });
    expect(data.announcements).toMatchObject({ importantUnread: 0, unread: 0 });
    expect(data.notifications).toEqual({ unread: 0 });
  });
});
