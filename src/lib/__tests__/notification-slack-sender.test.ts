import { navTerms } from "@/lib/navigation-terms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createFakeSlackDb, createSlackFetchMock } from "./slack-test-db";

vi.mock("server-only", () => ({}));

const h = vi.hoisted(() => ({ db: null as unknown as ReturnType<typeof createFakeSlackDb> }));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => h.db.client }));

import { getDictionary, type Locale } from "@/lib/i18n";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { fanOutToChannels } from "@/lib/notification-channels/fan-out";
import { QUEUE_SKIP_SOURCE_CLOSED } from "@/lib/notification-channels/model";
import {
  buildChannelNotificationMessage,
  refillHandoffSlackQueue,
  SLACK_CALL_BUDGET_MS,
  runSlackQueue,
} from "@/lib/notifications/slack-sender";
import { resetPlatformHomeWarningForTests } from "@/lib/platform-home";

/**
 * 알림 채널 보내기(0-I ①) — 회사 단위 대기열(`notification_slack_queue`, (회사, 채널, 사건, 키) 고유).
 * 사건을 건 채널마다 한 번 · 구독 언어(없으면 회사 기본 언어) · 구독이 없으면 줄을 만들지 않음 · 사람 알림 줄과 상관없음 ·
 * 맡김 · 닫힘 · 구독 끔 · 연결 끊김은 skipped · 쓰기 실패는 다시 채움 · 오류 표대로 다시 시도 / 영구 실패 · 다른 회사로 새지 않음.
 * claim · finish · release · handoff_refill rpc 는 마이그레이션 202612310101 · 202701220102 의 SQL 과 같은 규칙으로 흉내 낸다.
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

const HANDOFF_EVENT = "guest_message.ai_handoff";
const subscriptions = () => h.db.tables.notification_channel_subscriptions as Row[];

function installRefillRpc() {
  h.db.rpcHandlers.set("notification_slack_handoff_refill", (args) => {
    const rows = (h.db.tables.ai_handoffs as Row[])
      .filter((hf) => hf.status === "open" && String(hf.created_at) > iso(NOW - 15 * 60_000) && String(hf.created_at) <= iso(NOW - 60_000))
      .flatMap((hf) =>
        subscriptions()
          .filter((sub) => sub.organization_id === hf.organization_id && sub.event_key === HANDOFF_EVENT)
          .filter((sub) => (sub.building_ids as string[]).length === 0 || (sub.building_ids as unknown[]).includes(hf.building_id))
          .filter((sub) => Object.keys((sub.conditions as object) ?? {}).length === 0)
          .filter(
            (sub) =>
              !queueRows().some(
                (q) =>
                  q.organization_id === hf.organization_id &&
                  q.channel_id === sub.channel_id &&
                  q.event_key === HANDOFF_EVENT &&
                  q.dedupe_key === `ai_handoff:${hf.id}` &&
                  !(q.status === "skipped" && q.last_error === QUEUE_SKIP_SOURCE_CLOSED),
              ),
          )
          .map((sub) => ({
            id: hf.id,
            organization_id: hf.organization_id,
            reason_code: hf.reason_code,
            conversation_id: hf.conversation_id,
            channel_id: sub.channel_id,
          })),
      )
      .slice(0, Number(args.p_limit ?? 200));
    return { data: rows, error: null };
  });
}

function addOrg(id: string, locale: Locale) {
  h.db.tables.organizations.push({ id, timezone: "Asia/Tokyo", currency_code: "JPY", country_code: "JP", default_locale: locale });
}

function connect(org: string, token: string, channelId: string, target = "ops_alert", subscribed = true) {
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
  if (subscribed) subscribe(org, target);
  h.db.tables.organization_slack_targets.push({
    organization_id: org,
    target,
    channel_id: channelId,
    enabled: true,
    status: "ok",
    last_success_at: null,
    last_error_at: null,
    last_error_code: null,
  });
}

/** 회사가 그 받는 곳(채널)에 넘김 사건을 걸어 둔 상태. */
function subscribe(org: string, ref = "ops_alert", options: { locale?: Locale | null; eventKey?: string; buildingIds?: string[] } = {}) {
  const channels = h.db.tables.notification_channels as Row[];
  let channel = channels.find((c) => c.organization_id === org && c.provider_ref === ref);
  if (!channel) {
    channel = { id: `ch-${org.slice(0, 2)}-${ref}`, organization_id: org, provider: "slack", provider_ref: ref, display_name: null };
    channels.push(channel);
  }
  subscriptions().push({
    id: `sub-${subscriptions().length + 1}`,
    organization_id: org,
    channel_id: channel.id,
    event_key: options.eventKey ?? HANDOFF_EVENT,
    building_ids: options.buildingIds ?? [],
    locale: options.locale ?? null,
    conditions: {},
  });
  return String(channel.id);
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

/** 넘김 열기 알림이 엔진에 들어올 때와 같은 모양으로 채널에 퍼뜨린다. 돌려주는 값 = 새로 생긴 줄 수. */
const queue = async (org: string, handoffId: string, reasonCode = "forbidden_topic") =>
  (
    await fanOutToChannels(service(), {
      organizationId: org,
      eventKey: HANDOFF_EVENT,
      sourceType: "ai_handoff",
      sourceId: handoffId,
      dedupeKey: `ai_handoff:${handoffId}`,
      dedupeKeyExact: true,
      href: `/mobile/handoffs/${handoffId}`,
      payload: { handoffId, reasonCode, conversationId: "c-1" },
    })
  ).queued;
const handoffTitle = (locale: Locale) => navTerms.mobile.handoffs[locale];
const run = (deadline = NOW + 30_000) => runSlackQueue(service(), { deadline, clock: () => NOW, baseUrl: BASE });

beforeEach(() => {
  h.db = createFakeSlackDb();
  Object.assign(h.db.tables, {
    organizations: [],
    ai_handoffs: [],
    notification_slack_queue: [],
    notifications: [],
    notification_channels: [],
    notification_channel_subscriptions: [],
  });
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

    expect(await queue(ORG_A, "h-1")).toBe(1);
    expect(await queue(ORG_A, "h-1")).toBe(0);
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toMatchObject({
      organization_id: ORG_A,
      event_key: "guest_message.ai_handoff",
      source_type: "ai_handoff",
      source_id: null,
      channel_id: "ch-aa-ops_alert",
      dedupe_key: "ai_handoff:h-1",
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
    expect(form.text).toContain(handoffTitle("ko"));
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
    subscribe(ORG_A);
    addHandoff(ORG_A, "h-2");
    expect(await queue(ORG_A, "h-2")).toBe(1);
    expect(await run()).toMatchObject({ sent: 1 });
    expect(slack.requests[0].url).toBe(HOOK_ORG);
  });

  it("사람 알림 줄이 없어도(지움 · 받을 사람 0명 · 앱 안 알림 실패) 회사 줄만으로 보낸다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-3");
    expect(h.db.tables.notifications).toHaveLength(0);
    expect(await queue(ORG_A, "h-3")).toBe(1);
    expect(await run()).toMatchObject({ sent: 1 });
    expect(h.db.calls.some((c) => c.startsWith("notifications."))).toBe(false);
  });
});

