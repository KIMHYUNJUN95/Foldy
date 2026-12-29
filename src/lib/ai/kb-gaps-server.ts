import "server-only";

/**
 * 지식베이스 「답변 필요」 읽기 · 제외 · 번역(51a §10-19).
 *
 * - 모든 질의에 조직 id. 답을 못 찾은 줄은 로그인 사용자에게 막혀 있어(RLS) service_role 로 읽는다 — 권한은 부르는 액션이 본다.
 * - 고객 글은 메시지함과 같이 그대로, 직원 답장은 출입 번호 · 와이파이 값과 인사말 속 이름을 가려서 내려보낸다(답변 글로 옮겨 쓰는 글이라).
 * - 글은 로그에 남기지 않는다.
 */

import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { alreadyIn } from "@/lib/ai/auto-reply-comparisons-server";
import { readStaffReply } from "@/lib/ai/auto-reply-exchange";
import {
  KB_GAP_DETAIL_MAX,
  KB_GAP_LOOKBACK_DAYS,
  gapSince,
  gapStamp,
  groupGaps,
  isGapReply,
  needsBookingCheck,
  type KbGapAlert,
  type KbGapAnswer,
  type KbGapGroup,
  type KbGapQuestion,
  type KbGapScope,
} from "@/lib/ai/kb-gaps-model";
import type { KbGapExcluded, KbGapExchange, KbGaps, KbGapTranslation } from "@/lib/ai/kb-types";
import { isProductStaffOnlyTopic } from "@/lib/ai/auto-reply-model";
import { decisionBookingStatus } from "@/lib/ai/decide";
import { getOrgBuildingCatalog } from "@/lib/buildings/catalog";
import { cleanSecrets } from "@/lib/ai/kb-import-server";
import { itemState } from "@/lib/ai/kb-model";
import { loadItemRows, loadKbOrgContext, loadKbSecrets, loadKbTopics } from "@/lib/ai/kb-server";
import { maskGreetingNames } from "@/lib/guest-messages/ai-assist-model";
import type { StaffViewLang } from "@/lib/guest-messages/inbox-model";
import { messageTextForTranslation } from "@/lib/guest-messages/message-body";
import type { GuestReadAuth } from "@/lib/guest-messages/read-core";
import { readReplyPreview, replyPreviewKey, writeReplyPreview } from "@/lib/guest-messages/reply-preview-cache";
import { translateGuestMessageCore } from "@/lib/guest-messages/write-core";
import { createTranslationBudget, deeplTranslate } from "@/lib/review-translate";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

const COLUMNS = "guest_message_id, conversation_id, topic_key, building_id, channel, body, reason_codes, guest_sent_at, gap_notified_at, gap_dismissed_at";
/** PostgREST 한 번에 읽는 상한 — 넘으면 가장 최근 것부터 이만큼만 센다. */
const READ_MAX = 1_000;

function must<T extends { error: { code?: string } | null }>(result: T, what: string): T {
  if (result.error) throw new Error(`${what}: ${result.error.code ?? "unknown"}`);
  return result;
}

/** 한 회사의 답 못 찾은 줄(최근 것부터). `only` = 한 주제의 고른 건물들. */
async function readRows(service: Service, organizationId: string, now: Date, view: "open" | "excluded", only?: KbGapScope) {
  let query = service
    .from("ai_auto_replies")
    .select(COLUMNS)
    .eq("organization_id", organizationId)
    .is("body", null)
    // 다른 까닭으로 넘긴 줄이 상한을 채우지 않게 질의에서 먼저 거른다.
    .or("reason_codes.cs.{no_answer},reason_codes.cs.{no_evidence}")
    .gte("guest_sent_at", gapSince(now, KB_GAP_LOOKBACK_DAYS));
  query = view === "open" ? query.is("gap_dismissed_at", null) : query.not("gap_dismissed_at", "is", null);
  query = only ? query.eq("topic_key", only.topicKey) : query.not("topic_key", "is", null);
  const { data } = must(await query.order("guest_sent_at", { ascending: false }).limit(READ_MAX), "gaps read");
  return (data ?? []).filter((row) => isGapReply(row) && (!only || only.buildingIds.includes(row.building_id)));
}

