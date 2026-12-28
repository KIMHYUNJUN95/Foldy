/**
 * AI 답장 도우미 — 서버 전용(service_role + 조직 필터 명시). docs/product/49-guest-message-ai-reply-assist.md §8
 *
 * 권한은 부르는 쪽(`src/actions/guest-messages-assist.ts`)이 먼저 본다(보기 + 답장).
 * - 임베딩: Voyage(`VOYAGE_API_KEY`) — 질문은 `query`, 정해 둔 문구는 `document`. 키 · 응답 본문은 로그에 남기지 않는다(상태 코드만).
 * - 초안: Anthropic(`ANTHROPIC_API_KEY`). 생각 깊이 낮게 · JSON 모양 고정(structured output).
 *   지시문 캐시는 걸지 않는다 — 지시문이 캐시 최소 길이(약 1,000 토큰)보다 짧아 효과가 없다. 지시문이 길어지면 그때 건다.
 *   강제 도구 호출(`tool_choice: tool`)은 생각(thinking)과 같이 쓸 수 없어 `output_config.format` 으로 모양을 고정한다.
 * - 모델에 주지 않는 것: 출입 코드 · 와이파이 값(모델은 `{entry_code_room}` · `{wifi}` 만 쓴다), 다른 손님 이름 · 연락처(가리기 뒤).
 * - 채우기: 출입 코드는 코드를 볼 수 있는 사람(`canSeeCodes`)에게만, **지금 예약의 방** 손님용 번호로. 직원용 번호는 넣지 않는다.
 *   방별 비밀번호 저장소(Vault, 51a §10-9)의 방 → 건물 공용 값이 먼저, 없으면 옛 건물 정보 칸. 저장소 값은 초안 만들 때만 꺼낸다(ai_fill 기록).
 * - `GUEST_AI_FAKE=1`: 외부 호출 없이 가짜 숫자 · 고정 초안(로컬 시험).
 */

import "server-only";

import { canSendOverseas, isOrgAiOn, loadDraftProfile, overseasBlock } from "@/lib/ai/org-settings-server";
import { createHash, randomUUID } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { clipMasked, joinMasked, maskForModel, maskedPrompt, type MaskedText } from "@/lib/ai/mask";
import { embedTexts, parseVector } from "@/lib/ai/providers/embeddings";
import { callGuestJsonModel, type ModelUsage } from "@/lib/ai/providers/text-model";
import { buildDraftSystemPrompt } from "@/lib/guest-messages/ai-business-context";
import { getOrgAiBusinessPhrase, getOrgSettings } from "@/lib/org-settings";
import { guestAiCapAllows, isMissingRpcFunctionError, resolveGuestAiCaps, type GuestAiCaps } from "@/lib/org-settings-model";
import {
  assistTextOf,
  assistTopicFlags,
  fillAssistPlaceholders,
  filterChecks,
  guestEntryCodeFor,
  maskPastReply,
  maskQuestion,
  normalizeForCompare,
  pickAssistQuestion,
  sentKindFor,
  similarityOf,
  toVectorLiteral,
  tokyoMonthBounds,
  tokyoMonthsAgoStart,
  stripWifiLabelBeforeToken,
  validateDraftOutput,
  ASSIST_TOKENS,
  MASK,
  PAIR_WINDOW_MS,
  type DraftOutput,
  type ThreadMessage,
} from "@/lib/guest-messages/ai-assist-model";
import {
  ASSIST_LIMITS,
  type AssistDraftResult,
  type AssistEventKind,
  type AssistOverview,
  type AssistSimilar,
  type AssistSuggestion,
  type AssistWrongReason,
} from "@/lib/guest-messages/ai-assist-types";
import {
  FAKE_DRAFT_MODEL,
  GUEST_AI_CONFIG,
  guestAiMonthlyCapMicroUsd,
  activeEmbedModel,
  hasAnthropicKey,
  hasVoyageKey,
  isGuestAiFake,
} from "@/lib/guest-messages/ai-config";
import { maskEntryCodes, MASKED_CODE } from "@/lib/guest-messages/auto-model";
import { loadDraftKnowledge } from "@/lib/guest-messages/ai-draft-knowledge";
import { buildGuestInserts, pickLocalized, type GuestLang } from "@/lib/guest-messages/guest-info-model";
import { loadBuildingGuestInfo, type BuildingGuestInfo } from "@/lib/guest-messages/guest-info-server";
import type { ConversationDbRow } from "@/lib/guest-messages/inbox-server";
import { buildReplyContext } from "@/lib/guest-messages/reply-context-server";
import { savedReplyText } from "@/lib/guest-messages/saved-reply-model";
import { loadSavedReplies, type SavedReply } from "@/lib/guest-messages/saved-replies-server";
import { getDictionary } from "@/lib/i18n";
import { localizeBuildingName, localizeRoomPlaceLabel, getCanonicalPropertyName } from "@/lib/room-label-normalization";
import { nightsBetween, replyBlockReason } from "@/lib/guest-messages/inbox-model";
import type { Database } from "@/types/database";
import { getOrgBuildingCatalog, getOrgBuildingNameSets, getOrgBuildingNames, type BuildingNames } from "@/lib/buildings/catalog";
import { loadGuestAccessValues, maskStoredAccessCodes, type GuestAccessValues } from "@/lib/ai/access-codes-server";

type Client = SupabaseClient<Database>;

export type AssistViewer = { userId: string; lang: GuestLang; canSeeCodes: boolean };

// ── 작은 도구 ─────────────────────────────────────────────────────────────────

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

/** 질문 줄에 저장 · 검색에 쓰는 건물 이름 — 같은 건물이 늘 같은 글이 되게(별칭 · 공백 차이 없이). */
export function canonicalPropertyName(name: string | null | undefined): string | null {
  // 동기라 카탈로그 대신 이름 맞추기 규칙만 — 정식 이름 그대로면 그대로 돌아온다.
  const trimmed = name?.trim();
  return trimmed ? getCanonicalPropertyName(trimmed) : null;
}

/** 이 대화로는 답장을 쓸 수 없다(채널이 답장을 받지 않음) — 도우미도 외부 호출 전에 멈춘다. */
export function assistBlocked(conversation: Pick<ConversationDbRow, "channel">): boolean {
  return replyBlockReason(conversation.channel) !== null;
}

/** 건물 와이파이 이름 · 비밀번호 — 가리기용. */
function wifiValuesOf(building: BuildingGuestInfo | null): string[] {
  if (!building) return [];
  return [building.guestInfo.wifiName, building.guestInfo.wifiPassword].filter((value) => value.trim());
}

