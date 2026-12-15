// N1 독립 검사 고치기 — 보내기 입구 · 넘기기의 실패 · 다시 하기 안전성.
// H1: 넘기기는 「보낸 뒤」 단계를 올린다(보내기 실패 → 단계 그대로, 다음 틱이 다시 집는다).
// H2: 사건 줄은 있는데 알림 줄이 덜 들어갔으면, 다시 부를 때 이어서 넣는다(duplicate_incident 로 막지 않는다).
// L2: ② 로 넘어가도 ① 에서 이미 받은 사람에게 줄을 또 만들지 않는다(사건별 · 단계 무관 dedupe 키).
// M5: 사건 함수는 회사 id 를 같이 받는다.
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const state = vi.hoisted(() => ({
  members: [] as { userId: string; tier: "admin" | "manager" | "staff" }[],
  clockedIn: new Set<string>(),
  pushChannels: new Map<string, string[]>(),
}));

vi.mock("@/lib/notifications/engine-server", () => ({
  loadRecipientContext: async () => ({
    members: state.members,
    duty: { clockedIn: state.clockedIn, scheduled: new Set() },
    nowMinutes: 12 * 60,
  }),
  loadPushChannels: async () => state.pushChannels,
}));

import { closeNotificationIncident, enqueueNotification } from "@/lib/notifications/enqueue";
import { ESCALATION_MAX_ATTEMPTS, escalateIncident } from "@/lib/notifications/dispatch";

type Row = Record<string, unknown>;

/** 아주 작은 가짜 서비스 클라이언트 — insert · select 체인 · rpc 를 기록한다. */
function fakeService(opts: {
  ackInsertError?: { code: string } | null;
  /** 처음 몇 번의 사건 줄 쓰기만 ackInsertError 로 실패(없으면 늘). */
  ackInsertErrorTimes?: number;
  openIncident?: Row | null;
  existingDedupe?: Set<string>;
  failDedupe?: Set<string>;
  deliveriesError?: { code: string } | null;
  rpc?: (fn: string, args: Row) => { data: unknown; error: { code?: string } | null };
}) {
  const notifications: Row[] = [];
  const rpcCalls: { fn: string; args: Row }[] = [];
  const ackInserts: Row[] = [];
  const deliveryRows: Row[] = [];
  const dedupe = new Set(opts.existingDedupe ?? []);
  const client = {
    from(table: string) {
      if (table === "notification_acks") {
        return {
          insert(row: Row) {
            ackInserts.push(row);
            const failing =
              opts.ackInsertError && (opts.ackInsertErrorTimes === undefined || ackInserts.length <= opts.ackInsertErrorTimes);
            const result = failing
              ? { data: null, error: opts.ackInsertError }
              : { data: { id: "inc-new" }, error: null };
            return { select: () => ({ single: async () => result }) };
          },
          select() {
            const chain = {
              eq: () => chain,
              is: () => chain,
              maybeSingle: async () => ({ data: opts.openIncident ?? null, error: null }),
            };
            return chain;
          },
          update() {
            const chain = { eq: () => chain, is: () => chain, then: (r: (v: unknown) => void) => r({ error: null }) };
            return chain;
          },
        };
      }
      if (table === "notifications") {
        return {
          insert(row: Row) {
            const key = String(row.dedupe_key);
            let result: { data: Row | null; error: { code: string } | null };
            if (opts.failDedupe?.has(key)) result = { data: null, error: { code: "XX000" } };
            else if (dedupe.has(key)) result = { data: null, error: { code: "23505" } };
            else {
              dedupe.add(key);
              notifications.push(row);
              result = { data: { id: `n-${notifications.length}` }, error: null };
            }
            return { select: () => ({ single: async () => result }) };
          },
          // 이미 있는 알림 줄(dedupe) 찾기 — id = existing:<dedupe_key>
          select() {
            let key = "";
            const chain = {
              eq: (col: string, v: unknown) => {
                if (col === "dedupe_key") key = String(v);
                return chain;
              },
              maybeSingle: async () => ({ data: dedupe.has(key) ? { id: `existing:${key}` } : null, error: null }),
            };
            return chain;
          },
        };
      }
      if (table === "notification_deliveries") {
        const write = async (rows: Row[]) => {
          if (opts.deliveriesError) return { error: opts.deliveriesError };
          deliveryRows.push(...rows);
          return { error: null };
        };
        return { insert: write, upsert: write };
      }
      throw new Error(`unexpected table ${table}`);
    },
    async rpc(fn: string, args: Row) {
      rpcCalls.push({ fn, args });
      return opts.rpc?.(fn, args) ?? { data: true, error: null };
    },
  };
  return { client: client as never, notifications, rpcCalls, ackInserts, deliveryRows };
}