describe("채널마다 한 번 · 구독 언어", () => {
  it("같은 사건을 건 채널이 둘이면 채널마다 한 줄 · 각자 자기 자리로, 구독 언어가 회사 언어를 이긴다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    h.db.tables.organization_slack_targets.push({
      organization_id: ORG_A, target: "automation.managers", channel_id: "C0MGRS", enabled: true, status: "ok",
      last_success_at: null, last_error_at: null, last_error_code: null,
    });
    subscribe(ORG_A, "automation.managers", { locale: "en" });
    addHandoff(ORG_A, "h-two");

    expect(await queue(ORG_A, "h-two")).toBe(2);
    expect(await queue(ORG_A, "h-two")).toBe(0);
    expect(await run()).toMatchObject({ claimed: 2, sent: 2 });
    const byChannel = Object.fromEntries(slack.requests.map((_, i) => [slack.form(i).channel, slack.form(i).text]));
    expect(byChannel.C0AAAA).toContain(handoffTitle("ko"));
    expect(byChannel.C0MGRS).toContain(handoffTitle("en"));
  });

  it("건물 범위가 걸린 구독은 건물을 모르는 사건을 받지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA", "ops_alert", false);
    subscribe(ORG_A, "ops_alert", { buildingIds: ["11111111-1111-4111-8111-111111111111"] });
    addHandoff(ORG_A, "h-scope");
    expect(await queue(ORG_A, "h-scope")).toBe(0);
    expect(queueRows()).toHaveLength(0);
  });
});

