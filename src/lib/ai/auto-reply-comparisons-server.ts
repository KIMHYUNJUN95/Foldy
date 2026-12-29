import "server-only";

/**
 * 비교 보기 읽기 · 번역 — docs/product/51d-ai-auto-reply.md §5-9.
 *
 * - 모든 읽기에 조직 id. 조직 · 사용자 · 권한은 호출부(액션)가 세션에서 정한다. 대기 답 표에서 비교만 한 줄(shadow)은
 *   로그인 사용자에게 막혀 있어(RLS) 여기서 service_role 로 읽고, 필요한 칸만 내려보낸다.
 * - 두 답의 출입 번호 · 와이파이 값은 권한과 상관없이 가린다(비교에 필요 없다). 비밀값을 못 읽으면 던진다 — 못 가린 글을 보이지 않게.
 *   고객이 쓴 글은 메시지함과 같이 그대로 보인다.
 * - 글은 로그에 남기지 않는다.
 */

import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { sameAnswerText } from "@/lib/ai/auto-reply-compare";
import { readComparedStaff, readGuestAsk, readStaffReply } from "@/lib/ai/auto-reply-exchange";
import {
  AUTO_REPLY_COMPARE_PAGE,
  AUTO_REPLY_LIMITS,
  type AutoReplyCompareCursor,
  type AutoReplyCompareFilter,
  type AutoReplyComparisonItem,
  type AutoReplyComparisonPage,
  type AutoReplyComparisonTranslation,
  type AutoReplyTranslationGap,
} from "@/lib/ai/auto-reply-types";
import { cleanSecrets } from "@/lib/ai/kb-import-server";
import { loadKbSecrets } from "@/lib/ai/kb-server";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { buildingDisplayName } from "@/lib/buildings/catalog-model";
import { ASSIST_PLACEHOLDER_LABELS, fillAssistPlaceholders } from "@/lib/guest-messages/ai-assist-model";
import type { StaffViewLang } from "@/lib/guest-messages/inbox-model";
import { messageTextForTranslation } from "@/lib/guest-messages/message-body";
import type { GuestReadAuth } from "@/lib/guest-messages/read-core";
import { readReplyPreview, replyPreviewKey, writeReplyPreview } from "@/lib/guest-messages/reply-preview-cache";
import { translateGuestMessageCore } from "@/lib/guest-messages/write-core";
import type { Locale } from "@/lib/i18n";
import { createTranslationBudget, deeplTranslate } from "@/lib/review-translate";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type Service = ReturnType<typeof getSupabaseServiceClient>;
type Sample = Pick<
  Database["public"]["Tables"]["ai_auto_samples"]["Row"],
  "id" | "conversation_id" | "guest_message_id" | "building_id" | "channel" | "verdict" | "difference" | "counted" | "reasked" | "compared_at" | "staff_message_ids"
>;

const SAMPLE_COLUMNS = "id, conversation_id, guest_message_id, building_id, channel, verdict, difference, counted, reasked, compared_at, staff_message_ids";
const DAY_MS = 86_400_000;

