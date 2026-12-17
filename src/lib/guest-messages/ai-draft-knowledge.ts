import "server-only";

/**
 * 직원용 초안에 넣는 회사 지식(51 §7-2 F2 1번 · 51a §12-5).
 *
 * - 승인된 지식만, 이 회사 · 이 대화의 건물 · 방 · 손님 단계에 맞는 것만 — 거르기는 DB 함수 `ai_kb_search` 하나가 한다.
 * - 질문 주제를 알아내려고 모델을 더 부르지 않는다. 맞는 지식을 함께 주고 초안 모델이 고른다.
 *   글이 많을 때만 질문에 주제 이름이 나온 것을 앞으로 옮기고, 넘치는 것은 뺀다.
 * - 지식이 없거나 읽기 · 가리기가 실패하면 null — 초안은 지식 없이 그대로 만든다.
 * - `kb-import-server` 는 부르지 않는다(past-import → ai-assist-server 로 돌아오는 순환).
 */

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { decisionBookingStatus } from "@/lib/ai/decide";
import { replaceSecretValues, type KbSecretValues } from "@/lib/ai/kb-model";
import { loadTopicNames, searchKnowledge, type KbHit } from "@/lib/ai/kb-search";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { clipMasked, joinMasked, maskForModel, maskedPrompt, type MaskedText } from "@/lib/ai/mask";
import { keywordTopic, loadClassifyTopics } from "@/lib/ai/topic-classify";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import type { GuestLang } from "@/lib/guest-messages/guest-info-model";
import type { ConversationDbRow } from "@/lib/guest-messages/inbox-server";
import { scrubSecretSentences } from "@/lib/guest-messages/reply-candidates-model";

type Service = ReturnType<typeof getSupabaseServiceClient>;

/** DB 함수가 주는 가장 큰 개수. */
const SEARCH_LIMIT = 100;
/** 지식 하나 · 전체 글자 수 — 초안 비용이 지식 양만큼 끝없이 커지지 않게. */
const FACT_MAX_CHARS = 1_500;
const TOTAL_MAX_CHARS = 6_000;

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

export async function loadDraftKnowledge(
  db: Service,
  input: { organizationId: string; conversation: ConversationDbRow; question: string; lang: GuestLang; now: Date },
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
    const asked = keywordTopic(question, topics);
    const facts = hits.map((hit, index) => {
      const name = oneBlock(names.get(hit.topicKey) ?? hit.topicKey);
      const body = clipMasked(org(oneBlock(cleanSecrets(bodies[index], secrets))), FACT_MAX_CHARS);
      return { asked: hit.topicKey === asked, line: maskedPrompt`- [${org(name)}] ${body}` };
    });

    const kept: MaskedText[] = [];
    let used = 0;
    for (const { line } of [...facts.filter((fact) => fact.asked), ...facts.filter((fact) => !fact.asked)]) {
      if (used + line.text.length > TOTAL_MAX_CHARS) continue;
      kept.push(line);
      used += line.text.length;
    }
    const dropped = facts.length - kept.length;
    if (dropped > 0 || found.length >= SEARCH_LIMIT) {
      console.warn("[guest-ai] draft knowledge over limit", { organizationId, dropped, searchFull: found.length >= SEARCH_LIMIT });
    }
    return maskedPrompt`Company-approved facts (if one conflicts with a note above, use the approved fact):\n${joinMasked(kept, "\n")}`;
  } catch (error) {
    console.error("[guest-ai] draft knowledge unavailable — drafting without it", error instanceof Error ? error.message : "unknown");
    return null;
  }
}
