import "server-only";

/**
 * 시험 채팅(문서 51a §12-3) — 대화 없이 실제 초안과 같은 근거 검색 · 정책 · 판정(`gatherDecisionEvidence` · `judgeDecision`)을 탄다.
 * 아무것도 보내지 않고, 넘긴 일 · 후보 · 초안 기록을 만들지 않는다. 남는 것은 `ai_runs` kind=test_chat 한 줄 —
 * 주제 고르기 + 답 쓰기를 합친 비용 · 토큰. 글만 보고 넘긴 질문은 모델을 부르지 않아 줄이 없다. 근거를 찾을 때 질문을 임베딩하는 비용은 (실제 초안처럼) 기록하지 않는다.
 * 손님은 「예약 확정 · 날짜 없음 · Airbnb」로 본다. 비밀값은 모델에도 화면에도 가지 않는다.
 */

import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { decideAiAction, type AutoPolicyRow, type DecisionInput } from "@/lib/ai/decide";
import { decisionInputOf, gatherDecisionEvidence, judgeDecision, type DecisionContext, type GatheredEvidence } from "@/lib/ai/decide-server";
import { cleanSecrets } from "@/lib/ai/kb-import-server";
import { isUuid } from "@/lib/ai/kb-model";
import { equipmentPromptBlock } from "@/lib/ai/equipment-server";
import { countKnowledgeItems, loadNeverAutoTopics, type KbHit } from "@/lib/ai/kb-search";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { joinMasked, MASK, maskedPrompt, maskForModel, type MaskedText } from "@/lib/ai/mask";
import { canSendOverseas, loadDraftProfile } from "@/lib/ai/org-settings-server";
import { NO_USAGE, type ModelUsage } from "@/lib/ai/providers/text-model";
import { reserveAiRun, settleAiRun } from "@/lib/ai/run-budget";
import type { AiTestAnswer, AiTestEvidence, AiTestInput, AiTestQuestion } from "@/lib/ai/setup-types";
import { AI_TEST_DEFAULT_QUESTIONS } from "@/lib/ai/test-questions";
import { buildClassifyPrompt, classifyWithClaude, keywordTopic, loadClassifyTopics, readClassified, type TopicClassifier } from "@/lib/ai/topic-classify";
import { hasAnthropicKey, isGuestAiFake } from "@/lib/guest-messages/ai-config";
import { callDraftModel } from "@/lib/guest-messages/ai-assist-server";
import { buildDraftSystemPrompt } from "@/lib/guest-messages/ai-business-context";
import { MASKED_CODE } from "@/lib/guest-messages/auto-model";
import { getOrgAiBusinessPhrase } from "@/lib/org-settings";
import { envAllowsSend } from "@/lib/org-settings-model";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export const TEST_CHAT = {
  promptVersion: "test_chat_v1",
  /** 주제 고르기 + 답 쓰기 두 번까지. 끝나면 실제 값으로 정산한다. */
  reserveMicroUsd: 80_000,
  maxTextChars: 1_000,
  evidenceMax: 6,
  evidenceMaxChars: 1_500,
  questionsMax: 10,
} as const;

const PAGE = 1_000;
const LANG_NAMES = { ko: "Korean", ja: "Japanese", en: "English" } as const;
type Lang = keyof typeof LANG_NAMES;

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
  return {
    now,
    timezone: org.data.timezone,
    // 켜기 전 · 멈춤 중에도 시험한다 — 「켰다면 어떻게 할지」를 보여 준다. 나머지 한도는 회사 값(없으면 표 기본값).
    org: {
      enabled: true,
      paused: false,
      humanActiveMinutes: row?.human_active_minutes ?? 30,
      maxConsecutiveAuto: row?.max_consecutive_auto ?? 3,
      accessInfoDaysBefore: row?.access_info_days_before ?? 1,
      referenceAutoSend: row?.reference_auto_send === true,
    },
    platformAutoOn: hasAnthropicKey() && envAllowsSend(process.env.GUEST_MESSAGES_SEND_ENABLED, true),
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
    policyRows: (policies.data ?? []) as AutoPolicyRow[],
  };
}