function must<T extends { error: { code?: string } | null }>(result: T, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.code ?? "unknown"}`);
  return result;
}

type Exchange = {
  sample: Sample;
  askedAt: string;
  /** AI 답의 언어 = 고객 글의 언어. */
  aiLang: string | null;
  staffLang: string | null;
  messages: Array<{ id: string; body: string }>;
  question: string | null;
  ai: string | null;
  staff: AutoReplyComparisonItem["staff"];
};

type StaffText = { texts: string[]; lang: string | null };

/** 비교에 쓴 직원 글 — 적힌 글이 있으면 그 글들(§5-16), 그 전에 비교한 줄이면 첫 사람 답. 남은 글이 없으면 null. */
async function readStaffOf(service: Service, organizationId: string, sample: Sample, reply: { conversation_id: string; guest_sent_at: string }): Promise<StaffText | null> {
  if (!sample.staff_message_ids) {
    const first = await readStaffReply(service, organizationId, reply);
    return first && { texts: [first.body], lang: first.lang };
  }
  const messages = await readComparedStaff(service, organizationId, sample.conversation_id, sample.staff_message_ids);
  if (messages.length === 0) return null;
  // 언어가 섞였으면 영어가 아닌 쪽 — 「이미 영어」로 보고 번역을 건너뛰지 않게.
  const langs = messages.map((message) => message.lang);
  return { texts: messages.map((message) => message.body), lang: langs.find((lang) => lang && !lang.toLowerCase().startsWith("en")) ?? (langs.includes(null) ? null : langs[0]) };
}

/** 표본 → 실제로 비교한 두 글(비밀값은 가리고 `labelLang` 이름표로). */
async function loadExchanges(service: Service, organizationId: string, samples: readonly Sample[], labelLang: Locale): Promise<Exchange[]> {
  if (samples.length === 0) return [];
  const [replies, secrets] = await Promise.all([
    service
      .from("ai_auto_replies")
      .select("conversation_id, guest_message_id, guest_sent_at, body, body_lang")
      .eq("organization_id", organizationId)
      .in(
        "guest_message_id",
        samples.map((sample) => sample.guest_message_id),
      ),
    loadKbSecrets(service, organizationId),
  ]);
  const replyOf = new Map((must(replies, "compared replies read").data ?? []).map((row) => [row.guest_message_id, row]));

  const raw = await Promise.all(
    samples.map(async (sample) => {
      const reply = replyOf.get(sample.guest_message_id);
      if (!reply) return { sample, askedAt: sample.compared_at, aiLang: null, messages: [], question: null, ai: null, staff: null };
      const [ask, staff] = await Promise.all([
        readGuestAsk(service, organizationId, reply),
        sample.verdict === null ? null : readStaffOf(service, organizationId, sample, reply),
      ]);
      return { sample, askedAt: reply.guest_sent_at, aiLang: reply.body_lang, messages: ask.messages, question: ask.text, ai: reply.body, staff };
    }),
  );

  const texts = raw.flatMap((row) => [row.ai, ...(row.staff?.texts ?? [])]).filter((text): text is string => Boolean(text));
  const masked = await maskStoredAccessCodes(service, organizationId, texts);
  const maskedOf = new Map(texts.map((text, i) => [text, masked[i]]));
  const show = (text: string) =>
    fillAssistPlaceholders(messageTextForTranslation(cleanSecrets(maskedOf.get(text) ?? "", secrets)), { entryCode: null, wifi: null }, labelLang).text;

  return raw.map(({ staff, ...row }) => ({
    ...row,
    question: row.question ? messageTextForTranslation(row.question) || null : null,
    ai: row.ai ? show(row.ai) : null,
    staffLang: staff?.lang ?? null,
    staff:
      row.sample.verdict === null
        ? { kind: "ai_sent" as const }
        : !staff
          ? { kind: "missing" as const }
          : row.ai && sameAnswerText(row.ai, staff.texts.join("\n"))
            ? { kind: "as_is" as const }
            : { kind: "reply" as const, text: staff.texts.map(show).filter(Boolean).join("\n\n") },
  }));
}

export async function loadAutoReplyComparisons(
  service: Service,
  viewer: { organizationId: string; locale: Locale },
  input: { topicKey: string; filter: AutoReplyCompareFilter; cursor: AutoReplyCompareCursor | null },
  now: Date = new Date(),
): Promise<AutoReplyComparisonPage> {
  const { organizationId, locale } = viewer;
  const since = new Date(now.getTime() - AUTO_REPLY_LIMITS.qualityDays * DAY_MS).toISOString();
  let query = service
    .from("ai_auto_samples")
    .select(SAMPLE_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("topic_key", input.topicKey)
    .gte("compared_at", since);
  query = input.filter === "reasked" ? query.eq("reasked", true) : query.eq("verdict", input.filter);
  // 같은 바퀴에 비교한 줄은 시각이 같다 — id 까지 봐야 빠지거나 겹치지 않는다.
  if (input.cursor) query = query.or(`compared_at.lt.${input.cursor.at},and(compared_at.eq.${input.cursor.at},id.lt.${input.cursor.id})`);

  const [rows, quality, catalog] = await Promise.all([
    query
      .order("compared_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(AUTO_REPLY_COMPARE_PAGE + 1),
    input.cursor ? null : service.rpc("ai_auto_quality", { p_organization_id: organizationId, p_since: since }),
    getOrgBuildingCatalog(organizationId),
  ]);
  const found = (must(rows, "comparisons read").data ?? []) as Sample[];
  const samples = found.slice(0, AUTO_REPLY_COMPARE_PAGE);
  const last = samples.at(-1);
  const counts = quality
    ? (must(quality, "quality read").data ?? []).find(
        (row) => row.topic_key === input.topicKey,
      )
    : undefined;
  const buildingOf = new Map(catalog.list.map((building) => [building.id, buildingDisplayName(building, locale)]));
  const exchanges = await loadExchanges(service, organizationId, samples, locale);

  return {
    items: exchanges.map(({ sample, askedAt, question, ai, staff }) => ({
      id: sample.guest_message_id,
      conversationId: sample.conversation_id,
      difference: sample.difference,
      reasked: sample.reasked,
      counted: sample.counted,
      askedAt,
      channel: sample.channel,
      building: (sample.building_id && buildingOf.get(sample.building_id)) || null,
      question,
      ai,
      staff,
    })),
    next: found.length > samples.length && last ? { at: last.compared_at, id: last.id } : null,
    stats: quality
      ? {
          samples: Number(counts?.samples ?? 0),
          same: Number(counts?.same_count ?? 0),
          reask: Number(counts?.reask_count ?? 0),
          answered: Number(counts?.answered ?? 0),
          excluded: Number(counts?.excluded ?? 0),
          excludedSame: Number(counts?.excluded_same ?? 0),
          excludedReask: Number(counts?.excluded_reask ?? 0),
        }
      : null,
  };
}

// ── 번역 ────────────────────────────────────────────────────────

const DEEPL_TARGET: Record<StaffViewLang, string> = { ko: "KO", ja: "JA", en: "EN-US" };
/** 한 번에 도는 번역 수 — 스무 건을 한 줄로 세우면 오래 걸리고, 다 풀면 번역 서비스가 거절한다. */
const TRANSLATE_LANES = 6;

/**
 * 이미 그 언어로 쓴 글인가 — 번역 한도를 아낀다. 한국어 · 일본어는 글자의 비율로(이름 · 건물 이름만 한글 · 가나인 영어 글은 옮긴다),
 * 영어는 라틴 글자를 쓰는 다른 언어와 가를 수 없어 적힌 언어로 본다.
 */
export function alreadyIn(text: string, lang: StaffViewLang, known: string | null): boolean {
  const words = text.replace(/\[[^\]]*\]/g, "");
  if (!/\p{L}/u.test(words)) return true;
  const share = (re: RegExp) => (words.match(re)?.length ?? 0) / Math.max(1, words.match(/\p{L}/gu)?.length ?? 0);
  if (lang === "ko") return share(/[가-힣]/g) >= 0.4;
  if (lang === "ja") return /[ぁ-ん]/.test(words) && share(/[ぁ-んァ-ヶ一-鿿ー]/g) >= 0.4;
  return known?.toLowerCase().startsWith("en") === true && share(/[가-힣ぁ-んァ-ヶ一-鿿]/g) < 0.4;
}

export async function translateComparisons(
  service: Service,
  auth: GuestReadAuth,
  guestMessageIds: readonly string[],
  lang: StaffViewLang,
): Promise<{ translations: Record<string, AutoReplyComparisonTranslation>; partial: AutoReplyTranslationGap | null }> {
  const { organizationId } = auth;
  const { data } = must(
    await service
      .from("ai_auto_samples")
      .select(SAMPLE_COLUMNS)
      .eq("organization_id", organizationId)
      .in("guest_message_id", [...guestMessageIds]),
    "comparisons read",
  );
  const exchanges = await loadExchanges(service, organizationId, (data ?? []) as Sample[], lang);
  const translations: Record<string, AutoReplyComparisonTranslation> = {};
  const gaps = new Set<AutoReplyTranslationGap>();
  const budget = createTranslationBudget({ strict: true, organizationId });

  /** 한도 · 동의에 막혔으면 나머지도 막힌다 — 더 부르지 않는다. */
  const blocked = () => gaps.has("limit") || gaps.has("consent");

  /** 가린 자리의 이름표 ↔ 번역에 넣는 표시. 이름표는 이미 고른 언어라, 그대로 넣으면 번역 서비스가 글의 언어를 잘못 읽는다. */
  const marks = [ASSIST_PLACEHOLDER_LABELS.wifi[lang], ASSIST_PLACEHOLDER_LABELS.entryCode[lang]].map((label, i) => ({ label, mark: `[#${i + 1}]` }));

  /** 가린 글만 온다. 자리를 잃은 번역은 쓰지 않는다 — 원문이 낫다. */
  async function translate(shown: string): Promise<string | null> {
    const text = marks.reduce((out, { label, mark }) => out.replaceAll(label, mark), shown);
    const result = await translateMarked(text);
    if (result === null) return null;
    if (marks.some(({ mark }) => text.includes(mark) && !result.includes(mark))) {
      gaps.add("failed");
      return null;
    }
    return marks.reduce((out, { label, mark }) => out.replaceAll(mark, label), result);
  }

  /** 같은 글은 잠깐 기억해 다시 부르지 않는다. */
  async function translateMarked(text: string): Promise<string | null> {
    const key = replyPreviewKey({ organizationId, text, sourceLang: "auto", targetLang: DEEPL_TARGET[lang] });
    const cached = readReplyPreview(key);
    if (cached !== null) return cached;
    if (blocked()) return null;
    const result = await deeplTranslate({ organizationId, text, targetLang: DEEPL_TARGET[lang], budget });
    if (result.status !== "ok") {
      gaps.add(result.reason === "budget_exhausted" ? "limit" : result.reason === "consent_required" ? "consent" : "failed");
      return null;
    }
    const recorded = await service.from("translation_usage").insert({ organization_id: organizationId, feature: "guest_message", char_count: result.chars });
    if (recorded.error) console.error("[ai-auto-reply] translation usage write failed", recorded.error.code ?? "unknown");
    writeReplyPreview(key, result.text);
    return result.text;
  }

  /** 고객 글은 메시지함과 같은 번역(저장된 것 먼저)을 쓴다. 한 줄이라도 못 옮기면 원문을 둔다. */
  async function translateQuestion(messages: Exchange["messages"]): Promise<string | null> {
    const parts: string[] = [];
    for (const message of messages) {
      if (!messageTextForTranslation(message.body)) continue;
      if (blocked()) return null;
      const result = await translateGuestMessageCore(auth, message.id, lang);
      if (!result.ok) {
        gaps.add(result.errorKey === "translation_budget" ? "limit" : result.errorKey === "translation_consent" ? "consent" : "failed");
        return null;
      }
      parts.push(result.text);
    }
    return parts.join("\n") || null;
  }

  const jobs: Array<() => Promise<void>> = [];
  for (const { sample, aiLang, staffLang, messages, question, ai, staff } of exchanges) {
    const put = (part: keyof AutoReplyComparisonTranslation, run: () => Promise<string | null>) =>
      jobs.push(async () => {
        const text = await run();
        if (text) (translations[sample.guest_message_id] ??= {})[part] = text;
      });
    if (question && !alreadyIn(question, lang, aiLang)) put("question", () => translateQuestion(messages));
    if (ai && !alreadyIn(ai, lang, aiLang)) put("ai", () => translate(ai));
    if (staff.kind === "reply" && !alreadyIn(staff.text, lang, staffLang ?? aiLang)) put("staff", () => translate(staff.text));
  }
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(TRANSLATE_LANES, jobs.length) }, async () => {
      while (next < jobs.length) await jobs[next++]();
    }),
  );
  return { translations, partial: gaps.has("limit") ? "limit" : gaps.has("consent") ? "consent" : gaps.has("failed") ? "failed" : null };
}
