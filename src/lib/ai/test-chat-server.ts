import "server-only";

/**
 * 시험 채팅(문서 51a §12-3) — 대화 없이 실제 초안과 같은 근거 검색 · 정책 · 판정(`gatherDecisionEvidence` · `judgeDecision`)을 탄다.
 * 아무것도 보내지 않고, 넘긴 일 · 후보 · 초안 기록을 만들지 않는다. 남는 것은 `ai_runs` kind=test_chat 한 줄 —
 * 주제 고르기 + 답 쓰기를 합친 비용 · 토큰. 글만 보고 넘긴 질문은 모델을 부르지 않아 줄이 없다. 근거를 찾을 때 질문을 임베딩하는 비용은 (실제 초안처럼) 기록하지 않는다.
 * 손님은 「예약 확정 · 날짜 없음 · Airbnb」로 본다. 비밀값은 모델에도 화면에도 가지 않는다.
 * 자동 응답 조건(51d)은 실제 값 그대로 건다 — 시작 · 모두 멈춤 · 고른 건물(안 고르면 건물 모름 = 꺼짐) · 뺀 주제 · 채널(Airbnb) · 품질,
 * 시간은 지금 시각. 예약 단계는 날짜가 없어 알 수 없으므로 확정 손님 단계가 하나도 안 켜져 있을 때만 막는다. 넘길 단어는 모델 없이 넘김.
 */

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { ANSWER_CORE, ANSWER_LANG_NAMES, runAnswerCore, type AnswerLang } from "@/lib/ai/answer-core";
import type { AutoPolicyRow } from "@/lib/ai/decide";
import { aiAutoSendPlatformOn, loadAutoGate, type DecisionContext, type GatheredEvidence } from "@/lib/ai/decide-server";
import { isUuid } from "@/lib/ai/kb-model";
import { countKnowledgeItems, loadNeverAutoTopics } from "@/lib/ai/kb-search";
import { MASK } from "@/lib/ai/mask";
import type { AiTestAnswer, AiTestEvidence, AiTestInput, AiTestQuestion } from "@/lib/ai/setup-types";
import { AI_TEST_DEFAULT_QUESTIONS } from "@/lib/ai/test-questions";
import type { TopicClassifier } from "@/lib/ai/topic-classify";
import type { callDraftModel } from "@/lib/guest-messages/ai-assist-server";
import { MASKED_CODE } from "@/lib/guest-messages/auto-model";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const TEST_CHAT = {
  promptVersion: "test_chat_v1",
  /** 주제 고르기 + 답 쓰기 두 번까지. 끝나면 실제 값으로 정산한다. */
  reserveMicroUsd: 80_000,
  maxTextChars: 1_000,
  evidenceMax: ANSWER_CORE.evidenceMax,
  evidenceMaxChars: ANSWER_CORE.evidenceMaxChars,
  questionsMax: 10,
} as const;

const LANG_NAMES = ANSWER_LANG_NAMES;
type Lang = AnswerLang;

export type AiTestDeps = { service: Service; now: () => Date; classify?: TopicClassifier; draft?: typeof callDraftModel };
export type AiTestOutcome = { ok: true; answer: AiTestAnswer } | { ok: false; error: "invalid" | "cap_reached" | "cap_zero" | "consent_required" | "failed" };

