import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));

import { getDictionary, type Locale } from "@/lib/i18n";
import {
  buildSlackNotificationMessage,
  handoffSlackQueueInput,
  queueSlackNotification,
  refillHandoffSlackQueue,
  SLACK_CALL_BUDGET_MS,
  runSlackQueue,
} from "@/lib/notifications/slack-sender";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

/**
 * 알림 Slack 보내기 — 회사 단위 대기열(`notification_slack_queue`). 회사마다 자기 연결 · 채널로 한 번,
 * 연결 안 한 회사는 줄을 만들지 않음, 사람 알림 줄과 상관없음, 맡김 · 닫힘은 skipped, 쓰기 실패는 다시 채움,
 * 오류 표대로 다시 시도 / 영구 실패, 다른 회사로 새지 않음, 회사 기본 언어 세 개.
 * claim · finish · handoff_refill rpc 는 마이그레이션 202612310101 의 SQL 과 같은 규칙으로 흉내 낸다
 * (실제 SQL 판정은 scripts/dev/notif-slack-queue-role-sim.sql 이 로컬 DB 에서 본다).
 */

const ORG_A = "aaaaaaaa-0000-4000-8000-0000000000a1";
const ORG_B = "bbbbbbbb-0000-4000-8000-0000000000b2";
const HOME = "cccccccc-0000-4000-8000-0000000000c3";
const TOKEN_A = "xoxb-aaaa-SECRETTOKENA";
const TOKEN_B = "xoxb-bbbb-SECRETTOKENB";
const HOOK_ORG = "https://hooks.slack.com/services/T000/B000/ORGHOOKSECRET1";
const HOOK_ENV = "https://hooks.slack.com/services/T000/B000/ENVOPSSECRET2";
const SECRETS = [TOKEN_A, TOKEN_B, HOOK_ORG, HOOK_ENV, "SECRETTOKENA", "SECRETTOKENB", "ORGHOOKSECRET1", "ENVOPSSECRET2"];
const BASE = "https://foldy.example";
const NOW = Date.parse("2026-12-15T01:10:00.000Z");
const iso = (ms: number) => new Date(ms).toISOString();

const slack = createSlackFetchMock();
let logged: string[] = [];
const usage: Array<{ org: unknown; channel: unknown }> = [];
const service = () => h.db.client as never;
type Row = Record<string, unknown>;
const queueRows = () => h.db.tables.notification_slack_queue as Row[];

function installQueueRpc() {
  h.db.rpcHandlers.set("notification_slack_claim", (args) => {
    const limit = Number(args.p_limit ?? 50);
    const due = queueRows()
      .filter(
        (r) =>
          (r.status === "queued" && String(r.next_attempt_at) <= iso(NOW)) ||
          (r.status === "sending" && r.locked_at != null && String(r.locked_at) < iso(NOW - 10 * 60_000)),
      )
      .sort((a, b) => String(a.next_attempt_at).localeCompare(String(b.next_attempt_at)))
      .slice(0, limit);
    for (const r of due) Object.assign(r, { status: "sending", locked_at: iso(NOW), attempts: Number(r.attempts) + 1 });
    return { data: due.map((r) => ({ ...r })), error: null };
  });
  h.db.rpcHandlers.set("notification_slack_finish", (args) => {
    const row = queueRows().find((r) => r.id === args.p_id && r.status === "sending");
    if (!row) return { data: "missing", error: null };
    const error = typeof args.p_error === "string" ? args.p_error : null;
    if (args.p_result === "sent") {
      Object.assign(row, { status: "sent", sent_at: iso(NOW), locked_at: null, last_error: null });
      usage.push({ org: row.organization_id, channel: "slack" });
      return { data: "sent", error: null };
    }
    if (args.p_result === "skipped") {
      Object.assign(row, { status: "skipped", locked_at: null, last_error: error });
      return { data: "skipped", error: null };
    }
    if (args.p_permanent || Number(row.attempts) >= 5) {
      Object.assign(row, { status: "failed", locked_at: null, last_error: error ?? "failed" });
      return { data: "failed", error: null };
    }
    Object.assign(row, { status: "queued", locked_at: null, last_error: error ?? "retry", next_attempt_at: iso(NOW + 2 ** Number(row.attempts) * 60_000) });
    return { data: "retry", error: null };
  });
  h.db.rpcHandlers.set("notification_slack_release", (args) => {
    const ids = (args.p_ids as string[]) ?? [];
    const rows = queueRows().filter((r) => ids.includes(String(r.id)) && r.status === "sending");
    for (const r of rows) Object.assign(r, { status: "queued", locked_at: null, attempts: Math.max(Number(r.attempts) - 1, 0) });
    return { data: rows.length, error: null };
  });
}

