import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createFakeSupabase } from "@/lib/__tests__/fake-supabase";
import type { MaskedText } from "@/lib/ai/mask";
import type { DocumentReader } from "@/lib/ai/providers/document-reader";
import type { SafeFetchResult } from "@/lib/ai/safe-fetch";
import { AI_CONSENT_VERSIONS } from "@/lib/ai/setup-types";

vi.mock("server-only", () => ({}));

const maskState = { fail: false };
vi.mock("@/lib/ai/access-codes-server", () => ({
  // 저장소(Vault)에 넣은 방 비밀번호 「7390」을 가린다고 흉내.
  maskStoredAccessCodes: vi.fn(async (_service: unknown, _org: string, texts: string[]) => {
    if (maskState.fail) throw new Error("vault down");
    return texts.map((text) => text.replaceAll("7390", "[출입 번호]"));
  }),
}));
const kbSecrets = { wifi: ["sunny2026"], entry: ["4821"] };
vi.mock("@/lib/ai/kb-server", () => ({
  loadKbSecrets: vi.fn(async () => ({ wifi: [...kbSecrets.wifi], entry: [...kbSecrets.entry] })),
}));

import {
  REFERENCE_BUCKET,
  ingestFile,
  loadDueReferenceRemasks,
  loadDueReferenceSweeps,
  maskFingerprint,
  meteredReader,
  recoverStaleReferences,
  referenceLimitKey,
  refreshLink,
  runDueReferenceSweeps,
  runDueReferenceRefreshes,
  runDueReferenceRemasks,
  runManualReference,
  searchReferences,
  sweepReferenceStorage,
  type ReferenceDeps,
} from "@/lib/ai/reference-server";

const ORG = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";
const FILE = "a1000000-0000-4000-8000-000000000001";
const LINK = "a2000000-0000-4000-8000-000000000002";
const LINK_2 = "a3000000-0000-4000-8000-000000000003";
const NOW = new Date("2026-12-16T01:00:00Z"); // 도쿄 10:00

type StoredObject = { bytes: Uint8Array; mimetype: string };

function makeStorage(objects: Map<string, StoredObject>) {
  const removed: string[] = [];
  const bucket = {
    download: async (path: string) => {
      const object = objects.get(path);
      return object ? { data: new Blob([new Uint8Array(object.bytes)]), error: null } : { data: null, error: { message: "not found" } };
    },
    remove: async (paths: string[]) => {
      for (const path of paths) {
        objects.delete(path);
        removed.push(path);
      }
      return { data: [], error: null };
    },
    list: async (prefix: string) => {
      const names = new Set<string>();
      const entries: Array<{ name: string; id: string | null; metadata: Record<string, unknown> | null }> = [];
      for (const [path, object] of objects) {
        if (!path.startsWith(`${prefix}/`)) continue;
        const rest = path.slice(prefix.length + 1);
        const [head, ...tail] = rest.split("/");
        if (names.has(head)) continue;
        names.add(head);
        entries.push(tail.length ? { name: head, id: null, metadata: null } : { name: head, id: path, metadata: { size: object.bytes.byteLength, mimetype: object.mimetype } });
      }
      return { data: entries, error: null };
    },
  };
  return { storage: { from: (name: string) => (name === REFERENCE_BUCKET ? bucket : null) }, removed };
}

const enc = new TextEncoder();
let fake: ReturnType<typeof createFakeSupabase>;
let objects: Map<string, StoredObject>;
let removed: string[];
let embedCalls: MaskedText[][];
let embedResult: "ok" | "null";
let fetchResult: SafeFetchResult;
let replaceFails: boolean;
let replaceError: Record<string, unknown> | null;
let budgetOk: boolean;
let usageRecorded: Array<{ org: string; cost: number; ok: boolean }>;
let reservations: Array<{ org: string; cost: number }>;

type FakeRow = Record<string, unknown>;

/** `ai_reference_replace_chunks` 흉내 — 그 회사 자료만, 대목 통째 바꾸기 + 자료 줄 성공 · 「내용 바뀜」. */
function fakeReplaceChunks(args: Record<string, unknown>, tables: Record<string, FakeRow[]>) {
  if (replaceFails) return { data: null, error: { code: "23505" } };
  if (replaceError) return { data: null, error: replaceError };
  const src = tables.knowledge_sources.find((row) => row.id === args.p_source_id && row.organization_id === args.p_organization_id);
  if (!src) return { data: null, error: { code: "P0002" } };
  if (src.kind === "link" && (args.p_pages !== undefined || args.p_bytes !== undefined)) return { data: null, error: { code: "23514" } };
  const changed = src.content_hash !== null && src.content_hash !== args.p_content_hash;
  tables.knowledge_source_chunks = tables.knowledge_source_chunks.filter((row) => row.source_id !== src.id);
  for (const chunk of args.p_chunks as FakeRow[]) {
    tables.knowledge_source_chunks.push({ id: `chunk-${tables.knowledge_source_chunks.length}-${String(chunk.ord)}`, organization_id: src.organization_id, source_id: src.id, ...chunk });
  }
  Object.assign(src, {
    status: "active",
    fail_since: null,
    last_error_key: null,
    last_ok_at: args.p_now,
    last_tried_at: args.p_now,
    content_hash: args.p_content_hash,
    pages: args.p_pages ?? src.pages,
    content_changed_at: changed ? args.p_now : (src.content_changed_at ?? null),
    mask_fingerprint: args.p_mask_fingerprint ?? src.mask_fingerprint ?? null,
    remask_requested_at:
      args.p_remask_requested_at && src.remask_requested_at && String(src.remask_requested_at) <= String(args.p_remask_requested_at) ? null : (src.remask_requested_at ?? null),
  });
  return { data: [{ chunk_count: (args.p_chunks as unknown[]).length, content_changed: changed }], error: null };
}

/** `ai_reference_finish_remask` 흉내 — 지문 저장 · 읽기 전에 본 요청까지만 비움. */
function fakeFinishRemask(args: Record<string, unknown>, tables: Record<string, FakeRow[]>) {
  const src = tables.knowledge_sources.find((row) => row.id === args.p_source_id && row.organization_id === args.p_organization_id);
  if (!src) return { data: null, error: { code: "P0002" } };
  src.mask_fingerprint = args.p_mask_fingerprint;
  if (src.remask_requested_at && String(src.remask_requested_at) <= String(args.p_remask_requested_at)) src.remask_requested_at = null;
  return { data: src.remask_requested_at === null, error: null };
}

function source(overrides: Record<string, unknown>) {
  return {
    organization_id: ORG,
    title: "안내",
    url: null,
    storage_path: null,
    mime: null,
    pages: null,
    bytes: null,
    scope: "org",
    building_id: null,
    room_id: null,
    refresh_mode: "manual",
    status: "processing",
    last_ok_at: null,
    last_tried_at: null,
    fail_since: null,
    last_error_key: null,
    content_hash: null,
    content_changed_at: null,
    created_at: "2026-12-15T00:00:00Z",
    updated_at: "2026-12-15T00:00:00Z",
    ...overrides,
  };
}

function deps(overrides: Partial<ReferenceDeps> = {}): ReferenceDeps {
  return {
    service: fake.client as unknown as ReferenceDeps["service"],
    now: () => NOW,
    reader: (async () => {
      throw new Error("reader not expected");
    }) as DocumentReader,
    fetchUrl: async () => fetchResult,
    embed: async (texts) => {
      embedCalls.push([...texts]);
      return embedResult === "ok" ? texts.map((_, i) => [i + 0.5, 0.25]) : null;
    },
    budget: {
      allows: async () => budgetOk,
      reserve: async (org, estimate) => {
        reservations.push({ org, cost: estimate.costMicroUsd });
        return `res-${reservations.length}`;
      },
      settle: async (org, _id, usage, ok) => {
        usageRecorded.push({ org, cost: usage.costMicroUsd, ok });
      },
    },
    ...overrides,
  };
}

