import "server-only";

/**
 * 직원용 초안에 넣는 회사 지식(51 §7-2 F2 1번 · 51a §12-5).
 *
 * - 승인된 지식만, 이 회사 · 이 대화의 건물 · 방 · 손님 단계에 맞는 것만 — 거르기는 DB 함수 `ai_kb_search` 하나가 한다.
 * - 질문 주제를 알아내려고 모델을 더 부르지 않는다. 질문 뜻 숫자(임베딩)와 가까운 지식만 고른다
 *   (질문에 주제 이름이 나온 것은 늘 · 그다음 가까운 순서로 `DRAFT_KNOWLEDGE_PICK` 만큼).
 * - 지식 뜻 숫자는 `knowledge_item_texts` 에 남겨 두고 글이 바뀐 것만 다시 만든다(가린 글만 보낸다).
 * - 질문 숫자가 없거나(키 없음 · 동의 거둠 · 실패) 지식 숫자가 다 없으면 예전처럼 전부(주제 이름이 나온 것 먼저 · 글자 한도).
 * - 층으로 읽는다(51a §10-18) — 같은 주제의 회사 · 건물 · 방 답을 같이 넣고 범위를 적는다. 부딪히면 더 좁은 범위가 이긴다고 알린다.
 * - 설비 체크표(이 대화의 건물 · 객실만)를 뒤에 붙인다 — 있음 / 없음 · 자료에서 읽은 값 · 미확인. 설비 값이 없는 회사는 아무것도 안 붙는다.
 * - 지식도 설비도 없거나 읽기 · 가리기가 실패하면 null — 초안은 지식 없이 그대로 만든다.
 * - `kb-import-server` 는 부르지 않는다(past-import → ai-assist-server 로 돌아오는 순환).
 */

import { createHash } from "node:crypto";

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { decisionBookingStatus } from "@/lib/ai/decide";
import { replaceSecretValues, suggestTopicFromText, type KbSecretValues } from "@/lib/ai/kb-model";
import { equipmentPromptBlock, loadEquipmentFacts } from "@/lib/ai/equipment-server";
import { loadTopicNames, searchKnowledge, type KbHit } from "@/lib/ai/kb-search";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { clipMasked, joinMasked, maskForModel, maskedPrompt, type MaskedText } from "@/lib/ai/mask";
import { canSendOverseas } from "@/lib/ai/org-settings-server";
import { embedTexts, parseVector } from "@/lib/ai/providers/embeddings";
import { loadClassifyTopics } from "@/lib/ai/topic-classify";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { toVectorLiteral } from "@/lib/guest-messages/ai-assist-model";
import { GUEST_AI_CONFIG, activeEmbedModel } from "@/lib/guest-messages/ai-config";
import type { GuestLang } from "@/lib/guest-messages/guest-info-model";
import type { ConversationDbRow } from "@/lib/guest-messages/inbox-server";
import { cosineOf, scrubSecretSentences } from "@/lib/guest-messages/reply-candidates-model";

type Service = ReturnType<typeof getSupabaseServiceClient>;

/** DB 함수가 주는 가장 큰 개수. */
const SEARCH_LIMIT = 100;
/** 지식 하나 · 전체 글자 수 — 초안 비용이 지식 양만큼 끝없이 커지지 않게. */
const FACT_MAX_CHARS = 1_500;
const TOTAL_MAX_CHARS = 6_000;

/**
 * 질문과 가까운 지식 고르기(51a §12-5). 실제 질문 20개(voyage-4)로 맞춘 값 — 점수 크기가 질문마다 많이 달라서
 * (맞는 주제가 0.24 인 질문도, 0.68 인 질문도 있다) 바닥 점수 하나로는 못 거른다. 가장 가까운 것과의 차이로 거르고,
 * 바닥 점수는 아무것도 안 맞는 질문만 막는다.
 */