describe("구독 · 연결이 없는 회사", () => {
  it("그 사건을 건 채널이 없으면 대기열 줄을 만들지 않는다(실패가 쌓이지 않음) · fetch 없음", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA", "ops_alert", false);
    addHandoff(ORG_A, "h-4");
    expect(await queue(ORG_A, "h-4")).toBe(0);
    expect(queueRows()).toHaveLength(0);
    expect(await run()).toMatchObject({ claimed: 0, refilled: 0 });
    expect(slack.requests).toHaveLength(0);
  });

  it("채널은 골랐는데 받는 곳이 연결돼 있지 않으면 줄을 만들지 않고 남긴다(skipped_not_connected)", async () => {
    subscribe(ORG_A);
    addHandoff(ORG_A, "h-5");
    expect(await queue(ORG_A, "h-5")).toBe(0);
    expect(queueRows()).toHaveLength(0);
    expect(logged.some((line) => line.includes("skipped_not_connected"))).toBe(true);
    // 열린 넘김은 다시 채우기가 줄 하나를 만들지만 연결이 없어 skipped — 그 줄은 다시 살리지 않는다(한 번으로 끝).
    expect(await run()).toMatchObject({ refilled: 1, skipped: 1, sent: 0 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_not_configured", attempts: 1 });
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(await queue(ORG_A, "h-5")).toBe(0);
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_not_configured", attempts: 1 });
    expect(slack.requests).toHaveLength(0);
  });

  it("env 웹훅은 어느 회사도 타지 않는다 — 플랫폼 기본 회사도 등록한 채널로만", async () => {
    subscribe(ORG_A);
    subscribe(HOME);
    addHandoff(ORG_A, "h-env-a");
    addHandoff(HOME, "h-env-home");
    expect(await queue(ORG_A, "h-env-a")).toBe(0);
    expect(await queue(HOME, "h-env-home")).toBe(0);
    expect(queueRows()).toHaveLength(0);
    expect(await run()).toMatchObject({ sent: 0 });
    expect(queueRows().every((r) => r.status === "skipped" && r.last_error === "slack_not_configured")).toBe(true);
    expect(slack.requests).toHaveLength(0);
  });

  it("플랫폼 기본 회사: 줄이 생긴 뒤 봇 연결 · 비밀이 없어지면 env 웹훅이 있어도 skipped(slack_not_configured)", async () => {
    connect(HOME, TOKEN_A, "C0HOME");
    addHandoff(HOME, "h-home");
    expect(await queue(HOME, "h-home")).toBe(1);
    h.db.tables.organization_integrations[0].status = "disconnected";
    h.db.secrets.clear();
    h.db.tables.organization_secret_refs = [];
    expect(await run()).toMatchObject({ skipped: 1, sent: 0 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_not_configured" });
    expect(slack.requests).toHaveLength(0);
  });

  it("줄이 생긴 뒤 연결을 끊었으면 한 번에 skipped(다시 시도 없음)", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-6");
    expect(await queue(ORG_A, "h-6")).toBe(1);
    h.db.tables.organization_integrations[0].status = "disconnected";
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_not_configured" });
    expect(slack.requests).toHaveLength(0);
  });

  it("줄이 생긴 뒤 회사가 그 사건을 껐으면 보내지 않고 skipped", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-off");
    expect(await queue(ORG_A, "h-off")).toBe(1);
    h.db.tables.notification_channel_subscriptions = [];
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "channel_unsubscribed" });
    expect(slack.requests).toHaveLength(0);
  });

  it("채널로 내보내지 않는 사건(본인에게만 가는 알림)은 구독 줄이 있어도 퍼뜨리지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA", "ops_alert", false);
    subscribe(ORG_A, "ops_alert", { eventKey: "leave.decided" });
    const result = await fanOutToChannels(service(), {
      organizationId: ORG_A, eventKey: "leave.decided", sourceType: "leave_request", sourceId: "s-1", dedupeKey: "leave:s-1", href: "/mobile/leave", payload: {},
    });
    expect(result).toEqual({ queued: 0, matched: 0, failed: false });
    expect(queueRows()).toHaveLength(0);
  });
});

