// 알림 B1 검사 뒤 고침 — 보낼 때 기기 거르기 · 배지 끔 · urgency · 미리보기 fail-closed · 배포 순서 방어(칸 없음) · 대기열 채널 단계 · 배지 읽기 실패.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/buildings/catalog", () => ({ notificationBuildingsFor: async () => ({}) }));
const features = vi.hoisted(() => ({ ok: true }));
vi.mock("@/lib/features", () => ({
  tryReadOrganizationFeatures: async () => (features.ok ? { ok: true, features: [] } : { ok: false }),
}));

import type { AppSession } from "@/lib/session";
import { isMissingColumnError } from "@/lib/notifications/b1-schema-fallback";
import { loadPushChannels } from "@/lib/notifications/engine-server";
import { getNotificationBadgeForSession } from "@/lib/notifications/inbox-core";
import { EMPTY_NOTIFICATION_BUILDINGS } from "@/lib/notifications/display";
import { countBadgeForUser, createWebPushSender, loadRecipientPushPrefs } from "@/lib/notifications/web-push-sender";

const ORG = "org-1";
const USER = "user-1";
const CONFIG = { publicKey: "pub", privateKey: "priv", subject: "mailto:ops@example.test" };

type Row = Record<string, unknown>;
type TableSpec = { rows?: Row[]; error?: { code: string; message: string } | null; missing?: string[] };

/** eq · in 을 실제로 거르는 가짜 DB. `missing` 칸을 select · eq 하면 42703(칸 없음). */
function fakeDb(tables: Record<string, TableSpec>) {
  const reads: Array<{ table: string; columns: string }> = [];
  const client = {
    from(table: string) {
      const spec = tables[table] ?? {};
      let columns = "";
      let head = false;
      const used: string[] = [];
      const filters: Array<(r: Row) => boolean> = [];
      let limitN: number | null = null;
      const result = (single: boolean) => {
        reads.push({ table, columns });
        const missing = (spec.missing ?? []).find((c) => used.includes(c) || columns.split(/,\s*/).includes(c));
        if (missing) return { data: null, error: { code: "42703", message: `column ${missing} does not exist` }, count: null };
        if (spec.error) return { data: null, error: spec.error, count: null };
        let rows = (spec.rows ?? []).filter((r) => filters.every((f) => f(r)));
        if (limitN !== null) rows = rows.slice(0, limitN);
        if (head) return { data: null, error: null, count: rows.length };
        return { data: single ? (rows[0] ?? null) : rows, error: null, count: null };
      };
      const chain: Record<string, unknown> = {
        select: (cols: string, opts?: { head?: boolean }) => {
          columns = cols;
          head = Boolean(opts?.head);
          return chain;
        },
        eq: (col: string, value: unknown) => {
          used.push(col);
          filters.push((r) => r[col] === value);
          return chain;
        },
        in: (col: string, values: unknown[]) => {
          used.push(col);
          filters.push((r) => values.includes(r[col]));
          return chain;
        },
        is: (col: string, value: unknown) => {
          filters.push((r) => (r[col] ?? null) === value);
          return chain;
        },
        or: () => chain,
        order: () => chain,
        limit: (n: number) => {
          limitN = n;
          return chain;
        },
        delete: () => chain,
        maybeSingle: async () => result(true),
        then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => Promise.resolve(result(false)).then(resolve, reject),
      };
      return chain;
    },
  };
  return { client: client as never, reads };
}

const delivery = { organization_id: ORG, notification_id: "n-1", recipient_user_id: USER, channel: "push" } as never;
const note = (osLevel: string) => ({
  id: "n-1",
  organization_id: ORG,
  recipient_user_id: USER,
  type: "checkin_staff_call",
  payload: { propertyKey: "bldg-key", callId: "c1", osLevel },
  href: "/mobile/checkin/calls",
});
const sub = (id: string, extra: Row = {}): Row => ({
  id,
  organization_id: ORG,
  user_id: USER,
  endpoint: `https://push.test/${id}`,
  p256dh: "k",
  auth: "a",
  enabled: true,
  level_filter: null,
  ...extra,
});

function sender(countBadge = vi.fn(async () => 4)) {
  const send = vi.fn(async (subscription: { endpoint: string }, payload: string, options: unknown) => {
    void subscription;
    void payload;
    void options;
    return {};
  });
  const s = createWebPushSender({ config: CONFIG, send, loadBuildings: async () => EMPTY_NOTIFICATION_BUILDINGS, countBadge })!;
  return { s, send, countBadge };
}

