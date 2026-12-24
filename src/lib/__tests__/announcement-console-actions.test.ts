import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

// 가짜 Supabase — 공지 콘솔 서버 액션의 분기(2026-11-12 공지 점검): 다시 게시한 게시 시각 · 동시 수정 충돌 ·
// 지우기 · 보관 뒤 알림 정리. 체인(from → select/update/delete → eq … → maybeSingle 또는 await)을 기록한다.
type Op = "select" | "insert" | "update" | "delete";
type Call = { table: string; op: Op; filters: Record<string, unknown>; payload?: unknown };
type Responder = (call: Call) => { data: unknown; error: { code?: string; message: string } | null; count?: number | null };

let responder: Responder = () => ({ data: null, error: null });
const events: string[] = [];
const calls: Call[] = [];

function builder(table: string) {
  const call: Call = { table, op: "select", filters: {} };
  const finish = () => {
    calls.push({ ...call, filters: { ...call.filters } });
    events.push(`${table}:${call.op}`);
    return Promise.resolve(responder(call));
  };
  const chain: Record<string, unknown> = {
    select: () => chain,
    insert: (payload: unknown) => ((call.op = "insert"), (call.payload = payload), chain),
    update: (payload: unknown) => ((call.op = "update"), (call.payload = payload), chain),
    delete: () => ((call.op = "delete"), chain),
    eq: (column: string, value: unknown) => ((call.filters[column] = value), chain),
    in: (column: string, values: unknown) => ((call.filters[`${column}:in`] = values), chain),
    maybeSingle: finish,
    single: finish,
    then: (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) => finish().then(resolve, reject),
  };
  return chain;
}

const removed: string[][] = [];
const serviceClient = {
  from: (table: string) => builder(table),
  storage: {
    from: () => ({
      remove: async (paths: string[]) => {
        removed.push(paths);
        return { error: null };
      },
    }),
  },
};

vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect:${to}`);
  },
}));
vi.mock("@/lib/env", () => ({ getPublicSupabaseEnv: () => ({ url: "https://proj.supabase.co" }) }));
// J5 ⑤ — 받는 사람 수는 로그인 사용자 클라이언트로 RPC 를 부른다(권한은 RPC 안에서, 없으면 42501).
type RpcCall = { fn: string; args: Record<string, unknown> };
const rpcCalls: RpcCall[] = [];
let rpcResult: { data: unknown; error: { code?: string; message: string } | null } = { data: 0, error: null };
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: USER } } }) },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      rpcCalls.push({ fn, args });
      return rpcResult;
    },
  }),
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => serviceClient }));
let caps: string[] = ["announcement.create", "announcement.manage"];
/** 0-G G2 — 활성 platform_admins 행이 있는 사람인가(운영자 따로 통과 없어졌는지 보는 데만). */
let operatorRow = false;
vi.mock("@/lib/capabilities-server", () => ({
  memberCapabilities: async () => caps,
}));
// 지금 세션의 조직 — 공지는 이 조직 것만 고친다(PMS 0-F, 17d). 기본은 공지가 속한 ORG.
let sessionOrg = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
vi.mock("@/lib/session", () => ({
  getCurrentAppSession: async () => ({ organization: { id: sessionOrg } }),
}));
vi.mock("@/lib/announcements", () => ({ getAnnouncementReadSummary: vi.fn() }));
const notify = vi.fn(async () => undefined);
const cleanupNotifications = vi.fn(async () => {
  events.push("notifications:cleanup");
});
vi.mock("@/lib/notifications/create", () => ({
  createImportantAnnouncementNotifications: (...args: unknown[]) => notify(...(args as [])),
  deleteAnnouncementNotifications: (...args: unknown[]) => cleanupNotifications(...(args as [])),
}));

// 일반 공지 게시 알림 · 활동 로그는 부른 횟수만 센다(응답이 사라진 새 공지 다시 보내기 — 2026-12-24).
const notifyPublished = vi.fn(async () => undefined);
vi.mock("@/lib/notifications/sources/activity-feed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/notifications/sources/activity-feed")>()),
  sendAnnouncementPublished: (...args: unknown[]) => notifyPublished(...(args as [])),
}));
const activityLog = vi.fn<(entry: { action: string }) => Promise<void>>(async () => undefined);
vi.mock("@/lib/activity-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/activity-log")>()),
  logActivityAfterResponse: (entry: { action: string }) => activityLog(entry),
}));

const USER = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const ORG = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const ID = "11111111-1111-4111-8111-111111111111";
const V1 = "2026-11-12T01:00:00.000000+00:00";
const OLD_PUBLISHED = "2026-10-01T00:00:00.000Z";
const img = (name: string) => `https://proj.supabase.co/storage/v1/object/public/announcement-images/${ORG}/${ID}/${name}`;

function existingRow(extra: Record<string, unknown> = {}) {
  return {
    id: ID,
    organization_id: ORG,
    title: "옛 제목",
    content: "옛 본문",
    created_by_user_id: USER,
    target_scope: "everyone",
    status: "archived",
    is_important: false,
    is_pinned: false,
    show_popup_on_app_open: false,
    popup_until: null,
    allow_comments: false,
    image_urls: [img("old.jpg")],
    published_at: OLD_PUBLISHED,
    archived_at: "2026-10-20T00:00:00.000Z",
    created_at: OLD_PUBLISHED,
    updated_at: V1,
    ...extra,
  };
}

