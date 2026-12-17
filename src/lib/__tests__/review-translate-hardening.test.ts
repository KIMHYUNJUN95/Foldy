import { createHash } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createComplaintsFakeDb } from "@/lib/__tests__/complaints-fake-db";

/**
 * 리뷰 번역 — 2026-11-10 점검 수정.
 * - 월 사용량은 **원문 글자 수**를 **이번 달 전부**(1,000행 상한 없이) 센다. 예전엔 1,000행에서 잘리고 번역문 길이를 셌다.
 * - 저장된 번역은 원문이 바뀌면(해시가 다르면) 보여 주지 않는다.
 */
const state = vi.hoisted(() => ({ db: null as unknown }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/service", () => ({ getSupabaseServiceClient: () => state.db }));
const quota = vi.hoisted(() => ({ schedule: vi.fn() }));
vi.mock("@/lib/notifications/sources/integrations", () => ({ scheduleTranslationQuotaNotification: quota.schedule }));

import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";
import {
  createTranslationBudget,
  getStoredTranslations,
  getStoredTranslationsForReviews,
  translateReviewPart,
} from "@/lib/review-translate";

const ORG = "00000000-0000-4000-8000-000000000900";
const REVIEW = "00000000-0000-4000-8000-000000000001";
const hash = (t: string) => createHash("sha256").update(t.trim()).digest("hex").slice(0, 32);
const thisMonth = new Date().toISOString();

const platformCapSettings = { organization_id: ORG, translation_monthly_char_cap: 450_000 };

function reviewRow(text = "hello world") {
  return { id: REVIEW, organization_id: ORG, review_text: text, headline: null, positive_review_text: null, negative_review_text: null, private_feedback: null };
}

describe("월 사용량 — 원문 글자 수, 행 상한 없이", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "안녕", detected_source_language: "EN" }] }) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
    vi.unstubAllGlobals();
  });

  it("이번 달 1,200줄 × 원문 400자 = 480,000자면 새 번역을 멈춘다(번역문은 짧아도)", async () => {
    const used = Array.from({ length: 1200 }, (_, i) => ({
      id: `t${i}`,
      organization_id: ORG,
      external_review_id: `other-${i}`,
      source_part: "review",
      target_locale: "ko",
      translated_text: "짧음",
      source_char_count: 400,
      translated_at: thisMonth,
      source_text_hash: "x",
    }));
    state.db = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow()], review_translations: used } }).client;
    const out = await translateReviewPart({
      organizationId: ORG,
      externalReviewId: REVIEW,
      part: "review",
      targetLocale: "ko",
      sourceText: "hello world",
    });
    expect(out).toEqual({ status: "unavailable", reason: "budget_exhausted", limit: "platform" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("조각 여러 개를 동시에 번역해도 한 번 읽은 한도를 나눠 쓴다(같은 옛 합계로 모두 통과하지 않는다)", async () => {
    const used = [{ id: "t0", organization_id: ORG, external_review_id: "o", source_part: "review", target_locale: "ko", translated_text: "x", source_char_count: 449_985, translated_at: thisMonth, source_text_hash: "x" }];
    const db = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow()], review_translations: used, organization_settings: [platformCapSettings] } });
    state.db = db.client;
    const budget = createTranslationBudget({ organizationId: ORG });
    const parts = ["review", "positive", "negative"] as const;
    const out = await Promise.all(
      parts.map((part) =>
        translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part, targetLocale: "ko", sourceText: "ten chars!", budget }),
      ),
    );
    expect(out.filter((r) => r.status === "ok")).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("DeepL 이 실패하면 잡아 둔 한도를 돌려놓는다(다음 조각이 쓸 수 있다)", async () => {
    const used = [{ id: "t0", organization_id: ORG, external_review_id: "o", source_part: "review", target_locale: "ko", translated_text: "x", source_char_count: 449_985, translated_at: thisMonth, source_text_hash: "x" }];
    state.db = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow()], review_translations: used, organization_settings: [platformCapSettings] } }).client;
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => ({}) });
    const budget = createTranslationBudget({ organizationId: ORG });
    const first = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "ten chars!", budget });
    const second = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "positive", targetLocale: "ko", sourceText: "ten chars!", budget });
    expect(first).toEqual({ status: "unavailable", reason: "failed" });
    expect(second.status).toBe("ok");
  });

  it("새 번역을 저장할 때 원문 글자 수를 같이 남긴다", async () => {
    const fake = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow()], review_translations: [] } });
    state.db = fake.client;
    await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello world" });
    expect(fake.tables.review_translations[0].source_char_count).toBe("hello world".length);
  });
});