const input = {
  organizationId: "org-1",
  eventKey: "checkin.staff_check",
  href: "/mobile/maintenance/m-1",
  sourceType: "maintenance",
  sourceId: "m-1",
  dedupeKey: "maint_urgent:m-1",
  payload: { event: "urgent" },
};

beforeEach(() => {
  state.members = [
    { userId: "admin", tier: "admin" },
    { userId: "mgr1", tier: "manager" },
    { userId: "mgr2", tier: "manager" },
  ];
  state.clockedIn = new Set(["mgr1"]);
  state.pushChannels = new Map();
});

describe("enqueueNotification — 급한 사건", () => {
  it("L2 · dedupe 키는 사건 id 기준(단계 무관) + payload 에 incidentId", async () => {
    const s = fakeService({});
    const r = await enqueueNotification(s.client, input);
    expect(r.status).toBe("queued");
    expect(s.notifications.map((n) => n.dedupe_key)).toEqual(["maint_urgent:m-1:iinc-new:mgr1"]);
    expect(s.notifications[0]?.payload).toMatchObject({ incidentId: "inc-new", step: 1 });
  });

  it("L2 · ② 로 넘길 때 ① 에서 받은 사람은 줄을 또 만들지 않는다", async () => {
    const s = fakeService({ existingDedupe: new Set(["maint_urgent:m-1:iinc-1:mgr1"]) });
    const r = await enqueueNotification(s.client, input, { step: 2, incidentId: "inc-1" });
    expect(r.status).toBe("queued");
    expect(s.notifications.map((n) => n.recipient_user_id).sort()).toEqual(["admin", "mgr2"]);
    expect(s.ackInserts).toHaveLength(0);
  });

  it("H2 · 사건 줄은 있고 같은 단계에서 알림이 덜 들어갔으면 이어서 넣는다", async () => {
    state.clockedIn = new Set(["mgr1", "mgr2"]);
    const s = fakeService({
      ackInsertError: { code: "23505" },
      openIncident: { id: "inc-1", current_step: 1, next_step: 2 },
      existingDedupe: new Set(["maint_urgent:m-1:iinc-1:mgr1"]),
    });
    const r = await enqueueNotification(s.client, input);
    expect(r).toMatchObject({ status: "queued", created: 1 });
    expect(s.notifications.map((n) => n.recipient_user_id)).toEqual(["mgr2"]);
  });

  it("H2 · 이미 다 들어간 같은 사건이 또 오면 duplicate_incident", async () => {
    const s = fakeService({
      ackInsertError: { code: "23505" },
      openIncident: { id: "inc-1", current_step: 1, next_step: 2 },
      existingDedupe: new Set(["maint_urgent:m-1:iinc-1:mgr1"]),
    });
    expect(await enqueueNotification(s.client, input)).toEqual({ status: "skipped", reason: "duplicate_incident" });
  });

  it("H2 · 이미 다음 단계로 넘어간 사건이면 처음 단계로 다시 보내지 않는다", async () => {
    const s = fakeService({ ackInsertError: { code: "23505" }, openIncident: { id: "inc-1", current_step: 2, next_step: 3 } });
    expect(await enqueueNotification(s.client, input)).toEqual({ status: "skipped", reason: "duplicate_incident" });
    expect(s.notifications).toHaveLength(0);
    expect(s.rpcCalls.find((c) => c.fn === "notification_ack")).toBeUndefined();
  });

  it("① 에서 넘기기가 끝난 사건(근무 외 등, next_step 없음)도 같은 원본이 다시 오면 닫고 새 사건으로 다시 울린다", async () => {
    const s = fakeService({
      ackInsertError: { code: "23505" },
      ackInsertErrorTimes: 1,
      openIncident: { id: "inc-old", current_step: 1, next_step: null },
      existingDedupe: new Set(["maint_urgent:m-1:iinc-old:mgr1"]),
    });
    const r = await enqueueNotification(s.client, input);
    expect(s.rpcCalls.map((c) => c.fn)).toContain("notification_ack");
    expect(r).toMatchObject({ status: "queued", incidentId: "inc-new", created: 1 });
  });

  it("끝까지 넘어간 뒤 아무도 확인 안 한 사건(next_step 없음)이면 그 사건을 닫고 새 사건을 연다", async () => {
    const s = fakeService({
      ackInsertError: { code: "23505" },
      ackInsertErrorTimes: 1,
      openIncident: { id: "inc-old", current_step: 3, next_step: null },
    });
    const r = await enqueueNotification(s.client, input);
    expect(s.rpcCalls.find((c) => c.fn === "notification_ack")?.args).toEqual({
      p_organization_id: "org-1",
      p_incident_key: "checkin.staff_check:m-1",
      p_user_id: null,
    });
    expect(r).toMatchObject({ status: "queued", incidentId: "inc-new" });
    expect(s.ackInserts).toHaveLength(2);
    expect(s.notifications.map((n) => n.dedupe_key)).toEqual(["maint_urgent:m-1:iinc-new:mgr1"]);
  });

  it("받는 사람 전원 알림 줄 쓰기 실패(DB 오류) → 끔(suppressed)이 아니라 failed · insert_failed, 사용량은 세지 않는다", async () => {
    const s = fakeService({ failDedupe: new Set(["maint_urgent:m-1:iinc-new:mgr1"]) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await enqueueNotification(s.client, input);
    const logged = errors.mock.calls.map((c) => JSON.stringify(c));
    errors.mockRestore();
    expect(r).toMatchObject({ status: "failed", reason: "insert_failed", failed: 1 });
    expect(s.rpcCalls.map((c) => c.fn)).not.toContain("notification_record_usage");
    // 로그는 사건 키와 오류 코드만 — 받는 사람 id · dedupe 키(사용자 id 포함) · payload 를 남기지 않는다.
    expect(logged.join("\n")).toContain("XX000");
    expect(logged.join("\n")).toContain("checkin.staff_check:m-1");
    expect(logged.join("\n")).not.toContain("mgr1");
  });

  it("일부는 이미 받았고(중복) 나머지만 실패면 queued · failed 로(사건은 이어서)", async () => {
    state.clockedIn = new Set(["mgr1", "mgr2"]);
    const s = fakeService({
      existingDedupe: new Set(["maint_urgent:m-1:iinc-new:mgr1"]),
      failDedupe: new Set(["maint_urgent:m-1:iinc-new:mgr2"]),
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await enqueueNotification(s.client, input);
    errors.mockRestore();
    expect(r).toMatchObject({ status: "queued", created: 0, failed: 1 });
  });

  it("푸시 대기열 쓰기 실패는 pushFailed 로 센다(알림 줄은 들어감)", async () => {
    state.pushChannels = new Map([["mgr1", ["web"]]]);
    const s = fakeService({ deliveriesError: { code: "22P02" } });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await enqueueNotification(s.client, input);
    const logged = errors.mock.calls.map((c) => JSON.stringify(c)).join("\n");
    errors.mockRestore();
    expect(r).toMatchObject({ status: "queued", created: 1, pushQueued: 0, pushFailed: 1 });
    expect(logged).toContain("22P02");
    expect(logged).not.toContain("mgr1");
  });
});

describe("closeNotificationIncident — 원인이 해결된 사건 닫기", () => {
  it("회사 id · 사건 키(기본 event:source)로 시스템 닫기(확인한 사람 없음)", async () => {
    const s = fakeService({});
    expect(
      await closeNotificationIncident(s.client, { organizationId: "org-1", eventKey: "checkin.staff_check", sourceId: "m-1" }),
    ).toBe(true);
    expect(s.rpcCalls).toEqual([
      { fn: "notification_ack", args: { p_organization_id: "org-1", p_incident_key: "checkin.staff_check:m-1", p_user_id: null } },
    ]);
  });

  it("열린 사건이 없으면 false, 실패면 던진다", async () => {
    const none = fakeService({ rpc: () => ({ data: false, error: null }) });
    expect(await closeNotificationIncident(none.client, { organizationId: "org-1", eventKey: "checkin.staff_check", sourceId: "x" })).toBe(false);
    const bad = fakeService({ rpc: () => ({ data: null, error: { code: "XX" } }) });
    await expect(
      closeNotificationIncident(bad.client, { organizationId: "org-1", eventKey: "checkin.staff_check", sourceId: "x" }),
    ).rejects.toThrow("notification_incident_close_failed");
  });
});

describe("escalateIncident — H1 보낸 뒤 올리기 · M5 회사 id", () => {
  const ack = {
    id: "inc-1",
    organization_id: "org-1",
    incident_key: "checkin.staff_check:m-1",
    event_key: "checkin.staff_check",
    current_step: 1,
    next_step: 2,
    step_started_at: "2026-12-10T00:00:00Z",
    escalation_minutes: 1,
    context: {
      href: input.href,
      sourceType: input.sourceType,
      sourceId: input.sourceId,
      dedupeKey: input.dedupeKey,
      payload: input.payload,
    },
    acked_by: null,
    acked_at: null,
    step_attempts: 0,
    retry_at: null,
    created_at: "2026-12-10T00:00:00Z",
  } as never;

  const failedAttempts = (n: number) => (fn: string) =>
    fn === "notification_escalation_failed" ? { data: n, error: null } : { data: true, error: null };

  it("보내기 실패(알림 줄 쓰기 실패) → 실패 횟수 · 다음 시도 시각을 남기고, 단계를 올리지 않고 오류(다음 틱이 다시)", async () => {
    const s = fakeService({ failDedupe: new Set(["maint_urgent:m-1:iinc-1:admin"]), rpc: failedAttempts(1) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(escalateIncident(s.client, ack)).rejects.toThrow("notification_escalation_partial");
    errors.mockRestore();
    expect(s.rpcCalls.find((c) => c.fn === "notification_escalation_failed")?.args).toEqual({
      p_organization_id: "org-1",
      p_id: "inc-1",
      p_from: 1,
    });
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")).toBeUndefined();
  });

  it(`같은 단계 실패가 ${ESCALATION_MAX_ATTEMPTS}번 쌓이면 실패한 사람은 건너뛰고 다음 단계로 넘긴다`, async () => {
    const s = fakeService({
      failDedupe: new Set(["maint_urgent:m-1:iinc-1:admin"]),
      rpc: failedAttempts(ESCALATION_MAX_ATTEMPTS),
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await escalateIncident(s.client, ack)).toBe(true);
    errors.mockRestore();
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")?.args).toEqual({
      p_organization_id: "org-1",
      p_id: "inc-1",
      p_from: 1,
      p_to: 2,
      p_next: 3,
      p_due_now: false,
    });
  });

  it(`보내기 예외도 ${ESCALATION_MAX_ATTEMPTS}번이면 어드민 단계(③)가 막히지 않게 넘긴다`, async () => {
    const s = fakeService({ rpc: failedAttempts(ESCALATION_MAX_ATTEMPTS) });
    const throwing = {
      from: () => {
        throw new Error("db down");
      },
      rpc: (s.client as { rpc: unknown }).rpc,
    } as never;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await escalateIncident(throwing, ack)).toBe(true);
    errors.mockRestore();
    // ② 에 아무도 못 받았으니 ③ 을 기다리지 않는다(24 「푸시 닿는 사람 0명이면 바로 ③」과 같은 규칙).
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")?.args).toMatchObject({ p_to: 2, p_next: 3, p_due_now: true });
  });

  it(`${ESCALATION_MAX_ATTEMPTS}번째에도 이번 단계 받는 사람 전원이 실패면 다음 단계를 바로(기다리지 않음)`, async () => {
    const s = fakeService({
      failDedupe: new Set(["admin", "mgr1", "mgr2"].map((u) => `maint_urgent:m-1:iinc-1:${u}`)),
      rpc: failedAttempts(ESCALATION_MAX_ATTEMPTS),
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await escalateIncident(s.client, ack)).toBe(true);
    errors.mockRestore();
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")?.args).toMatchObject({ p_due_now: true });
  });

  it("넘기기 단계에서 전원 쓰기 실패(failed) → 사건을 닫지 않고 실패를 남기고 다시(끔으로 보지 않음)", async () => {
    const s = fakeService({
      failDedupe: new Set(["admin", "mgr1", "mgr2"].map((u) => `maint_urgent:m-1:iinc-1:${u}`)),
      rpc: failedAttempts(1),
    });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(escalateIncident(s.client, ack)).rejects.toThrow("notification_escalation_partial");
    errors.mockRestore();
    expect(s.rpcCalls.map((c) => c.fn)).toContain("notification_escalation_failed");
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")).toBeUndefined();
  });

  it("푸시 대기열 쓰기 실패 → 실패로 세고 단계를 올리지 않는다(푸시가 조용히 빠지지 않게)", async () => {
    state.pushChannels = new Map(["admin", "mgr1", "mgr2"].map((u) => [u, ["web"]]));
    const s = fakeService({ deliveriesError: { code: "22P02" }, rpc: failedAttempts(1) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(escalateIncident(s.client, ack)).rejects.toThrow("notification_escalation_partial");
    errors.mockRestore();
    expect(s.rpcCalls.map((c) => c.fn)).toContain("notification_escalation_failed");
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")).toBeUndefined();
  });

  it("다시 시도하면 알림 줄은 이미 있어도(dedupe) 빠진 푸시 줄을 다시 만든다", async () => {
    state.pushChannels = new Map(["admin", "mgr1", "mgr2"].map((u) => [u, ["web"]]));
    const keys = ["admin", "mgr1", "mgr2"].map((u) => `maint_urgent:m-1:iinc-1:${u}`);
    const s = fakeService({ existingDedupe: new Set(keys) });
    expect(await escalateIncident(s.client, ack)).toBe(true);
    const ids = s.deliveryRows.map((d) => d.notification_id);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.every((id) => String(id).startsWith("existing:"))).toBe(true);
  });

  it(`${ESCALATION_MAX_ATTEMPTS}번째에도 푸시 줄을 하나도 못 쓰면(푸시 닿은 사람 0명) 다음 단계를 바로`, async () => {
    state.pushChannels = new Map(["admin", "mgr1", "mgr2"].map((u) => [u, ["web"]]));
    const s = fakeService({ deliveriesError: { code: "22P02" }, rpc: failedAttempts(ESCALATION_MAX_ATTEMPTS) });
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await escalateIncident(s.client, ack)).toBe(true);
    errors.mockRestore();
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")?.args).toMatchObject({ p_due_now: true });
  });

  it("보내기 예외 → 실패를 남기고 단계를 올리지 않는다", async () => {
    const s = fakeService({ rpc: failedAttempts(1) });
    const bad = { ...(ack as object), context: { ...(ack as { context: object }).context, payload: null } } as never;
    // loadRecipientContext 를 실패시키는 대신 rpc 를 막아도 되지만, 여기서는 알림 쓰기를 통째로 실패시킨다.
    const throwing = {
      ...(s.client as object),
      from: () => {
        throw new Error("db down");
      },
      rpc: (s.client as { rpc: unknown }).rpc,
    } as never;
    await expect(escalateIncident(throwing, bad)).rejects.toThrow("db down");
    expect(s.rpcCalls.map((c) => c.fn)).toContain("notification_escalation_failed");
    expect(s.rpcCalls.find((c) => c.fn === "notification_advance_escalation")).toBeUndefined();
  });

  it("보낸 뒤 실제 계산한 단계로 올린다 — 회사 id · 사건 id 를 넘긴다", async () => {
    const s = fakeService({});
    expect(await escalateIncident(s.client, ack)).toBe(true);
    const call = s.rpcCalls.find((c) => c.fn === "notification_advance_escalation");
    expect(call?.args).toEqual({ p_organization_id: "org-1", p_id: "inc-1", p_from: 1, p_to: 2, p_next: 3, p_due_now: false });
    expect(s.notifications.map((n) => n.recipient_user_id).sort()).toEqual(["admin", "mgr1", "mgr2"]);
  });
});

describe("묶음 2 — 부른 쪽이 정한 받는 사람 · 입양", () => {
  it("사건 줄 context 에 받는 사람이 남고, 넘기기(②)도 그 사람들 안에서만 보낸다", async () => {
    const s = fakeService({});
    await enqueueNotification(s.client, { ...input, recipientUserIds: ["mgr1", "mgr2"] });
    expect(s.ackInserts[0]?.context).toMatchObject({ recipientUserIds: ["mgr1", "mgr2"] });

    const esc = fakeService({});
    const restricted = {
      id: "inc-1",
      organization_id: "org-1",
      incident_key: "checkin.staff_check:m-1",
      event_key: "checkin.staff_check",
      current_step: 1,
      next_step: 2,
      step_started_at: "2026-12-10T00:00:00Z",
      escalation_minutes: 1,
      context: { ...(s.ackInserts[0]?.context as object) },
      acked_by: null,
      acked_at: null,
      step_attempts: 0,
      retry_at: null,
      created_at: "2026-12-10T00:00:00Z",
    } as never;
    expect(await escalateIncident(esc.client, restricted)).toBe(true);
    expect(esc.notifications.map((n) => n.recipient_user_id).sort()).toEqual(["mgr1", "mgr2"]);
  });

  it("받는 사람을 정하지 않은 사건은 예전처럼 카탈로그로 다시 계산한다", async () => {
    const s = fakeService({});
    await enqueueNotification(s.client, input);
    expect(s.ackInserts[0]?.context).not.toHaveProperty("recipientUserIds");
  });

  it("입양 — 원래 줄이 있는 사람은 새 줄 없이 그 줄로 푸시만, 없는 사람은 새 줄", async () => {
    state.clockedIn = new Set(["mgr1", "mgr2"]);
    state.pushChannels = new Map([
      ["mgr1", ["sub-1"]],
      ["mgr2", ["sub-2"]],
    ]);
    const s = fakeService({
      rpc: (fn, args) =>
        fn === "notification_adopt_row"
          ? { data: args.p_recipient_user_id === "mgr1" ? "orig-1" : null, error: null }
          : { data: true, error: null },
    });
    const r = await enqueueNotification(s.client, {
      ...input,
      recipientUserIds: ["mgr1", "mgr2"],
      adoptDedupeKey: "checkin_staff_check:m-1",
    });
    expect(r.status).toBe("queued");
    const adoptCalls = s.rpcCalls.filter((c) => c.fn === "notification_adopt_row");
    expect(adoptCalls.map((c) => c.args)).toEqual([
      expect.objectContaining({ p_organization_id: "org-1", p_recipient_user_id: "mgr1", p_dedupe_key: "checkin_staff_check:m-1" }),
      expect.objectContaining({ p_recipient_user_id: "mgr2" }),
    ]);
    expect(adoptCalls[0]?.args.p_patch).toMatchObject({ eventKey: "checkin.staff_check", incidentId: "inc-new" });
    expect(s.notifications.map((n) => n.recipient_user_id)).toEqual(["mgr2"]);
    expect(s.deliveryRows.map((d) => d.notification_id).sort()).toEqual(["n-1", "orig-1"]);
  });
});