function orgHasOpsAlert(org: unknown): boolean {
  const bot = h.db.tables.organization_integrations.some(
    (i) =>
      i.organization_id === org && i.provider === "slack" && i.purpose === "workspace" && i.status === "connected" && i.method === "oauth" &&
      h.db.tables.organization_slack_targets.some(
        (t) =>
          t.organization_id === org && t.target === "ops_alert" && t.enabled && t.channel_id != null &&
          !["not_in_channel", "channel_not_found", "archived"].includes(String(t.status)),
      ) &&
      h.db.tables.organization_secret_refs.some((r) => r.organization_id === org && r.purpose === "slack.bot_token"),
  );
  return bot || h.db.tables.organization_secret_refs.some((r) => r.organization_id === org && r.purpose === "slack.webhook.ops_alert");
}

function installRefillRpc() {
  h.db.rpcHandlers.set("notification_slack_handoff_refill", (args) => {
    const rows = (h.db.tables.ai_handoffs as Row[])
      .filter(
        (hf) =>
          hf.status === "open" &&
          String(hf.created_at) > iso(NOW - 15 * 60_000) &&
          String(hf.created_at) <= iso(NOW - 60_000) &&
          !queueRows().some((q) => q.organization_id === hf.organization_id && q.event_key === "guest_message.ai_handoff" && q.source_id === hf.id) &&
          orgHasOpsAlert(hf.organization_id),
      )
      .slice(0, Number(args.p_limit ?? 200))
      .map((hf) => ({ id: hf.id, organization_id: hf.organization_id, reason_code: hf.reason_code, conversation_id: hf.conversation_id }));
    return { data: rows, error: null };
  });
}

function addOrg(id: string, locale: Locale) {
  h.db.tables.organizations.push({ id, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: locale });
}

function connect(org: string, token: string, channelId: string) {
  h.db.tables.organization_integrations.push({
    id: `int-${org}`,
    organization_id: org,
    provider: "slack",
    purpose: "workspace",
    method: "oauth",
    status: "connected",
    external_account_id: `T${org.slice(0, 4)}`,
  });
  h.db.putSecret(org, "slack.bot_token", token);
  h.db.tables.organization_slack_targets.push({
    organization_id: org,
    target: "ops_alert",
    channel_id: channelId,
    enabled: true,
    status: "ok",
    last_success_at: null,
    last_error_at: null,
    last_error_code: null,
  });
}

function addHandoff(org: string, id: string, options: { status?: string; reasonCode?: string; ageMs?: number } = {}) {
  const row = {
    id,
    organization_id: org,
    status: options.status ?? "open",
    reason_code: options.reasonCode ?? "forbidden_topic",
    conversation_id: "c-1",
    created_at: iso(NOW - (options.ageMs ?? 5 * 60_000)),
  };
  h.db.tables.ai_handoffs.push(row);
  return row;
}

/** 넘김 열기와 같은 모양으로 대기열에 넣기. */
const queue = (org: string, handoffId: string, reasonCode = "forbidden_topic") =>
  queueSlackNotification(
    service(),
    handoffSlackQueueInput({ id: handoffId, organization_id: org, reason_code: reasonCode, conversation_id: "c-1" }),
  );
const run = (deadline = NOW + 30_000) => runSlackQueue(service(), { deadline, clock: () => NOW, baseUrl: BASE });