describe("저장된 번역 — 원문이 바뀌면 숨긴다", () => {
  it("해시가 같으면 보여 주고, 다르면 뺀다", async () => {
    state.db = createComplaintsFakeDb({
      tables: {
        external_reviews: [reviewRow("new text"), { ...reviewRow("x"), id: "r2", review_text: "same" }],
        review_translations: [
          { organization_id: ORG, external_review_id: REVIEW, source_part: "review", target_locale: "ko", translated_text: "옛 번역", source_text_hash: hash("old text") },
          { organization_id: ORG, external_review_id: "r2", source_part: "review", target_locale: "ko", translated_text: "맞는 번역", source_text_hash: hash("same") },
        ],
      },
    }).client;
    expect(await getStoredTranslations({ organizationId: ORG, externalReviewId: REVIEW, targetLocale: "ko" })).toEqual({});
    const many = await getStoredTranslationsForReviews({ organizationId: ORG, externalReviewIds: [REVIEW, "r2"], targetLocale: "ko" });
    expect(many.get(REVIEW)).toBeUndefined();
    expect(many.get("r2")).toEqual({ review: "맞는 번역" });
  });

  it("다른 조직의 리뷰 · 번역은 읽지 않는다 (PMS 0-F)", async () => {
    const OTHER = "00000000-0000-4000-8000-000000000901";
    state.db = createComplaintsFakeDb({
      tables: {
        external_reviews: [{ ...reviewRow("same"), organization_id: OTHER }],
        review_translations: [
          { organization_id: OTHER, external_review_id: REVIEW, source_part: "review", target_locale: "ko", translated_text: "남의 번역", source_text_hash: hash("same") },
        ],
      },
    }).client;
    expect(await getStoredTranslations({ organizationId: ORG, externalReviewId: REVIEW, targetLocale: "ko", sources: { review: "same" } })).toEqual({});
    expect(await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "same" })).toEqual({
      status: "unavailable",
      reason: "failed",
    });
  });

  it("상세 화면이 원문을 넘기면 원문을 다시 읽지 않는다", async () => {
    state.db = createComplaintsFakeDb({
      tables: {
        external_reviews: [reviewRow("same")],
        review_translations: [
          { organization_id: ORG, external_review_id: REVIEW, source_part: "review", target_locale: "ko", translated_text: "맞는 번역", source_text_hash: hash("same") },
        ],
      },
      failSelect: (table) => (table === "external_reviews" ? { code: "XX000", message: "should not read" } : null),
    }).client;
    expect(
      await getStoredTranslations({ organizationId: ORG, externalReviewId: REVIEW, targetLocale: "ko", sources: { review: "same" } }),
    ).toEqual({ review: "맞는 번역" });
  });
});

describe("마이그레이션 전(source_char_count 칸 없음)에도 번역이 멈추지 않는다", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "안녕" }] }) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
    vi.unstubAllGlobals();
  });

  it("사용량은 번역문 길이로 대신 세고, 저장은 칸을 빼고 다시 한다", async () => {
    const missing = { code: "42703", message: "column review_translations.source_char_count does not exist" };
    const fake = createComplaintsFakeDb({
      tables: { external_reviews: [reviewRow()], review_translations: [] },
      failSelect: (table, cols) => (table === "review_translations" && cols.includes("source_char_count") ? missing : null),
      failWrite: (table, op, payload) =>
        table === "review_translations" && op === "upsert" && JSON.stringify(payload).includes("source_char_count")
          ? { code: "PGRST204", message: "Could not find the 'source_char_count' column" }
          : null,
    });
    state.db = fake.client;
    const out = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello world" });
    expect(out.status).toBe("ok");
    expect(fake.tables.review_translations).toHaveLength(1);
    expect(fake.tables.review_translations[0].source_char_count).toBeUndefined();
  });
});

describe("원문 글자 수는 코드포인트로(DB char_length 와 같게)", () => {
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "x" }] }) }));
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
    vi.unstubAllGlobals();
  });
  it("이모지 2개 + 글자 1개 = 3", async () => {
    const fake = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow("😀😀a")], review_translations: [] } });
    state.db = fake.client;
    await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "😀😀a" });
    expect(fake.tables.review_translations[0].source_char_count).toBe(3);
  });
});

