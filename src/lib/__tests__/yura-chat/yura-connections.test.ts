/**
 * 유라 연결 · 자동화 · AI 설정 보기(Y5-9a) — 도구 쪽: 권한 표 · 입력 · 결과 모양 · 근거 · 묶음 고르기. 문서 51c 「Y5-9a 에서 정한 세부」.
 * 화면 본체까지 돌리는 시험은 `yura-connections-real.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { computeCapabilities } from "@/lib/capabilities-server";
import { normalizeYuraEvidence } from "@/lib/ai-yura/chat/chat-model";
import { resolveYuraBundleLevels } from "@/lib/ai-yura/tools/bundle-levels";
import { loadableYuraBundles, pickYuraBundles } from "@/lib/ai-yura/tools/bundle-select";
import { runYuraTool, YURA_BUNDLES } from "@/lib/ai-yura/tools/registry";
import { domainOnly, maskConnectionText } from "@/lib/ai-yura/chat/connection-names";
import { YURA_CHAT_EVIDENCE_KINDS, YURA_CHAT_TOOL_NAMES } from "@/lib/yura-chat-i18n";

const ORG = "00000000-0000-4000-8000-00000000000a";
const NEW_KEYS = ["integrations", "automation", "ai_settings", "auto_reply"];
const BUNDLES = YURA_BUNDLES.filter((bundle) => NEW_KEYS.includes(bundle.key));
const TOOLS = BUNDLES.flatMap((bundle) => bundle.tools);
const LEVELS = resolveYuraBundleLevels(YURA_BUNDLES, { levels: new Map(), ok: true });
const NAMES = ["integration_status", "notification_channels", "webhook_delivery_status", "automation_status", "connection_usage", "ai_settings_status", "auto_reply_status"];

type Tier = "admin" | "manager" | "staff";
type Surface = "admin" | "mobile";
const session = (tier: Tier, over: Record<string, unknown> = {}) => ({ capabilities: computeCapabilities(tier), enabledFeatures: ["tasks", "work_report", "suggestions", "recruit"], organization: { id: ORG }, supportMode: null, user: { id: "me", orgTier: tier }, ...over });
const ctx = (tier: Tier = "admin", surface: Surface = "admin", over: Record<string, unknown> = {}) => ({ context: null, session: session(tier, over), surface, today: "2026-12-25" });

const event = (index: number) => ({ buildings: "all", language: "ko", onlyWhen: null, title: `알림 ${index}` });
const channel = (over: Record<string, unknown> = {}) => ({ bookingDetails: false, events: [event(1)], lastProblem: null, lastSentAt: null, name: "#ops", service: "slack", state: "on", ...over });
const channels = (over: Record<string, unknown> = {}) => ({ channels: [channel()], companyLanguage: "ko", currencyCode: "USD", ok: true, timeZone: "America/Los_Angeles", unfinished: 0, ...over });
const job = { dueNow: false, job: "daily_report", lastSentAt: null, nextSendAt: "2026-12-26T06:30-08:00", on: true, reasons: [], receivers: [], resendsOnChange: false, results: { failed: 0, in_progress: 0, sent: 0, skipped: 0 }, retryUntil: "09:00", sendTime: "06:30", weekdays: [1] };
const automation = { bookingData: { lastSyncAt: null, state: "not_connected" }, from: "2026-12-18", jobs: [job], ok: true, runs: [], runsOmitted: 0, timeZone: "America/Los_Angeles", to: "2026-12-24", today: "2026-12-24" };
const booking = { guestMessagesUseBookingLink: false, links: [], liveUpdates: null, runsOnPlatformLink: false, state: "off" };
const BASE: Record<string, unknown> = {
  aiSettingsStatus: { consents: { autoSendTerms: "none", overseasProcessing: "agreed", pastConversationUse: "none" }, ok: true, pastImport: null, pausedAt: null, setupCompletedAt: null, setupStep: 6, status: "on", timeZone: "UTC", usage: { counts: { drafts: 3 }, month: "2026-12", percentOfLimit: 25 } },
  automationStatus: automation,
  autoReplyStatus: { buildings: { off: [], on: ["A"] }, channels: ["airbnb"], hours: "always", notSendingBecause: [], ok: true, pausedAt: null, stages: [], startedAt: null, state: "on", thresholds: { maxReaskPct: 10, minMatchPct: 90, minSamples: 20 }, timeZone: "UTC", today: { answered: 0, handedOff: 0 }, topics: [], waiting: { sendsByItself: 0, staffCheck: 0 }, waitMinutes: 10 },
  connectionUsage: { connected: false, ok: true, state: "not_connected" },
  integrationStatus: { booking, messengers: [], ok: true, timeZone: "UTC" },
  notificationChannels: channels(),
  webhookStatus: { from: "2026-12-18", ok: true, rejectedToday: 0, timeZone: "UTC", to: "2026-12-24", webhooks: [] },
};
const run = async (name: string, input: Record<string, unknown> = {}, c = ctx(), over: Record<string, unknown> = {}) => {
  const calls: unknown[][] = [];
  const loaders = Object.fromEntries(Object.entries({ ...BASE, ...over }).map(([key, value]) => [key, async (...args: unknown[]) => (calls.push([key, ...args.slice(1)]), value)]));
  const result = (await runYuraTool(name, input, c as never, loaders as never, TOOLS)) as unknown as { ok: boolean; error?: string; data: Record<string, unknown>; evidence: Record<string, unknown>[] };
  return { ...result, calls };
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-25T05:00:00Z"));
});
afterEach(() => void vi.useRealTimers());

describe("도구 × 역할 — 읽기 전에 판정한다", () => {
  const table: [string, Tier, Surface, Record<string, unknown>, string[]][] = [
    ["어드민 · 대시보드", "admin", "admin", {}, NAMES],
    ["어드민 · 모바일(자동 응답은 모바일 화면이 없다)", "admin", "mobile", {}, NAMES.slice(0, 6)],
    ["매니저 · 대시보드", "manager", "admin", {}, ["ai_settings_status", "auto_reply_status"]],
    ["매니저 · 모바일", "manager", "mobile", {}, ["ai_settings_status"]],
    ["스태프 · 모바일", "staff", "mobile", {}, []],
    ["연결 권한만 있고 관리자 웹이 없다", "staff", "mobile", { capabilities: ["integrations.read", "ops_admin.access"] }, []],
    ["손님 메시지만 · 대시보드(관리자 웹 없음)", "staff", "admin", { capabilities: ["guest_messages.view"] }, []],
    ["지원 보기", "admin", "admin", { supportMode: { organizationId: ORG } }, []],
    ["회사 없음", "admin", "admin", { organization: { id: "" } }, []],
  ];
  it("도구 일곱", () => expect(TOOLS.map((tool) => tool.name)).toEqual(NAMES));
  for (const [label, tier, surface, over, allowed] of table) {
    it(label, async () => {
      for (const name of NAMES) {
        const result = await run(name, {}, ctx(tier, surface, over));
        expect(result.ok, name).toBe(allowed.includes(name));
        if (!result.ok) expect([result.error, result.calls], name).toEqual(["no_permission", []]);
      }
    });
  }
  it("로더가 DB 에서 막으면 그대로 막힌다", async () => {
    const blocked = Object.fromEntries(Object.keys(BASE).map((key) => [key, { error: "no_permission", ok: false }]));
    for (const name of NAMES) expect((await run(name, {}, ctx(), blocked)).error, name).toBe("no_permission");
  });
  it("묶음 이름도 권한이 있어야 목록에 있다", () => {
    const keys = (c: ReturnType<typeof ctx>) => loadableYuraBundles({ levels: LEVELS, session: c.session, surface: c.surface } as never).map((bundle) => bundle.key).filter((key) => NEW_KEYS.includes(key));
    expect(keys(ctx())).toEqual(NEW_KEYS);
    expect(keys(ctx("admin", "mobile"))).toEqual(["integrations", "automation", "ai_settings"]);
    expect(keys(ctx("manager"))).toEqual(["ai_settings", "auto_reply"]);
    expect(keys(ctx("manager", "mobile"))).toEqual(["ai_settings"]);
    expect(keys(ctx("staff", "mobile"))).toEqual([]);
    expect(keys(ctx("admin", "admin", { supportMode: { organizationId: ORG } }))).toEqual([]);
  });
});

describe("입력", () => {
  it("모르는 열쇠를 조용히 무시하지 않는다", async () => {
    for (const name of NAMES) {
      const result = await run(name, { channel: "ops" });
      expect([result.error, result.calls], name).toEqual(["invalid_input", []]);
    }
  });
  it("자동화 — 자동화 이름 · 날짜 · 31일", async () => {
    for (const input of [{ job: "cancel" }, { job: 1 }, { from: "2026-13-01" }, { from: "2026-12-20", to: "2026-12-19" }, { from: "2026-11-01", to: "2026-12-02" }, { from: "2026-12-27" }, { to: "2026-12-27" }, { to: null }])
      expect((await run("automation_status", input)).error, JSON.stringify(input)).toBe("invalid_input");
    expect((await run("automation_status", { from: "2026-11-01", job: "cleaning_list", to: "2026-12-01" })).calls).toEqual([["automationStatus", { from: "2026-11-01", job: "cleaning_list", to: "2026-12-01" }]]);
    expect((await run("automation_status", { from: "2026-12-20" })).calls).toEqual([["automationStatus", { from: "2026-12-20", to: "2026-12-26" }]]);
    expect((await run("automation_status")).calls).toEqual([["automationStatus", {}]]);
  });
  it("사용량 — 기본은 오늘", async () => {
    expect((await run("connection_usage")).calls).toEqual([["connectionUsage", "today"]]);
    expect((await run("connection_usage", { range: "last_7_days" })).calls).toEqual([["connectionUsage", "last_7_days"]]);
    for (const range of ["7d", "", null, 5]) expect((await run("connection_usage", { range })).error).toBe("invalid_input");
  });
});

describe("결과", () => {
  it("채널 · 알림 상한 — 뺀 수를 알린다", async () => {
    const many = channels({ channels: Array.from({ length: 35 }, () => channel({ events: Array.from({ length: 45 }, (_, index) => event(index)) })), unfinished: 2 });
    const { data } = await run("notification_channels", {}, ctx(), { notificationChannels: many });
    const list = data.channels as Record<string, unknown>[];
    expect([list.length, data.channelsOmitted, (list[0]!.events as unknown[]).length, list[0]!.eventsOmitted, data.unfinished]).toEqual([30, 5, 40, 5, 2]);
  });
  it("전체 건물 · 회사 언어는 적지 않고, 고른 건물이 모두 없어진 알림은 가지 않는다고 알린다", async () => {
    const events = [event(1), { ...event(2), buildings: "none_left", language: "ja" }];
    const { data } = await run("notification_channels", {}, ctx(), { notificationChannels: channels({ channels: [channel({ events })] }) });
    expect((data.channels as Record<string, unknown>[])[0]!.events).toEqual([{ title: "알림 1" }, { buildings: "none_left", language: "ja", title: "알림 2" }]);
    expect(String(data.note)).toMatch(/none_left.*nothing is sent/);
  });
  it("꺼진 자동화에는 다음 시각이 없고, 오래된 예약 자료는 까닭을 붙인다", async () => {
    const off = await run("automation_status", {}, ctx(), { automationStatus: { ...automation, jobs: [{ ...job, nextSendAt: null, on: false }] } });
    expect((off.data.jobs as object[])[0]).toMatchObject({ on: false });
    expect((off.data.jobs as object[])[0]).not.toHaveProperty("nextSendAt");
  });
  it("연결이 없으면 사용량 숫자가 없다", async () => {
    const { data } = await run("connection_usage");
    expect(data.connected).toBe(false);
    expect(Object.keys(data).sort()).toEqual(["connected", "note", "state"]);
    expect(String(data.note)).toMatch(/^No booking connection/);
    const broken = await run("connection_usage", {}, ctx(), { connectionUsage: { connected: false, ok: true, state: "reconnect" } });
    expect(broken.data).toMatchObject({ connected: false, state: "reconnect" });
    expect(String(broken.data.note)).toMatch(/broken/);
  });
  it("플랫폼 연결로 도는 회사에는 「화면 표시와 다르다」 는 안내가 붙는다", async () => {
    const plain = await run("integration_status");
    expect(plain.data).not.toHaveProperty("platformLinkNote");
    const home = await run("integration_status", {}, ctx(), { integrationStatus: { booking: { ...booking, runsOnPlatformLink: true }, messengers: [], ok: true, timeZone: "UTC" } });
    expect(String(home.data.platformLinkNote)).toMatch(/never say bookings have stopped/);
  });
  it("지난 대화 가져오기 — 한 적 없음과 화면이 없음을 가른다", async () => {
    expect((await run("ai_settings_status")).data.pastImport).toBe("never");
    const { data } = await run("ai_settings_status", {}, ctx("admin", "mobile"), { aiSettingsStatus: { ...(BASE.aiSettingsStatus as object), pastImport: undefined } });
    expect(data).not.toHaveProperty("pastImport");
  });
  it("근거는 그 화면으로 — 대시보드와 모바일을 섞지 않는다", async () => {
    const screens: Record<string, [string, string]> = {
      ai_settings_status: ["ai_settings", "/settings/ai"], automation_status: ["automation", "/ops/automation"], connection_usage: ["automation", "/ops/automation"],
      integration_status: ["integrations", "/settings/integrations"], notification_channels: ["integrations", "/settings/integrations"], webhook_delivery_status: ["integrations", "/settings/integrations"],
    };
    for (const surface of ["admin", "mobile"] as const) {
      for (const [name, [kind, path]] of Object.entries(screens)) {
        const { evidence } = await run(name, {}, ctx("admin", surface));
        expect(evidence.map((item) => [item.kind, item.href]), name).toEqual([[kind, `/${surface}${path}`]]);
        expect(normalizeYuraEvidence(evidence), name).toEqual(evidence);
        expect(YURA_CHAT_EVIDENCE_KINDS).toContain(kind);
      }
    }
    expect((await run("auto_reply_status")).evidence).toMatchObject([{ href: "/admin/ai-replies/auto", kind: "auto_reply" }]);
    for (const name of NAMES) expect(YURA_CHAT_TOOL_NAMES).toContain(name);
  });
});

describe("이름 · 도메인 가리기", () => {
  it("도메인은 등록된 도메인만 — 앞마디가 열쇠일 수 있다", () => {
    for (const [host, shown] of [
      ["example.com", "example.com"], ["hooks.example.com", "….example.com"], ["eokey1a2b.m.pipedream.net", "….pipedream.net"], ["key.shop.co.jp", "….shop.co.jp"], ["shop.co.jp", "shop.co.jp"], ["key.shop.co.kr", "….shop.co.kr"], ["key.shop.com.au", "….shop.com.au"],
      // 두 마디 끝인지 확실하지 않으면 덜 보이는 쪽.
      ["secretkey.zz.tk", "….zz.tk"], ["10.0.0.12", "…"], ["localhost", "…"], ["", "…"], ["[::1]", "…"], ["KEY.Example.COM:8443", "….example.com"], ["example.com.", "example.com"],
    ] as const) expect(domainOnly(host), host).toBe(shown);
  });
  it("붙여 넣은 비밀은 가린다", () => {
    for (const text of [
      "n8n.mycorp.cloud/webhook/@@abc123", "https://eo@@key.m.pipedream.net", "eo@@key.m.pipedream.net", "user:pass@@@example.com/hook", "https://user:pass@@@example.com/x", "user:pass@@@example.com", "services/T0AAA/B0BBB/abcd@@", "T0AAA/B0BBB/abcd@@",
      "xo~~xb-1234567890-0987654321-@@abcdef", "xapp-1-A0-@@", "whsec_@@abcdefghijklmnop12345", "sk-ant-@@abcdefghijklmnop", "sk-@@abcdefghijklmnop", "sk_live_@@12345", "eyJhbGciOiJIUzI1NiJ9.@@eyJzdWIi.abc", "ghp_@@abcdef123456", "AIza@@abcdef-123_4", "Bearer @@abc", "초대 코드 @@abc123def456==",
      "a1@@b2c3d4e5f6", "QmXk@@zWpLrVnHsYdAbCd", "10.0.0.1:8080/@@", "https://10.0.0.1/@@", "hook.internal.zone?key=@@", "ＳＥＣＲＥＴ.example.cloud/@@",
      "bearer SECRETabc", "wh\u200bsec_SECRETabcdefgh12", "xo\u2060xb-1-SECRET", "intranet:8080/hook/SECRET", "n8n:5678/webhook/SECRET", "intranet/hooks/SECRET", "relay/services/SECRET", "/hooks/SECRET", "http://[2001:db8::1]:8080/SECRET", "[fe80::1]:8080/SECRET", "user:passSECRET@localhost", "user:passSECRET@intranet:8080", "T0AAA/B0BBB", "TAAAA/BBBBB/SECRET",
      // 키 모양 글자를 그대로 적으면 비밀값 검사가 막는다 — 돌 때 만든다.
    ].map((raw) => raw.replace("~~", "").replaceAll("@@", "SECRET"))) expect(maskConnectionText(`운영 ${text} 방`), text).not.toMatch(/SECRET|T0AAA/);
    for (const text of ["9f86d081884c7d659a2feaa0c55ad015", "123e4567-e89b-12d3-a456-426614174000", "123E4567-E89B-12D3-A456-426614174000", "2001:db8::1", "::1", "2001:0db8:85a3:0000:0000:8a2e:0370:7334"]) expect(maskConnectionText(text)).toBe("[…]");
    expect(maskConnectionText("장부 n8n.mycorp.cloud/webhook/x1 방")).toBe("장부 ….mycorp.cloud/… 방");
  });
  it("보통 이름은 그대로", () => {
    for (const text of ["#ops-team", "회계 연동", "#ops_alert_2026", "야간 3/5 담당", "Night Shift (A/B)", "Zapier → Google Sheets", "예약.취소/변경", "task-management-alerts", "#front-desk-notifications-2026", "HouseKeepingAlerts", "sk-team", "スタッフ連絡", "Reservation2026Cancel", "v1.2 알림", "ops@example.com", "example.com", "Mr.Kim 010-1234-5678", "services/support", "TEAM/BOOKING", "TOKYO/BRANCH", "10:30@로비", "front:desk@night", "10:30/11:00 교대", "09:00:30 알림", "room:101/102", "A::B", "👨‍👩‍👧 가족실"]) expect(maskConnectionText(text), text).toBe(text);
  });
});

describe("안내 · 설명", () => {
  const described = (name: string) => TOOLS.find((tool) => tool.name === name)!.description;
  it("이름 · 도메인 · 건물 칸도 자료라고 알린다", async () => {
    for (const name of ["integration_status", "notification_channels", "webhook_delivery_status", "automation_status", "auto_reply_status"]) for (const field of ["receiver", "host", "buildings"]) expect(String((await run(name)).data.materialNote), name).toMatch(new RegExp(`\\b${field}`));
  });
  it("헷갈리는 값을 풀어 준다", () => {
    expect(described("automation_status")).toMatch(/correction_pending[^.;]*normal/);
    expect(described("ai_settings_status")).toMatch(/not (?:the )?auto-reply/i);
    expect(described("ai_settings_status")).toMatch(/autoReplies[^.;]*not[^.;]*sent/);
    expect(described("auto_reply_status")).toContain("monthly_limit_reached");
  });
  it("값의 뜻 — 여러 연결 중 하나 · 시험 발송 · 스스로 나가는 답", () => {
    expect(described("integration_status")).toMatch(/reconnect[^.]*any link[^.]*links/);
    for (const name of ["notification_channels", "webhook_delivery_status"]) expect(described(name), name).toMatch(/lastS(?:ent|uccess)At[^.;]*test send/);
    expect(described("auto_reply_status")).toMatch(/sendsByItself[^.;]*only when notSendingBecause is empty/);
  });
  it("동의가 없거나 옛 판이면 어느 쪽인지, AI 가 도는지 적는다", async () => {
    const said = async (status: string, overseasProcessing: string) => String((await run("ai_settings_status", {}, ctx(), { aiSettingsStatus: { ...(BASE.aiSettingsStatus as object), consents: { autoSendTerms: "none", overseasProcessing, pastConversationUse: "none" }, status } })).data.statusNote ?? "");
    expect(await said("consent", "old_version")).toMatch(/older version.*AI still works/);
    expect(await said("consent", "none")).toMatch(/AI does not work/);
    expect(await said("on", "agreed")).toBe("");
  });
});

describe("묶음 고르기", () => {
  const pick = (question: string, surface: Surface = "admin", tier: Tier = "admin") => pickYuraBundles({ context: null, question }, loadableYuraBundles({ levels: LEVELS, session: ctx(tier, surface).session, surface } as never), new Set());
  const questions: [string, string][] = [
    ["Beds24 연결 잘 되고 있어?", "integrations"], ["슬랙 연동 상태 알려줘", "integrations"], ["어떤 알림이 어디로 가?", "integrations"], ["웹훅 실패했어?", "integrations"], ["알림 채널 목록 보여줘", "integrations"], ["연결 끊긴 거 있어?", "integrations"],
    ["Beds24 잘 돼?", "integrations"], ["연결 정상이야?", "integrations"], ["예약 취소 알림은 어디로 가?", "integrations"], ["Is Beds24 working?", "integrations"], ["새 예약 알림은 어디로 가?", "integrations"], ["새 예약 알림 어디로 가?", "integrations"], ["Which notifications go to which channel?", "integrations"],
    ["일일 리포트 언제 발송돼?", "automation"], ["청소 리스트 언제 나가?", "automation"], ["When does the daily report go out?", "automation"],
    ["AI 자동 발송 켜져 있어?", "auto_reply"], ["今月AIをどれくらい使った?", "ai_settings"], ["今月AIをどれくらい使った？", "ai_settings"], ["AI 켜져 있어?", "ai_settings"], ["Did the cleaning list go out?", "automation"],
    ["Is the Beds24 connection working?", "integrations"], ["Did any webhook fail?", "integrations"], ["Where do our notifications go?", "integrations"], ["Is Slack connected?", "integrations"],
    ["Beds24の接続は大丈夫？", "integrations"], ["Webhookは失敗した？", "integrations"], ["どの通知がどこに届く？", "integrations"], ["Slack連携の状態は？", "integrations"],
    ["정시 리포트 언제 나가?", "automation"], ["어제 자동화 실패한 거 있어?", "automation"], ["크레딧 얼마나 남았어?", "automation"], ["청소 명단 자동으로 나갔어?", "automation"],
    ["Did any automation fail yesterday?", "automation"], ["How many API credits are left?", "automation"], ["定時レポートはいつ出る？", "automation"], ["昨日の自動化は失敗した？", "automation"],
    ["AI 이번 달 얼마나 썼어?", "ai_settings"], ["AI 동의 했어?", "ai_settings"], ["이번 달 AI 사용량 알려줘", "ai_settings"], ["지난 대화 가져오기 끝났어?", "ai_settings"],
    ["How much AI did we use this month?", "ai_settings"], ["What are our AI settings?", "ai_settings"], ["今月のAI利用量は？", "ai_settings"], ["AIの設定を教えて", "ai_settings"],
    ["자동 응답 켜져 있어?", "auto_reply"], ["자동 답변 기다리는 거 몇 개야?", "auto_reply"], ["Is auto-reply on?", "auto_reply"], ["自動応答はオンになってる？", "auto_reply"],
  ];
  it.each(questions)("%s → %s", (question, key) => expect(pick(question)).toContain(key));
  it("남의 묶음 물음을 뺏지 않는다", () => {
    const others: [string, string][] = [
      ["채널별 매출 알려줘", "sales_reports"], ["Airbnb 예약 채널 비중은?", ""], ["Revenue by channel", "sales_reports"], ["チャネル別の売上", "sales_reports"],
      ["안 읽은 알림 있어?", "news"], ["Any unread notifications?", "news"], ["未読の通知ある？", "news"],
      ["자동 안내 메시지 언제 나가?", "guest_messages"], ["업무일지 예약 언제 나가?", "work_report"], ["When is the auto message sent?", "guest_messages"],
      ["객실 와이파이 연결 안 된대", ""], ["The guest cannot connect: wifi connection is down", ""], ["Wi-Fiの接続ができない", ""], ["손님이 신용카드 크레딧 물어봤어", ""], ["손님이 옆 방이랑 연결된 방 원한대", ""],
      ["과거 대화 가져오기 이력", "knowledge_admin"], ["過去の会話の取り込み履歴", "knowledge_admin"], ["에어컨 리모컨 연결 안 돼", ""], ["보일러 연결 문제", ""], ["flight connection", ""], ["エアコンのリモコンが接続できない", ""],
      ["도어락 연결 안 돼", ""], ["키오스크 연결 끊겼어", ""], ["The door lock is disconnected", ""], ["ドアロックの接続が切れた", ""],
      ["오늘 청소 명단", "cleaning"], ["Cleaning list for tomorrow", "cleaning"], ["明日の清掃リスト", "cleaning"], ["Show past conversations with John", "guest_messages"], ["이 대화 AI 켜져 있어?", ""],
      ["이 대화 AI 상태 어때?", "reply_ai"], ["반복 업무 자동 등록 됐어?", "tasks"],
    ];
    for (const [question, expected] of others) {
      const picked = pick(question);
      expect(picked.filter((key) => NEW_KEYS.includes(key)), question).toEqual([]);
      if (expected) expect(picked, question).toContain(expected);
    }
  });
  it("권한이 없으면 같은 물음에도 고르지 않는다", () => {
    expect(pick("웹훅 실패했어?", "admin", "manager")).not.toContain("integrations");
    expect(pick("자동 응답 켜져 있어?", "mobile")).not.toContain("auto_reply");
  });
  it("설명 상한 · 한 언어 안의 낱말이 겹치지 않는다", () => {
    for (const bundle of BUNDLES) {
      expect(JSON.stringify(bundle.tools.map((tool) => [tool.name, tool.description, tool.input_schema])).length, bundle.key).toBeLessThan(4000);
      for (const words of Object.values(bundle.keywords)) for (const a of words) for (const b of words) if (a !== b) expect(a.includes(b), `${a} ⊃ ${b}`).toBe(false);
    }
  });
});