export const DRAFT_KNOWLEDGE_PICK = {
  /** 질문에 이름이 나온 주제를 빼고 점수로 고르는 최대 주제 수. */
  maxFacts: 5,
  /** 이보다 낮은 지식은 넣지 않는다. */
  minScore: 0.2,
  /** 가장 가까운 지식보다 이만큼 넘게 낮으면 넣지 않는다. */
  margin: 0.1,
  /**
   * 넣은 회사 전체 지식보다 이만큼 안쪽인 이 건물 · 방 지식은 차이에 걸려도 넣는다(개수 안에서) — 좁은 범위가 덮어쓰려면
   * 둘이 같이 들어가야 한다. 회사 전체 「숙소 규칙」은 넣고 건물 「흡연」은 빠지는 반쪽을 막는다.
   */
  scopeMargin: 0.15,
} as const;

/**
 * 지식 숫자를 읽고 · 만들고 · 남기는 데 기다리는 최대 시간. 넘으면 예전처럼 전부 넣는다 — Voyage 가 멈춰도
 * 초안이 `embedTexts` 의 20초를 매번 기다리지 않게. 남기기는 뒤에서 계속돼도 된다(같은 줄을 같은 값으로 덮어씀).
 */
export const DRAFT_KNOWLEDGE_EMBED_BUDGET_MS = 4_500;
/** 처음 쓸 때 숫자 저장을 한 번에 보내는 줄 수 — 연결이 한꺼번에 몰리지 않게. */
const SAVE_CHUNK = 10;

type Target = { buildingId: string | null; roomId: string | null; audience: "booked" | "inquiry" };

async function loadTarget(db: Service, organizationId: string, conversation: ConversationDbRow): Promise<Target> {
  const [row, reservation, catalog] = await Promise.all([
    db.from("guest_conversations").select("property_id, room_id").eq("organization_id", organizationId).eq("id", conversation.id).maybeSingle(),
    conversation.reservation_id
      ? db
          .from("reservations")
          .select("status, raw_status:raw_payload->>status")
          .eq("organization_id", organizationId)
          .eq("id", conversation.reservation_id)
          .maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    getOrgBuildingCatalog(organizationId),
  ]);
  if (row.error || reservation.error) throw new Error(`draft target read failed: ${(row.error ?? reservation.error)?.code ?? "unknown"}`);
  const link = row.data as { property_id: string | null; room_id: string | null } | null;
  let buildingId: string | null = null;
  if (link?.property_id) {
    const property = await db.from("properties").select("building_id").eq("organization_id", organizationId).eq("id", link.property_id).maybeSingle();
    if (property.error) throw new Error(`draft property read failed: ${property.error.code ?? "unknown"}`);
    buildingId = (property.data as { building_id: string | null } | null)?.building_id ?? null;
  }
  const booking = reservation.data as { status: string | null; raw_status: string | null } | null;
  const status = decisionBookingStatus({ hasReservation: booking !== null, reservationStatus: booking?.status ?? null, rawPayloadStatus: booking?.raw_status });
  return {
    buildingId: buildingId ?? catalog.lookup(conversation.property_name)?.id ?? null,
    roomId: link?.room_id ?? null,
    audience: status === "confirmed" ? "booked" : "inquiry",
  };
}

/** 비밀 값 → 자리 표시, 그래도 비밀 꼴이 남은 문장은 통째로 `[…]`(E1 과 같은 규칙). */
function cleanSecrets(text: string, secrets: KbSecretValues): string {
  const replaced = replaceSecretValues(text, secrets);
  return replaced.secretLike ? scrubSecretSentences(replaced.body, [...secrets.wifi, ...secrets.entry]) : replaced.body;
}

/** 본문이 프롬프트의 칸 제목(`## …`)처럼 보이지 않게 — 빈 줄을 없애고 들여 쓴다. */
function oneBlock(text: string): string {
  return text
    .split(/\r\n|[\r\n\u2028\u2029]/)
    .map((line) => line.trim())
    .filter(Boolean)
    .join("\n  ");
}

type Fact = { hit: KbHit & { body: string }; asked: boolean; line: MaskedText; embedText: MaskedText };

const SCOPE_MARK: Record<KbHit["scope"], string> = { org: "", building: " · this building", room: " · this room" };

function factHash(text: MaskedText): string {
  return createHash("sha256").update(`${activeEmbedModel()}\n${text.text}`).digest("hex").slice(0, 32);
}

