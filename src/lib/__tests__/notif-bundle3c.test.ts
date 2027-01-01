// 알림 연결 묶음 3-c(24a §3-3 3순위) — 수리 완료 · 분실물 등록 · 분실물 반환 · 단계 바뀜. 새 enum 없이 있는 저장 종류 + payload.eventKey.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
vi.mock("@/lib/buildings/catalog", () => {
  const harbor = {
    id: "b-1",
    key: "harbor-a",
    canonicalName: "Harbor A",
    names: { ko: "하버 A", ja: "ハーバーA", en: "Harbor A" },
  };
  return {
    getOrgBuildingCatalog: vi.fn(async () => ({
      lookup: (name: string) => (["harbor a", "harbor-a"].includes(name.trim().toLowerCase()) ? harbor : null),
      byKey: new Map([["harbor-a", harbor]]),
    })),
  };
});

import { enqueueNotification } from "@/lib/notifications/enqueue";
import { catalogEntry, eventKeyFromLegacy, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { canFollow, planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { isN3NotificationPayload } from "@/lib/notifications/types";
import { eventSource, personalSubjectAuto } from "@/lib/notifications/settings-model";
import { maintenanceBecameResolved, notifyMaintenanceResolved } from "@/lib/notifications/sources/maintenance-resolved";
import { notifyLostItemRegistered, notifyLostItemReturned } from "@/lib/notifications/sources/lost-items";
import { notifyMemberTierChanged } from "@/lib/notifications/sources/member-tier";
import { getDictionary, type Locale } from "@/lib/i18n";
import { tierCan } from "@/config/capabilities";

const ORG = "11111111-2222-4333-8444-555555555555";
const ITEM = "22222222-3333-4444-8555-666666666666";
const ACTOR = "33333333-4444-4555-8666-777777777777";
const REPORTER = "44444444-5555-4666-8777-888888888888";
const MEMBERSHIP = "55555555-6666-4777-8888-999999999999";
const NOW = new Date("2026-12-16T03:04:05.000Z");
const enqueue = vi.mocked(enqueueNotification);

type Response = { data?: unknown; error?: { code?: string; message?: string } | null };
function fakeService(tables: Record<string, Response[]>) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const from = (table: string) => {
    const res = () => {
      const queue = tables[table] ?? [];
      const next = queue.length > 1 ? queue.shift()! : (queue[0] ?? {});
      return Promise.resolve({ data: next.data ?? null, error: next.error ?? null });
    };
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "not", "order", "limit", "is", "in", "gte"]) {
      builder[op] = (...args: unknown[]) => {
        filters.push({ table, op, args });
        return builder;
      };
    }
    builder.maybeSingle = () => res();
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => res().then(resolve, reject);
    return builder;
  };
  return { service: { from } as never, filters };
}

const orgFiltered = (filters: Array<{ table: string; op: string; args: unknown[] }>, table: string) =>
  filters.some((f) => f.table === table && f.op === "eq" && f.args[0] === "organization_id" && f.args[1] === ORG);

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const between = (source: string, start: string, end: string) => source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));

beforeEach(() => {
  enqueue.mockReset();
  enqueue.mockResolvedValue({ status: "queued", created: 1, failed: 0, pushQueued: 0 } as never);
});

describe("카탈로그 · 저장 종류 — 새 enum 없이 있는 종류를 나눠 쓴다", () => {
  it("수리 완료는 수리 종류, 분실물은 분실물 종류, 단계 바뀜은 접근 종류 — eventKey 로 되찾는다", () => {
    expect(catalogEntry("maintenance.resolved")?.legacyType).toBe("maintenance_urgent");
    expect(catalogEntry("lost_item.registered")?.legacyType).toBe("lost_item_activity");
    expect(catalogEntry("lost_item.returned")?.legacyType).toBe("lost_item_activity");
    expect(catalogEntry("member.tier_changed")?.legacyType).toBe("platform_access_activity");
    expect(eventKeyFromLegacy("maintenance_urgent", { eventKey: "maintenance.resolved" })).toBe("maintenance.resolved");
    expect(eventKeyFromLegacy("maintenance_urgent", { maintenanceId: "m" })).toBe("maintenance.urgent");
    expect(eventKeyFromLegacy("lost_item_activity", { eventKey: "lost_item.registered" })).toBe("lost_item.registered");
    expect(eventKeyFromLegacy("lost_item_activity", { eventKey: "lost_item.returned" })).toBe("lost_item.returned");
    expect(eventKeyFromLegacy("lost_item_activity", {})).toBe("lost_item.dispose_soon");
    expect(eventKeyFromLegacy("platform_access_activity", { eventKey: "member.tier_changed" })).toBe("member.tier_changed");
    expect(eventKeyFromLegacy("platform_access_activity", {})).toBe("platform_access.requested");
  });

  it("네 사건 모두 「준비 중」이 아니다 — 수리 · 분실물은 기능 스위치가 없어 늘 있음", () => {
    for (const key of ["maintenance.resolved", "lost_item.registered", "lost_item.returned", "member.tier_changed"]) {
      expect(eventSource(key), key).toBeNull();
    }
  });
});

