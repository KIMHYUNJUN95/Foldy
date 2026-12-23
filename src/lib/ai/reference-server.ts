import "server-only";

import { defaultEquipmentDeps, fillEquipmentFromReference } from "@/lib/ai/equipment-server";
import { createHash, createHmac, hkdfSync } from "node:crypto";

/**
 * 참고 자료 실행기(묶음 E2) — 파일 읽기 · 링크 읽기 · 매일 06:00 링크 다시 읽기(틱) · 검색. docs/product/51a §10-13.
 *
 * 저장 전 가리기(결정 18 · 2): 꺼낸 글(그림 · 스캔 PDF 는 Claude 가 옮긴 글 포함)은 받자마자
 *   저장소(Vault) 값(`maskStoredAccessCodes`, 실패하면 던짐 → `mask_unavailable`, 아무것도 저장 안 함) → 건물 정보 칸 값 →
 *   비밀 꼴 문장 → `MaskedText` 순서로 가린다. 대목 · 임베딩 · 이후 모든 사용은 가린 글만.
 * 대목 바꾸기: `ai_reference_replace_chunks` 한 트랜잭션(지우기 + 넣기 + 자료 줄) — 실패하면 옛 내용이 그대로 남는다.
 * 실패해도 마지막 내용은 그대로(결정 16), 7일 넘으면 `ai_reference_search` 가 근거에서 뺀다.
 * 모든 쿼리는 service_role + organization_id 조건. 비밀 값 · 파일 내용 · 주소의 질의 문자열은 로그에 남기지 않는다.
 */

import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { contentHash } from "@/lib/ai/kb-import-model";
import { recordDailySkip } from "@/lib/ai/kb-import-server";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { KB_LIMITS, replaceSecretValues, type KbSecretValues } from "@/lib/ai/kb-model";
import { maskForModel, type MaskedText } from "@/lib/ai/mask";
import { embedTexts } from "@/lib/ai/providers/embeddings";
import { NO_USAGE, READER_LIMITS, readDocumentWithClaude, type DocumentReader, type DocumentReaderInput } from "@/lib/ai/providers/document-reader";
import type { ModelUsage } from "@/lib/ai/providers/text-model";
import { canSendOverseas, isOrgAiOn, loadAiConsents, overseasBlock } from "@/lib/ai/org-settings-server";
import { consentAllows } from "@/lib/ai/setup-model";
import { extractReferenceText, type ExtractMime } from "@/lib/ai/reference-extract";
import {
  REFERENCE_RULES,
  REFERENCE_RETRYABLE_ERRORS,
  chunkPages,
  checkFilePages,
  dailyRefreshWindow,
  dueForDailyRefresh,
  frequentCandidateRef,
  frequentReferencePassages,
  isReferenceFileMime,
  nextSourceState,
  planReferenceDailyAttempt,
  referenceLimits,
  sourceContentHash,
  zonedDate,
  type ReferenceChunk,
  type ReferenceDailyJobRow,
  type ReferenceLimitError,
  type ReferenceLimits,
  type ReferencePage,
  type ReferenceStatus,
  type ReferenceUsage,
  type SourceState,
} from "@/lib/ai/reference-model";
import { safeFetch, type SafeFetchResult } from "@/lib/ai/safe-fetch";
import { costMicroUsd, toVectorLiteral } from "@/lib/guest-messages/ai-assist-model";
import { GUEST_AI_CONFIG, activeEmbedModel } from "@/lib/guest-messages/ai-config";
import { assistCapReached } from "@/lib/guest-messages/ai-assist-server";
import { scrubSecretSentences } from "@/lib/guest-messages/reply-candidates-model";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const REFERENCE_BUCKET = "knowledge-sources";

export type ReferenceDeps = {
  service: Service;
  now: () => Date;
  reader: DocumentReader;
  fetchUrl: (url: string) => Promise<SafeFetchResult>;
  embed: (texts: readonly MaskedText[]) => Promise<number[][] | null>;
  /**
   * 회사 한 달 AI 한도(다른 AI 호출과 같은 두 겹 한도) — Claude 읽기 전에 묻고, **예상 비용을 먼저 적어 두고(예약)** 끝나면
   * 실제 값으로 고친다(정산). 동시에 여러 읽기가 한도를 함께 넘지 않고, 중간에 죽어도 예약한 비용은 남는다.
   */
  budget: {
    allows: (organizationId: string) => Promise<boolean>;
    reserve: (organizationId: string, estimate: ModelUsage) => Promise<string | null>;
    settle: (organizationId: string, reservationId: string | null, usage: ModelUsage, ok: boolean) => Promise<void>;
  };
  /**
   * 자료를 읽은 뒤 설비 체크표를 채운다(51a §10-18). 글이 그대로면 안에서 건너뛴다. `auto` = 매일 다시 읽기(AI 가 꺼졌으면 안 돈다).
   * 없으면(테스트) 아무것도 하지 않는다.
   */
  fillEquipment?: (organizationId: string, sourceId: string, options: { auto: boolean; deadline?: number }) => Promise<unknown>;
};

/** 설비 채우기는 덤이다 — 실패해도 자료 읽기 결과를 바꾸지 않는다. */
async function fillEquipmentAfterRead(deps: ReferenceDeps, organizationId: string, sourceId: string, outcome: IngestOutcome, options: { auto: boolean; deadline?: number }): Promise<void> {
  if (!outcome.ok || !deps.fillEquipment) return;
  try {
    await deps.fillEquipment(organizationId, sourceId, options);
  } catch (error) {
    console.error("[ai-reference] equipment fill failed", error instanceof Error ? error.name : "unknown");
  }
}

/** 한도 확인 — 읽지 못하면 막는다(한도를 모르는 채 돈 드는 호출을 하지 않는다). */
async function capAllows(service: Service, organizationId: string, now: Date): Promise<boolean> {
  try {
    return !(await assistCapReached(service, organizationId, now));
  } catch {
    console.error("[ai-reference] cap read failed");
    return false;
  }
}

function usageRow(organizationId: string, usage: ModelUsage, ok: boolean) {
  return {
    organization_id: organizationId,
    product: "guest_message" as const,
    kind: "kb_extract" as const,
    provider: "anthropic",
    model: usage.model,
    input_tokens: usage.inputTokens,
    output_tokens: usage.outputTokens,
    cost_micro_usd: usage.costMicroUsd,
    outcome: ok ? null : ("failed" as const),
  };
}

/** 쪽(그림 1장 = 1쪽)마다 넉넉히 잡은 토큰 — 예약용. 실제 값은 끝난 뒤 정산. */
const READER_ESTIMATE_TOKENS_PER_PAGE = { input: 3_000, output: 1_500 } as const;

/** Claude 읽기 한 번의 예상 비용(예약용). */
export function estimateReaderUsage(input: DocumentReaderInput): ModelUsage {
  const pages = input.kind === "pdf" ? Math.max(1, input.pages) : 1;
  const inputTokens = pages * READER_ESTIMATE_TOKENS_PER_PAGE.input;
  const outputTokens = Math.min(READER_LIMITS.maxTokens, pages * READER_ESTIMATE_TOKENS_PER_PAGE.output);
  return {
    model: GUEST_AI_CONFIG.draftModel,
    inputTokens,
    outputTokens,
    costMicroUsd: costMicroUsd({ input_tokens: inputTokens, output_tokens: outputTokens }, GUEST_AI_CONFIG.draftPricePerMTok),
  };
}

/** 예약 — 예상 비용으로 `ai_runs`(kind kb_extract) 한 줄을 먼저 넣는다(회사 · 플랫폼 예산 합에 바로 잡힘). 실패면 null. */
export async function reserveReaderUsage(service: Service, organizationId: string, estimate: ModelUsage): Promise<string | null> {
  const { data, error } = await service.from("ai_runs").insert(usageRow(organizationId, estimate, true)).select("id").single();
  if (error || !data) {
    console.error("[ai-reference] reader reservation failed", code(error));
    return null;
  }
  return (data as { id: string }).id;
}

/** 정산 — 예약 줄을 실제 값으로. 예약이 없으면 새 줄. 기록 실패는 로그만. */
export async function settleReaderUsage(service: Service, organizationId: string, reservationId: string | null, usage: ModelUsage, ok: boolean): Promise<void> {
  const row = usageRow(organizationId, usage, ok);
  if (reservationId) {
    const { error } = await service.from("ai_runs").update(row).eq("organization_id", organizationId).eq("id", reservationId);
    if (error) console.error("[ai-reference] reader usage settle failed", code(error));
    return;
  }
  if (usage.costMicroUsd <= 0 && usage.inputTokens <= 0 && usage.outputTokens <= 0) return;
  const { error } = await service.from("ai_runs").insert(row);
  if (error) console.error("[ai-reference] reader usage record failed", code(error));
}

export function defaultReferenceDeps(service: Service): ReferenceDeps {
  return {
    service,
    now: () => new Date(),
    reader: readDocumentWithClaude,
    fetchUrl: (url) => safeFetch(url),
    embed: (texts) => embedTexts(texts, "document"),
    budget: {
      allows: (organizationId) => capAllows(service, organizationId, new Date()),
      reserve: (organizationId, estimate) => reserveReaderUsage(service, organizationId, estimate),
      settle: (organizationId, reservationId, usage, ok) => settleReaderUsage(service, organizationId, reservationId, usage, ok),
    },
    fillEquipment: (organizationId, sourceId, options) => fillEquipmentFromReference(defaultEquipmentDeps(service), organizationId, sourceId, options),
  };
}