afterEach(() => vi.unstubAllEnvs());

beforeEach(() => {
  // 지문 HMAC 키를 파생하는 서버 전용 비밀 — 시험 값(실제 키 아님).
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-service-role-key");
  maskState.fail = false;
  kbSecrets.wifi = ["sunny2026"];
  kbSecrets.entry = ["4821"];
  replaceFails = false;
  replaceError = null;
  budgetOk = true;
  usageRecorded = [];
  reservations = [];
  embedCalls = [];
  embedResult = "ok";
  objects = new Map();
  fake = createFakeSupabase(
    {
      organizations: [
        { id: ORG, timezone: "Asia/Tokyo" },
        { id: ORG_B, timezone: "Asia/Tokyo" },
      ],
      ai_org_settings: [{ organization_id: ORG, enabled: true, paused_at: null }],
      ai_consents: [{ id: "consent-1", organization_id: ORG, kind: "overseas_processing", text_version: AI_CONSENT_VERSIONS.overseas_processing, signed_at: "2026-12-01T00:00:00Z", signed_by: "u1", revoked_at: null }],
      knowledge_sources: [
        source({ id: FILE, kind: "file", storage_path: `${ORG}/${FILE}/guide.txt`, mime: "text/plain", bytes: 100 }),
        source({ id: LINK, kind: "link", url: "https://example.com/guide", refresh_mode: "daily" }),
        source({ id: LINK_2, organization_id: ORG_B, kind: "link", url: "https://example.com/b", refresh_mode: "daily" }),
      ],
      knowledge_source_chunks: [],
      access_codes: [{ id: "ac-1", organization_id: ORG, vault_secret_id: "v-1", updated_at: "2026-12-01T00:00:00Z" }],
      ai_import_jobs: [],
      ai_import_job_items: [],
    },
    {
      ai_reference_replace_chunks: fakeReplaceChunks,
      ai_reference_finish_remask: fakeFinishRemask,
      ai_reference_remask_due_organizations: (args: Record<string, unknown>, tables: Record<string, FakeRow[]>) => ({
        data: [...new Set(tables.knowledge_sources.filter((row) => row.remask_requested_at).map((row) => row.organization_id))]
          .slice(0, Number(args.p_limit ?? 5))
          .map((organization_id) => ({ organization_id })),
        error: null,
      }),
      ai_reference_search: () => ({
        data: [
          { chunk_id: "c1", source_id: FILE, title: "안내", kind: "file", scope: "org", body: "체크인 15시", page: 1, content_hash: "h", similarity: 0.82 },
        ],
        error: null,
      }),
    },
  );
  const storage = makeStorage(objects);
  removed = storage.removed;
  Object.assign(fake.client, { storage: storage.storage });
  objects.set(`${ORG}/${FILE}/guide.txt`, {
    bytes: enc.encode("체크인은 15시부터입니다.\n\n와이파이 비밀번호는 sunny2026 입니다.\n\n101호 번호 7390"),
    mimetype: "text/plain",
  });
  fetchResult = { ok: true, url: "https://example.com/guide", contentType: "text/html", charset: "utf-8", bytes: enc.encode("<html><body><h1>주차</h1><p>주차장은 없습니다.</p></body></html>") };
});

const chunksOf = (id: string) => fake.tables.knowledge_source_chunks.filter((row) => row.source_id === id);
const sourceRow = (id: string) => fake.tables.knowledge_sources.find((row) => row.id === id)!;

describe("파일 읽기", () => {
  it("꺼내기 → 저장 전 가리기(Vault · 건물 칸 값) → 대목 · 임베딩 · active", async () => {
    const result = await ingestFile(deps(), ORG, FILE);
    expect(result).toMatchObject({ ok: true, changed: true, pages: 1 });
    const chunks = chunksOf(FILE);
    expect(chunks.length).toBe(1);
    const body = String(chunks[0].body);
    expect(body).toContain("체크인은 15시부터");
    expect(body).not.toContain("sunny2026");
    expect(body).not.toContain("7390");
    expect(chunks[0]).toMatchObject({ organization_id: ORG, embedding: "[0.5,0.25]", page: null });
    expect(String(chunks[0].content_hash)).toMatch(/^[0-9a-f]{64}$/);
    // 임베딩에 들어간 글도 가린 글.
    expect(embedCalls.flat().some((text) => text.text.includes("sunny2026"))).toBe(false);
    expect(sourceRow(FILE)).toMatchObject({ status: "active", pages: 1, fail_since: null, last_error_key: null });
    expect(String(sourceRow(FILE).content_hash)).toMatch(/^[0-9a-f]{64}$/);
  });

  it("Vault 가리기가 안 되면 아무것도 저장하지 않고 mask_unavailable", async () => {
    maskState.fail = true;
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "mask_unavailable" });
    expect(chunksOf(FILE)).toEqual([]);
    expect(embedCalls).toEqual([]);
    expect(sourceRow(FILE)).toMatchObject({ status: "failed", last_error_key: "mask_unavailable" });
  });

  it("임베딩이 안 되면 embed_unavailable · 대목 없음", async () => {
    embedResult = "null";
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "embed_unavailable" });
    expect(chunksOf(FILE)).toEqual([]);
  });

  it("저장소 내용이 밝힌 형식과 다르면 type_mismatch", async () => {
    objects.set(`${ORG}/${FILE}/guide.txt`, { bytes: new Uint8Array([0x41, 0, 0x42]), mimetype: "text/plain" });
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "type_mismatch" });
  });

  it("다른 회사 id 로는 못 읽는다", async () => {
    expect(await ingestFile(deps(), ORG_B, FILE)).toEqual({ ok: false, errorKey: "not_found" });
  });

  it("2분 안에 같은 자료를 또 읽으려 하면 busy", async () => {
    await ingestFile(deps(), ORG, FILE);
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "busy" });
  });
});

