// 알림 연결 묶음 3-a(24a §3-3 따라가기 · 3순위) — 청소 시작 · 끝 · 일반 공지 게시 · 게시판 새 글.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn(() => ({})) }));
vi.mock("@/lib/buildings/catalog", () => ({ getOrgBuildingCatalog: vi.fn() }));
vi.mock("@/lib/announcement-audience-server", () => ({
  loadAnnouncementAudienceMembers: vi.fn(async () => [
    { userId: "author", tier: "manager", employmentType: null, teamIds: [], role: "office_admin" },
    { userId: "staff", tier: "staff", employmentType: null, teamIds: [], role: "field_staff" },
  ]),
}));

import { enqueueNotification } from "@/lib/notifications/enqueue";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { indexBuildingCatalog, type BuildingRecord } from "@/lib/buildings/catalog-model";
import { orgFieldsForUrgency, orgUrgencyOf } from "@/lib/notifications/settings-model";
import { catalogEntry, eventKeyFromLegacy, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import {
  cleaningProgressDedupeKey,
  deleteAnnouncementPublishedNotifications,
  deleteBoardNewPostNotifications,
  forceCompleteProgressNotice,
  loadBuildingFollowers,
  notifyAnnouncementPublished,
  notifyBoardNewPost,
  notifyCleaningProgress,
  scheduleBoardNewPost,
  scheduleCleaningProgress,
  sendAnnouncementPublished,
  shouldNotifyAnnouncementPublished,
  splitSessionRoomLabel,
} from "@/lib/notifications/sources/activity-feed";

const ORG = "11111111-2222-4333-8444-555555555555";
const enqueue = vi.mocked(enqueueNotification);
const loadCatalog = vi.mocked(getOrgBuildingCatalog);

function building(id: string, key: string, canonicalName: string, names: Partial<BuildingRecord["names"]> = {}): BuildingRecord {
  return {
    id,
    key,
    canonicalName,
    names: { ko: null, ja: null, en: null, ...names },
    sortOrder: 0,
    kind: "hotel",
    status: "active",
    address: { ko: null, ja: null, en: null },
    mapUrl: null,
    location: null,
    mapStyle: {},
    timezone: null,
    countryCode: null,
    guestKeyboxVisible: false,
    operationalExcluded: false,
    checkinEnabled: false,
    roomCodeStyle: "raw",
    roomCodePrefix: null,
    payrollSummaryCode: null,
    nameAliases: [],
    guestLinkId: key,
    wholeUnit: false,
    roomLabelAliases: {},
    extraNames: {},
  };
}
const HARBOR = building("b-1", "harbor", "하버", { ja: "ハーバー", en: "Harbor" });
const HARBOR_A = building("b-2", "harbor-a", "하버A", { ja: "ハーバーA", en: "Harbor A" });
const CATALOG = indexBuildingCatalog([HARBOR, HARBOR_A]);

/** delete().eq().like() 사슬을 받아 적는 가짜 서비스. */
function deleteService(error: { message: string } | null = null) {
  const calls: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const op of ["from", "delete", "eq", "like"]) {
    builder[op] = (...args: unknown[]) => {
      calls.push([op, args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error });
  return { service: builder as never, calls };
}

function followsService(rows: { user_id: string; event_key: string | null }[], error: { message: string } | null = null) {
  const filters: Array<[string, unknown[]]> = [];
  const builder: Record<string, unknown> = {};
  for (const op of ["select", "eq"]) {
    builder[op] = (...args: unknown[]) => {
      filters.push([op, args]);
      return builder;
    };
  }
  builder.then = (resolve: (v: unknown) => unknown) => resolve({ data: error ? null : rows, error });
  return { service: { from: () => builder } as never, filters };
}

const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(key);
  return e;
};
const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
const MGR: RecipientMember = { userId: "mgr", tier: "manager" };
const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
const ctx = (over: Partial<RecipientContext> = {}): RecipientContext => ({
  members: [ADMIN, MGR, STAFF],
  duty: { clockedIn: new Set(), scheduled: new Set() },
  nowMinutes: 12 * 60,
  ...over,
});
const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

beforeEach(() => {
  loadCatalog.mockReset();
  loadCatalog.mockResolvedValue(CATALOG);
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0 } as never);
});