describe("보낼 때 출처 확인 (L2)", () => {
  it.each(["claimed", "resolved", "dismissed"])("넘김이 %s 이면 보내지 않고 skipped", async (status) => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    const handoff = addHandoff(ORG_A, "h-7");
    expect(await queue(ORG_A, "h-7")).toBe(1);
    handoff.status = status;
    expect(await run()).toMatchObject({ skipped: 1, sent: 0 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_source_closed" });
    expect(slack.requests).toHaveLength(0);
  });

  it("넘김 읽기 오류는 다시 시도", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-8");
    expect(await queue(ORG_A, "h-8")).toBe(1);
    h.db.failTables.add("ai_handoffs");
    expect(await run()).toMatchObject({ retried: 1 });
    expect(queueRows()[0].status).toBe("queued");
  });
});

describe("끝난 줄 되살리기 (H1)", () => {
  it("닫혀서 건너뛴 줄: 같은 사건이 다시 오면 queued · 시도 0 으로 되살려 보낸다 · 이미 보낸 줄은 그대로", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    const handoff = addHandoff(ORG_A, "h-re");
    expect(await queue(ORG_A, "h-re")).toBe(1);
    handoff.status = "claimed";
    expect(await run()).toMatchObject({ skipped: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "skipped", last_error: "slack_source_closed", attempts: 1 });

    handoff.status = "open";
    expect(await queue(ORG_A, "h-re")).toBe(1);
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toMatchObject({ status: "queued", attempts: 0, last_error: null, locked_at: null });
    queueRows()[0].next_attempt_at = iso(NOW);
    expect(await run()).toMatchObject({ sent: 1 });

    expect(await queue(ORG_A, "h-re")).toBe(0);
    expect(queueRows()[0].status).toBe("sent");
    expect(slack.requests).toHaveLength(1);
  });

  it.each([
    ["failed", "slack:channel_not_found"],
    ["failed", "slack:not_in_channel"],
    ["skipped", "slack_not_configured"],
    ["skipped", "channel_unsubscribed"],
    ["sending", null],
    ["sent", null],
  ])("같은 사건이 다시 와도 %s(%s) 줄은 그대로 — 되살리는 것은 닫혀서 건너뛴 줄뿐", async (status, lastError) => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-keep");
    expect(await queue(ORG_A, "h-keep")).toBe(1);
    Object.assign(queueRows()[0], { status, attempts: 5, last_error: lastError, locked_at: status === "sending" ? iso(NOW) : null });
    const before = { ...queueRows()[0] };
    expect(await queue(ORG_A, "h-keep")).toBe(0);
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toEqual(before);
    expect(await run()).toMatchObject({ sent: 0 });
    expect(slack.requests).toHaveLength(0);
  });

  // 상태 점검은 10분마다 같은 경보를 다시 올린다. 알림 칸이 없는 키(정합 실패 · 가격 실패 · 가격 멈춤)는 같은 키가 끝없이 온다.
  it.each([
    ["system.health_alert", "system:health:reconcile_failed:evt-1"],
    ["system.health_alert", "system:health:price_failed:batch-1"],
    ["system.health_alert", "system:health:price_stuck:batch-2"],
    ["system.health_alert", "system:health:reconcile_stale:2026-12-14T00:00:00.000Z:3"],
    ["system.automation_failed", "system:automation_failed:daily_report:2026-12-15"],
  ])("10분마다 같은 키로 다시 오는 %s(%s): 실패 · 받는 곳 없음 줄을 되살리지 않고 바깥 호출도 0", async (eventKey, dedupeKey) => {
    connect(ORG_A, TOKEN_A, "C0AAAA", "ops_alert", false);
    subscribe(ORG_A, "ops_alert", { eventKey });
    const again = async () =>
      (
        await fanOutToChannels(service(), {
          organizationId: ORG_A,
          eventKey,
          sourceType: "automation",
          sourceId: dedupeKey,
          dedupeKey,
          dedupeKeyExact: true,
          href: "/admin/ops/automation",
          payload: { eventKey, kind: "reconcile_failed" },
        })
      ).queued;
    expect(await again()).toBe(1);
    expect(queueRows()).toHaveLength(1);
    for (const [status, lastError] of [
      ["failed", "slack:channel_not_found"],
      ["failed", "slack:is_archived"],
      ["skipped", "slack_not_configured"],
    ] as const) {
      Object.assign(queueRows()[0], { status, attempts: 5, last_error: lastError, locked_at: null });
      const before = { ...queueRows()[0] };
      for (let tick = 0; tick < 6; tick += 1) {
        expect(await again()).toBe(0);
        expect(await run()).toMatchObject({ claimed: 0, sent: 0 });
      }
      expect(queueRows()).toHaveLength(1);
      expect(queueRows()[0]).toEqual(before);
    }
    expect(slack.requests).toHaveLength(0);
  });

  it("되살리는 표시는 한 곳의 값 — 다시 채우기 SQL 의 글자와 같다", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/202701220102_notification_queue_channel_key.sql"), "utf8");
    expect(QUEUE_SKIP_SOURCE_CLOSED).toBe("slack_source_closed");
    expect(sql).toContain(`and not (q.status = 'skipped' and q.last_error = '${QUEUE_SKIP_SOURCE_CLOSED}')`);
    expect(sql).not.toContain("slack_not_configured");
  });

  it("다시 채우기도 닫혀서 건너뛴 줄을 되살린다 — 실패 줄은 다시 채우지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    const handoff = addHandoff(ORG_A, "h-reopen");
    expect(await queue(ORG_A, "h-reopen")).toBe(1);
    handoff.status = "claimed";
    expect(await run()).toMatchObject({ skipped: 1 });
    handoff.status = "open";
    expect(await refillHandoffSlackQueue(service())).toBe(1);
    expect(queueRows()).toHaveLength(1);
    expect(queueRows()[0]).toMatchObject({ status: "queued", attempts: 0, last_error: null });

    for (const [status, lastError] of [["failed", "slack:channel_not_found"], ["skipped", "slack_not_configured"], ["skipped", "channel_unsubscribed"]]) {
      Object.assign(queueRows()[0], { status, last_error: lastError });
      expect(await refillHandoffSlackQueue(service())).toBe(0);
      expect(queueRows()[0]).toMatchObject({ status, last_error: lastError });
    }
  });

  it("조건이 걸린 구독은 다시 채우지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    subscriptions()[0].conditions = { minNights: 2 };
    addHandoff(ORG_A, "h-cond");
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(0);
  });
});