/** 지금 쓰이는 답 · 볼 주제. 「항상 직원」 주제는 AI 가 답하지 않으니 답을 적어도 바뀌지 않는다 — 뺀다. */
async function readAnswers(service: Service, organizationId: string, now: Date): Promise<{ answers: KbGapAnswer[]; topics: Set<string> }> {
  const [ctx, items, topics] = await Promise.all([loadKbOrgContext(service, organizationId, now), loadItemRows(service, organizationId), loadKbTopics(service, organizationId, "en")]);
  return {
    topics: new Set(topics.filter((topic) => !topic.neverAuto && !isProductStaffOnlyTopic(topic.key)).map((topic) => topic.key)),
    answers: items
      .filter((item) => item.audience !== "staff_only" && itemState({ status: item.status, validFrom: item.valid_from, validUntil: item.valid_until }, ctx.today) === "active")
      .map((item) => ({ id: item.id, topicKey: item.topic_key, scope: item.scope, buildingId: item.building_id, audience: item.audience === "inquiry" ? ("inquiry" as const) : ("booked" as const), approvedAt: item.approved_at })),
  };
}

type GapReplyRow = Awaited<ReturnType<typeof readRows>>[number];
const questionOf = (row: GapReplyRow): KbGapQuestion => ({ messageId: row.guest_message_id, topicKey: row.topic_key!, buildingId: row.building_id, at: row.guest_sent_at });

/** 확정 예약이 없는 대화 — 판정(`decide-server`)과 같은 기준. */
async function unbookedConversations(service: Service, organizationId: string, ids: readonly string[]): Promise<Set<string>> {
  const unbooked = new Set(ids);
  for (let from = 0; from < ids.length; from += 100) {
    const conversations = must(
      await service.from("guest_conversations").select("id, reservation_id").eq("organization_id", organizationId).in("id", ids.slice(from, from + 100)),
      "gap conversations read",
    );
    const byReservation = new Map((conversations.data ?? []).flatMap((row) => (row.reservation_id ? [[row.reservation_id, row.id] as const] : [])));
    if (byReservation.size === 0) continue;
    const reservations = must(
      await service.from("reservations").select("id, status, raw_status:raw_payload->>status").eq("organization_id", organizationId).in("id", [...byReservation.keys()]),
      "gap reservations read",
    );
    for (const row of reservations.data ?? []) {
      if (decisionBookingStatus({ hasReservation: true, reservationStatus: row.status, rawPayloadStatus: row.raw_status }) === "confirmed") unbooked.delete(byReservation.get(row.id)!);
    }
  }
  return unbooked;
}

export async function loadGapGroups(service: Service, organizationId: string, now: Date, only?: KbGapScope): Promise<{ groups: KbGapGroup[]; notified: Set<string>; rows: GapReplyRow[] }> {
  const [read, catalog] = await Promise.all([readRows(service, organizationId, now, "open", only), getOrgBuildingCatalog(organizationId)]);
  // 운영을 끝낸 건물의 질문은 답을 적을 곳이 없다 — 화면과 알림이 같은 것을 센다.
  // 건물 목록은 읽기에 실패해도 빈 채로 온다 — 「답할 것이 없다」로 보이지 않게 오류로 알린다.
  if (catalog.all.length === 0 && read.some((row) => row.building_id !== null)) throw new Error("gap buildings read failed");
  const running = new Set(catalog.list.map((building) => building.id));
  const found = read.filter((row) => row.building_id === null || running.has(row.building_id));
  if (found.length === 0) return { groups: [], notified: new Set(), rows: [] };
  const { answers, topics } = await readAnswers(service, organizationId, now);
  const doubtful = found.filter((row) => topics.has(row.topic_key!) && needsBookingCheck(questionOf(row), answers));
  const unbooked = await unbookedConversations(service, organizationId, [...new Set(doubtful.map((row) => row.conversation_id))]);
  const dropped = new Set(doubtful.filter((row) => unbooked.has(row.conversation_id)).map((row) => row.guest_message_id));
  const rows = found.filter((row) => !dropped.has(row.guest_message_id));
  return {
    groups: groupGaps(rows.map(questionOf), answers, topics),
    notified: new Set(rows.filter((row) => row.gap_notified_at).map((row) => gapStamp(row.topic_key!, row.building_id, row.guest_sent_at))),
    rows,
  };
}

