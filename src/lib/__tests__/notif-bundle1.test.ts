// 알림 연결 묶음 1(24a · 결정 E4~E6 · P3) — 손님 메시지 · 연동 사건의 모양 · 중복 막기 · 받는 사람 · 닫기 · 화면 글 · 주소.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));
vi.mock("@/lib/notifications/enqueue", () => ({ enqueueNotification: vi.fn(), closeNotificationIncident: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: vi.fn() }));
const orgTz = vi.hoisted(() => ({ timezone: "America/New_York" }));
vi.mock("@/lib/org-locale", () => ({ readOrgLocale: vi.fn(async () => ({ timezone: orgTz.timezone })) }));

import { closeNotificationIncident, enqueueNotification } from "@/lib/notifications/enqueue";
import { catalogEntry, eventKeyFromLegacy, type NotificationCatalogEntry } from "@/lib/notifications/catalog";
import { planRecipients, type RecipientContext, type RecipientMember } from "@/lib/notifications/recipients";
import {
  closeGuestStalledIncidents,
  guestMessageNewEvent,
  guestMessageStalledEvent,
  runGuestStalledCheck,
  shouldCloseStalledAfterApply,
  stillStalled,
  type GuestStalledCandidate,
} from "@/lib/notifications/sources/guest-messages";
import {
  INVENTORY_WEBHOOK_DEFAULT_MINUTES,
  integrationDisconnectedEvent,
  inventoryWebhookGapHours,
  hasLiveBeds24Reservations,
  notifyReviewSyncFailed,
  notifyTranslationQuota,
  loadEventTriggerMinutes,
  resetTranslationQuotaMemo,
  reviewSyncFailedEvent,
  runInventoryWebhookCheck,
  translationQuotaEvent,
} from "@/lib/notifications/sources/integrations";
import { resolveAdminNotificationHref } from "@/lib/notifications/admin-href";
import { eventNotificationText } from "@/lib/notifications/event-display";
import { eventSource } from "@/lib/notifications/settings-model";
import type { Locale } from "@/lib/i18n";

const ORG = "org-1";
const CONV = "11111111-2222-4333-8444-555555555555";
const enqueue = vi.mocked(enqueueNotification);
const closeIncident = vi.mocked(closeNotificationIncident);

const entry = (key: string): NotificationCatalogEntry => {
  const e = catalogEntry(key);
  if (!e) throw new Error(`no catalog entry ${key}`);
  return e;
};
// 회사 단계로 답장 권한 — 어드민 · 매니저는 답장, 스태프는 보기만 아닐 수 있다. 여기선 재료만 맞춘다.
const ADMIN: RecipientMember = { userId: "admin", tier: "admin" };
const MGR: RecipientMember = { userId: "mgr", tier: "manager" };
const ctx = (members: RecipientMember[] = [ADMIN, MGR]): RecipientContext => ({
  members,
  duty: { clockedIn: new Set(), scheduled: new Set() },
  nowMinutes: 12 * 60,
});
const ids = (plan: ReturnType<typeof planRecipients>) => plan.recipients.map((r) => r.userId).sort();