function scenario(row: Record<string, unknown> | null, write: Responder = () => ({ data: [{ id: ID }], error: null })) {
  responder = (call) => {
    if (call.table === "platform_admins") return { data: operatorRow ? { id: "pa" } : null, error: null };
    if (call.table === "announcements" && call.op === "select") {
      // 실제 DB 처럼 조직 조건이 있으면 그 조직 행만 돌려준다.
      const wanted = call.filters["organization_id"];
      return { data: row && wanted !== undefined && wanted !== row["organization_id"] ? null : row, error: null };
    }
    return write(call);
  };
}

const baseInput = {
  announcementId: ID,
  organizationId: ORG,
  title: "새 제목",
  content: "새 본문",
  status: "published" as const,
  targetScope: "everyone" as const,
  targetTiers: [] as string[],
  targetEmploymentTypes: [] as string[],
  targetTeamIds: [] as string[],
  imageUrls: [img("old.jpg")],
  isImportant: false,
  isPinned: false,
  showPopup: false,
  popupUntil: null,
  // 수정 요청은 화면이 본 updated_at 을 꼭 보낸다(J6a — 없으면 invalid_announcement). 새 공지는 쓰지 않는다.
  expectedUpdatedAt: V1 as string | null | undefined,
};

import {
  countAnnouncementRecipients,
  deleteAnnouncementConsole,
  saveAnnouncementConsole,
  setAnnouncementStatusConsole,
} from "@/app/admin/announcements/actions";

beforeEach(() => {
  calls.length = 0;
  events.length = 0;
  removed.length = 0;
  notify.mockClear();
  notifyPublished.mockClear();
  activityLog.mockClear();
  cleanupNotifications.mockClear();
  caps = ["announcement.create", "announcement.manage"];
  sessionOrg = ORG;
  operatorRow = false;
  rpcCalls.length = 0;
  // 게시 때 서버가 받는 사람을 다시 센다(J5 ⑤ 고치기 M1) — 기본은 받는 사람이 있는 회사.
  rpcResult = { data: 5, error: null };
});