beforeEach(() => {
  h.db = createFakeSlackDb();
  Object.assign(h.db.tables, { organizations: [], ai_handoffs: [], notification_slack_queue: [], notifications: [] });
  installQueueRpc();
  installRefillRpc();
  usage.length = 0;
  slack.reset();
  resetPlatformHomeWarningForTests();
  vi.stubGlobal("fetch", vi.fn(slack.fetchMock));
  vi.stubEnv("PLATFORM_HOME_ORGANIZATION_ID", HOME);
  vi.stubEnv("BEDS24_DEFAULT_ORGANIZATION_ID", "");
  vi.stubEnv("SLACK_OPS_ALERT_WEBHOOK_URL", HOOK_ENV);
  logged = [];
  for (const level of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logged.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "));
    });
  }
  addOrg(ORG_A, "ko");
  addOrg(ORG_B, "ja");
  addOrg(HOME, "en");
});

afterEach(() => {
  for (const line of logged) for (const secret of SECRETS) expect(line).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("연결된 회사", () => {
  it("회사 단위 줄 하나(두 번 넣어도) → 자기 봇 토큰 · 자기 채널로 회사 언어 글 + 대시보드 링크, 성공 · 사용량 기록", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-1");

    expect(await queue(ORG_A, "h-1")).toBe("queued");
    expect(await queue(ORG_A, "h-1")).toBe("queued");
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toMatchObject({
      organization_id: ORG_A,
      event_key: "guest_message.ai_handoff",
      source_type: "ai_handoff",
      source_id: "h-1",
      target: "ops_alert",
      href: "/mobile/handoffs/h-1",
      payload: { eventKey: "guest_message.ai_handoff", handoffId: "h-1", reasonCode: "forbidden_topic", conversationId: "c-1" },
    });

    expect(await run()).toMatchObject({ claimed: 1, sent: 1, retried: 0, failed: 0, skipped: 0 });
    expect(slack.requests).toHaveLength(1);
    expect(slack.requests[0].url).toBe("https://slack.com/api/chat.postMessage");
    expect(slack.requests[0].headers.Authorization).toBe(`Bearer ${TOKEN_A}`);
    const form = slack.form(0);
    expect(form.channel).toBe("C0AAAA");
    const ko = getDictionary("ko");
    expect(form.text).toContain(ko.mobile.notifications.events.handoffTitle);
    expect(form.text).toContain(ko.handoffs.reasons.forbidden_topic);
    expect(form.blocks).toContain(`${BASE}/admin/handoffs?handoff=h-1`);
    expect(form.blocks).not.toContain("/mobile");
    expect(form.blocks).not.toContain(TOKEN_A);
    expect(queueRows()[0].status).toBe("sent");
    expect(usage).toEqual([{ org: ORG_A, channel: "slack" }]);
    const target = h.db.tables.organization_slack_targets.find((r) => r.organization_id === ORG_A)!;
    expect(target.last_success_at).toEqual(expect.any(String));
  });

  it("회사 웹훅 비밀만 있어도 보낸다", async () => {
    h.db.putSecret(ORG_A, "slack.webhook.ops_alert", HOOK_ORG);
    addHandoff(ORG_A, "h-2");
    expect(await queue(ORG_A, "h-2")).toBe("queued");
    expect(await run()).toMatchObject({ sent: 1 });
    expect(slack.requests[0].url).toBe(HOOK_ORG);
  });

  it("사람 알림 줄이 없어도(지움 · 받을 사람 0명 · 앱 안 알림 실패) 회사 줄만으로 보낸다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-3");
    expect(h.db.tables.notifications).toHaveLength(0);
    expect(await queue(ORG_A, "h-3")).toBe("queued");
    expect(await run()).toMatchObject({ sent: 1 });
    expect(h.db.calls.some((c) => c.startsWith("notifications."))).toBe(false);
  });
});