describe("손님 메시지 번역 사용량(translation_usage) 합치기 — 2026-11-13", () => {
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "안녕", detected_source_language: "EN" }] }) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
    vi.unstubAllGlobals();
  });

  function withRpc(rpc: (name: string) => Promise<{ data: unknown; error: unknown }>) {
    const fake = createComplaintsFakeDb({ tables: { external_reviews: [reviewRow()], review_translations: [] } });
    const rpcCalls: string[] = [];
    state.db = new Proxy(fake.client as object, {
      get(target, key) {
        if (key === "rpc") return (name: string) => (rpcCalls.push(name), rpc(name));
        return (target as Record<string | symbol, unknown>)[key];
      },
    });
    return rpcCalls;
  }

  it("합계는 DB 함수 한 번으로 더해서 리뷰 번역 한도에 들어간다", async () => {
    const calls = withRpc(async () => ({ data: 449_995, error: null }));
    const out = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello world" });
    expect(out).toEqual({ status: "unavailable", reason: "budget_exhausted", limit: "platform" });
    // 설정 행이 없는 회사 = 새 회사 몫(2026-12-07) → 회사 합도 읽는다.
    expect(calls).toEqual(["translation_usage_since", "translation_usage_since_org"]);
  });

  it("함수를 못 읽으면 리뷰 번역은 예전처럼 리뷰 글자만으로 세고(멈추지 않음), 손님 메시지(strict)는 멈춘다", async () => {
    withRpc(async () => ({ data: null, error: { code: "PGRST202", message: "missing" } }));
    const out = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello world" });
    expect(out.status).toBe("ok");
    withRpc(async () => ({ data: null, error: { code: "57014", message: "timeout" } }));
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(10)).toBe(null);
    expect(await createTranslationBudget({ strict: true, organizationId: ORG }).reserve(10)).toBe("platform");
  });
});