describe("카탈로그 — 저장 종류 · 키 되찾기 (마이그레이션 없이 기존 종류)", () => {
  it("네 사건 모두 저장 종류가 있고 3순위 · 앱 안 기본", () => {
    expect(entry("cleaning.started").legacyType).toBe("cleaning_activity");
    expect(entry("cleaning.completed").legacyType).toBe("cleaning_activity");
    expect(entry("announcement.published").legacyType).toBe("announcement_activity");
    expect(entry("board.new_post").legacyType).toBe("board_activity");
    for (const k of ["cleaning.started", "cleaning.completed", "announcement.published", "board.new_post"]) {
      expect(entry(k).priority).toBe(3);
      expect(entry(k).defaultChannels).toEqual(["in_app"]);
    }
    expect(entry("announcement.published").inAppOnly).toBe(true);
  });

  it("payload.eventKey 로 되찾고, 예전 줄(eventKey 없음)은 예전 키 그대로", () => {
    expect(eventKeyFromLegacy("cleaning_activity", { eventKey: "cleaning.started" })).toBe("cleaning.started");
    expect(eventKeyFromLegacy("cleaning_activity", { eventKey: "cleaning.completed" })).toBe("cleaning.completed");
    expect(eventKeyFromLegacy("announcement_activity", { eventKey: "announcement.published" })).toBe("announcement.published");
    expect(eventKeyFromLegacy("announcement_activity", { event: "important_published" })).toBe("announcement.important");
    expect(eventKeyFromLegacy("board_activity", { eventKey: "board.new_post" })).toBe("board.new_post");
    expect(eventKeyFromLegacy("board_activity", { event: "mentioned" })).toBe("mention");
    expect(eventKeyFromLegacy("board_activity", { event: "comment" })).toBe("board.comment_on_mine");
  });
});

describe("받는 사람 — 3순위 기본 꺼짐 · 권한 다시 판정 · 본인 빠짐", () => {
  it("청소: 따라가기 · 개인 켬이 없으면 아무도 안 받는다(빈 회사도 오류 없이)", () => {
    expect(planRecipients({ entry: entry("cleaning.started") }, ctx()).recipients).toEqual([]);
    expect(planRecipients({ entry: entry("cleaning.started"), followerUserIds: ["admin"] }, ctx({ members: [] })).recipients).toEqual([]);
  });

  it("청소: 건물 따라가기한 사람 중 볼 권한(cleaning.read_all) 있는 사람만, 보낸 사람 빠짐", () => {
    const plan = planRecipients(
      { entry: entry("cleaning.started"), actorUserId: "mgr", followerUserIds: ["admin", "mgr", "staff"], buildingId: "b-2" },
      ctx(),
    );
    // 스태프 단계는 cleaning.read_all 이 없다 — 따라가기 줄이 있어도 빠진다.
    expect(ids(plan)).toEqual(["admin"]);
    expect(plan.recipients.map((r) => r.userId)).not.toContain("mgr");
  });

  it("청소: 건물 범위(N6) — 다른 건물만 받는 사람은 빠진다", () => {
    const scopes = new Map([["admin", new Set(["b-1"])]]);
    const plan = planRecipients({ entry: entry("cleaning.completed"), followerUserIds: ["admin"], buildingId: "b-2" }, ctx({ scopes }));
    expect(plan.recipients).toEqual([]);
  });

  it("청소: 건물을 못 찾으면 건물 범위로 줄인 사람은 빠지고 범위 없는 사람만", () => {
    const scopes = new Map([["admin", new Set(["b-1"])]]);
    const prefs = new Map([
      ["admin", { mode: "on" as const }],
      ["mgr", { mode: "on" as const }],
    ]);
    const unknown = planRecipients(
      { entry: entry("cleaning.started"), buildingId: null, buildingUnknown: true },
      ctx({ scopes, eventPrefs: prefs }),
    );
    expect(ids(unknown)).toEqual(["mgr"]);
    // 건물 없는 사건(표시만 안 한 경우)은 예전 그대로 — 범위 사람도 남는다.
    const plain = planRecipients({ entry: entry("cleaning.started"), buildingId: null }, ctx({ scopes, eventPrefs: prefs }));
    expect(ids(plain)).toEqual(["admin", "mgr"]);
  });

  it("3순위: 전체 줄('*') 「on」으로는 켜지지 않고 그 사건을 켠 사람만 — 1 · 2순위는 그대로", () => {
    const globalPrefs = new Map([["mgr", { mode: "on" as const }]]);
    expect(planRecipients({ entry: entry("board.new_post") }, ctx({ globalPrefs })).recipients).toEqual([]);
    const eventPrefs = new Map([["mgr", { mode: "on" as const }]]);
    expect(ids(planRecipients({ entry: entry("board.new_post") }, ctx({ eventPrefs })))).toEqual(["mgr"]);
    // 전체 줄 「off」는 3순위에도 그대로(켠 사건이 없으면 끔)
    const off = new Map([["mgr", { mode: "off" as const }]]);
    expect(
      planRecipients({ entry: entry("cleaning.started"), followerUserIds: ["mgr"], buildingId: "b-1" }, ctx({ globalPrefs: off })).recipients,
    ).toEqual([]);
    // 1순위 사건은 전체 줄 「on」이 있어도 바뀌지 않는다
    const p1 = "integration.disconnected";
    const base = ids(planRecipients({ entry: entry(p1) }, ctx()));
    expect(base.length).toBeGreaterThan(0);
    expect(ids(planRecipients({ entry: entry(p1) }, ctx({ globalPrefs })))).toEqual(base);
  });

  it("회사가 끈 사건은 아무에게도 안 생긴다", () => {
    const plan = planRecipients(
      { entry: entry("board.new_post"), followerUserIds: ["admin"] },
      ctx({ orgEvent: { enabled: false }, eventPrefs: new Map([["admin", { mode: "on" as const }]]) }),
    );
    expect(plan.recipients).toEqual([]);
    expect(plan.suppressed).toBe(true);
  });

  it("게시판 새 글: 개인이 켠 멤버만, 글쓴이 본인은 켜도 빠진다", () => {
    const prefs = new Map([
      ["staff", { mode: "on" as const }],
      ["admin", { mode: "on" as const }],
    ]);
    const plan = planRecipients({ entry: entry("board.new_post"), actorUserId: "admin" }, ctx({ eventPrefs: prefs }));
    expect(ids(plan)).toEqual(["staff"]);
  });

  it("일반 공지: 공지 대상 안에서 켠 사람만, 푸시는 어떤 설정이어도 안 간다(N7)", () => {
    const eventPrefs = new Map([
      ["staff", { mode: "on" as const, push: true }],
      ["mgr", { mode: "on" as const }],
    ]);
    const globalPrefs = new Map([["staff", { deliveryStyle: "all" as const }]]);
    const plan = planRecipients(
      { entry: entry("announcement.published"), audienceUserIds: ["staff"] },
      ctx({ eventPrefs, globalPrefs, orgEvent: { channels: ["in_app", "push"] } }),
    );
    expect(ids(plan)).toEqual(["staff"]); // mgr 는 켰지만 공지 대상이 아님
    expect(plan.recipients[0].channels).toEqual(["in_app"]);
  });
});

