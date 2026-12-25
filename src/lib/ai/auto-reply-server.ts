import "server-only";

/**
 * AI 자동 응답(묶음 G-1) 읽기 · 쓰기 — docs/product/51d-ai-auto-reply.md §3 · §4.
 *
 * - 모든 읽기 · 쓰기에 조직 id 를 건다. 조직 id · 사용자는 호출부(액션)가 세션에서 넘긴다. 권한도 액션이 본다.
 * - 자동 발송 켜기 · 시작 · 항상 직원은 DB 함수가 회사마다 한 줄로 서서 다시 확인한다(화면 값은 믿지 않는다).
 * - G-1 에서는 고객에게 아무것도 발송하지 않는다. 고객 글 · 답 글은 읽지도 남기지도 않는다.
 */

import {
  AUTO_REPLY_DEFAULT_CONDITIONS,
  AUTO_REPLY_PRESET_VALUES,
  TOPIC_KEY,
  buildingViewOf,
  effectiveTopicMode,
  isAutoReplyMode,
  isAutoReplyPreset,
  isProductStaffOnlyTopic,
  normalizeBuildingPatch,
  normalizeChannels,
  normalizeConditionsPatch,
  normalizeHandoffWords,
  normalizeStages,
  qualityPercents,
  resolveTopicState,
  scheduleOrDefault,
  thresholdsOf,
  type TopicQuality,
} from "@/lib/ai/auto-reply-model";
import {
  AUTO_REPLY_LIMITS,
  type AutoReplyError,
  type AutoReplyMode,
  type AutoReplyTopic,
  type AutoReplyView,
} from "@/lib/ai/auto-reply-types";
import { aiAutoSendPlatformOn } from "@/lib/ai/decide-server";
import { isUuid } from "@/lib/ai/kb-model";
import { loadKbTopics } from "@/lib/ai/kb-server";
import { loadAiConsents } from "@/lib/ai/org-settings-server";
import { isGuestMessageSendEnabledForOrg } from "@/lib/org-settings";
import { AI_DISCLOSURE_DEFAULTS, consentAllows, textMapOf, type ConsentStates } from "@/lib/ai/setup-model";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { buildingDisplayName } from "@/lib/buildings/catalog-model";
import { getDictionary, locales, type Locale } from "@/lib/i18n";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database, Json } from "@/types/database";
import { zonedDayEndExclusive, zonedDayStart, zonedToday } from "@/lib/zoned-date";

type Service = ReturnType<typeof getSupabaseServiceClient>;

/** 쓰기 결과 — 실패 이유 또는 성공(null). 예외(읽기 · 쓰기 실패)는 던진다 — 액션이 `failed` 로 바꾼다. */
type Outcome = AutoReplyError | null;

const DAY_MS = 86_400_000;