/**
 * 회사 한도를 지키는 읽기 — 한도에 닿았으면 Claude 를 부르지 않고 `budget_exhausted`. 부르기 전에 예상 비용을 예약하고
 * 끝나면 실제 값으로 정산한다. `deadline`(ms)이 있으면 Claude 시간 제한만큼 남지 않았을 때 부르지 않고 `reader_deferred`.
 */
export function meteredReader(deps: ReferenceDeps, organizationId: string, deadline?: number): DocumentReader {
  return async (input) => {
    if (deadline !== undefined && Date.now() + READER_LIMITS.timeoutMs + READER_DEADLINE_MARGIN_MS > deadline) {
      return { ok: false, error: "reader_deferred", ...NO_USAGE };
    }
    if (!(await deps.budget.allows(organizationId))) return { ok: false, error: "budget_exhausted", ...NO_USAGE };
    // 자료가 해외 AI로 나가기 직전 — 도는 사이 동의를 거뒀으면 보내지 않는다(51a §12-4).
    const blocked = await overseasBlock(deps.service, organizationId);
    if (blocked) return { ok: false, error: blocked, ...NO_USAGE };
    const reservation = await deps.budget.reserve(organizationId, estimateReaderUsage(input));
    let result: Awaited<ReturnType<DocumentReader>>;
    try {
      result = await deps.reader(input);
    } catch (error) {
      await deps.budget.settle(organizationId, reservation, NO_USAGE, false);
      throw error;
    }
    await deps.budget.settle(organizationId, reservation, result, result.ok);
    return result;
  };
}

const READER_DEADLINE_MARGIN_MS = 15_000;

function code(error: { code?: string } | null | undefined): string {
  return error?.code ?? "unknown";
}

const LIMIT_KEYS: readonly ReferenceLimitError[] = ["file_too_large", "file_too_many_pages", "files_full", "bytes_full", "pages_full", "links_full"];

/** DB 한도 트리거(`knowledge_sources_limits`)의 거절 → 한도 키. 다른 오류면 null. */
export function referenceLimitKey(error: { code?: string; message?: string; details?: string | null } | null | undefined): ReferenceLimitError | null {
  if (!error || error.code !== "P0001" || error.details !== "ai_reference_limit") return null;
  return (LIMIT_KEYS as readonly string[]).includes(error.message ?? "") ? (error.message as ReferenceLimitError) : null;
}

export const SOURCE_COLUMNS =
  "id, kind, title, url, storage_path, mime, pages, bytes, scope, building_id, room_id, refresh_mode, status, last_ok_at, last_tried_at, fail_since, last_error_key, content_hash, raw_sha256, mask_fingerprint, remask_requested_at, language, content_changed_at, created_at, updated_at";

export type SourceRow = {
  id: string;
  kind: "file" | "link";
  title: string;
  url: string | null;
  storage_path: string | null;
  mime: string | null;
  pages: number | null;
  bytes: number | null;
  scope: "org" | "building" | "room";
  building_id: string | null;
  room_id: string | null;
  refresh_mode: "daily" | "manual";
  status: ReferenceStatus;
  last_ok_at: string | null;
  last_tried_at: string | null;
  fail_since: string | null;
  last_error_key: string | null;
  content_hash: string | null;
  raw_sha256: string | null;
  mask_fingerprint: string | null;
  remask_requested_at: string | null;
  language: string | null;
  content_changed_at: string | null;
  created_at: string;
  updated_at: string;
};

// ── 설정 · 사용량 ─────────────────────────────────────────────────────────────

export async function loadReferenceSettings(service: Service, organizationId: string): Promise<{ limits: ReferenceLimits; timezone: string }> {
  const [settings, org] = await Promise.all([
    service
      .from("ai_org_settings")
      .select("reference_max_files, reference_max_pages, reference_max_bytes, reference_file_max_pages, reference_file_max_bytes, reference_max_links")
      .eq("organization_id", organizationId)
      .limit(1),
    service.from("organizations").select("timezone").eq("id", organizationId).limit(1),
  ]);
  if (settings.error) throw new Error(`reference settings read: ${code(settings.error)}`);
  if (org.error) throw new Error(`organization read: ${code(org.error)}`);
  // 회사 시간대는 not null · 기본값 없음(org-locale 규칙) — 없으면 대체하지 않고 실패.
  const timezone = ((org.data ?? []) as Array<{ timezone: string | null }>)[0]?.timezone;
  if (!timezone) throw new Error("organization timezone missing");
  return { limits: referenceLimits(((settings.data ?? []) as Parameters<typeof referenceLimits>[0][])[0] ?? null), timezone };
}

/** 회사 사용량 — 파일 수 · 쪽 · 바이트(파일만) · 링크 수. `excludeSourceId` 는 셈에서 뺀다(그 자료를 다시 셀 때). */
export async function loadReferenceUsage(service: Service, organizationId: string, excludeSourceId?: string): Promise<ReferenceUsage> {
  const { data, error } = await service
    .from("knowledge_sources")
    .select("id, kind, pages, bytes")
    .eq("organization_id", organizationId)
    .range(0, 9999);
  if (error) throw new Error(`reference usage read: ${code(error)}`);
  const usage: ReferenceUsage = { files: 0, pages: 0, bytes: 0, links: 0 };
  for (const row of (data ?? []) as Array<{ id: string; kind: string; pages: number | null; bytes: number | string | null }>) {
    if (row.id === excludeSourceId) continue;
    if (row.kind === "link") {
      usage.links += 1;
      continue;
    }
    usage.files += 1;
    usage.pages += Number(row.pages ?? 0) || 0;
    usage.bytes += Number(row.bytes ?? 0) || 0;
  }
  return usage;
}

export async function loadSource(service: Service, organizationId: string, sourceId: string): Promise<SourceRow | null> {
  const { data, error } = await service.from("knowledge_sources").select(SOURCE_COLUMNS).eq("organization_id", organizationId).eq("id", sourceId).limit(1);
  if (error) throw new Error(`source read: ${code(error)}`);
  return ((data ?? []) as SourceRow[])[0] ?? null;
}

// ── 가리기 ────────────────────────────────────────────────────────────────────

/** 비밀 값 → 자리 표시, 그래도 비밀 꼴이 남은 문장은 통째로 `[…]`(E1 과 같은 규칙). */
function cleanSecrets(text: string, secrets: KbSecretValues): string {
  const replaced = replaceSecretValues(text, secrets);
  return replaced.secretLike ? scrubSecretSentences(replaced.body, [...secrets.wifi, ...secrets.entry]) : replaced.body;
}

type AccessCodeVersion = { id: string; vault_secret_id: string | null; updated_at: string };
type MaskSecrets = { secrets: KbSecretValues; fingerprint: string };

const MASK_FINGERPRINT_LABEL = "foldy-reference-mask-fingerprint-v1";

/** 지문 HMAC 키 — 새 env 없이 서버 전용 비밀에서 용도별로 파생(HKDF). 키 값은 로그하지 않는다. */
function maskFingerprintKey(): Buffer {
  const root = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!root) throw new Error("mask fingerprint key unavailable");
  return Buffer.from(hkdfSync("sha256", root, "", MASK_FINGERPRINT_LABEL, 32));
}

/**
 * 가리기에 쓴 회사 비밀값 묶음의 지문(51a §10-13 판정 ③) — 건물 칸 값(코드 안 기본값 포함) + Vault 출입 번호 줄의 판(id · 비밀 id ·
 * 고친 시각, 값은 DB 밖으로 나오지 않음). 값 자체는 저장 · 로그하지 않는다. 소금 없는 해시면 4자리 출입 번호를 사전 대입으로
 * 맞출 수 있어 서버 비밀 파생 키의 HMAC-SHA256 — 키가 바뀌면 지문이 모두 달라져 한 번 다시 가린다(문제 없음).
 */
export function maskFingerprint(secrets: KbSecretValues, codes: readonly AccessCodeVersion[]): string {
  const hash = createHmac("sha256", maskFingerprintKey()).update("mask_v1");
  for (const value of [...secrets.wifi].sort()) hash.update(`\u0000w\u0001${value}`);
  for (const value of [...secrets.entry].sort()) hash.update(`\u0000e\u0001${value}`);
  for (const row of [...codes].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    hash.update(`\u0000c\u0001${row.id}\u0001${row.vault_secret_id ?? ""}\u0001${row.updated_at}`);
  }
  return hash.digest("hex");
}

/** 지금 비밀값 묶음 + 지문. 읽기 실패는 던진다(부르는 쪽이 mask_unavailable 로). */
async function loadMaskSecrets(service: Service, organizationId: string): Promise<MaskSecrets> {
  const codes = await service
    .from("access_codes")
    .select("id, vault_secret_id, updated_at")
    .eq("organization_id", organizationId)
    .range(0, 49_999);
  if (codes.error) throw new Error(`access code versions read: ${code(codes.error)}`);
  const secrets = await loadKbSecrets(service, organizationId);
  return { secrets, fingerprint: maskFingerprint(secrets, (codes.data ?? []) as AccessCodeVersion[]) };
}

