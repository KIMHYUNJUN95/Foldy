import { beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import {
  KB_IMPORT_DEFAULTS,
  dailyImportDue,
  extractPropertyTexts,
  groupSimilarReplies,
  importCaps,
  manualCooldownUntil,
  planDailyAttempt,
  remainingCandidateBudget,
} from "@/lib/ai/kb-import-model";
import { decideBeds24Tick } from "@/lib/beds24/tick-plan";
import { KB_IMPORT_ACTION_CAPABILITY, canDoKbImportAction } from "@/config/ai-guest-policy";

vi.mock("server-only", () => ({}));
const afterCallbacks: Array<() => unknown> = [];
vi.mock("next/server", () => ({ after: (cb: () => unknown) => afterCallbacks.push(cb) }));
const flushAfter = async () => {
  while (afterCallbacks.length > 0) await afterCallbacks.shift()!();
};

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const ORG_EMPTY = "33333333-3333-4333-8333-333333333333";
const BLD = "b1000000-0000-4000-8000-000000000001";
const BLD_B = "bb000000-0000-4000-8000-000000000003";
const ITEM = "e1000000-0000-4000-8000-000000000001";
const CONV = "a2000000-0000-4000-8000-000000000002";
const CONV_B = "a3000000-0000-4000-8000-000000000003";
const USER = "c0000000-0000-4000-8000-000000000001";
const NOW = new Date("2026-12-15T03:00:00Z"); // 도쿄 12:00

const ADMIN_CAPS = ["guest_messages.view", "guest_messages.reply", "guest_messages.manage"];
const MANAGER_CAPS = ["guest_messages.view", "guest_messages.reply"];

let session: { organization: { id: string }; user: { id: string; preferredLanguage: string }; capabilities: string[]; supportMode: unknown };
let service: ReturnType<typeof createFakeSupabase>;
let maskFails = false;
// 참이면 Beds24 자격 범위 안으로 들어간다(가짜 env · 토큰 · beds24FetchMock) — 실제 Beds24 는 부르지 않는다.
let scopeConnected = false;

const beds24FetchMock = vi.fn(async () => {
  throw new Error("real Beds24 must not be called in tests");
});

vi.mock("@/lib/session", () => ({
  getCurrentAppSession: vi.fn(async () => session),
  hasOrganizationContext: () => true,
}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => service.client }));
vi.mock("@/lib/beds24/credit-ledger", () => ({
  beds24Fetch: (...args: unknown[]) => (beds24FetchMock as unknown as (...a: unknown[]) => unknown)(...args),
  withBeds24CreditScope: (_scope: unknown, fn: () => Promise<unknown>) => fn(),
  userCreditActor: (user: { id: string }) => ({ kind: "user", userId: user.id, name: "" }),
}));
vi.mock("@/lib/beds24/sync-targets-server", () => ({
  // 기본은 「자격 없음」. scopeConnected 면 fn 을 돌리지만 HTTP 는 beds24FetchMock(고정 응답)뿐.
  inBeds24OrganizationScope: async (_db: unknown, _org: string, fn: () => unknown, onNone: (reason: string) => unknown) =>
    scopeConnected ? fn() : onNone("none"),
}));
vi.mock("@/lib/beds24/credential-context", () => ({ currentBeds24ApiEnv: () => ({ baseUrl: "https://beds24.test/api/v2", accessToken: null, refreshToken: null }) }));
vi.mock("@/lib/beds24/access-token", () => ({ resolveBeds24AccessToken: async () => ({ ok: true, token: "test-token" }) }));
vi.mock("@/lib/buildings/catalog", () => ({
  getOrgBuildingCatalog: vi.fn(async () => ({ list: [], all: [], byId: new Map() })),
  getOrgBuildingNames: vi.fn(async () => ({})),
}));
vi.mock("@/lib/guest-messages/guest-info-server", () => ({
  loadBuildingGuestInfos: vi.fn(async (_service: unknown, org: string) =>
    org === "11111111-1111-4111-8111-111111111111"
      ? [{ canonicalName: "건물A", guestInfo: { wifiName: "FoldyNet-5G", wifiPassword: "sunny2026" }, sharedAccess: [{ code: "4821" }], roomAccess: [] }]
      : [],
  ),
}));

import { continueKbImport, fetchBeds24PropertyTexts, runKbImport, startKbImport, runDueKbImports, type FetchPropertiesResult, type KbImportDeps } from "@/lib/ai/kb-import-server";
import { AI_SETUP_CONSENT_KINDS } from "@/lib/ai/setup-model";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import { dismissImportedDifference, getKnowledgeImportStatus, runBeds24ImportNow } from "@/actions/knowledge-import";

function property(id: number | string, texts: Record<string, Record<string, string>>) {
  return { id, name: `P${id}`, texts: Object.entries(texts).map(([language, fields]) => ({ language, ...fields })) };
}

function baseTables() {
  return {
    organizations: [
      { id: ORG, timezone: "Asia/Tokyo", default_locale: "ko" },
      { id: ORG_B, timezone: "Asia/Tokyo", default_locale: "ja" },
      { id: ORG_EMPTY, timezone: "America/New_York", default_locale: "en" },
    ],
    ai_org_settings: [
      { organization_id: ORG, enabled: true, paused_at: null },
      { organization_id: ORG_B, enabled: true, paused_at: null },
      { organization_id: ORG_EMPTY, enabled: true, paused_at: null },
    ] as Record<string, unknown>[],
    ai_consents: [ORG, ORG_B, ORG_EMPTY].flatMap((org) =>
      AI_SETUP_CONSENT_KINDS.map((kind) => ({ id: `${org}-${kind}`, organization_id: org, kind, text_version: AI_CONSENT_VERSIONS[kind], signed_by: USER, signed_at: "2026-12-01T00:00:00.000Z", revoked_at: null })),
    ) as Record<string, unknown>[],
    properties: [
      { organization_id: ORG, external_provider: "beds24", external_property_id: "100", building_id: BLD },
      { organization_id: ORG_B, external_provider: "beds24", external_property_id: "900", building_id: BLD_B },
    ],
    knowledge_candidates: [] as Record<string, unknown>[],
    knowledge_items: [] as Record<string, unknown>[],
    knowledge_item_texts: [] as Record<string, unknown>[],
    knowledge_source_dismissals: [] as Record<string, unknown>[],
    ai_import_jobs: [] as Record<string, unknown>[],
    ai_import_job_items: [] as Record<string, unknown>[],
    ai_import_text_hashes: [] as Record<string, unknown>[],
    guest_conversations: [
      { id: CONV, organization_id: ORG, guest_name: "Tanaka Hanako" },
      { id: CONV_B, organization_id: ORG_B, guest_name: "Other Guest" },
    ],
    guest_messages: [] as Record<string, unknown>[],
  };
}

function makeService() {
  return createFakeSupabase(baseTables(), {
    mask_access_codes: (args) => {
      if (maskFails) return { data: null, error: { code: "vault_down" } };
      const texts = args.p_texts as string[];
      return { data: texts.map((text) => text.replace(/7390/g, "{entry_code_room}")), error: null };
    },
  });
}

function deps(result: FetchPropertiesResult): KbImportDeps {
  return { service: service.client as never, now: () => NOW, fetchProperties: vi.fn(async () => result) };
}

const run = (d: KbImportDeps, org = ORG, trigger: "daily" | "manual" = "manual") =>
  runKbImport(d, { organizationId: org, trigger, runDate: "2026-12-15", actorUserId: null });