describe("Claude 읽기 비용 · 회사 한도", () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
  const reader: DocumentReader = vi.fn(async () => ({ ok: true as const, pages: ["체크아웃은 11시"], model: "claude", inputTokens: 1200, outputTokens: 40, costMicroUsd: 4321 }));

  beforeEach(() => {
    vi.mocked(reader).mockClear();
    objects.set(`${ORG}/${FILE}/guide.png`, { bytes: PNG, mimetype: "image/png" });
    Object.assign(sourceRow(FILE), { storage_path: `${ORG}/${FILE}/guide.png`, mime: "image/png" });
  });

  it("한도 안 — Claude 로 읽고 쓴 비용을 그 회사 줄로 기록", async () => {
    expect(await ingestFile(deps({ reader }), ORG, FILE)).toMatchObject({ ok: true, readerCostMicroUsd: 4321 });
    expect(reader).toHaveBeenCalledTimes(1);
    expect(usageRecorded).toEqual([{ org: ORG, cost: 4321, ok: true }]);
  });

  it("한도에 닿았으면 Claude 를 부르지 않고 budget_exhausted · 옛 내용 유지", async () => {
    budgetOk = false;
    expect(await ingestFile(deps({ reader }), ORG, FILE)).toEqual({ ok: false, errorKey: "budget_exhausted" });
    expect(reader).not.toHaveBeenCalled();
    expect(usageRecorded).toEqual([]);
    expect(sourceRow(FILE)).toMatchObject({ last_error_key: "budget_exhausted" });
  });

  it("읽기가 실패해도 쓴 비용은 기록(ok false)", async () => {
    const failing: DocumentReader = async () => ({ ok: false, error: "reader_failed", model: "claude", inputTokens: 900, outputTokens: 0, costMicroUsd: 2700 });
    expect(await ingestFile(deps({ reader: failing }), ORG, FILE)).toEqual({ ok: false, errorKey: "reader_failed" });
    expect(usageRecorded).toEqual([{ org: ORG, cost: 2700, ok: false }]);
  });

  it("첫 읽기가 실패하면 예약한 쪽을 되돌린다(회사 쪽 한도를 차지하지 않게)", async () => {
    budgetOk = false;
    await ingestFile(deps({ reader }), ORG, FILE);
    expect(sourceRow(FILE).pages).toBeNull();
    budgetOk = true;
    sourceRow(FILE).last_tried_at = "2026-12-15T00:00:00Z";
    const failing: DocumentReader = async () => ({ ok: false, error: "reader_failed", model: "claude", inputTokens: 1, outputTokens: 0, costMicroUsd: 1 });
    await ingestFile(deps({ reader: failing }), ORG, FILE);
    expect(sourceRow(FILE).pages).toBeNull();
    sourceRow(FILE).last_tried_at = "2026-12-15T00:00:00Z";
    embedResult = "null";
    expect(await ingestFile(deps({ reader }), ORG, FILE)).toEqual({ ok: false, errorKey: "embed_unavailable" });
    expect(sourceRow(FILE).pages).toBeNull();
  });

  it("다시 읽기 실패면 이전 성공 쪽 수를 지킨다", async () => {
    Object.assign(sourceRow(FILE), { pages: 3 });
    budgetOk = false;
    await ingestFile(deps({ reader }), ORG, FILE);
    expect(sourceRow(FILE).pages).toBe(3);
  });

  it("예약 줄(예상 비용) → 정산(실제 값으로 같은 줄 고침) · ai_runs kind kb_extract · 그 회사", async () => {
    const { reserveReaderUsage, settleReaderUsage, estimateReaderUsage } = await import("@/lib/ai/reference-server");
    const service = fake.client as unknown as ReferenceDeps["service"];
    fake.tables.ai_runs = [];
    const estimate = estimateReaderUsage({ kind: "pdf", bytes: new Uint8Array(1), pages: 10 } as never);
    expect(estimate.costMicroUsd).toBeGreaterThan(0);
    const id = await reserveReaderUsage(service, ORG, estimate);
    expect(id).toBeTruthy();
    expect(fake.tables.ai_runs[0]).toMatchObject({ organization_id: ORG, kind: "kb_extract", product: "guest_message", cost_micro_usd: estimate.costMicroUsd });
    await settleReaderUsage(service, ORG, id, { model: "claude", inputTokens: 10, outputTokens: 2, costMicroUsd: 55 }, true);
    expect(fake.tables.ai_runs).toHaveLength(1);
    expect(fake.tables.ai_runs[0]).toMatchObject({ cost_micro_usd: 55, input_tokens: 10 });
    // 예약이 없을 때 비용 0 이면 줄을 만들지 않는다.
    await settleReaderUsage(service, ORG, null, { model: "claude", inputTokens: 0, outputTokens: 0, costMicroUsd: 0 }, true);
    expect(fake.tables.ai_runs).toHaveLength(1);
    expect(fake.tables.ai_runs[0].eval_set_id ?? null).toBeNull();
  });

  it("읽기 전에 예약 — 예약 뒤 읽기가 던져도 정산(비용 0 · 실패)", async () => {
    const throwing: DocumentReader = async () => {
      throw new Error("boom");
    };
    expect(await ingestFile(deps({ reader: throwing }), ORG, FILE)).toEqual({ ok: false, errorKey: "failed" });
    expect(reservations).toHaveLength(1);
    expect(usageRecorded).toEqual([{ org: ORG, cost: 0, ok: false }]);
  });
});

describe("링크 읽기", () => {
  it("첫 읽기 성공 → active, 같은 내용이면 다시 임베딩하지 않는다", async () => {
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: true });
    expect(chunksOf(LINK).map((row) => row.body)).toEqual(["주차\n\n주차장은 없습니다."]);
    const calls = embedCalls.length;
    sourceRow(LINK).last_tried_at = "2026-12-15T00:00:00Z";
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: false });
    expect(embedCalls.length).toBe(calls);
  });

  it("내용이 바뀌면 RPC 한 번으로 대목을 통째로 바꾸고 「내용 바뀜」 시각이 찍힌다(처음 읽기는 null)", async () => {
    await refreshLink(deps(), ORG, LINK);
    expect(sourceRow(LINK).content_changed_at).toBeNull();
    sourceRow(LINK).last_tried_at = "2026-12-15T00:00:00Z";
    fetchResult = { ...fetchResult, ok: true, bytes: enc.encode("<p>주차장이 생겼습니다.</p>") } as SafeFetchResult;
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: true });
    expect(chunksOf(LINK).map((row) => row.body)).toEqual(["주차장이 생겼습니다."]);
    expect(sourceRow(LINK).content_changed_at).toBe(NOW.toISOString());
    const calls = fake.rpcCalls.filter((call) => call.name === "ai_reference_replace_chunks");
    expect(calls).toHaveLength(2);
    // 링크는 쪽 · 바이트를 넘기지 않는다(자료 줄 check).
    expect(calls[1].args).toMatchObject({ p_organization_id: ORG, p_source_id: LINK, p_pages: undefined });
    expect(fake.writes.some((write) => write.table === "knowledge_source_chunks")).toBe(false);
  });

  it("대목 바꾸기 RPC 가 실패하면 옛 대목 그대로 · 자료 줄만 write_failed 경고", async () => {
    await refreshLink(deps(), ORG, LINK);
    sourceRow(LINK).last_tried_at = "2026-12-15T00:00:00Z";
    fetchResult = { ...fetchResult, ok: true, bytes: enc.encode("<p>주차장이 생겼습니다.</p>") } as SafeFetchResult;
    replaceFails = true;
    expect(await refreshLink(deps(), ORG, LINK)).toEqual({ ok: false, errorKey: "write_failed" });
    expect(chunksOf(LINK).map((row) => row.body)).toEqual(["주차\n\n주차장은 없습니다."]);
    expect(sourceRow(LINK)).toMatchObject({ status: "warning", last_error_key: "write_failed" });
  });

  it("파일은 쪽 수를 RPC 로 넘긴다", async () => {
    await ingestFile(deps(), ORG, FILE);
    const call = fake.rpcCalls.find((entry) => entry.name === "ai_reference_replace_chunks");
    expect(call?.args).toMatchObject({ p_source_id: FILE, p_pages: 1 });
  });

  it("실패해도 마지막 내용은 남기고 warning + fail_since", async () => {
    await refreshLink(deps(), ORG, LINK);
    sourceRow(LINK).last_tried_at = "2026-12-15T00:00:00Z";
    fetchResult = { ok: false, error: "http_error", status: 503 } as SafeFetchResult;
    const result = await refreshLink(deps(), ORG, LINK);
    expect(result).toMatchObject({ ok: false });
    expect(chunksOf(LINK).length).toBe(1);
    expect(sourceRow(LINK)).toMatchObject({ status: "warning", fail_since: NOW.toISOString() });
  });

  it("사람이 시작한 읽기는 실행 줄 + 항목 하나를 남긴다", async () => {
    await runManualReference(deps(), { organizationId: ORG, sourceId: LINK, kind: "link", actorUserId: "u1" });
    expect(fake.tables.ai_import_jobs).toHaveLength(1);
    expect(fake.tables.ai_import_jobs[0]).toMatchObject({ organization_id: ORG, kind: "link", trigger: "manual", run_date: "2026-12-16", status: "done", created_by: "u1" });
    expect(fake.tables.ai_import_job_items[0]).toMatchObject({ organization_id: ORG, source_kind: "reference_link", source_id: LINK, outcome: "imported" });
  });
});