describe("0-G G2 — 공지에 운영자 따로 통과 없음(권한 키 하나로 판정, DB 공지 정책과 같음)", () => {
  it("운영자여도 그 회사 권한 키가 없으면(멤버 아님 → 빈 목록) 지우지 못한다", async () => {
    operatorRow = true;
    caps = [];
    scenario(existingRow({ created_by_user_id: "someone-else" }));
    expect(await deleteAnnouncementConsole(ID)).toEqual({ ok: false, error: "forbidden" });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("운영자여도 작성 권한 키가 없으면 새 공지를 만들지 못한다", async () => {
    operatorRow = true;
    caps = [];
    scenario(null);
    expect(await saveAnnouncementConsole({ ...baseInput })).toEqual({ ok: false, error: "forbidden" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("platform_admins 를 더는 읽지 않는다", async () => {
    scenario(existingRow());
    await deleteAnnouncementConsole(ID);
    expect(calls.some((c) => c.table === "platform_admins")).toBe(false);
  });
});

describe("다른 조직 공지는 세션 조직이 아니면 건드리지 못한다(PMS 0-F)", () => {
  const OTHER_ORG = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

  it("상태 변경 — 세션 조직이 다르면 invalid_announcement, 쓰기 없음", async () => {
    sessionOrg = OTHER_ORG;
    scenario(existingRow({ status: "published" }));
    const result = await setAnnouncementStatusConsole(ID, "archived");
    expect(result).toEqual({ ok: false, error: "invalid_announcement" });
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });

  it("지우기 — 세션 조직이 다르면 지우지 않는다", async () => {
    sessionOrg = OTHER_ORG;
    scenario(existingRow());
    const result = await deleteAnnouncementConsole(ID);
    expect(result).toEqual({ ok: false, error: "invalid_announcement" });
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("수정 · 새 공지 — 다른 조직으로 새 공지를 만들 수 없다(세션 조직 아님 → forbidden)", async () => {
    sessionOrg = OTHER_ORG;
    scenario(null);
    const result = await saveAnnouncementConsole({ ...baseInput });
    expect(result).toEqual({ ok: false, error: "forbidden" });
    expect(calls.some((c) => c.op === "insert")).toBe(false);
  });

  it("같은 조직이면 쓰기에 organization_id 조건이 붙는다", async () => {
    scenario(existingRow({ status: "published" }));
    await setAnnouncementStatusConsole(ID, "archived");
    const update = calls.find((c) => c.op === "update");
    expect(update?.filters).toMatchObject({ id: ID, organization_id: ORG });
  });
});

describe("saveAnnouncementConsole — 수정", () => {
  it("보관 공지를 수정 화면에서 게시하면 게시 시각을 지금으로", async () => {
    scenario(existingRow());
    const result = await saveAnnouncementConsole({ ...baseInput, expectedUpdatedAt: V1 });
    expect(result).toEqual({ ok: true });
    const update = calls.find((c) => c.op === "update");
    const payload = update?.payload as { published_at: string; archived_at: null };
    expect(payload.published_at).not.toBe(OLD_PUBLISHED);
    expect(Date.parse(payload.published_at)).toBeGreaterThan(Date.parse(OLD_PUBLISHED));
    expect(payload.archived_at).toBeNull();
  });

  it("게시 중 공지를 고치면 원래 게시 시각 그대로", async () => {
    scenario(existingRow({ status: "published", archived_at: null }));
    await saveAnnouncementConsole({ ...baseInput, expectedUpdatedAt: V1 });
    const payload = calls.find((c) => c.op === "update")?.payload as { published_at: string };
    expect(payload.published_at).toBe(OLD_PUBLISHED);
  });

  it("수정인데 expectedUpdatedAt 이 없으면(빠뜨린 요청) conflict 도 저장도 아닌 invalid_announcement — 쓰기 없음 · 새 사진 치움(J6a)", async () => {
    scenario(existingRow({ status: "published", archived_at: null }));
    for (const missing of [undefined, null, ""]) {
      calls.length = 0;
      removed.length = 0;
      const result = await saveAnnouncementConsole({
        ...baseInput,
        imageUrls: [img("old.jpg"), img("new.jpg")],
        expectedUpdatedAt: missing,
      });
      expect(result, String(missing)).toEqual({ ok: false, error: "invalid_announcement" });
      expect(calls.some((c) => c.op === "update"), String(missing)).toBe(false);
      expect(removed).toEqual([[`${ORG}/${ID}/new.jpg`]]);
    }
  });

  it("불러온 updated_at 으로만 고친다 — 0줄이면 conflict 이고 새로 올린 사진을 치운다", async () => {
    scenario(existingRow({ status: "published", archived_at: null }), () => ({ data: [], error: null }));
    const result = await saveAnnouncementConsole({
      ...baseInput,
      imageUrls: [img("old.jpg"), img("new.jpg")],
      expectedUpdatedAt: V1,
    });
    expect(result).toEqual({ ok: false, error: "conflict" });
    const update = calls.find((c) => c.op === "update");
    expect(update?.filters).toMatchObject({ id: ID, updated_at: V1 });
    expect(removed).toEqual([[`${ORG}/${ID}/new.jpg`]]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("입력이 틀리면(제목 없음) 수정 중 새로 올린 사진만 치운다 — 원래 사진은 그대로", async () => {
    scenario(existingRow({ status: "published" }));
    const result = await saveAnnouncementConsole({
      ...baseInput,
      title: "  ",
      imageUrls: [img("old.jpg"), img("new.jpg")],
      expectedUpdatedAt: V1,
    });
    expect(result).toEqual({ ok: false, error: "invalid_announcement" });
    expect(removed).toEqual([[`${ORG}/${ID}/new.jpg`]]);
    expect(calls.some((c) => c.op === "update")).toBe(false);
  });
});

describe("saveAnnouncementConsole — 새 공지 입력 오류", () => {
  it("그 조직 작성 권한이 있으면 올린 사진을 치운다", async () => {
    scenario(null);
    await saveAnnouncementConsole({ ...baseInput, title: "", imageUrls: [img("new.jpg")] });
    expect(removed).toEqual([[`${ORG}/${ID}/new.jpg`]]);
  });

  it("작성 권한이 없으면 치우지 않는다(남의 폴더를 지우는 통로 막기)", async () => {
    caps = [];
    scenario(null);
    const result = await saveAnnouncementConsole({ ...baseInput, title: "", imageUrls: [img("new.jpg")] });
    expect(result).toEqual({ ok: false, error: "invalid_announcement" });
    expect(removed).toEqual([]);
  });
});

describe("지우기 · 보관 — 알림 정리", () => {
  it("지우기가 성공한 뒤에 그 공지 알림을 지운다", async () => {
    scenario(existingRow());
    expect(await deleteAnnouncementConsole(ID)).toEqual({ ok: true });
    expect(cleanupNotifications).toHaveBeenCalledWith(serviceClient, { organizationId: ORG, announcementId: ID });
    expect(events.indexOf("notifications:cleanup")).toBeGreaterThan(events.indexOf("announcements:delete"));
  });

  it("지우기가 실패하면 알림을 건드리지 않는다", async () => {
    scenario(existingRow(), () => ({ data: null, error: { message: "boom" } }));
    expect(await deleteAnnouncementConsole(ID)).toEqual({ ok: false, error: "save_failed" });
    expect(cleanupNotifications).not.toHaveBeenCalled();
  });

  it("게시 중 공지를 보관하거나 초안으로 내리면 알림을 지운다", async () => {
    for (const next of ["archived", "draft"] as const) {
      cleanupNotifications.mockClear();
      events.length = 0;
      scenario(existingRow({ status: "published" }));
      expect(await setAnnouncementStatusConsole(ID, next)).toEqual({ ok: true });
      expect(cleanupNotifications).toHaveBeenCalledTimes(1);
      expect(events.indexOf("notifications:cleanup")).toBeGreaterThan(events.indexOf("announcements:update"));
    }
  });

  it("게시하거나, 게시 중이 아니던 공지끼리 옮길 때 · 상태 변경이 실패하면 지우지 않는다", async () => {
    scenario(existingRow({ status: "archived" }));
    await setAnnouncementStatusConsole(ID, "published");
    await setAnnouncementStatusConsole(ID, "draft");
    scenario(existingRow({ status: "published" }), () => ({ data: null, error: { message: "boom" } }));
    expect(await setAnnouncementStatusConsole(ID, "archived")).toEqual({ ok: false, error: "save_failed" });
    expect(cleanupNotifications).not.toHaveBeenCalled();
  });
});

// J5 ⑤ — 팀 대상 저장 · 받는 사람 수.
const TEAM_OK = "5a5a5a5a-0000-4000-8000-0000000005a1";
const TEAM_OTHER_ORG = "6b6b6b6b-0000-4000-8000-0000000006b1";
const TEAM_DELETED = "7c7c7c7c-0000-4000-8000-0000000007c1";

/** 이 회사 팀 = TEAM_OK 하나. teams 읽기는 organization_id 조건이 있어야 그 회사 팀만 준다. */
function teamScenario(row: Record<string, unknown> | null, write: Responder = () => ({ data: [{ id: ID }], error: null })) {
  scenario(row, (call) => {
    if (call.table === "teams" && call.op === "select") {
      const asked = (call.filters["id:in"] as string[] | undefined) ?? [];
      return { data: call.filters["organization_id"] === ORG ? asked.filter((id) => id === TEAM_OK).map((id) => ({ id })) : [], error: null };
    }
    return write(call);
  });
}

const rolesInput = (teamIds: string[]) => ({
  ...baseInput,
  targetScope: "roles" as const,
  targetTiers: [] as string[],
  targetEmploymentTypes: [] as string[],
  targetTeamIds: teamIds,
});

describe("J5 ⑤ saveAnnouncementConsole — 팀 대상", () => {
  it("다른 회사 팀을 고르면 invalid_target, 쓰기 없음", async () => {
    teamScenario(null);
    const result = await saveAnnouncementConsole(rolesInput([TEAM_OTHER_ORG]));
    expect(result).toEqual({ ok: false, error: "invalid_target" });
    expect(calls.some((c) => c.table === "announcements" && c.op !== "select")).toBe(false);
    // 팀 확인은 세션 회사로 한정해 읽는다.
    expect(calls.find((c) => c.table === "teams")?.filters["organization_id"]).toBe(ORG);
  });

  it("이 회사 팀이면 저장한다 — 옛 target_roles 는 보내지 않는다(J6c, DB 기본값 '{}')", async () => {
    teamScenario(null);
    const result = await saveAnnouncementConsole(rolesInput([TEAM_OK]));
    expect(result.ok).toBe(true);
    const insert = calls.find((c) => c.table === "announcements" && c.op === "insert");
    expect(insert?.payload).toMatchObject({ target_scope: "roles", target_team_ids: [TEAM_OK] });
    expect(insert?.payload).not.toHaveProperty("target_roles");
  });

  it("지워진 팀이라도 이 공지에 이미 있던 팀이면 수정 저장이 통과한다", async () => {
    teamScenario(existingRow({ target_scope: "roles", target_team_ids: [TEAM_DELETED], status: "published" }));
    const result = await saveAnnouncementConsole(rolesInput([TEAM_DELETED, TEAM_OK]));
    expect(result.ok).toBe(true);
  });

  it("지워진 팀을 새 공지에 넣으면 막는다", async () => {
    teamScenario(null);
    expect(await saveAnnouncementConsole(rolesInput([TEAM_DELETED]))).toEqual({ ok: false, error: "invalid_target" });
  });

  it("골라서인데 세 칸이 모두 비면 invalid_target", async () => {
    teamScenario(null);
    expect(await saveAnnouncementConsole(rolesInput([]))).toEqual({ ok: false, error: "invalid_target" });
  });

  it("DB 트리거가 23514 로 막으면 invalid_target 으로 돌려준다", async () => {
    teamScenario(null, (call) =>
      call.table === "announcements" && call.op === "insert"
        ? { data: null, error: { message: "team org", code: "23514" } as { message: string } }
        : { data: [{ id: ID }], error: null },
    );
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "invalid_target" });
  });
});

describe("J5 ⑤ countAnnouncementRecipients — 서버 RPC 로만 센다", () => {
  const input = {
    organizationId: ORG,
    targetScope: "roles" as const,
    targetTiers: ["staff"],
    targetEmploymentTypes: ["hourly"],
    targetTeamIds: [TEAM_OK],
  };

  it("RPC 에 대상을 그대로 넘기고, 새 공지면 공지 id 없이(함수가 나를 뺀다)", async () => {
    teamScenario(null);
    rpcResult = { data: 7, error: null };
    expect(await countAnnouncementRecipients(input)).toEqual({ ok: true, count: 7 });
    expect(rpcCalls).toEqual([
      {
        fn: "count_announcement_recipients",
        args: {
          p_organization_id: ORG,
          p_target_scope: "roles",
          p_target_tiers: ["staff"],
          p_target_employment_types: ["hourly"],
          p_target_team_ids: [TEAM_OK],
          p_announcement_id: null,
        },
      },
    ]);
  });

  it("수정이면 공지 id 를 넘긴다(함수가 원래 쓴 사람을 뺀다) — 빼는 사람 id 는 넘기지 않는다", async () => {
    teamScenario(existingRow({ created_by_user_id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc" }));
    caps = ["announcement.create", "announcement.manage"];
    rpcResult = { data: 3, error: null };
    await countAnnouncementRecipients({ ...input, announcementId: ID });
    expect(rpcCalls[0].args["p_announcement_id"]).toBe(ID);
    expect(rpcCalls[0].args).not.toHaveProperty("p_exclude_user_id");
  });

  it("세션 회사가 아니면 forbidden, RPC 를 부르지 않는다", async () => {
    sessionOrg = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
    expect(await countAnnouncementRecipients(input)).toEqual({ ok: false, error: "forbidden" });
    expect(rpcCalls).toHaveLength(0);
  });

  it("세 칸이 모두 비면 invalid_target", async () => {
    expect(await countAnnouncementRecipients({ ...input, targetTiers: [], targetEmploymentTypes: [], targetTeamIds: [] })).toEqual({
      ok: false,
      error: "invalid_target",
    });
  });

  it("RPC 가 42501(권한 없음)이면 forbidden, 다른 오류면 count_failed", async () => {
    rpcResult = { data: null, error: { code: "42501", message: "no" } };
    expect(await countAnnouncementRecipients(input)).toEqual({ ok: false, error: "forbidden" });
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await countAnnouncementRecipients(input)).toEqual({ ok: false, error: "count_failed" });
  });
});

describe("J5 ⑤ 고치기 — 수 세기 · 게시 막기 · 팀 사라짐 · 입력 모양", () => {
  const OTHER_AUTHOR = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const writes = () => calls.filter((c) => c.table === "announcements" && c.op !== "select");

  it("받는 사람 0명이면 새 공지 게시를 거절한다(no_recipients) — 쓰기 없음", async () => {
    teamScenario(null);
    rpcResult = { data: 0, error: null };
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "no_recipients" });
    expect(writes()).toHaveLength(0);
    // 새 공지는 공지 id 없이 센다(함수가 나를 뺌 — 작성 창 수와 같게).
    expect(rpcCalls[0].args["p_announcement_id"]).toBeNull();
  });

  it("수를 세지 못하면 게시도 거절한다(count_failed) — 모르면 게시하지 않는다", async () => {
    teamScenario(null);
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "count_failed" });
    expect(writes()).toHaveLength(0);
  });

  it("초안 저장은 세지 않고 0명이어도 저장한다", async () => {
    teamScenario(null);
    rpcResult = { data: 0, error: null };
    expect(await saveAnnouncementConsole({ ...rolesInput([TEAM_OK]), status: "draft" })).toEqual({ ok: true });
    expect(rpcCalls).toHaveLength(0);
  });

  it("게시 중 공지라도 대상을 바꾸면 다시 세고 0명이면 거절 — 공지 id 로 센다", async () => {
    teamScenario(existingRow({ status: "published", created_by_user_id: OTHER_AUTHOR }));
    rpcResult = { data: 0, error: null };
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "no_recipients" });
    expect(rpcCalls[0].args["p_announcement_id"]).toBe(ID);
    expect(writes()).toHaveLength(0);
  });

  it("게시 중 공지를 대상 그대로(순서만 달라도) 본문만 고치면 다시 세지 않는다 — 그 사이 0명이 됐어도 저장", async () => {
    teamScenario(
      existingRow({
        status: "published",
        target_scope: "roles",
        target_tiers: ["staff", "manager"],
        target_employment_types: [],
        target_team_ids: [TEAM_OK],
      }),
    );
    rpcResult = { data: 0, error: null };
    const sameTarget = { ...rolesInput([TEAM_OK]), targetTiers: ["manager", "staff"], content: "본문만 고침" };
    expect(await saveAnnouncementConsole(sameTarget)).toEqual({ ok: true });
    expect(rpcCalls).toHaveLength(0);
    // 같은 공지라도 대상(단계)을 바꾸면 센다 → 0명이면 거절
    const changed = { ...sameTarget, targetTiers: ["staff"] };
    expect(await saveAnnouncementConsole(changed)).toEqual({ ok: false, error: "no_recipients" });
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].args["p_announcement_id"]).toBe(ID);
  });

  it("보관된 공지를 수정 폼으로 다시 게시하면 대상이 같아도 센다 — 0명이면 거절", async () => {
    teamScenario(existingRow({ status: "archived", target_scope: "roles", target_tiers: ["staff"], target_team_ids: [] }));
    rpcResult = { data: 0, error: null };
    const republish = { ...rolesInput([]), targetTiers: ["staff"] };
    expect(await saveAnnouncementConsole(republish)).toEqual({ ok: false, error: "no_recipients" });
    expect(rpcCalls).toHaveLength(1);
    expect(writes()).toHaveLength(0);
  });

  it("패널의 게시 · 다시 게시도 0명 · 세기 실패면 거절, 보관 · 초안은 세지 않는다", async () => {
    scenario(existingRow({ status: "draft", target_scope: "roles", target_tiers: ["admin"] }));
    rpcResult = { data: 0, error: null };
    expect(await setAnnouncementStatusConsole(ID, "published")).toEqual({ ok: false, error: "no_recipients" });
    rpcResult = { data: null, error: { code: "XX000", message: "boom" } };
    expect(await setAnnouncementStatusConsole(ID, "published")).toEqual({ ok: false, error: "count_failed" });
    expect(writes()).toHaveLength(0);
    expect(rpcCalls[0].args).toMatchObject({ p_target_scope: "roles", p_target_tiers: ["admin"], p_announcement_id: ID });
    rpcCalls.length = 0;
    expect(await setAnnouncementStatusConsole(ID, "archived")).toEqual({ ok: true });
    expect(rpcCalls).toHaveLength(0);
    rpcResult = { data: 2, error: null };
    expect(await setAnnouncementStatusConsole(ID, "published")).toEqual({ ok: true });
  });

  it("원래 팀이 사용자가 빼지 않았는데 사라지면 거절(M2) — 직접 뺐으면 통과", async () => {
    teamScenario(existingRow({ status: "published", target_scope: "roles", target_team_ids: [TEAM_DELETED, TEAM_OK] }));
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "invalid_target" });
    expect(writes()).toHaveLength(0);
    expect(await saveAnnouncementConsole({ ...rolesInput([TEAM_OK]), removedTargetTeamIds: [TEAM_DELETED] })).toEqual({ ok: true });
  });

  it("「전체」로 바꾸면 원래 팀이 빠져도 통과(범위를 직접 바꿈)", async () => {
    teamScenario(existingRow({ status: "published", target_scope: "roles", target_team_ids: [TEAM_DELETED] }));
    expect(await saveAnnouncementConsole({ ...baseInput })).toEqual({ ok: true });
  });

  it("팀 표를 못 읽으면 invalid_target 이 아니라 save_failed(L4)", async () => {
    scenario(null, (call) =>
      call.table === "teams" ? { data: null, error: { message: "down" } } : { data: [{ id: ID }], error: null },
    );
    expect(await saveAnnouncementConsole(rolesInput([TEAM_OK]))).toEqual({ ok: false, error: "save_failed" });
  });

  it("모양이 깨진 대상 입력은 500 이 아니라 invalid_target", async () => {
    teamScenario(null);
    const broken = [
      { targetTiers: "staff" },
      { targetEmploymentTypes: { 0: "hourly" } },
      { targetTeamIds: [123] },
      { targetTeamIds: "5a5a5a5a-0000-4000-8000-0000000005a1" },
      { targetScope: 7 },
    ];
    for (const patch of broken) {
      const input = { ...rolesInput([TEAM_OK]), ...patch } as unknown as Parameters<typeof saveAnnouncementConsole>[0];
      expect(await saveAnnouncementConsole(input)).toEqual({ ok: false, error: "invalid_target" });
    }
    expect(writes()).toHaveLength(0);
  });

  it("남의 공지 id 는 그 공지를 고칠 수 있을 때만 넘긴다 — 아니면 새 공지처럼(나를 뺌)", async () => {
    const input = { organizationId: ORG, targetScope: "everyone" as const, targetTiers: [], targetEmploymentTypes: [], targetTeamIds: [], announcementId: ID };
    scenario(existingRow({ created_by_user_id: OTHER_AUTHOR }));
    caps = ["announcement.create"]; // 관리 권한 없음 + 작성자 아님 → 고칠 수 없음
    await countAnnouncementRecipients(input);
    expect(rpcCalls[0].args["p_announcement_id"]).toBeNull();
    caps = ["announcement.create", "announcement.manage"];
    await countAnnouncementRecipients(input);
    expect(rpcCalls[1].args["p_announcement_id"]).toBe(ID);
  });
});

describe("응답이 사라진 새 공지 — 같은 id 로 다시 보내기(2026-12-24)", () => {
  const OTHER_ORG = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  const newInput = { ...baseInput, expectedUpdatedAt: undefined, isNew: true };
  /** 첫 요청이 저장한 줄 — newInput 과 내용이 같고, 만든 뒤 아무도 고치지 않았다(created_at = updated_at). */
  const savedRow = (extra: Record<string, unknown> = {}) =>
    existingRow({
      title: "새 제목",
      content: "새 본문",
      status: "published",
      target_tiers: [],
      target_employment_types: [],
      target_team_ids: [],
      published_at: V1,
      archived_at: null,
      created_at: V1,
      updated_at: V1,
      ...extra,
    });
  type Read = Record<string, unknown> | null | "fail";
  /**
   * 공지 줄 읽기를 차례대로 돌려준다(마지막 값은 계속) — "fail" 은 읽기 오류. 알림 줄 수(`notifications` count)와
   * insert 결과도 정한다.
   */
  function replay(options: {
    reads: Read[];
    insertError?: { code: string; message: string } | null;
    notificationCount?: number | "fail";
  }) {
    let readIndex = 0;
    responder = (call) => {
      if (call.table === "announcements" && call.op === "select") {
        const read = options.reads[Math.min(readIndex, options.reads.length - 1)];
        readIndex += 1;
        if (read === "fail") return { data: null, error: { message: "read failed" } };
        const wanted = call.filters["organization_id"];
        return { data: read && wanted !== undefined && wanted !== read["organization_id"] ? null : read, error: null };
      }
      if (call.table === "announcements" && call.op === "insert") return { data: null, error: options.insertError ?? null };
      if (call.table === "notifications" && call.op === "select") {
        return options.notificationCount === "fail"
          ? { data: null, error: { message: "count failed" }, count: null }
          : { data: null, error: null, count: options.notificationCount ?? 0 };
      }
      return { data: [{ id: ID }], error: null };
    };
  }
  const writes = () => calls.filter((c) => c.table === "announcements" && c.op !== "select");
  const logged = () => activityLog.mock.calls.map(([entry]) => entry.action);

  it("처음 보내는 새 공지(isNew) — 한 번 만들고 알림 · 활동 로그도 한 번", async () => {
    replay({ reads: [null] });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["insert"]);
    expect(notifyPublished).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(["announcement.create"]);
  });

  it("같은 내용 — 새로 만들지 않고 성공, 활동 로그 없음, 사진 안 지움", async () => {
    replay({ reads: [savedRow()], notificationCount: 4 });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: true });
    expect(writes()).toEqual([]);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("같은 내용인데 알림 줄이 하나도 없으면(첫 요청이 알림 전에 죽음) 알림만 한 번 다시 부른다", async () => {
    replay({ reads: [savedRow()], notificationCount: 0 });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: true });
    expect(notifyPublished).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
    expect(logged()).toEqual([]);
  });

  it("같은 내용 · 중요 공지 — 알림 줄이 없을 때만 중요 알림을 한 번", async () => {
    replay({ reads: [savedRow({ is_important: true })], notificationCount: 0 });
    expect(await saveAnnouncementConsole({ ...newInput, isImportant: true })).toEqual({ ok: true });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notifyPublished).not.toHaveBeenCalled();

    notify.mockClear();
    replay({ reads: [savedRow({ is_important: true })], notificationCount: 2 });
    expect(await saveAnnouncementConsole({ ...newInput, isImportant: true })).toEqual({ ok: true });
    expect(notify).not.toHaveBeenCalled();
  });

  it("알림 줄 수를 읽지 못하면 다시 부르지 않는다(모르면 보내지 않음)", async () => {
    replay({ reads: [savedRow()], notificationCount: "fail" });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: true });
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("같은 내용 · 임시 저장 — 알림을 읽지도 부르지도 않는다", async () => {
    replay({ reads: [savedRow({ status: "draft", published_at: null })] });
    expect(await saveAnnouncementConsole({ ...newInput, status: "draft" })).toEqual({ ok: true });
    expect(calls.some((c) => c.table === "notifications")).toBe(false);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(writes()).toEqual([]);
  });

  it("다른 내용(임시 저장 → 게시) · 아무도 안 고친 줄 — 수정 경로로 저장, 게시 알림 한 번 · 활동 로그 한 번", async () => {
    replay({ reads: [savedRow({ status: "draft", published_at: null })] });
    expect(await saveAnnouncementConsole({ ...newInput, title: "고친 제목" })).toEqual({ ok: true });
    const ops = writes();
    expect(ops.map((c) => c.op)).toEqual(["update"]);
    // 잠금 값은 서버가 읽은 줄의 updated_at — 그사이 누가 고치면 0줄(conflict).
    expect(ops[0]?.filters["updated_at"]).toBe(V1);
    expect((ops[0]?.payload as { title: string; status: string }).title).toBe("고친 제목");
    expect(rpcCalls).toHaveLength(1);
    expect(notifyPublished).toHaveBeenCalledTimes(1);
    expect(logged()).toEqual(["announcement.update"]);
  });

  it("다른 내용 · 게시 중이던 줄 — 본문만 고치고, 알림 줄이 이미 있으면 다시 알리지 않는다", async () => {
    replay({ reads: [savedRow()], notificationCount: 3 });
    expect(await saveAnnouncementConsole({ ...newInput, content: "고친 본문" })).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["update"]);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
  });

  it("다른 내용 · 사진을 빼고 더함 — 저장된 줄에서 빠진 사진만 지운다", async () => {
    replay({ reads: [savedRow({ image_urls: [img("old.jpg"), img("keep.jpg")] })], notificationCount: 1 });
    expect(await saveAnnouncementConsole({ ...newInput, imageUrls: [img("keep.jpg"), img("added.jpg")] })).toEqual({ ok: true });
    expect(removed).toEqual([[`${ORG}/${ID}/old.jpg`]]);
  });

  it("다른 내용 · 이미 고쳐진 줄(updated_at ≠ created_at) — conflict, 쓰지 않고 저장된 사진은 안 지움", async () => {
    replay({ reads: [savedRow({ updated_at: "2026-11-12T02:00:00.000000+00:00" })] });
    expect(await saveAnnouncementConsole({ ...newInput, title: "고친 제목", imageUrls: [img("old.jpg"), img("new.jpg")] })).toEqual({
      ok: false,
      error: "conflict",
    });
    expect(writes()).toEqual([]);
    expect(removed.flat()).toEqual([`${ORG}/${ID}/new.jpg`]);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
  });

  it("남의 공지 id(같은 회사 · 관리 권한이 있어도) — 다른 회사 id 와 같은 답(save_failed), 쓰기 · 사진 삭제 · 알림 없음", async () => {
    replay({ reads: [savedRow({ created_by_user_id: "dddddddd-dddd-4ddd-8ddd-dddddddddddd" })] });
    expect(await saveAnnouncementConsole({ ...newInput, title: "덮어쓰기", imageUrls: [img("x.jpg")] })).toEqual({
      ok: false,
      error: "save_failed",
    });
    expect(writes()).toEqual([]);
    expect(removed).toEqual([]);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(notify).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
  });

  it("다른 회사 공지 id — 세션 회사에서는 안 보이고 insert 가 23505 로 막힌다 → save_failed, 그 줄은 건드리지 않는다", async () => {
    replay({ reads: [savedRow({ organization_id: OTHER_ORG })], insertError: { code: "23505", message: "duplicate key" } });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "save_failed" });
    expect(writes().map((c) => c.op)).toEqual(["insert"]);
    // 지우는 것은 내 회사 폴더의 내가 올린 사진뿐.
    expect(removed.flat().every((path) => path.startsWith(`${ORG}/${ID}/`))).toBe(true);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
  });

  it("작성 권한이 없으면 내 공지 id 여도 forbidden(없는 id 와 같은 답)", async () => {
    caps = [];
    replay({ reads: [savedRow()] });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "forbidden" });
    expect(writes()).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("23505 경합 — 진 쪽은 다시 읽어 같은 내용이면 성공, 이긴 쪽 사진을 지우지 않고 활동 로그도 남기지 않는다", async () => {
    replay({ reads: [null, savedRow()], insertError: { code: "23505", message: "duplicate key" }, notificationCount: 2 });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["insert"]);
    expect(removed).toEqual([]);
    expect(notifyPublished).not.toHaveBeenCalled();
    expect(logged()).toEqual([]);
  });

  it("게시로 저장됐는데 알림 줄이 0개인 채 내용을 고쳐 다시 보냄 — 일반 공지는 게시 알림이 한 번 간다", async () => {
    replay({ reads: [savedRow()], notificationCount: 0 });
    expect(await saveAnnouncementConsole({ ...newInput, content: "고친 본문" })).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["update"]);
    expect(notifyPublished).toHaveBeenCalledTimes(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("게시로 저장됐는데 알림 줄이 0개인 채 내용을 고쳐 다시 보냄 — 중요 공지는 중요 알림이 한 번 간다", async () => {
    replay({ reads: [savedRow({ is_important: true })], notificationCount: 0 });
    expect(await saveAnnouncementConsole({ ...newInput, isImportant: true, content: "고친 본문" })).toEqual({ ok: true });
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notifyPublished).not.toHaveBeenCalled();
  });

  it("다시 보낸 새 공지는 팀 유지 검사를 건너뛴다 — 저장된 팀을 다른 팀으로 바꿔도(뺀 팀 목록 없이) 저장된다", async () => {
    const T1 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
    const T2 = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";
    replay({ reads: [savedRow({ status: "draft", published_at: null, target_scope: "roles", target_team_ids: [T1] })] });
    const base = responder;
    responder = (call) => (call.table === "teams" ? { data: [{ id: T2 }], error: null } : base(call));
    expect(
      await saveAnnouncementConsole({ ...newInput, status: "draft", targetScope: "roles", targetTeamIds: [T2] }),
    ).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["update"]);
  });

  it("팝업 시각의 표기만 다르거나(+09:00 ↔ +00:00) 대상 배열 순서만 다르면 같은 내용 — 쓰기 0번", async () => {
    const TA = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1";
    const TB = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee2";
    replay({
      reads: [
        savedRow({
          show_popup_on_app_open: true,
          popup_until: "2027-06-01T03:00:00+00:00",
          target_scope: "roles",
          target_tiers: ["manager", "staff"],
          target_team_ids: [TA, TB],
        }),
      ],
      notificationCount: 1,
    });
    expect(
      await saveAnnouncementConsole({
        ...newInput,
        showPopup: true,
        popupUntil: "2027-06-01T12:00:00+09:00",
        targetScope: "roles",
        targetTiers: ["staff", "manager"],
        targetTeamIds: [TB, TA],
      }),
    ).toEqual({ ok: true });
    expect(writes()).toEqual([]);
    expect(logged()).toEqual([]);
  });

  it("다시 보낸 요청의 사진 주소가 이 공지 폴더 것이 아니면 invalid_images — 쓰기 · 사진 삭제 없음", async () => {
    replay({ reads: [savedRow()] });
    const foreign = `https://proj.supabase.co/storage/v1/object/public/announcement-images/${OTHER_ORG}/${ID}/x.jpg`;
    // 같이 보낸 이 공지 폴더 사진도 지우지 않는다(수정 경로의 「새로 올린 사진 치우기」로 넘어가지 않는다).
    expect(
      await saveAnnouncementConsole({ ...newInput, title: "고친 제목", imageUrls: [foreign, img("fresh.jpg")] }),
    ).toEqual({
      ok: false,
      error: "invalid_images",
    });
    expect(writes()).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("23505 뒤 다시 읽어도 줄이 없으면 그대로 끝난다 — insert 는 한 번", async () => {
    replay({ reads: [null], insertError: { code: "23505", message: "duplicate key" } });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "save_failed" });
    expect(writes().map((c) => c.op)).toEqual(["insert"]);
  });

  it("23505 뒤 다시 도는 것은 한 번뿐 — 줄이 보였다 사라졌다 해도 insert 는 두 번에서 멈춘다(무한 반복 없음)", async () => {
    // 읽기: 없음 → (23505 뒤) 있음 → (다시 돌 때) 없음 → (23505 뒤) 있음 → … 막지 않으면 끝없이 돈다.
    replay({
      reads: [null, savedRow(), null, savedRow(), null, savedRow(), null, savedRow(), null],
      insertError: { code: "23505", message: "duplicate key" },
    });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "save_failed" });
    expect(writes().map((c) => c.op)).toEqual(["insert", "insert"]);
  });

  it("게시 응답을 잃은 뒤 「초안 저장」으로 다시 눌러 초안이 되면 — 이미 나간 그 공지 알림을 지운다", async () => {
    replay({ reads: [savedRow()], notificationCount: 3 });
    expect(await saveAnnouncementConsole({ ...newInput, status: "draft" })).toEqual({ ok: true });
    expect(writes().map((c) => c.op)).toEqual(["update"]);
    expect(cleanupNotifications).toHaveBeenCalledTimes(1);
    expect(cleanupNotifications.mock.calls[0]?.[1 as never]).toEqual({ organizationId: ORG, announcementId: ID });
    expect(notifyPublished).not.toHaveBeenCalled();
  });

  it("보통 수정 경로도 게시 → 초안이면 알림을 지우고, 게시 → 게시는 지우지 않는다", async () => {
    scenario(existingRow({ status: "published", archived_at: null }));
    expect(await saveAnnouncementConsole({ ...baseInput, status: "draft" })).toEqual({ ok: true });
    expect(cleanupNotifications).toHaveBeenCalledTimes(1);

    cleanupNotifications.mockClear();
    scenario(existingRow({ status: "published", archived_at: null }));
    expect(await saveAnnouncementConsole(baseInput)).toEqual({ ok: true });
    expect(cleanupNotifications).not.toHaveBeenCalled();
  });

  it("23505 뒤 다시 읽기가 실패하면 save_failed — 모르면 사진을 지우지 않는다", async () => {
    replay({ reads: [null, "fail"], insertError: { code: "23505", message: "duplicate key" } });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "save_failed" });
    expect(removed).toEqual([]);
  });

  it("처음 읽기가 실패하면 save_failed — 만들지도 지우지도 않는다", async () => {
    replay({ reads: ["fail"] });
    expect(await saveAnnouncementConsole(newInput)).toEqual({ ok: false, error: "save_failed" });
    expect(writes()).toEqual([]);
    expect(removed).toEqual([]);
  });

  it("입력 오류 정리 — 공지가 있는지 읽지 못하면 사진을 지우지 않는다", async () => {
    replay({ reads: ["fail"] });
    expect(await saveAnnouncementConsole({ ...newInput, title: " " })).toEqual({ ok: false, error: "invalid_announcement" });
    expect(removed).toEqual([]);
  });

  it("isNew 가 없는 수정 요청은 그대로 — expectedUpdatedAt 이 없으면 invalid_announcement(J6a)", async () => {
    replay({ reads: [savedRow()] });
    expect(await saveAnnouncementConsole({ ...baseInput, expectedUpdatedAt: undefined })).toEqual({
      ok: false,
      error: "invalid_announcement",
    });
    expect(writes()).toEqual([]);
  });
});