export async function loadGapAlert(service: Service, organizationId: string): Promise<KbGapAlert> {
  const { data } = must(await service.from("ai_org_settings").select("kb_gap_alert, kb_gap_alert_days, kb_gap_alert_count").eq("organization_id", organizationId).maybeSingle(), "gap alert read");
  return { enabled: data?.kb_gap_alert ?? true, days: data?.kb_gap_alert_days ?? 7, count: data?.kb_gap_alert_count ?? 3 };
}

export async function saveGapAlert(service: Service, organizationId: string, alert: KbGapAlert): Promise<void> {
  must(
    await service
      .from("ai_org_settings")
      .upsert({ organization_id: organizationId, kb_gap_alert: alert.enabled, kb_gap_alert_days: alert.days, kb_gap_alert_count: alert.count }, { onConflict: "organization_id" }),
    "gap alert save",
  );
}

/** 고객 글 한 건 — 사진 · 링크 주소는 뺀다. 글이 없으면 null. */
async function readQuestions(service: Service, organizationId: string, messageIds: readonly string[]): Promise<Map<string, { text: string | null; lang: string | null }>> {
  const out = new Map<string, { text: string | null; lang: string | null }>();
  for (let from = 0; from < messageIds.length; from += 100) {
    const { data } = must(
      await service.from("guest_messages").select("id, body, body_lang").eq("organization_id", organizationId).in("id", messageIds.slice(from, from + 100)),
      "gap questions read",
    );
    for (const row of data ?? []) out.set(row.id, { text: messageTextForTranslation(row.body) || null, lang: row.body_lang ?? null });
  }
  return out;
}

export async function loadGaps(service: Service, organizationId: string, now: Date = new Date()): Promise<Pick<KbGaps, "groups" | "questions" | "alert">> {
  const [{ groups }, alert] = await Promise.all([loadGapGroups(service, organizationId, now), loadGapAlert(service, organizationId)]);
  const questions = await readQuestions(service, organizationId, groups.map((group) => group.latestMessageId));
  return { groups, alert, questions: Object.fromEntries([...questions].flatMap(([id, { text }]) => (text ? [[id, text]] : []))) };
}

/** 직원 답장 — 옮겨 쓸 수 있게 가린 글. 못 가리면 던진다(가리지 못한 글을 보이지 않게). */
async function readReplies(service: Service, organizationId: string, rows: readonly GapReplyRow[]): Promise<Map<string, { text: string; lang: string | null }>> {
  const [replies, secrets] = await Promise.all([Promise.all(rows.map((row) => readStaffReply(service, organizationId, row))), loadKbSecrets(service, organizationId)]);
  const found = rows.flatMap((row, i) => {
    const reply = replies[i];
    return reply ? [{ id: row.guest_message_id, body: reply.body, lang: reply.lang }] : [];
  });
  const masked = await maskStoredAccessCodes(service, organizationId, found.map((each) => each.body));
  return new Map(found.flatMap((each, i) => {
    const text = maskGreetingNames(messageTextForTranslation(cleanSecrets(masked[i], secrets))).trim();
    return text ? [[each.id, { text, lang: each.lang }] as const] : [];
  }));
}