describe("쓰기 · 끝내기 실패", () => {
  const failOnce = (name: string) => {
    const original = h.db.rpcHandlers.get(name)!;
    let failures = 0;
    h.db.rpcHandlers.set(name, (args) => (failures++ === 0 ? { data: null, error: { code: "XX000", message: "boom" } } : original(args)));
  };

  it("대기열 쓰기가 한 번 실패하면 바로 한 번 더 해서 넣는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-w1");
    const from = h.db.client.from;
    let writes = 0;
    h.db.client.from = (table: string) => {
      if (table === "notification_slack_queue") {
        if (writes++ === 0) h.db.failWrites.add(table);
        else h.db.failWrites.clear();
      }
      return from(table);
    };
    expect(await queue(ORG_A, "h-w1")).toBe(1);
    expect(queueRows()).toHaveLength(1);
  });

  it("두 번 다 실패하면 키 · 채널 수를 남긴다(조용히 잃지 않는다)", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-w2");
    h.db.failWrites.add("notification_slack_queue");
    expect(await queue(ORG_A, "h-w2")).toBe(0);
    expect(logged.some((line) => line.includes("queue write failed") && line.includes("ai_handoff:h-w2"))).toBe(true);
  });

  it("보낸 뒤 끝내기가 한 번 실패하면 한 번 더 해서 sent 로 닫는다(같은 글이 또 나가지 않게)", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-f1");
    expect(await queue(ORG_A, "h-f1")).toBe(1);
    failOnce("notification_slack_finish");
    expect(await run()).toMatchObject({ sent: 1 });
    expect(queueRows()[0].status).toBe("sent");
    expect(slack.requests).toHaveLength(1);
  });

  it("끝내기가 두 번 다 실패하면 줄 id 를 남긴다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-f2");
    expect(await queue(ORG_A, "h-f2")).toBe(1);
    h.db.failRpc.add("notification_slack_finish");
    expect(await run()).toMatchObject({ sent: 0 });
    const id = String(queueRows()[0].id);
    expect(logged.some((line) => line.includes("slack finish failed after retry") && line.includes(id))).toBe(true);
  });
});