describe("매일 다시 읽기(틱)", () => {
  it("06:00 뒤 회사 1곳 — 매일 링크만 읽고 reference_refresh 실행 기록", async () => {
    const out = await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, result: "done" }]);
    expect(chunksOf(LINK).length).toBe(1);
    expect(chunksOf(FILE).length).toBe(0);
    expect(chunksOf(LINK_2).length).toBe(0);
    const job = fake.tables.ai_import_jobs[0];
    expect(job).toMatchObject({ organization_id: ORG, kind: "reference_refresh", trigger: "daily", attempt: 1, status: "done", imported_count: 1 });
  });

  it("글이 그대로여도 설비 채우기를 부른다 — 지난 채우기가 실패 · 한도로 못 끝났을 수 있다(건너뛰기는 채우기 쪽이 정한다)", async () => {
    const fills: Array<{ sourceId: string; auto: boolean }> = [];
    const fillEquipment: NonNullable<ReferenceDeps["fillEquipment"]> = async (_org, sourceId, options) => {
      fills.push({ sourceId, auto: options?.auto === true });
      return { ok: true, skipped: true, filled: 0 };
    };
    await runManualReference(deps({ fillEquipment }), { organizationId: ORG, sourceId: LINK, kind: "link", actorUserId: "u1" });
    fills.length = 0;
    Object.assign(sourceRow(LINK), { last_tried_at: "2026-12-14T00:00:00.000Z", last_ok_at: "2026-12-14T00:00:00.000Z" });
    const out = await runDueReferenceRefreshes(deps({ fillEquipment }), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, result: "done" }]);
    expect(fake.tables.ai_import_job_items.at(-1)).toMatchObject({ source_id: LINK, reason_key: "unchanged" });
    expect(fills).toEqual([{ sourceId: LINK, auto: true }]);
  });

  it("시간이 모자라면 미룸(deferred) — 같은 날 다시 하도록 다시 할 만한 코드로 끝낸다", async () => {
    const out = await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 5_000);
    expect(out[0].result).toBe("deferred");
    expect(fake.tables.ai_import_job_items[0]).toMatchObject({ outcome: "deferred", reason_key: "deferred" });
    expect(chunksOf(LINK).length).toBe(0);
  });

  it("날짜가 다른(오래된) 대상 줄은 건너뛴다", async () => {
    const out = await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-15", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, result: "not_due" }]);
    expect(fake.tables.ai_import_jobs).toHaveLength(0);
  });

  const due = [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }];

  it.each([
    ["멈춤", () => Object.assign(fake.tables.ai_org_settings[0], { paused_at: NOW.toISOString() }), "ai_disabled"],
    ["끄기", () => Object.assign(fake.tables.ai_org_settings[0], { enabled: false }), "ai_disabled"],
    ["동의 거둠", () => Object.assign(fake.tables.ai_consents[0], { revoked_at: NOW.toISOString() }), "consent_required"],
  ])("도는 중 %s — 남은 링크를 읽지 않고 닫는다", async (_name, change, expected) => {
    fake.tables.knowledge_sources.push(source({ id: "a7000000-0000-4000-8000-000000000007", kind: "link", url: "https://example.com/second", refresh_mode: "daily" }));
    const base = deps();
    const fetched = vi.fn(base.fetchUrl);
    const out = await runDueReferenceRefreshes({ ...base, fetchUrl: async (url) => { const result = await fetched(url); change(); return result; } }, due, Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, result: expected }]);
    expect(fetched).toHaveBeenCalledTimes(1);
    expect(fake.tables.ai_import_jobs[0]).toMatchObject({ status: "cancelled", error_code: expected });
  });

  it("멈춘 회사는 시작하지 않고, 옛 판 동의는 하루 줄 하나로 30분마다 다시 본다", async () => {
    fake.tables.ai_org_settings[0].paused_at = NOW.toISOString();
    expect(await runDueReferenceRefreshes(deps(), due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "ai_disabled" }]);
    expect(fake.tables.ai_import_jobs).toHaveLength(0);
    fake.tables.ai_org_settings[0].paused_at = null;
    const version = fake.tables.ai_consents[0].text_version;
    fake.tables.ai_consents[0].text_version = "2000-01-01";
    for (const minutes of [0, 31, 62, 93]) {
      const now = () => new Date(NOW.getTime() + minutes * 60_000);
      expect(await runDueReferenceRefreshes({ ...deps(), now }, due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "consent_required" }]);
    }
    expect(fake.tables.ai_import_jobs).toEqual([expect.objectContaining({ kind: "reference_refresh", status: "cancelled", error_code: "consent_required", attempt: 1 })]);
    fake.tables.ai_consents[0].text_version = version;
    const later = () => new Date(NOW.getTime() + 130 * 60_000);
    expect(await runDueReferenceRefreshes({ ...deps(), now: later }, due, Date.now() + 60_000)).toEqual([{ organizationId: ORG, result: "done" }]);
  });

  it("도는 중 오류를 던져도 실행 줄을 닫고 읽은 링크를 남긴다 — 같은 날 다시 할 수 있다", async () => {
    const base = deps();
    const real = fake.client.from.bind(fake.client);
    let down = false;
    (fake.client as { from: unknown }).from = (table: string) => {
      if (down && table === "ai_consents") throw new Error("connection reset");
      return real(table as never);
    };
    const out = await runDueReferenceRefreshes({ ...base, embed: async (texts) => { down = true; return base.embed(texts); } }, due, Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, result: "failed" }]);
    expect(fake.tables.ai_import_jobs).toEqual([expect.objectContaining({ status: "failed", error_code: "start_failed", imported_count: 1, finished_at: NOW.toISOString() })]);
  });

  it("이미 돈 날은 다시 안 돈다", async () => {
    await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    const out = await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(out[0].result).toBe("already_ran");
  });
});

describe("저장소 치우기", () => {
  it("자료 줄이 없는 폴더 · 버려진 올리기만 지운다(회사 폴더 안)", async () => {
    const ORPHAN = "a9000000-0000-4000-8000-000000000009";
    const ABANDONED = "a8000000-0000-4000-8000-000000000008";
    objects.set(`${ORG}/${ORPHAN}/old.pdf`, { bytes: enc.encode("%PDF-"), mimetype: "application/pdf" });
    objects.set(`${ORG_B}/${ORPHAN}/other.pdf`, { bytes: enc.encode("%PDF-"), mimetype: "application/pdf" });
    fake.tables.knowledge_sources.push(
      source({ id: ABANDONED, kind: "file", storage_path: `${ORG}/${ABANDONED}/x.txt`, mime: "text/plain", created_at: "2026-12-14T00:00:00Z" }),
    );
    sourceRow(FILE).created_at = "2026-12-15T12:00:00Z";
    const count = await sweepReferenceStorage(fake.client as unknown as ReferenceDeps["service"], ORG, NOW);
    expect(count).toBe(2);
    expect(removed).toContain(`${ORG}/${ORPHAN}/old.pdf`);
    expect(removed).not.toContain(`${ORG_B}/${ORPHAN}/other.pdf`);
    expect(objects.has(`${ORG}/${FILE}/guide.txt`)).toBe(true);
    expect(fake.tables.knowledge_sources.some((row) => row.id === ABANDONED)).toBe(false);
    // 지금 올리는 중(24시간 안)인 파일은 그대로.
    expect(fake.tables.knowledge_sources.some((row) => row.id === FILE)).toBe(true);
  });
});