/**
 * 지식마다 뜻 숫자 — 같은 모델 · 같은 글(해시)이면 저장된 것, 아니면 만들어 저장한다(저장 실패는 기록만).
 * 하나라도 못 구하면 null(부르는 쪽이 예전처럼 전부 넣는다). 동의를 거둔 회사는 아무것도 보내지 않는다.
 */
async function factVectors(db: Service, organizationId: string, facts: readonly Fact[]): Promise<number[][] | null> {
  const itemIds = [...new Set(facts.map((fact) => fact.hit.itemId))];
  const { data, error } = await db
    .from("knowledge_item_texts")
    .select("item_id, lang, embedding, embed_model, content_hash")
    .eq("organization_id", organizationId)
    .in("item_id", itemIds);
  if (error) throw new Error(`knowledge vectors read failed: ${error.code ?? "unknown"}`);
  const stored = new Map(
    ((data ?? []) as Array<{ item_id: string; lang: string; embedding: unknown; embed_model: string | null; content_hash: string | null }>).map(
      (row) => [`${row.item_id}\n${row.lang}`, row],
    ),
  );
  const vectors: Array<number[] | null> = facts.map((fact) => {
    const row = stored.get(`${fact.hit.itemId}\n${fact.hit.lang}`);
    if (!row || row.embed_model !== activeEmbedModel() || row.content_hash !== factHash(fact.embedText)) return null;
    const vector = parseVector(row.embedding);
    return vector && vector.length === GUEST_AI_CONFIG.embedDim ? vector : null;
  });
  const stale = facts.map((fact, index) => ({ fact, index })).filter(({ index }) => !vectors[index]);
  if (stale.length > 0 && (await canSendOverseas(db, organizationId))) {
    for (let start = 0; start < stale.length; start += GUEST_AI_CONFIG.embedBatch) {
      const part = stale.slice(start, start + GUEST_AI_CONFIG.embedBatch);
      const made = await embedTexts(part.map(({ fact }) => fact.embedText), "document");
      if (!made || made.length !== part.length) break;
      part.forEach(({ index }, i) => (vectors[index] = made[i]));
      // 줄 열쇠 = 회사 · 지식 · 언어(`ai_kb_search` 가 고른 언어 글). 언어가 없는 줄은 이번에만 쓰고 남기지 않는다.
      const writes = part.flatMap(({ fact }, i) => (fact.hit.lang ? [{ fact, lang: fact.hit.lang, vector: made[i] }] : []));
      for (let at = 0; at < writes.length; at += SAVE_CHUNK) {
        const saved = await Promise.all(
          writes.slice(at, at + SAVE_CHUNK).map(({ fact, lang, vector }) =>
            db
              .from("knowledge_item_texts")
              .update({ embedding: toVectorLiteral(vector), embed_model: activeEmbedModel(), content_hash: factHash(fact.embedText) })
              .eq("organization_id", organizationId)
              .eq("item_id", fact.hit.itemId)
              .eq("lang", lang),
          ),
        );
        const failed = saved.find((result) => result.error);
        if (failed?.error) console.error("[guest-ai] knowledge vectors save failed", { code: failed.error.code });
      }
    }
  }
  return vectors.every((vector): vector is number[] => vector !== null) ? vectors : null;
}