describe("다시 채우기 (M2)", () => {
  it("대기열 쓰기가 실패한 열린 넘김을 크론이 다시 넣고 보낸다 · 여러 번 돌려도 한 줄", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-9");
    h.db.failWrites.add("notification_slack_queue");
    expect(await queue(ORG_A, "h-9")).toBe(0);
    expect(queueRows()).toHaveLength(0);
    h.db.failWrites.clear();

    expect(await run()).toMatchObject({ refilled: 1, sent: 1 });
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(1);
    expect(slack.requests).toHaveLength(1);
  });

  it("맡긴 넘김 · 15분보다 오래된 넘김 · 1분 안 된 넘김 · 사건을 걸지 않은 회사는 채우지 않는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-claimed", { status: "claimed" });
    addHandoff(ORG_A, "h-old", { ageMs: 16 * 60_000 });
    addHandoff(ORG_A, "h-new", { ageMs: 30_000 });
    addHandoff(ORG_B, "h-b");
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows()).toHaveLength(0);
  });

  it("채널이 둘이면 빠진 채널만 채운다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-part");
    expect(await queue(ORG_A, "h-part")).toBe(1);
    subscribe(ORG_A, "automation.managers");
    expect(await refillHandoffSlackQueue(service())).toBe(1);
    expect(await refillHandoffSlackQueue(service())).toBe(0);
    expect(queueRows().map((r) => r.channel_id).sort()).toEqual(["ch-aa-automation.managers", "ch-aa-ops_alert"]);
    expect(new Set(queueRows().map((r) => r.dedupe_key))).toEqual(new Set(["ai_handoff:h-part"]));
  });

  it("후보 읽기 오류는 0 · 보내기 단계는 계속", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-ok");
    expect(await queue(ORG_A, "h-ok")).toBe(1);
    h.db.failRpc.add("notification_slack_handoff_refill");
    expect(await run()).toMatchObject({ refilled: 0, sent: 1 });
  });

  it("다른 회사의 같은 넘김 id 줄이 있어도 자기 회사 줄은 채운다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    connect(ORG_B, TOKEN_B, "C0BBBB");
    addHandoff(ORG_A, "h-same");
    expect(await queue(ORG_B, "h-same")).toBe(1);
    expect(await refillHandoffSlackQueue(service())).toBe(1);
    expect(queueRows().map((r) => r.organization_id).sort()).toEqual([ORG_A, ORG_B].sort());
  });
});