type Response = { data?: unknown; error?: { code?: string; message?: string } | null };
/** 표마다 정해 둔 응답을 돌려주는 가짜 service — 거른 조건 · 넣은 줄을 기록한다. */
function fakeService(tables: Record<string, Response>, rpc: Record<string, Response> = {}) {
  const filters: Array<{ table: string; op: string; args: unknown[] }> = [];
  const inserts: Array<{ table: string; row: unknown }> = [];
  const from = (table: string) => {
    const res = () => Promise.resolve({ data: tables[table]?.data ?? null, error: tables[table]?.error ?? null });
    const builder: Record<string, unknown> = {};
    for (const op of ["select", "eq", "neq", "not", "order", "limit", "like", "is", "in", "gte", "update"]) {
      builder[op] = (...args: unknown[]) => {
        filters.push({ table, op, args });
        return builder;
      };
    }
    builder.maybeSingle = () => res();
    builder.insert = (row: unknown) => {
      inserts.push({ table, row });
      return Promise.resolve({ error: null });
    };
    builder.then = (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => res().then(resolve, reject);
    return builder;
  };
  const service = {
    from,
    rpc: (name: string) => Promise.resolve({ data: rpc[name]?.data ?? null, error: rpc[name]?.error ?? null }),
  };
  return { service: service as never, filters, inserts };
}

beforeEach(() => {
  enqueue.mockReset();
  closeIncident.mockReset();
  resetTranslationQuotaMemo();
  orgTz.timezone = "America/New_York";
});

describe("guest_message.new — P3 · E5", () => {
  const PREV = "2026-12-15T00:30:00.000Z";
  const base = { organizationId: ORG, conversationId: CONV, previousLastMessageAt: PREV, latestGuestAt: "2026-12-15T01:00:00.000Z" };

  it("답장 대기로 들어올 때만 한 번 — 기다리는 중 더 온 메시지 · 대기 아닌 상태는 울리지 않음", () => {
    const e = guestMessageNewEvent({ ...base, previousStatus: "done", status: "awaiting" }, null);
    expect(e).not.toBeNull();
    expect(e!.eventKey).toBe("guest_message.new");
    expect(e!.dedupeKey).toBe(`guest_message_new:${CONV}:${Date.parse(PREV)}`);
    expect(e!.payload).toEqual({ conversationId: CONV });
    expect(e!.restrictToUserIds).toBeUndefined();
    expect(guestMessageNewEvent({ ...base, previousStatus: "awaiting", status: "awaiting" }, null)).toBeNull();
    expect(guestMessageNewEvent({ ...base, previousStatus: "done", status: "done" }, null)).toBeNull();
  });

  it("같은 순간 웹훅 둘(같은 옛 상태를 읽음) — 손님 메시지가 달라도 키는 대기 창 하나", () => {
    const first = guestMessageNewEvent({ ...base, previousStatus: "done", status: "awaiting" }, null)!;
    const second = guestMessageNewEvent(
      { ...base, latestGuestAt: "2026-12-15T01:00:05.000Z", previousStatus: "done", status: "awaiting" },
      null,
    )!;
    expect(second.dedupeKey).toBe(first.dedupeKey);
    const fresh = guestMessageNewEvent({ ...base, previousLastMessageAt: null, previousStatus: "done", status: "awaiting" }, null)!;
    expect(fresh.dedupeKey).toBe(`guest_message_new:${CONV}:initial`);
  });

  it("넘긴 일에 맡은 사람이 있으면 그 사람에게만 · 넘긴 일 하나에 한 번(기다리는 중이어도)", () => {
    const handoff = { id: "h-1", assignedTo: "mgr" };
    const e = guestMessageNewEvent({ ...base, previousStatus: "awaiting", status: "awaiting" }, handoff)!;
    expect(e.restrictToUserIds).toEqual(["mgr"]);
    expect(e.dedupeKey).toBe("guest_message_new:handoff:h-1");
    expect(ids(planRecipients({ entry: entry(e.eventKey), restrictToUserIds: e.restrictToUserIds }, ctx()))).toEqual(["mgr"]);
  });

  it("맡은 사람이 받는 사람 후보가 아니면(권한 없음 · 나감) 원래 받는 사람으로 돌아간다", () => {
    const all = ids(planRecipients({ entry: entry("guest_message.new") }, ctx()));
    expect(all.length).toBeGreaterThan(0);
    expect(ids(planRecipients({ entry: entry("guest_message.new"), restrictToUserIds: ["gone"] }, ctx()))).toEqual(all);
  });

  it("손님 이름 · 본문은 싣지 않는다", () => {
    const e = guestMessageNewEvent({ ...base, previousStatus: "done", status: "awaiting" }, null)!;
    expect(Object.keys(e.payload ?? {})).toEqual(["conversationId"]);
  });
});

describe("guest_message.stalled — E4", () => {
  const candidate: GuestStalledCandidate = {
    organization_id: ORG,
    conversation_id: CONV,
    incident_key: `guest_message.stalled:${CONV}:initial`,
    last_guest_at: "2025-12-15T01:00:00.000Z",
    trigger_minutes: 10,
  };

  const AWAITING = { guest_conversations: { data: { status: "awaiting", snooze_until: null, last_guest_at: candidate.last_guest_at, last_reply_at: null } } };

  it("사건 키 = 답장 창(후보 함수가 만든 키) · 급함 · ① 뒤 5분 ② · 그 뒤 10분 ③(E1 15분)", () => {
    const e = guestMessageStalledEvent(candidate);
    expect(e.incidentKey).toBe(candidate.incident_key);
    expect(e.dedupeKey).toBe(`guest_message_stalled:${CONV}:initial`);
    expect(e.payload).toEqual({ conversationId: CONV, minutes: 10 });
    const cat = entry("guest_message.stalled");
    expect(cat.urgent).toEqual({ escalationMinutes: 5, escalationMinutesFinal: 10 });
  });

  it("후보마다 엔진에 넣고, 사건이 안 열린 후보는 닫힌 표시 줄을 남겨 매분 다시 집지 않는다", async () => {
    const other = { ...candidate, conversation_id: "c2", incident_key: "guest_message.stalled:c2:1" };
    const dup = { ...candidate, conversation_id: "c3", incident_key: "guest_message.stalled:c3:1" };
    const { service, inserts } = fakeService(AWAITING, { notification_guest_stalled_candidates: { data: [candidate, other, dup] } });
    enqueue
      .mockResolvedValueOnce({ status: "queued", incidentId: "inc-1" } as never)
      .mockResolvedValueOnce({ status: "skipped", reason: "suppressed" } as never)
      .mockResolvedValueOnce({ status: "skipped", reason: "duplicate_incident" } as never);
    const result = await runGuestStalledCheck(service);
    expect(result).toEqual({ candidates: 3, opened: 1, skipped: 2, failed: 0, closedAfterOpen: 0 });
    expect(closeIncident).not.toHaveBeenCalled();
    expect(inserts).toHaveLength(1);
    expect(inserts[0].row).toMatchObject({
      organization_id: ORG,
      incident_key: "guest_message.stalled:c2:1",
      event_key: "guest_message.stalled",
      next_step: null,
    });
    expect((inserts[0].row as { acked_at: string | null }).acked_at).not.toBeNull();
  });

  it("후보 함수가 없으면(마이그레이션 전) 조용히 건너뛴다", async () => {
    const { service } = fakeService({}, { notification_guest_stalled_candidates: { error: { code: "PGRST202" } } });
    expect(await runGuestStalledCheck(service)).toEqual({ candidates: 0, opened: 0, skipped: 0, failed: 0, closedAfterOpen: 0 });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("경쟁: 후보를 읽은 뒤 · 사건을 열기 전에 답장이 들어오면 열고 나서 다시 보고 바로 닫는다", async () => {
    const replied = {
      guest_conversations: {
        data: { status: "awaiting", snooze_until: null, last_guest_at: candidate.last_guest_at, last_reply_at: "2025-12-15T01:12:00.000Z" },
      },
    };
    const { service, filters } = fakeService(replied, { notification_guest_stalled_candidates: { data: [candidate] } });
    enqueue.mockResolvedValueOnce({ status: "queued", incidentId: "inc-1" } as never);
    closeIncident.mockResolvedValue(true as never);
    const result = await runGuestStalledCheck(service);
    expect(result).toMatchObject({ opened: 1, closedAfterOpen: 1 });
    expect(closeIncident).toHaveBeenCalledWith(service, { organizationId: ORG, incidentKey: candidate.incident_key });
    expect(filters).toContainEqual({ table: "guest_conversations", op: "eq", args: ["organization_id", ORG] });
  });

  it("지난 창에 남은 열린 사건(다른 키)은 새 사건을 열기 전에 닫는다", async () => {
    const stale = `guest_message.stalled:${CONV}:1700000000000`;
    const { service, filters } = fakeService(
      { ...AWAITING, notification_acks: { data: [{ incident_key: stale }] } },
      { notification_guest_stalled_candidates: { data: [candidate] } },
    );
    enqueue.mockResolvedValueOnce({ status: "queued", incidentId: "inc-2" } as never);
    closeIncident.mockResolvedValue(true as never);
    await runGuestStalledCheck(service);
    expect(closeIncident).toHaveBeenCalledTimes(1);
    expect(closeIncident).toHaveBeenCalledWith(service, { organizationId: ORG, incidentKey: stale });
    expect(filters).toContainEqual({ table: "notification_acks", op: "neq", args: ["incident_key", candidate.incident_key] });
  });

  it("아직 답 없음 판정 — 답장 · 끝 · 안 끝난 미룸이면 아님, 끝난 미룸은 대기", () => {
    const now = new Date("2026-12-15T02:00:00Z");
    const row = { status: "awaiting", snooze_until: null, last_guest_at: "2026-12-15T01:00:00Z", last_reply_at: null };
    expect(stillStalled(row, now)).toBe(true);
    expect(stillStalled({ ...row, last_reply_at: "2026-12-15T01:00:00Z" }, now)).toBe(false);
    expect(stillStalled({ ...row, status: "done" }, now)).toBe(false);
    expect(stillStalled({ ...row, status: "snoozed", snooze_until: "2026-12-15T03:00:00Z" }, now)).toBe(false);
    expect(stillStalled({ ...row, status: "snoozed", snooze_until: "2026-12-15T01:30:00Z" }, now)).toBe(true);
    expect(stillStalled(null, now)).toBe(false);
  });

  it("답장 · 끝 · 미룸: 그 회사 · 그 대화의 열린 사건만 닫는다", async () => {
    const { service, filters } = fakeService({ notification_acks: { data: [{ incident_key: candidate.incident_key }] } });
    closeIncident.mockResolvedValue(true as never);
    expect(await closeGuestStalledIncidents(service, ORG, CONV)).toBe(1);
    expect(closeIncident).toHaveBeenCalledWith(service, { organizationId: ORG, incidentKey: candidate.incident_key });
    expect(filters).toContainEqual({ table: "notification_acks", op: "eq", args: ["organization_id", ORG] });
    expect(filters).toContainEqual({ table: "notification_acks", op: "like", args: ["incident_key", `guest_message.stalled:${CONV}:%`] });
    expect(filters).toContainEqual({ table: "notification_acks", op: "is", args: ["acked_at", null] });
  });
});

describe("integration.disconnected", () => {
  it("연결 세대마다 한 번 — 다시 연결하면 새 키(다음 끊김은 또 알림) · 토큰 없음", () => {
    const a = integrationDisconnectedEvent({ organizationId: ORG, integrationId: "i-1", provider: "beds24", purpose: "reservations", generation: null });
    const b = integrationDisconnectedEvent({ organizationId: ORG, integrationId: "i-1", provider: "beds24", purpose: "reservations", generation: "2026-12-10T00:00:00Z" });
    expect(a.dedupeKey).toBe("integration_disconnected:i-1:initial");
    expect(b.dedupeKey).not.toBe(a.dedupeKey);
    expect(a.payload).toEqual({ integrationId: "i-1", provider: "beds24" });
    expect(entry(a.eventKey).recipients).toMatchObject({ kind: "capability" });
  });
});

describe("guest_message.stalled — 받기 뒤 닫기(외부 채널 답장)", () => {
  it("직원 답장으로 done 이 되면 받기 전 상태와 관계없이 닫는다(과거 가져오기도) · 이미 done · 아직 대기는 아니다", () => {
    expect(shouldCloseStalledAfterApply({ previousStatus: "awaiting", statusAfter: "done" })).toBe(true);
    expect(shouldCloseStalledAfterApply({ previousStatus: "snoozed", statusAfter: "done" })).toBe(true);
    expect(shouldCloseStalledAfterApply({ previousStatus: "done", statusAfter: "done" })).toBe(false);
    expect(shouldCloseStalledAfterApply({ previousStatus: "snoozed", statusAfter: "snoozed" })).toBe(false);
    expect(shouldCloseStalledAfterApply({ previousStatus: "awaiting", statusAfter: "awaiting" })).toBe(false);
    expect(shouldCloseStalledAfterApply({ previousStatus: "awaiting", statusAfter: null })).toBe(false);
  });
});

describe("integration.inventory_webhook_missing — E6", () => {
  const now = new Date("2026-12-15T12:00:00Z");

  it("기본 12시간 · 받은 적 없으면 판단하지 않음", () => {
    expect(INVENTORY_WEBHOOK_DEFAULT_MINUTES).toBe(720);
    expect(inventoryWebhookGapHours(null, 720, now)).toBeNull();
    expect(inventoryWebhookGapHours("2026-12-15T00:30:00Z", 720, now)).toBeNull();
    expect(inventoryWebhookGapHours("2026-12-14T23:00:00Z", 720, now)).toBe(13);
  });

  const LIVE = { organization_integrations: { data: [{ id: "a", organization_id: ORG, purpose: "reservations", status: "connected" }] } };

  it("회사 기준 분이 있으면 그것 · 회사 날짜 하루 한 번 · 그 회사 줄만 읽는다", async () => {
    const { service, filters } = fakeService({
      ...LIVE,
      beds24_property_rates_state: { data: { last_webhook_at: "2026-12-15T10:00:00Z" } },
      notification_org_settings: { data: { trigger_minutes: 60 } },
    });
    enqueue.mockResolvedValue({ status: "queued" } as never);
    await runInventoryWebhookCheck(service, { organizationId: ORG, todayKey: "2026-12-15", now });
    expect(enqueue).toHaveBeenCalledTimes(1);
    const input = enqueue.mock.calls[0][1];
    expect(input.dedupeKey).toBe(`inventory_webhook_missing:${ORG}:2026-12-15`);
    expect(input.payload).toEqual({ dayKey: "2026-12-15", hours: 2 });
    expect(filters).toContainEqual({ table: "beds24_property_rates_state", op: "eq", args: ["organization_id", ORG] });
  });

  it("기준 안이면 넣지 않고, 다시 들어온 것이니 그 회사의 안 읽은 「재고 소식 없음」을 닫는다(E6)", async () => {
    const { service, filters } = fakeService({
      ...LIVE,
      beds24_property_rates_state: { data: { last_webhook_at: "2026-12-15T10:00:00Z" } },
      notification_org_settings: { data: null },
      notifications: { data: [{ id: "n1" }] },
    });
    expect(await runInventoryWebhookCheck(service, { organizationId: ORG, todayKey: "2026-12-15", now })).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
    expect(filters).toContainEqual({ table: "notifications", op: "eq", args: ["organization_id", ORG] });
    expect(filters).toContainEqual({ table: "notifications", op: "like", args: ["dedupe_key", `inventory_webhook_missing:${ORG}:%`] });
    expect(filters).toContainEqual({ table: "notifications", op: "is", args: ["read_at", null] });
  });

  it("기준이 짧아도 하루 1번 — 같은 날 다른 마지막 웹훅 시각이어도 키가 같다(E6)", async () => {
    const keys: string[] = [];
    for (const lastAt of ["2026-12-15T09:00:00Z", "2026-12-15T10:30:00Z"]) {
      const { service } = fakeService({
        ...LIVE,
        beds24_property_rates_state: { data: { last_webhook_at: lastAt } },
        notification_org_settings: { data: { trigger_minutes: 60 } },
      });
      enqueue.mockResolvedValue({ status: "queued" } as never);
      await runInventoryWebhookCheck(service, { organizationId: ORG, todayKey: "2026-12-15", now });
      keys.push(enqueue.mock.calls.at(-1)![1].dedupeKey!);
    }
    expect(new Set(keys).size).toBe(1);
  });

  it("회사 기준 분이 범위 밖(10080 초과 · 0 · 소수)이면 기본값", async () => {
    for (const bad of [10081, 0, 1.5]) {
      const { service } = fakeService({ notification_org_settings: { data: { trigger_minutes: bad } } });
      expect(await loadEventTriggerMinutes(service, ORG, "integration.inventory_webhook_missing")).toBeNull();
    }
    const { service } = fakeService({ notification_org_settings: { data: { trigger_minutes: 10080 } } });
    expect(await loadEventTriggerMinutes(service, ORG, "integration.inventory_webhook_missing")).toBe(10080);
  });

  it("Beds24 예약 연결이 산 회사만(connected · error) — 다시 연결 필요 · 연결 없는 회사는 보지 않는다", async () => {
    const live = (status: string) =>
      fakeService({ organization_integrations: { data: [{ id: "a", organization_id: ORG, purpose: "reservations", status }] } });
    expect(await hasLiveBeds24Reservations(live("connected").service, ORG)).toBe(true);
    expect(await hasLiveBeds24Reservations(live("error").service, ORG)).toBe(true);
    expect(await hasLiveBeds24Reservations(live("needs_reconnect").service, ORG)).toBe(false);
    const empty = fakeService({ organization_integrations: { data: [] }, beds24_property_rates_state: { data: { last_webhook_at: "2026-12-01T00:00:00Z" } } });
    expect(await hasLiveBeds24Reservations(empty.service, ORG)).toBe(false);
    expect(await runInventoryWebhookCheck(empty.service, { organizationId: ORG, todayKey: "2026-12-15", now })).toBeNull();
    expect(empty.filters).toContainEqual({ table: "organization_integrations", op: "eq", args: ["organization_id", ORG] });
    expect(enqueue).not.toHaveBeenCalled();
  });
});

describe("integration.translation_quota · review_sync_failed", () => {
  it("번역 한도: 회사 한도와 같은 회사 시간대 달 한 번 · 이미 보낸 달이면 받는 사람을 읽지 않고 건너뜀", async () => {
    expect(translationQuotaEvent(ORG, "2026-12", "platform").dedupeKey).toBe(`translation_quota:${ORG}:2026-12:platform`);
    enqueue.mockResolvedValue({ status: "queued" } as never);
    // UTC 11월 30일 16시 = 도쿄 12월 1일 · 뉴욕 11월 30일 11시 — 회사(뉴욕) 달 11월로 센다(2026-12-16, 예전엔 도쿄 달).
    const empty = fakeService({ notifications: { data: [] } });
    await notifyTranslationQuota(empty.service, ORG, "organization", new Date("2026-11-30T16:00:00Z"));
    expect(enqueue.mock.calls[0][1]).toMatchObject({ dedupeKey: `translation_quota:${ORG}:2026-11:organization`, payload: { monthKey: "2026-11", limit: "organization" } });
    expect(empty.filters).toContainEqual({ table: "notifications", op: "eq", args: ["organization_id", ORG] });
    // 이미 보냈는지는 회사 달 1일 0시(뉴욕 11월 1일 0시 = UTC 04시)부터 본다.
    expect(empty.filters).toContainEqual(expect.objectContaining({ table: "notifications", op: "gte" }));
    const gte = empty.filters.find((f) => f.op === "gte")!;
    expect(new Date(String(gte.args[1])).toISOString()).toBe("2026-11-01T04:00:00.000Z");
    expect(empty.filters).toContainEqual({ table: "notifications", op: "like", args: ["dedupe_key", `translation_quota:${ORG}:2026-11:organization:%`] });
    // 같은 서버 두 번째(아직 뉴욕 11월): 메모리로 건너뜀(조회도 없음).
    const again = fakeService({ notifications: { data: [] } });
    expect(await notifyTranslationQuota(again.service, ORG, "organization", new Date("2026-12-01T03:00:00Z"))).toBeNull();
    expect(again.filters).toHaveLength(0);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it("번역 한도: 플랫폼 바닥 · 회사 한도는 각자 자기 달에 한 번 — 서로 삼키지 않음(오클랜드, 회사 달이 도쿄보다 먼저 바뀜)", async () => {
    orgTz.timezone = "Pacific/Auckland";
    enqueue.mockResolvedValue({ status: "queued" } as never);
    // UTC 11월 30일 12시 = 오클랜드 12월 1일 01시 · 도쿄 11월 30일 21시 — 회사 달 12월, 플랫폼 달 11월.
    const t1 = new Date("2026-11-30T12:00:00Z");
    const p1 = fakeService({ notifications: { data: [] } });
    await notifyTranslationQuota(p1.service, ORG, "platform", t1);
    expect(enqueue.mock.calls[0][1]).toMatchObject({ dedupeKey: `translation_quota:${ORG}:2026-11:platform`, payload: { monthKey: "2026-11", limit: "platform" } });
    // 플랫폼 달은 도쿄 11월 1일 0시부터 본다 · 회사 시간대는 읽지 않아도 된다.
    expect(new Date(String(p1.filters.find((f) => f.op === "gte")!.args[1])).toISOString()).toBe("2026-10-31T15:00:00.000Z");
    expect(p1.filters).toContainEqual({ table: "notifications", op: "like", args: ["dedupe_key", `translation_quota:${ORG}:2026-11:platform:%`] });
    // 같은 회사 달(오클랜드 12월) 몇 시간 뒤 진짜 회사 한도 — 플랫폼 알림에 먹히지 않고 따로 한 번.
    const t2 = new Date("2026-11-30T14:00:00Z"); // 오클랜드 12월 1일 03시 · 도쿄 아직 11월 30일 23시
    const o1 = fakeService({ notifications: { data: [] } });
    await notifyTranslationQuota(o1.service, ORG, "organization", t2);
    expect(enqueue.mock.calls[1][1]).toMatchObject({ dedupeKey: `translation_quota:${ORG}:2026-12:organization`, payload: { monthKey: "2026-12", limit: "organization" } });
    // 오클랜드 12월 1일 0시(여름 시간 +13) = UTC 11월 30일 11시.
    expect(new Date(String(o1.filters.find((f) => f.op === "gte")!.args[1])).toISOString()).toBe("2026-11-30T11:00:00.000Z");
    // 각자 자기 키로 건너뜀: 같은 달 다시 막혀도 더 안 보낸다.
    const again = fakeService({ notifications: { data: [] } });
    expect(await notifyTranslationQuota(again.service, ORG, "platform", t2)).toBeNull();
    expect(await notifyTranslationQuota(again.service, ORG, "organization", new Date("2026-12-05T00:00:00Z"))).toBeNull();
    expect(again.filters).toHaveLength(0);
    // 도쿄가 12월로 넘어가면 플랫폼 바닥은 새 달 — 다시 한 번.
    const p2 = fakeService({ notifications: { data: [] } });
    await notifyTranslationQuota(p2.service, ORG, "platform", new Date("2026-11-30T16:00:00Z"));
    expect(enqueue.mock.calls[2][1]).toMatchObject({ dedupeKey: `translation_quota:${ORG}:2026-12:platform` });
    expect(enqueue).toHaveBeenCalledTimes(3);
  });

  it("번역 한도: 다른 서버가 이미 보낸 줄은 같은 한도 종류 키로만 찾는다", async () => {
    const sent = fakeService({ notifications: { data: [{ id: "n1" }] } });
    expect(await notifyTranslationQuota(sent.service, ORG, "organization", new Date("2026-12-10T00:00:00Z"))).toBeNull();
    expect(sent.filters).toContainEqual({ table: "notifications", op: "like", args: ["dedupe_key", `translation_quota:${ORG}:2026-12:organization:%`] });
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("번역 한도: 다른 서버가 이미 보낸 달이면(알림 줄 있음) 건너뜀", async () => {
    const sent = fakeService({ notifications: { data: [{ id: "n1" }] } });
    expect(await notifyTranslationQuota(sent.service, ORG, "platform", new Date("2026-12-10T00:00:00Z"))).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("리뷰 가져오기 멈춤: 회사 날짜 하루 한 번", async () => {
    expect(reviewSyncFailedEvent(ORG, "2026-12-15", 3).payload).toEqual({ dayKey: "2026-12-15", ageDays: 3 });
    enqueue.mockResolvedValue({ status: "queued" } as never);
    await notifyReviewSyncFailed({} as never, ORG, 3, new Date("2026-12-15T03:00:00Z"));
    expect(enqueue.mock.calls[0][1]).toMatchObject({ dedupeKey: `review_sync_failed:${ORG}:2026-12-14` });
  });
});

describe("저장 · 화면 글 · 주소", () => {
  const KEYS = [
    "guest_message.new",
    "guest_message.stalled",
    "guest_ai.auto_send_stopped",
    "guest_ai.kb_gap",
    "integration.disconnected",
    "integration.inventory_webhook_missing",
    "integration.translation_quota",
    "integration.review_sync_failed",
  ] as const;

  it.each(KEYS.map((k) => [k]))("%s 는 저장 종류가 있고 예전 종류 → 사건 키로 되돌아온다 · 「준비 중」이 아니다", (key) => {
    const e = entry(key);
    expect(e.legacyType).toBeTruthy();
    expect(eventKeyFromLegacy(e.legacyType!, { eventKey: key })).toBe(key);
    expect(eventSource(key)).not.toBe("pending");
  });

  it("번역 한도 글: 회사 한도 · 플랫폼 한도가 다르다(ko · ja · en)", () => {
    for (const locale of ["ko", "ja", "en"] as Locale[]) {
      const org = eventNotificationText({ eventKey: "integration.translation_quota", monthKey: "2026-12", limit: "organization" }, locale, {})!;
      const platform = eventNotificationText({ eventKey: "integration.translation_quota", monthKey: "2026-12", limit: "platform" }, locale, {})!;
      expect(org.body).not.toBe(platform.body);
    }
  });

  it("리뷰 멈춤 영어 글: 1 · 0 일에도 「1 days」 같은 복수형 오류가 없다", () => {
    for (const ageDays of [0, 1, 5]) {
      const body = eventNotificationText({ eventKey: "integration.review_sync_failed", dayKey: "2026-12-15", ageDays }, "en", {})!.body;
      expect(body).toContain(String(ageDays));
      expect(body).not.toMatch(/\d+ days?\b/);
    }
  });

  it("답 없음 글에 분 수가 들어간다", () => {
    expect(eventNotificationText({ eventKey: "guest_message.stalled", conversationId: CONV, minutes: 15 }, "en", {})!.body).toContain("15");
  });

  it("대시보드 주소: 대화 · 연결 설정 · 메시지함(대시보드 → 모바일 링크 없음)", () => {
    expect(resolveAdminNotificationHref(`/mobile/messages/${CONV}`, { type: "guest_message_activity", payload: { eventKey: "guest_message.stalled", conversationId: CONV, minutes: 10 } })).toBe(
      `/admin/messages?c=${CONV}`,
    );
    expect(resolveAdminNotificationHref("/mobile/settings/integrations", { type: "integration_activity", payload: { eventKey: "integration.disconnected", integrationId: "i", provider: "beds24" } })).toBe(
      "/admin/settings/integrations",
    );
    expect(resolveAdminNotificationHref("/mobile/messages", { type: "integration_activity", payload: { eventKey: "integration.translation_quota", monthKey: "2026-12", limit: "platform" } })).toBe(
      "/admin/messages",
    );
  });
});