describe("연결 안 한 회사", () => {
  it("대기열 줄을 만들지 않는다(실패가 쌓이지 않음) · fetch 없음", async () => {
    addHandoff(ORG_A, "h-4");
    expect(await queue(ORG_A, "h-4")).toBe("skipped");
    expect(queueRows()).toHaveLength(0);
    expect(await run()).toMatchObject({ claimed: 0, refilled: 0 });
    expect(slack.requests).toHaveLength(0);
  });

  it("기본 회사도 env 웹훅은 타지 않는다 — 알림은 회사가 직접 연결해야", async () => {
    addHandoff(HOME, "h-5");
    expect(await queue(HOME, "h-5")).toBe("skipped");
    expect(await run()).toMatchObject({ claimed: 0 });
    expect(slack.requests).toHaveLength(0);
  });

  it("줄이 생긴 뒤 연결을 끊었으면 한 번에 skipped(다시 시도 없음)", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-6");
    expect(await queue(ORG_A, "h-6")).toBe("queued");
    h.db.tables.organization_integrations[0].status = "disconnected";
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_not_configured" });
    expect(slack.requests).toHaveLength(0);
  });

  it("Slack 길이 없는 사건은 건너뛴다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    expect(
      await queueSlackNotification(service(), { organizationId: ORG_A, eventKey: "guest_message.new", sourceType: "x", sourceId: "s-1" }),
    ).toBe("skipped");
    expect(queueRows()).toHaveLength(0);
  });
});

describe("보낼 때 출처 확인 (L2)", () => {
  it.each(["claimed", "resolved", "dismissed"])("넘김이 %s 이면 보내지 않고 skipped", async (status) => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    const handoff = addHandoff(ORG_A, "h-7");
    expect(await queue(ORG_A, "h-7")).toBe("queued");
    handoff.status = status;
    expect(await run()).toMatchObject({ skipped: 1, sent: 0 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_source_closed" });
    expect(slack.requests).toHaveLength(0);
  });

  it("넘김 읽기 오류는 다시 시도", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-8");
    expect(await queue(ORG_A, "h-8")).toBe("queued");
    h.db.failTables.add("ai_handoffs");
    expect(await run()).toMatchObject({ retried: 1 });
    expect(queueRows()[0].status).toBe("queued");
  });
});

describe("다시 채우기 (M2)", () => {
  it("대기열 쓰기가 실패한 열린 넘김을 크론이 다시 넣고 보낸다 · 여러 번 돌려도 한 줄", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-9");
    h.db.failWrites.add("notification_slack_queue");
    expect(await queue(ORG_A, "h-9")).toBe("failed");
    expect(queueRows()).toHaveLength(0);
    h.db.failWrites.clear();

    expect(await run()).toMatchObject({ refilled: 1, sent: 1 });
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(1);
    expect(slack.requests).toHaveLength(1);
  });

  it("맡긴 넘김 · 15분보다 오래된 넘김 · 1분 안 된 넘김 · 연결 안 한 회사는 채우지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-claimed", { status: "claimed" });
    addHandoff(ORG_A, "h-old", { ageMs: 16 * 60_000 });
    addHandoff(ORG_A, "h-new", { ageMs: 30_000 });
    addHandoff(ORG_B, "h-b");
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(0);
  });

  it("봇 연결 · 자리는 있는데 봇 토큰 비밀이 없으면 다시 채우지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    h.db.tables.organization_secret_refs = h.db.tables.organization_secret_refs.filter((r) => r.purpose !== "slack.bot_token");
    addHandoff(ORG_A, "h-notoken");
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(0);
  });

  it("후보 읽기 오류는 0 · 보내기 단계는 계속", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-ok");
    expect(await queue(ORG_A, "h-ok")).toBe("queued");
    h.db.failRpc.add("notification_slack_handoff_refill");
    expect(await run()).toMatchObject({ refilled: 0, sent: 1 });
  });

  it("다른 회사의 같은 넘김 id 줄이 있어도 자기 회사 줄은 채운다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    connect(ORG_B, TOKEN_B, "C0BBBB");
    addHandoff(ORG_A, "h-same");
    expect(await queue(ORG_B, "h-same")).toBe("queued");
    expect(await refillHandoffSlackQueue(service())).toBe(1);
    expect(queueRows().map((r) => r.organization_id).sort()).toEqual([ORG_A, ORG_B].sort());
  });
});