/** 기다리다 시간이 넘으면 null. */
function withinBudget<T>(work: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** 같은 주제의 층(회사 · 건물 · 방) 묶음 — 고르기 · 자르기는 늘 이 단위다. 첫 줄이 나온 순서를 지킨다. */
function byTopic<T>(entries: readonly T[], topicOf: (entry: T) => string): T[][] {
  const groups = new Map<string, T[]>();
  for (const entry of entries) {
    const group = groups.get(topicOf(entry));
    if (group) group.push(entry);
    else groups.set(topicOf(entry), [entry]);
  }
  return [...groups.values()];
}

/**
 * 질문에 이름이 나온 주제는 늘, 그다음 가까운 순서로 — 가장 가까운 것과 차이 · 바닥 점수 · 개수로 자른다.
 * **주제 단위로 고른다**: 건물 · 방 답은 회사 답과 다른 점만 적혀 있을 수 있어, 한 층만 들어가면 반쪽 답이 된다. 점수는 층 중 가장 가까운 것.
 * 넣은 회사 전체 지식 가까이(`scopeMargin`)에 있는 이 건물 · 방 지식은 개수 안에서 가장 먼 일반 지식 자리를 대신한다.
 */
function pickRelevant(facts: readonly Fact[], vectors: readonly number[][], question: readonly number[]): Fact[] {
  const { maxFacts, minScore, margin, scopeMargin } = DRAFT_KNOWLEDGE_PICK;
  const all = byTopic(facts.map((fact, index) => ({ fact, score: cosineOf(question, vectors[index]) })), ({ fact }) => fact.hit.topicKey).map((layers) => ({
    facts: layers.map(({ fact }) => fact),
    score: Math.max(...layers.map(({ score }) => score)),
    asked: layers.some(({ fact }) => fact.asked),
    orgOnly: layers.every(({ fact }) => fact.hit.scope === "org"),
  }));
  // 기준 = 이름이 나온 주제까지 포함한 가장 가까운 점수 — 주제가 분명한 질문에 먼 지식이 따라붙지 않게.
  const top = Math.max(0, ...all.map(({ score }) => score));
  const asked = all.filter((topic) => topic.asked);
  const ranked = all.filter((topic) => !topic.asked).sort((a, b) => b.score - a.score);
  const near = ranked.filter(({ score }) => score >= minScore && score >= top - margin).slice(0, maxFacts);

  const lowestOrg = Math.min(...[...asked, ...near].filter(({ orgOnly }) => orgOnly).map(({ score }) => score));
  const scoped = ranked.filter((topic) => !near.includes(topic) && !topic.orgOnly && topic.score >= minScore && topic.score >= lowestOrg - scopeMargin);
  for (const topic of scoped) {
    if (near.length < maxFacts) {
      near.push(topic);
      continue;
    }
    // 자리가 없으면 가장 먼 일반(회사 전체) 지식을 뺀다 — 이미 넣은 좁은 범위 지식은 빼지 않는다.
    const weakest = near.findLastIndex(({ orgOnly }) => orgOnly);
    if (weakest < 0) break;
    near.splice(weakest, 1);
    near.push(topic);
  }
  near.sort((a, b) => b.score - a.score);
  return [...asked, ...near].flatMap((topic) => topic.facts);
}

export async function loadDraftKnowledge(
  db: Service,
  input: {
    organizationId: string;
    conversation: ConversationDbRow;
    question: string;
    lang: GuestLang;
    now: Date;
    /** 질문 뜻 숫자 — 늦게 나와도 된다(검색 · 가리기와 함께 기다림). 없으면 예전처럼 전부. */
    questionVector?: PromiseLike<number[] | null> | number[] | null;
  },
): Promise<MaskedText | null> {
  const { organizationId, conversation } = input;
  try {
    const target = await loadTarget(db, organizationId, conversation);
    const [knowledge, equipment] = await Promise.all([
      draftFacts(db, input, target),
      // 설비를 못 읽어도 지식은 그대로 넣는다.
      draftEquipment(db, organizationId, target),
    ]);
    if (knowledge && equipment) return maskedPrompt`${knowledge}\n\n${equipment}`;
    return knowledge ?? equipment;
  } catch (error) {
    console.error("[guest-ai] draft knowledge unavailable — drafting without it", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

async function draftEquipment(db: Service, organizationId: string, target: Target): Promise<MaskedText | null> {
  try {
    const loaded = await loadEquipmentFacts(db, organizationId, target);
    if (!loaded.hasAnyData) return null;
    const secrets = await loadKbSecrets(db, organizationId);
    return equipmentPromptBlock(loaded, [...secrets.wifi, ...secrets.entry]);
  } catch (error) {
    console.error("[guest-ai] equipment facts unavailable — drafting without them", error instanceof Error ? error.message : "unknown");
    return null;
  }
}

async function draftFacts(
  db: Service,
  input: { organizationId: string; question: string; lang: GuestLang; now: Date; questionVector?: PromiseLike<number[] | null> | number[] | null },
  target: Target,
): Promise<MaskedText | null> {
  const { organizationId, question, lang, now } = input;
  const found = await searchKnowledge(db, { organizationId, ...target, lang, now, limit: SEARCH_LIMIT, layered: true });
  const hits = found.filter((hit): hit is KbHit & { body: string } => Boolean(hit.body?.trim()));
  if (hits.length === 0) return null;

  const topicKeys = [...new Set(hits.map((hit) => hit.topicKey))];
  const [bodies, secrets, topics, names] = await Promise.all([
    maskStoredAccessCodes(db, organizationId, hits.map((hit) => hit.body)),
    loadKbSecrets(db, organizationId),
    loadClassifyTopics(db, organizationId, topicKeys),
    loadTopicNames(db, organizationId, topicKeys, "en"),
  ]);
  const hidden = [...secrets.wifi, ...secrets.entry];
  const org = (text: string) => maskForModel(text, { source: "org", secrets: hidden });
  // 질문에 이름이 그대로 나온 주제 — 둘 이상이면 모두(「와이파이랑 세탁기?」처럼 두 가지를 묻는 질문).
  const asked = new Set(topics.filter((topic) => suggestTopicFromText([question], [topic]) === topic.key).map((topic) => topic.key));
  const facts: Fact[] = hits.map((hit, index) => {
    const name = oneBlock(names.get(hit.topicKey) ?? hit.topicKey);
    const clean = oneBlock(cleanSecrets(bodies[index], secrets));
    const body = clipMasked(org(clean), FACT_MAX_CHARS);
    return {
      hit,
      asked: asked.has(hit.topicKey),
      line: maskedPrompt`- [${org(`${name}${SCOPE_MARK[hit.scope] ?? ""}`)}] ${body}`,
      embedText: org(`${name}\n${clean}`),
    };
  });

  const questionVector = await Promise.resolve(input.questionVector ?? null).then(
    (vector) => vector,
    () => null,
  );
  let ordered: Fact[] = [...facts.filter((fact) => fact.asked), ...facts.filter((fact) => !fact.asked)];
  if (questionVector) {
    const vectors = await withinBudget(
      factVectors(db, organizationId, facts).catch((error: unknown) => {
        console.error("[guest-ai] knowledge vectors unavailable — using all facts", error instanceof Error ? error.message : "unknown");
        return null;
      }),
      DRAFT_KNOWLEDGE_EMBED_BUDGET_MS,
    );
    if (!vectors) console.warn("[guest-ai] knowledge vectors not ready — using all facts", { organizationId });
    if (vectors) ordered = pickRelevant(facts, vectors, questionVector);
  }
  if (ordered.length === 0) return null;

  const kept: MaskedText[] = [];
  let used = 0;
  // 글자 한도도 주제 단위 — 한 주제의 층이 다 못 들어가면 그 주제를 통째로 뺀다.
  for (const layers of byTopic(ordered, (fact) => fact.hit.topicKey)) {
    // 주제 하나가 혼자서도 한도를 넘으면(아주 긴 답 여러 층) 버리지 않고 층마다 같은 몫으로 줄인다.
    const over = layers.reduce((sum, { line }) => sum + line.text.length, 0) > TOTAL_MAX_CHARS;
    const lines = layers.map(({ line }) => (over ? clipMasked(line, Math.floor(TOTAL_MAX_CHARS / layers.length) - 1) : line));
    const size = lines.reduce((sum, line) => sum + line.text.length, 0);
    if (used + size > TOTAL_MAX_CHARS) continue;
    kept.push(...lines);
    used += size;
  }
  const dropped = ordered.length - kept.length;
  if (dropped > 0 || found.length >= SEARCH_LIMIT) {
    console.warn("[guest-ai] draft knowledge over limit", { organizationId, dropped, searchFull: found.length >= SEARCH_LIMIT });
  }
  return maskedPrompt`Company-approved facts — use only the ones relevant to the guest's message. Facts under the same label are layers of one topic: read the company-wide fact together with the ones marked for this building or this room. Where they disagree on a point, the narrower one wins (this room, then this building, then company-wide). If a fact conflicts with a note above, use the fact:\n${joinMasked(kept, "\n")}`;
}
