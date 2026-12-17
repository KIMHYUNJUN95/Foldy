// 모바일 알림함 「더 보기」 서버 쪽 — 커서(마이크로초 · 같은 시각 id) · 범위 · 세션 거르기, 손님 새 메시지 합치기 열쇠(2026-12-17).
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/org-locale", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getOrgLocale: async () => ({ timezone: "America/New_York" }),
}));
const incidents = vi.hoisted(() => ({ calls: [] as unknown[] }));
vi.mock("@/lib/notifications/incident-state", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  loadIncidentSnapshots: async (input: unknown) => {
    incidents.calls.push(input);
    return {};
  },
}));

import { buildNotificationViews } from "@/lib/notifications/brief";
import { deleteNotificationsForSession, loadOlderNotificationsForSession, markNotificationsAsReadForSession } from "@/lib/notifications/inbox-core";
import { listNotificationsPage, parseNotificationCursor } from "@/lib/notifications/queries";
import type { NotificationRow } from "@/lib/notifications/types";
import type { AppSession } from "@/lib/session";

const ORG = "11111111-1111-4111-8111-111111111111";
const USER = "22222222-2222-4222-8222-222222222222";
const uid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const CONV_A = uid(901);
const CONV_B = uid(902);

function row(n: number, createdAt: string, extra: Partial<NotificationRow> = {}): NotificationRow {
  return {
    id: uid(n), organization_id: ORG, recipient_user_id: USER, type: "task_overdue", payload: {}, href: "/mobile/tasks",
    read_at: null, created_at: createdAt, source_type: null, source_id: null, actor_user_id: null, ...extra,
  } as unknown as NotificationRow;
}
const guestRow = (n: number, conversationId: string, eventKey = "guest_message.new", extra: Record<string, unknown> = {}) =>
  row(n, "2026-12-17T03:00:00+00:00", {
    type: "guest_message_activity", source_type: "guest_conversation", source_id: conversationId,
    href: `/mobile/messages/${conversationId}`, payload: { eventKey, conversationId, ...extra },
  } as never);

/** 부른 메서드를 적고, notifications 읽기에는 준비한 행을 준다. */
function fakeDb(rows: NotificationRow[]) {
  const calls: Array<[string, ...unknown[]]> = [];
  const db = {
    from(table: string) {
      const self: Record<string, unknown> = new Proxy({}, {
        get(_t, prop: string) {
          if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: table === "notifications" ? rows : [], error: null });
          return (...args: unknown[]) => {
            if (table === "notifications") calls.push([prop, ...args]);
            return self;
          };
        },
      });
      return self;
    },
  };
  return { db: db as never, calls };
}
const loadBuildings = (async () => undefined) as never;
const session = () => ({
  organization: { id: ORG, name: "x" }, user: { id: USER, orgTier: "staff", preferredLanguage: "ko" }, capabilities: [], supportMode: null,
}) as unknown as AppSession;

beforeEach(() => {
  incidents.calls = [];
});

describe("커서", () => {
  it("마이크로초까지 그대로 통과하고, 모양이 다르면 거절한다", () => {
    const ok = { createdAt: "2026-12-17T01:02:03.123456+00:00", id: uid(1) };
    expect(parseNotificationCursor(ok)).toEqual(ok);
    for (const bad of [null, {}, { ...ok, id: "x" }, { ...ok, createdAt: "2026-12-17" }, { ...ok, createdAt: `${ok.createdAt}",id.gt.0` }, { ...ok, id: `${uid(1)})` }]) {
      expect(parseNotificationCursor(bad)).toBeNull();
    }
  });

  it("시각 · id 순으로 읽고, 같은 시각은 id 로 잇는다", async () => {
    const { db, calls } = fakeDb([]);
    const cursor = { createdAt: "2026-12-17T01:02:03.123456+00:00", id: uid(7) };
    await listNotificationsPage(db, { userId: USER, organizationId: ORG, excludeSourceTypes: ["job_post"] }, { limit: 50, before: cursor });
    expect(calls.filter((c) => c[0] === "eq")).toEqual([["eq", "recipient_user_id", USER], ["eq", "organization_id", ORG]]);
    expect(calls.filter((c) => c[0] === "or").map((c) => c[1])).toEqual([
      "source_type.is.null,source_type.not.in.(job_post)",
      `created_at.lt."2026-12-17T01:02:03.123456+00:00",and(created_at.eq."2026-12-17T01:02:03.123456+00:00",id.lt.${uid(7)})`,
    ]);
    expect(calls.filter((c) => c[0] === "order").map((c) => c[1])).toEqual(["created_at", "id"]);
    expect(calls.find((c) => c[0] === "limit")).toEqual(["limit", 51]);
  });

  it("한 줄 더 읽어 남았는지 알고, 커서는 보여 준 마지막 줄", async () => {
    const rows = [row(3, "2026-12-17T03:00:00.000003+00:00"), row(2, "2026-12-17T03:00:00.000002+00:00"), row(1, "2026-12-17T03:00:00.000001+00:00")];
    const more = await listNotificationsPage(fakeDb(rows).db, { userId: USER, organizationId: ORG }, { limit: 2 });
    expect(more.items.map((i) => i.id)).toEqual([uid(3), uid(2)]);
    expect(more.nextCursor).toEqual({ createdAt: "2026-12-17T03:00:00.000002+00:00", id: uid(2) });
    expect((await listNotificationsPage(fakeDb(rows).db, { userId: USER, organizationId: ORG }, { limit: 3 })).nextCursor).toBeNull();
  });
});