describe("오류 표(slackErrorEffect)", () => {
  async function failOnce(setup: () => void) {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-err");
    expect(await queue(ORG_A, "h-err")).toBe("queued");
    setup();
    return run();
  }

  it("토큰 취소 → 영구 실패 + 연결 needs_reconnect → 다음 사건은 줄을 안 만든다", async () => {
    expect(await failOnce(() => slack.api("chat.postMessage", { ok: false, error: "token_revoked" }))).toMatchObject({ failed: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "failed", last_error: "slack:token_revoked" });
    expect(h.db.tables.organization_integrations[0].status).toBe("needs_reconnect");
    addHandoff(ORG_A, "h-next");
    expect(await queue(ORG_A, "h-next")).toBe("skipped");
  });

  it("채널 없음 → 영구 실패 + 자리 상태 channel_not_found", async () => {
    expect(await failOnce(() => slack.api("chat.postMessage", { ok: false, error: "channel_not_found" }))).toMatchObject({ failed: 1 });
    expect(queueRows()[0].last_error).toBe("slack:channel_not_found");
    expect(h.db.tables.organization_slack_targets[0].status).toBe("channel_not_found");
  });

  it("속도 제한 · 5xx 는 다시 시도(2^시도 분 뒤)", async () => {
    expect(await failOnce(() => slack.api("chat.postMessage", {}, 429))).toMatchObject({ retried: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "queued", attempts: 1, last_error: "slack:ratelimited", next_attempt_at: iso(NOW + 2 * 60_000) });
  });

  it.each([
    ["timeout", Object.assign(new Error("t"), { name: "TimeoutError" })],
    ["fetch_failed", new TypeError("network")],
  ])("%s 는 다시 시도", async (code, thrown) => {
    expect(
      await failOnce(() => {
        vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(thrown)));
      }),
    ).toMatchObject({ retried: 1 });
    expect(queueRows()[0].last_error).toBe(`slack:${code}`);
  });

  it.each([404, 410])("웹훅 %s 는 영구 실패", async (status) => {
    h.db.putSecret(ORG_A, "slack.webhook.ops_alert", HOOK_ORG);
    addHandoff(ORG_A, "h-hook");
    expect(await queue(ORG_A, "h-hook")).toBe("queued");
    slack.webhook(status);
    expect(await run()).toMatchObject({ failed: 1 });
    expect(queueRows()[0].last_error).toBe(`slack:http_${status}`);
  });

  it("다시 시도는 5번째에서 멈춘다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-5x");
    expect(await queue(ORG_A, "h-5x")).toBe("queued");
    slack.api("chat.postMessage", {}, 503);
    queueRows()[0].attempts = 4;
    expect(await run()).toMatchObject({ failed: 1 });
  });

  it("남은 시간이 호출 하나(10초)에 모자라면 아예 집지 않는다 — 줄은 queued · 시도 0 그대로", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-late");
    expect(await queue(ORG_A, "h-late")).toBe("queued");
    expect(await run(NOW + SLACK_CALL_BUDGET_MS - 1)).toMatchObject({ claimed: 0, sent: 0, deferred: true });
    expect(slack.requests).toHaveLength(0);
    expect(h.db.calls).not.toContain("rpc.notification_slack_claim");
    expect(queueRows()[0]).toMatchObject({ status: "queued", attempts: 0, locked_at: null });
  });

  it("보내는 중 시간이 모자라면 집은 나머지를 queued 로 되돌린다 — 시도 수도 되돌림", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    for (const id of ["h-1", "h-2", "h-3"]) {
      addHandoff(ORG_A, id);
      expect(await queue(ORG_A, id)).toBe("queued");
    }
    let ticks = 0;
    const clock = () => (++ticks <= 2 ? NOW : NOW + 25_000);
    const summary = await runSlackQueue(service(), { deadline: NOW + 30_000, clock, baseUrl: BASE });
    expect(summary).toMatchObject({ claimed: 3, sent: 1, deferred: true });
    expect(slack.requests).toHaveLength(1);
    const rest = queueRows().filter((r) => r.status !== "sent");
    expect(rest).toHaveLength(2);
    for (const r of rest) expect(r).toMatchObject({ status: "queued", attempts: 0, locked_at: null });
    expect(h.db.calls.filter((c) => c === "rpc.notification_slack_release")).toHaveLength(1);
  });

  it("작은 묶음(5줄)으로 나눠 집는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    for (let i = 0; i < 7; i += 1) {
      addHandoff(ORG_A, `h-b${i}`);
      expect(await queue(ORG_A, `h-b${i}`)).toBe("queued");
    }
    expect(await run()).toMatchObject({ claimed: 7, sent: 7, deferred: false });
    expect(h.db.calls.filter((c) => c === "rpc.notification_slack_claim")).toHaveLength(2);
    expect(h.db.calls).not.toContain("rpc.notification_slack_release");
  });
});