/** 화면에 보인 것과 같은 줄 — 기간 안의 남은 질문. */
async function openRows(service: Service, organizationId: string, scope: KbGapScope, days: number, now: Date): Promise<GapReplyRow[]> {
  const { groups, rows } = await loadGapGroups(service, organizationId, now, scope);
  const since = Date.parse(gapSince(now, days));
  const open = new Set(groups.flatMap((group) => group.times.map((at) => gapStamp(group.topicKey, group.buildingId, at))));
  return rows.filter((row) => open.has(gapStamp(row.topic_key!, row.building_id, row.guest_sent_at)) && Date.parse(row.guest_sent_at) >= since);
}

/** 고른 건물들의 남은 질문과 그때 직원이 보낸 답장(최근 것부터). */
export async function loadGapExchanges(service: Service, organizationId: string, scope: KbGapScope, days: number, now: Date = new Date()): Promise<KbGapExchange[]> {
  const shown = (await openRows(service, organizationId, scope, days, now)).slice(0, KB_GAP_DETAIL_MAX);
  if (shown.length === 0) return [];
  const [questions, replies] = await Promise.all([readQuestions(service, organizationId, shown.map((row) => row.guest_message_id)), readReplies(service, organizationId, shown)]);
  return shown.map((row) => ({
    id: row.guest_message_id,
    at: row.guest_sent_at,
    channel: row.channel,
    question: questions.get(row.guest_message_id)?.text ?? null,
    reply: replies.get(row.guest_message_id)?.text ?? null,
    replyLang: replies.get(row.guest_message_id)?.lang ?? null,
  }));
}

/** 기간 안의 남은 질문을 목록에서 뺀다. `until` 뒤에 새로 온 질문은 남는다(보지 못한 질문이라). 돌려주는 때가 되돌리기 열쇠. */
export async function dismissGaps(service: Service, auth: { organizationId: string; userId: string }, scope: KbGapScope, days: number, until: string, now: Date = new Date()): Promise<{ dismissedAt: string; count: number }> {
  const rows = await openRows(service, auth.organizationId, scope, days, now);
  const ids = rows.filter((row) => Date.parse(row.guest_sent_at) <= Date.parse(until)).map((row) => row.guest_message_id);
  const dismissedAt = now.toISOString();
  let count = 0;
  for (let from = 0; from < ids.length; from += 100) {
    const { data } = must(
      await service
        .from("ai_auto_replies")
        .update({ gap_dismissed_at: dismissedAt, gap_dismissed_by: auth.userId })
        .eq("organization_id", auth.organizationId)
        .in("guest_message_id", ids.slice(from, from + 100))
        .is("gap_dismissed_at", null)
        .select("guest_message_id"),
      "gap dismiss",
    );
    count += (data ?? []).length;
  }
  return { dismissedAt, count };
}

export async function restoreGaps(service: Service, organizationId: string, topicKey: string, dismissedAt: string): Promise<number> {
  const { data } = must(
    await service
      .from("ai_auto_replies")
      .update({ gap_dismissed_at: null, gap_dismissed_by: null })
      .eq("organization_id", organizationId)
      .eq("topic_key", topicKey)
      .eq("gap_dismissed_at", dismissedAt)
      .select("guest_message_id"),
    "gap restore",
  );
  return (data ?? []).length;
}

/** 제외 내역 — 한 번에 뺀 질문을 한 줄로(최근에 뺀 것부터). */
export async function loadExcludedGaps(service: Service, organizationId: string, now: Date = new Date()): Promise<KbGapExcluded[]> {
  const rows = await readRows(service, organizationId, now, "excluded");
  const groups = new Map<string, KbGapExcluded & { messageId: string }>();
  for (const row of rows) {
    const key = `${row.gap_dismissed_at}|${row.topic_key}`;
    const group = groups.get(key);
    if (group) {
      group.count += 1;
      if (!group.buildingIds.includes(row.building_id)) group.buildingIds.push(row.building_id);
    } else groups.set(key, { key, topicKey: row.topic_key!, buildingIds: [row.building_id], dismissedAt: row.gap_dismissed_at!, count: 1, question: null, messageId: row.guest_message_id });
  }
  const list = [...groups.values()].sort((a, b) => Date.parse(b.dismissedAt) - Date.parse(a.dismissedAt));
  const questions = await readQuestions(service, organizationId, list.map((group) => group.messageId));
  return list.map(({ messageId, ...group }) => ({ ...group, question: questions.get(messageId)?.text ?? null }));
}