function must<T extends { error: { code?: string } | null }>(result: T, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.code ?? "unknown"}`);
  return result;
}

const SETTINGS_COLUMNS =
  "enabled, paused_at, disclosure_text, schedule, auto_started_at, auto_paused_at, auto_wait_minutes, auto_channels, auto_stages, auto_handoff_words, auto_min_samples, auto_min_match_pct, auto_max_reask_pct";

async function readSettings(service: Service, organizationId: string) {
  return must(await service.from("ai_org_settings").select(SETTINGS_COLUMNS).eq("organization_id", organizationId).maybeSingle(), "settings read").data;
}

type AiSwitch = { enabled: boolean; paused_at: string | null } | null;

/** 회사 AI 가 켜져 있고(멈춤 아님) 해외 처리 동의가 살아 있나 — 화면의 `aiOn`. */
function aiOnWith(settings: AiSwitch, consents: ConsentStates): boolean {
  return settings?.enabled === true && !settings.paused_at && consentAllows(consents.overseas_processing, "live");
}

/** 위와 같다 — 꺼진 회사는 동의를 읽지 않는다. 동의를 못 읽으면 던진다(모르면 켜짐으로 보지 않는다). */
async function isAiOn(service: Service, organizationId: string, settings: AiSwitch): Promise<boolean> {
  if (settings?.enabled !== true || settings.paused_at) return false;
  return aiOnWith(settings, await loadAiConsents(service, organizationId));
}

async function readTimezone(service: Service, organizationId: string): Promise<string> {
  const { data } = must(await service.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(), "organization read");
  if (!data?.timezone) throw new Error("organization timezone missing");
  return data.timezone;
}

// ── 읽기 ────────────────────────────────────────────────────────

export type AutoReplyViewer = { organizationId: string; locale: Locale; canManage: boolean; canPause: boolean };

export async function loadAutoReplyView(service: Service, viewer: AutoReplyViewer, now: Date = new Date()): Promise<AutoReplyView> {
  const { organizationId, locale } = viewer;
  const [settings, timezone, kbTopics, policies, quality, answers, catalog, buildingRows] = await Promise.all([
    readSettings(service, organizationId),
    readTimezone(service, organizationId),
    loadKbTopics(service, organizationId, locale),
    // 회사의 주제 방식 줄(건물 · 채널 없음). 줄이 없으면 초안만.
    service.from("ai_auto_policies").select("topic_key, mode, auto_stopped_at, auto_stopped_reason").eq("organization_id", organizationId).is("building_id", null).is("channel", null),
    service.rpc("ai_auto_quality", {
      p_organization_id: organizationId,
      p_since: new Date(now.getTime() - AUTO_REPLY_LIMITS.qualityDays * DAY_MS).toISOString(),
    }),
    service.rpc("ai_auto_topic_answers", { p_organization_id: organizationId, p_now: now.toISOString() }),
    getOrgBuildingCatalog(organizationId),
    service
      .from("ai_auto_building_settings")
      .select("building_id, enabled, excluded_topics, schedule, wait_minutes, channels, stages")
      .eq("organization_id", organizationId),
  ]);
  must(policies, "policies read");
  must(quality, "quality read");
  must(answers, "answers read");
  must(buildingRows, "building settings read");

  const today = zonedToday(timezone, now);
  const dayStart = zonedDayStart(today, timezone);
  const dayEnd = zonedDayEndExclusive(today, timezone);
  const [consents, sendingOn, answered, handedOff] = await Promise.all([
    loadAiConsents(service, organizationId),
    aiAutoSendPlatformOn() ? isGuestMessageSendEnabledForOrg(service, organizationId) : false,
    service
      .from("guest_messages")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("origin", "ai_auto")
      .gte("sent_at", dayStart)
      .lt("sent_at", dayEnd),
    service
      .from("ai_handoffs")
      .select("id", { count: "exact", head: true })
      .eq("organization_id", organizationId)
      .eq("source_product", "guest_message")
      .gte("created_at", dayStart)
      .lt("created_at", dayEnd),
  ]);
  must(answered, "answered count");
  must(handedOff, "handoff count");

  const thresholds = thresholdsOf(settings);
  const policyOf = new Map((policies.data ?? []).map((row) => [row.topic_key, row]));
  const qualityRows = (quality.data ?? []) as Array<{ topic_key: string; samples: number; same_count: number; reask_count: number; answered?: number | null; excluded?: number | null }>;
  const excludedOf = new Map(qualityRows.map((row) => [row.topic_key, Number(row.excluded ?? 0)]));
  const qualityOf = new Map<string, TopicQuality>(
    qualityRows.map((row) => [
      row.topic_key,
      { samples: Number(row.samples), same: Number(row.same_count), reask: Number(row.reask_count), answered: Number(row.answered ?? row.samples) },
    ]),
  );
  const answerOf = new Map(
    ((answers.data ?? []) as Array<{ topic_key: string; org_wide: boolean; building_ids: string[] | null }>).map((row) => [row.topic_key, row]),
  );
  const defaultNames = getDictionary(locale).guestMessages.aiState.topics as Record<string, string>;

  const topics: AutoReplyTopic[] = kbTopics.map((topic) => {
    const product = isProductStaffOnlyTopic(topic.key);
    const topicQuality = qualityOf.get(topic.key) ?? { samples: 0, same: 0, reask: 0 };
    const answer = answerOf.get(topic.key) ?? null;
    const state = resolveTopicState({ staffOnly: product || topic.neverAuto, hasAnswer: answer !== null, quality: topicQuality, thresholds });
    const policy = policyOf.get(topic.key);
    const stored = policy?.mode;
    return {
      key: topic.key,
      name: topic.name ?? defaultNames[topic.key] ?? topic.key,
      companyRule: !product && topic.neverAuto,
      state,
      mode: effectiveTopicMode(isAutoReplyMode(stored) ? stored : null, state, { quality: topicQuality, thresholds }),
      samples: topicQuality.samples,
      excluded: excludedOf.get(topic.key) ?? 0,
      ...qualityPercents(topicQuality),
      answeredBuildings: answer?.org_wide ? "all" : (answer?.building_ids ?? []),
      stopped:
        stored === "confirm" && state !== "staff_only" && policy?.auto_stopped_at && policy.auto_stopped_reason
          ? { at: policy.auto_stopped_at, reason: policy.auto_stopped_reason }
          : null,
    };
  });

  const rowOf = new Map((buildingRows.data ?? []).map((row) => [row.building_id, row]));
  const disclosure = textMapOf(settings?.disclosure_text ?? null);

  return {
    canManage: viewer.canManage,
    canPause: viewer.canPause,
    aiOn: aiOnWith(settings, consents),
    sendingOn,
    autoSendAgreed: consentAllows(consents.auto_send_terms, "live"),
    startedAt: settings?.auto_started_at ?? null,
    pausedAt: settings?.auto_paused_at ?? null,
    timezone,
    conditions: settings
      ? {
          schedule: scheduleOrDefault(settings.schedule),
          waitMinutes: settings.auto_wait_minutes,
          channels: normalizeChannels(settings.auto_channels) ?? AUTO_REPLY_DEFAULT_CONDITIONS.channels,
          stages: normalizeStages(settings.auto_stages) ?? AUTO_REPLY_DEFAULT_CONDITIONS.stages,
        }
      : AUTO_REPLY_DEFAULT_CONDITIONS,
    handoffWords: settings?.auto_handoff_words ?? [],
    thresholds,
    disclosure: disclosure[locale] ?? AI_DISCLOSURE_DEFAULTS[locale] ?? AI_DISCLOSURE_DEFAULTS.en,
    topics,
    // 보관한 건물은 보이지 않는다(카탈로그 순서).
    buildings: catalog.list.map((building) => buildingViewOf(building.id, buildingDisplayName(building, locale), rowOf.get(building.id) ?? null)),
    today: { answered: answered.count ?? 0, handedOff: handedOff.count ?? 0 },
  };
}

// ── 쓰기 ────────────────────────────────────────────────────────

export type AutoReplyActor = { organizationId: string; userId: string };

/** 설정을 바꿔도 되나 — 회사 AI 꺼짐 · 멈춤 · 동의 없음이면 `ai_off`, (요구하면) 시작 전이면 `not_started`. */
async function changeBlock(service: Service, organizationId: string, needStarted: boolean): Promise<Outcome> {
  const settings = await readSettings(service, organizationId);
  if (!(await isAiOn(service, organizationId, settings))) return "ai_off";
  if (needStarted && !settings?.auto_started_at) return "not_started";
  return null;
}

async function knownTopic(service: Service, organizationId: string, topicKey: string, locale: Locale) {
  return (await loadKbTopics(service, organizationId, locale)).find((topic) => topic.key === topicKey) ?? null;
}

function rpcText(result: { data: unknown; error: { code?: string } | null }, what: string): string {
  must(result, what);
  if (typeof result.data !== "string") throw new Error(`${what}: unexpected result`);
  return result.data;
}

/** 시작하기 — 처음 한 번만 값이 적힌다. 이미 시작한 회사는 아무것도 바뀌지 않고 성공(`started: false`). */
export async function startAutoReply(service: Service, actor: AutoReplyActor, preset: unknown, now: Date = new Date()): Promise<{ error: Outcome; started: boolean }> {
  if (!isAutoReplyPreset(preset)) return { error: "invalid", started: false };
  const values = AUTO_REPLY_PRESET_VALUES[preset];
  const result = rpcText(
    await service.rpc("ai_auto_start", {
      p_organization_id: actor.organizationId,
      p_actor: actor.userId,
      p_schedule: values.schedule as unknown as Json,
      p_wait_minutes: values.waitMinutes,
      p_now: now.toISOString(),
    }),
    "auto start",
  );
  if (result === "ai_off") return { error: "ai_off", started: false };
  if (result !== "ok" && result !== "already") throw new Error(`auto start: ${result}`);
  return { error: null, started: result === "ok" };
}

/**
 * 주제 방식 바꾸기. 끄기 · 초안만은 언제나 된다. 직원 확인 후 발송 · 자동 발송은 항상 직원 주제면 거절(`not_ready`)하고,
 * 나머지(회사 AI · 시작 · 승인된 답변 · 최근 품질 · 자동 발송 동의)는 DB 함수가 잠금 안에서 다시 확인한다.
 */
export async function setTopicMode(service: Service, actor: AutoReplyActor, topicKey: unknown, mode: unknown, locale: Locale, now: Date = new Date()): Promise<Outcome> {
  if (typeof topicKey !== "string" || !TOPIC_KEY.test(topicKey) || !isAutoReplyMode(mode)) return "invalid";
  if (!(await knownTopic(service, actor.organizationId, topicKey, locale))) return "not_found";
  const raises = mode === "confirm" || mode === "auto";
  if (raises && isProductStaffOnlyTopic(topicKey)) return "not_ready";
  const result = rpcText(
    await service.rpc("ai_auto_set_topic_mode", {
      p_organization_id: actor.organizationId,
      p_topic_key: topicKey,
      p_mode: mode satisfies AutoReplyMode,
      p_actor: actor.userId,
      p_now: now.toISOString(),
      p_quality_days: AUTO_REPLY_LIMITS.qualityDays,
    }),
    "topic mode",
  );
  if (result === "ok") return null;
  if (result === "ai_off" || result === "not_started" || result === "not_ready" || result === "consent_required") return result;
  throw new Error(`topic mode: ${result}`);
}

/**
 * 회사가 정하는 「항상 직원」. 제품이 정한 주제는 풀 수 없다(`invalid`) — 켜 달라는 요청은 이미 그런 상태라 그대로 성공.
 * 항상 직원으로 돌리는 것은 언제나 되고, 푸는 것은 회사 AI 가 켜져 있을 때만.
 */
export async function setStaffOnlyTopic(service: Service, actor: AutoReplyActor, topicKey: unknown, staffOnly: unknown, locale: Locale): Promise<Outcome> {
  if (typeof topicKey !== "string" || !TOPIC_KEY.test(topicKey) || typeof staffOnly !== "boolean") return "invalid";
  const topic = await knownTopic(service, actor.organizationId, topicKey, locale);
  if (!topic) return "not_found";
  if (isProductStaffOnlyTopic(topicKey)) return staffOnly ? null : "invalid";
  if (!staffOnly) {
    const blocked = await changeBlock(service, actor.organizationId, false);
    if (blocked) return blocked;
  }
  // 기본 주제는 그 키의 줄이 표시 자리다 — 줄이 없으면 세 언어 이름으로 만든다(`createDefaultKnowledgeTopics` 와 같은 꼴). 있는 줄의 이름은 건드리지 않는다.
  const name = Object.fromEntries(
    locales.map((each) => [each, (getDictionary(each).guestMessages.aiState.topics as Record<string, string>)[topicKey] ?? topic.name ?? topicKey]),
  );
  const result = rpcText(
    await service.rpc("ai_auto_set_staff_only", {
      p_organization_id: actor.organizationId,
      p_topic_key: topicKey,
      p_staff_only: staffOnly,
      p_name: name,
      p_actor: actor.userId,
    }),
    "staff only",
  );
  if (result !== "ok") throw new Error(`staff only: ${result}`);
  return null;
}

/**
 * 건물 설정 저장(바뀐 칸만) — 그 회사 건물인지 · 뺀 주제가 있는 주제인지 확인한다.
 * 줄이 없으면 기본값(꺼짐)으로 먼저 만들고, 보낸 칸만 고친다 — 다른 사람이 방금 저장한 다른 칸을 덮지 않는다.
 */
export async function saveBuilding(service: Service, actor: AutoReplyActor, buildingId: unknown, input: unknown, locale: Locale): Promise<Outcome> {
  const patch = normalizeBuildingPatch(input);
  if (!patch || !isUuid(buildingId)) return "invalid";
  const blocked = await changeBlock(service, actor.organizationId, true);
  if (blocked) return blocked;
  const excluded = patch.excludedTopics ?? [];
  const [building, topics] = await Promise.all([
    service.from("buildings").select("id").eq("organization_id", actor.organizationId).eq("id", buildingId).maybeSingle(),
    excluded.length > 0 ? loadKbTopics(service, actor.organizationId, locale) : Promise.resolve([]),
  ]);
  if (!must(building, "building read").data) return "not_found";
  const known = new Set(topics.map((topic) => topic.key));
  if (excluded.some((key) => !known.has(key))) return "not_found";
  must(
    await service
      .from("ai_auto_building_settings")
      .upsert(
        { organization_id: actor.organizationId, building_id: buildingId, enabled: false, excluded_topics: [] },
        { onConflict: "organization_id,building_id", ignoreDuplicates: true },
      ),
    "building create",
  );
  const columns: Database["public"]["Tables"]["ai_auto_building_settings"]["Update"] = { updated_by: actor.userId };
  if (patch.enabled !== undefined) columns.enabled = patch.enabled;
  if (patch.excludedTopics !== undefined) columns.excluded_topics = patch.excludedTopics;
  if (patch.schedule !== undefined) columns.schedule = patch.schedule as unknown as Json | null;
  if (patch.waitMinutes !== undefined) columns.wait_minutes = patch.waitMinutes;
  if (patch.channels !== undefined) columns.channels = patch.channels;
  if (patch.stages !== undefined) columns.stages = patch.stages;
  must(
    await service.from("ai_auto_building_settings").update(columns).eq("organization_id", actor.organizationId).eq("building_id", buildingId),
    "building save",
  );
  return null;
}

/** 회사 조건 저장(바뀐 칸만). */
export async function saveConditions(service: Service, actor: AutoReplyActor, input: unknown): Promise<Outcome> {
  const patch = normalizeConditionsPatch(input);
  if (!patch) return "invalid";
  const blocked = await changeBlock(service, actor.organizationId, true);
  if (blocked) return blocked;
  const columns: Database["public"]["Tables"]["ai_org_settings"]["Update"] = {};
  if (patch.schedule !== undefined) columns.schedule = patch.schedule as unknown as Json;
  if (patch.waitMinutes !== undefined) columns.auto_wait_minutes = patch.waitMinutes;
  if (patch.channels !== undefined) columns.auto_channels = patch.channels;
  if (patch.stages !== undefined) columns.auto_stages = patch.stages;
  must(await service.from("ai_org_settings").update(columns).eq("organization_id", actor.organizationId), "conditions save");
  return null;
}

export async function saveHandoffWords(service: Service, actor: AutoReplyActor, input: unknown): Promise<{ error: Outcome; words: string[] }> {
  const words = normalizeHandoffWords(input);
  if (!words) return { error: "invalid", words: [] };
  const blocked = await changeBlock(service, actor.organizationId, false);
  if (blocked) return { error: blocked, words: [] };
  must(await service.from("ai_org_settings").update({ auto_handoff_words: words }).eq("organization_id", actor.organizationId), "handoff words save");
  return { error: null, words };
}

/**
 * 「모두 멈추기」 — `auto_paused_at` 만 바꾼다(회사 AI 전체 멈춤 `paused_at` 과 다르다).
 * 시작 전(설정 줄이 없거나 `auto_started_at` 이 비었음)이면 멈출 것이 없다 — `not_started`, 설정 줄을 만들지 않는다.
 * 시작한 회사의 멈추기는 회사 AI 가 꺼져 있어도 된다. 이미 멈춘 회사는 처음 멈춘 때 · 사람을 그대로 둔다. 다시 켜기는 회사 AI 가 켜져 있을 때만.
 */
export async function setPaused(service: Service, actor: AutoReplyActor, paused: unknown, now: Date = new Date()): Promise<{ error: Outcome; pausedAt: string | null; changed: boolean }> {
  if (typeof paused !== "boolean") return { error: "invalid", pausedAt: null, changed: false };
  const { organizationId } = actor;
  if (!paused) {
    const blocked = await changeBlock(service, organizationId, true);
    if (blocked) return { error: blocked, pausedAt: null, changed: false };
    const resumed = must(
      await service
        .from("ai_org_settings")
        .update({ auto_paused_at: null, auto_paused_by: null })
        .eq("organization_id", organizationId)
        .not("auto_paused_at", "is", null)
        .select("organization_id"),
      "resume",
    ).data;
    return { error: null, pausedAt: null, changed: (resumed ?? []).length > 0 };
  }
  const before = must(await service.from("ai_org_settings").select("auto_started_at").eq("organization_id", organizationId).maybeSingle(), "pause check").data;
  if (!before?.auto_started_at) return { error: "not_started", pausedAt: null, changed: false };
  // 조건부 update 가 바뀐 줄을 돌려준다 — 이미 멈춘 회사는 0줄(처음 멈춘 때 · 사람 유지). 시작 조건은 쓰는 문장에도 건다.
  const updated = must(
    await service
      .from("ai_org_settings")
      .update({ auto_paused_at: now.toISOString(), auto_paused_by: actor.userId })
      .eq("organization_id", organizationId)
      .not("auto_started_at", "is", null)
      .is("auto_paused_at", null)
      .select("organization_id"),
    "pause",
  ).data;
  const after = must(
    await service.from("ai_org_settings").select("auto_started_at, auto_paused_at").eq("organization_id", organizationId).maybeSingle(),
    "pause read",
  ).data;
  if (!after?.auto_started_at) return { error: "not_started", pausedAt: null, changed: false };
  if (!after.auto_paused_at) throw new Error("pause: not saved");
  return { error: null, pausedAt: after.auto_paused_at, changed: (updated ?? []).length > 0 };
}

/** 자동 응답을 시작한 회사인가 — 메시지함이 대기 답을 물을지 정한다. 못 읽으면 아니라고 본다(메시지함은 그대로 열린다). */
export async function autoReplyStarted(service: Service, organizationId: string): Promise<boolean> {
  const { data, error } = await service.from("ai_org_settings").select("auto_started_at").eq("organization_id", organizationId).maybeSingle();
  if (error) console.error("[ai-auto-reply] started read failed", error.code ?? "unknown");
  return Boolean(data?.auto_started_at);
}
