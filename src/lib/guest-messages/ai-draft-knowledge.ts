import "server-only";

/**
 * 직원용 초안에 넣는 회사 지식(51 §7-2 F2 1번 · 51a §12-5).
 *
 * - 승인된 지식만, 이 회사 · 이 대화의 건물 · 방 · 손님 단계에 맞는 것만 — 거르기는 DB 함수 `ai_kb_search` 하나가 한다.
 * - 질문 주제를 알아내려고 모델을 더 부르지 않는다. 질문 뜻 숫자(임베딩)와 가까운 지식만 고른다
 *   (질문에 주제 이름이 나온 것은 늘 · 그다음 가까운 순서로 `DRAFT_KNOWLEDGE_PICK` 만큼).
 * - 지식 뜻 숫자는 `knowledge_item_texts` 에 남겨 두고 글이 바뀐 것만 다시 만든다(가린 글만 보낸다).
 * - 질문 숫자가 없거나(키 없음 · 동의 거둠 · 실패) 지식 숫자가 다 없으면 예전처럼 전부(주제 이름이 나온 것 먼저 · 글자 한도).
 * - 방 · 건물 지식에는 범위를 적고, 회사 전체 지식과 부딪히면 더 좁은 범위가 이긴다고 알린다.
 * - 지식이 없거나 읽기 · 가리기가 실패하면 null — 초안은 지식 없이 그대로 만든다.
 * - `kb-import-server` 는 부르지 않는다(past-import → ai-assist-server 로 돌아오는 순환).
 */

import { createHash } from "node:crypto";

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { decisionBookingStatus } from "@/lib/ai/decide";
import { replaceSecretValues, suggestTopicFromText, type KbSecretValues } from "@/lib/ai/kb-model";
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
  /** 질문에 이름이 나온 주제를 빼고 점수로 고르는 최대 개수. */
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

/**
 * 질문에 이름이 나온 주제는 늘, 그다음 가까운 순서로 — 가장 가까운 것과 차이 · 바닥 점수 · 개수로 자른다.
 * 넣은 회사 전체 지식 가까이(`scopeMargin`)에 있는 이 건물 · 방 지식은 개수 안에서 가장 먼 일반 지식 자리를 대신한다.
 */
function pickRelevant(facts: readonly Fact[], vectors: readonly number[][], question: readonly number[]): Fact[] {
  const { maxFacts, minScore, margin, scopeMargin } = DRAFT_KNOWLEDGE_PICK;
  const all = facts.map((fact, index) => ({ fact, score: cosineOf(question, vectors[index]) }));
  // 기준 = 이름이 나온 주제까지 포함한 가장 가까운 점수 — 주제가 분명한 질문에 먼 지식이 따라붙지 않게.
  const top = Math.max(0, ...all.map(({ score }) => score));
  const asked = all.filter(({ fact }) => fact.asked);
  const ranked = all.filter(({ fact }) => !fact.asked).sort((a, b) => b.score - a.score);
  const near = ranked.filter(({ score }) => score >= minScore && score >= top - margin).slice(0, maxFacts);

  const orgScores = [...asked, ...near].filter(({ fact }) => fact.hit.scope === "org").map(({ score }) => score);
  const lowestOrg = Math.min(...orgScores);
  const scoped = ranked.filter(
    (entry) => !near.includes(entry) && entry.fact.hit.scope !== "org" && entry.score >= minScore && entry.score >= lowestOrg - scopeMargin,
  );
  for (const entry of scoped) {
    if (near.length < maxFacts) {
      near.push(entry);
      continue;
    }
    // 자리가 없으면 가장 먼 일반(회사 전체) 지식을 뺀다 — 이미 넣은 좁은 범위 지식은 빼지 않는다.
    const weakest = near.findLastIndex(({ fact }) => fact.hit.scope === "org");
    if (weakest < 0) break;
    near.splice(weakest, 1);
    near.push(entry);
  }
  near.sort((a, b) => b.score - a.score);
  return [...asked, ...near].map(({ fact }) => fact);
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
  const { organizationId, conversation, question, lang, now } = input;
  try {
    const target = await loadTarget(db, organizationId, conversation);
    const found = await searchKnowledge(db, { organizationId, ...target, lang, now, limit: SEARCH_LIMIT });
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
    for (const { line } of ordered) {
      if (used + line.text.length > TOTAL_MAX_CHARS) continue;
      kept.push(line);
      used += line.text.length;
    }
    const dropped = ordered.length - kept.length;
    if (dropped > 0 || found.length >= SEARCH_LIMIT) {
      console.warn("[guest-ai] draft knowledge over limit", { organizationId, dropped, searchFull: found.length >= SEARCH_LIMIT });
    }
    return maskedPrompt`Company-approved facts — use only the ones relevant to the guest's message. A fact marked for this room or this building overrides a company-wide fact on the same point. If a fact conflicts with a note above, use the fact:\n${joinMasked(kept, "\n")}`;
  } catch (error) {
    console.error("[guest-ai] draft knowledge unavailable — drafting without it", error instanceof Error ? error.message : "unknown");
    return null;
  }
}