const pastCandidates = () => candidates().filter((row) => row.source === "past_conversation");
const pastReply = () =>
  void service.tables.guest_messages.push(
    { organization_id: ORG, conversation_id: CONV, direction: "guest", origin: "guest", body: "체크인 몇 시부터예요?", body_lang: "ko", sent_at: "2026-12-01T00:00:00Z" },
    { organization_id: ORG, conversation_id: CONV, direction: "host", origin: "staff", body: "체크인은 오후 3시부터 가능합니다. 편하게 오세요.", body_lang: "ko", sent_at: "2026-12-01T00:10:00Z" },
  );
const candidates = (org = ORG) => service.tables.knowledge_candidates.filter((row) => row.organization_id === org);

beforeEach(() => {
  service = makeService();
  maskFails = false;
  scopeConnected = false;
  afterCallbacks.length = 0;
  beds24FetchMock.mockReset();
  beds24FetchMock.mockImplementation(async () => {
    throw new Error("real Beds24 must not be called in tests");
  });
  session = { organization: { id: ORG }, user: { id: USER, preferredLanguage: "ko" }, capabilities: ADMIN_CAPS, supportMode: null };
});

// ── 순수 규칙 ────────────────────────────────────────────────────────────────

describe("kb-import-model", () => {
  it("reads property texts in array, keyed-object and top-level shapes", () => {
    const a = extractPropertyTexts(property(1, { EN: { houseRules: "<p>No smoking</p>" }, ja: { directions: "駅から5分" } }), "ko");
    expect(a?.texts).toEqual([
      { field: "house_rules", lang: "en", body: "No smoking" },
      { field: "directions", lang: "ja", body: "駅から5分" },
    ]);
    const b = extractPropertyTexts({ id: "2", texts: { ko: { cancellationPolicy: "7일 전 무료" } } }, "en");
    expect(b?.texts).toEqual([{ field: "cancellation", lang: "ko", body: "7일 전 무료" }]);
    const c = extractPropertyTexts({ propertyId: 3, propertyDescription: "Quiet", generalPolicy: { en: "Quiet hours 22:00" } }, "en");
    expect(c?.texts.map((t) => `${t.field}:${t.lang}`).sort()).toEqual(["description:en", "policy:en"]);
    expect(extractPropertyTexts({ name: "no id" }, "en")).toBeNull();
  });

  it("decides 06:00 by the company timezone, once per company date", () => {
    // 2026-12-14T20:59Z = 도쿄 05:59, 21:00Z = 도쿄 06:00
    expect(dailyImportDue({ timezone: "Asia/Tokyo", now: new Date("2026-12-14T20:59:00Z"), lastDailyRunDate: null })).toEqual({ due: false, runDate: "2026-12-15" });
    expect(dailyImportDue({ timezone: "Asia/Tokyo", now: new Date("2026-12-14T21:00:00Z"), lastDailyRunDate: null })).toEqual({ due: true, runDate: "2026-12-15" });
    expect(dailyImportDue({ timezone: "Asia/Tokyo", now: new Date("2026-12-14T21:00:00Z"), lastDailyRunDate: "2026-12-15" }).due).toBe(false);
    // 같은 순간 뉴욕은 전날 16:00 — 날짜가 다르다(UTC 자르기 아님).
    expect(dailyImportDue({ timezone: "America/New_York", now: new Date("2026-12-14T21:00:00Z"), lastDailyRunDate: "2026-12-13" })).toEqual({ due: true, runDate: "2026-12-14" });
    expect(dailyImportDue({ timezone: "America/New_York", now: new Date("2026-12-14T10:30:00Z"), lastDailyRunDate: null }).due).toBe(false);
  });

  it("groups similar replies and keeps counts", () => {
    const groups = groupSimilarReplies([
      { question: "q1", answer: "체크인은 오후 3시부터 가능합니다. 짐은 미리 맡길 수 있어요.", sentAt: "2026-12-10T00:00:00Z" },
      { question: "q2", answer: "체크인은 오후 3시부터 가능합니다. 짐은 미리 맡길 수 있어요!", sentAt: "2026-12-09T00:00:00Z" },
      { question: "q3", answer: "주차장은 없어서 근처 코인 주차장을 이용해 주세요.", sentAt: "2026-12-08T00:00:00Z" },
    ]);
    expect(groups.map((g) => g.count)).toEqual([2, 1]);
  });

  it("caps: per-run and pending totals, defaults when settings row is missing", () => {
    expect(importCaps(null)).toEqual({ maxCandidatesPerRun: KB_IMPORT_DEFAULTS.maxCandidatesPerRun, maxPending: KB_IMPORT_DEFAULTS.maxPending });
    expect(importCaps({ import_max_candidates_per_run: 5, import_max_pending: 9999 })).toEqual({ maxCandidatesPerRun: 5, maxPending: 100 });
    expect(remainingCandidateBudget({ maxCandidatesPerRun: 30, maxPending: 100 }, 95)).toBe(5);
    expect(remainingCandidateBudget({ maxCandidatesPerRun: 30, maxPending: 100 }, 120)).toBe(0);
    expect(manualCooldownUntil("2026-12-15T02:55:00Z", NOW)).toBe("2026-12-15T03:05:00.000Z");
    expect(manualCooldownUntil("2026-12-15T02:40:00Z", NOW)).toBeNull();
  });

  it("tick does the daily import only when nothing else is waiting", () => {
    expect(decideBeds24Tick({ cooldownActive: false, pendingPriceJobs: false, deferredRefreshes: 0, kbImportsDue: 1 })).toBe("kb_import");
    expect(decideBeds24Tick({ cooldownActive: false, pendingPriceJobs: true, deferredRefreshes: 0, kbImportsDue: 1 })).toBe("run_price_jobs");
    expect(decideBeds24Tick({ cooldownActive: false, pendingPriceJobs: false, deferredRefreshes: 2, kbImportsDue: 1 })).toBe("refresh_deferred");
    expect(decideBeds24Tick({ cooldownActive: false, pendingPriceJobs: false, deferredRefreshes: 0 })).toBe("idle");
  });

  it("permission table: run = manage, dismiss = reply, support view reads only", () => {
    expect(KB_IMPORT_ACTION_CAPABILITY).toEqual({ read: "guest_messages.view", run: "guest_messages.manage", dismiss: "guest_messages.reply" });
    expect(canDoKbImportAction("run", MANAGER_CAPS, null)).toBe(false);
    expect(canDoKbImportAction("dismiss", MANAGER_CAPS, null)).toBe(true);
    expect(canDoKbImportAction("run", ADMIN_CAPS, { organizationId: ORG })).toBe(false);
    expect(canDoKbImportAction("read", ADMIN_CAPS, { organizationId: ORG })).toBe(true);
  });
});

// ── 실행기 ───────────────────────────────────────────────────────────────────