beforeEach(() => {
  features.ok = true;
});

describe("보낼 때 기기 거르기 · 배지 · urgency", () => {
  it("끈 기기 · 「급한 것만」 기기는 보통 알림을 못 받는다", async () => {
    const { client } = fakeDb({
      notifications: { rows: [note("normal")] },
      push_subscriptions: { rows: [sub("s1"), sub("s2", { enabled: false }), sub("s3", { level_filter: "urgent_only" })] },
    });
    const { s, send } = sender();
    expect(await s(delivery, client)).toEqual({ ok: true });
    expect(send.mock.calls.map((c) => c[0].endpoint)).toEqual(["https://push.test/s1"]);
    expect(send.mock.calls[0][2]).toMatchObject({ urgency: "normal" });
  });

  it("「급한 것만」 기기도 urgent 는 받는다", async () => {
    const { client } = fakeDb({
      notifications: { rows: [note("urgent")] },
      push_subscriptions: { rows: [sub("s3", { level_filter: "urgent_only" })] },
    });
    const { s, send } = sender();
    expect(await s(delivery, client)).toEqual({ ok: true });
    expect(send.mock.calls[0][2]).toMatchObject({ urgency: "high" });
  });

  it("quiet = urgency low", async () => {
    const { client } = fakeDb({ notifications: { rows: [note("quiet")] }, push_subscriptions: { rows: [sub("s1")] } });
    const { s, send } = sender();
    await s(delivery, client);
    expect(send.mock.calls[0][2]).toMatchObject({ urgency: "low" });
  });

  it("앱 아이콘 숫자를 끈 사람 → badge 0(지움), 셈하지 않음", async () => {
    const { client } = fakeDb({
      notifications: { rows: [note("normal")] },
      push_subscriptions: { rows: [sub("s1")] },
      notification_preferences: { rows: [{ organization_id: ORG, user_id: USER, event_key: "*", badge_count: "off", preview_level: null }] },
    });
    const { s, send, countBadge } = sender();
    await s(delivery, client);
    expect(JSON.parse(send.mock.calls[0][1]).badge).toBe(0);
    expect(countBadge).not.toHaveBeenCalled();
  });

  it("배포 순서 방어 — 구독 표에 B1 칸이 없으면 예전 칸으로 다시 읽어 모두에게 보낸다", async () => {
    const { client, reads } = fakeDb({
      notifications: { rows: [note("normal")] },
      push_subscriptions: { rows: [sub("s1"), sub("s2")], missing: ["enabled", "level_filter"] },
    });
    const { s, send } = sender();
    expect(await s(delivery, client)).toEqual({ ok: true });
    expect(send).toHaveBeenCalledTimes(2);
    expect(reads.filter((r) => r.table === "push_subscriptions").map((r) => r.columns)).toEqual([
      "id, endpoint, p256dh, auth, level_filter",
      "id, endpoint, p256dh, auth",
    ]);
  });
});

describe("미리보기 설정 읽기 — fail-closed", () => {
  const prefRow = { organization_id: ORG, user_id: USER, event_key: "*", preview_level: "full", badge_count: null };
  const orgRow = { organization_id: ORG, event_key: "*", preview_level: "full", preview_locked: false };

  it("둘 다 읽히면 정상 계산", async () => {
    const { client } = fakeDb({ notification_org_settings: { rows: [orgRow] }, notification_preferences: { rows: [prefRow] } });
    expect(await loadRecipientPushPrefs(client, ORG, USER)).toEqual({ previewLevel: "full", badgeOn: true });
  });

  it("회사 줄 읽기 실패 → title_only", async () => {
    const { client } = fakeDb({
      notification_org_settings: { error: { code: "57014", message: "timeout" } },
      notification_preferences: { rows: [prefRow] },
    });
    expect((await loadRecipientPushPrefs(client, ORG, USER)).previewLevel).toBe("title_only");
  });

  it("개인 줄 읽기 실패 → title_only", async () => {
    const { client } = fakeDb({
      notification_org_settings: { rows: [orgRow] },
      notification_preferences: { error: { code: "57014", message: "timeout" } },
    });
    expect((await loadRecipientPushPrefs(client, ORG, USER)).previewLevel).toBe("title_only");
  });

  it("칸이 아직 없음(마이그레이션 전) → 예전 동작 safe · 배지 셈", async () => {
    const { client } = fakeDb({
      notification_org_settings: { rows: [orgRow], missing: ["preview_level"] },
      notification_preferences: { rows: [prefRow], missing: ["preview_level"] },
    });
    expect(await loadRecipientPushPrefs(client, ORG, USER)).toEqual({ previewLevel: "safe", badgeOn: true });
  });

  it("칸 없음 판정 — 42703 · PGRST204 만", () => {
    expect(isMissingColumnError({ code: "42703" })).toBe(true);
    expect(isMissingColumnError({ code: "PGRST204" })).toBe(true);
    expect(isMissingColumnError({ code: "57014" })).toBe(false);
    expect(isMissingColumnError(null)).toBe(false);
  });
});