describe("검색", () => {
  it("질문을 query 로 임베딩해 pgvector 글자 꼴로 넘긴다", async () => {
    const embed = vi.fn(async () => [[0.1, -0.2]]);
    const hits = await searchReferences(
      fake.client as unknown as ReferenceDeps["service"],
      { organizationId: ORG, buildingId: null, roomId: null, query: { text: "체크인 몇 시?" } as unknown as MaskedText, now: NOW },
      embed,
    );
    expect(hits).toEqual([
      { chunkId: "c1", sourceId: FILE, title: "안내", kind: "file", scope: "org", body: "체크인 15시", page: 1, contentHash: "h", similarity: 0.82 },
    ]);
    expect(fake.rpcCalls[0]).toMatchObject({
      name: "ai_reference_search",
      args: { p_organization_id: ORG, p_query_embedding: "[0.1,-0.2]", p_now: NOW.toISOString() },
    });
  });

  it("임베딩을 못 쓰면 빈 목록(DB 안 부름)", async () => {
    const hits = await searchReferences(
      fake.client as unknown as ReferenceDeps["service"],
      { organizationId: ORG, buildingId: null, roomId: null, query: { text: "q" } as unknown as MaskedText },
      async () => null,
    );
    expect(hits).toEqual([]);
    expect(fake.rpcCalls).toEqual([]);
  });
});

describe("틱 판단 — 참고 자료 다시 읽기", () => {
  it("가격 작업 · 미뤄 둔 재조회 · 지식베이스 가져오기 다음 순서", async () => {
    const { decideBeds24Tick } = await import("@/lib/beds24/tick-plan");
    const base = { cooldownActive: false, pendingPriceJobs: false, deferredRefreshes: 0, kbImportsDue: 0 };
    expect(decideBeds24Tick({ ...base, referenceRefreshesDue: 1 })).toBe("reference_refresh");
    expect(decideBeds24Tick({ ...base, kbImportsDue: 1, referenceRefreshesDue: 1 })).toBe("kb_import");
    expect(decideBeds24Tick({ ...base, pendingPriceJobs: true, referenceRefreshesDue: 1 })).toBe("run_price_jobs");
    expect(decideBeds24Tick({ ...base, cooldownActive: true, referenceRefreshesDue: 1 })).toBe("cooldown");
    expect(decideBeds24Tick({ ...base, referenceRefreshesDue: 0 })).toBe("idle");
    // 정리는 맨 뒤 — 다시 읽기가 끝난 틱에만.
    expect(decideBeds24Tick({ ...base, referenceSweepsDue: 2 })).toBe("reference_sweep");
    expect(decideBeds24Tick({ ...base, referenceRefreshesDue: 1, referenceSweepsDue: 2 })).toBe("reference_refresh");
    expect(decideBeds24Tick({ ...base, cooldownActive: true, referenceSweepsDue: 2 })).toBe("cooldown");
  });
});

const LIMIT_ERROR = (message: string) => ({ code: "P0001", message, details: "ai_reference_limit" });

/** 한 표의 한 동작만 DB 오류로 — `when` 이 참인 값일 때만(예: pages 를 적는 update). */
function failOn(table: string, op: "update" | "insert" | "upsert", error: Record<string, unknown>, when: (value: unknown) => boolean = () => true) {
  const original = fake.client.from;
  Object.assign(fake.client, {
    from: (name: string) => {
      const builder = original(name) as unknown as Record<string, (...args: unknown[]) => unknown>;
      if (name !== table) return builder;
      const call = builder[op];
      builder[op] = (...args: unknown[]) => {
        call(...args);
        if (when(args[0])) builder.then = ((resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: null, error }))) as never;
        return builder;
      };
      return builder;
    },
  });
}

describe("DB 한도 트리거(H3)", () => {
  it("P0001 + detail ai_reference_limit + 알려진 키만 한도 키로", () => {
    expect(referenceLimitKey(LIMIT_ERROR("pages_full"))).toBe("pages_full");
    expect(referenceLimitKey(LIMIT_ERROR("links_full"))).toBe("links_full");
    expect(referenceLimitKey({ code: "P0001", message: "pages_full", details: "other" })).toBeNull();
    expect(referenceLimitKey({ code: "23505", message: "pages_full", details: "ai_reference_limit" })).toBeNull();
    expect(referenceLimitKey(LIMIT_ERROR("drop table"))).toBeNull();
    expect(referenceLimitKey(null)).toBeNull();
  });

  it("쪽 예약이 거절되면 임베딩 · 대목 쓰기 없이 그 한도 키로 실패", async () => {
    failOn("knowledge_sources", "update", LIMIT_ERROR("pages_full"), (value) => typeof value === "object" && value !== null && "pages" in value && Object.keys(value).length === 1);
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "pages_full" });
    expect(embedCalls).toHaveLength(0);
    expect(fake.rpcCalls.some((call) => call.name === "ai_reference_replace_chunks")).toBe(false);
    expect(sourceRow(FILE)).toMatchObject({ status: "failed", last_error_key: "pages_full" });
  });

  it("쪽 예약은 임베딩보다 먼저 pages 를 적는다", async () => {
    await ingestFile(deps(), ORG, FILE);
    const pageWrite = fake.writes.findIndex((write) => write.table === "knowledge_sources" && write.op === "update" && (write.payload as Record<string, unknown>).pages === 1);
    expect(pageWrite).toBeGreaterThanOrEqual(0);
  });

  it("대목 바꾸기 RPC 의 최종 쪽 판정 거절 → 한도 키(옛 대목 유지)", async () => {
    replaceError = LIMIT_ERROR("pages_full");
    expect(await ingestFile(deps(), ORG, FILE)).toEqual({ ok: false, errorKey: "pages_full" });
    expect(chunksOf(FILE)).toHaveLength(0);
  });
});

describe("Claude 읽기 수명(H2)", () => {
  it("마감까지 Claude 시간 제한만큼 안 남았으면 부르지 않고 reader_deferred(예약 · 기록 없음)", async () => {
    const reader = vi.fn(async () => ({ ok: true as const, pages: ["x"], model: "claude", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 }));
    const read = meteredReader(deps({ reader }), ORG, Date.now() + 45_000);
    expect(await read({ kind: "image", mime: "image/png", bytes: new Uint8Array(4) } as never)).toMatchObject({ ok: false, error: "reader_deferred" });
    expect(reader).not.toHaveBeenCalled();
    expect(reservations).toHaveLength(0);
  });

  it("마감 없음(사람 실행) · 넉넉한 마감이면 그대로 읽는다", async () => {
    const reader = vi.fn(async () => ({ ok: true as const, pages: ["x"], model: "claude", inputTokens: 1, outputTokens: 1, costMicroUsd: 1 }));
    await meteredReader(deps({ reader }), ORG)({ kind: "image", mime: "image/png", bytes: new Uint8Array(4) } as never);
    await meteredReader(deps({ reader }), ORG, Date.now() + 600_000)({ kind: "image", mime: "image/png", bytes: new Uint8Array(4) } as never);
    expect(reader).toHaveBeenCalledTimes(2);
  });

  it("멈춘 읽기 회수 — 잡고 15분 넘게 processing 이면 failed(read_interrupted), 다른 회사 · 최근 것은 그대로", async () => {
    const STUCK = "a7000000-0000-4000-8000-000000000007";
    const RECENT = "a6000000-0000-4000-8000-000000000006";
    const OTHER = "a5000000-0000-4000-8000-000000000005";
    fake.tables.knowledge_sources.push(
      source({ id: STUCK, kind: "file", storage_path: `${ORG}/${STUCK}/a.pdf`, mime: "application/pdf", last_tried_at: "2026-12-16T00:30:00Z" }),
      source({ id: RECENT, kind: "file", storage_path: `${ORG}/${RECENT}/a.pdf`, mime: "application/pdf", last_tried_at: "2026-12-16T00:55:00Z" }),
      source({ id: OTHER, organization_id: ORG_B, kind: "file", storage_path: `${ORG_B}/${OTHER}/a.pdf`, mime: "application/pdf", last_tried_at: "2026-12-16T00:00:00Z" }),
    );
    fake.tables.ai_import_jobs.push(
      { id: "job-old", organization_id: ORG, kind: "file", status: "running", updated_at: "2026-12-16T00:30:00Z" },
      { id: "job-new", organization_id: ORG, kind: "link", status: "running", updated_at: "2026-12-16T00:58:00Z" },
    );
    expect(await recoverStaleReferences(fake.client as unknown as ReferenceDeps["service"], ORG, NOW)).toBe(1);
    expect(sourceRow(STUCK)).toMatchObject({ status: "failed", last_error_key: "read_interrupted" });
    expect(sourceRow(RECENT).status).toBe("processing");
    expect(sourceRow(OTHER).status).toBe("processing");
    // 아직 잡히지 않은(last_tried_at null) 올리기는 회수 대상 아님.
    expect(sourceRow(FILE).status).toBe("processing");
    expect(fake.tables.ai_import_jobs.find((job) => job.id === "job-old")).toMatchObject({ status: "failed" });
    expect(fake.tables.ai_import_jobs.find((job) => job.id === "job-new")).toMatchObject({ status: "running" });
  });
});