const DEEPL_TARGET: Record<StaffViewLang, string> = { ko: "KO", ja: "JA", en: "EN-US" };
const TRANSLATE_LANES = 5;
const tokensOf = (text: string): string[] => text.match(/\{[a-z_]+\}/g) ?? [];

/** 보는 사람 언어로 — 서버가 다시 읽은 글만 옮긴다. 이미 그 언어거나 못 옮긴 글은 빠진다(화면은 원문). 한도 · 동의에 막히면 멈춘다. */
export async function translateGaps(service: Service, auth: GuestReadAuth, messageIds: readonly string[], lang: StaffViewLang, withReplies: boolean): Promise<Record<string, KbGapTranslation>> {
  const { organizationId } = auth;
  const { data } = must(await service.from("ai_auto_replies").select(COLUMNS).eq("organization_id", organizationId).in("guest_message_id", [...messageIds]), "gap translate read");
  const rows = (data ?? []).filter(isGapReply);
  if (rows.length === 0) return {};
  const [questions, replies] = await Promise.all([
    readQuestions(service, organizationId, rows.map((row) => row.guest_message_id)),
    withReplies ? readReplies(service, organizationId, rows) : new Map<string, { text: string; lang: string | null }>(),
  ]);
  const out: Record<string, KbGapTranslation> = {};
  let blocked = false;

  const translateReply = async (text: string): Promise<string | null> => {
    const key = replyPreviewKey({ organizationId, text, sourceLang: "auto", targetLang: DEEPL_TARGET[lang] });
    const cached = readReplyPreview(key);
    if (cached !== null) return cached;
    const result = await deeplTranslate({ organizationId, text, targetLang: DEEPL_TARGET[lang], budget: createTranslationBudget({ strict: true, organizationId }) });
    if (result.status !== "ok") {
      blocked ||= result.reason === "budget_exhausted" || result.reason === "consent_required";
      return null;
    }
    const recorded = await service.from("translation_usage").insert({ organization_id: organizationId, feature: "guest_message", char_count: result.chars });
    if (recorded.error) console.error("[kb-gaps] translation usage write failed", recorded.error.code ?? "unknown");
    // 자리 표시({wifi})를 잃은 번역은 쓰지 않는다 — 원문이 낫다.
    if (tokensOf(text).some((token) => !result.text.includes(token))) return null;
    writeReplyPreview(key, result.text);
    return result.text;
  };

  const jobs = rows.flatMap((row) => {
    const id = row.guest_message_id;
    const question = questions.get(id);
    const reply = replies.get(id);
    const list: Array<() => Promise<void>> = [];
    if (question?.text && !alreadyIn(question.text, lang, question.lang)) {
      list.push(async () => {
        const result = await translateGuestMessageCore(auth, id, lang);
        if (result.ok) (out[id] ??= {}).question = result.text;
        else blocked ||= result.errorKey === "translation_budget" || result.errorKey === "translation_consent";
      });
    }
    if (reply && !alreadyIn(reply.text, lang, reply.lang)) {
      list.push(async () => {
        const text = await translateReply(reply.text);
        if (text) (out[id] ??= {}).reply = text;
      });
    }
    return list;
  });
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(TRANSLATE_LANES, jobs.length) }, async () => {
      while (next < jobs.length && !blocked) await jobs[next++]();
    }),
  );
  return out;
}