describe("공지 — 중요 공지와 겹치지 않고, 수정 · 다시 게시는 안 울림", () => {
  const judge = (over: Partial<Parameters<typeof shouldNotifyAnnouncementPublished>[0]>) =>
    shouldNotifyAnnouncementPublished({ nextStatus: "published", isImportant: false, previousStatus: null, previousPublishedAt: null, ...over });

  it("처음 게시되는 일반 공지만(새로 · 초안에서 게시)", () => {
    expect(judge({})).toBe(true);
    expect(judge({ previousStatus: "draft" })).toBe(true);
    expect(judge({ isImportant: true })).toBe(false);
    expect(judge({ nextStatus: "draft" })).toBe(false);
  });

  it("내렸다 다시 게시 · 게시 중 수정은 안 울림 — published_at 이 빈 예전 게시 줄도", () => {
    expect(judge({ previousStatus: "archived", previousPublishedAt: "2026-12-01T00:00:00Z" })).toBe(false);
    expect(judge({ previousStatus: "published", previousPublishedAt: "2026-12-01T00:00:00Z" })).toBe(false);
    expect(judge({ previousStatus: "published", previousPublishedAt: null })).toBe(false);
  });

  it("저장 안에서 기다려 넣고, 엔진이 던져도 저장을 막지 않는다", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    enqueue.mockRejectedValue(new Error("boom"));
    await expect(
      sendAnnouncementPublished({} as never, {
        organizationId: ORG,
        actorUserId: "author",
        announcementId: "a-1",
        announcementTitle: "t",
        target: { scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] },
      }),
    ).resolves.toBeUndefined();
    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });

  it("일반 → 중요로 올리면 이 공지의 「새 공지」 줄만 지운다(이 회사 · 이 공지 · 이 키)", async () => {
    const { service, calls } = deleteService();
    await deleteAnnouncementPublishedNotifications(service, { organizationId: ORG, announcementId: "a-1" });
    expect(calls).toEqual([
      ["from", ["notifications"]],
      ["delete", []],
      ["eq", ["organization_id", ORG]],
      ["eq", ["source_type", "announcement"]],
      ["eq", ["source_id", "a-1"]],
      ["like", ["dedupe_key", "announcement_published:a-1:%"]],
    ]);
  });

  it("공지 대상(글쓴이 제외)을 audience 로, 공지마다 키 하나 · 내리면 지워지는 source_type", async () => {
    await notifyAnnouncementPublished({} as never, {
      organizationId: ORG,
      actorUserId: "author",
      announcementId: "a-1",
      announcementTitle: "Holiday hours",
      target: { scope: "everyone", tiers: [], employmentTypes: [], teamIds: [] },
    });
    const input = enqueue.mock.calls[0][1];
    expect(input).toMatchObject({
      eventKey: "announcement.published",
      audienceUserIds: ["staff"],
      sourceType: "announcement",
      dedupeKey: "announcement_published:a-1",
      href: "/mobile/announcements/a-1",
    });
  });
});