describe("엔진 — 3순위 당사자 사건은 당사자가 자동으로 받는다", () => {
  const entry = (key: string): NotificationCatalogEntry => catalogEntry(key)!;
  const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
  const STAFF: RecipientMember = { userId: "staff", tier: "staff" };
  const REP: RecipientMember = { userId: "rep", tier: "staff" };
  const ctx = (over: Partial<RecipientContext> = {}): RecipientContext => ({
    members: [ADMIN, STAFF, REP],
    duty: { clockedIn: new Set(), scheduled: new Set() },
    nowMinutes: 12 * 60,
    ...over,
  });
  const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

  it("수리 완료 — 신고자 자동 + 따라가기한 볼 권한자, 처리한 사람 빠짐", () => {
    const plan = planRecipients(
      { entry: entry("maintenance.resolved"), subjectUserIds: ["rep"], followerUserIds: ["admin"], actorUserId: "staff" },
      ctx(),
    );
    expect(ids(plan)).toEqual(["admin", "rep"]);
  });

  it("신고자가 처리했으면 신고자에게 안 간다 · 「받지 않기」면 안 간다", () => {
    expect(ids(planRecipients({ entry: entry("maintenance.resolved"), subjectUserIds: ["rep"], actorUserId: "rep" }, ctx()))).toEqual([]);
    const prefs = new Map([["rep", { mode: "off" as const }]]);
    expect(ids(planRecipients({ entry: entry("maintenance.resolved"), subjectUserIds: ["rep"] }, ctx({ eventPrefs: prefs })))).toEqual([]);
  });

  it("단계 바뀜 — 당사자만(따라가기 · 켬 다른 사람은 안 받는다)", () => {
    const prefs = new Map([["admin", { mode: "on" as const }]]);
    const plan = planRecipients(
      { entry: entry("member.tier_changed"), subjectUserIds: ["staff"], actorUserId: "rep" },
      ctx({ eventPrefs: prefs }),
    );
    expect(ids(plan)).toEqual(["staff"]);
  });

  it("수리 완료는 건물 범위 — 범위 밖 켬은 빠지고 범위 안 신고자는 받는다", () => {
    const scopes = new Map([
      ["admin", new Set(["b-2"])],
      ["rep", new Set(["b-1"])],
    ]);
    const prefs = new Map([["admin", { mode: "on" as const }]]);
    const plan = planRecipients(
      { entry: entry("maintenance.resolved"), subjectUserIds: ["rep"], buildingId: "b-1", actorUserId: "staff" },
      ctx({ scopes, eventPrefs: prefs }),
    );
    expect(ids(plan)).toEqual(["rep"]);
  });

  it("수리 완료 — 건물 따라가기한 볼 권한자도 받고, 범위 밖 · 처리한 사람은 빠지고, 신고자 겸 따라가기는 한 번", () => {
    const BOTH: RecipientMember = { userId: "both", tier: "manager" };
    const FAR: RecipientMember = { userId: "far", tier: "admin" };
    const DOER: RecipientMember = { userId: "doer", tier: "admin" };
    const scopes = new Map([["far", new Set(["b-9"])]]);
    const plan = planRecipients(
      {
        entry: entry("maintenance.resolved"),
        subjectUserIds: ["both"],
        followerUserIds: ["admin", "both", "far", "staff", "doer"],
        buildingId: "b-1",
        actorUserId: "doer",
      },
      ctx({ members: [ADMIN, STAFF, BOTH, FAR, DOER], scopes }),
    );
    expect(plan.recipients.map((r) => r.userId).sort()).toEqual(["admin", "both"]);
  });

  it("수리 완료 — 건물은 따라갈 수 있어도 수리 상태 권한이 없으면 빠진다", () => {
    // 스태프는 건물을 따라갈 수 있다(게시판 · 공지 등 누구나 보는 사건) — 그래도 수리 완료는 다시 판정에서 빠진다.
    expect(tierCan("staff", "maintenance_status_change")).toBe(false);
    expect(canFollow("staff", "building", null)).toBe(true);
    const plan = planRecipients(
      { entry: entry("maintenance.resolved"), subjectUserIds: [], followerUserIds: ["staff", "admin"], buildingId: "b-1", actorUserId: "rep" },
      ctx(),
    );
    expect(plan.recipients.map((r) => r.userId)).toEqual(["admin"]);
  });

  it("따라가기 다른 3순위는 그대로 기본 꺼짐", () => {
    expect(planRecipients({ entry: entry("lost_item.registered"), subjectUserIds: ["staff"] }, ctx()).recipients).toEqual([]);
  });
});