describe("회사 분리", () => {
  it("두 회사가 각자 자기 토큰 · 채널 · 언어로만 보낸다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    connect(ORG_B, TOKEN_B, "C0BBBB");
    addHandoff(ORG_A, "h-a");
    addHandoff(ORG_B, "h-b");
    expect(await queue(ORG_A, "h-a")).toBe("queued");
    expect(await queue(ORG_B, "h-b")).toBe("queued");
    expect(await run()).toMatchObject({ sent: 2 });
    const byChannel = Object.fromEntries(slack.requests.map((r, i) => [slack.form(i).channel, { auth: r.headers.Authorization, text: slack.form(i).text }]));
    expect(byChannel.C0AAAA.auth).toBe(`Bearer ${TOKEN_A}`);
    expect(byChannel.C0BBBB.auth).toBe(`Bearer ${TOKEN_B}`);
    expect(byChannel.C0AAAA.text).toContain(getDictionary("ko").mobile.notifications.events.handoffTitle);
    expect(byChannel.C0BBBB.text).toContain(getDictionary("ja").mobile.notifications.events.handoffTitle);
  });

  it("넘김 상태는 줄의 회사로만 읽는다 — 다른 회사의 같은 id 넘김이 열려 있어도 skipped", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_B, "h-x");
    h.db.tables.notification_slack_queue.push({
      id: "q-x",
      organization_id: ORG_A,
      event_key: "guest_message.ai_handoff",
      source_type: "ai_handoff",
      source_id: "h-x",
      target: "ops_alert",
      payload: { eventKey: "guest_message.ai_handoff", handoffId: "h-x" },
      href: "/mobile/handoffs/h-x",
      status: "queued",
      attempts: 0,
      next_attempt_at: iso(NOW - 1000),
      locked_at: null,
    });
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(slack.requests).toHaveLength(0);
  });

  it("줄의 자리가 사건 길과 다르면 보내지 않는다(영구 실패)", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-t");
    expect(await queue(ORG_A, "h-t")).toBe("queued");
    queueRows()[0].target = "daily_report";
    expect(await run()).toMatchObject({ failed: 1 });
    expect(slack.requests).toHaveLength(0);
  });
});

describe("글 — ko · ja · en", () => {
  it.each(["ko", "ja", "en"] as const)("%s: 제목 · 이유 · 대시보드 링크 글", (locale) => {
    const d = getDictionary(locale);
    const message = buildSlackNotificationMessage(
      {
        type: "guest_message_activity",
        href: "/mobile/handoffs/h-1",
        payload: { eventKey: "guest_message.ai_handoff", handoffId: "h-1", reasonCode: "strong_emotion", conversationId: null },
      },
      locale,
      BASE,
    );
    const reason = d.notificationSlack.reason.replace("{reason}", d.handoffs.reasons.strong_emotion);
    expect(message.text).toBe(`${d.mobile.notifications.events.handoffTitle} · ${reason}`);
    const json = JSON.stringify(message.blocks);
    expect(json).toContain(`<${BASE}/admin/handoffs?handoff=h-1|${d.notificationSlack.openInDashboard}>`);
    expect(json).not.toContain("/mobile");
  });

  it("모르는 이유 코드는 「사람이 필요해요」 · 기준 주소가 없으면 링크 없이", () => {
    const d = getDictionary("en");
    const message = buildSlackNotificationMessage(
      { type: "guest_message_activity", href: "/mobile/handoffs/h-1", payload: { eventKey: "guest_message.ai_handoff", handoffId: "h-1", reasonCode: "zzz" } },
      "en",
      null,
    );
    expect(message.text).toContain(d.handoffs.reasons.other);
    expect(message.blocks).toHaveLength(1);
  });
});