describe("오류 표(slackErrorEffect)", () => {
  async function failOnce(setup: () => void) {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-err");
    expect(await queue(ORG_A, "h-err")).toBe(1);
    setup();
    return run();
  }

  it("토큰 취소 → 영구 실패 + 연결 needs_reconnect → 다음 사건은 보내지 않고 skipped", async () => {
    expect(await failOnce(() => slack.api("chat.postMessage", { ok: false, error: "token_revoked" }))).toMatchObject({ failed: 1 });
    expect(queueRows()[0]).toMatchObject({ status: "failed", last_error: "slack:token_revoked" });
    expect(h.db.tables.organization_integrations[0].status).toBe("needs_reconnect");
    addHandoff(ORG_A, "h-next");
    expect(await queue(ORG_A, "h-next")).toBe(1);
    expect(await run()).toMatchObject({ skipped: 1, sent: 0 });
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
    subscribe(ORG_A);
    addHandoff(ORG_A, "h-hook");
    expect(await queue(ORG_A, "h-hook")).toBe(1);
    slack.webhook(status);
    expect(await run()).toMatchObject({ failed: 1 });
    expect(queueRows()[0].last_error).toBe(`slack:http_${status}`);
  });

  it("다시 시도는 5번째에서 멈춘다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-5x");
    expect(await queue(ORG_A, "h-5x")).toBe(1);
    slack.api("chat.postMessage", {}, 503);
    queueRows()[0].attempts = 4;
    expect(await run()).toMatchObject({ failed: 1 });
  });

  it("남은 시간이 호출 하나(10초)에 모자라면 아예 집지 않는다 — 줄은 queued · 시도 0 그대로", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_A, "h-late");
    expect(await queue(ORG_A, "h-late")).toBe(1);
    expect(await run(NOW + SLACK_CALL_BUDGET_MS - 1)).toMatchObject({ claimed: 0, sent: 0, deferred: true });
    expect(slack.requests).toHaveLength(0);
    expect(h.db.calls).not.toContain("rpc.notification_slack_claim");
    expect(queueRows()[0]).toMatchObject({ status: "queued", attempts: 0, locked_at: null });
  });

  it("보내는 중 시간이 모자라면 집은 나머지를 queued 로 되돌린다 — 시도 수도 되돌림", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    for (const id of ["h-1", "h-2", "h-3"]) {
      addHandoff(ORG_A, id);
      expect(await queue(ORG_A, id)).toBe(1);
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
      expect(await queue(ORG_A, `h-b${i}`)).toBe(1);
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
    expect(await queue(ORG_A, "h-a")).toBe(1);
    expect(await queue(ORG_B, "h-b")).toBe(1);
    expect(await run()).toMatchObject({ sent: 2 });
    const byChannel = Object.fromEntries(slack.requests.map((r, i) => [slack.form(i).channel, { auth: r.headers.Authorization, text: slack.form(i).text }]));
    expect(byChannel.C0AAAA.auth).toBe(`Bearer ${TOKEN_A}`);
    expect(byChannel.C0BBBB.auth).toBe(`Bearer ${TOKEN_B}`);
    expect(byChannel.C0AAAA.text).toContain(handoffTitle("ko"));
    expect(byChannel.C0BBBB.text).toContain(handoffTitle("ja"));
  });

  it("넘김 상태는 줄의 회사로만 읽는다 — 다른 회사의 같은 id 넘김이 열려 있어도 skipped", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    addHandoff(ORG_B, "h-x");
    h.db.tables.notification_slack_queue.push({
      id: "q-x",
      organization_id: ORG_A,
      event_key: "guest_message.ai_handoff",
      source_type: "ai_handoff",
      source_id: null,
      channel_id: "ch-aa-ops_alert",
      dedupe_key: "ai_handoff:h-x",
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

  it("줄의 채널이 다른 회사 것이면 보내지 않는다 — 채널 · 구독은 줄의 회사로만 읽는다", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA", "ops_alert", false);
    connect(ORG_B, TOKEN_B, "C0BBBB");
    addHandoff(ORG_A, "h-t");
    h.db.tables.notification_slack_queue.push({
      id: "q-t",
      organization_id: ORG_A,
      event_key: HANDOFF_EVENT,
      source_type: "ai_handoff",
      source_id: null,
      channel_id: "ch-bb-ops_alert",
      dedupe_key: "ai_handoff:h-t",
      payload: { eventKey: HANDOFF_EVENT, handoffId: "h-t" },
      href: "/mobile/handoffs/h-t",
      status: "queued",
      attempts: 0,
      next_attempt_at: iso(NOW - 1000),
      locked_at: null,
    });
    expect(await run()).toMatchObject({ skipped: 1, sent: 0 });
    expect(queueRows()[0].last_error).toBe("channel_unsubscribed");
    expect(slack.requests).toHaveLength(0);
  });

  it("채널로 내보내지 않는 사건의 줄은 영구 실패", async () => {
    connect(ORG_A, TOKEN_A, "C0AAAA");
    h.db.tables.notification_slack_queue.push({
      id: "q-n",
      organization_id: ORG_A,
      event_key: "leave.decided",
      source_type: "leave_request",
      source_id: null,
      channel_id: "ch-aa-ops_alert",
      dedupe_key: "leave:1",
      payload: { eventKey: "leave.decided" },
      href: "/mobile/leave",
      status: "queued",
      attempts: 0,
      next_attempt_at: iso(NOW - 1000),
      locked_at: null,
    });
    expect(await run()).toMatchObject({ failed: 1 });
    expect(queueRows()[0].last_error).toBe("channel_event_not_eligible");
    expect(slack.requests).toHaveLength(0);
  });
});