describe("loadOlderNotificationsForSession", () => {
  const cursor = { createdAt: "2026-12-17T04:00:00+00:00", id: uid(50) };

  it("세션 없음 · 틀린 커서는 읽지 않고 거절", async () => {
    const never = async () => { throw new Error("db must not be opened"); };
    expect(await loadOlderNotificationsForSession(null, never, cursor, loadBuildings)).toEqual({ ok: false, error: "unauthorized" });
    expect(await loadOlderNotificationsForSession(session(), never, { createdAt: "x", id: "y" }, loadBuildings)).toEqual({ ok: false, error: "invalid" });
  });

  it("회사 시간대로 줄을 만들고 사건 상태도 내 것만 읽는다", async () => {
    const { db } = fakeDb([row(3, "2026-12-17T03:00:00+00:00")]);
    const result = await loadOlderNotificationsForSession(session(), async () => db, cursor, loadBuildings);
    if (!result.ok) throw new Error("expected ok");
    expect(result.items.map((i) => [i.id, i.dayKey])).toEqual([[uid(3), "2026-12-16"]]); // 뉴욕은 아직 16일
    expect(result.nextCursor).toBeNull();
    expect(incidents.calls).toEqual([{ organizationId: ORG, userId: USER, incidentIds: [] }]);
  });

  it("읽기 실패는 failed 로(던지지 않는다)", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadOlderNotificationsForSession(session(), async () => { throw new Error("down"); }, cursor, loadBuildings)).toEqual({ ok: false, error: "failed" });
    log.mockRestore();
  });
});

describe("많은 줄 한 번에 — 200건을 넘어도 빠지지 않는다", () => {
  const many = Array.from({ length: 450 }, (_, i) => uid(i));
  it.each([["읽음", markNotificationsAsReadForSession], ["지우기", deleteNotificationsForSession]])("%s", async (_n, run) => {
    const { db, calls } = fakeDb([]);
    expect((await run(session(), async () => db, many)).result).toEqual({ ok: true });
    expect(calls.filter((c) => c[0] === "in").map((c) => (c[2] as string[]).length)).toEqual([200, 200, 50]);
  });
});

describe("손님 새 메시지 줄의 합치기 열쇠", () => {
  const build = (rows: NotificationRow[]) => buildNotificationViews(rows, { locale: "ko", timeZone: "Asia/Tokyo" }).views;

  it("guest_message.new 만 대화별 열쇠를 갖는다", () => {
    const [a1, a2, b, task] = build([guestRow(4, CONV_A), guestRow(3, CONV_A), guestRow(2, CONV_B), row(1, "2026-12-17T03:00:00+00:00")]);
    expect(a1.mergeKey).toBeTruthy();
    expect(a2.mergeKey).toBe(a1.mergeKey);
    expect(b.mergeKey).not.toBe(a1.mergeKey);
    expect(task.mergeKey ?? null).toBeNull();
  });

  it("답 없음 · AI 넘김 줄은 그대로 따로", () => {
    const views = build([
      guestRow(2, CONV_A, "guest_message.stalled", { minutes: 5, incidentId: uid(70), incidentKey: "k:1" }),
      guestRow(1, CONV_A, "guest_message.ai_handoff", { handoffId: uid(71), reasonCode: "no_evidence" }),
    ]);
    expect(views.map((v) => v.mergeKey ?? null)).toEqual([null, null]);
  });
});