describe("runKbImport — Beds24 숙소 글", () => {
  it("creates one candidate per property field, masked, and skips when hash is unchanged", async () => {
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "Door code is 7390. Wi-Fi sunny2026", directions: "5 min from station" } })] });
    const first = await run(d);
    expect(first.ok && first.counts.created).toBe(2);
    const rules = candidates().find((row) => (row.draft_body as { field: string }).field === "house_rules")!;
    expect(rules.source).toBe("beds24_import");
    expect(rules.building_id).toBe(BLD);
    expect(rules.topic_key).toBe("house_rules");
    const body = JSON.stringify(rules.draft_body);
    expect(body).not.toContain("7390");
    expect(body).not.toContain("sunny2026");
    expect(rules.content_hash).toMatch(/^[0-9a-f]{64}$/);

    const second = await run(d);
    expect(second.ok && second.counts).toEqual({ created: 0, skipped: 2, failed: 0, deferred: 0 });
    expect(candidates()).toHaveLength(2);
  });

  it("caps per run: extra items are deferred and picked up next run", async () => {
    Object.assign(service.tables.ai_org_settings[0], { import_max_candidates_per_run: 1, import_max_pending: 100 });
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No parties", directions: "Turn left" } })] });
    const first = await run(d);
    expect(first.ok && first.counts.created).toBe(1);
    expect(first.ok && first.counts.deferred).toBe(1);
    expect(service.tables.ai_import_job_items.filter((row) => row.reason_key === "cap_reached")).toHaveLength(1);
    const second = await run(d);
    expect(second.ok && second.counts.created).toBe(1);
    expect(candidates()).toHaveLength(2);
  });

  it("caps by pending total", async () => {
    Object.assign(service.tables.ai_org_settings[0], { import_max_candidates_per_run: 30, import_max_pending: 1 });
    service.tables.knowledge_candidates.push({ id: "existing", organization_id: ORG, source: "handoff", status: "pending", source_ref: "handoff:x" });
    const result = await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "No parties" } })] }));
    expect(result.ok && result.counts).toEqual({ created: 0, skipped: 0, failed: 0, deferred: 1 });
  });

  it("does not save anything when the vault mask fails (no fallback masking)", async () => {
    maskFails = true;
    service.tables.guest_messages.push(
      { organization_id: ORG, conversation_id: CONV, direction: "guest", origin: "guest", body: "주차 돼요?", body_lang: "ko", sent_at: "2026-12-10T00:00:00Z" },
      { organization_id: ORG, conversation_id: CONV, direction: "host", origin: "staff", body: "건물 앞 코인 주차장을 이용해 주세요. 하루 최대 요금이 있어요.", body_lang: "ko", sent_at: "2026-12-10T00:05:00Z" },
    );
    const result = await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "Door code 7390" } })] }));
    expect(result.ok && result.errorCode).toBe("mask_unavailable");
    expect(candidates()).toHaveLength(0);
    expect(service.tables.ai_import_text_hashes).toHaveLength(0);
    expect(service.tables.ai_import_job_items.every((row) => row.outcome === "deferred" && row.reason_key === "mask_unavailable")).toBe(true);
  });

  it("unmapped properties → one skipped summary line per run, counted per field (not failed)", async () => {
    const result = await run(
      deps({ ok: true, properties: [property(555, { en: { houseRules: "No pets", directions: "Bus" } }), property(556, { en: { houseRules: "Quiet" } })] }),
    );
    expect(result.ok && result.counts).toEqual({ created: 0, skipped: 3, failed: 0, deferred: 0 });
    expect(service.tables.ai_import_job_items).toHaveLength(1);
    expect(service.tables.ai_import_job_items[0]).toMatchObject({ outcome: "skipped", reason_key: "property_not_mapped", alt_key: "map_property" });
    expect(candidates()).toHaveLength(0);
  });

  it("unchanged hash counts one per field, not per language", async () => {
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" }, ja: { houseRules: "ペット不可" } })] });
    await run(d);
    const again = await run(d);
    expect(again.ok && again.counts.skipped).toBe(1);
  });

  it("marks 「자료와 다름」 against the approved building answer, and skips when it matches", async () => {
    service.tables.knowledge_items.push({ id: ITEM, organization_id: ORG, status: "approved", scope: "building", building_id: BLD, room_id: null, topic_key: "house_rules", valid_from: null, valid_until: null });
    service.tables.knowledge_item_texts.push({ organization_id: ORG, item_id: ITEM, lang: "en", body: "No smoking inside." });
    const same = await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "No  smoking inside." } })] }));
    expect(same.ok && same.counts.created).toBe(0);
    expect(service.tables.ai_import_job_items.at(-1)).toMatchObject({ outcome: "matches_kb" });

    const diff = await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "Smoking allowed on balcony." } })] }));
    expect(diff.ok && diff.counts.created).toBe(1);
    expect(candidates()[0].differs_from_item_id).toBe(ITEM);
  });

  it("after 「자료가 틀림」 the same content is not asked again", async () => {
    service.tables.knowledge_items.push({ id: ITEM, organization_id: ORG, status: "approved", scope: "building", building_id: BLD, room_id: null, topic_key: "house_rules", valid_from: null, valid_until: null });
    service.tables.knowledge_item_texts.push({ organization_id: ORG, item_id: ITEM, lang: "en", body: "No smoking inside." });
    const textA = deps({ ok: true, properties: [property(100, { en: { houseRules: "Smoking allowed on balcony." } })] });
    await run(textA);
    // 가짜 DB 의 id 는 uuid 꼴이 아니라 액션이 받을 수 있게 바꿔 둔다.
    const candidateId = "f1000000-0000-4000-8000-000000000009";
    candidates()[0].id = candidateId;
    session = { ...session, capabilities: MANAGER_CAPS };
    expect(await dismissImportedDifference(candidateId)).toEqual({ ok: true, candidateId });
    // Beds24 글이 B 로 바뀌었다가 다시 A 로 — A 는 다시 묻지 않는다.
    await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "Balcony smoking only after 8pm." } })] }));
    const before = candidates().length;
    const again = await run(textA);
    expect(again.ok && again.counts.created).toBe(0);
    expect(candidates()).toHaveLength(before);
    expect(service.tables.ai_import_job_items.at(-1)).toMatchObject({ outcome: "dismissed_before", reason_key: "dismissed_before" });
  });

  it("Beds24 read failure is recorded and past replies still run", async () => {
    service.tables.guest_messages.push(
      { organization_id: ORG, conversation_id: CONV, direction: "guest", origin: "guest", body: "짐 맡길 수 있나요?", body_lang: "ko", sent_at: "2026-12-10T00:00:00Z" },
      { organization_id: ORG, conversation_id: CONV, direction: "host", origin: "staff", body: "체크인 전에도 로비에 짐을 두셔도 괜찮습니다. 편하게 오세요.", body_lang: "ko", sent_at: "2026-12-10T00:05:00Z" },
    );
    const result = await run(deps({ ok: false, reason: "beds24_unavailable" }));
    expect(result.ok && result.errorCode).toBe("beds24_unavailable");
    expect(result.ok && result.counts.created).toBe(1);
    expect(service.tables.ai_import_job_items[0]).toMatchObject({ reason_key: "beds24_unavailable", alt_key: "retry_later" });
  });
});