describe("청소 시작 · 끝 원본", () => {
  it("공용 catalog.lookup — 기준 이름 · 가장 긴 이름 · 대소문자 · 키 · 세 언어 이름, 모르는 건물은 라벨 그대로", () => {
    expect(splitSessionRoomLabel("하버A 201", CATALOG)).toEqual({ building: HARBOR_A, roomLabel: "201" });
    expect(splitSessionRoomLabel("하버 3F", CATALOG)).toEqual({ building: HARBOR, roomLabel: "3F" });
    expect(splitSessionRoomLabel("하버A", CATALOG)).toEqual({ building: HARBOR_A, roomLabel: "" });
    expect(splitSessionRoomLabel("harbor a 201", CATALOG)).toEqual({ building: HARBOR_A, roomLabel: "201" });
    expect(splitSessionRoomLabel("HARBOR 3F", CATALOG)).toEqual({ building: HARBOR, roomLabel: "3F" });
    expect(splitSessionRoomLabel("harbor-a 102", CATALOG)).toEqual({ building: HARBOR_A, roomLabel: "102" });
    expect(splitSessionRoomLabel("ハーバーA 305", CATALOG)).toEqual({ building: HARBOR_A, roomLabel: "305" });
    expect(splitSessionRoomLabel("Unknown 1", CATALOG)).toEqual({ building: null, roomLabel: "Unknown 1" });
    expect(splitSessionRoomLabel("하버A 201", indexBuildingCatalog([]))).toEqual({ building: null, roomLabel: "하버A 201" });
  });

  it("따라가기 줄은 이 회사 · 이 건물만 읽고, 사건 키가 비었거나 같은 것만", async () => {
    const { service, filters } = followsService([
      { user_id: "u1", event_key: null },
      { user_id: "u2", event_key: "cleaning.started" },
      { user_id: "u3", event_key: "cleaning.completed" },
    ]);
    expect(await loadBuildingFollowers(service, ORG, "b-2", "cleaning.started")).toEqual(["u1", "u2"]);
    expect(filters).toContainEqual(["eq", ["organization_id", ORG]]);
    expect(filters).toContainEqual(["eq", ["target_type", "building"]]);
    expect(filters).toContainEqual(["eq", ["target_id", "b-2"]]);
  });

  it("건물 · 따라가는 사람 · 세션마다 키 하나로 넣는다(손님 이름 없음)", async () => {
    const { service } = followsService([{ user_id: "admin", event_key: null }]);
    await notifyCleaningProgress(service, {
      organizationId: ORG,
      actorUserId: "staff",
      event: "cleaning.completed",
      sessionId: "s-1",
      sessionRoomLabel: "하버A 201",
      cleaningDate: "2026-12-15",
    });
    expect(enqueue.mock.calls[0][1]).toMatchObject({
      eventKey: "cleaning.completed",
      actorUserId: "staff",
      followerUserIds: ["admin"],
      buildingId: "b-2",
      buildingUnknown: false,
      dedupeKey: "cleaning_completed:s-1",
      payload: { sessionId: "s-1", buildingName: "하버A", roomLabel: "201", cleaningDate: "2026-12-15" },
    });
    expect(cleaningProgressDedupeKey("cleaning.started", "s-1")).toBe("cleaning_started:s-1");
  });

  it("건물 목록 읽기가 실패하거나 건물을 모르면 건물 모름으로 넣는다(범위 사람에게 새지 않게)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { service } = followsService([]);
    loadCatalog.mockRejectedValueOnce(new Error("catalog down"));
    const base = { organizationId: ORG, actorUserId: "staff", event: "cleaning.started" as const, sessionId: "s-2", cleaningDate: "2026-12-15" };
    await notifyCleaningProgress(service, { ...base, sessionRoomLabel: "하버A 201" });
    expect(enqueue.mock.calls[0][1]).toMatchObject({ buildingId: null, buildingUnknown: true, followerUserIds: [] });
    await notifyCleaningProgress(service, { ...base, sessionRoomLabel: "Unknown 1" });
    expect(enqueue.mock.calls[1][1]).toMatchObject({ buildingId: null, buildingUnknown: true, payload: { buildingName: "", roomLabel: "Unknown 1" } });
    log.mockRestore();
  });

  it("관리자 대리 완료 — 그날 것만, 직원 끝내기와 같은 사건 · 세션", () => {
    const base = { organizationId: ORG, actorUserId: "admin", sessionId: "s-3", sessionRoomLabel: "하버 1", cleaningDate: "2026-12-15" };
    expect(forceCompleteProgressNotice({ ...base, today: "2026-12-15" })).toEqual({
      organizationId: ORG,
      actorUserId: "admin",
      event: "cleaning.completed",
      sessionId: "s-3",
      sessionRoomLabel: "하버 1",
      cleaningDate: "2026-12-15",
    });
    expect(forceCompleteProgressNotice({ ...base, today: "2026-12-16" })).toBeNull();
  });
});