/** 고를 수 있는 주제 — 이 건물에서 쓸 승인 지식이 있는 것 + 회사가 정책을 둔 것(「끔」을 지키려고). */
async function candidateTopicKeys(service: Service, organizationId: string, context: DecisionContext): Promise<string[]> {
  const keys = new Set<string>();
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await service
      .from("knowledge_items")
      .select("topic_key, scope, building_id")
      .eq("organization_id", organizationId)
      .eq("status", "approved")
      .neq("audience", "staff_only")
      .order("id")
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`test topics read failed: ${error.code ?? "unknown"}`);
    for (const row of data ?? []) {
      if (row.scope === "org" || (row.scope === "building" && row.building_id === context.buildingId)) keys.add(row.topic_key);
    }
    if ((data ?? []).length < PAGE) break;
  }
  // `*` 는 주제가 아니라 「모든 주제」 정책 — 후보로 주면 모델이 고를 수 있다. 효과는 판정(resolvePolicyMode)이 고른 주제에 그대로 건다.
  for (const row of context.policyRows) if (row.topic_key !== "*" && (!row.building_id || row.building_id === context.buildingId)) keys.add(row.topic_key);
  return [...keys].sort();
}

async function knownTopic(service: Service, organizationId: string, key: string): Promise<boolean> {
  if ((KB_DEFAULT_TOPIC_KEYS as readonly string[]).includes(key)) return true;
  const { data, error } = await service.from("knowledge_topics_custom").select("key").eq("organization_id", organizationId).eq("key", key).maybeSingle();
  if (error) throw new Error(`test topic read failed: ${error.code ?? "unknown"}`);
  return data !== null;
}