describe("글 — ko · ja · en", () => {
  const TODAY = "2026-12-15";

  it.each(["ko", "ja", "en"] as const)("%s: 제목 · 이유 · 대시보드 링크 글", (locale) => {
    const d = getDictionary(locale);
    const message = buildChannelNotificationMessage(
      {
        type: "guest_message_activity",
        href: "/mobile/handoffs/h-1",
        payload: { eventKey: HANDOFF_EVENT, handoffId: "h-1", reasonCode: "strong_emotion", conversationId: null },
      },
      locale,
      BASE,
      { today: TODAY, timeZone: "Asia/Tokyo" },
    );
    const reason = d.notificationSlack.reason.replace("{reason}", d.handoffs.reasons.strong_emotion);
    expect(message.text).toBe(`${handoffTitle(locale)} · ${reason}`);
    const json = JSON.stringify(message.blocks);
    expect(json).toContain(`<${BASE}/admin/handoffs?handoff=h-1|${d.notificationSlack.openInDashboard}>`);
    expect(json).not.toContain("/mobile");
  });

  it("모르는 이유 코드는 「사람이 필요해요」 · 기준 주소가 없으면 링크 없이", () => {
    const d = getDictionary("en");
    const message = buildChannelNotificationMessage(
      { type: "guest_message_activity", href: "/mobile/handoffs/h-1", payload: { eventKey: HANDOFF_EVENT, handoffId: "h-1", reasonCode: "zzz" } },
      "en",
      null,
      { today: TODAY, timeZone: "Asia/Tokyo" },
    );
    expect(message.text).toContain(d.handoffs.reasons.other);
    expect(message.blocks).toHaveLength(1);
  });

  it.each(["ko", "ja", "en"] as const)("%s: 덧붙임이 없는 사건은 고정 제목 + 방 코드 · 날짜만 — 손님 이름 · 글은 넣지 않는다", (locale) => {
    const message = buildChannelNotificationMessage(
      {
        type: "reservation_activity",
        href: "/mobile/calendar",
        payload: {
          eventKey: "reservation.cancelled",
          roomLabel: "A-201",
          checkInDate: "2026-12-20",
          guestName: "SECRET GUEST",
          body: "SECRET BODY",
          title: "SECRET TITLE",
        },
      },
      locale,
      BASE,
      { today: TODAY, timeZone: "Asia/Tokyo" },
    );
    const title = (getDictionary(locale).notificationSettings.events as Record<string, string>)["reservation.cancelled"];
    expect(title).toBeTruthy();
    const date = { ko: "12월 20일(일)", ja: "12月20日(日)", en: "Sun, Dec 20" }[locale];
    expect(message.text).toBe(`${title} · A-201 · ${date}`);
    const json = JSON.stringify(message);
    expect(json).not.toContain("SECRET");
    expect(json).not.toContain("/mobile");
  });

  it("모르는 사건 키는 일반 제목", () => {
    const message = buildChannelNotificationMessage({ type: "integration_activity", href: "", payload: { eventKey: "zzz.unknown" } }, "ko", BASE, { today: TODAY, timeZone: "Asia/Tokyo" });
    expect(message.text).toBe(getDictionary("ko").notificationSlack.fallbackTitle);
  });
});