describe("하루 한 번 정리(M2)", () => {
  const service = () => fake.client as unknown as ReferenceDeps["service"];

  it("대상 회사는 RPC 에서 — 실패는 빈 목록", async () => {
    expect(await loadDueReferenceSweeps(service(), 5)).toEqual([]);
    expect(fake.rpcCalls.find((call) => call.name === "ai_reference_sweep_due_organizations")?.args).toEqual({ p_limit: 5 });
  });

  it("정리 줄을 잡은 회사만 치우고 끝 시각 · 지운 수를 적는다", async () => {
    fake.tables.knowledge_source_sweeps = [];
    sourceRow(FILE).created_at = "2026-12-15T12:00:00Z";
    const ORPHAN = "a9000000-0000-4000-8000-000000000009";
    objects.set(`${ORG}/${ORPHAN}/old.pdf`, { bytes: enc.encode("%PDF-"), mimetype: "application/pdf" });
    const out = await runDueReferenceSweeps(service(), [{ organization_id: ORG, run_date: "2026-12-16" }], Date.now() + 60_000, () => NOW);
    expect(out).toEqual([{ organizationId: ORG, result: "done", removed: 1 }]);
    expect(fake.tables.knowledge_source_sweeps[0]).toMatchObject({ organization_id: ORG, run_date: "2026-12-16", finished_at: NOW.toISOString(), removed_count: 1 });
    expect(removed).toContain(`${ORG}/${ORPHAN}/old.pdf`);
  });

  it("다른 틱이 이미 잡았으면(겹침 — 빈 결과) 치우지 않는다", async () => {
    const ORPHAN = "a9000000-0000-4000-8000-000000000009";
    objects.set(`${ORG}/${ORPHAN}/old.pdf`, { bytes: enc.encode("%PDF-"), mimetype: "application/pdf" });
    const original = fake.client.from;
    Object.assign(fake.client, {
      from: (name: string) => {
        const builder = original(name) as unknown as Record<string, unknown>;
        if (name === "knowledge_source_sweeps") builder.then = ((resolve: (value: unknown) => unknown) => Promise.resolve(resolve({ data: [], error: null }))) as never;
        return builder;
      },
    });
    const out = await runDueReferenceSweeps(service(), [{ organization_id: ORG, run_date: "2026-12-16" }], Date.now() + 60_000, () => NOW);
    expect(out).toEqual([{ organizationId: ORG, result: "claimed_elsewhere" }]);
    expect(removed).toHaveLength(0);
  });

  it("매일 다시 읽기는 더 이상 저장소를 치우지 않는다(정리는 정리 분기로)", async () => {
    const ORPHAN = "a9000000-0000-4000-8000-000000000009";
    objects.set(`${ORG}/${ORPHAN}/old.pdf`, { bytes: enc.encode("%PDF-"), mimetype: "application/pdf" });
    await runDueReferenceRefreshes(deps(), [{ organization_id: ORG, run_date: "2026-12-16", timezone: "Asia/Tokyo" }], Date.now() + 60_000);
    expect(removed).toHaveLength(0);
  });
});

describe("회사 시간대", () => {
  it("시간대가 없으면 UTC 로 지어내지 않고 실행 줄 없이 읽기만", async () => {
    (fake.tables.organizations[0] as Record<string, unknown>).timezone = null;
    await runManualReference(deps(), { organizationId: ORG, sourceId: LINK, kind: "link", actorUserId: "u1" });
    expect(fake.tables.ai_import_jobs).toHaveLength(0);
    expect(sourceRow(LINK).last_error_key).toBe("failed");
  });
});

describe("원본 해시로 다시 꺼내기 건너뛰기(M5)", () => {
  const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
  const LATER = "2026-12-15T00:00:00Z";

  it("링크: 첫 읽기에 받은 원본의 sha256 을 저장, 같은 원본이면 꺼내기 · 가리기 · 임베딩 없이 읽음 시각만", async () => {
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: true });
    expect(sourceRow(LINK).raw_sha256).toBe(sha(fetchResult.ok ? fetchResult.bytes : new Uint8Array()));
    const embeds = embedCalls.length;
    const replaces = fake.rpcCalls.length;
    Object.assign(sourceRow(LINK), { last_tried_at: LATER, last_ok_at: LATER });
    maskState.fail = true; // 가리기까지 가면 mask_unavailable 이 난다
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: false, chunks: 1 });
    expect(embedCalls.length).toBe(embeds);
    expect(fake.rpcCalls.length).toBe(replaces);
    expect(sourceRow(LINK)).toMatchObject({ status: "active", last_ok_at: NOW.toISOString(), last_error_key: null, fail_since: null });
    expect(sourceRow(LINK).content_changed_at).toBeNull();
  });

  it("링크: 원본이 바뀌면 다시 읽고 해시도 바뀐다", async () => {
    await refreshLink(deps(), ORG, LINK);
    sourceRow(LINK).last_tried_at = LATER;
    const next = enc.encode("<p>주차장이 생겼습니다.</p>");
    fetchResult = { ...fetchResult, ok: true, bytes: next } as SafeFetchResult;
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: true });
    expect(sourceRow(LINK).raw_sha256).toBe(sha(next));
  });

  it("링크: 이전 읽기가 실패(warning)였으면 원본이 같아도 다시 읽는다", async () => {
    await refreshLink(deps(), ORG, LINK);
    Object.assign(sourceRow(LINK), { last_tried_at: LATER, status: "warning", last_error_key: "read_interrupted", fail_since: LATER });
    maskState.fail = true;
    expect(await refreshLink(deps(), ORG, LINK)).toEqual({ ok: false, errorKey: "mask_unavailable" });
  });

  it("링크: 대목이 없으면 원본이 같아도 다시 읽는다", async () => {
    await refreshLink(deps(), ORG, LINK);
    sourceRow(LINK).last_tried_at = LATER;
    fake.tables.knowledge_source_chunks = [];
    const embeds = embedCalls.length;
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true });
    expect(embedCalls.length).toBe(embeds + 1);
    expect(chunksOf(LINK)).toHaveLength(1);
  });

  it("파일: 같은 원본이면 「지금 다시 읽기」도 건너뛰고 쪽 수는 그대로", async () => {
    await ingestFile(deps(), ORG, FILE);
    expect(sourceRow(FILE).raw_sha256).toMatch(/^[0-9a-f]{64}$/);
    Object.assign(sourceRow(FILE), { last_tried_at: LATER });
    maskState.fail = true;
    expect(await ingestFile(deps(), ORG, FILE)).toMatchObject({ ok: true, changed: false, pages: 1, chunks: 1 });
    expect(sourceRow(FILE)).toMatchObject({ status: "active", pages: 1, last_ok_at: NOW.toISOString() });
  });

  it("파일: 첫 읽기(processing)는 해시가 같아도 읽는다", async () => {
    const bytes = objects.get(`${ORG}/${FILE}/guide.txt`)!.bytes;
    sourceRow(FILE).raw_sha256 = sha(bytes);
    expect(await ingestFile(deps(), ORG, FILE)).toMatchObject({ ok: true, changed: true });
    expect(chunksOf(FILE)).toHaveLength(1);
  });

  it("실패한 읽기는 해시를 바꾸지 않는다", async () => {
    await refreshLink(deps(), ORG, LINK);
    const before = sourceRow(LINK).raw_sha256;
    sourceRow(LINK).last_tried_at = LATER;
    fetchResult = { ...fetchResult, ok: true, bytes: enc.encode("<p>새 글</p>") } as SafeFetchResult;
    maskState.fail = true;
    await refreshLink(deps(), ORG, LINK);
    expect(sourceRow(LINK).raw_sha256).toBe(before);
  });
});