describe("번역 한도 두 겹 — 회사 한도(organization_settings) · PMS 0-A-1 ③", () => {
  const OTHER = "00000000-0000-4000-8000-000000000901";
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
  });

  const rpcArgs: Array<{ name: string; args: Record<string, unknown> }> = [];
  function withDb(settings: Record<string, unknown>[], rpc: Record<string, number>, rows: Record<string, unknown>[] = []) {
    const fake = createComplaintsFakeDb({
      tables: { external_reviews: [reviewRow()], review_translations: rows, organization_settings: settings },
    });
    const calls: string[] = [];
    rpcArgs.length = 0;
    state.db = new Proxy(fake.client as object, {
      get(target, key) {
        if (key === "rpc")
          return async (name: string, args: Record<string, unknown>) => (
            calls.push(name),
            rpcArgs.push({ name, args }),
            { data: rpc[`${name}:${String(args.p_organization_id)}`] ?? rpc[name] ?? 0, error: null }
          );
        return (target as Record<string | symbol, unknown>)[key];
      },
    });
    return calls;
  }

  it("회사 한도가 플랫폼과 같아도(기존 회사 450,000) 회사 합을 읽는다 — 회사 한도는 늘 먼저(2026-12-07 감사)", async () => {
    const calls = withDb([{ organization_id: ORG, translation_monthly_char_cap: 450_000 }], { translation_usage_since: 100 });
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(10)).toBe(null);
    expect(calls).toEqual(["translation_usage_since", "translation_usage_since_org"]);
  });

  it("한도에 막히면 번역 한도 알림을 한 번 넣는다(24a integration.translation_quota) — 안 막히면 넣지 않는다", async () => {
    quota.schedule.mockClear();
    withDb([{ organization_id: ORG, translation_monthly_char_cap: null }], { translation_usage_since: 100_000, translation_usage_since_org: 100_000 });
    const budget = createTranslationBudget({ organizationId: ORG });
    expect(await budget.reserve(1)).toBe("organization");
    expect(await budget.reserve(1)).toBe("organization");
    expect(quota.schedule).toHaveBeenCalledTimes(1);
    expect(quota.schedule).toHaveBeenCalledWith(ORG, "organization");
    quota.schedule.mockClear();
    withDb([platformCapSettings], { translation_usage_since: 0, translation_usage_since_org: 0 });
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(10)).toBe(null);
    expect(quota.schedule).not.toHaveBeenCalled();
  });

  it("설정 행은 있는데 칸이 비면 새 회사 몫(10만 자)으로 막는다", async () => {
    withDb([{ organization_id: ORG, translation_monthly_char_cap: null }], { translation_usage_since: 100_000, translation_usage_since_org: 100_000 });
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(1)).toBe("organization");
  });

  it("한도를 넘은 회사만 막고, 같은 달 한도 안의 다른 회사는 번역한다", async () => {
    const settings = [
      { organization_id: ORG, translation_monthly_char_cap: 1_000 },
      { organization_id: OTHER, translation_monthly_char_cap: 1_000 },
    ];
    const rpc = {
      translation_usage_since: 1_500,
      [`translation_usage_since_org:${ORG}`]: 1_000,
      [`translation_usage_since_org:${OTHER}`]: 500,
    };
    withDb(settings, rpc);
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(1)).toBe("organization");
    withDb(settings, rpc);
    expect(await createTranslationBudget({ organizationId: OTHER }).reserve(1)).toBe(null);
  });

  it("공용 바닥(45만 자)에 닿으면 회사 한도가 남아도 모두 멈춘다", async () => {
    withDb([{ organization_id: ORG, translation_monthly_char_cap: 100_000 }], { translation_usage_since: 450_000, translation_usage_since_org: 0 });
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(1)).toBe("platform");
  });

  it("한 한도를 같이 쓰는 조각이 동시에 판정돼도 막힌 조각은 제 한도를 싣는다", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "안녕", detected_source_language: "EN" }] }) }));
    withDb([{ organization_id: ORG, translation_monthly_char_cap: 1_000 }], { translation_usage_since: 0, translation_usage_since_org: 990 });
    const budget = createTranslationBudget({ organizationId: ORG });
    const [long, short] = await Promise.all([
      translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "twenty characters!!!", budget }),
      translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "positive", targetLocale: "ko", sourceText: "five!", budget }),
    ]);
    expect(long).toEqual({ status: "unavailable", reason: "budget_exhausted", limit: "organization" });
    expect(short.status).toBe("ok");
    vi.unstubAllGlobals();
  });

  it("막힌 결과에 어느 한도인지 싣는다", async () => {
    vi.stubGlobal("fetch", vi.fn());
    withDb([{ organization_id: ORG, translation_monthly_char_cap: 1_000 }], { translation_usage_since: 0, translation_usage_since_org: 1_000 });
    const org = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello" });
    expect(org).toEqual({ status: "unavailable", reason: "budget_exhausted", limit: "organization" });
    withDb([{ organization_id: ORG, translation_monthly_char_cap: 1_000 }], { translation_usage_since: 450_000, translation_usage_since_org: 0 });
    const platform = await translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello" });
    expect(platform).toEqual({ status: "unavailable", reason: "budget_exhausted", limit: "platform" });
    vi.unstubAllGlobals();
  });

  it("설정 행이 없는 새 회사는 회사 몫(10만 자)으로 막는다 — 공용 한도가 남아 있어도(2026-12-07)", async () => {
    const calls = withDb([], { translation_usage_since: 120_000, translation_usage_since_org: 99_990 });
    const budget = createTranslationBudget({ organizationId: ORG });
    expect(await budget.reserve(10)).toBe(null); // 99,990 + 10 = 100,000
    expect(await budget.reserve(1)).toBe("organization");
    expect(calls).toContain("translation_usage_since_org");
  });

  it("회사 한도가 낮으면 그 회사 합(리뷰 + 손님 메시지)으로 막는다 — 다른 회사 리뷰는 안 센다", async () => {
    const row = (org: string, n: number) => ({
      id: `r-${org}`,
      organization_id: org,
      external_review_id: "x",
      source_part: "review",
      target_locale: "ko",
      translated_text: "x",
      source_char_count: n,
      translated_at: thisMonth,
      source_text_hash: "x",
    });
    const settings = [{ organization_id: ORG, translation_monthly_char_cap: 1_000 }];
    const calls = withDb(settings, { translation_usage_since: 0, translation_usage_since_org: 500 }, [row(ORG, 400), row(OTHER, 90_000)]);
    const budget = createTranslationBudget({ organizationId: ORG });
    expect(await budget.reserve(100)).toBe(null); // 400 + 500 + 100 = 1,000
    expect(await budget.reserve(1)).toBe("organization");
    expect(calls).toContain("translation_usage_since_org");
  });

  it("달 시작 = 도쿄 1일 0시 — 플랫폼 합 · 회사 합 모두(UTC 1일 0시 아님, L5)", async () => {
    vi.useFakeTimers();
    // 2026-11-30T16:00Z = 도쿄 12월 1일 01:00 → 12월 달. UTC 로 자르면 11월이 된다.
    vi.setSystemTime(new Date("2026-11-30T16:00:00.000Z"));
    try {
      withDb([{ organization_id: ORG, translation_monthly_char_cap: 1_000 }], { translation_usage_since: 0, translation_usage_since_org: 0 });
      await createTranslationBudget({ organizationId: ORG }).reserve(1);
      const sinces = rpcArgs.map((call) => call.args.p_since);
      expect(rpcArgs.map((call) => call.name).sort()).toEqual(["translation_usage_since", "translation_usage_since_org"]);
      expect(new Set(sinces)).toEqual(new Set(["2026-12-01T00:00:00+09:00"]));
    } finally {
      vi.useRealTimers();
    }
  });

  it("회사 한도는 45만 자를 넘지 못한다", async () => {
    withDb([{ organization_id: ORG, translation_monthly_char_cap: 9_000_000 }], { translation_usage_since: 449_995 });
    expect(await createTranslationBudget({ organizationId: ORG }).reserve(10)).toBe("platform");
  });
});