describe("게시판 새 글 원본", () => {
  it("글마다 키 하나, 받는 사람은 엔진이 멤버에서", async () => {
    await notifyBoardNewPost({} as never, { organizationId: ORG, actorUserId: "admin", postId: "p-1", postTitle: "" });
    expect(enqueue.mock.calls[0][1]).toMatchObject({
      eventKey: "board.new_post",
      dedupeKey: "board_new_post:p-1",
      sourceType: "board_post",
      href: "/mobile/board/p-1",
    });
  });

  it("글을 지우거나 신고로 내리면 그 글의 「새 글」 줄만 지운다 — 실패는 로그만", async () => {
    const { service, calls } = deleteService();
    await deleteBoardNewPostNotifications(service, { organizationId: ORG, postId: "p-1" });
    expect(calls).toEqual([
      ["from", ["notifications"]],
      ["delete", []],
      ["eq", ["organization_id", ORG]],
      ["eq", ["source_type", "board_post"]],
      ["eq", ["source_id", "p-1"]],
      ["like", ["dedupe_key", "board_new_post:p-1:%"]],
    ]);
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing = deleteService({ message: "down" });
    await expect(deleteBoardNewPostNotifications(failing.service, { organizationId: ORG, postId: "p-1" })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("알림 실패가 원본 동작을 막지 않는다", () => {
  it("엔진이 던져도 schedule 은 던지지 않고 로그만", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    enqueue.mockRejectedValue(new Error("boom"));
    expect(() =>
      scheduleCleaningProgress({
        organizationId: ORG,
        actorUserId: "staff",
        event: "cleaning.started",
        sessionId: "s-1",
        sessionRoomLabel: "하버A 201",
        cleaningDate: "2026-12-15",
      }),
    ).not.toThrow();
    expect(() => scheduleBoardNewPost({ organizationId: ORG, actorUserId: "a", postId: "p", postTitle: "" })).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe("대시보드 주소 — 받는 쪽에 맞게", () => {
  it("청소 → 청소 현황 그 날, 공지 → 공지 패널, 게시판 → 펼침", () => {
    expect(
      resolveAdminNotificationHref("/mobile/cleaning", {
        payload: { eventKey: "cleaning.started", sessionId: "s", buildingName: "", roomLabel: "1", cleaningDate: "2026-12-15" },
      }),
    ).toBe("/admin/cleaning?date=2026-12-15");
    expect(
      resolveAdminNotificationHref("/mobile/announcements/a-1", {
        payload: { eventKey: "announcement.published", announcementId: "a-1", announcementTitle: "t" },
      }),
    ).toMatch(/^\/admin\/announcements/);
    expect(
      resolveAdminNotificationHref("/mobile/board/p-1", { payload: { eventKey: "board.new_post", postId: "p-1", postTitle: "" } }),
    ).toBeNull();
  });
});

describe("앱 안 알림만(N7 일반 공지) — 설정이 「급해요」 · 푸시를 저장 · 표시하지 않음", () => {
  it("회사: 「급해요」 저장은 거절, 예전 push 줄도 보통으로 보인다 — 다른 사건은 그대로", () => {
    const published = entry("announcement.published");
    expect(orgFieldsForUrgency(published, "urgent", false)).toBeNull();
    expect(orgFieldsForUrgency(published, "normal", false)).toEqual({ channels: null, digest: null });
    expect(orgUrgencyOf(published, { channels: ["in_app", "push"] })).toBe("normal");
    const important = entry("announcement.important");
    expect(orgFieldsForUrgency(important, "urgent", false)).not.toBeNull();
  });
});