async function maskWith(service: Service, organizationId: string, texts: readonly string[], secrets: KbSecretValues): Promise<string[] | null> {
  if (texts.length === 0) return [];
  let stored: string[];
  try {
    stored = await maskStoredAccessCodes(service, organizationId, texts);
  } catch {
    console.error("[ai-reference] access code mask unavailable");
    return null;
  }
  const all = [...secrets.wifi, ...secrets.entry];
  return stored.map((text) => maskForModel(cleanSecrets(text, secrets), { source: "org", secrets: all }).text);
}

/** 저장 전 가리기 — Vault 가 안 되면 null(대체 가리기로 저장하지 않는다). 순서 · 길이는 입력과 같다. */
export async function maskReferenceTexts(service: Service, organizationId: string, texts: readonly string[]): Promise<string[] | null> {
  if (texts.length === 0) return [];
  return maskWith(service, organizationId, texts, await loadKbSecrets(service, organizationId));
}

/** 이미 가린 글(대목)을 모델 · 임베딩 입력 꼴로. */
function sealChunk(text: string): MaskedText {
  return maskForModel(text, { source: "org" });
}

// ── 대목 쓰기 ─────────────────────────────────────────────────────────────────

type EmbedOutcome = { ok: true; vectors: number[][] } | { ok: false; errorKey: "embed_unavailable" | "consent_required" | "failed" };

/** 묶음마다 보내기 직전에 해외 처리 동의를 다시 본다(51a §12-4). */
async function embedChunks(deps: ReferenceDeps, organizationId: string, chunks: readonly ReferenceChunk[]): Promise<EmbedOutcome> {
  const out: number[][] = [];
  for (let i = 0; i < chunks.length; i += GUEST_AI_CONFIG.embedBatch) {
    const part = chunks.slice(i, i + GUEST_AI_CONFIG.embedBatch);
    const blocked = await overseasBlock(deps.service, organizationId);
    if (blocked) return { ok: false, errorKey: blocked };
    const vectors = await deps.embed(part.map((chunk) => sealChunk(chunk.text)));
    if (!vectors || vectors.length !== part.length) return { ok: false, errorKey: "embed_unavailable" };
    out.push(...vectors);
  }
  return { ok: true, vectors: out };
}

/**
 * 대목 통째로 바꾸기 — `ai_reference_replace_chunks` 한 트랜잭션(지우기 + 넣기 + 자료 줄 성공 · 해시 · 쪽 · 「내용 바뀜」 시각).
 * 실패하면 아무것도 바뀌지 않는다(옛 대목 · 자료 줄 그대로).
 */
async function replaceChunks(
  service: Service,
  organizationId: string,
  source: SourceRow,
  chunks: readonly ReferenceChunk[],
  vectors: readonly number[][],
  input: { hash: string; pages: number | null; now: Date; fingerprint: string },
): Promise<{ ok: true } | { ok: false; errorKey: string }> {
  const model = activeEmbedModel();
  const { error } = await service.rpc("ai_reference_replace_chunks", {
    p_organization_id: organizationId,
    p_source_id: source.id,
    p_chunks: chunks.map((chunk, index) => ({
      ord: chunk.ord,
      page: chunk.page,
      body: chunk.text,
      content_hash: chunk.hash,
      embedding: toVectorLiteral(vectors[index]),
      embed_model: model,
    })),
    p_content_hash: input.hash,
    // 링크는 쪽 · 바이트를 넘기지 않는다(자료 줄 check — 링크는 늘 null).
    p_pages: source.kind === "file" && input.pages !== null ? input.pages : undefined,
    p_now: input.now.toISOString(),
    p_mask_fingerprint: input.fingerprint,
    // 읽기 전에 본 요청 시각 — 그 뒤에 새로 찍힌 요청은 남아 다음 틱이 다시 가린다.
    p_remask_requested_at: source.remask_requested_at ?? undefined,
  });
  if (error) {
    // 최종 쪽으로 회사 한도를 다시 판정 — 넘으면 한 트랜잭션 전체가 취소되고 옛 대목이 남는다.
    const limit = referenceLimitKey(error);
    if (limit) return { ok: false, errorKey: limit };
    console.error("[ai-reference] chunk replace failed", code(error));
    return { ok: false, errorKey: "write_failed" };
  }
  return { ok: true };
}

// ── 읽기 한 번 ────────────────────────────────────────────────────────────────

export type IngestOutcome =
  | { ok: true; changed: boolean; pages: number; chunks: number; readerCostMicroUsd: number }
  | { ok: false; errorKey: string };

/** 쪽별 원문 → 가리기 → 대목 → (내용이 바뀌었으면) 임베딩 → 대목 바꾸기. 상태는 부르는 쪽이 적는다. */
async function storeContent(
  deps: ReferenceDeps,
  source: SourceRow,
  organizationId: string,
  pages: readonly ReferencePage[],
  pageCount: number | null,
): Promise<{ ok: true; changed: boolean; written: boolean; hash: string; chunks: number; fingerprint: string } | { ok: false; errorKey: string }> {
  let mask: MaskSecrets;
  try {
    mask = await loadMaskSecrets(deps.service, organizationId);
  } catch {
    console.error("[ai-reference] mask secrets unavailable");
    return { ok: false, errorKey: "mask_unavailable" };
  }
  const masked = await maskWith(deps.service, organizationId, pages.map((page) => page.text), mask.secrets);
  if (!masked) return { ok: false, errorKey: "mask_unavailable" };
  const chunks = chunkPages(pages.map((page, index) => ({ page: page.page, text: masked[index] })));
  if (chunks.length === 0) return { ok: false, errorKey: "empty" };
  if (chunks.length > REFERENCE_RULES.maxChunksPerSource) return { ok: false, errorKey: "too_much_text" };
  const hash = sourceContentHash(chunks);
  if (hash === source.content_hash) {
    const count = await deps.service
      .from("knowledge_source_chunks")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("source_id", source.id);
    if (!count.error && (count.count ?? 0) > 0) return { ok: true, changed: false, written: false, hash, chunks: count.count ?? 0, fingerprint: mask.fingerprint };
  }
  const previousHash = source.content_hash;
  const embedded = await embedChunks(deps, organizationId, chunks);
  if (!embedded.ok) return embedded;
  const replaced = await replaceChunks(deps.service, organizationId, source, chunks, embedded.vectors, { hash, pages: pageCount, now: deps.now(), fingerprint: mask.fingerprint });
  if (!replaced.ok) return replaced;
  return { ok: true, changed: hash !== previousHash, written: true, hash, chunks: chunks.length, fingerprint: mask.fingerprint };
}