describe("수리 완료(maintenance.resolved)", () => {
  const row = {
    id: ITEM,
    status: "closed",
    property_name: "Harbor A",
    room_label: "201",
    is_building_only: false,
    reported_by_user_id: REPORTER,
  };

  it("신고자는 당사자, 수리 건 따라가기한 사람, 키는 건마다 하나, 메모 · 제목 없음", async () => {
    const { service, filters } = fakeService({
      maintenance_reports: [{ data: row }],
      notification_follows: [
        { data: [{ user_id: "u-f", event_key: null }, { user_id: "u-x", event_key: "maintenance.urgent" }] },
        { data: [{ user_id: "u-f", event_key: null }, { user_id: "u-b", event_key: null }] },
      ],
    });
    await notifyMaintenanceResolved(service, { organizationId: ORG, maintenanceId: ITEM, actorUserId: ACTOR });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0]![1];
    expect(filters.some((f) => f.table === "notification_follows" && f.op === "eq" && f.args[0] === "target_type" && f.args[1] === "building")).toBe(true);
    expect(filters.some((f) => f.table === "notification_follows" && f.op === "eq" && f.args[0] === "target_id" && f.args[1] === "b-1")).toBe(true);
    expect([...(input.followerUserIds ?? [])].sort()).toEqual(["u-b", "u-f"]);
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "maintenance.resolved",
      actorUserId: ACTOR,
      subjectUserIds: [REPORTER],
      buildingId: "b-1",
      buildingUnknown: false,
      href: `/mobile/requests/maintenance/${ITEM}`,
      sourceType: "maintenance_report",
      sourceId: ITEM,
      dedupeKey: `maintenance_resolved:${ITEM}`,
      payload: { maintenanceId: ITEM, buildingName: "Harbor A", roomLabel: "201", isBuildingOnly: false },
    });
    expect(Object.keys(input.payload ?? {}).sort()).toEqual(["buildingName", "isBuildingOnly", "maintenanceId", "roomLabel"]);
    expect(orgFiltered(filters, "maintenance_reports")).toBe(true);
    expect(orgFiltered(filters, "notification_follows")).toBe(true);
    expect(filters.some((f) => f.table === "notification_follows" && f.op === "eq" && f.args[0] === "target_type" && f.args[1] === "maintenance")).toBe(true);
  });

  it("건물을 모르면 수리 건 따라가기만 · 건물 모름", async () => {
    const { service, filters } = fakeService({
      maintenance_reports: [{ data: { ...row, property_name: "Nowhere" } }],
      notification_follows: [{ data: [{ user_id: "u-f", event_key: null }] }],
    });
    await notifyMaintenanceResolved(service, { organizationId: ORG, maintenanceId: ITEM, actorUserId: ACTOR });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ followerUserIds: ["u-f"], buildingId: null, buildingUnknown: true });
    expect(filters.some((f) => f.table === "notification_follows" && f.args[0] === "target_type" && f.args[1] === "building")).toBe(false);
  });

  it("다시 열렸거나(완료가 아님) 없으면 안 넣는다", async () => {
    const { service } = fakeService({ maintenance_reports: [{ data: { ...row, status: "in_progress" } }] });
    expect(await notifyMaintenanceResolved(service, { organizationId: ORG, maintenanceId: ITEM, actorUserId: ACTOR })).toBeNull();
    const empty = fakeService({ maintenance_reports: [{ data: null }] });
    expect(await notifyMaintenanceResolved(empty.service, { organizationId: ORG, maintenanceId: ITEM, actorUserId: ACTOR })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("진행 중이던 건이 완료될 때만 — 무효 → 완료 · 완료 유지 · 다른 상태는 안 울림", () => {
    expect(maintenanceBecameResolved("open", "closed")).toBe(true);
    expect(maintenanceBecameResolved("in_progress", "closed")).toBe(true);
    expect(maintenanceBecameResolved("cancelled", "closed")).toBe(false);
    expect(maintenanceBecameResolved("closed", "closed")).toBe(false);
    expect(maintenanceBecameResolved("open", "in_progress")).toBe(false);
  });

  it("현장 처리 · 대시보드 강제 완료 둘 다, 저장 · 활동 로그 다음에 응답 뒤로 넣는다", () => {
    // 본체는 웹 액션 밖에 있다(2027-01-02, 23a §7-30) — 웹 액션과 직원 앱 API 가 같은 함수를 부르니 알림도 거기서 한 번만 넣는다.
    expect(read("src/app/mobile/requests/maintenance/actions.ts")).toContain("return updateMaintenanceHandlingCore(session,");
    const mobile = read("src/lib/maintenance-handling-ops.ts");
    const handle = between(mobile, "export async function updateMaintenanceHandlingCore", 'revalidatePath("/admin/maintenance")');
    expect(handle).toContain("scheduleMaintenanceResolved(");
    expect(handle.indexOf("scheduleMaintenanceResolved(")).toBeGreaterThan(handle.indexOf("await logActivityAfterResponse("));
    expect(handle).toContain("maintenanceBecameResolved(existing.status, input.status)");
    const admin = read("src/app/admin/maintenance/actions.ts");
    const force = between(admin, "export async function applyMaintenanceException", 'revalidatePath("/admin/maintenance")');
    expect(force).toContain("scheduleMaintenanceResolved(");
    expect(force.indexOf("scheduleMaintenanceResolved(")).toBeGreaterThan(force.indexOf("await logActivityAfterResponse("));
    expect(force).toMatch(/input\.kind === "force"[^\n]*\n?[^\n]*scheduleMaintenanceResolved|if \(input\.kind === "force"\)/);
  });
});

describe("분실물 등록 · 반환(lost_item.registered · lost_item.returned)", () => {
  const row = {
    id: ITEM,
    organization_id: ORG,
    status: "registered",
    found_at: "2026-12-16",
    hold_until: null,
    item_name: "Black wallet",
    property_name: "Harbor A",
    room_label: "Harbor A 201",
  };

  it("등록 — 건물 따라가기한 사람, 건물 범위, 키는 분실물마다 하나", async () => {
    const { service, filters } = fakeService({
      lost_items: [{ data: row }],
      notification_follows: [{ data: [{ user_id: "u-b", event_key: "lost_item.registered" }, { user_id: "u-x", event_key: "lost_item.returned" }] }],
    });
    await notifyLostItemRegistered(service, { organizationId: ORG, itemId: ITEM, actorUserId: ACTOR });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "lost_item.registered",
      actorUserId: ACTOR,
      followerUserIds: ["u-b"],
      buildingId: "b-1",
      buildingUnknown: false,
      href: `/mobile/requests/lost-found/${ITEM}`,
      sourceType: "lost_item",
      sourceId: ITEM,
      dedupeKey: `lost_item_registered:${ITEM}`,
      payload: { itemId: ITEM, itemName: "Black wallet", buildingName: "Harbor A", roomLabel: "Harbor A 201" },
    });
    expect(Object.keys(input.payload ?? {}).sort()).toEqual(["buildingName", "itemId", "itemName", "roomLabel"]);
    expect(orgFiltered(filters, "lost_items")).toBe(true);
    expect(orgFiltered(filters, "notification_follows")).toBe(true);
  });

  it("반환 — 지금 반환 상태일 때만, 키는 분실물마다 하나", async () => {
    const { service } = fakeService({
      lost_items: [{ data: { ...row, status: "returned" } }],
      notification_follows: [{ data: [{ user_id: "u-b", event_key: null }] }],
    });
    await notifyLostItemReturned(service, { organizationId: ORG, itemId: ITEM, actorUserId: ACTOR });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({
      eventKey: "lost_item.returned",
      dedupeKey: `lost_item_returned:${ITEM}`,
      followerUserIds: ["u-b"],
    });
    enqueue.mockClear();
    const back = fakeService({ lost_items: [{ data: { ...row, status: "stored" } }] });
    expect(await notifyLostItemReturned(back.service, { organizationId: ORG, itemId: ITEM, actorUserId: ACTOR })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("건물을 못 찾으면 건물 모름 · 따라가기 없음", async () => {
    const { service } = fakeService({ lost_items: [{ data: { ...row, property_name: "Nowhere" } }] });
    await notifyLostItemRegistered(service, { organizationId: ORG, itemId: ITEM, actorUserId: ACTOR });
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ buildingId: null, buildingUnknown: true, followerUserIds: [] });
  });

  it("등록은 공용 만들기(모바일 폼 · 손님 메시지 업무) 성공 뒤, 반환은 대시보드 · 모바일 둘 다 로그 다음", () => {
    const create = read("src/lib/lost-item-create.ts");
    expect(create).toContain("scheduleLostItemRegistered(");
    expect(create.indexOf("scheduleLostItemRegistered(")).toBeGreaterThan(create.indexOf('.from("lost_items").insert('));
    const admin = read("src/app/admin/lost-found/actions.ts");
    const ret = between(admin, "export async function returnLostItem", "export async function disposeLostItem");
    expect(ret.indexOf("scheduleLostItemReturned(")).toBeGreaterThan(ret.indexOf('"lost_item.return"'));
    // 모바일 처리의 본체도 웹 액션 밖에 있다(2027-01-02, 23a §7-30).
    expect(read("src/app/mobile/requests/lost-found/actions.ts")).toContain("return updateLostItemHandlingCore(session,");
    const mobile = read("src/lib/lost-item-handling-ops.ts");
    expect(mobile).toMatch(/if \(becomingReturned\)[\s\S]*scheduleLostItemReturned\(/);
    expect(mobile.lastIndexOf("scheduleLostItemReturned(")).toBeGreaterThan(mobile.indexOf("await logActivityAfterResponse("));
  });
});

describe("단계 바뀜(member.tier_changed) — 당사자만", () => {
  it("당사자 user_id 는 이 회사 멤버십에서, 이름 없음, 바뀔 때마다 새 키", async () => {
    const { service, filters } = fakeService({ memberships: [{ data: { user_id: REPORTER } }] });
    await notifyMemberTierChanged(service, {
      organizationId: ORG,
      membershipId: MEMBERSHIP,
      actorUserId: ACTOR,
      tierFrom: "staff",
      tierTo: "manager",
      changedAt: NOW.toISOString(),
    });
    const input = enqueue.mock.calls[0]![1];
    expect(input).toMatchObject({
      organizationId: ORG,
      eventKey: "member.tier_changed",
      actorUserId: ACTOR,
      subjectUserIds: [REPORTER],
      href: "/account?mode=mobile",
      sourceType: "membership",
      sourceId: MEMBERSHIP,
      dedupeKey: `member_tier_changed:${MEMBERSHIP}:${NOW.toISOString()}`,
      payload: { tierFrom: "staff", tierTo: "manager" },
    });
    expect(input.followerUserIds ?? []).toEqual([]);
    expect(Object.keys(input.payload ?? {}).sort()).toEqual(["tierFrom", "tierTo"]);
    expect(orgFiltered(filters, "memberships")).toBe(true);
  });

  it("멤버십을 못 찾으면 안 넣는다", async () => {
    const { service } = fakeService({ memberships: [{ data: null }] });
    const result = await notifyMemberTierChanged(service, {
      organizationId: ORG,
      membershipId: MEMBERSHIP,
      actorUserId: ACTOR,
      tierFrom: "staff",
      tierTo: "manager",
      changedAt: NOW.toISOString(),
    });
    expect(result).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("공용 액션은 실제로 바뀐 때만 부른다", () => {
    const action = read("src/actions/member-tier.ts");
    expect(action).toMatch(/if \(result\.ok && result\.changed\)[\s\S]*scheduleMemberTierChanged\(/);
  });
});

describe("설정 — 당사자 줄 안내", () => {
  it("3순위 당사자 줄만 안내가 붙는다(카탈로그 받는 사람 종류로)", () => {
    expect(personalSubjectAuto(catalogEntry("maintenance.resolved")!)).toBe(true);
    expect(personalSubjectAuto(catalogEntry("member.tier_changed")!)).toBe(true);
    expect(personalSubjectAuto(catalogEntry("lost_item.registered")!)).toBe(false);
    expect(personalSubjectAuto(catalogEntry("cleaning.assignment_changed")!)).toBe(false);
  });

  it("세 언어 안내 글이 있고 ko 에 한자가 없다", () => {
    for (const locale of ["ko", "ja", "en"] as const) {
      const note = (getDictionary(locale) as unknown as { notificationSettings: { subjectAutoNote?: unknown } }).notificationSettings.subjectAutoNote;
      expect(typeof note).toBe("string");
      expect((note as string).length).toBeGreaterThan(0);
    }
    expect(getDictionary("ko").notificationSettings.subjectAutoNote).not.toMatch(/[\u4e00-\u9fff]/);
  });

  it("공용 개인 설정 줄이 안내를 그린다(모바일 · 대시보드 같은 화면)", () => {
    const src = read("src/components/notification-settings/personal-settings.tsx");
    expect(src).toContain("event.subjectAuto ? <small className=\"ns-pevent__note\">{copy.subjectAutoNote}</small>");
  });
});

describe("표시 · 대시보드 주소", () => {
  const payloads = [
    { eventKey: "maintenance.resolved", maintenanceId: ITEM, buildingName: "Harbor A", roomLabel: "201", isBuildingOnly: false },
    { eventKey: "lost_item.registered", itemId: ITEM, itemName: "Black wallet", buildingName: "Harbor A", roomLabel: "Harbor A 201" },
    { eventKey: "lost_item.returned", itemId: ITEM, itemName: "Black wallet", buildingName: "Harbor A", roomLabel: "Harbor A 201" },
    { eventKey: "member.tier_changed", tierFrom: "staff", tierTo: "manager" },
  ];

  it("세 언어 모두 제목 · 대상 · 설정 이름이 있고 건물은 번역 이름으로", () => {
    for (const payload of payloads) expect(isN3NotificationPayload(payload), payload.eventKey).toBe(true);
    for (const locale of ["ko", "ja", "en"] as Locale[]) {
      const localized = { ko: "하버 A", ja: "ハーバーA", en: "Harbor Alpha" }[locale];
      const names = { "Harbor A": localized };
      for (const payload of payloads) {
        const text = eventNotificationText(payload, locale, names);
        expect(text?.title, `${locale} ${payload.eventKey}`).toBeTruthy();
        expect(text?.object, `${locale} ${payload.eventKey}`).toBeTruthy();
        if ("buildingName" in payload) expect(text?.object).toContain(localized);
        const label = (getDictionary(locale).notificationSettings.events as Record<string, string>)[payload.eventKey];
        expect(label, `${locale} ${payload.eventKey} 설정 이름`).toBeTruthy();
      }
    }
    const tier = eventNotificationText(payloads[3], "ko", {})!;
    expect(tier.object).toContain("매니저");
    const building = eventNotificationText({ ...payloads[0], isBuildingOnly: true }, "en", { "Harbor A": "Harbor Alpha" })!;
    expect(building.object).not.toContain("201");
  });

  it("깨진 단계 값은 N3 로 보지 않는다", () => {
    expect(isN3NotificationPayload({ eventKey: "member.tier_changed", tierFrom: "staff", tierTo: "boss" })).toBe(false);
  });

  it("대시보드 — 수리 패널 · 분실물 패널 · 내 계정(모바일로 넘기지 않음)", () => {
    const href = (mobile: string, payload: Record<string, unknown>) => resolveAdminNotificationHref(mobile, { payload } as never);
    expect(href(`/mobile/requests/maintenance/${ITEM}`, payloads[0])).toBe(`/admin/maintenance?report=${ITEM}`);
    expect(href(`/mobile/requests/lost-found/${ITEM}`, payloads[1])).toBe(`/admin/lost-found?item=${ITEM}`);
    expect(href(`/mobile/requests/lost-found/${ITEM}`, payloads[2])).toBe(`/admin/lost-found?item=${ITEM}`);
    expect(href("/account?mode=mobile", payloads[3])).toBe("/account?mode=admin");
  });
});