async function loadTestContext(service: Service, organizationId: string, buildingId: string | null, now: Date): Promise<DecisionContext> {
  const [org, settings, policies, neverAuto, kbCount] = await Promise.all([
    service.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
    service
      .from("ai_org_settings")
      .select("human_active_minutes, max_consecutive_auto, access_info_days_before, reference_auto_send")
      .eq("organization_id", organizationId)
      .maybeSingle(),
    service.from("ai_auto_policies").select("topic_key, building_id, channel, mode").eq("organization_id", organizationId),
    loadNeverAutoTopics(service, organizationId),
    countKnowledgeItems(service, organizationId),
  ]);
  for (const result of [org, settings, policies]) if (result.error) throw new Error(`test context read failed: ${result.error.code ?? "unknown"}`);
  if (!org.data?.timezone) throw new Error("organization timezone missing");
  const row = settings.data;
  const policyRows = (policies.data ?? []) as AutoPolicyRow[];
  const autoGate = await loadAutoGate(service, { organizationId, buildingId, now, hasAutoPolicy: policyRows.some((policy) => policy.mode === "auto") });
  return {
    now,
    timezone: org.data.timezone,
    // 자동 응답 조건은 무시하지 않는다 — 실제로 자동 발송이 안 되는데 「자동 발송」이라고 답하지 않게. 시험 손님은 날짜가 없어 예약 단계를 모른다.
    autoGate: { ...autoGate, stageUnknown: true },
    // 켜기 전 · 멈춤 중에도 시험한다 — 「켰다면 어떻게 할지」를 보여 준다. 나머지 한도는 회사 값(없으면 표 기본값).
    org: {
      enabled: true,
      paused: false,
      humanActiveMinutes: row?.human_active_minutes ?? 30,
      maxConsecutiveAuto: row?.max_consecutive_auto ?? 2,
      accessInfoDaysBefore: row?.access_info_days_before ?? 1,
      referenceAutoSend: row?.reference_auto_send === true,
    },
    platformAutoOn: aiAutoSendPlatformOn(),
    budgetLeft: true,
    conversation: {
      channel: "airbnb",
      bookingStatus: "confirmed",
      checkInDate: null,
      checkOutDate: null,
      aiPausedUntil: null,
      lastGuestAt: now.toISOString(),
      lastHumanReplyAt: null,
      consecutiveAutoCount: 0,
    },
    companyNeverAutoTopics: neverAuto,
    orgKbCount: kbCount,
    buildingId,
    roomId: null,
    guestName: null,
    audience: "booked",
    policyRows,
  };
}

async function knownTopic(service: Service, organizationId: string, key: string): Promise<boolean> {
  if ((KB_DEFAULT_TOPIC_KEYS as readonly string[]).includes(key)) return true;
  const { data, error } = await service.from("knowledge_topics_custom").select("key").eq("organization_id", organizationId).eq("key", key).maybeSingle();
  if (error) throw new Error(`test topic read failed: ${error.code ?? "unknown"}`);
  return data !== null;
}

/** 자리 표시({wifi} · {entry_code_*}) · 가림 표시는 화면에서 모두 같은 가린 글자로. */
function showMasked(text: string): string {
  return text
    .replace(/\{(?:wifi|entry_code)[a-z0-9_]*\}/gi, MASKED_CODE)
    .split(MASK)
    .join(MASKED_CODE);
}

function evidenceOf(gathered: GatheredEvidence, evidenceIds: readonly string[], references: ReadonlyArray<{ id: string; title: string }>): AiTestEvidence[] {
  const hits = new Map(gathered.hits.map((hit) => [hit.itemId, hit]));
  const refs = new Map(gathered.referenceHits.map((hit) => [hit.chunkId, hit]));
  return [
    ...evidenceIds.flatMap((id) => {
      const hit = hits.get(id);
      return hit ? [{ kind: "knowledge" as const, id, topicKey: hit.topicKey, title: null, buildingId: hit.buildingId, companyWide: hit.scope === "org" }] : [];
    }),
    ...references.map((ref) => ({
      kind: "reference" as const,
      id: ref.id,
      topicKey: null,
      title: ref.title,
      buildingId: null,
      companyWide: refs.get(ref.id)?.scope === "org",
    })),
  ];
}