describe("runKbImport — 지난 90일 직원 답장", () => {
  it("uses only staff replies within 90 days, removes guest names, groups similar ones", async () => {
    const msg = (direction: string, origin: string | null, body: string, sentAt: string, conv = CONV, org = ORG) => ({
      organization_id: org,
      conversation_id: conv,
      direction,
      origin,
      body,
      body_lang: "ko",
      sent_at: sentAt,
    });
    service.tables.guest_messages.push(
      msg("guest", "guest", "Tanaka Hanako 입니다. 체크인 몇 시부터예요?", "2026-12-01T00:00:00Z"),
      msg("host", "staff", "Tanaka Hanako 님, 체크인은 오후 3시부터 가능합니다. 편하게 오세요.", "2026-12-01T00:10:00Z"),
      msg("guest", "guest", "체크인 시간 알려 주세요", "2026-12-02T00:00:00Z"),
      msg("host", "staff", "Tanaka Hanako 님, 체크인은 오후 3시부터 가능합니다. 편하게 오세요!", "2026-12-02T00:10:00Z"),
      msg("guest", "guest", "수건 더 있나요?", "2026-12-03T00:00:00Z"),
      msg("host", "ai_auto", "수건은 옷장 안에 여분이 있습니다. 필요하면 말씀해 주세요.", "2026-12-03T00:10:00Z"),
      msg("host", "auto_rule", "체크아웃 안내입니다. 내일 오전 10시까지 체크아웃해 주세요.", "2026-12-03T01:00:00Z"),
      msg("guest", "guest", "주차?", "2026-08-01T00:00:00Z"),
      msg("host", "staff", "주차장은 없어서 근처 코인 주차장을 이용해 주시면 됩니다.", "2026-08-01T00:10:00Z"),
      msg("guest", "guest", "B 질문", "2026-12-05T00:00:00Z", CONV_B, ORG_B),
      msg("host", "staff", "다른 회사의 답장은 절대 섞이면 안 되는 글입니다 정말로.", "2026-12-05T00:10:00Z", CONV_B, ORG_B),
    );
    const result = await run(deps({ ok: true, properties: [] }));
    expect(result.ok && result.counts.created).toBe(1);
    const [cand] = candidates();
    expect(cand.source).toBe("past_conversation");
    const body = cand.draft_body as { answer: string; question: string; count: number };
    expect(body.count).toBe(2);
    expect(body.answer).toContain("체크인은 오후");
    expect(body.answer).not.toContain("Tanaka");
    expect(body.question).not.toContain("Tanaka");
    expect(candidates(ORG_B)).toHaveLength(0);

    const again = await run(deps({ ok: true, properties: [] }));
    expect(again.ok && again.counts.created).toBe(0);

    // 더 최근의 비슷한 답이 생겨 묶음 대표가 바뀌어도 새 후보를 만들지 않는다.
    service.tables.guest_messages.push(
      msg("guest", "guest", "체크인 언제부터?", "2026-12-12T00:00:00Z"),
      msg("host", "staff", "Tanaka Hanako 님, 체크인은 오후 3시부터 가능합니다. 편하게 오세요~", "2026-12-12T00:10:00Z"),
    );
    const shifted = await run(deps({ ok: true, properties: [] }));
    expect(shifted.ok && shifted.counts.created).toBe(0);
    expect(candidates()).toHaveLength(1);
  });
});

describe("runKbImport — 회사 분리 · 빈 회사 · 연결 없음 · 겹침", () => {
  it("two companies stay separate", async () => {
    await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "A rules text" } })] }), ORG);
    await run(deps({ ok: true, properties: [property(900, { ja: { houseRules: "Bのルール" } })] }), ORG_B);
    expect(candidates(ORG)).toHaveLength(1);
    expect(candidates(ORG_B)).toHaveLength(1);
    expect(candidates(ORG_B)[0].building_id).toBe(BLD_B);
    expect(service.tables.ai_import_jobs.map((row) => row.organization_id).sort()).toEqual([ORG, ORG_B]);
    // A 의 숙소 번호로 B 를 돌려도 B 매핑에 없으니 못 가져옴.
    await run(deps({ ok: true, properties: [property(100, { en: { houseRules: "A rules text" } })] }), ORG_B);
    expect(service.tables.ai_import_job_items.at(-1)).toMatchObject({ organization_id: ORG_B, reason_key: "property_not_mapped" });
  });

  it("no Beds24 connection → cancelled, nothing created; empty company with connection → done with zeros", async () => {
    const none = await run(deps({ ok: false, reason: "no_connection" }), ORG_EMPTY, "daily");
    expect(none).toMatchObject({ ok: true, status: "cancelled", errorCode: "no_connection" });
    const again = await run(deps({ ok: false, reason: "no_connection" }), ORG_EMPTY, "daily");
    expect(again).toEqual({ ok: false, error: "already_ran" });
    service.tables.ai_import_jobs = [];
    const empty = await run(deps({ ok: true, properties: [] }), ORG_EMPTY);
    expect(empty).toMatchObject({ ok: true, status: "done", counts: { created: 0, skipped: 0, failed: 0, deferred: 0 } });
    expect(candidates(ORG_EMPTY)).toHaveLength(0);
  });

  it("a running job blocks a second one (busy)", async () => {
    service.tables.ai_import_jobs.push({ id: "j1", organization_id: ORG, kind: "beds24_import", status: "running", trigger: "manual", run_date: "2026-12-15", updated_at: NOW.toISOString() });
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "busy" });
  });

  it("daily runner: one company per tick", async () => {
    const d = deps({ ok: true, properties: [] });
    const ran = await runDueKbImports(d, [
      { organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" },
      { organization_id: ORG_B, run_date: "2026-12-15", timezone: "Asia/Tokyo" },
    ], Date.now() + 10_000);
    expect(ran.map((row) => row.organizationId)).toEqual([ORG]);
    expect(service.tables.ai_import_jobs.map((row) => row.organization_id)).toEqual([ORG]);
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ trigger: "daily", run_date: "2026-12-15", attempt: 1 });
  });

  it("daily runner: a company-date mismatch leaves a cancelled row so SQL does not pick it every minute", async () => {
    const d = deps({ ok: true, properties: [] });
    // 뉴욕은 그 순간 2026-12-14 22:00 — SQL 날짜(12-15)와 다름.
    const ran = await runDueKbImports(d, [{ organization_id: ORG_EMPTY, run_date: "2026-12-15", timezone: "America/New_York" }], Date.now() + 10_000);
    expect(ran).toEqual([{ organizationId: ORG_EMPTY, result: "date_mismatch" }]);
    expect(d.fetchProperties).not.toHaveBeenCalled();
    expect(service.tables.ai_import_jobs).toEqual([
      expect.objectContaining({ organization_id: ORG_EMPTY, trigger: "daily", run_date: "2026-12-15", attempt: 1, status: "cancelled", error_code: "date_mismatch" }),
    ]);
  });

  it("daily runner: a run that throws is closed as failed and does not add another row", async () => {
    const d: KbImportDeps = { service: service.client as never, now: () => NOW, fetchProperties: vi.fn(async () => { throw new Error("boom"); }) };
    const ran = await runDueKbImports(d, [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }], Date.now() + 10_000);
    expect(ran).toEqual([{ organizationId: ORG, result: "failed" }]);
    expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ status: "failed", error_code: "failed" })]);
  });
});

// ── AI 켜기 · 같은 날 다시 하기 · 하트비트 · 시간 ─────────────────────────────────