const addUsage = (a: ModelUsage, b: ModelUsage): ModelUsage => ({
  model: b.model,
  inputTokens: a.inputTokens + b.inputTokens,
  outputTokens: a.outputTokens + b.outputTokens,
  costMicroUsd: a.costMicroUsd + b.costMicroUsd,
});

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

  let runId: string | null = null;
  let usage: ModelUsage = NO_USAGE;
  const settle = async (reasons: string[]) => {
    if (runId) await settleAiRun(service, organizationId, runId, usage, { promptVersion: TEST_CHAT.promptVersion, durationMs: Math.max(0, deps.now().getTime() - now.getTime()), reasons });
  };

  try {
    if (buildingId) {
      const { data, error } = await service.from("buildings").select("id").eq("organization_id", organizationId).eq("id", buildingId).maybeSingle();
      if (error) throw new Error(`test building read failed: ${error.code ?? "unknown"}`);
      if (!data) return { ok: false, error: "invalid" };
    }
    if (givenTopic && !(await knownTopic(service, organizationId, givenTopic))) return { ok: false, error: "invalid" };
    const context = await loadTestContext(service, organizationId, buildingId, now);
    const base = { organizationId, guestText: text, now };

    // 1) 글만 보고 넘기는 것(금지 주제 · 지시 섞기 · 끈 주제)은 검색 · 모델 없이 끝낸다 — 판정은 실제와 같은 함수.
    const early = decideAiAction(decisionInputOf(context, { guestText: text, topicKey: givenTopic, model: null }, { hits: [], referenceHits: [] }));
    if (early.reasons.some((reason) => reason.startsWith("forbidden.") || reason === "prompt_injection" || reason === "topic_off")) {
      // 아직 찾아보지 않았다 — 「근거 없음 · 주제 모름」은 사실이 아니라서 보여 주지 않는다.
      const reasons = early.reasons.filter((reason) => reason !== "no_evidence" && reason !== "topic_unknown");
      return { ok: true, answer: { action: "handoff", reasons, body: null, topicKey: givenTopic, evidence: [] } };
    }

    const reserved = await reserveAiRun(service, { organizationId, kind: "test_chat", reserveMicroUsd: TEST_CHAT.reserveMicroUsd, now });
    if (!reserved.ok) return { ok: false, error: reserved.reason };
    runId = reserved.runId;

    // 2) 비밀값 준비 — 못 읽으면 모델에 보내지 않는다(아래 catch).
    const secrets = await loadKbSecrets(service, organizationId);
    const secretList = [...secrets.wifi, ...secrets.entry];
    const cleanAll = async (texts: readonly string[]) =>
      texts.length === 0 ? [] : (await maskStoredAccessCodes(service, organizationId, texts)).map((value) => cleanSecrets(value, secrets));
    const [cleanGuest] = await cleanAll([text]);
    const guestMasked = maskForModel(cleanGuest, { source: "guest", secrets: secretList });

    // 묻는 사이 해외 처리 동의를 거뒀으면 모델을 부르지 않는다(51a §12-4).
    const withdrawn = async (): Promise<AiTestOutcome> => {
      await settle(["consent_required"]);
      return { ok: false, error: "consent_required" };
    };

    // 3) 근거 — 주제를 모르면 자료부터 찾고, 고를 주제가 있을 때만 모델로 고른다.
    let topicKey = givenTopic;
    let gathered = await gatherDecisionEvidence(service, context, { ...base, topicKey, lang });
    if (!topicKey) {
      const keys = await candidateTopicKeys(service, organizationId, context);
      if (keys.length > 0) {
        const topics = await loadClassifyTopics(service, organizationId, keys);
        if (isGuestAiFake()) {
          topicKey = fakeTopic(text, keys) ?? keywordTopic(text, topics);
        } else {
          if (!(await canSendOverseas(service, organizationId))) return await withdrawn();
          const picked = await (deps.classify ?? classifyWithClaude)(buildClassifyPrompt([guestMasked], topics));
          usage = addUsage(usage, picked);
          if (!picked.ok) {
            await settle(["classify_failed"]);
            return { ok: false, error: "failed" };
          }
          topicKey = readClassified(picked.parsed, 1, topics)[0];
        }
      }
      if (topicKey) gathered = await gatherDecisionEvidence(service, context, { ...base, topicKey, lang, referenceHits: gathered.referenceHits });
    }

    const judge = (model: DecisionInput["model"]) => judgeDecision(service, context, { ...base, topicKey, model }, gathered);
    const finish = async (result: Awaited<ReturnType<typeof judge>>, body: string | null): Promise<AiTestOutcome> => {
      await settle(result.decision.reasons);
      const { decision } = result;
      return {
        ok: true,
        answer: {
          action: decision.action,
          reasons: decision.reasons,
          body: decision.action === "handoff" ? null : body,
          topicKey,
          evidence: evidenceOf(gathered, decision.evidenceIds, result.references),
        },
      };
    };

    // 4) 먼저 판정 — 넘김이면 답을 쓰지 않는다.
    const first = await judge(null);
    if (first.decision.action === "handoff") return await finish(first, null);

    // 5) 답 쓰기 — 판정이 고른 근거만, 비밀값을 가리고.
    // 층으로 읽은 답 — 범위를 앞에 적는다(같은 주제에서 더 좁은 범위가 이긴다).
    const hitById = new Map(gathered.hits.map((hit) => [hit.itemId, hit.body ? `${TEST_SCOPE_MARK[hit.scope]}${hit.body}` : hit.body]));
    const refById = new Map(gathered.referenceHits.map((hit) => [hit.chunkId, hit.body]));
    const facts = await cleanAll(
      [...first.decision.evidenceIds.map((id) => hitById.get(id)), ...first.decision.referenceIds.map((id) => refById.get(id))]
        .flatMap((body) => (body ? [body] : []))
        .slice(0, TEST_CHAT.evidenceMax)
        .map((body) => body.slice(0, TEST_CHAT.evidenceMaxChars)),
    );
    if (isGuestAiFake()) {
      const fakeBody = (facts[0] ?? "").replace(TEST_SCOPE_MARK_RE, "");
      return await finish(await judge({ confident: true, checks: [], body: fakeBody }), showMasked(fakeBody));
    }

    const equipment = gathered.equipment ? equipmentPromptBlock(gathered.equipment, secretList) : null;
    const prompt = await buildTestPrompt(service, organizationId, { lang, facts, guest: guestMasked, secrets: secretList, equipment });
    if (!(await canSendOverseas(service, organizationId))) return await withdrawn();
    const draft = await (deps.draft ?? callDraftModel)(prompt.system, prompt.user, lang);
    usage = addUsage(usage, draft);
    if (!draft.ok) {
      await settle(["draft_failed"]);
      return { ok: false, error: "failed" };
    }
    const { output } = draft;
    if (output.kind !== "draft" || !output.text.trim()) return await finish(await judge({ confident: false, checks: [], body: "" }), null);
    const [cleanBody] = await cleanAll([output.text]);
    // 6) 모델 답까지 넣어 실제와 같은 마지막 판정.
    const last = await judge({
      confident: !output.needsHuman,
      checks: output.checks.map((check) => (typeof check === "string" ? check : check.text)),
      body: cleanBody,
      equipmentKeys: output.equipmentKeys ?? null,
    });
    return await finish(last, showMasked(cleanBody));
  } catch (error) {
    console.error("[ai-test-chat]", error instanceof Error ? error.name : "unknown");
    await settle(["failed"]).catch(() => undefined);
    return { ok: false, error: "failed" };
  }
}