export async function runAiTest(deps: AiTestDeps, organizationId: string, input: AiTestInput): Promise<AiTestOutcome> {
  const { service } = deps;
  const now = deps.now();
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text || text.length > TEST_CHAT.maxTextChars || typeof input.lang !== "string") return { ok: false, error: "invalid" };
  const lang: Lang = Object.hasOwn(LANG_NAMES, input.lang) ? (input.lang as Lang) : "en";
  const buildingId = input.buildingId ?? null;
  const givenTopic = input.topicKey ?? null;
  if ((buildingId !== null && !isUuid(buildingId)) || (givenTopic !== null && typeof givenTopic !== "string")) return { ok: false, error: "invalid" };

  try {
    if (buildingId) {
      const { data, error } = await service.from("buildings").select("id").eq("organization_id", organizationId).eq("id", buildingId).maybeSingle();
      if (error) throw new Error(`test building read failed: ${error.code ?? "unknown"}`);
      if (!data) return { ok: false, error: "invalid" };
    }
    if (givenTopic && !(await knownTopic(service, organizationId, givenTopic))) return { ok: false, error: "invalid" };
    const context = await loadTestContext(service, organizationId, buildingId, now);

    // 주제 → 근거 → 답 → 판정은 자동 응답과 같은 함수(`runAnswerCore`).
    const result = await runAnswerCore(deps, {
      organizationId,
      context,
      guestText: text,
      lang,
      topicKey: givenTopic,
      now,
      budget: { kind: "test_chat", reserveMicroUsd: TEST_CHAT.reserveMicroUsd, promptVersion: TEST_CHAT.promptVersion },
      reservationLine: "Confirmed booking. No dates are known.",
      tag: "ai-test-chat",
    });
    if (result.kind === "refused") return { ok: false, error: result.error };
    if (result.kind === "early") {
      // 아직 찾아보지 않았다 — 「근거 없음 · 주제 모름」은 사실이 아니라서 보여 주지 않는다.
      const reasons = result.decision.reasons.filter((reason) => reason !== "no_evidence" && reason !== "topic_unknown");
      return { ok: true, answer: { action: "handoff", reasons, body: null, topicKey: givenTopic, evidence: [] } };
    }
    const { decision } = result;
    return {
      ok: true,
      answer: {
        action: decision.action,
        reasons: decision.reasons,
        body: result.body === null ? null : showMasked(result.body),
        topicKey: result.topicKey,
        evidence: evidenceOf(result.gathered, decision.evidenceIds, result.references),
      },
    };
  } catch (error) {
    console.error("[ai-test-chat]", error instanceof Error ? error.name : "unknown");
    return { ok: false, error: "failed" };
  }
}

/** 시험 질문 — 지난 대화를 가져왔으면 그때 나온 (가린) 손님 질문을 앞에, 모자라면 기본 질문으로 채운다. */
export async function loadTestQuestions(service: Service, organizationId: string): Promise<AiTestQuestion[]> {
  const defaults: AiTestQuestion[] = AI_TEST_DEFAULT_QUESTIONS.map((question) => ({ ...question, source: "default" }));
  const { data: job, error: jobError } = await service
    .from("ai_import_jobs")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", "past_conversations")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (jobError) throw new Error(`test questions read failed: ${jobError.code ?? "unknown"}`);
  if (!job) return defaults;
  const { data, error } = await service
    .from("knowledge_candidates")
    .select("id, topic_key, draft_body")
    .eq("organization_id", organizationId)
    .eq("import_job_id", job.id)
    .eq("source", "past_conversation")
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw new Error(`test questions read failed: ${error.code ?? "unknown"}`);
  const ranked = (data ?? [])
    .flatMap((row) => {
      const body = row.draft_body && typeof row.draft_body === "object" && !Array.isArray(row.draft_body) ? (row.draft_body as Record<string, unknown>) : {};
      const question = typeof body.question === "string" ? showMasked(body.question).trim() : "";
      if (!question || question.length > 300) return [];
      const lang = typeof body.lang === "string" ? body.lang : "en";
      return [{ count: typeof body.count === "number" ? body.count : 1, item: { key: `past:${row.id}`, source: "past" as const, topicKey: row.topic_key, text: { [lang]: question } } }];
    })
    .sort((a, b) => b.count - a.count);
  const seen = new Set<string>();
  const past: AiTestQuestion[] = [];
  for (const { item } of ranked) {
    const text = Object.values(item.text)[0];
    if (seen.has(text) || past.length >= TEST_CHAT.questionsMax) continue;
    seen.add(text);
    past.push(item);
  }
  return [...past, ...defaults].slice(0, TEST_CHAT.questionsMax);
}