describe("runKbImport — AI 켜기 · 다시 하기 · 하트비트", () => {
  const daily = (d: KbImportDeps) => run(d, ORG, "daily");
  const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString();

  it("AI guest messaging off → no run row, ai_disabled (daily and 「지금 가져오기」)", async () => {
    Object.assign(service.tables.ai_org_settings[0], { enabled: false, setup_completed_at: "2026-12-01T00:00:00.000Z" });
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] });
    expect(await daily(d)).toEqual({ ok: false, error: "ai_disabled" });
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "ai_disabled" });
    expect(d.fetchProperties).not.toHaveBeenCalled();
    expect(service.tables.ai_import_jobs).toHaveLength(0);
    // 설정 줄이 아예 없는 회사도 꺼짐.
    service.tables.ai_org_settings.splice(0, 1);
    expect(await daily(d)).toEqual({ ok: false, error: "ai_disabled" });
  });

  it("멈춘 회사는 켜져 있어도 가져오지 않는다", async () => {
    Object.assign(service.tables.ai_org_settings[0], { paused_at: "2026-12-15T00:00:00.000Z" });
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "ai_disabled" });
    expect(service.tables.ai_import_jobs).toHaveLength(0);
  });

  it("해외 처리 동의를 거둔 회사는 멈춰 있어도 동의를 먼저 말한다(동의 > 멈춤)", async () => {
    Object.assign(service.tables.ai_org_settings[0], { paused_at: "2026-12-15T00:00:00.000Z", setup_completed_at: "2026-12-01T00:00:00.000Z" });
    service.tables.ai_consents.find((row) => row.kind === "overseas_processing")!.revoked_at = NOW.toISOString();
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "consent_required" });
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "ai_disabled", needsConsent: true });
    // 누르기 전에도 화면이 이유를 안다.
    expect(await getKnowledgeImportStatus()).toMatchObject({ ok: true, status: { needsConsent: true } });
  });

  it("동의 기록 없이 쓰던 회사가 멈췄으면 동의가 아니라 멈춤이 이유", async () => {
    service.tables.ai_consents.length = 0;
    Object.assign(service.tables.ai_org_settings[0], { paused_at: "2026-12-15T00:00:00.000Z", setup_completed_at: "2026-12-01T00:00:00.000Z" });
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "ai_disabled" });
    expect(await getKnowledgeImportStatus()).toMatchObject({ ok: true, status: { needsConsent: false } });
  });

  it("세팅 중인 새 회사(동의 둘 다 · 아직 꺼짐)는 사람이 누르면 끝까지 돌고, 매일 실행은 그대로 막힌다", async () => {
    service.tables.ai_org_settings[0].enabled = false;
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] });
    expect(await daily(d)).toEqual({ ok: false, error: "ai_disabled" });
    expect(await run(d)).toMatchObject({ ok: true, status: "done", counts: { created: 1 } });
    expect(candidates()).toHaveLength(1);
  });

  it("설정 줄이 아직 없는 새 회사도 동의했으면 돈다", async () => {
    service.tables.ai_org_settings.splice(0, 1);
    expect(await run(deps({ ok: true, properties: [] }))).toMatchObject({ ok: true, status: "done" });
  });

  it("동의 없는 새 회사는 consent_required — 화면이 꺼짐과 구분한다", async () => {
    service.tables.ai_org_settings[0].enabled = false;
    service.tables.ai_consents[0].revoked_at = NOW.toISOString();
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "consent_required" });
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "ai_disabled", needsConsent: true });
    expect(service.tables.ai_import_jobs).toHaveLength(0);
  });

  it("동의 기록이 없는 회사는 켜져 있어도 「지금 가져오기」가 막힌다 — 옛 판 동의는 돌고 지난 답장도 본다", async () => {
    const own = service.tables.ai_consents.splice(0, 2);
    pastReply();
    const blocked = deps({ ok: true, properties: [] });
    expect(await run(blocked)).toEqual({ ok: false, error: "consent_required" });
    expect(blocked.fetchProperties).not.toHaveBeenCalled();
    service.tables.ai_consents.unshift(...own.map((row) => ({ ...row, text_version: "2020-01-01" })));
    expect(await run(deps({ ok: true, properties: [] }))).toMatchObject({ ok: true, status: "done" });
    expect(pastCandidates()).toHaveLength(1);
  });

  it("해외 처리 동의를 거둔 회사는 켜져 있어도 「지금 가져오기」가 막힌다", async () => {
    service.tables.ai_consents[0].revoked_at = NOW.toISOString();
    const d = deps({ ok: true, properties: [] });
    expect(await run(d)).toEqual({ ok: false, error: "consent_required" });
    expect(d.fetchProperties).not.toHaveBeenCalled();
  });

  it.each(["daily", "manual"] as const)("지난 대화 동의만 거둠(%s) — Beds24 글은 가져오고 지난 답장 후보는 만들지 않는다", async (trigger) => {
    service.tables.ai_consents[1].revoked_at = NOW.toISOString();
    pastReply();
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] });
    expect(await run(d, ORG, trigger)).toMatchObject({ ok: true, status: "done", counts: { created: 1, failed: 0 } });
    expect(candidates().map((row) => row.source)).toEqual(["beds24_import"]);
  });

  it("매일 실행의 지난 답장은 지금 판 서명이 있을 때만(옛 판 · 없음이면 그 부분만 건너뜀)", async () => {
    service.tables.ai_consents[1].text_version = "2000-01-01";
    pastReply();
    const due = [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }];
    expect(await runDueKbImports(deps({ ok: true, properties: [] }), due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "done" }]);
    expect(pastCandidates()).toHaveLength(0);
  });

  it("Beds24 를 읽는 사이 지난 대화 동의를 거둠 — 지난 답장 후보만 만들지 않는다", async () => {
    pastReply();
    const pages: FetchPropertiesResult = { ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] };
    const d = deps(pages);
    const rpc = service.client.rpc.bind(service.client);
    // 지난 답장을 이미 읽은 뒤(가리기 단계)에 거둔 경우.
    service.client.rpc = ((name: string, args: never) => {
      service.tables.ai_consents[1].revoked_at = NOW.toISOString();
      return rpc(name as never, args);
    }) as never;
    expect(await run(d)).toMatchObject({ ok: true, status: "done" });
    expect(candidates().map((row) => row.source)).toEqual(["beds24_import"]);
  });

  it.each([
    ["시작 뒤 동의를 거둠", "before", "consent_required"],
    ["Beds24 를 읽는 사이 멈춤", "during", "ai_disabled"],
  ] as const)("%s — 이어서 돌지 않고 cancelled 로 닫는다", async (_name, when, errorCode) => {
    service.tables.ai_org_settings[0].enabled = false;
    const block = () => {
      if (errorCode === "ai_disabled") service.tables.ai_org_settings[0].paused_at = NOW.toISOString();
      else service.tables.ai_consents[0].revoked_at = NOW.toISOString();
    };
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] });
    const read = d.fetchProperties;
    d.fetchProperties = vi.fn(async (...args: Parameters<typeof read>) => {
      if (when === "during") block();
      return read(...args);
    });
    const input = { organizationId: ORG, trigger: "manual" as const, runDate: "2026-12-15", actorUserId: null };
    const started = await startKbImport(d, input);
    if (!started.ok) throw new Error(started.error);
    if (when === "before") block();
    expect(await continueKbImport(d, input, started.jobId)).toMatchObject({ ok: true, status: "cancelled", errorCode });
    expect(d.fetchProperties).toHaveBeenCalledTimes(when === "before" ? 0 : 1);
    expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ status: "cancelled", error_code: errorCode })]);
    expect(candidates()).toHaveLength(0);
  });

  describe("매일 실행이 도는 중에 멈춤 · 끔 · 동의 철회", () => {
    const stops = [
      ["멈춤", () => void (service.tables.ai_org_settings[0].paused_at = NOW.toISOString()), () => void (service.tables.ai_org_settings[0].paused_at = null), "ai_disabled"],
      ["끔", () => void Object.assign(service.tables.ai_org_settings[0], { enabled: false }), () => void (service.tables.ai_org_settings[0].enabled = true), "ai_disabled"],
      ["동의 철회", () => void (service.tables.ai_consents[0].revoked_at = NOW.toISOString()), () => void (service.tables.ai_consents[0].revoked_at = null), "consent_required"],
    ] as const;
    const due = [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }];
    const pages: FetchPropertiesResult = { ok: true, properties: [property(100, { en: { houseRules: "No pets" } })] };
    const during = (stop: () => void) => {
      const d = deps(pages);
      d.fetchProperties = vi.fn(async () => {
        stop();
        return pages;
      });
      return d;
    };

    it.each(stops)("읽는 사이 %s — 저장하지 않고 닫고, 되돌리면 30분 뒤 같은 날 다시 돈다", async (_name, stop, undo, errorCode) => {
      expect(await runDueKbImports(during(stop), due, Date.now() + 60_000)).toEqual([expect.objectContaining({ organizationId: ORG })]);
      expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ status: "cancelled", error_code: errorCode, attempt: 1 })]);
      expect(candidates()).toHaveLength(0);
      expect(service.tables.ai_import_text_hashes).toHaveLength(0);
      undo();
      expect(await daily(deps(pages))).toEqual({ ok: false, error: "already_ran" }); // 30분 전
      service.tables.ai_import_jobs[0].finished_at = ago(31);
      expect((await runDueKbImports(deps(pages), due, Date.now() + 60_000))[0].result).toBe("done");
      expect(service.tables.ai_import_jobs.at(-1)).toMatchObject({ attempt: 2, status: "done", error_code: null });
      expect(candidates()).toHaveLength(1);
    });

    it.each(stops)("가리는 사이(저장 바로 전) %s — 아무것도 저장하지 않는다", async (_name, stop, _undo, errorCode) => {
      const d = deps(pages);
      const rpc = service.client.rpc.bind(service.client) as (...args: unknown[]) => unknown;
      (service.client as { rpc: unknown }).rpc = (name: string, args: unknown) => {
        if (name === "mask_access_codes") stop();
        return rpc(name, args);
      };
      expect(await daily(d)).toMatchObject({ ok: true, status: "cancelled", errorCode });
      expect(candidates()).toHaveLength(0);
      expect(service.tables.ai_import_text_hashes).toHaveLength(0);
    });

    it("되풀이해 멈춰도 하루 세 번까지만 읽는다", async () => {
      const read = vi.fn();
      for (let attempt = 1; attempt <= 4; attempt += 1) {
        service.tables.ai_org_settings[0].paused_at = null;
        for (const job of service.tables.ai_import_jobs) job.finished_at = ago(31);
        await daily(during(() => (read(), stops[0][1]())));
      }
      expect(read).toHaveBeenCalledTimes(3);
    });
  });

  it("매일 가져오기는 지금 판의 해외 처리 동의가 있어야 돈다 — 없으면 그날 줄을 cancelled 로", async () => {
    const due = [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }];
    const d = deps({ ok: true, properties: [] });
    service.tables.ai_consents[0].text_version = "2000-01-01";
    expect(await runDueKbImports(d, due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "consent_required" }]);
    expect(d.fetchProperties).not.toHaveBeenCalled();
    expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ status: "cancelled", error_code: "consent_required", run_date: "2026-12-15" })]);
  });

  it("옛 판 동의 — 시도를 쓰지 않고 30분마다 다시 보고, 같은 날 동의하면 그날 이어서 돈다", async () => {
    const due = [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }];
    const version = service.tables.ai_consents[0].text_version;
    service.tables.ai_consents[0].text_version = "2000-01-01";
    const at = (minutes: number) => ({ ...deps({ ok: true, properties: [] }), now: () => new Date(NOW.getTime() + minutes * 60_000) });
    for (const minutes of [0, 31, 62, 93]) expect(await runDueKbImports(at(minutes), due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "consent_required" }]);
    expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ attempt: 1, error_code: "consent_required", finished_at: at(93).now().toISOString() })]);
    service.tables.ai_consents[0].text_version = version;
    expect((await runDueKbImports(at(130), due, Date.now() + 60_000))[0].result).toBe("done");
    expect(service.tables.ai_import_jobs).toHaveLength(2);
  });

  it("이어받을 지난 대화 줄이 그 사이 끝났으면(run_date 없음) 매일 가져오기로 넘어가지 않는다", async () => {
    const d = deps({ ok: true, properties: [] });
    const ran = await runDueKbImports(d, [{ organization_id: ORG, run_date: null, timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(ran).toEqual([{ organizationId: ORG, result: "past_none" }]);
    expect(d.fetchProperties).not.toHaveBeenCalled();
    expect(service.tables.ai_import_jobs).toHaveLength(0);
  });

  it("조용해진 지난 대화 줄도 틱이 잇거나 닫을 때까지는 도는 것으로 본다", async () => {
    service.tables.ai_import_jobs.push({ id: "past-old", organization_id: ORG, kind: "past_conversations", status: "running", updated_at: "2026-12-14T00:00:00.000Z", created_at: "2026-12-14T00:00:00.000Z" });
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "busy" });
  });

  it("지난 대화 가져오기가 도는 동안에는 busy", async () => {
    service.tables.ai_import_jobs.push({ id: "past-1", organization_id: ORG, kind: "past_conversations", status: "running", updated_at: NOW.toISOString(), created_at: NOW.toISOString() });
    expect(await run(deps({ ok: true, properties: [] }))).toEqual({ ok: false, error: "busy" });
  });

  it("same-day retry plan matches the SQL rule", () => {
    const row = (attempt: number, error_code: string | null, finishedMinutesAgo: number, status = "done") => ({
      attempt,
      status,
      error_code,
      finished_at: ago(finishedMinutesAgo),
      updated_at: ago(finishedMinutesAgo),
    });
    expect(planDailyAttempt({ dailyRows: [], manualDoneToday: false, now: NOW })).toEqual({ ok: true, attempt: 1 });
    expect(planDailyAttempt({ dailyRows: [], manualDoneToday: true, now: NOW })).toEqual({ ok: false, reason: "manual_done" });
    expect(planDailyAttempt({ dailyRows: [row(1, "beds24_unavailable", 31)], manualDoneToday: false, now: NOW })).toEqual({ ok: true, attempt: 2 });
    expect(planDailyAttempt({ dailyRows: [row(1, "mask_unavailable", 10)], manualDoneToday: false, now: NOW })).toEqual({ ok: false, reason: "retry_wait" });
    // 도는 중 멈춤 · 끔 · 동의 철회 — 되돌린 뒤 같은 날 다시(세 번 안에서).
    for (const code of ["ai_disabled", "consent_required"]) {
      expect(planDailyAttempt({ dailyRows: [row(1, code, 31)], manualDoneToday: false, now: NOW })).toMatchObject({ ok: true });
      expect(planDailyAttempt({ dailyRows: [row(1, code, 10)], manualDoneToday: false, now: NOW })).toEqual({ ok: false, reason: "retry_wait" });
    }
    expect(planDailyAttempt({ dailyRows: [row(1, "failed", 60, "failed")], manualDoneToday: false, now: NOW })).toEqual({ ok: false, reason: "not_retryable" });
    expect(planDailyAttempt({ dailyRows: [row(1, null, 60)], manualDoneToday: false, now: NOW })).toEqual({ ok: false, reason: "not_retryable" });
    expect(
      planDailyAttempt({ dailyRows: [row(1, "stale", 120, "failed"), row(2, "beds24_unavailable", 90), row(3, "beds24_unavailable", 60)], manualDoneToday: false, now: NOW }),
    ).toEqual({ ok: false, reason: "attempts_used" });
  });

  it("transient daily failure retries 30 minutes later, at most 3 Beds24 reads a day", async () => {
    const d = deps({ ok: false, reason: "beds24_unavailable" });
    const first = await daily(d);
    expect(first.ok && first.errorCode).toBe("beds24_unavailable");
    // 30분 안에는 다시 하지 않는다.
    expect(await daily(d)).toEqual({ ok: false, error: "already_ran" });
    for (const expected of [2, 3]) {
      for (const job of service.tables.ai_import_jobs) job.finished_at = ago(31);
      const again = await daily(d);
      expect(again.ok).toBe(true);
      expect(service.tables.ai_import_jobs.at(-1)).toMatchObject({ trigger: "daily", attempt: expected });
    }
    for (const job of service.tables.ai_import_jobs) job.finished_at = ago(31);
    expect(await daily(d)).toEqual({ ok: false, error: "already_ran" });
    expect(d.fetchProperties).toHaveBeenCalledTimes(3);
    expect(service.tables.ai_import_jobs.map((job) => job.attempt)).toEqual([1, 2, 3]);
  });

  it("other daily failures are not retried the same day", async () => {
    const d = deps({ ok: true, properties: [] });
    await daily(d);
    for (const job of service.tables.ai_import_jobs) job.finished_at = ago(60);
    expect(await daily(d)).toEqual({ ok: false, error: "already_ran" });
    expect(d.fetchProperties).toHaveBeenCalledTimes(1);
  });

  it("a successful 「지금 가져오기」 today skips the 06:00 daily run; an unsuccessful one does not", async () => {
    const d = deps({ ok: true, properties: [] });
    service.tables.ai_import_jobs.push({ id: "m1", organization_id: ORG, kind: "beds24_import", trigger: "manual", run_date: "2026-12-15", status: "done", error_code: "beds24_unavailable", attempt: 1, updated_at: ago(5) });
    const ran = await daily(d);
    expect(ran.ok).toBe(true);
    service.tables.ai_import_jobs.length = 0;
    service.tables.ai_import_jobs.push({ id: "m2", organization_id: ORG, kind: "beds24_import", trigger: "manual", run_date: "2026-12-15", status: "done", error_code: null, attempt: 1, updated_at: ago(5) });
    expect(await daily(d)).toEqual({ ok: false, error: "already_ran" });
    expect(d.fetchProperties).toHaveBeenCalledTimes(1);
  });

  it("heartbeat: the run touches updated_at; a run silent for 15+ minutes is closed as stale from its last heartbeat", async () => {
    const d = deps({ ok: true, properties: [] });
    const heartbeats: string[] = [];
    d.fetchProperties = vi.fn(async (_org, control) => {
      await control.heartbeat();
      heartbeats.push(String(service.tables.ai_import_jobs[0].updated_at));
      return { ok: true, properties: [] } as FetchPropertiesResult;
    });
    await run(d);
    expect(heartbeats[0]).toMatch(/^\d{4}-/);

    service.tables.ai_import_jobs.length = 0;
    service.tables.ai_import_jobs.push({ id: "s1", organization_id: ORG, kind: "beds24_import", trigger: "daily", run_date: "2026-12-15", attempt: 1, status: "running", error_code: null, updated_at: ago(20) });
    // 마지막 하트비트가 20분 전 → stale 로 닫히고, 다시 하기는 그 하트비트부터 30분 뒤.
    expect(await daily(d)).toEqual({ ok: false, error: "already_ran" });
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ status: "failed", error_code: "stale", finished_at: ago(20) });
    service.tables.ai_import_jobs[0].finished_at = ago(40);
    const retried = await daily(d);
    expect(retried.ok).toBe(true);
    expect(service.tables.ai_import_jobs.at(-1)).toMatchObject({ attempt: 2 });
  });

  it("status: a running row whose heartbeat is older than the stale window is not shown as running", async () => {
    const real = Date.now();
    service.tables.ai_import_jobs.push({ id: "r1", organization_id: ORG, kind: "beds24_import", trigger: "daily", run_date: "2026-12-15", attempt: 1, status: "running", created_at: new Date(real - 20 * 60_000).toISOString(), updated_at: new Date(real - 20 * 60_000).toISOString() });
    expect(await getKnowledgeImportStatus()).toMatchObject({ ok: true, status: { running: false } });
    service.tables.ai_import_jobs[0].updated_at = new Date(real - 60_000).toISOString();
    expect(await getKnowledgeImportStatus()).toMatchObject({ ok: true, status: { running: true } });
  });

  it("time budget: Beds24 read gets the tick deadline minus the after-read reserve; a truncated read retries later", async () => {
    const d = deps({ ok: true, properties: [property(100, { en: { houseRules: "No pets" } })], truncated: true });
    const deadline = Date.now() + 45_000;
    const result = await runKbImport(d, { organizationId: ORG, trigger: "daily", runDate: "2026-12-15", actorUserId: null, deadline });
    const control = (d.fetchProperties as ReturnType<typeof vi.fn>).mock.calls[0][1] as { deadline: number };
    expect(control.deadline).toBe(deadline - 15_000);
    expect(result.ok && result.errorCode).toBe("beds24_unavailable");
    expect(result.ok && result.counts.created).toBe(1);
    expect(service.tables.ai_import_job_items.some((row) => row.outcome === "deferred" && row.reason_key === "beds24_unavailable")).toBe(true);
  });

  it("06:00 boundary: same company date but before 06:00 → no row, next tick picks it again", async () => {
    const early = new Date("2026-12-14T20:59:50Z"); // 도쿄 12-15 05:59:50
    const d: KbImportDeps = { ...deps({ ok: true, properties: [] }), now: () => early };
    const ran = await runDueKbImports(d, [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }], Date.now() + 10_000);
    expect(ran).toEqual([{ organizationId: ORG, result: "not_due" }]);
    expect(service.tables.ai_import_jobs).toEqual([]);
  });

  it("DB blip before the run starts → start_failed row, retried 30 minutes later within the 3-attempt cap", async () => {
    const real = service.client.from.bind(service.client);
    let broken = true;
    (service.client as { from: unknown }).from = (table: string) =>
      broken && table === "ai_org_settings"
        ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: "08006" } }) }) }) }
        : real(table);
    const d = deps({ ok: true, properties: [] });
    const row = { organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" };
    expect(await runDueKbImports(d, [row], Date.now() + 10_000)).toEqual([{ organizationId: ORG, result: "failed" }]);
    expect(service.tables.ai_import_jobs).toEqual([expect.objectContaining({ attempt: 1, status: "cancelled", error_code: "start_failed" })]);
    expect(planDailyAttempt({ dailyRows: [{ attempt: 1, status: "cancelled", error_code: "start_failed", finished_at: ago(10), updated_at: ago(10) }], manualDoneToday: false, now: NOW })).toEqual({ ok: false, reason: "retry_wait" });
    service.tables.ai_import_jobs[0].finished_at = ago(40);
    broken = false;
    expect((await daily(d)).ok).toBe(true);
    expect(service.tables.ai_import_jobs.at(-1)).toMatchObject({ attempt: 2, status: "done" });
    expect(planDailyAttempt({
      dailyRows: [1, 2, 3].map((attempt) => ({ attempt, status: "cancelled", error_code: "start_failed", finished_at: ago(60), updated_at: ago(60) })),
      manualDoneToday: false,
      now: NOW,
    })).toEqual({ ok: false, reason: "attempts_used" });
  });

  it("a run closed as stale meanwhile is not overwritten by heartbeat or finish", async () => {
    const d = deps({ ok: true, properties: [] });
    d.fetchProperties = vi.fn(async () => {
      Object.assign(service.tables.ai_import_jobs[0], { status: "failed", error_code: "stale", finished_at: ago(1), updated_at: ago(16) });
      return { ok: true, properties: [] } as FetchPropertiesResult;
    });
    await run(d);
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ status: "failed", error_code: "stale", finished_at: ago(1), updated_at: ago(16) });
  });

  it("Beds24 read: a timeout on page 2+ keeps the pages already read (truncated); a timeout on page 1 is beds24_unavailable", async () => {
    scopeConnected = true;
    const timeout = () => Object.assign(new Error("timed out"), { name: "TimeoutError" });
    beds24FetchMock
      .mockImplementationOnce((async () => ({ ok: true, json: async () => ({ data: [property(100, {})], pages: { nextPageExists: true } }) })) as never)
      .mockImplementationOnce((async () => { throw timeout(); }) as never);
    const control = { deadline: Date.now() + 30_000, heartbeat: vi.fn(async () => {}) };
    const read = await fetchBeds24PropertyTexts(service.client as never, ORG, control);
    expect(read).toEqual({ ok: true, properties: [property(100, {})], truncated: true });
    expect(control.heartbeat).toHaveBeenCalledTimes(1);
    beds24FetchMock.mockImplementationOnce((async () => { throw timeout(); }) as never);
    expect(await fetchBeds24PropertyTexts(service.client as never, ORG, control)).toEqual({ ok: false, reason: "beds24_unavailable" });
  });

  it("「지금 가져오기」 also passes a deadline to the Beds24 read", async () => {
    scopeConnected = true;
    let signal: unknown = null;
    beds24FetchMock.mockImplementationOnce((async (_url: string, init: { signal?: unknown }) => {
      signal = init.signal;
      return { ok: true, json: async () => ({ data: [], pages: { nextPageExists: false } }) };
    }) as never);
    const result = await runBeds24ImportNow();
    expect(result.ok).toBe(true);
    await flushAfter();
    expect(signal).toBeInstanceOf(AbortSignal);
  });

  it("「지금 가져오기」 returns as soon as the run row is held; the read runs in after() and finishes the row", async () => {
    scopeConnected = true;
    beds24FetchMock.mockImplementationOnce((async () => ({ ok: true, json: async () => ({ data: [], pages: { nextPageExists: false } }) })) as never);
    const result = await runBeds24ImportNow();
    expect(result).toMatchObject({ ok: true, jobId: expect.any(String), job: { status: "running", trigger: "manual" } });
    expect(beds24FetchMock).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await flushAfter();
    expect(beds24FetchMock).toHaveBeenCalledTimes(1);
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ status: "done" });
  });

  it("「지금 가져오기」: a failure inside after() still closes the run row (failed, error_code set)", async () => {
    scopeConnected = true;
    const real = service.client.from.bind(service.client);
    let inAfter = false;
    (service.client as { from: unknown }).from = (table: string) => {
      if (inAfter && table === "properties") throw new Error("boom");
      return real(table);
    };
    beds24FetchMock.mockImplementationOnce((async () => ({ ok: true, json: async () => ({ data: [], pages: { nextPageExists: false } }) })) as never);
    expect((await runBeds24ImportNow()).ok).toBe(true);
    inAfter = true;
    await flushAfter();
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ status: "failed", error_code: "failed" });
  });

  it("guest questions are masked like replies (URL · room number · digit runs)", async () => {
    service.tables.guest_messages.push(
      { organization_id: ORG, conversation_id: CONV, direction: "guest", origin: "guest", body: "301호인데 https://example.com/my-booking 예약번호 884512 맞나요? 주차 돼요?", body_lang: "ko", sent_at: "2026-12-10T00:00:00Z" },
      { organization_id: ORG, conversation_id: CONV, direction: "host", origin: "staff", body: "네 맞아요. 주차는 건물 앞 코인 주차장을 이용해 주세요.", body_lang: "ko", sent_at: "2026-12-10T00:05:00Z" },
    );
    await run(deps({ ok: true, properties: [] }));
    const question = (candidates()[0].draft_body as { question: string }).question;
    expect(question).not.toContain("301");
    expect(question).not.toContain("example.com");
    expect(question).not.toContain("884512");
    expect(question).toContain("주차");
  });
});