describe("회사 비밀값이 바뀌면 다시 가리기(판정 ③)", () => {
  const LATER = "2026-12-15T00:00:00Z";
  const REQUESTED = "2026-12-16T00:30:00Z";
  const linkBody = () => chunksOf(LINK).map((row) => String(row.body)).join("\n");

  it("읽기 성공 때 비밀값 묶음 지문(HMAC)을 replace 에 넘겨 저장 — 값 자체는 어디에도 없다", async () => {
    await refreshLink(deps(), ORG, LINK);
    const fp = sourceRow(LINK).mask_fingerprint as string;
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect((fake.rpcCalls.find((call) => call.name === "ai_reference_replace_chunks")?.args as Record<string, unknown> | undefined)?.p_mask_fingerprint).toBe(fp);
    expect(JSON.stringify(sourceRow(LINK))).not.toContain("sunny2026");
  });

  it("지문은 건물 값 · 출입 번호 줄 판이 바뀌면 달라지고, 순서와는 무관", () => {
    const codes = [{ id: "a", vault_secret_id: "v", updated_at: "t1" }, { id: "b", vault_secret_id: null, updated_at: "t1" }];
    const base = maskFingerprint({ wifi: ["x", "y"], entry: ["1"] }, codes);
    expect(maskFingerprint({ wifi: ["y", "x"], entry: ["1"] }, [...codes].reverse())).toBe(base);
    expect(maskFingerprint({ wifi: ["x", "z"], entry: ["1"] }, codes)).not.toBe(base);
    expect(maskFingerprint({ wifi: ["x", "y"], entry: ["1"] }, [{ ...codes[0], updated_at: "t2" }, codes[1]])).not.toBe(base);
  });

  it("지문은 서버 비밀에서 파생한 키의 HMAC — 키 없이 사전 대입으로 못 맞춘다 · 키가 바뀌면 지문도 바뀐다 · 키 없으면 던진다", () => {
    const secrets = { wifi: [], entry: ["1234"] };
    const fp = maskFingerprint(secrets, []);
    const plain = createHash("sha256").update("mask_v1").update("\u0000e\u00011234").digest("hex");
    expect(fp).toMatch(/^[0-9a-f]{64}$/);
    expect(fp).not.toBe(plain);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "another-key");
    expect(maskFingerprint(secrets, [])).not.toBe(fp);
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "");
    expect(() => maskFingerprint(secrets, [])).toThrow();
  });

  it("틱: 처리 중(첫 읽기 · 다시 읽기 도중) 자료는 건너뛰고 요청을 남긴다 — 지문 · 잡기 시각도 그대로", async () => {
    Object.assign(sourceRow(LINK), { status: "processing", remask_requested_at: REQUESTED, last_tried_at: null, mask_fingerprint: null });
    expect(await runDueReferenceRemasks(deps(), [{ organization_id: ORG }], Date.now() + 60_000)).toEqual([{ organizationId: ORG, sources: 0, failed: 0 }]);
    expect(sourceRow(LINK)).toMatchObject({ remask_requested_at: REQUESTED, last_tried_at: null, mask_fingerprint: null });
    expect(fake.rpcCalls.some((call) => call.name === "ai_reference_finish_remask")).toBe(false);
  });

  it("틱: 다시 가리는 사이 대목이 다른 읽기로 바뀌면(고친 줄 0) 실패 · 요청 남김 · 새 대목 그대로", async () => {
    await refreshLink(deps(), ORG, LINK);
    kbSecrets.wifi = ["sunny2026", "주차장"];
    Object.assign(sourceRow(LINK), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    // 임베딩 도중 다른 읽기가 대목을 통째로 바꿈(새 id).
    const swap = () => {
      fake.tables.knowledge_source_chunks = fake.tables.knowledge_source_chunks.map((row) => (row.source_id === LINK ? { ...row, id: `new-${String(row.id)}`, body: "새 내용" } : row));
    };
    const base = deps();
    const out = await runDueReferenceRemasks({ ...base, embed: async (texts) => (swap(), base.embed(texts)) }, [{ organization_id: ORG }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, sources: 1, failed: 1 }]);
    expect(sourceRow(LINK).remask_requested_at).toBe(REQUESTED);
    expect(chunksOf(LINK).every((row) => row.body === "새 내용")).toBe(true);
    expect(fake.rpcCalls.some((call) => call.name === "ai_reference_finish_remask")).toBe(false);
  });

  it("틱: 다시 가리는 사이 자료 해시가 바뀌면(다른 읽기) 해시를 덮어쓰지 않고 실패 · 요청 남김", async () => {
    await refreshLink(deps(), ORG, LINK);
    kbSecrets.wifi = ["sunny2026", "주차장"];
    Object.assign(sourceRow(LINK), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    const bump = () => {
      fake.tables.knowledge_sources = fake.tables.knowledge_sources.map((row) => (row.id === LINK ? { ...row, content_hash: "other-read" } : row));
    };
    const base = deps();
    const out = await runDueReferenceRemasks({ ...base, embed: async (texts) => (bump(), base.embed(texts)) }, [{ organization_id: ORG }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, sources: 1, failed: 1 }]);
    expect(sourceRow(LINK)).toMatchObject({ content_hash: "other-read", remask_requested_at: REQUESTED });
    expect(fake.rpcCalls.some((call) => call.name === "ai_reference_finish_remask")).toBe(false);
  });

  it("읽는 도중 비밀값이 바뀌면 — 저장은 하되 지문은 시작 때 값이라, 다음 읽기가 지문 비교로 다시 가린다", async () => {
    const startFp = maskFingerprint({ wifi: ["sunny2026"], entry: ["4821"] }, [{ id: "ac-1", vault_secret_id: "v-1", updated_at: "2026-12-01T00:00:00Z" }]);
    // 가린 뒤 · 저장 전(임베딩 도중)에 건물 값이 바뀜 — 이번 저장은 옛 값으로 가린 대목.
    const base = deps();
    await refreshLink({ ...base, embed: async (texts) => ((kbSecrets.wifi = ["sunny2026", "주차장"]), base.embed(texts)) }, ORG, LINK);
    expect(sourceRow(LINK).mask_fingerprint).toBe(startFp);
    expect(linkBody()).toContain("주차장");
    sourceRow(LINK).last_tried_at = LATER;
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: false });
    expect(linkBody()).not.toContain("주차장");
    expect(sourceRow(LINK).mask_fingerprint).not.toBe(startFp);
  });

  it("원본 같고 지문 같으면 건너뜀(임베딩 · 가리기 없음)", async () => {
    await refreshLink(deps(), ORG, LINK);
    sourceRow(LINK).last_tried_at = LATER;
    const embeds = embedCalls.length;
    maskState.fail = true;
    expect(await refreshLink(deps(), ORG, LINK)).toMatchObject({ ok: true, changed: false });
    expect(embedCalls.length).toBe(embeds);
  });

  it("원본 같고 건물 값(코드 기본값 포함)이 바뀌면 — 다시 꺼내지 않고 저장된 대목만 다시 가림 · 바뀐 대목만 임베딩", async () => {
    await refreshLink(deps(), ORG, LINK);
    const before = sourceRow(LINK).mask_fingerprint;
    sourceRow(LINK).last_tried_at = LATER;
    expect(linkBody()).toContain("주차장");
    kbSecrets.wifi = ["sunny2026", "주차장"];
    let fetched = 0;
    const embeds = embedCalls.length;
    const result = await refreshLink(deps({ fetchUrl: async () => (fetched++, fetchResult) }), ORG, LINK);
    expect(result).toMatchObject({ ok: true, changed: false });
    expect(fetched).toBe(1);
    expect(linkBody()).not.toContain("주차장");
    expect(embedCalls.length).toBe(embeds + 1);
    expect(sourceRow(LINK).mask_fingerprint).not.toBe(before);
    expect(fake.rpcCalls.filter((call) => call.name === "ai_reference_replace_chunks")).toHaveLength(1);
  });

  it("틱: 요청 있는 자료만 저장된 대목을 다시 가리고 요청을 비움 · 다른 회사는 그대로", async () => {
    await refreshLink(deps(), ORG, LINK);
    kbSecrets.wifi = ["sunny2026", "주차장"];
    Object.assign(sourceRow(LINK), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    Object.assign(sourceRow(LINK_2), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    fake.tables.knowledge_source_chunks.push({ id: "b-1", organization_id: ORG_B, source_id: LINK_2, ord: 0, page: null, body: "주차장 B", content_hash: "x" });
    const due = await loadDueReferenceRemasks(fake.client as never, 5);
    expect(due.map((row) => row.organization_id).sort()).toEqual([ORG, ORG_B].sort());
    const out = await runDueReferenceRemasks(deps(), [{ organization_id: ORG }], Date.now() + 60_000);
    expect(out).toEqual([{ organizationId: ORG, sources: 1, failed: 0 }]);
    expect(linkBody()).not.toContain("주차장");
    expect(sourceRow(LINK)).toMatchObject({ remask_requested_at: null, last_tried_at: NOW.toISOString() });
    expect(sourceRow(LINK_2).remask_requested_at).toBe(REQUESTED);
    expect(chunksOf(LINK_2)[0].body).toBe("주차장 B");
  });

  it("틱: 비밀값이 그대로(지문 같음)여도 요청은 비우고, 바뀐 대목이 없으면 임베딩 없음", async () => {
    await refreshLink(deps(), ORG, LINK);
    Object.assign(sourceRow(LINK), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    const embeds = embedCalls.length;
    await runDueReferenceRemasks(deps(), [{ organization_id: ORG }], Date.now() + 60_000);
    expect(embedCalls.length).toBe(embeds);
    expect(sourceRow(LINK).remask_requested_at).toBeNull();
  });

  it("틱: 가리기(Vault)가 안 되면 요청을 남겨 다음에 다시", async () => {
    await refreshLink(deps(), ORG, LINK);
    Object.assign(sourceRow(LINK), { remask_requested_at: REQUESTED, last_tried_at: LATER });
    maskState.fail = true;
    expect(await runDueReferenceRemasks(deps(), [{ organization_id: ORG }], Date.now() + 60_000)).toEqual([{ organizationId: ORG, sources: 1, failed: 1 }]);
    expect(sourceRow(LINK).remask_requested_at).toBe(REQUESTED);
  });

  it("다시 읽기 도중 새 요청이 찍히면(읽기 전에 본 시각보다 뒤) 비우지 않는다", async () => {
    Object.assign(sourceRow(LINK), { remask_requested_at: "2026-12-16T00:00:00Z" });
    const later = "2026-12-16T00:59:00Z";
    // 가짜 DB 는 줄을 참조로 돌려주므로 새 객체로 바꿔 「읽어 둔 값」과 갈라 놓는다.
    const stamp = () => {
      fake.tables.knowledge_sources = fake.tables.knowledge_sources.map((row) => (row.id === LINK ? { ...row, remask_requested_at: later } : row));
    };
    await refreshLink(deps({ fetchUrl: async () => (stamp(), fetchResult) }), ORG, LINK);
    expect(sourceRow(LINK).remask_requested_at).toBe(later);
  });

  it("틱 판단: 다시 가리기는 가격 작업 · 미룬 재조회 다음, 매일 일보다 먼저", async () => {
    const { decideBeds24Tick } = await import("@/lib/beds24/tick-plan");
    const base = { cooldownActive: false, pendingPriceJobs: false, deferredRefreshes: 0 };
    expect(decideBeds24Tick({ ...base, referenceRemasksDue: 1, kbImportsDue: 1, referenceRefreshesDue: 1 })).toBe("reference_remask");
    expect(decideBeds24Tick({ ...base, deferredRefreshes: 1, referenceRemasksDue: 1 })).toBe("refresh_deferred");
    expect(decideBeds24Tick({ ...base, pendingPriceJobs: true, referenceRemasksDue: 1 })).toBe("run_price_jobs");
  });
});

describe("해외 처리 동의를 거둔 회사(51a §12-4)", () => {
  const withdraw = () => Object.assign(fake.tables.ai_consents[0], { revoked_at: "2026-12-16T00:30:00Z", revoked_by: "u1" });

  it("뒤에서 도는 첫 읽기 — 시작 전에 거뒀으면 내려받지도 보내지도 않고 이유를 적는다", async () => {
    withdraw();
    const fetchUrl = vi.fn(async () => fetchResult);
    await runManualReference(deps({ fetchUrl }), { organizationId: ORG, sourceId: LINK, kind: "link", actorUserId: "u1" });
    expect(fetchUrl).not.toHaveBeenCalled();
    expect(embedCalls).toEqual([]);
    expect(sourceRow(LINK)).toMatchObject({ status: "failed", last_error_key: "consent_required" });
  });

  it("읽어 둔 자료는 「확인 필요」로 바꾸지 않는다", async () => {
    Object.assign(sourceRow(LINK), { status: "active", last_ok_at: "2026-12-15T00:00:00Z" });
    withdraw();
    await runManualReference(deps(), { organizationId: ORG, sourceId: LINK, kind: "link", actorUserId: "u1" });
    expect(sourceRow(LINK)).toMatchObject({ status: "active", fail_since: null, last_error_key: null });
  });

  it("읽는 도중 거두면 임베딩 직전에 멈추고 대목을 저장하지 않는다", async () => {
    await refreshLink(deps({ fetchUrl: async () => { withdraw(); return fetchResult; } }), ORG, LINK);
    expect(embedCalls).toEqual([]);
    expect(fake.tables.knowledge_source_chunks).toEqual([]);
  });

  it("문서 읽기(Claude)도 부르기 직전에 멈추고 비용을 잡지 않는다", async () => {
    withdraw();
    const reader = vi.fn();
    const out = await meteredReader(deps({ reader: reader as unknown as DocumentReader }), ORG)({ base64: "eA==", mime: "application/pdf", pages: 1 } as never);
    expect(out).toMatchObject({ ok: false, error: "consent_required" });
    expect(reader).not.toHaveBeenCalled();
    expect(reservations).toEqual([]);
  });

  it("다시 가리기 — 요청을 남겨 두고 건너뛴다", async () => {
    Object.assign(sourceRow(LINK), { status: "active", remask_requested_at: "2026-12-16T00:00:00Z" });
    withdraw();
    await runDueReferenceRemasks(deps(), [{ organization_id: ORG }], Date.now() + 60_000);
    expect(sourceRow(LINK)).toMatchObject({ remask_requested_at: "2026-12-16T00:00:00Z", last_tried_at: null });
    expect(embedCalls).toEqual([]);
  });

  it("검색 — 질문을 보내지 않고 빈 결과", async () => {
    const embed = vi.fn(async () => [[0.5]]);
    withdraw();
    expect(await searchReferences(fake.client as never, { organizationId: ORG, query: "체크인" } as never, embed as never)).toEqual([]);
    expect(embed).not.toHaveBeenCalled();
  });
});