describe("해외 처리 동의를 거둔 회사는 DeepL 로 보내지 않는다 (51a §12-4 · 2026-12-17)", () => {
  const OTHER = "00000000-0000-4000-8000-000000000901";
  const fetchMock = vi.fn();
  beforeEach(() => {
    process.env.DEEPL_API_KEY = "k:fx";
    quota.schedule.mockReset();
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ translations: [{ text: "안녕", detected_source_language: "EN" }] }) });
    vi.stubGlobal("fetch", fetchMock);
  });
  afterEach(() => {
    delete process.env.DEEPL_API_KEY;
    vi.unstubAllGlobals();
  });

  const consent = (id: string, organizationId: string, signedAt: string, revokedAt: string | null) => ({
    id,
    organization_id: organizationId,
    kind: "overseas_processing",
    text_version: AI_CONSENT_VERSIONS.overseas_processing,
    signed_at: signedAt,
    signed_by: "u1",
    revoked_at: revokedAt,
    revoked_by: revokedAt ? "u1" : null,
  });
  const withdrawn = (organizationId = ORG) => consent("c1", organizationId, "2026-12-01T00:00:00Z", "2026-12-10T00:00:00Z");

  function setup(tables: Record<string, Record<string, unknown>[]>, failSelect?: (table: string) => { code: string; message: string } | null) {
    state.db = createComplaintsFakeDb({
      tables: { external_reviews: [reviewRow()], review_translations: [], ai_consents: [], ...tables },
      ...(failSelect ? { failSelect } : {}),
    }).client;
  }
  const translate = () =>
    translateReviewPart({ organizationId: ORG, externalReviewId: REVIEW, part: "review", targetLocale: "ko", sourceText: "hello world" });

  it("거두면 부르지 않고 이유를 돌려준다", async () => {
    setup({ ai_consents: [withdrawn()] });
    expect(await translate()).toEqual({ status: "unavailable", reason: "consent_required" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("한도까지 다 썼어도 이유는 동의 — 번역 한도 알림도 넣지 않는다", async () => {
    setup({ ai_consents: [withdrawn()], organization_settings: [{ organization_id: ORG, translation_monthly_char_cap: 0 }] });
    expect(await translate()).toEqual({ status: "unavailable", reason: "consent_required" });
    expect(quota.schedule).not.toHaveBeenCalled();
  });

  it("거둬도 이미 저장된 번역은 그대로 보여 준다", async () => {
    setup({
      ai_consents: [withdrawn()],
      review_translations: [
        { id: "t1", organization_id: ORG, external_review_id: REVIEW, source_part: "review", target_locale: "ko", translated_text: "저장됨", source_locale: "EN", source_text_hash: hash("hello world"), translated_at: thisMonth },
      ],
    });
    expect(await translate()).toMatchObject({ status: "ok", text: "저장됨", cached: true });
  });

  it("동의 기록을 못 읽으면 보내지 않는다 — 거뒀다고 말하지도 않는다", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    setup({}, (table) => (table === "ai_consents" ? { code: "XX000", message: "down" } : null));
    expect(await translate()).toEqual({ status: "unavailable", reason: "failed" });
    expect(fetchMock).not.toHaveBeenCalled();
    error.mockRestore();
  });

  it.each([
    ["동의 기록이 없는 회사", { ai_consents: [] }],
    ["AI 만 멈춘 회사", { ai_org_settings: [{ organization_id: ORG, enabled: true, paused_at: "2026-12-10T00:00:00Z" }] }],
    ["다른 회사가 거둔 것", { ai_consents: [withdrawn(OTHER)] }],
    ["지난 대화 동의만 거둔 회사", { ai_consents: [{ ...withdrawn(), kind: "past_conversation_use" }] }],
    ["거뒀다가 다시 동의한 회사", { ai_consents: [withdrawn(), consent("c2", ORG, "2026-12-12T00:00:00Z", null)] }],
  ])("%s — 번역한다", async (_name, tables) => {
    setup(tables as Record<string, Record<string, unknown>[]>);
    expect(await translate()).toMatchObject({ status: "ok", text: "안녕" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