/**
 * 건물 칸의 가릴 값: 공용 출입 코드 + 와이파이 이름 · 비밀번호. 방 번호 · 저장소 와이파이는 저장소 안에서 먼저 가린다
 * (`maskStoredAccessCodes`, 51a §10-9) — 이 목록은 그 위에 한 번 더.
 */
export function secretsOf(building: BuildingGuestInfo | null): string[] {
  if (!building) return [];
  return [...building.sharedAccess.map((access) => access.code), ...wifiValuesOf(building)].filter((code) => code.trim());
}

/** 저장소 값(방 › 건물 공용) → 없을 때만, 그 건물에 방 번호 줄이 없으면 손님용 공용 번호. 저장소를 못 읽었으면 null. */
function storedOrSharedEntryCode(prepared: Pick<Prepared, "stored" | "building">): string | null {
  if (!prepared.stored) return null;
  if (prepared.stored.entryCode) return prepared.stored.entryCode;
  return prepared.stored.buildingHasRoomEntries ? null : guestEntryCodeFor(prepared.building);
}

const hideSecrets = (text: string, secrets: readonly string[]) => maskEntryCodes(text, secrets).split(MASKED_CODE).join(MASK);

function cosine(a: readonly number[], b: readonly number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

// ── 대화 · 질문 ───────────────────────────────────────────────────────────────

/** 최근 손님 · 우리 말(시간 오름차순). 내부 메모 · 시스템 줄은 뺀다. */
export async function loadRecentThread(db: Client, organizationId: string, conversationId: string, limit = 40): Promise<ThreadMessage[]> {
  const { data, error } = await db
    .from("guest_messages")
    .select("id, direction, body, sent_at")
    .eq("organization_id", organizationId)
    .eq("conversation_id", conversationId)
    .in("direction", ["guest", "host"])
    .order("sent_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`messages read failed: ${error.code ?? "unknown"}`);
  return ((data ?? []) as ThreadMessage[]).slice().reverse();
}

type PairEmbedding = { literal: string; vector: number[] };

/**
 * DB 에 남기지 못하는 질문 숫자의 짧은 기억 — 지난 대화 동의를 거둔 회사는 guest_reply_pairs 에 아무것도 남기지 않는다(51a §12-4).
 * 열쇠는 회사 · 메시지 · 모델 · 글의 해시, 값은 숫자만(글은 들고 있지 않다). 이 서버 메모리에만 · 30분 · 200개.
 */
const QUESTION_CACHE_MAX = 200;
const QUESTION_CACHE_TTL_MS = 30 * 60_000;
const questionVectors = new Map<string, { vector: number[]; until: number }>();

function questionCacheKey(organizationId: string, question: ThreadMessage): string {
  return sha256([organizationId, question.id, activeEmbedModel(), question.body ?? ""].join("\n"));
}

function readQuestionVector(key: string): number[] | null {
  const hit = questionVectors.get(key);
  if (!hit) return null;
  questionVectors.delete(key);
  if (hit.until <= Date.now()) return null;
  questionVectors.set(key, hit);
  return hit.vector;
}

function rememberQuestionVector(key: string, vector: number[]): void {
  questionVectors.set(key, { vector, until: Date.now() + QUESTION_CACHE_TTL_MS });
  // Map 은 넣은 순서 — 맨 앞이 가장 오래 안 쓴 것.
  for (const oldest of questionVectors.keys()) {
    if (questionVectors.size <= QUESTION_CACHE_MAX) break;
    questionVectors.delete(oldest);
  }
}

/**
 * 질문 줄 준비 — 이미 같은 모델로 바꿔 둔 줄이 있으면 그 숫자, 없으면 바꿔서 저장(답은 비워 둠 — 보낼 때 · 백필이 채운다).
 * 저장 실패(표 없음 등)는 숫자만 돌려준다(검색은 계속).
 */
export async function ensureQuestionEmbedding(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  question: ThreadMessage,
  codes: readonly string[],
  reservationNumbers: readonly string[],
): Promise<PairEmbedding | null> {
  const existing = await db
    .from("guest_reply_pairs")
    .select("id, embedding, embed_model")
    .eq("organization_id", organizationId)
    .eq("question_message_id", question.id)
    .maybeSingle();
  if (existing.error) throw new Error(`pairs read failed: ${existing.error.code ?? "unknown"}`);
  const row = existing.data as { id: string; embedding: unknown; embed_model: string | null } | null;
  // 같은 메시지 · 같은 모델 숫자가 있으면 다시 바꾸지도 쓰지도 않는다(대화를 열 때마다 Voyage · 쓰기가 생기지 않게).
  const stored = row && row.embed_model === activeEmbedModel() ? parseVector(row.embedding) : null;
  if (stored && stored.length === GUEST_AI_CONFIG.embedDim) return { literal: toVectorLiteral(stored), vector: stored };

  const cacheKey = questionCacheKey(organizationId, question);
  const cached = readQuestionVector(cacheKey);
  if (cached) return { literal: toVectorLiteral(cached), vector: cached };
  if (!(await canSendOverseas(db, organizationId))) return null;

  const questionText = maskQuestion(assistTextOf(question.body), codes, [conversation.guest_name]);
  const vectors = await embedTexts(
    [maskForModel(questionText, { source: "guest", secrets: codes, names: [conversation.guest_name], reservationNumbers })],
    "query",
  );
  if (!vectors) return null;
  const vector = vectors[0];
  const literal = toVectorLiteral(vector);
  // 지난 대화 동의를 거둔 회사면 DB 트리거(`ai_past_material_guard_insert`)가 이 줄을 조용히 버린다 — 이번 초안의 검색에만 쓰고 남기지 않는다(51a §12-4).
  const saved = await db.from("guest_reply_pairs").upsert(
    {
      organization_id: organizationId,
      question_message_id: question.id,
      conversation_id: conversation.id,
      property_name: canonicalPropertyName(conversation.property_name),
      asked_at: question.sent_at,
      question_text: questionText,
      embedding: literal,
      embed_model: activeEmbedModel(),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "question_message_id" },
  ).select("id");
  if (saved.error) console.error("[guest-ai] pair save failed", { code: saved.error.code });
  // 남지 않았으면(위 트리거 · 저장 실패) 대화를 열 때마다 다시 Voyage 를 부르지 않게 잠깐만 기억한다.
  if (saved.error || ((saved.data ?? []) as unknown[]).length === 0) rememberQuestionVector(cacheKey, vector);
  return { literal, vector };
}

// ── 정해 둔 문구 ──────────────────────────────────────────────────────────────

function savedReplyEmbedText(reply: SavedReply): MaskedText {
  const text = [reply.title, reply.bodies.ko, reply.bodies.ja, reply.bodies.en].map((part) => part.trim()).filter(Boolean).join("\n");
  return maskForModel(text, { source: "org" });
}

function savedReplyHash(reply: SavedReply): string {
  return sha256([activeEmbedModel(), reply.title, reply.bodies.ko, reply.bodies.ja, reply.bodies.en].join("\n")).slice(0, 32);
}

/** 문구 뜻 숫자 — 글이 바뀐 것(해시 다름) · 없는 것만 다시 만든다. 실패하면 있는 것만. */
export async function savedReplyVectors(db: Client, organizationId: string, replies: readonly SavedReply[]): Promise<Map<string, number[]>> {
  const vectors = new Map<string, number[]>();
  if (replies.length === 0) return vectors;
  const { data, error } = await db
    .from("guest_saved_reply_embeddings")
    .select("saved_reply_id, body_hash, embedding")
    .eq("organization_id", organizationId);
  if (error) throw new Error(`saved reply embeddings read failed: ${error.code ?? "unknown"}`);
  const stored = new Map(
    ((data ?? []) as Array<{ saved_reply_id: string; body_hash: string; embedding: unknown }>).map((row) => [row.saved_reply_id, row]),
  );
  const stale: SavedReply[] = [];
  for (const reply of replies) {
    const row = stored.get(reply.id);
    const vector = row && row.body_hash === savedReplyHash(reply) ? parseVector(row.embedding) : null;
    if (vector) vectors.set(reply.id, vector);
    else stale.push(reply);
  }
  for (let start = 0; start < stale.length; start += GUEST_AI_CONFIG.embedBatch) {
    const part = stale.slice(start, start + GUEST_AI_CONFIG.embedBatch);
    // 해외 처리 동의를 거둔 회사 — 저장된 답장은 그대로 두고 숫자만 안 만든다. 다시 동의하면 다음 검색이 빠진 것부터 채운다(51a §12-4).
    if (!(await canSendOverseas(db, organizationId))) break;
    const made = await embedTexts(part.map(savedReplyEmbedText), "document");
    if (!made) break;
    const rows = part.map((reply, index) => {
      vectors.set(reply.id, made[index]);
      return {
        saved_reply_id: reply.id,
        organization_id: organizationId,
        body_hash: savedReplyHash(reply),
        embedding: toVectorLiteral(made[index]),
        embed_model: activeEmbedModel(),
        updated_at: new Date().toISOString(),
      };
    });
    const saved = await db.from("guest_saved_reply_embeddings").upsert(rows, { onConflict: "saved_reply_id" });
    if (saved.error) console.error("[guest-ai] saved reply embeddings save failed", { code: saved.error.code });
  }
  return vectors;
}

function rankSuggestions(
  question: readonly number[],
  replies: readonly SavedReply[],
  vectors: Map<string, number[]>,
): Array<AssistSuggestion & { reply: SavedReply }> {
  return replies
    .map((reply) => {
      const vector = vectors.get(reply.id);
      return { savedReplyId: reply.id, title: reply.title, score: vector ? cosine(question, vector) : 0, reply };
    })
    .filter((item) => item.score >= ASSIST_LIMITS.minScore)
    .sort((a, b) => b.score - a.score)
    .slice(0, ASSIST_LIMITS.suggestions);
}

// ── 비슷한 과거 대화 ──────────────────────────────────────────────────────────

async function findSimilar(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  question: ThreadMessage,
  embedding: PairEmbedding,
  now: Date,
): Promise<AssistSimilar[]> {
  const { data, error } = await db.rpc("guest_reply_similar", {
    p_organization_id: organizationId,
    p_embedding: embedding.literal,
    p_property_name: canonicalPropertyName(conversation.property_name) ?? undefined,
    p_since: tokyoMonthsAgoStart(now, GUEST_AI_CONFIG.similarMonths),
    p_before: question.sent_at,
    p_limit: ASSIST_LIMITS.similar * 2,
  });
  if (error) throw new Error(`similar search failed: ${error.code ?? "unknown"}`);
  const rows = ((data ?? []) as Array<{
    conversation_id: string;
    property_name: string | null;
    asked_at: string;
    question_text: string;
    reply_text: string | null;
  }>)
    .filter((row) => row.conversation_id !== conversation.id)
    .slice(0, ASSIST_LIMITS.similar);
  // 읽을 때도 그 줄 건물의 코드 · 와이파이를 한 번 더 가린다(가리기 규칙이 늘기 전에 저장된 줄 대비).
  const names = [...new Set(rows.map((row) => row.property_name))];
  const secretsByName = new Map(
    await Promise.all(
      names.map(async (name) => [name, secretsOf(await loadBuildingGuestInfo(db, organizationId, name))] as const),
    ),
  );
  return rows.map((row) => {
    const secrets = secretsByName.get(row.property_name) ?? [];
    return {
      conversationId: row.conversation_id,
      propertyName: row.property_name,
      askedAt: row.asked_at,
      question: hideSecrets(row.question_text, secrets),
      reply: row.reply_text === null ? null : hideSecrets(row.reply_text, secrets),
    };
  });
}

// ── 한 달 상한 ────────────────────────────────────────────────────────────────

/** 이번 달(도쿄) 쓴 비용(micro USD) — 모든 조직 합(키 하나). 읽지 못하면 던진다. */
export async function monthlyCostMicroUsd(db: Client, now: Date): Promise<number> {
  const { data, error } = await db.rpc("guest_reply_assist_cost_since", { p_since: tokyoMonthBounds(now).start });
  if (error) throw new Error(`assist cost read failed: ${error.code ?? "unknown"}`);
  return Number(data ?? 0);
}

/** 이번 달(도쿄) 이 회사가 쓴 비용(micro USD). 읽지 못하면 던진다. */
export async function orgMonthlyCostMicroUsd(db: Client, organizationId: string, now: Date): Promise<number> {
  const { data, error } = await db.rpc("guest_reply_assist_cost_since_org", {
    p_organization_id: organizationId,
    p_since: tokyoMonthBounds(now).start,
  });
  if (error) throw new Error(`assist org cost read failed: ${error.code ?? "unknown"}`);
  return Number(data ?? 0);
}

/** 두 겹 한도(문서 17a 「0-A ③」): 회사 한도(회사 칸 ?? 플랫폼 기본, 플랫폼보다 클 수 없음) · 플랫폼 전체 한도. */
export async function guestAiCapsFor(db: Client, organizationId: string): Promise<GuestAiCaps> {
  const settings = await getOrgSettings(db, organizationId);
  return resolveGuestAiCaps(settings.guestAiMonthlyCapMicroUsd, guestAiMonthlyCapMicroUsd());
}

/** 한도에 닿았나 — 읽기 실패는 던진다(자동 판정은 실패를 「한도 없음」으로 보지 않는다). */
export async function assistCapReached(db: Client, organizationId: string, now: Date): Promise<boolean> {
  const [caps, orgSpent, platformSpent] = await Promise.all([
    guestAiCapsFor(db, organizationId),
    orgMonthlyCostMicroUsd(db, organizationId, now),
    monthlyCostMicroUsd(db, now),
  ]);
  return !guestAiCapAllows({ orgSpent, platformSpent, reserve: GUEST_AI_CONFIG.draftReserveMicroUsd, caps });
}

async function capReachedSafe(db: Client, organizationId: string, now: Date): Promise<boolean> {
  try {
    return await assistCapReached(db, organizationId, now);
  } catch {
    return false;
  }
}

// ── 기록 ──────────────────────────────────────────────────────────────────────

type EventInsert = Database["public"]["Tables"]["guest_reply_assist_events"]["Insert"];
type EventUpdate = Database["public"]["Tables"]["guest_reply_assist_events"]["Update"];

async function insertEvent(
  db: Client,
  organizationId: string,
  row: Omit<EventInsert, "organization_id">,
): Promise<{ ok: boolean; duplicate: boolean }> {
  const { error } = await db.from("guest_reply_assist_events").insert({ ...row, organization_id: organizationId });
  if (!error) return { ok: true, duplicate: false };
  if (error.code === "23505") return { ok: true, duplicate: true };
  console.error("[guest-ai] event save failed", { code: error.code });
  return { ok: false, duplicate: false };
}

type DraftOrigin = { conversation_id: string; placeholders: string[]; draft_hash: string | null; message_id: string | null };

/** 그 초안의 처음 기록(draft · direct) — 이 조직 것만. */
export async function loadDraftOrigin(db: Client, organizationId: string, draftId: string): Promise<DraftOrigin | null> {
  const { data, error } = await db
    .from("guest_reply_assist_events")
    .select("conversation_id, placeholders, draft_hash, message_id")
    .eq("organization_id", organizationId)
    .eq("draft_id", draftId)
    .in("kind", ["draft", "direct"])
    .limit(1)
    .maybeSingle();
  if (error) throw new Error(`assist event read failed: ${error.code ?? "unknown"}`);
  return (data as DraftOrigin | null) ?? null;
}

export async function recordAssistFeedback(
  db: Client,
  organizationId: string,
  userId: string,
  draftId: string,
  kind: Extract<AssistEventKind, "wrong" | "discarded">,
  reason: AssistWrongReason | null,
): Promise<"ok" | "not_found" | "failed"> {
  const origin = await loadDraftOrigin(db, organizationId, draftId);
  if (!origin) return "not_found";
  const saved = await insertEvent(db, organizationId, {
    conversation_id: origin.conversation_id,
    user_id: userId,
    kind,
    draft_id: draftId,
    message_id: origin.message_id,
    wrong_reason: kind === "wrong" ? reason : null,
  });
  return saved.ok ? "ok" : "failed";
}

/** 보낸 뒤 — 초안과 같은 글이면 sent_as_is, 아니면 sent_edited(한 초안에 한 번). 실패는 삼킨다. */
export async function recordAssistSent(
  db: Client,
  input: { organizationId: string; userId: string; conversationId: string; draftId: string; sentText: string; outboxId?: string },
): Promise<void> {
  try {
    const origin = await loadDraftOrigin(db, input.organizationId, input.draftId);
    if (!origin || origin.conversation_id !== input.conversationId || origin.draft_hash === null) return;
    const saved = await insertEvent(db, input.organizationId, {
      conversation_id: input.conversationId,
      user_id: input.userId,
      kind: sentKindFor(origin.draft_hash, sha256(normalizeForCompare(input.sentText))),
      draft_id: input.draftId,
      message_id: origin.message_id,
    });
    // 출처 칸(51a §3-1): 이 대화의 진짜 초안으로 보낸 줄만 staff → ai_draft. 트리거가 채운 staff 만 바꾼다.
    // 같은 초안을 두 번 보내면 두 번째는 sent 기록이 겹친다(23505) — 처음 보낸 줄에만 ai_draft 를 단다.
    if (input.outboxId && saved.ok && !saved.duplicate) {
      const marked = await db
        .from("guest_messages")
        .update({ origin: "ai_draft" })
        .eq("organization_id", input.organizationId)
        .eq("conversation_id", input.conversationId)
        .eq("outbox_id", input.outboxId)
        .eq("origin", "staff");
      if (marked.error) console.error("[guest-ai] origin mark failed", { code: marked.error.code });
    }
  } catch {
    console.error("[guest-ai] sent record failed");
  }
}

/**
 * 보낸 답을 그 대화의 **마지막 질문 하나**에 붙인다 — 다음 검색 재료. 규칙은 `pickAssistQuestion` 과 같다:
 * 보내기 전(`sentAt` 앞) 대화에서 마지막 손님 메시지가 답 필요한 질문이고 그 뒤 우리 답이 없을 때만, 12시간 안이면.
 * 가리기 뒤 글만. 실패는 삼킨다.
 */
export async function attachReplyToPairs(
  db: Client,
  organizationId: string,
  conversation: Pick<ConversationDbRow, "id" | "property_name" | "guest_name">,
  replyBody: string,
  sentAt: Date = new Date(),
): Promise<void> {
  try {
    const text = assistTextOf(replyBody);
    if (!text) return;
    const before = sentAt.toISOString();
    const thread = (await loadRecentThread(db, organizationId, conversation.id)).filter((message) => message.sent_at < before);
    const question = pickAssistQuestion(thread);
    if (!question || sentAt.getTime() - Date.parse(question.sent_at) > PAIR_WINDOW_MS) return;
    // 저장소 값(방 번호 · 와이파이)은 DB 안에서 먼저 가린다 — 못 가리면 던져 저장하지 않는다(아래 catch).
    const [[storedMasked], building] = await Promise.all([
      maskStoredAccessCodes(db, organizationId, [text]),
      loadBuildingGuestInfo(db, organizationId, conversation.property_name),
    ]);
    const masked = maskPastReply(storedMasked, secretsOf(building), [conversation.guest_name]);
    const { error } = await db
      .from("guest_reply_pairs")
      .update({ reply_text: masked, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("conversation_id", conversation.id)
      .eq("question_message_id", question.id)
      .is("reply_text", null);
    if (error) console.error("[guest-ai] pair reply save failed", { code: error.code });
  } catch {
    console.error("[guest-ai] pair reply save failed");
  }
}

// ── 개요(대화를 열 때) ────────────────────────────────────────────────────────

type Prepared = {
  question: ThreadMessage;
  thread: ThreadMessage[];
  building: BuildingGuestInfo | null;
  codes: string[];
  /** 그 예약의 Beds24 번호 · 채널 번호(Airbnb HM… · Booking) — 모양이 짧거나 달라도 같은 값을 가린다. */
  reservationNumbers: string[];
  replies: SavedReply[];
  embedding: PairEmbedding | null;
  /** 방별 비밀번호 저장소 값(초안 만들 때만 — 꺼낼 때 기록이 남는다). 못 읽었으면 null(출입 번호는 채우지 않는다). */
  stored: GuestAccessValues | null;
  /** 회사가 승인한 지식(초안 만들 때만). 없거나 못 읽었으면 null — 예전처럼 건물 안내만으로 쓴다. */
  knowledge: MaskedText | null;
};

/** 그 대화의 Beds24 번호 + 예약의 채널 번호(`original_reservation_id` · 원본 `apiReference`) — 읽기 실패 · 예약 없음은 빈 칸(가리기는 모양 규칙이 받친다). */
export async function loadReservationNumbers(db: Client, organizationId: string, conversation: Pick<ConversationDbRow, "provider_booking_id" | "reservation_id">): Promise<string[]> {
  const numbers = [conversation.provider_booking_id];
  if (conversation.reservation_id) {
    const { data, error } = await db
      .from("reservations")
      .select(
        "original_reservation_id, api_reference:raw_payload->>apiReference, api_reference_snake:raw_payload->>api_reference",
      )
      .eq("organization_id", organizationId)
      .eq("id", conversation.reservation_id)
      .maybeSingle();
    const row = error
      ? null
      : (data as { original_reservation_id?: unknown; api_reference?: unknown; api_reference_snake?: unknown } | null);
    for (const value of [row?.original_reservation_id, row?.api_reference, row?.api_reference_snake]) {
      if (typeof value === "string") numbers.push(value);
    }
  }
  return [...new Set(numbers.map((value) => value.trim()).filter(Boolean))];
}

/**
 * 저장소(Vault)의 이 대화 방 · 건물 값 — 대화의 room_id 가 있으면 그 방, 없으면 방 이름이 맞는 방(하나일 때만), 그다음 건물 공용.
 * 실패하면 null(출입 번호는 채우지 않고 초안은 계속).
 */
async function loadStoredAccess(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  draftFor: { actorId: string; canSeeCodes: boolean },
): Promise<GuestAccessValues | null> {
  try {
    const [room, catalog] = await Promise.all([
      db.from("guest_conversations").select("room_id").eq("organization_id", organizationId).eq("id", conversation.id).maybeSingle(),
      getOrgBuildingCatalog(organizationId),
    ]);
    if (room.error) throw new Error(room.error.code ?? "unknown");
    const roomId = (room.data as { room_id?: string | null } | null)?.room_id ?? null;
    const buildingId = catalog.lookup(conversation.property_name)?.id ?? null;
    return await loadGuestAccessValues(db, organizationId, { roomId, buildingId, roomLabel: conversation.room_label }, {
      actorId: draftFor.actorId,
      conversationId: conversation.id,
      includeEntry: draftFor.canSeeCodes,
    });
  } catch (error) {
    console.error("[guest-ai] stored access codes unavailable", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

async function prepare(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  draftFor: { actorId: string; canSeeCodes: boolean; lang: GuestLang; now: Date } | null = null,
): Promise<Prepared | null> {
  // 저장소(Vault) 값은 대화 글에서 DB 안에서 먼저 가린다(값은 안 받음) — Voyage · guest_reply_pairs · 모델 입력 모두 가린 글로.
  // 못 가리면 던진다(부르는 쪽이 unavailable / failed 로).
  const rawThread = await loadRecentThread(db, organizationId, conversation.id);
  const maskedBodies = await maskStoredAccessCodes(db, organizationId, rawThread.map((message) => message.body ?? ""));
  const thread = rawThread.map((message, i) => (message.body === null ? message : { ...message, body: maskedBodies[i] }));
  const question = pickAssistQuestion(thread);
  if (!question) return null;
  const loaded = Promise.all([
    loadBuildingGuestInfo(db, organizationId, conversation.property_name),
    loadSavedReplies(db, organizationId),
    loadReservationNumbers(db, organizationId, conversation),
    draftFor ? loadStoredAccess(db, organizationId, conversation, draftFor) : Promise.resolve(null),
  ] as const);
  // 질문 숫자는 건물 비밀 값 · 예약 번호(가리기)가 필요해 그 뒤에. 지식은 검색 · 가리기를 먼저 하고 이 숫자를 기다려
  // 질문과 가까운 것만 고른다(51a §12-5) — 숫자가 실패해도 지식은 예전처럼 전부로 이어 간다(질문 숫자 실패는 그대로 던진다).
  const embeddingTask = loaded.then(([building, , reservationNumbers]) =>
    hasVoyageKey() ? ensureQuestionEmbedding(db, organizationId, conversation, question, secretsOf(building), reservationNumbers) : null,
  );
  const knowledgeTask = draftFor
    ? loadDraftKnowledge(db, {
        organizationId,
        conversation,
        question: assistTextOf(question.body),
        lang: draftFor.lang,
        now: draftFor.now,
        questionVector: embeddingTask.then(
          (embedding) => embedding?.vector ?? null,
          () => null,
        ),
      })
    : Promise.resolve(null);
  const [[building, replies, reservationNumbers, stored], embedding, knowledge] = await Promise.all([loaded, embeddingTask, knowledgeTask]);
  const codes = secretsOf(building);
  return { question, thread, building, codes, reservationNumbers, replies, embedding, stored, knowledge };
}

export async function buildAssistOverview(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  now: Date = new Date(),
): Promise<AssistOverview> {
  if (!hasVoyageKey() || assistBlocked(conversation)) return { kind: "unavailable" };
  // 회사 AI 문(세팅 전 · 멈춤) — 손님 글이 임베딩 회사로 나가기 전에 본다.
  if (!(await isOrgAiOn(db, organizationId))) return { kind: "unavailable" };
  const prepared = await prepare(db, organizationId, conversation);
  if (!prepared) return { kind: "none" };
  if (!prepared.embedding) return { kind: "unavailable" };
  const [vectors, similar, capReached] = await Promise.all([
    savedReplyVectors(db, organizationId, prepared.replies),
    findSimilar(db, organizationId, conversation, prepared.question, prepared.embedding, now),
    capReachedSafe(db, organizationId, now),
  ]);
  const suggestions = rankSuggestions(prepared.embedding.vector, prepared.replies, vectors).map(({ savedReplyId, title, score }) => ({
    savedReplyId,
    title,
    score,
  }));
  return { kind: "ready", messageId: prepared.question.id, suggestions, similar, capReached };
}

// ── 초안 ──────────────────────────────────────────────────────────────────────
// 지시문은 ai-business-context.ts 의 buildDraftSystemPrompt — 첫 줄 「어떤 숙소인가」 만 회사 데이터(PMS 0-A-1 ⑤).

const DRAFT_EQUIPMENT_FIELD =
  "Bracketed keys from the equipment checklist in the request for every item the guest asks about or the reply mentions or relies on. Empty when there is no checklist or none applies.";
/** 자동 응답용 — 승인된 답변만으로 답했으면 미확인 항목의 키를 적지 않는다(적으면 판정이 자동을 막는다, 51d §5-12). */
export const AUTO_EQUIPMENT_FIELD =
  "Bracketed keys of checklist items the reply relies on, following the checklist's own rules. Leave out items that are only mentioned in passing or that the building notes answer, unless the checklist says to always list them. Writing {wifi} or pointing to where the Wi-Fi details are is not relying on an item. Empty when there is no checklist or none applies.";

const outputSchema = (equipmentField: string) => ({
  type: "object",
  properties: {
    kind: { type: "string", enum: ["draft", "direct"] },
    text: { type: "string" },
    checks: {
      type: "array",
      items: {
        type: "object",
        properties: { text: { type: "string" }, why: { type: "string" } },
        required: ["text", "why"],
        additionalProperties: false,
      },
    },
    needsHuman: { type: "boolean" },
    reason: { type: "string" },
    equipment: {
      type: "array",
      items: { type: "string" },
      description: equipmentField,
    },
  },
  required: ["kind", "text", "checks", "needsHuman", "reason", "equipment"],
  additionalProperties: false,
});

const LANG_NAMES: Record<GuestLang, string> = { ko: "Korean", ja: "Japanese", en: "English" };

const FAKE_DRAFTS: Record<GuestLang, DraftOutput> = {
  ko: {
    kind: "draft",
    text: "안녕하세요. 문의 감사합니다.\n객실 비밀번호는 {entry_code_room} 입니다.\n{wifi}\n자세한 내용은 확인 후 다시 안내드리겠습니다.",
    checks: [{ text: "자세한 내용은 확인 후 다시 안내드리겠습니다.", why: "시험용 확인 문구" }],
    needsHuman: false,
    reason: null,
  },
  ja: {
    kind: "draft",
    text: "こんにちは。お問い合わせありがとうございます。\nお部屋の暗証番号は {entry_code_room} です。\n{wifi}\n詳細は確認のうえ改めてご案内いたします。",
    checks: [{ text: "詳細は確認のうえ改めてご案内いたします。", why: "テスト用の確認箇所" }],
    needsHuman: false,
    reason: null,
  },
  en: {
    kind: "draft",
    text: "Hello, thank you for your message.\nYour room door code is {entry_code_room}.\n{wifi}\nWe will check the details and get back to you.",
    checks: [{ text: "We will check the details and get back to you.", why: "Test check" }],
    needsHuman: false,
    reason: null,
  },
};

type GuestCounts = { adults: number | null; children: number | null };

async function loadGuestCounts(db: Client, organizationId: string, reservationId: string | null): Promise<GuestCounts> {
  if (!reservationId) return { adults: null, children: null };
  try {
    const { data } = await db
      .from("reservations")
      .select("raw_payload")
      .eq("organization_id", organizationId)
      .eq("id", reservationId)
      .maybeSingle();
    const payload = ((data as { raw_payload?: unknown } | null)?.raw_payload ?? {}) as Record<string, unknown>;
    const num = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? value : Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : null);
    return { adults: num(payload.numAdult), children: num(payload.numChild) };
  } catch {
    return { adults: null, children: null };
  }
}

function buildingNotes(building: BuildingGuestInfo | null, lang: GuestLang, codes: readonly string[]): MaskedText {
  if (!building) return maskForModel("(no notes for this building)", { source: "org" });
  const lines: string[] = [];
  const address = building.address?.[lang] || building.address?.en;
  if (address) lines.push(`Address: ${address}`);
  const fields = ["checkIn", "checkOut", "luggage", "parking", "trash", "directions", "freeText"] as const;
  for (const field of fields) {
    const picked = pickLocalized(building.guestInfo[field], lang);
    if (picked) lines.push(`${field}: ${hideSecrets(picked.text, codes)}`);
  }
  lines.push(`Wi-Fi: ${building.guestInfo.wifiName.trim() || building.guestInfo.wifiPassword.trim() ? "available — write {wifi}" : "not recorded"}`);
  return maskForModel(lines.join("\n"), { source: "org" });
}

function buildUserPrompt(args: {
  lang: GuestLang;
  conversation: ConversationDbRow;
  counts: GuestCounts;
  prepared: Prepared;
  savedReplies: MaskedText[];
  similar: AssistSimilar[];
  /** 회사 건물 이름 표(답장 언어) — `getOrgBuildingNames`. */
  buildingNames: BuildingNames;
}): MaskedText {
  const { lang, conversation, counts, prepared, buildingNames } = args;
  // 손님 대화 · 과거 답에서 온 글은 손님 가리기(이름 · 연락처 · 번호 + 비밀 값), 회사 데이터는 비밀 값만.
  const guest = (text: string) =>
    maskForModel(text, {
      source: "guest",
      secrets: prepared.codes,
      names: [conversation.guest_name],
      reservationNumbers: prepared.reservationNumbers,
    });
  const org = (text: string) => maskForModel(text, { source: "org" });
  const building = conversation.property_name ? localizeBuildingName(conversation.property_name, buildingNames) : "unknown";
  const room = conversation.room_label ? localizeRoomPlaceLabel(conversation.room_label, buildingNames) : "unknown";
  const thread = joinMasked(
    prepared.thread.slice(-GUEST_AI_CONFIG.threadLines).map((message) => {
      const text = clipMasked(guest(assistTextOf(message.body)), 800);
      return maskedPrompt`${org(message.direction === "guest" ? "Guest" : "Us")} (${org(message.sent_at)}): ${text.text ? text : org("(photo)")}`;
    }),
    "\n",
  );
  const reservation = org(
    [
      "## Reservation",
      `Building: ${building}`,
      `Room: ${room}`,
      `Check-in: ${conversation.check_in_date ?? "unknown"} / Check-out: ${conversation.check_out_date ?? "unknown"} / Nights: ${nightsBetween(conversation.check_in_date, conversation.check_out_date) ?? "unknown"}`,
      `Guests: adults ${counts.adults ?? "unknown"}, children ${counts.children ?? "unknown"}`,
      `Channel: ${conversation.channel ?? "unknown"}`,
    ].join("\n"),
  );
  const saved = args.savedReplies.length
    ? joinMasked(
        args.savedReplies.map((text, i) => maskedPrompt`[${org(String(i + 1))}] ${clipMasked(text, 1200)}`),
        "\n\n",
      )
    : org("(none matched)");
  const past = args.similar.length
    ? joinMasked(
        args.similar.map(
          (item, i) =>
            maskedPrompt`[${org(String(i + 1))}] Q: ${clipMasked(guest(item.question), 500)}\nA: ${clipMasked(guest(item.reply ?? ""), 900)}`,
        ),
        "\n\n",
      )
    : org("(none)");
  const question = clipMasked(guest(assistTextOf(prepared.question.body)), 2000);
  // 지식은 「Building notes」 칸 안에 — 지시문이 사실로 쓰라고 한 칸이다. 지식이 없으면 이 칸은 예전과 같다.
  const notes = [
    ...(prepared.building || !prepared.knowledge ? [buildingNotes(prepared.building, lang, prepared.codes)] : []),
    ...(prepared.knowledge ? [prepared.knowledge] : []),
  ];
  const sections = [
    org(`Write the reply in ${LANG_NAMES[lang]}.`),
    reservation,
    maskedPrompt`## Building notes\n${joinMasked(notes, "\n")}`,
    maskedPrompt`## Saved replies (current wording the team uses)\n${saved}`,
    maskedPrompt`## Past replies (tone and structure only — never copy facts)\n${past}`,
    maskedPrompt`## Conversation (latest last)\n${thread}`,
    maskedPrompt`## Message to answer\n${question}`,
  ];
  return joinMasked(sections, "\n\n");
}

/** 실패해도 쓴 토큰 · 비용은 돌려준다(거절 · 잘림 · 모양 틀림도 요금이 나간다). 요청 자체가 실패하면 0. */
type ModelCall =
  | ({ ok: true; output: DraftOutput } & ModelUsage)
  | ({ ok: false; reason: "unavailable" | "failed" } & ModelUsage);

export async function callDraftModel(system: MaskedText, user: MaskedText, lang: GuestLang, equipmentField: string = DRAFT_EQUIPMENT_FIELD): Promise<ModelCall> {
  if (isGuestAiFake()) return { ok: true, output: FAKE_DRAFTS[lang], model: FAKE_DRAFT_MODEL, inputTokens: 0, outputTokens: 0, costMicroUsd: 0 };
  const call = await callGuestJsonModel({
    system,
    user,
    schema: outputSchema(equipmentField),
    maxTokens: GUEST_AI_CONFIG.draftMaxTokens,
    timeoutMs: 60_000,
    logTag: "[guest-ai]",
  });
  const { model, inputTokens, outputTokens, costMicroUsd: cost } = call;
  const base: ModelUsage = { model, inputTokens, outputTokens, costMicroUsd: cost };
  if (!call.ok) return { ok: false, reason: call.reason, ...base };
  const output = validateDraftOutput(call.parsed);
  if (!output) return { ok: false, reason: "failed", ...base };
  return { ok: true, output, ...base };
}

/** 와이파이 안내 글 — 저장소의 방 · 건물 값이 있으면 그 값이 건물 정보 칸보다 먼저. */
function wifiText(building: BuildingGuestInfo | null, lang: GuestLang, stored: GuestAccessValues | null = null): string | null {
  if (!building) return null;
  const copy = getDictionary(lang).guestMessages;
  const guestInfo = {
    ...building.guestInfo,
    wifiName: stored?.wifiName ?? building.guestInfo.wifiName,
    wifiPassword: stored?.wifiPassword ?? building.guestInfo.wifiPassword,
  };
  return (
    buildGuestInserts(guestInfo, lang, {
      wifi: copy.insertWifiFormat,
      wifiNameOnly: copy.insertWifiNameOnly,
      wifiPasswordOnly: copy.insertWifiPasswordOnly,
    }).find((item) => item.key === "wifi")?.text ?? null
  );
}

type Settle = Pick<EventUpdate, "model" | "input_tokens" | "output_tokens" | "cost_micro_usd" | "draft_hash" | "placeholders"> & {
  kind: Extract<AssistEventKind, "draft" | "direct" | "failed">;
};

/** 잡아 둔 `pending` 줄을 실제 결과 · 비용으로 바꾼다. 실패하면 잡아 둔 값이 남는다(한도 쪽으로 안전). */
async function settleReserved(db: Client, organizationId: string, draftId: string, patch: Settle): Promise<void> {
  const { error } = await db
    .from("guest_reply_assist_events")
    .update(patch)
    .eq("organization_id", organizationId)
    .eq("draft_id", draftId)
    .eq("kind", "pending");
  if (error) console.error("[guest-ai] draft record save failed", { code: error.code });
}

export async function buildAssistDraft(
  db: Client,
  organizationId: string,
  conversation: ConversationDbRow,
  viewer: AssistViewer,
  now: Date = new Date(),
): Promise<AssistDraftResult> {
  if (assistBlocked(conversation)) return { ok: false, errorKey: "forbidden" };
  if (!hasAnthropicKey() || !(await isOrgAiOn(db, organizationId))) return { ok: false, errorKey: "unavailable" };
  // 동의가 살아 있지 않으면 한도를 잡기 전에 끝낸다(0원 실패 줄을 쌓지 않는다). 읽기 실패는 동의가 없다고 말하지 않는다.
  const consentBlock = await overseasBlock(db, organizationId);
  if (consentBlock) return { ok: false, errorKey: consentBlock === "failed" ? "unavailable" : "consent_required" };
  const prepared = await prepare(db, organizationId, conversation, {
    actorId: viewer.userId,
    canSeeCodes: viewer.canSeeCodes,
    lang: viewer.lang,
    now,
  });
  if (!prepared) return { ok: false, errorKey: "invalid" };

  // 한도 확인 + 비용 잡아 두기를 DB 잠금 하나 안에서(동시에 눌러도 한도를 크게 넘지 않게). 부른 뒤 같은 줄을 실제 값으로 바꾼다.
  const draftId = randomUUID();
  const orgSettings = await getOrgSettings(db, organizationId);
  const caps = resolveGuestAiCaps(orgSettings.guestAiMonthlyCapMicroUsd, guestAiMonthlyCapMicroUsd());
  const reserveArgs = {
    p_organization_id: organizationId,
    p_conversation_id: conversation.id,
    p_user_id: viewer.userId,
    p_draft_id: draftId,
    p_message_id: prepared.question.id,
    p_since: tokyoMonthBounds(now).start,
    p_reserve_micro_usd: GUEST_AI_CONFIG.draftReserveMicroUsd,
  };
  let reserved = await db.rpc("guest_reply_assist_reserve_v2", {
    ...reserveArgs,
    p_org_cap_micro_usd: caps.orgCapMicroUsd,
    p_platform_cap_micro_usd: caps.platformCapMicroUsd,
  });
  // 마이그레이션 202612020008 전(코드가 먼저 나감): v2 함수가 없으면 예전 v1(플랫폼 전체 한도 하나)로 — 검토 M2.
  if (reserved.error && isMissingRpcFunctionError(reserved.error.code)) {
    console.error("[guest-ai] reserve_v2 missing — falling back to v1 (platform cap only)", { code: reserved.error.code });
    reserved = await db.rpc("guest_reply_assist_reserve", { ...reserveArgs, p_cap_micro_usd: caps.platformCapMicroUsd });
  }
  if (reserved.error) {
    console.error("[guest-ai] cap reserve failed", { code: reserved.error.code });
    return { ok: false, errorKey: "unavailable" };
  }
  if (reserved.data !== true) return { ok: false, errorKey: "cap" };

  let similar: AssistSimilar[] = [];
  let matched: SavedReply[] = [];
  if (prepared.embedding) {
    try {
      const [vectors, found] = await Promise.all([
        savedReplyVectors(db, organizationId, prepared.replies),
        findSimilar(db, organizationId, conversation, prepared.question, prepared.embedding, now),
      ]);
      similar = found;
      matched = rankSuggestions(prepared.embedding.vector, prepared.replies, vectors).map((item) => item.reply);
    } catch {
      console.error("[guest-ai] assist search failed — drafting without references");
    }
  }
  const context = buildReplyContext(conversation, await getOrgBuildingNameSets(organizationId));
  const savedTexts = matched
    .map((reply) => savedReplyText(reply.bodies, viewer.lang, context)?.text ?? null)
    .filter((text): text is string => Boolean(text))
    .map((text) => maskForModel(text, { source: "org", secrets: prepared.codes }));
  const counts = await loadGuestCounts(db, organizationId, conversation.reservation_id);
  const buildingNames = await getOrgBuildingNames(organizationId, viewer.lang);
  const user = buildUserPrompt({ lang: viewer.lang, conversation, counts, prepared, savedReplies: savedTexts, similar, buildingNames });

  const [phrase, profile] = await Promise.all([getOrgAiBusinessPhrase(db, organizationId, orgSettings), loadDraftProfile(db, organizationId)]);
  const system = maskForModel(buildDraftSystemPrompt(phrase, profile), { source: "org" });
  // 준비하는 사이 해외 처리 동의를 거뒀으면 부르지 않는다 — 잡아 둔 비용은 0 으로 정산(51a §12-4).
  const lastBlock = await overseasBlock(db, organizationId);
  if (lastBlock) {
    await settleReserved(db, organizationId, draftId, { input_tokens: 0, output_tokens: 0, cost_micro_usd: 0, kind: "failed" });
    return { ok: false, errorKey: lastBlock === "failed" ? "unavailable" : "consent_required" };
  }
  const call = await callDraftModel(system, user, viewer.lang);
  const usage = {
    model: call.model,
    input_tokens: call.inputTokens,
    output_tokens: call.outputTokens,
    cost_micro_usd: call.costMicroUsd,
  };
  if (!call.ok) {
    await settleReserved(db, organizationId, draftId, { ...usage, kind: "failed" });
    return { ok: false, errorKey: call.reason };
  }

  const flags = assistTopicFlags(assistTextOf(prepared.question.body));
  const needsHuman = call.output.needsHuman || flags.sensitive || flags.dayDependent;
  // 모델 글에 저장소 값이 섞여 나와도 DB 안에서 자리 표시로 되돌린다(채우기 전에).
  const maskedOutput = await maskStoredAccessCodes(db, organizationId, [call.output.text, call.output.reason ?? ""]).catch(() => null);
  if (!maskedOutput) {
    await settleReserved(db, organizationId, draftId, { ...usage, kind: "failed" });
    return { ok: false, errorKey: "failed" };
  }
  const [outputText, outputReason] = maskedOutput;
  const reason = call.output.reason === null ? null : hideSecrets(outputReason, prepared.codes);

  if (call.output.kind === "direct") {
    await settleReserved(db, organizationId, draftId, { ...usage, kind: "direct" });
    return { ok: true, kind: "direct", draftId, reason };
  }

  // 모델이 코드 값을 어디서 봤더라도(가리기 빠짐) 그대로 내보내지 않는다 — 자리 표시로 돌려 이 방 값으로만 채운다.
  // 모델 글에 와이파이 값이 나오면 {wifi} 로, 출입 코드면 {entry_code_room} 로 되돌린 뒤 채운다. 「Wi-Fi: {wifi}」 처럼 앞에 붙인 이름은 뗀다.
  const wifiValues = [...wifiValuesOf(prepared.building), prepared.stored?.wifiName, prepared.stored?.wifiPassword].filter(
    (value): value is string => Boolean(value),
  );
  const withoutWifi = maskEntryCodes(outputText, wifiValues).split(MASKED_CODE).join(ASSIST_TOKENS.wifi);
  const safeText = stripWifiLabelBeforeToken(
    maskEntryCodes(withoutWifi, prepared.codes).split(MASKED_CODE).join(ASSIST_TOKENS.entryCode),
  );
  const filled = fillAssistPlaceholders(
    safeText,
    {
      entryCode: viewer.canSeeCodes ? storedOrSharedEntryCode(prepared) : null,
      wifi: wifiText(prepared.building, viewer.lang, prepared.stored),
    },
    viewer.lang,
  );
  const checks = filterChecks(filled.text, call.output.checks);
  await settleReserved(db, organizationId, draftId, {
    ...usage,
    kind: "draft",
    draft_hash: sha256(normalizeForCompare(filled.text)),
    placeholders: filled.placeholders,
  });
  return {
    ok: true,
    kind: "draft",
    draftId,
    text: filled.text,
    lang: viewer.lang,
    checks,
    needsHuman,
    reason,
    placeholders: filled.placeholders,
  };
}

/** 그 초안의 자리 표시가 보내려는 글에 남아 있나 — 기록을 못 읽으면 모든 언어 자리 표시로 본다. */
export async function draftPlaceholdersFor(db: Client, organizationId: string, draftId: string): Promise<string[] | null> {
  try {
    const origin = await loadDraftOrigin(db, organizationId, draftId);
    return origin ? origin.placeholders ?? [] : [];
  } catch {
    return null;
  }
}

export { similarityOf };