/** 가짜 모드 — 기본 질문과 같은 글이면 그 질문의 주제. */
function fakeTopic(text: string, keys: readonly string[]): string | null {
  const found = AI_TEST_DEFAULT_QUESTIONS.find((question) => Object.values(question.text).includes(text));
  return found && keys.includes(found.topicKey) ? found.topicKey : null;
}

const TEST_SCOPE_MARK: Record<KbHit["scope"], string> = { org: "", building: "[this building] ", room: "[this room] " };
const TEST_SCOPE_MARK_RE = /^\[this (?:building|room)\] /;
const TEST_LAYER_RULE =
  "These notes are layers of one topic: read the unmarked company-wide note together with the ones marked for this building or this room. Where they disagree on a point, the narrower one wins (this room, then this building).";

async function buildTestPrompt(
  service: Service,
  organizationId: string,
  input: { lang: Lang; facts: string[]; guest: MaskedText; secrets: string[]; equipment?: MaskedText | null },
): Promise<{ system: MaskedText; user: MaskedText }> {
  const [phrase, profile] = await Promise.all([getOrgAiBusinessPhrase(service, organizationId), loadDraftProfile(service, organizationId)]);
  const org = (value: string) => maskForModel(value, { source: "org", secrets: input.secrets });
  const lines = joinMasked(input.facts.map((fact) => org(`- ${fact}`)), "\n");
  const layered = input.facts.some((fact) => TEST_SCOPE_MARK_RE.test(fact));
  const facts = layered ? maskedPrompt`${org(TEST_LAYER_RULE)}\n${lines}` : lines;
  const notes = input.equipment ? maskedPrompt`${facts}\n\n${input.equipment}` : facts;
  return {
    system: org(buildDraftSystemPrompt(phrase, profile)),
    user: maskedPrompt`${org(`Write the reply in ${LANG_NAMES[input.lang]}.`)}\n\n## Reservation\n${org("Confirmed booking. No dates are known.")}\n\n## Building notes\n${notes}\n\n## Message to answer\n${input.guest}`,
  };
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