// ── 액션 권한 ────────────────────────────────────────────────────────────────

describe("knowledge-import actions", () => {
  it("manager cannot run; admin can (no connection here, Beds24 not called)", async () => {
    session = { ...session, capabilities: MANAGER_CAPS };
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "forbidden" });
    session = { ...session, capabilities: ADMIN_CAPS };
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "no_connection" });
    expect(beds24FetchMock).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(0);
    expect(service.tables.ai_import_jobs[0]).toMatchObject({ organization_id: ORG, trigger: "manual", status: "cancelled", error_code: "no_connection", created_by: USER });
  });

  it("cooldown does not count cancelled or failed manual runs", async () => {
    for (const status of ["cancelled", "failed"]) {
      service.tables.ai_import_jobs.push({ id: `c-${status}`, organization_id: ORG, kind: "beds24_import", status, trigger: "manual", run_date: "2026-12-15", started_at: new Date().toISOString() });
    }
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "no_connection" });
  });

  it("manual cooldown after a recent run", async () => {
    service.tables.ai_import_jobs.push({ id: "j0", organization_id: ORG, kind: "beds24_import", status: "done", trigger: "manual", run_date: "2026-12-15", started_at: new Date().toISOString() });
    const result = await runBeds24ImportNow();
    expect(result).toMatchObject({ ok: false, error: "cooldown" });
    expect(result.ok === false && result.retryAt).toBeTruthy();
  });

  it("status: viewers and support view can read, staff without view cannot; support cannot run or dismiss", async () => {
    session = { ...session, capabilities: ["guest_messages.view"] };
    const status = await getKnowledgeImportStatus();
    expect(status).toMatchObject({ ok: true, status: { lastJob: null, canRun: false, caps: { maxCandidatesPerRun: 30, maxPending: 100 } } });
    session = { ...session, capabilities: ADMIN_CAPS, supportMode: { organizationId: ORG } };
    expect(await getKnowledgeImportStatus()).toMatchObject({ ok: true, status: { canRun: false } });
    expect(await runBeds24ImportNow()).toEqual({ ok: false, error: "forbidden" });
    expect(await dismissImportedDifference("f1000000-0000-4000-8000-000000000001")).toEqual({ ok: false, error: "forbidden" });
    session = { ...session, capabilities: [], supportMode: null };
    expect(await getKnowledgeImportStatus()).toEqual({ ok: false, error: "forbidden" });
  });

  it("dismiss records the item + content hash and closes the candidate (org-scoped)", async () => {
    const CAND = "f1000000-0000-4000-8000-000000000001";
    const hash = "a".repeat(64);
    service.tables.knowledge_candidates.push(
      { id: CAND, organization_id: ORG, source: "beds24_import", status: "pending", differs_from_item_id: ITEM, content_hash: hash },
    );
    session = { ...session, capabilities: MANAGER_CAPS };
    expect(await dismissImportedDifference(CAND)).toEqual({ ok: true, candidateId: CAND });
    expect(service.tables.knowledge_source_dismissals).toEqual([
      expect.objectContaining({ organization_id: ORG, item_id: ITEM, content_hash: hash, dismissed_by: USER }),
    ]);
    expect(service.tables.knowledge_candidates[0].status).toBe("dismissed");
    // 다른 회사 세션은 못 찾는다.
    session = { ...session, organization: { id: ORG_B } };
    service.tables.knowledge_candidates[0].status = "pending";
    expect(await dismissImportedDifference(CAND)).toEqual({ ok: false, error: "not_found" });
  });
});

describe("extractPropertyTexts — language cap", () => {
  it("keeps at most 10 languages per field, company languages first (so the candidate can be approved)", async () => {
    const { KB_LIMITS } = await import("@/lib/ai/kb-model");
    const langs = ["de", "fr", "es", "it", "pt", "nl", "sv", "da", "fi", "pl", "cs", "en", "ja", "ko"];
    const raw = property(1, Object.fromEntries(langs.map((lang) => [lang, { houseRules: `rules ${lang}`, directions: `way ${lang}` }])));
    const out = extractPropertyTexts(raw, "ko", ["ko", "ja", "en"])!;
    for (const field of ["house_rules", "directions"]) {
      const kept = out.texts.filter((text) => text.field === field).map((text) => text.lang);
      expect(kept).toHaveLength(KB_LIMITS.texts);
      expect(kept).toEqual(expect.arrayContaining(["ko", "ja", "en"]));
      expect(kept).toEqual(expect.arrayContaining(["de", "fr", "es", "it", "pt", "nl", "sv"]));
      expect(kept).not.toContain("pl");
    }
  });
});