describe("배지 셈", () => {
  const unread = { organization_id: ORG, recipient_user_id: USER, read_at: null };

  it("보내기 — 기능 목록을 못 읽으면 null(배지 안 건드림)", async () => {
    const { client } = fakeDb({ notifications: { rows: [unread] } });
    expect(await countBadgeForUser(client, ORG, USER)).toBe(1);
    features.ok = false;
    expect(await countBadgeForUser(client, ORG, USER)).toBeNull();
  });

  const session = { organization: { id: ORG, name: "x" }, user: { id: USER }, enabledFeatures: [] } as unknown as AppSession;

  it("getNotificationBadgeForSession — 정상 · 숫자 끔", async () => {
    const { client } = fakeDb({
      notifications: { rows: [unread, unread] },
      notification_preferences: { rows: [{ organization_id: ORG, user_id: USER, event_key: "*", badge_count: "off" }] },
    });
    expect(await getNotificationBadgeForSession(session, async () => client)).toEqual({ ok: true, badge: 2, badgeOn: false, tabBadge: true, desktopSound: "urgent" });
  });

  it("안 읽은 수 읽기 실패 → throw 없이 failed", async () => {
    const { client } = fakeDb({ notifications: { error: { code: "57014", message: "timeout" } } });
    expect(await getNotificationBadgeForSession(session, async () => client)).toEqual({ ok: false, error: "failed" });
  });

  it("개인 줄 읽기 실패 → failed, 칸 없음은 켬으로", async () => {
    const broken = fakeDb({ notifications: { rows: [unread] }, notification_preferences: { error: { code: "57014", message: "x" } } });
    expect(await getNotificationBadgeForSession(session, async () => broken.client)).toEqual({ ok: false, error: "failed" });
    const old = fakeDb({ notifications: { rows: [unread] }, notification_preferences: { rows: [], missing: ["badge_count"] } });
    expect(await getNotificationBadgeForSession(session, async () => old.client)).toEqual({ ok: true, badge: 1, badgeOn: true, tabBadge: true, desktopSound: "urgent" });
  });
});

describe("대기열 채널(loadPushChannels) — 단계 거르기", () => {
  const rows = {
    push_subscriptions: {
      rows: [
        { organization_id: ORG, user_id: "a", enabled: true, level_filter: null },
        { organization_id: ORG, user_id: "b", enabled: true, level_filter: "urgent_only" },
        { organization_id: ORG, user_id: "c", enabled: false, level_filter: null },
      ],
    },
    device_push_tokens: { rows: [{ organization_id: ORG, user_id: "b", enabled: true, level_filter: null }] },
  };

  it("보통 알림 — 급한 것만 웹 구독 · 끈 구독은 빠지고 앱 토큰은 남는다", async () => {
    const out = await loadPushChannels(fakeDb(rows).client, ORG, ["a", "b", "c"], "normal");
    expect(Object.fromEntries(out)).toEqual({ a: ["push"], b: ["expo"] });
  });

  it("급함 — 급한 것만 구독도 포함", async () => {
    const out = await loadPushChannels(fakeDb(rows).client, ORG, ["a", "b", "c"], "urgent");
    expect(Object.fromEntries(out)).toEqual({ a: ["push"], b: ["push", "expo"] });
  });

  it("칸이 없으면(마이그레이션 전) 모든 기기 = 켜짐", async () => {
    const old = {
      push_subscriptions: { ...rows.push_subscriptions, missing: ["enabled", "level_filter"] },
      device_push_tokens: { rows: [], missing: ["enabled", "level_filter"] },
    };
    const out = await loadPushChannels(fakeDb(old).client, ORG, ["a", "b", "c"], "normal");
    expect(Object.fromEntries(out)).toEqual({ a: ["push"], b: ["push"], c: ["push"] });
  });
});