/** 같은 자료를 겹쳐 읽지 않게 — 마지막 시도가 쿨다운 안이면 잡지 못한다. 잡으면 `last_tried_at` 을 지금으로. */
async function claimSource(service: Service, organizationId: string, sourceId: string, now: Date): Promise<boolean> {
  const before = new Date(now.getTime() - REFERENCE_RULES.refreshCooldownMs).toISOString();
  const { data, error } = await service
    .from("knowledge_sources")
    .update({ last_tried_at: now.toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", sourceId)
    .or(`last_tried_at.is.null,last_tried_at.lt.${before}`)
    .select("id");
  if (error) {
    console.error("[ai-reference] claim failed", code(error));
    return false;
  }
  return ((data ?? []) as unknown[]).length > 0;
}

async function writeState(
  deps: ReferenceDeps,
  organizationId: string,
  source: SourceRow,
  outcome: { ok: true; hash: string; pages?: number; raw?: string } | { ok: false; errorKey: string },
): Promise<void> {
  // 동의를 거둬서 안 읽은 것은 자료 탓이 아니다 — 읽어 둔 자료는 「확인 필요 · 7일 뒤 사용 안 함」으로 보내지 않는다(51a §12-4).
  if (!outcome.ok && outcome.errorKey === "consent_required" && source.last_ok_at) return;
  const state = nextSourceState(source as SourceState, outcome.ok ? { ok: true } : outcome, deps.now());
  const patch: { content_hash?: string; pages?: number; raw_sha256?: string } & typeof state = { ...state };
  if (outcome.ok) {
    patch.content_hash = outcome.hash;
    if (outcome.raw) patch.raw_sha256 = outcome.raw;
    if (source.kind === "file" && outcome.pages !== undefined) patch.pages = outcome.pages;
  }
  const { error } = await deps.service.from("knowledge_sources").update(patch).eq("organization_id", organizationId).eq("id", source.id);
  if (error) console.error("[ai-reference] source state write failed", code(error));
}

function rawSha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * 받은 원본(가리기 전 바이트)이 지난 성공 때와 같으면 대목 수, 아니면 null. 지난 읽기가 성공(active)이고 대목이 남아 있을 때만
 * 건너뛴다 — 실패 · 중단 · 첫 읽기(processing)는 다시 읽는다. 사람이 누른 「지금 다시 읽기」도 같다(같은 원본 = 같은 결과).
 * 비밀값 지문이 다르거나 다시 가리기 요청이 있으면(51a §10-13 판정 ③) 원본을 다시 꺼내지 않고 **저장된 대목만** 다시 가린다 —
 * 스캔 자료도 Claude 를 다시 부르지 않는다(비용 = 바뀐 대목의 임베딩뿐). 다시 가리기를 못 하면 null(전체 다시 읽기).
 */
async function unchangedRawChunks(deps: ReferenceDeps, organizationId: string, source: SourceRow, raw: string): Promise<number | null> {
  if (source.status !== "active" || source.last_error_key || !source.content_hash || source.raw_sha256 !== raw) return null;
  const count = await deps.service
    .from("knowledge_source_chunks")
    .select("id", { count: "exact", head: true })
    .eq("organization_id", organizationId)
    .eq("source_id", source.id);
  if (count.error || (count.count ?? 0) === 0) return null;
  const remasked = await remaskStoredChunks(deps, organizationId, source);
  return remasked.ok ? (count.count ?? 0) : null;
}

type StoredChunkRow = { id: string; ord: number; page: number | null; body: string; content_hash: string };

/**
 * 저장된 대목만 지금 비밀값으로 다시 가리기 — 지문이 같고 요청이 없으면 아무것도 하지 않는다. 바뀐 대목만 다시 임베딩 · 고치고
 * `ai_reference_finish_remask` 로 지문 저장 · 읽기 전에 본 요청 비우기. 원본 다시 받기 · Claude 읽기 없음.
 */
async function remaskStoredChunks(
  deps: ReferenceDeps,
  organizationId: string,
  source: SourceRow,
): Promise<{ ok: true; changedChunks: number } | { ok: false; errorKey: string }> {
  let mask: MaskSecrets;
  try {
    mask = await loadMaskSecrets(deps.service, organizationId);
  } catch {
    console.error("[ai-reference] mask secrets unavailable");
    return { ok: false, errorKey: "mask_unavailable" };
  }
  if (mask.fingerprint === source.mask_fingerprint && !source.remask_requested_at) return { ok: true, changedChunks: 0 };
  const listed = await deps.service
    .from("knowledge_source_chunks")
    .select("id, ord, page, body, content_hash")
    .eq("organization_id", organizationId)
    .eq("source_id", source.id)
    .order("ord", { ascending: true })
    .range(0, REFERENCE_RULES.maxChunksPerSource - 1);
  if (listed.error) return { ok: false, errorKey: "write_failed" };
  const rows = (listed.data ?? []) as StoredChunkRow[];
  const masked = await maskWith(deps.service, organizationId, rows.map((row) => row.body), mask.secrets);
  if (!masked) return { ok: false, errorKey: "mask_unavailable" };
  const next: ReferenceChunk[] = rows.map((row, index) => ({ ord: row.ord, page: row.page, text: masked[index], hash: contentHash(masked[index]) }));
  const changed = next.map((chunk, index) => ({ chunk, row: rows[index] })).filter(({ chunk, row }) => chunk.text !== row.body);
  if (changed.length > 0) {
    const embedded = await embedChunks(deps, organizationId, changed.map(({ chunk }) => chunk));
    if (!embedded.ok) return embedded;
    const model = activeEmbedModel();
    for (const [index, { chunk, row }] of changed.entries()) {
      // 읽어 둔 본문일 때만 고친다 — 그 사이 다른 읽기가 대목을 바꿨으면(0줄) 옛 본문으로 덮지 않고 실패.
      const updated = await deps.service
        .from("knowledge_source_chunks")
        .update({ body: chunk.text, content_hash: chunk.hash, embedding: toVectorLiteral(embedded.vectors[index]), embed_model: model })
        .eq("organization_id", organizationId)
        .eq("id", row.id)
        .eq("content_hash", row.content_hash)
        .select("id");
      // 일부만 고쳐졌으면 요청을 비우지 않는다 — 다음 틱이 다시(같은 비밀값이면 같은 결과).
      if (updated.error || ((updated.data ?? []) as unknown[]).length !== 1) {
        if (updated.error) console.error("[ai-reference] remask chunk write failed", code(updated.error));
        return { ok: false, errorKey: "write_failed" };
      }
    }
    // 자료 해시도 새 대목으로 — 다음 다시 읽기가 「내용 바뀜」으로 잘못 보지 않게(content_changed_at 은 그대로). 읽어 둔 해시일 때만.
    if (!source.content_hash) return { ok: false, errorKey: "write_failed" };
    const hashed = await deps.service
      .from("knowledge_sources")
      .update({ content_hash: sourceContentHash(next) })
      .eq("organization_id", organizationId)
      .eq("id", source.id)
      .eq("content_hash", source.content_hash)
      .select("id");
    if (hashed.error || ((hashed.data ?? []) as unknown[]).length !== 1) {
      if (hashed.error) console.error("[ai-reference] remask hash write failed", code(hashed.error));
      return { ok: false, errorKey: "write_failed" };
    }
  }
  const finished = await deps.service.rpc("ai_reference_finish_remask", {
    p_organization_id: organizationId,
    p_source_id: source.id,
    p_mask_fingerprint: mask.fingerprint,
    // 요청 없이 지문만 다르면(코드 안 기본값이 바뀜) 비울 요청이 없다 — 가장 이른 시각으로 지문만 적는다.
    p_remask_requested_at: source.remask_requested_at ?? new Date(0).toISOString(),
  });
  if (finished.error) {
    console.error("[ai-reference] remask finish failed", code(finished.error));
    return { ok: false, errorKey: "write_failed" };
  }
  return { ok: true, changedChunks: changed.length };
}

/** 성공 마무리 — 대목을 RPC 로 바꿨으면 원본 해시만, 아니면 상태와 함께. */
async function finishOk(deps: ReferenceDeps, organizationId: string, source: SourceRow, stored: { written: boolean; hash: string; fingerprint: string }, raw: string, pages?: number): Promise<void> {
  if (!stored.written) {
    await writeState(deps, organizationId, source, { ok: true, hash: stored.hash, pages, raw });
    // 대목은 그대로(새로 가려도 같은 글) — 지문 · 읽기 전에 본 요청만 마무리.
    if (stored.fingerprint !== source.mask_fingerprint || source.remask_requested_at) {
      const { error } = await deps.service.rpc("ai_reference_finish_remask", {
        p_organization_id: organizationId,
        p_source_id: source.id,
        p_mask_fingerprint: stored.fingerprint,
        p_remask_requested_at: source.remask_requested_at ?? new Date(0).toISOString(),
      });
      if (error) console.error("[ai-reference] mask fingerprint write failed", code(error));
    }
    return;
  }
  const { error } = await deps.service.from("knowledge_sources").update({ raw_sha256: raw }).eq("organization_id", organizationId).eq("id", source.id);
  if (error) console.error("[ai-reference] raw hash write failed", code(error));
}

/** 쪽 예약 — 늘 때만 적는다(DB 트리거는 늘 때만 판정). 거절이면 한도 키, 다른 쓰기 실패면 `write_failed`. */
async function reservePages(service: Service, organizationId: string, source: SourceRow, pages: number): Promise<string | null> {
  if (source.pages !== null && pages <= Number(source.pages)) return null;
  const { error } = await service.from("knowledge_sources").update({ pages }).eq("organization_id", organizationId).eq("id", source.id);
  if (!error) return null;
  return referenceLimitKey(error) ?? "write_failed";
}

/** 파일 읽기 — 저장소에서 받아 꺼내기 · 쪽 한도 · 가리기 · 저장. 파일 올린 뒤(`after`) · 「지금 다시 읽기」가 부른다. */
export async function ingestFile(deps: ReferenceDeps, organizationId: string, sourceId: string): Promise<IngestOutcome> {
  const source = await loadSource(deps.service, organizationId, sourceId);
  if (!source || source.kind !== "file" || !source.storage_path || !isReferenceFileMime(source.mime)) return { ok: false, errorKey: "not_found" };
  if (!(await claimSource(deps.service, organizationId, sourceId, deps.now()))) return { ok: false, errorKey: "busy" };
  const previousPages = source.pages;
  let reserved = false;
  const reserve = async (pages: number): Promise<string | null> => {
    const rejected = await reservePages(deps.service, organizationId, { ...source, pages: previousPages }, pages);
    if (!rejected && (previousPages === null || pages > Number(previousPages))) reserved = true;
    return rejected;
  };
  const fail = async (errorKey: string): Promise<IngestOutcome> => {
    // 실패한 읽기의 쪽 예약은 되돌린다(첫 읽기 = null · 다시 읽기 = 이전 성공 값). 줄이는 고치기는 트리거가 판정하지 않는다.
    if (reserved) {
      const { error } = await deps.service.from("knowledge_sources").update({ pages: previousPages }).eq("organization_id", organizationId).eq("id", source.id);
      if (error) console.error("[ai-reference] page reservation rollback failed", code(error));
    }
    await writeState(deps, organizationId, source, { ok: false, errorKey });
    return { ok: false, errorKey };
  };
  try {
    const { limits } = await loadReferenceSettings(deps.service, organizationId);
    const download = await deps.service.storage.from(REFERENCE_BUCKET).download(source.storage_path);
    if (download.error || !download.data) return fail("download_failed");
    const bytes = new Uint8Array(await download.data.arrayBuffer());
    if (bytes.byteLength > limits.fileMaxBytes) return fail("file_too_large");
    const raw = rawSha256(bytes);
    const sameChunks = await unchangedRawChunks(deps, organizationId, source, raw);
    if (sameChunks !== null) {
      await writeState(deps, organizationId, source, { ok: true, hash: source.content_hash as string });
      return { ok: true, changed: false, pages: source.pages ?? 0, chunks: sameChunks, readerCostMicroUsd: 0 };
    }
    // 글자 층 없는 PDF · 그림은 Claude 를 부르기 전에 쪽을 예약한다(거절이면 비용 0).
    const metered = meteredReader(deps, organizationId);
    let pageRejected: string | null = null;
    const reader: DocumentReader = async (input) => {
      pageRejected = await reserve(input.kind === "pdf" ? input.pages : 1);
      if (pageRejected) return { ok: false, error: "reader_deferred", ...NO_USAGE };
      return metered(input);
    };
    const extracted = await extractReferenceText(bytes, source.mime, { maxPages: limits.fileMaxPages, reader });
    if (pageRejected) return fail(pageRejected);
    if (!extracted.ok) return fail(extracted.error === "too_many_pages" ? "file_too_many_pages" : extracted.error);
    const usage = await loadReferenceUsage(deps.service, organizationId, sourceId);
    const limitError = checkFilePages({ usage, limits, pages: extracted.pageCount });
    if (limitError) return fail(limitError);
    // 쪽 예약 — 임베딩 전에 pages 를 먼저 적는다. DB 트리거가 회사 잠금 안에서 동시 읽기까지 세어 판정(넘으면 비용 0 으로 멈춤).
    const pageLimit = await reserve(extracted.pageCount);
    if (pageLimit) return fail(pageLimit);
    const stored = await storeContent(deps, source, organizationId, extracted.pages, extracted.pageCount);
    if (!stored.ok) return fail(stored.errorKey);
    await finishOk(deps, organizationId, source, stored, raw, extracted.pageCount);
    return { ok: true, changed: stored.changed, pages: extracted.pageCount, chunks: stored.chunks, readerCostMicroUsd: extracted.readerCostMicroUsd };
  } catch (error) {
    console.error("[ai-reference] file ingest threw", error instanceof Error ? error.name : "unknown");
    return fail("failed");
  }
}

/** 링크 읽기 — 안전 읽기(`safeFetch`) → 꺼내기 → 가리기 → 저장. 실패하면 마지막 내용 유지 + warning/fail_since. */
export async function refreshLink(deps: ReferenceDeps, organizationId: string, sourceId: string, deadline?: number): Promise<IngestOutcome> {
  const source = await loadSource(deps.service, organizationId, sourceId);
  if (!source || source.kind !== "link" || !source.url) return { ok: false, errorKey: "not_found" };
  if (!(await claimSource(deps.service, organizationId, sourceId, deps.now()))) return { ok: false, errorKey: "busy" };
  const fail = async (errorKey: string): Promise<IngestOutcome> => {
    await writeState(deps, organizationId, source, { ok: false, errorKey });
    return { ok: false, errorKey };
  };
  try {
    const fetched = await deps.fetchUrl(source.url);
    if (!fetched.ok) return fail(fetched.error);
    const raw = rawSha256(fetched.bytes);
    const sameChunks = await unchangedRawChunks(deps, organizationId, source, raw);
    if (sameChunks !== null) {
      await writeState(deps, organizationId, source, { ok: true, hash: source.content_hash as string });
      return { ok: true, changed: false, pages: source.pages ?? 1, chunks: sameChunks, readerCostMicroUsd: 0 };
    }
    const { limits } = await loadReferenceSettings(deps.service, organizationId);
    const mime: ExtractMime = fetched.contentType;
    const extracted = await extractReferenceText(fetched.bytes, mime, { maxPages: limits.fileMaxPages, reader: meteredReader(deps, organizationId, deadline), charset: fetched.charset });
    // 틱(60초)에서는 Claude 읽기(최대 120초)를 시작하지 않는다 — 마지막 내용 · 상태를 그대로 두고 건너뜀(「지금 다시 읽기」가 읽는다).
    if (!extracted.ok && extracted.error === "reader_deferred") return { ok: false, errorKey: "reader_deferred" };
    if (!extracted.ok) return fail(extracted.error);
    const stored = await storeContent(deps, source, organizationId, extracted.pages, null);
    if (!stored.ok) return fail(stored.errorKey);
    await finishOk(deps, organizationId, source, stored, raw);
    return { ok: true, changed: stored.changed, pages: extracted.pageCount, chunks: stored.chunks, readerCostMicroUsd: extracted.readerCostMicroUsd };
  } catch (error) {
    console.error("[ai-reference] link refresh threw", error instanceof Error ? error.name : "unknown");
    return fail("failed");
  }
}

// ── 실행 기록(ai_import_jobs) ────────────────────────────────────────────────

type JobKind = "file" | "link" | "reference_refresh";

async function insertJob(
  service: Service,
  input: { organizationId: string; kind: JobKind; trigger: "daily" | "manual"; runDate: string; attempt: number; actorUserId: string | null; now: Date },
): Promise<{ ok: true; jobId: string } | { ok: false; conflict: boolean }> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .insert({
      organization_id: input.organizationId,
      kind: input.kind,
      status: "running",
      trigger: input.trigger,
      run_date: input.runDate,
      attempt: input.attempt,
      started_at: input.now.toISOString(),
      created_by: input.actorUserId,
    })
    .select("id")
    .single();
  if (error) {
    if (error.code !== "23505") console.error("[ai-reference] job insert failed", code(error));
    return { ok: false, conflict: error.code === "23505" };
  }
  return { ok: true, jobId: (data as { id: string }).id };
}

type JobItem = { sourceId: string; kind: "file" | "link"; outcome: IngestOutcome; hash?: string | null };

function itemRow(organizationId: string, jobId: string, item: JobItem) {
  const { outcome } = item;
  return {
    organization_id: organizationId,
    job_id: jobId,
    source_kind: item.kind === "file" ? ("reference_file" as const) : ("reference_link" as const),
    source_id: item.sourceId,
    item_key: item.sourceId,
    outcome: outcome.ok
      ? outcome.changed
        ? ("imported" as const)
        : ("skipped" as const)
      : outcome.errorKey === "deferred"
        ? ("deferred" as const)
        : outcome.errorKey === "reader_deferred"
          ? ("skipped" as const)
          : ("failed" as const),
    reason_key: outcome.ok ? (outcome.changed ? null : "unchanged") : outcome.errorKey,
    content_hash: item.hash ?? null,
  };
}

async function finishJob(
  service: Service,
  organizationId: string,
  jobId: string,
  items: readonly JobItem[],
  patch: { status: "done" | "failed" | "cancelled"; errorCode: string | null; now: Date },
): Promise<void> {
  for (let i = 0; i < items.length; i += 200) {
    const { error } = await service.from("ai_import_job_items").insert(items.slice(i, i + 200).map((item) => itemRow(organizationId, jobId, item)));
    if (error) console.error("[ai-reference] job items insert failed", code(error));
  }
  const count = (pred: (item: JobItem) => boolean) => items.filter(pred).length;
  const { error } = await service
    .from("ai_import_jobs")
    .update({
      status: patch.status,
      error_code: patch.errorCode,
      imported_count: count((item) => item.outcome.ok && item.outcome.changed),
      skipped_count: count((item) => (item.outcome.ok && !item.outcome.changed) || (!item.outcome.ok && item.outcome.errorKey === "reader_deferred")),
      failed_count: count((item) => !item.outcome.ok && item.outcome.errorKey !== "deferred" && item.outcome.errorKey !== "reader_deferred"),
      deferred_count: count((item) => !item.outcome.ok && item.outcome.errorKey === "deferred"),
      finished_at: patch.now.toISOString(),
    })
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    .in("status", ["queued", "running"]);
  if (error) console.error("[ai-reference] job finish failed", code(error));
}

async function touchJob(service: Service, organizationId: string, jobId: string): Promise<void> {
  const { error } = await service
    .from("ai_import_jobs")
    .update({ updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    .in("status", ["queued", "running"]);
  if (error) console.error("[ai-reference] heartbeat failed", code(error));
}

/** 읽지 않기 — 처음 읽기였으면 「읽는 중」으로 남지 않게 이유를 적는다. */
async function refuseManual(deps: ReferenceDeps, input: { organizationId: string; sourceId: string }, errorKey: string): Promise<IngestOutcome> {
  const source = await loadSource(deps.service, input.organizationId, input.sourceId).catch(() => null);
  if (source) await writeState(deps, input.organizationId, source, { ok: false, errorKey });
  return { ok: false, errorKey };
}

/**
 * 사람이 시작한 읽기 한 번(파일 올림 · 「지금 다시 읽기」 · 링크 추가) — 실행 줄(kind file|link, trigger manual) + 항목 하나를 남긴다
 * (51a §4-6 「읽은 글은 출처 · 읽은 시각과 함께 ai_import_jobs 에」). 액션이 `after()` 로 부른다.
 */
export async function runManualReference(deps: ReferenceDeps, input: { organizationId: string; sourceId: string; kind: "file" | "link"; actorUserId: string | null }): Promise<IngestOutcome> {
  const now = deps.now();
  // 회사 시간대를 못 읽으면 실행 줄 없이 읽기만(시간대를 지어내지 않는다 — 읽기 자체도 같은 설정을 다시 읽고 실패를 남긴다).
  const runDate = await loadReferenceSettings(deps.service, input.organizationId)
    .then((settings) => zonedDate(settings.timezone, now))
    .catch(() => null);
  const job = runDate
    ? await insertJob(deps.service, { organizationId: input.organizationId, kind: input.kind, trigger: "manual", runDate, attempt: 1, actorUserId: input.actorUserId, now })
    : ({ ok: false, conflict: false } as const);
  // 액션이 누른 순간에 봤어도 뒤에서 도는 사이 거뒀을 수 있다 — 내려받기 · 읽기 전에 다시(AI 호출 직전에도 또 본다, 51a §12-4).
  const blocked = await overseasBlock(deps.service, input.organizationId);
  const outcome: IngestOutcome = blocked
    ? await refuseManual(deps, input, blocked)
    : input.kind === "file"
      ? await ingestFile(deps, input.organizationId, input.sourceId)
      : await refreshLink(deps, input.organizationId, input.sourceId);
  await fillEquipmentAfterRead(deps, input.organizationId, input.sourceId, outcome, { auto: false });
  if (job.ok) {
    const source = await loadSource(deps.service, input.organizationId, input.sourceId).catch(() => null);
    await finishJob(deps.service, input.organizationId, job.jobId, [{ sourceId: input.sourceId, kind: input.kind, outcome, hash: source?.content_hash ?? null }], {
      status: outcome.ok ? "done" : "failed",
      errorCode: outcome.ok ? null : outcome.errorKey,
      now: deps.now(),
    });
  }
  return outcome;
}

// ── 매일 다시 읽기(틱) ────────────────────────────────────────────────────────

/** 한 틱에 도는 회사 수 — 링크 읽기가 틱 수명을 다 쓸 수 있어 1곳만. */
export const REFERENCE_REFRESHES_PER_TICK = 1;
/** 한 틱에 정리할 회사 수(SQL 기본 5). 저장소 목록 · 지우기만이라 Claude · 임베딩을 부르지 않는다. */
export const REFERENCE_SWEEPS_PER_TICK = 5;
/** 매일 한 번에 만드는 「자주 쓰인 대목」 후보 상한 — 남은 것은 다음 날(이미 만든 것은 건너뜀). */
const FREQUENT_CANDIDATES_PER_RUN = 20;
/**
 * 링크 하나를 시작하려면 마감까지 이만큼 남아야 한다(받기 10초 + 꺼내기 · 임베딩 · 쓰기). 글자 층 없는 PDF 링크는 틱에서 Claude 를
 * 부르지 않으므로(`reader_deferred`) 이 여유에 Claude 시간은 들어가지 않는다.
 */
const LINK_RESERVE_MS = 20_000;
/** 버려진 올리기(서명 주소만 받고 안 올림) — 이보다 오래 「읽는 중」이고 한 번도 안 읽은 파일 자료는 지운다. */
const ABANDONED_UPLOAD_MS = 24 * 3_600_000;
const SWEEP_MAX = 20;

export type ReferenceDueRow = { organization_id: string; run_date: string; timezone: string };

/** 오늘 06:00(회사 시간대)이 지나고 매일 다시 읽기를 안 한 회사 — SQL `ai_reference_refresh_due_organizations`. 읽기 실패는 빈 목록. */
export async function loadDueReferenceRefreshes(service: Service, limit: number): Promise<ReferenceDueRow[]> {
  try {
    const due = await service.rpc("ai_reference_refresh_due_organizations", { p_limit: limit });
    if (due.error) {
      console.error("[ai-reference] due read failed", code(due.error));
      return [];
    }
    return (due.data ?? []) as ReferenceDueRow[];
  } catch (error) {
    console.error("[ai-reference] due read failed", error instanceof Error ? error.name : "unknown");
    return [];
  }
}

/** 멈춘 실행 줄(틱 · 화면 읽기가 수명 안에 못 끝나고 죽음) — 매일 · 사람 실행(file · link) 모두. */
async function closeStaleJobs(service: Service, organizationId: string, now: Date): Promise<void> {
  const before = new Date(now.getTime() - REFERENCE_RULES.staleJobMinutes * 60_000).toISOString();
  const stale = await service
    .from("ai_import_jobs")
    .select("id, updated_at")
    .eq("organization_id", organizationId)
    .in("kind", ["reference_refresh", "file", "link"])
    .in("status", ["queued", "running"])
    .lt("updated_at", before);
  if (stale.error) return;
  for (const row of (stale.data ?? []) as Array<{ id: string; updated_at: string }>) {
    await service
      .from("ai_import_jobs")
      .update({ status: "failed", error_code: "stale", finished_at: row.updated_at })
      .eq("organization_id", organizationId)
      .eq("id", row.id)
      .in("status", ["queued", "running"]);
  }
}

async function startDailyJob(service: Service, organizationId: string, runDate: string, now: Date): Promise<{ ok: true; jobId: string } | { ok: false; error: "busy" | "already_ran" | "failed" }> {
  await closeStaleJobs(service, organizationId, now);
  const [active, daily] = await Promise.all([
    service.from("ai_import_jobs").select("id").eq("organization_id", organizationId).eq("kind", "reference_refresh").in("status", ["queued", "running"]).limit(1),
    service
      .from("ai_import_jobs")
      .select("attempt, status, error_code, finished_at, updated_at")
      .eq("organization_id", organizationId)
      .eq("kind", "reference_refresh")
      .eq("trigger", "daily")
      .eq("run_date", runDate),
  ]);
  if (active.error || daily.error) return { ok: false, error: "failed" };
  if ((active.data ?? []).length > 0) return { ok: false, error: "busy" };
  const plan = planReferenceDailyAttempt((daily.data ?? []) as ReferenceDailyJobRow[], now);
  if (!plan.ok) return { ok: false, error: "already_ran" };
  const job = await insertJob(service, { organizationId, kind: "reference_refresh", trigger: "daily", runDate, attempt: plan.attempt, actorUserId: null, now });
  if (!job.ok) return { ok: false, error: job.conflict ? "already_ran" : "failed" };
  return job;
}

/**
 * 멈춘 읽기 회수 — 읽기를 잡은 뒤(`last_tried_at`) 화면 수명(300초) + 여유가 지나도 「읽는 중」인 자료는 읽기 실패로(처음 읽기였으면
 * failed), 오래 「도는 중」인 실행 줄은 failed(stale)로 닫는다. 회사 하나 · 고친 자료 수.
 */
export async function recoverStaleReferences(service: Service, organizationId: string, now: Date): Promise<number> {
  await closeStaleJobs(service, organizationId, now);
  const before = new Date(now.getTime() - REFERENCE_RULES.staleJobMinutes * 60_000).toISOString();
  const stuck = await service
    .from("knowledge_sources")
    .select(SOURCE_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("status", "processing")
    .not("last_tried_at", "is", null)
    .lt("last_tried_at", before)
    .limit(SWEEP_MAX);
  if (stuck.error) return 0;
  let fixed = 0;
  for (const source of (stuck.data ?? []) as SourceRow[]) {
    const state = nextSourceState(source as SourceState, { ok: false, errorKey: "read_interrupted" }, now);
    const { error } = await service
      .from("knowledge_sources")
      .update(state)
      .eq("organization_id", organizationId)
      .eq("id", source.id)
      .eq("status", "processing")
      .lt("last_tried_at", before);
    if (!error) fixed += 1;
  }
  return fixed;
}

export type ReferenceSweepDueRow = { organization_id: string; run_date: string };

/** 오늘(회사 날짜) 정리할 회사 — SQL `ai_reference_sweep_due_organizations`(파일 자료나 버킷 파일이 있는 모든 회사). 실패는 빈 목록. */
export async function loadDueReferenceSweeps(service: Service, limit: number): Promise<ReferenceSweepDueRow[]> {
  try {
    const due = await service.rpc("ai_reference_sweep_due_organizations", { p_limit: limit });
    if (due.error) {
      console.error("[ai-reference] sweep due read failed", code(due.error));
      return [];
    }
    return Array.isArray(due.data) ? (due.data as ReferenceSweepDueRow[]) : [];
  } catch (error) {
    console.error("[ai-reference] sweep due read failed", error instanceof Error ? error.name : "unknown");
    return [];
  }
}

/** 하루 한 번 정리 — 회사마다 정리 줄을 잡고(겹침 없음) 버려진 올리기 · 남은 파일 · 멈춘 읽기를 치운다. 마감이 지나면 남은 회사는 다음 틱. */
export async function runDueReferenceSweeps(
  service: Service,
  rows: readonly ReferenceSweepDueRow[],
  deadline: number,
  now: () => Date = () => new Date(),
): Promise<Array<{ organizationId: string; result: "done" | "claimed_elsewhere" | "failed"; removed?: number }>> {
  const out: Array<{ organizationId: string; result: "done" | "claimed_elsewhere" | "failed"; removed?: number }> = [];
  for (const row of rows) {
    if (Date.now() > deadline) break;
    const organizationId = row.organization_id;
    const claim = await service
      .from("knowledge_source_sweeps")
      .upsert({ organization_id: organizationId, run_date: row.run_date, started_at: now().toISOString() }, { onConflict: "organization_id,run_date", ignoreDuplicates: true })
      .select("organization_id");
    if (claim.error) {
      console.error("[ai-reference] sweep claim failed", code(claim.error));
      out.push({ organizationId, result: "failed" });
      continue;
    }
    if (((claim.data ?? []) as unknown[]).length === 0) {
      out.push({ organizationId, result: "claimed_elsewhere" });
      continue;
    }
    try {
      await recoverStaleReferences(service, organizationId, now());
      const removed = await sweepReferenceStorage(service, organizationId, now());
      const { error } = await service
        .from("knowledge_source_sweeps")
        .update({ finished_at: now().toISOString(), removed_count: Math.min(removed, 100_000) })
        .eq("organization_id", organizationId)
        .eq("run_date", row.run_date);
      if (error) console.error("[ai-reference] sweep finish failed", code(error));
      out.push({ organizationId, result: "done", removed });
    } catch (error) {
      console.error("[ai-reference] sweep threw", error instanceof Error ? error.name : "unknown");
      out.push({ organizationId, result: "failed" });
    }
  }
  return out;
}

/**
 * 지워진 자료의 남은 파일(건물이 지워지면 자료 줄만 cascade 로 사라진다) · 버려진 올리기를 치운다. 회사 폴더만 · 한 번에 20개까지.
 */
export async function sweepReferenceStorage(service: Service, organizationId: string, now: Date): Promise<number> {
  let removed = 0;
  const abandonedBefore = new Date(now.getTime() - ABANDONED_UPLOAD_MS).toISOString();
  const abandoned = await service
    .from("knowledge_sources")
    .select("id, storage_path")
    .eq("organization_id", organizationId)
    .eq("kind", "file")
    .eq("status", "processing")
    .is("last_tried_at", null)
    .lt("created_at", abandonedBefore)
    .limit(SWEEP_MAX);
  for (const row of (abandoned.data ?? []) as Array<{ id: string; storage_path: string | null }>) {
    if (row.storage_path) await service.storage.from(REFERENCE_BUCKET).remove([row.storage_path]);
    await service.from("knowledge_sources").delete().eq("organization_id", organizationId).eq("id", row.id);
    removed += 1;
  }
  const [folders, sources] = await Promise.all([
    service.storage.from(REFERENCE_BUCKET).list(organizationId, { limit: 1000 }),
    service.from("knowledge_sources").select("id").eq("organization_id", organizationId).eq("kind", "file").range(0, 9999),
  ]);
  if (folders.error || sources.error) return removed;
  const known = new Set(((sources.data ?? []) as Array<{ id: string }>).map((row) => row.id));
  const orphans = (folders.data ?? []).map((entry) => entry.name).filter((name) => !known.has(name)).slice(0, SWEEP_MAX);
  for (const folder of orphans) {
    const listed = await service.storage.from(REFERENCE_BUCKET).list(`${organizationId}/${folder}`, { limit: 100 });
    const paths = (listed.data ?? []).filter((entry) => entry.name).map((entry) => `${organizationId}/${folder}/${entry.name}`);
    if (paths.length === 0) continue;
    const { error } = await service.storage.from(REFERENCE_BUCKET).remove(paths);
    if (!error) removed += paths.length;
  }
  return removed;
}

/** 틱이 부른다 — 회사 1곳의 「매일」 링크를 남은 시간 안에서 읽는다. 시간이 모자라 못 읽은 링크는 「미룸」(deferred). */
/**
 * 「30일 3번」(51a §10-15) — 지난 30일(시험 실행 제외) 판정 근거 · 「자료와 다름」으로 3번 넘게 기록된 대목(내용 해시)을
 * KB 후보(`reference_frequent`, 승인 대기)로 만든다. 글은 저장된 대목 그대로(읽을 때 이미 가림) · 이미 만든 해시는
 * 상태와 상관없이(지운 후보 포함) 다시 만들지 않는다(`source_ref = 'ref:' || 해시` 유일). 대목이 이제 없으면 건너뜀. 만든 수.
 * 판정 기록 직후엔 그 판정의 해시만(`hashes`) 본다 — 매일 링크가 없는 회사도 후보가 생기게. 매일 읽기는 회사 전체를 다시 본다.
 */
export async function proposeFrequentReferenceCandidates(
  service: Service,
  organizationId: string,
  now: Date,
  hashes?: readonly string[],
): Promise<number> {
  if (hashes && hashes.length === 0) return 0;
  const since = new Date(now.getTime() - REFERENCE_RULES.frequentWindowDays * 86_400_000).toISOString();
  const usage = await service.rpc("ai_reference_usage_counts", {
    p_organization_id: organizationId,
    p_since: since,
    p_hashes: hashes ? [...hashes] : undefined,
  });
  if (usage.error) throw new Error(`reference usage read failed: ${code(usage.error)}`);
  const frequent = frequentReferencePassages(
    (usage.data ?? []).map((row) => ({ contentHash: row.content_hash, uses: Number(row.uses) || 0, lastUsedAt: row.last_used_at })),
  );
  if (frequent.length === 0) return 0;

  const refs = frequent.map((count) => frequentCandidateRef(count.contentHash));
  const existing = await service
    .from("knowledge_candidates")
    .select("source_ref")
    .eq("organization_id", organizationId)
    .eq("source", "reference_frequent")
    .in("source_ref", refs);
  if (existing.error) throw new Error(`reference candidates read failed: ${code(existing.error)}`);
  const known = new Set((existing.data ?? []).map((row) => row.source_ref));
  const fresh = frequent.filter((count) => !known.has(frequentCandidateRef(count.contentHash))).slice(0, FREQUENT_CANDIDATES_PER_RUN);
  if (fresh.length === 0) return 0;

  const chunks = await service
    .from("knowledge_source_chunks")
    .select("source_id, body, content_hash, page, ord")
    .eq("organization_id", organizationId)
    .in("content_hash", fresh.map((count) => count.contentHash))
    .order("ord", { ascending: true });
  if (chunks.error) throw new Error(`reference chunks read failed: ${code(chunks.error)}`);
  const chunkRows = chunks.data ?? [];
  const sources = chunkRows.length
    ? await service
        .from("knowledge_sources")
        .select("id, title, scope, building_id, room_id")
        .eq("organization_id", organizationId)
        .in("id", [...new Set(chunkRows.map((row) => row.source_id))])
    : { data: [], error: null };
  if (sources.error) throw new Error(`reference sources read failed: ${code(sources.error)}`);
  const sourceById = new Map((sources.data ?? []).map((row) => [row.id, row]));

  const rows = fresh.flatMap((count) => {
    const chunk = chunkRows.find((row) => row.content_hash === count.contentHash && sourceById.has(row.source_id));
    const source = chunk ? sourceById.get(chunk.source_id) : undefined;
    if (!chunk || !source) return [];
    return [{
      source: "reference_frequent" as const,
      status: "pending" as const,
      source_ref: frequentCandidateRef(count.contentHash),
      content_hash: count.contentHash,
      reference_source_id: source.id,
      building_id: source.scope === "org" ? null : source.building_id,
      room_id: source.scope === "room" ? source.room_id : null,
      topic_key: null,
      draft_body: {
        kind: "reference_passage",
        answer: chunk.body.slice(0, KB_LIMITS.candidateText),
        source_title: source.title,
        page: chunk.page,
        uses: count.uses,
      },
    }];
  });
  if (rows.length === 0) return 0;
  const saved = await service
    .from("knowledge_candidates")
    .upsert(rows.map((row) => ({ ...row, organization_id: organizationId })), {
      onConflict: "organization_id,source,source_ref",
      ignoreDuplicates: true,
    });
  if (saved.error) throw new Error(`reference candidates insert failed: ${code(saved.error)}`);
  return rows.length;
}

/** 매일 다시 읽기를 하면 안 되는 까닭 — 해외 처리 동의(지금 판)가 없거나 AI 가 꺼짐 · 멈춤. 동의 읽기 실패는 던진다. */
async function refreshBlock(service: Service, organizationId: string): Promise<"consent_required" | "ai_disabled" | null> {
  const [consents, on] = await Promise.all([loadAiConsents(service, organizationId), isOrgAiOn(service, organizationId)]);
  return !consentAllows(consents.overseas_processing, "signed") ? "consent_required" : on ? null : "ai_disabled";
}

export async function runDueReferenceRefreshes(
  deps: ReferenceDeps,
  rows: readonly ReferenceDueRow[],
  deadline: number,
): Promise<Array<{ organizationId: string; result: string }>> {
  const out: Array<{ organizationId: string; result: string }> = [];
  for (const row of rows.slice(0, REFERENCE_REFRESHES_PER_TICK)) {
    if (Date.now() > deadline) break;
    const organizationId = row.organization_id;
    let jobId: string | null = null;
    const items: JobItem[] = [];
    try {
      const window = dailyRefreshWindow(row.timezone, deps.now());
      if (window.runDate !== row.run_date || !window.open) {
        out.push({ organizationId, result: "not_due" });
        continue;
      }
      const blocked = await refreshBlock(deps.service, organizationId);
      if (blocked) {
        // SQL 은 글 판을 모른다 — 옛 판 동의 회사가 매 틱 자리를 차지하지 않게 남긴다. 꺼짐 · 멈춤은 SQL 이 다음 틱부터 고르지 않는다.
        if (blocked === "consent_required") await recordDailySkip(deps.service, { organizationId, kind: "reference_refresh", runDate: row.run_date, errorCode: blocked, now: deps.now() });
        out.push({ organizationId, result: blocked });
        continue;
      }
      const job = await startDailyJob(deps.service, organizationId, row.run_date, deps.now());
      if (!job.ok) {
        out.push({ organizationId, result: job.error });
        continue;
      }
      jobId = job.jobId;
      const listed = await deps.service
        .from("knowledge_sources")
        .select(SOURCE_COLUMNS)
        .eq("organization_id", organizationId)
        .eq("kind", "link")
        .eq("refresh_mode", "daily")
        .order("last_tried_at", { ascending: true })
        // 회사 링크 상한(`reference_max_links`)의 최대값(check 1..10000)까지.
        .range(0, 9_999);
      if (listed.error) {
        await finishJob(deps.service, organizationId, job.jobId, [], { status: "failed", errorCode: "start_failed", now: deps.now() });
        out.push({ organizationId, result: "start_failed" });
        continue;
      }
      const due = ((listed.data ?? []) as SourceRow[]).filter((source) => dueForDailyRefresh(source, row.timezone, deps.now()));
      let stopped: Awaited<ReturnType<typeof refreshBlock>> = null;
      for (const source of due) {
        // 링크마다 다시 본다 — 도는 중에 멈추거나 동의를 거두면 남은 링크를 읽지 않는다.
        stopped = await refreshBlock(deps.service, organizationId);
        if (stopped) break;
        if (Date.now() + LINK_RESERVE_MS > deadline) {
          items.push({ sourceId: source.id, kind: "link", outcome: { ok: false, errorKey: "deferred" } });
          continue;
        }
        await touchJob(deps.service, organizationId, job.jobId);
        const outcome = await refreshLink(deps, organizationId, source.id, deadline);
        // 글이 그대로여도 부른다 — 지난 채우기가 실패 · 한도로 못 끝났을 수 있다. 이미 끝낸 글 · 설비 · 객실이면 채우기 쪽이 모델 없이 건너뛴다.
        if (outcome.ok && Date.now() + LINK_RESERVE_MS <= deadline) {
          await fillEquipmentAfterRead(deps, organizationId, source.id, outcome, { auto: true, deadline });
        }
        const after = await loadSource(deps.service, organizationId, source.id).catch(() => null);
        items.push({ sourceId: source.id, kind: "link", outcome, hash: after?.content_hash ?? null });
      }
      stopped ??= await refreshBlock(deps.service, organizationId);
      if (stopped) {
        await finishJob(deps.service, organizationId, job.jobId, items, { status: "cancelled", errorCode: stopped, now: deps.now() });
        out.push({ organizationId, result: stopped });
        continue;
      }
      if (Date.now() + LINK_RESERVE_MS <= deadline) {
        await proposeFrequentReferenceCandidates(deps.service, organizationId, deps.now()).catch((error: unknown) => {
          console.error("[ai-reference] frequent candidates failed", error instanceof Error ? error.message : "unknown");
          return 0;
        });
      }
      // 가리기 · 임베딩을 못 쓴 링크 · 시간이 모자라 미룬 링크가 있으면 같은 날 다시(SQL 다시 하기 목록의 코드로 끝낸다).
      const transient = items.find((item) => !item.outcome.ok && REFERENCE_RETRYABLE_ERRORS.includes(item.outcome.errorKey));
      const deferred = items.some((item) => !item.outcome.ok && item.outcome.errorKey === "deferred");
      const errorCode = transient && !transient.outcome.ok ? transient.outcome.errorKey : deferred ? "deferred" : null;
      await finishJob(deps.service, organizationId, job.jobId, items, { status: errorCode ? "failed" : "done", errorCode, now: deps.now() });
      out.push({ organizationId, result: errorCode ?? "done" });
    } catch (error) {
      console.error("[ai-reference] daily run threw", error instanceof Error ? error.name : "unknown");
      // 잡은 실행 줄은 닫는다(읽은 링크 기록은 남김) — 하던 줄이 남아 다음 실행을 막지 않게. `start_failed` 는 30분 뒤 같은 날 다시 하는 코드.
      if (jobId) {
        await finishJob(deps.service, organizationId, jobId, items, { status: "failed", errorCode: "start_failed", now: deps.now() }).catch((closeError: unknown) => {
          console.error("[ai-reference] job close failed", closeError instanceof Error ? closeError.name : "unknown");
        });
      }
      out.push({ organizationId, result: "failed" });
    }
  }
  return out;
}

// ── 다시 가리기(틱) ───────────────────────────────────────────────────────────

export const REFERENCE_REMASKS_PER_TICK = 5;

/** 비밀값이 바뀌어 다시 가릴 회사 — SQL `ai_reference_remask_due_organizations`. 실패는 빈 목록. */
export async function loadDueReferenceRemasks(service: Service, limit: number): Promise<Array<{ organization_id: string }>> {
  try {
    const due = await service.rpc("ai_reference_remask_due_organizations", { p_limit: limit });
    if (due.error) {
      console.error("[ai-reference] remask due read failed", code(due.error));
      return [];
    }
    return (due.data ?? []) as Array<{ organization_id: string }>;
  } catch {
    return [];
  }
}

/**
 * 다시 가리기 요청이 있는 자료마다 저장된 대목만 다시 가린다(원본 · Claude 없음, 바뀐 대목만 임베딩). 자료를 잡을 때 last_tried_at 을
 * 찍는다(SQL 다시 하기 30분 규칙). 처리 중(processing) 자료는 건너뛰고 요청을 남긴다. 대목이 없는 실패 자료는 지문만 적고 요청을
 * 비운다 — 다음 읽기가 새 비밀값으로 가린다. `sources` = 이번에 잡은 자료 수(0 이면 틱이 다른 갈래로 넘어간다).
 */
export async function runDueReferenceRemasks(
  deps: ReferenceDeps,
  rows: readonly { organization_id: string }[],
  deadline: number,
): Promise<Array<{ organizationId: string; sources: number; failed: number }>> {
  const out: Array<{ organizationId: string; sources: number; failed: number }> = [];
  for (const row of rows.slice(0, REFERENCE_REMASKS_PER_TICK)) {
    if (Date.now() > deadline) break;
    const organizationId = row.organization_id;
    // 해외 처리 동의를 거둔 회사 — 자료를 잡지 않고 요청을 남긴다(다시 동의하면 다음 틱이 이어서 한다, 51a §12-4). SQL 대상에서도 빠진다.
    if (!(await canSendOverseas(deps.service, organizationId))) continue;
    const listed = await deps.service
      .from("knowledge_sources")
      .select(SOURCE_COLUMNS)
      .eq("organization_id", organizationId)
      .not("remask_requested_at", "is", null)
      .order("remask_requested_at", { ascending: true })
      .range(0, 9_999);
    if (listed.error) {
      console.error("[ai-reference] remask list failed", code(listed.error));
      out.push({ organizationId, sources: 0, failed: 1 });
      continue;
    }
    let sources = 0;
    let failed = 0;
    for (const source of (listed.data ?? []) as SourceRow[]) {
      if (Date.now() + LINK_RESERVE_MS > deadline) break;
      // 첫 읽기 · 다시 읽기 도중이면 건드리지 않는다 — 그 읽기가 옛 비밀값으로 가렸을 수 있어 지문을 적거나 요청을 비우면 안 된다.
      if (source.status === "processing") continue;
      if (!(await claimSource(deps.service, organizationId, source.id, deps.now()))) continue;
      sources += 1;
      try {
        const result = await remaskStoredChunks(deps, organizationId, source);
        if (!result.ok) failed += 1;
      } catch {
        console.error("[ai-reference] remask threw");
        failed += 1;
      }
    }
    out.push({ organizationId, sources, failed });
  }
  return out;
}

// ── 검색 ──────────────────────────────────────────────────────────────────────

export type ReferenceHit = {
  chunkId: string;
  sourceId: string;
  title: string;
  kind: "file" | "link";
  scope: "org" | "building" | "room";
  body: string;
  page: number | null;
  contentHash: string;
  similarity: number;
};

/** 질문(가린 글) → 쓸 수 있는 자료의 대목(방 › 건물 › 회사 · 7일 넘은 실패 뺌, SQL 이 정한다). 임베딩을 못 쓰면 빈 목록. */
export async function searchReferences(
  service: Service,
  input: { organizationId: string; buildingId: string | null; roomId: string | null; query: MaskedText; limit?: number; now?: Date },
  embed: (texts: readonly MaskedText[]) => Promise<number[][] | null> = (texts) => embedTexts(texts, "query"),
): Promise<ReferenceHit[]> {
  if (!(await canSendOverseas(service, input.organizationId))) return [];
  const vectors = await embed([input.query]);
  if (!vectors || vectors.length !== 1) return [];
  const { data, error } = await service.rpc("ai_reference_search", {
    p_organization_id: input.organizationId,
    p_building_id: input.buildingId ?? undefined,
    p_room_id: input.roomId ?? undefined,
    p_query_embedding: toVectorLiteral(vectors[0]),
    p_limit: input.limit ?? 8,
    p_now: (input.now ?? new Date()).toISOString(),
  });
  if (error) throw new Error(`reference search failed: ${code(error)}`);
  return (data ?? []).map((row) => ({
    chunkId: row.chunk_id,
    sourceId: row.source_id,
    title: row.title,
    kind: row.kind,
    scope: row.scope,
    body: row.body,
    page: row.page,
    contentHash: row.content_hash,
    similarity: Number(row.similarity) || 0,
  }));
}
