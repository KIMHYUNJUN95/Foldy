"use server";

/**
 * 지식베이스 화면 서버 액션 — PC 「AI 답장 › 지식베이스」 · 모바일 「지식베이스에 넣을까요」 바텀시트 공용(묶음 E0).
 * docs/product/51a §10-8.
 *
 * - 권한은 `KB_ACTION_CAPABILITY` 한 표(src/config/ai-guest-policy.ts): 읽기 = 보기 · 쓰기 · 승인 = 답장 · 지우기 = 관리(어드민).
 *   지원 보기(운영자 · 읽기 전용)는 읽기만. 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 언제나 세션에서. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음, 51a §3-3).
 * - 글은 저장 전에 회사 비밀 값(저장소의 방 · 건물 번호 → 건물 정보의 와이파이 · 옛 출입 번호)을 자리 표시로 바꾼다(결정 7 · 18).
 *   모르는 비밀번호 꼴은 `secret_like` 로 거절.
 * - 지우기는 되돌릴 수 없다(MVP 하드 삭제) — 정책이 바뀐 때는 날짜로 끝내기(결정 8, 기록이 남음).
 */

import { canDoKbAction, type KbAction } from "@/config/ai-guest-policy";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import {
  isDefaultTopicKey,
  isUuid,
  newCustomTopicKey,
  normalizeIdList,
  normalizeItemInput,
  normalizeTexts,
  normalizeTopicName,
  pickLocalizedName,
  sanitizeTexts,
  suggestTopicFromText,
  windowsOverlap,
  type NormalizedItemInput,
  defaultTopicsStartedOf,
} from "@/lib/ai/kb-model";
import {
  ITEM_COLUMNS,
  buildingBelongs,
  candidateForView,
  loadCandidateRows,
  loadItemRows,
  loadKbBuildings,
  loadKbItemDetail,
  loadKbOrgContext,
  loadKbSecrets,
  loadKbTopics,
  loadHandoffReplies,
  loadKbUsage,
  loadTextRows,
  pickSentAnswer,
  saveHandoffKbCandidate,
  toSummary,
  topicExists,
  type ItemRow,
} from "@/lib/ai/kb-server";
import { roomBuildingOf } from "@/lib/ai/rooms-server";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import type {
  KbApproveResult,
  KbAudience,
  KbCandidate,
  KbItemDetail,
  KbCandidateCreateResult,
  KbCandidatesResult,
  KbDefaultTopicsResult,
  KbDeleteResult,
  KbDismissResult,
  KbExcludedRepliesResult,
  KbFailure,
  KbGridResult,
  KbHandoffSuggestion,
  KbHandoffSuggestionResult,
  KbItemPatch,
  KbItemResult,
  KbReplyTranslationsResult,
  KbSaveResult,
  KbScope,
  KbTextInput,
  KbTopic,
  KbTopicCreateResult,
  KbUndoApproveResult,
  KbUndoBlocked,
  KbUndoDismissResult,
} from "@/lib/ai/kb-types";
import { KB_APPROVE_MAX_ROOMS } from "@/lib/ai/kb-types";
import { loadRoomUnitGroups } from "@/lib/ai/equipment-server";
import { findClashes, type KbClashEntry } from "@/lib/ai/kb-review-model";
import { readReplyPreview, replyPreviewKey, writeReplyPreview } from "@/lib/guest-messages/reply-preview-cache";
import { createTranslationBudget, deeplTranslate } from "@/lib/review-translate";
import type { Json } from "@/types/database";
import { getDictionary, locales } from "@/lib/i18n";
import { isCalendarYmd, ymdShift } from "@/lib/tokyo-date";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;
type Gate = { ok: true; organizationId: string; userId: string; locale: string; capabilities: readonly string[]; supportView: boolean } | KbFailure;

const forbidden: KbFailure = { ok: false, error: "forbidden" };
const invalid: KbFailure = { ok: false, error: "invalid" };
const notFound: KbFailure = { ok: false, error: "not_found" };
const failed: KbFailure = { ok: false, error: "failed" };

async function gate(action: KbAction): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return forbidden;
  if (!canDoKbAction(action, session.capabilities, session.supportMode)) return forbidden;
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    locale: session.user.preferredLanguage ?? "en",
    capabilities: session.capabilities,
    supportView: Boolean(session.supportMode),
  };
}

function logFailure(where: string, error: unknown) {
  console.error(`[knowledge-base] ${where}`, error instanceof Error ? error.message : "unknown");
}

// ── 읽기 ───────────────────────────────────────────────────────────────────────

export async function listKnowledgeBase(): Promise<KbGridResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [ctx, topics, buildings, rows, texts, usage, pending, started] = await Promise.all([
      loadKbOrgContext(service, auth.organizationId),
      loadKbTopics(service, auth.organizationId, auth.locale),
      loadKbBuildings(service, auth.organizationId, auth.locale),
      loadItemRows(service, auth.organizationId),
      loadTextRows(service, auth.organizationId),
      loadKbUsage(service, auth.organizationId, null),
      service
        .from("knowledge_candidates")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", auth.organizationId)
        .eq("status", "pending"),
      // 「시작함」 = 기본 주제 줄이 모두 있음. 줄 하나는 「항상 직원」으로 돌린 표시일 수 있어(51d) 줄이 있다는 것만으로는 시작이 아니다.
      service
        .from("knowledge_topics_custom")
        .select("key")
        .eq("organization_id", auth.organizationId)
        .in("key", [...KB_DEFAULT_TOPIC_KEYS]),
    ]);
    if (pending.error) throw new Error(`pending count: ${pending.error.code ?? "unknown"}`);
    if (started.error) throw new Error(`topics started: ${started.error.code ?? "unknown"}`);
    const textsByItem = new Map<string, typeof texts>();
    for (const text of texts) textsByItem.set(text.item_id, [...(textsByItem.get(text.item_id) ?? []), text]);
    return {
      ok: true,
      grid: {
        today: ctx.today,
        baseLang: ctx.baseLang,
        languages: ctx.languages,
        topics,
        buildings,
        items: rows.map((row) => toSummary(row, textsByItem.get(row.id) ?? [], ctx, usage)),
        pendingCount: pending.count ?? 0,
        kbEmpty: rows.length === 0,
        canWrite: canDoKbAction("write", auth.capabilities, auth.supportView),
        canDelete: canDoKbAction("delete", auth.capabilities, auth.supportView),
        supportView: auth.supportView,
        defaultTopicsStarted: defaultTopicsStartedOf((started.data ?? []).map((row) => row.key)),
      },
    };
  } catch (error) {
    logFailure("list", error);
    return failed;
  }
}

/** 항목 하나(글 전체 · 「지난 30일 N번 쓰임」) — 고치기 전에 연다(결정 9). */
export async function getKnowledgeItem(id: string): Promise<KbItemResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  if (!isUuid(id)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const ctx = await loadKbOrgContext(service, auth.organizationId);
    const item = await loadKbItemDetail(service, auth.organizationId, id, ctx);
    return item ? { ok: true, item: await maskItemDetail(service, auth.organizationId, item) } : notFound;
  } catch (error) {
    logFailure("get", error);
    return failed;
  }
}

export async function listKnowledgeCandidates(): Promise<KbCandidatesResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [rows, secrets, excluded] = await Promise.all([
      loadCandidateRows(service, auth.organizationId, { pendingOnly: true }),
      loadKbSecrets(service, auth.organizationId),
      service
        .from("knowledge_candidates")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", auth.organizationId)
        .eq("status", "dismissed")
        .eq("draft_body->>review_state", "excluded"),
    ]);
    if (excluded.error) throw new Error(`excluded count: ${excluded.error.code ?? "unknown"}`);
    const views = rows.map((row) => candidateForView(row, secrets));
    const candidates = await maskCandidateViews(service, auth.organizationId, views);
    return { ok: true, candidates: await withClashes(service, auth.organizationId, auth.locale, candidates).catch((error) => {
      logFailure("clashes", error);
      return candidates;
    }), excludedCount: excluded.count ?? 0 };
  } catch (error) {
    logFailure("candidates", error);
    return failed;
  }
}

// ── 항목 쓰기 공용 ─────────────────────────────────────────────────────────────

type Target = { buildingId: string | null; roomId: string | null };

/** 범위 대상 확인 — 건물 · 방이 이 회사 것인지 · 방 항목은 그 방의 건물도 같이 저장. */
async function resolveTarget(service: Service, organizationId: string, input: NormalizedItemInput): Promise<Target | null> {
  if (input.scope === "org") return { buildingId: null, roomId: null };
  if (input.scope === "building") {
    return input.buildingId && (await buildingBelongs(organizationId, input.buildingId)) ? { buildingId: input.buildingId, roomId: null } : null;
  }
  const room = input.roomId ? await roomBuildingOf(service, organizationId, input.roomId) : null;
  if (!room) return null;
  if (input.buildingId && room.buildingId !== input.buildingId) return null;
  return { buildingId: room.buildingId, roomId: input.roomId };
}

function sameCell(row: ItemRow, cell: { topicKey: string; scope: string; buildingId: string | null; roomId: string | null; audience: KbAudience }) {
  if (row.topic_key !== cell.topicKey || row.scope !== cell.scope || row.audience !== cell.audience) return false;
  if (cell.scope === "building") return row.building_id === cell.buildingId;
  if (cell.scope === "room") return row.room_id === cell.roomId;
  return true;
}

/** 같은 칸에 기간이 겹치는 승인 항목(자기 · 바꿀 항목 빼고). */
async function findConflict(
  service: Service,
  organizationId: string,
  cell: { topicKey: string; scope: string; buildingId: string | null; roomId: string | null; audience: KbAudience },
  window: { validFrom: string | null; validUntil: string | null },
  excludeIds: readonly string[],
): Promise<string | null> {
  const { data, error } = await service
    .from("knowledge_items")
    .select(ITEM_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("topic_key", cell.topicKey)
    .eq("status", "approved");
  if (error) throw new Error(`conflict read: ${error.code ?? "unknown"}`);
  const hit = ((data ?? []) as ItemRow[]).find(
    (row) =>
      !excludeIds.includes(row.id) &&
      sameCell(row, cell) &&
      windowsOverlap({ validFrom: row.valid_from, validUntil: row.valid_until }, window),
  );
  return hit?.id ?? null;
}

/** 저장 전 비밀 값 바꾸기 — 저장소(Vault)의 방 · 건물 값은 DB 가 먼저 가리고, 건물 정보 칸(와이파이 · 옛 출입 번호)은 그다음. */
async function cleanTexts(service: Service, organizationId: string, texts: readonly KbTextInput[]) {
  const [masked, secrets] = await Promise.all([
    maskStoredAccessCodes(service, organizationId, texts.map((text) => text.body)),
    loadKbSecrets(service, organizationId),
  ]);
  const result = sanitizeTexts(
    texts.map((text, i) => ({ lang: text.lang, body: masked[i] })),
    secrets,
  );
  const storedHit = masked.some((body, i) => body !== texts[i].body);
  return { ...result, replaced: result.replaced || storedHit };
}

/** 후보 보기 — 글마다 저장소 값을 가린다(값은 DB 밖으로 안 나옴). */
async function maskCandidateViews(service: Service, organizationId: string, views: KbCandidate[]): Promise<KbCandidate[]> {
  const texts: string[] = [];
  for (const view of views) {
    texts.push(view.question ?? "", view.answer ?? "", ...Object.values(view.bodies), ...Object.values(view.review?.texts ?? {}), ...Object.values(view.review?.varies ?? {}));
  }
  const masked = await maskStoredAccessCodes(service, organizationId, texts);
  let at = 0;
  return views.map((view) => {
    const question = masked[at++];
    const answer = masked[at++];
    const bodies = Object.fromEntries(Object.keys(view.bodies).map((lang) => [lang, masked[at++]]));
    const review = view.review
      ? {
          ...view.review,
          texts: Object.fromEntries(Object.keys(view.review.texts).map((lang) => [lang, masked[at++]])),
          varies: Object.fromEntries(Object.keys(view.review.varies).map((lang) => [lang, masked[at++]])),
        }
      : (view.review ?? null);
    return { ...view, question: view.question === null ? null : question, answer: view.answer === null ? null : answer, bodies, review };
  });
}

const CLASH_MAX_ANSWERS = 300;

/** 정리된 답마다 「다른 주제의 답과 값이 다름」 을 붙인다 — 지금 승인된 답 · 다른 검토 대기 답과 비교(저장하지 않고 볼 때마다). */
async function withClashes(service: Service, organizationId: string, locale: string, candidates: KbCandidate[]): Promise<KbCandidate[]> {
  const optionOf = (row: KbCandidate) => row.review?.option || row.id;
  // 참고 표시라 많으면 앞에서부터만 본다 — 목록이 늦어지지 않게.
  const ready = new Map<string, KbClashEntry>();
  for (const row of candidates) {
    if (row.review?.state !== "ready" || !row.topicKey || row.review.needsBuilding || ready.size >= CLASH_MAX_ANSWERS) continue;
    ready.set(optionOf(row), { id: optionOf(row), topicKey: row.topicKey, buildingId: row.buildingId, approved: false, texts: row.review.texts });
  }
  if (ready.size === 0) return candidates;
  const [ctx, items, texts] = await Promise.all([
    loadKbOrgContext(service, organizationId),
    loadItemRows(service, organizationId),
    loadTextRows(service, organizationId),
  ]);
  const live = items.filter(
    (item) =>
      item.status === "approved" && item.audience === "booked" && item.scope !== "room" && (!item.valid_from || item.valid_from <= ctx.today) && (!item.valid_until || item.valid_until >= ctx.today),
  );
  const liveIds = new Set(live.map((item) => item.id));
  const used = texts.filter((text) => liveIds.has(text.item_id));
  const bodies = await maskStoredAccessCodes(service, organizationId, used.map((text) => text.body));
  const approved = live.map((item): KbClashEntry => ({
    id: item.id,
    topicKey: item.topic_key,
    buildingId: item.building_id,
    approved: true,
    texts: Object.fromEntries(used.flatMap((text, i) => (text.item_id === item.id ? [[text.lang, bodies[i]]] : []))),
  }));
  const clashes = findClashes([...ready.values(), ...approved], locale);
  return candidates.map((row) => (row.review && clashes.has(optionOf(row)) ? { ...row, review: { ...row.review, clashes: clashes.get(optionOf(row)) } } : row));
}

/** 화면으로 보내는 항목 글도 저장소 값 가리기(지원 보기 포함) — 저장 때 가렸어도 옛 줄 · 나중에 넣은 값이 있을 수 있어서. */
async function maskItemDetail(service: Service, organizationId: string, item: KbItemDetail): Promise<KbItemDetail> {
  const masked = await maskStoredAccessCodes(service, organizationId, item.texts.map((text) => text.body));
  return { ...item, texts: item.texts.map((text, i) => ({ ...text, body: masked[i] })) };
}

const ITEM_SOURCE_OF_CANDIDATE: Record<string, ItemRow["source"]> = {
  handoff: "staff_edit",
  edited_reply: "staff_edit",
  past_conversation: "past_conversation",
  gap: "manual",
  manual_import: "manual",
  beds24_import: "beds24_import",
};

type CreateOutcome =
  | { ok: true; itemId: string; maskedSecrets: boolean; endedItemId: string | null }
  | KbFailure;

/**
 * 항목 만들기(승인 상태) — 직접 쓰기 · 후보 승인 둘 다 여기로.
 * `replacesItemId` 가 있으면 옛 항목을 새 시작일 전날로 끝내고 더한다(결정 8). 새 항목 저장이 실패하면 옛 항목 끝날을 되돌린다.
 */
async function createItem(
  service: Service,
  auth: { organizationId: string; userId: string },
  input: NormalizedItemInput,
  origin: { source: ItemRow["source"]; sourceRef: string | null },
  today: string,
): Promise<CreateOutcome> {
  const { organizationId } = auth;
  if (!(await topicExists(service, organizationId, input.topicKey))) return invalid;
  const target = await resolveTarget(service, organizationId, input);
  if (!target) return invalid;
  const cleaned = await cleanTexts(service, organizationId, input.texts);
  if (cleaned.secretLikeLangs.length > 0) return { ok: false, error: "secret_like", langs: cleaned.secretLikeLangs };

  const cell = { topicKey: input.topicKey, scope: input.scope, ...target, audience: input.audience };
  let validFrom = input.validFrom;
  let replaced: ItemRow | null = null;
  let replacedEnd: string | null = null;
  let replacedPrevUntil: string | null = null;
  if (input.replacesItemId) {
    replaced = (await loadItemRows(service, organizationId, [input.replacesItemId]))[0] ?? null;
    if (!replaced) return notFound;
    replacedPrevUntil = replaced.valid_until;
    if (replaced.status !== "approved" || !sameCell(replaced, cell)) return invalid;
    validFrom = validFrom ?? today;
    replacedEnd = ymdShift(validFrom, -1);
    if (replaced.valid_from && replaced.valid_from > replacedEnd) return invalid;
  }
  const window = { validFrom, validUntil: input.validUntil };
  if (window.validFrom && window.validUntil && window.validUntil < window.validFrom) return invalid;
  const conflict = await findConflict(service, organizationId, cell, window, replaced ? [replaced.id] : []);
  if (conflict) return { ok: false, error: "conflict", conflictItemId: conflict };

  if (replaced && replacedEnd) {
    const ended = await service
      .from("knowledge_items")
      .update({ valid_until: replacedEnd, version: replaced.version + 1 })
      .eq("organization_id", organizationId)
      .eq("id", replaced.id)
      .eq("version", replaced.version)
      .select("id")
      .maybeSingle();
    if (ended.error) throw new Error(`end replaced: ${ended.error.code ?? "unknown"}`);
    if (!ended.data) return { ok: false, error: "stale" };
  }
  const restoreReplaced = async () => {
    if (!replaced) return;
    await service
      .from("knowledge_items")
      .update({ valid_until: replacedPrevUntil, version: replaced.version + 2 })
      .eq("organization_id", organizationId)
      .eq("id", replaced.id);
  };

  const now = new Date().toISOString();
  const inserted = await service
    .from("knowledge_items")
    .insert({
      organization_id: organizationId,
      scope: input.scope,
      building_id: target.buildingId,
      room_id: target.roomId,
      topic_key: input.topicKey,
      status: "approved",
      audience: input.audience,
      source: origin.source,
      source_ref: origin.sourceRef,
      valid_from: validFrom,
      valid_until: input.validUntil,
      approved_by: auth.userId,
      approved_at: now,
      created_by: auth.userId,
      version: 1,
      replaced_item_id: replaced?.id ?? null,
      replaced_valid_until: replacedPrevUntil,
    })
    .select("id")
    .single();
  if (inserted.error || !inserted.data) {
    await restoreReplaced();
    throw new Error(`item insert: ${inserted.error?.code ?? "unknown"}`);
  }
  const itemId = inserted.data.id;
  const textInsert = await service.from("knowledge_item_texts").insert(
    cleaned.texts.map((text) => ({ organization_id: organizationId, item_id: itemId, lang: text.lang, body: text.body, machine_translated: false })),
  );
  if (textInsert.error) {
    await service.from("knowledge_items").delete().eq("organization_id", organizationId).eq("id", itemId);
    await restoreReplaced();
    throw new Error(`texts insert: ${textInsert.error.code ?? "unknown"}`);
  }
  return { ok: true, itemId, maskedSecrets: cleaned.replaced, endedItemId: replaced?.id ?? null };
}

async function detailOrFail(service: Service, organizationId: string, id: string, today?: string): Promise<KbItemResult> {
  const ctx = await loadKbOrgContext(service, organizationId);
  const item = await loadKbItemDetail(service, organizationId, id, today ? { ...ctx, today } : ctx);
  return item ? { ok: true, item: await maskItemDetail(service, organizationId, item) } : notFound;
}

// ── 항목 ───────────────────────────────────────────────────────────────────────

export async function createKnowledgeItem(input: unknown): Promise<KbSaveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const normalized = normalizeItemInput(input);
  if (!normalized) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const ctx = await loadKbOrgContext(service, auth.organizationId);
    const created = await createItem(service, auth, normalized, { source: "manual", sourceRef: null }, ctx.today);
    if (!created.ok) return created;
    const detail = await detailOrFail(service, auth.organizationId, created.itemId);
    if (!detail.ok) return detail;
    return { ok: true, item: detail.item, maskedSecrets: created.maskedSecrets, endedItemId: created.endedItemId };
  } catch (error) {
    logFailure("create", error);
    return failed;
  }
}

/** 고치기 — 글 · 손님 단계 · 기간. 같은 정책을 다듬을 때만(정책이 바뀌면 `createKnowledgeItem` + `replacesItemId`). */
export async function updateKnowledgeItem(patch: KbItemPatch): Promise<KbSaveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!patch || !isUuid(patch.id) || !Number.isInteger(patch.expectedVersion)) return invalid;
  const texts = patch.texts === undefined ? undefined : normalizeTexts(patch.texts);
  if (texts === null) return invalid;
  const dateOk = (value: unknown) => value === undefined || value === null || (typeof value === "string" && isCalendarYmd(value));
  if (!dateOk(patch.validFrom) || !dateOk(patch.validUntil)) return invalid;
  if (patch.audience !== undefined && !["booked", "inquiry", "staff_only"].includes(patch.audience)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const row = (await loadItemRows(service, auth.organizationId, [patch.id]))[0];
    if (!row) return notFound;
    if (row.version !== patch.expectedVersion) return { ok: false, error: "stale" };
    const audience = patch.audience ?? row.audience;
    const validFrom = patch.validFrom === undefined ? row.valid_from : patch.validFrom;
    const validUntil = patch.validUntil === undefined ? row.valid_until : patch.validUntil;
    if (validFrom && validUntil && validUntil < validFrom) return invalid;

    let cleaned: ReturnType<typeof sanitizeTexts> | null = null;
    if (texts) {
      cleaned = await cleanTexts(service, auth.organizationId, texts);
      if (cleaned.secretLikeLangs.length > 0) return { ok: false, error: "secret_like", langs: cleaned.secretLikeLangs };
    }
    if (row.status === "approved") {
      const cell = { topicKey: row.topic_key, scope: row.scope, buildingId: row.building_id, roomId: row.room_id, audience };
      const conflict = await findConflict(service, auth.organizationId, cell, { validFrom, validUntil }, [row.id]);
      if (conflict) return { ok: false, error: "conflict", conflictItemId: conflict };
    }

    const nextVersion = row.version + 1;
    const updated = await service
      .from("knowledge_items")
      .update({ audience, valid_from: validFrom, valid_until: validUntil, version: nextVersion })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("version", row.version)
      .select("id")
      .maybeSingle();
    if (updated.error) throw new Error(`item update: ${updated.error.code ?? "unknown"}`);
    if (!updated.data) return { ok: false, error: "stale" };

    if (cleaned) {
      // (item_id, lang) 고유 키는 조직을 안 담아서 upsert 대신 — 이 회사 항목의 글만 고치기 · 넣기 · 지우기.
      const before = new Map((await loadTextRows(service, auth.organizationId, [row.id])).map((text) => [text.lang, text.body]));
      const existing = new Set(before.keys());
      const changed = cleaned.texts.some((text) => before.get(text.lang) !== text.body);
      const keep = new Set(cleaned.texts.map((text) => text.lang));
      for (const text of cleaned.texts) {
        const fields = { body: text.body, machine_translated: false, embedding: null, embed_model: null, content_hash: null };
        const res = existing.has(text.lang)
          ? await service
              .from("knowledge_item_texts")
              .update(fields)
              .eq("organization_id", auth.organizationId)
              .eq("item_id", row.id)
              .eq("lang", text.lang)
          : await service
              .from("knowledge_item_texts")
              .insert({ ...fields, organization_id: auth.organizationId, item_id: row.id, lang: text.lang });
        if (res.error) throw new Error(`text save: ${res.error.code ?? "unknown"}`);
      }
      const drop = [...existing].filter((lang) => !keep.has(lang));
      if (drop.length > 0) {
        const removed = await service
          .from("knowledge_item_texts")
          .delete()
          .eq("organization_id", auth.organizationId)
          .eq("item_id", row.id)
          .in("lang", drop);
        if (removed.error) throw new Error(`texts prune: ${removed.error.code ?? "unknown"}`);
      }
      // 글이 실제로 바뀌면 그때가 새 승인 때다 — 「답변 필요」가 그 전 질문을 끝난 것으로 본다(§10-19). 글이 다 저장된 뒤에만.
      // 객실 답은 그대로 둔다: 여러 객실 승인 되돌리기가 같은 승인 때로 묶음을 찾는다. 승인한 사람도 그대로(되돌릴 사람이 바뀌지 않게).
      if (changed && row.status === "approved" && row.scope !== "room") {
        const stamped = await service
          .from("knowledge_items")
          .update({ approved_at: new Date().toISOString() })
          .eq("organization_id", auth.organizationId)
          .eq("id", row.id)
          .eq("version", nextVersion);
        // 글은 이미 저장됐다 — 질문이 목록에 남을 뿐이라 저장 실패로 알리지 않는다.
        if (stamped.error) logFailure("update_stamp", stamped.error);
      }
    }
    const detail = await detailOrFail(service, auth.organizationId, row.id);
    if (!detail.ok) return detail;
    return { ok: true, item: detail.item, maskedSecrets: cleaned?.replaced ?? false, endedItemId: null };
  } catch (error) {
    logFailure("update", error);
    return failed;
  }
}

/** 날짜로 끝내기(결정 8) — `endDate` 까지 쓰고 그 뒤로는 안 쓴다. 기록은 남는다. */
export async function endKnowledgeItem(input: { id: string; endDate: string; expectedVersion: number }): Promise<KbSaveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!input || !isUuid(input.id) || typeof input.endDate !== "string" || !isCalendarYmd(input.endDate) || !Number.isInteger(input.expectedVersion)) {
    return invalid;
  }
  try {
    const service = getSupabaseServiceClient();
    const row = (await loadItemRows(service, auth.organizationId, [input.id]))[0];
    if (!row) return notFound;
    if (row.version !== input.expectedVersion) return { ok: false, error: "stale" };
    if (row.valid_from && input.endDate < row.valid_from) return invalid;
    const updated = await service
      .from("knowledge_items")
      .update({ valid_until: input.endDate, version: row.version + 1 })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("version", row.version)
      .select("id")
      .maybeSingle();
    if (updated.error) throw new Error(`end: ${updated.error.code ?? "unknown"}`);
    if (!updated.data) return { ok: false, error: "stale" };
    const detail = await detailOrFail(service, auth.organizationId, row.id);
    if (!detail.ok) return detail;
    return { ok: true, item: detail.item, maskedSecrets: false, endedItemId: row.id };
  } catch (error) {
    logFailure("end", error);
    return failed;
  }
}

/** 승인 전(draft) 항목 승인 — 같은 칸에 겹치는 승인 항목이 있으면 `conflict`. */
export async function approveKnowledgeItem(id: string): Promise<KbSaveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!isUuid(id)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const row = (await loadItemRows(service, auth.organizationId, [id]))[0];
    if (!row) return notFound;
    if (row.status !== "draft") return { ok: false, error: "already_decided" };
    const cell = { topicKey: row.topic_key, scope: row.scope, buildingId: row.building_id, roomId: row.room_id, audience: row.audience };
    const conflict = await findConflict(service, auth.organizationId, cell, { validFrom: row.valid_from, validUntil: row.valid_until }, [row.id]);
    if (conflict) return { ok: false, error: "conflict", conflictItemId: conflict };
    const updated = await service
      .from("knowledge_items")
      .update({ status: "approved", approved_by: auth.userId, approved_at: new Date().toISOString(), version: row.version + 1 })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("status", "draft")
      .select("id")
      .maybeSingle();
    if (updated.error) throw new Error(`approve: ${updated.error.code ?? "unknown"}`);
    if (!updated.data) return { ok: false, error: "already_decided" };
    const detail = await detailOrFail(service, auth.organizationId, row.id);
    if (!detail.ok) return detail;
    return { ok: true, item: detail.item, maskedSecrets: false, endedItemId: null };
  } catch (error) {
    logFailure("approve item", error);
    return failed;
  }
}

/** 지우기 — 어드민만 · 되돌릴 수 없음(화면은 확인 모달). 글은 외래 키로 같이 지워진다. */
export async function deleteKnowledgeItem(id: string): Promise<KbDeleteResult> {
  const auth = await gate("delete");
  if (!auth.ok) return auth;
  if (!isUuid(id)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const removed = await service
      .from("knowledge_items")
      .delete()
      .eq("organization_id", auth.organizationId)
      .eq("id", id)
      .select("id");
    if (removed.error) throw new Error(`delete: ${removed.error.code ?? "unknown"}`);
    return (removed.data ?? []).length > 0 ? { ok: true, id } : notFound;
  } catch (error) {
    logFailure("delete", error);
    return failed;
  }
}

// ── 후보 ───────────────────────────────────────────────────────────────────────

const APPROVE_ROOMS_RESULT: Record<string, KbFailure> = {
  not_found: notFound,
  already_decided: { ok: false, error: "already_decided" },
  invalid,
};

/** 넘긴 방들을 같은 실제 객실의 판매 유닛까지 펼친다 — 넘긴 순서 그대로, 펼친 유닛은 그 방 바로 뒤. 이 회사 방이 아니면 null. */
function expandRoomUnits(roomIds: readonly string[], groups: Map<string, { key: string; roomIds: string[] }>) {
  const expanded: string[] = [];
  const seen = new Set<string>();
  const physical = new Set<string>();
  for (const id of roomIds) {
    const group = groups.get(id);
    if (!group) return null;
    physical.add(group.key);
    for (const unit of [id, ...group.roomIds]) {
      if (seen.has(unit)) continue;
      seen.add(unit);
      expanded.push(unit);
    }
  }
  return { roomIds: expanded, roomCount: physical.size };
}

/**
 * 여러 객실 승인(§10-18 결정 9) — DB 함수 `ai_kb_approve_rooms` 한 번(한 트랜잭션): 후보 잠금 · 겹침 검사 · 객실마다 항목 + 글 ·
 * 후보 승인이 전부 되거나 하나도 안 된다. 서버는 표를 직접 고치지 않는다 — 여기서는 글 가리기와 객실 펼치기만.
 */
async function approveForRooms(
  service: Service,
  auth: { organizationId: string; userId: string },
  candidateIds: string[],
  roomIds: string[],
  input: NormalizedItemInput,
  source: ItemRow["source"],
): Promise<KbApproveResult> {
  const { organizationId } = auth;
  if (!(await topicExists(service, organizationId, input.topicKey))) return invalid;
  if (input.validFrom && input.validUntil && input.validUntil < input.validFrom) return invalid;
  const target = expandRoomUnits(roomIds, await loadRoomUnitGroups(service, organizationId));
  if (!target) return invalid;
  const cleaned = await cleanTexts(service, organizationId, input.texts);
  if (cleaned.secretLikeLangs.length > 0) return { ok: false, error: "secret_like", langs: cleaned.secretLikeLangs };

  const { data, error } = await service.rpc("ai_kb_approve_rooms", {
    p_organization_id: organizationId,
    p_actor: auth.userId,
    p_candidate_ids: candidateIds,
    p_room_ids: target.roomIds,
    p_topic_key: input.topicKey,
    p_audience: input.audience,
    p_source: source,
    p_source_ref: `candidate:${candidateIds.join(",")}`.slice(0, 500),
    p_valid_from: input.validFrom,
    p_valid_until: input.validUntil,
    p_texts: cleaned.texts.map((text) => ({ lang: text.lang, body: text.body })),
  });
  if (error) throw new Error(`approve rooms: ${error.code ?? "unknown"}`);
  const row = (data ?? [])[0];
  if (!row) throw new Error("approve rooms: empty");
  if (row.status === "conflict" && row.conflict_item_id) return { ok: false, error: "conflict", conflictItemId: row.conflict_item_id };
  if (row.status !== "ok") {
    const failure = APPROVE_ROOMS_RESULT[row.status];
    if (!failure) throw new Error(`approve rooms: status ${row.status}`);
    return failure;
  }
  const items: KbItemDetail[] = [];
  for (const itemId of row.item_ids ?? []) {
    const detail = await detailOrFail(service, organizationId, itemId);
    if (!detail.ok) return detail;
    items.push(detail.item);
  }
  if (items.length === 0) throw new Error("approve rooms: no items");
  return { ok: true, item: items[0], items, roomCount: target.roomCount, approvedCandidateIds: candidateIds, maskedSecrets: cleaned.replaced, endedItemId: null };
}

/**
 * 후보 승인 — 하나든 여럿이든(「합쳐 승인」, 결정 5) 항목 하나로. `item` 은 화면에서 다듬은 최종 글 · 범위.
 * 먼저 후보들을 「승인」으로 잡고(조건부), 다 못 잡으면 되돌리고 `already_decided`. 항목 저장이 실패해도 되돌린다.
 */
export async function approveKnowledgeCandidates(input: { candidateIds: string[]; item: unknown; roomIds?: string[] }): Promise<KbApproveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(input?.candidateIds);
  // 여러 객실 승인(51a §10-18 결정 9) — 객실마다 같은 글로 항목 하나씩. 빈 배열 · 없음 = 예전 그대로 항목 하나.
  const manyRooms = input?.roomIds !== undefined && !(Array.isArray(input.roomIds) && input.roomIds.length === 0);
  const roomIds = manyRooms ? normalizeIdList(input?.roomIds, KB_APPROVE_MAX_ROOMS) : null;
  if (manyRooms && !roomIds) return invalid;
  const rawItem: unknown =
    roomIds && input?.item && typeof input.item === "object" ? { ...(input.item as Record<string, unknown>), roomId: roomIds[0], buildingId: null } : input?.item;
  const normalized = normalizeItemInput(rawItem);
  if (!ids || !normalized) return invalid;
  if (roomIds && (normalized.scope !== "room" || normalized.replacesItemId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const rows = await loadCandidateRows(service, auth.organizationId, { ids });
    if (rows.length !== ids.length) return notFound;
    if (rows.some((row) => row.status !== "pending")) return { ok: false, error: "already_decided" };

    if (roomIds) return await approveForRooms(service, auth, ids, roomIds, normalized, ITEM_SOURCE_OF_CANDIDATE[rows[0].source] ?? "manual");

    const now = new Date().toISOString();
    const claimed = await service
      .from("knowledge_candidates")
      .update({ status: "approved", decided_by: auth.userId, decided_at: now })
      .eq("organization_id", auth.organizationId)
      .in("id", ids)
      .eq("status", "pending")
      .select("id");
    if (claimed.error) throw new Error(`claim: ${claimed.error.code ?? "unknown"}`);
    const claimedIds = (claimed.data ?? []).map((row) => row.id);
    const release = async () => {
      if (claimedIds.length === 0) return;
      await service
        .from("knowledge_candidates")
        .update({ status: "pending", decided_by: null, decided_at: null })
        .eq("organization_id", auth.organizationId)
        .in("id", claimedIds)
        .eq("decided_at", now);
    };
    if (claimedIds.length !== ids.length) {
      await release();
      return { ok: false, error: "already_decided" };
    }

    const targets: NormalizedItemInput[] = [normalized];
    const origin = { source: ITEM_SOURCE_OF_CANDIDATE[rows[0].source] ?? "manual", sourceRef: `candidate:${ids.join(",")}`.slice(0, 500) };
    const made: Array<Extract<CreateOutcome, { ok: true }>> = [];
    const rollback = async () => {
      if (made.length > 0) {
        const removed = await service
          .from("knowledge_items")
          .delete()
          .eq("organization_id", auth.organizationId)
          .in("id", made.map((item) => item.itemId));
        if (removed.error) logFailure("approve rollback", new Error(removed.error.code ?? "unknown"));
      }
      await release();
    };
    try {
      const ctx = await loadKbOrgContext(service, auth.organizationId);
      for (const target of targets) {
        const created = await createItem(service, auth, target, origin, ctx.today);
        if (!created.ok) {
          await rollback();
          return created;
        }
        made.push(created);
      }
    } catch (error) {
      await rollback();
      throw error;
    }
    const first = made[0];
    const linked = await service
      .from("knowledge_candidates")
      .update({ item_id: first.itemId })
      .eq("organization_id", auth.organizationId)
      .in("id", ids);
    if (linked.error) logFailure("candidate link", new Error(linked.error.code ?? "unknown"));
    const items: KbItemDetail[] = [];
    for (const item of made) {
      const detail = await detailOrFail(service, auth.organizationId, item.itemId);
      if (!detail.ok) return detail;
      items.push(detail.item);
    }
    return {
      ok: true,
      item: items[0],
      items,
      approvedCandidateIds: ids,
      maskedSecrets: made.some((item) => item.maskedSecrets),
      endedItemId: first.endedItemId,
    };
  } catch (error) {
    logFailure("approve candidates", error);
    return failed;
  }
}

/** 후보 거절(하나 · 여럿). 이미 결정된 후보는 건너뛰고, 실제로 거절한 id 만 돌려준다. */
export async function dismissKnowledgeCandidates(candidateIds: string[]): Promise<KbDismissResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(candidateIds, 200);
  if (!ids) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const { data, error } = await service
      .from("knowledge_candidates")
      .update({ status: "dismissed", decided_by: auth.userId, decided_at: new Date().toISOString() })
      .eq("organization_id", auth.organizationId)
      .in("id", ids)
      .eq("status", "pending")
      .select("id");
    if (error) throw new Error(`dismiss: ${error.code ?? "unknown"}`);
    return { ok: true, dismissedCandidateIds: (data ?? []).map((row) => row.id) };
  } catch (error) {
    logFailure("dismiss", error);
    return failed;
  }
}

/** 승인 · 버리기를 되돌릴 수 있는 시간(서버가 본다) — 토스트보다 넉넉하게, 그 사이 AI 가 쓰기 전까지만. */
const UNDO_WINDOW_MS = 10 * 60_000;

/** DB 가 「동의를 거둬서 안 됨」으로 거절할 때의 코드(`ai_past_material_guard_reopen`). */
const CONSENT_REQUIRED = "55000";
const undoBlocked = (reason: KbUndoBlocked): KbFailure => ({ ok: false, error: "stale", undoBlocked: reason });

const UNDO_APPROVE_RESULT: Record<string, KbFailure> = {
  expired: undoBlocked("expired"),
  edited: undoBlocked("edited"),
  used: undoBlocked("used"),
  overlap: undoBlocked("edited"),
  already_decided: { ok: false, error: "already_decided" },
  forbidden,
  invalid,
  not_found: notFound,
};

/**
 * 후보 승인 되돌리기 — DB 함수 `ai_kb_undo_approve` 한 번(한 트랜잭션): 승인으로 만든 항목을 지우고(하드 삭제 — 쓰이기 전이라
 * 남길 기록이 없음) 후보는 승인 대기로, 바꾸기 승인이었으면 옛 항목 끝날을 되살린다. 승인한 사람만 · 10분 안 · 그 사이 안 고치고
 * AI 가 안 썼고 되살릴 기간에 같은 칸 다른 답이 없을 때만 — 판정 · 잠금은 함수 안. 하나라도 못 하면 아무것도 안 바뀐다.
 */
export async function undoApproveKnowledgeCandidates(input: { itemId: string; candidateIds: string[]; itemIds?: string[] }): Promise<KbUndoApproveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(input?.candidateIds);
  if (!input || !isUuid(input.itemId) || !ids) return invalid;
  const given = input.itemIds !== undefined && !(Array.isArray(input.itemIds) && input.itemIds.length === 0);
  const itemIds = given ? normalizeIdList(input.itemIds, 300) : null;
  if (given && (!itemIds || !itemIds.includes(input.itemId))) return invalid;
  try {
    const service = getSupabaseServiceClient();
    // 후보 승인으로 만든 객실 답이면 묶음 전체를 한 트랜잭션으로(`ai_kb_undo_approve_many`) — 화면이 id 를 안 주거나 일부만 줘도
    // 함수가 출처(source_ref)로 같은 승인의 항목을 전부 찾아 지운다. 반쪽이 남지 않는다.
    const anchorRead = await service
      .from("knowledge_items")
      .select("id, scope, source_ref, replaced_item_id")
      .eq("organization_id", auth.organizationId)
      .eq("id", input.itemId)
      .maybeSingle();
    if (anchorRead.error) throw new Error(`undo approve anchor: ${anchorRead.error.code ?? "unknown"}`);
    const anchor = anchorRead.data;
    if (anchor && anchor.scope === "room" && !anchor.replaced_item_id && (anchor.source_ref ?? "").startsWith("candidate:")) {
      const { data, error } = await service.rpc("ai_kb_undo_approve_many", {
        p_organization_id: auth.organizationId,
        p_actor: auth.userId,
        p_item_ids: itemIds ?? [input.itemId],
        p_candidate_ids: ids,
        p_window_seconds: UNDO_WINDOW_MS / 1000,
      });
      if (error?.code === CONSENT_REQUIRED) return undoBlocked("consent");
      if (error) throw new Error(`undo approve many: ${error.code ?? "unknown"}`);
      const row = (data ?? [])[0];
      if (!row?.status) throw new Error("undo approve many: empty");
      if (row.status === "ok") {
        const groups = await loadRoomUnitGroups(service, auth.organizationId);
        const roomCount = new Set((row.room_ids ?? []).map((roomId) => groups.get(roomId)?.key ?? `room:${roomId}`)).size;
        return { ok: true, itemId: input.itemId, itemIds: row.item_ids ?? [input.itemId], roomCount, restoredCandidateIds: ids, restoredItemId: null };
      }
      const failure = UNDO_APPROVE_RESULT[row.status];
      if (!failure) throw new Error(`undo approve many: status ${row.status}`);
      return failure;
    }
    if (itemIds && itemIds.length > 1) return invalid;
    const { data, error } = await service.rpc("ai_kb_undo_approve", {
      p_organization_id: auth.organizationId,
      p_actor: auth.userId,
      p_item_id: input.itemId,
      p_candidate_ids: ids,
      p_window_seconds: UNDO_WINDOW_MS / 1000,
    });
    if (error?.code === CONSENT_REQUIRED) return undoBlocked("consent");
    if (error) throw new Error(`undo approve: ${error.code ?? "unknown"}`);
    const row = (data ?? [])[0];
    if (!row) throw new Error("undo approve: empty");
    if (row.status === "ok") {
      return { ok: true, itemId: input.itemId, itemIds: [input.itemId], restoredCandidateIds: ids, restoredItemId: row.restored_item_id ?? null };
    }
    const failure = UNDO_APPROVE_RESULT[row.status];
    if (!failure) throw new Error(`undo approve: status ${row.status}`);
    return failure;
  } catch (error) {
    logFailure("undo approve", error);
    return failed;
  }
}

/** 버리기 되돌리기 — 이 사람이 10분 안에 버린 후보만 승인 대기로. 하나도 못 돌리면 이유(`stale` expired / `already_decided` / `not_found`). */
export async function undoDismissKnowledgeCandidates(candidateIds: string[]): Promise<KbUndoDismissResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(candidateIds, 200);
  if (!ids) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const since = new Date(Date.now() - UNDO_WINDOW_MS).toISOString();
    const { data, error } = await service
      .from("knowledge_candidates")
      .update({ status: "pending", decided_by: null, decided_at: null })
      .eq("organization_id", auth.organizationId)
      .in("id", ids)
      .eq("status", "dismissed")
      .eq("decided_by", auth.userId)
      .gte("decided_at", since)
      .select("id");
    if (error) throw new Error(`undo dismiss: ${error.code ?? "unknown"}`);
    const restored = new Set((data ?? []).map((row) => row.id));
    if (restored.size > 0) return { ok: true, restoredCandidateIds: ids.filter((id) => restored.has(id)) };

    const rows = await service
      .from("knowledge_candidates")
      .select("id, status, decided_by")
      .eq("organization_id", auth.organizationId)
      .in("id", ids);
    if (rows.error) throw new Error(`undo dismiss read: ${rows.error.code ?? "unknown"}`);
    if ((rows.data ?? []).length === 0) return notFound;
    const mineButOld = (rows.data ?? []).some((row) => row.status === "dismissed" && row.decided_by === auth.userId);
    return mineButOld ? undoBlocked("expired") : { ok: false, error: "already_decided" };
  } catch (error) {
    logFailure("undo dismiss", error);
    return failed;
  }
}

// ── 답장 정리(§10-17) ─────────────────────────────────────────────────────────

/** 「제외 내역」 — AI 가 검토에서 뺀 지난 답장(최근 200개). 보기 권한. */
export async function listExcludedReplies(): Promise<KbExcludedRepliesResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [rows, secrets] = await Promise.all([
      loadCandidateRows(service, auth.organizationId, { excludedOnly: true }),
      loadKbSecrets(service, auth.organizationId),
    ]);
    const views = rows.map((row) => candidateForView(row, secrets));
    return { ok: true, replies: await maskCandidateViews(service, auth.organizationId, views) };
  } catch (error) {
    logFailure("excluded", error);
    return failed;
  }
}

/** 제외된 답장을 검토로 되돌리기 — 다음 정리에서 다시 제외하지 않는다(`review_keep`). */
export async function restoreExcludedReply(candidateId: string): Promise<KbUndoDismissResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!isUuid(candidateId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const row = (await loadCandidateRows(service, auth.organizationId, { ids: [candidateId] }))[0];
    if (!row) return notFound;
    const body = { ...(row.draft_body as Record<string, Json>) };
    if (row.status !== "dismissed" || body.review_state !== "excluded") return { ok: false, error: "already_decided" };
    delete body.review_state;
    delete body.review;
    const { data, error } = await service
      .from("knowledge_candidates")
      .update({ status: "pending", decided_by: null, decided_at: null, draft_body: { ...body, review_keep: true } })
      .eq("organization_id", auth.organizationId)
      .eq("id", candidateId)
      .eq("status", "dismissed")
      .select("id");
    if (error?.code === CONSENT_REQUIRED) return undoBlocked("consent");
    if (error) throw new Error(`restore excluded: ${error.code ?? "unknown"}`);
    return (data ?? []).length > 0 ? { ok: true, restoredCandidateIds: [candidateId] } : { ok: false, error: "already_decided" };
  } catch (error) {
    logFailure("restore excluded", error);
    return failed;
  }
}

const DEEPL_TARGET: Record<string, string> = { ko: "KO", ja: "JA", en: "EN-US" };

/**
 * 근거 답장 → 보는 사람 언어. 원문은 서버가 DB 에서 읽고, 화면과 같이 비밀 값을 가린 글만 번역에 보낸다. 한 번에 20개까지.
 * 번역하지 못한 줄은 빠진다(화면은 원문을 보여 준다). 한도 · 동의는 `deeplTranslate` 가 본다.
 */
export async function translatePastReplies(candidateIds: string[]): Promise<KbReplyTranslationsResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(candidateIds);
  const targetLang = DEEPL_TARGET[auth.locale];
  if (!ids || !targetLang) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const [rows, secrets] = await Promise.all([
      loadCandidateRows(service, auth.organizationId, { ids }),
      loadKbSecrets(service, auth.organizationId),
    ]);
    const past = rows.filter((row) => row.source === "past_conversation").map((row) => candidateForView(row, secrets));
    const views = await maskCandidateViews(service, auth.organizationId, past);
    const translations: Record<string, string> = {};
    for (const view of views) {
      if (!view.answer) continue;
      const cacheKey = replyPreviewKey({ organizationId: auth.organizationId, text: view.answer, sourceLang: "auto", targetLang });
      const cached = readReplyPreview(cacheKey);
      if (cached !== null) {
        translations[view.id] = cached;
        continue;
      }
      const result = await deeplTranslate({
        organizationId: auth.organizationId,
        text: view.answer,
        targetLang,
        budget: createTranslationBudget({ strict: true, organizationId: auth.organizationId }),
      });
      if (result.status !== "ok") break;
      const recorded = await service.from("translation_usage").insert({ organization_id: auth.organizationId, feature: "guest_message", char_count: result.chars });
      if (recorded.error) logFailure("translation usage", new Error(recorded.error.code ?? "unknown"));
      writeReplyPreview(cacheKey, result.text);
      translations[view.id] = result.text;
    }
    return { ok: true, translations };
  } catch (error) {
    logFailure("translate replies", error);
    return failed;
  }
}

const HANDOFF_SCOPES: readonly KbScope[] = ["org", "building", "room"];
/** 방마다 값이 다른 주제 — 시트가 범위를 「방」으로 미리 고른다(나머지는 건물). */
const ROOM_FIRST_TOPICS = new Set(["check_in_method", "wifi"]);

type HandoffContext = {
  handoff: { id: string; conversation_id: string; building_id: string | null; reason_code: string; created_at: string; resolved_at: string | null };
  buildingId: string | null;
  roomId: string | null;
};

/** 답장으로 닫힌 넘긴 일 + 대화의 방(이 회사 방일 때만 · 방의 건물). */
async function loadHandoffContext(service: Service, organizationId: string, handoffId: string): Promise<HandoffContext | KbFailure> {
  const handoff = await service
    .from("ai_handoffs")
    .select("id, status, conversation_id, building_id, reason_code, created_at, resolved_at")
    .eq("organization_id", organizationId)
    .eq("id", handoffId)
    .maybeSingle();
  if (handoff.error) throw new Error(`handoff read: ${handoff.error.code ?? "unknown"}`);
  if (!handoff.data) return notFound;
  if (handoff.data.status !== "resolved") return { ok: false, error: "not_closed" };
  const conversationId = handoff.data.conversation_id;
  if (!conversationId) return { ok: false, error: "no_reply" };
  const conversation = await service
    .from("guest_conversations")
    .select("room_id")
    .eq("organization_id", organizationId)
    .eq("id", conversationId)
    .maybeSingle();
  if (conversation.error) throw new Error(`conversation read: ${conversation.error.code ?? "unknown"}`);
  const roomId = conversation.data?.room_id ?? null;
  const room = roomId ? await roomBuildingOf(service, organizationId, roomId) : null;
  return {
    handoff: { ...handoff.data, conversation_id: conversationId },
    buildingId: handoff.data.building_id ?? room?.buildingId ?? null,
    roomId: room ? roomId : null,
  };
}

function handoffScopes(ctx: { buildingId: string | null; roomId: string | null }): KbScope[] {
  return [...(ctx.roomId ? (["room"] as const) : []), ...(ctx.buildingId ? (["building"] as const) : []), "org"];
}

/**
 * 닫힌 넘긴 일의 직원 답장 → 승인 대기 후보(모바일 「지식베이스에 넣을까요」). 답장 권한.
 * `answer` 를 안 주면 넘긴 뒤 마지막 직원 답장을 쓴다. `scope` — room = 대화의 방(+ 그 방의 건물) · building = 건물만 · org = 둘 다 없음,
 * 안 주면 예전처럼 건물 + 대화의 방. 같은 넘긴 일은 한 번만(이미 있으면 그 후보 · `created: false`, 범위 · 주제는 안 바꿈).
 */
export async function createCandidateFromHandoff(input: {
  handoffId: string;
  answer?: string;
  topicKey?: string | null;
  scope?: KbScope | null;
}): Promise<KbCandidateCreateResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!input || !isUuid(input.handoffId)) return invalid;
  const answerInput = typeof input.answer === "string" ? input.answer.trim() : "";
  const topicKey = input.topicKey ?? null;
  if (topicKey !== null && (typeof topicKey !== "string" || !/^[a-z0-9_.]{2,64}$/.test(topicKey))) return invalid;
  const scope = input.scope ?? null;
  if (scope !== null && !HANDOFF_SCOPES.includes(scope)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const ctx = await loadHandoffContext(service, auth.organizationId, input.handoffId);
    if ("ok" in ctx) return ctx;
    if (scope && !handoffScopes(ctx).includes(scope)) return invalid;
    if (topicKey && !(await topicExists(service, auth.organizationId, topicKey))) return invalid;

    // 답은 서버가 읽은 실제 보낸 글만 — 화면이 보낸 answer 는 넘긴 뒤 그 대화에 보낸 우리 글과 같을 때만 그 글을 고른다.
    const sent = await loadHandoffReplies(service, auth.organizationId, ctx.handoff.conversation_id, ctx.handoff.created_at);
    if (sent.length === 0) return { ok: false, error: "no_reply" };
    const answer = answerInput
      ? (pickSentAnswer(sent, [answerInput]) ?? (await pickMaskedSentAnswer(service, auth.organizationId, sent, answerInput)))
      : sent[0].body;
    if (!answer) return invalid;

    const target =
      scope === "org"
        ? { buildingId: null, roomId: null }
        : scope === "building"
          ? { buildingId: ctx.buildingId, roomId: null }
          : { buildingId: ctx.buildingId, roomId: ctx.roomId };
    const saved = await saveHandoffKbCandidate(service, {
      organizationId: auth.organizationId,
      handoffId: ctx.handoff.id,
      conversationId: ctx.handoff.conversation_id,
      ...target,
      topicKey,
      reasonCode: ctx.handoff.reason_code,
      createdAt: ctx.handoff.created_at,
      answer,
    });
    if (!saved) return failed;
    return { ok: true, candidateId: saved.id, created: saved.created };
  } catch (error) {
    logFailure("candidate from handoff", error);
    return failed;
  }
}

/** 시트가 미리 보기(`getHandoffKbSuggestion`, 가린 글)를 그대로 돌려보낸 경우 — 보낸 글을 같은 방식으로 가려 맞으면 그 보낸 글. */
async function pickMaskedSentAnswer(
  service: Service,
  organizationId: string,
  sent: ReadonlyArray<{ body: string; original: string | null }>,
  wanted: string,
): Promise<string | null> {
  const bodies = [...new Set(sent.flatMap((row) => (row.original ? [row.body, row.original] : [row.body])))];
  const cleaned = await cleanTexts(service, organizationId, bodies.map((body, i) => ({ lang: `s${i}`, body })));
  const at = cleaned.texts.findIndex((text) => text.body.trim() === wanted);
  return at >= 0 ? bodies[at] : null;
}

/** 그 대화의 AI 판정(넘긴 일이 닫히기 전, 최신 5개)이 근거로 쓴 KB 주제 — 참고 자료 줄은 뺀다. */
async function evidenceTopicOf(service: Service, organizationId: string, ctx: HandoffContext): Promise<string | null> {
  let query = service
    .from("ai_runs")
    .select("kb_evidence")
    .eq("organization_id", organizationId)
    .eq("conversation_id", ctx.handoff.conversation_id)
    .is("eval_set_id", null);
  if (ctx.handoff.resolved_at) query = query.lte("created_at", ctx.handoff.resolved_at);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(5);
  if (error) throw new Error(`evidence read: ${error.code ?? "unknown"}`);
  for (const run of data ?? []) {
    const entries = Array.isArray(run.kb_evidence) ? (run.kb_evidence as Array<Record<string, unknown>>) : [];
    const hit = entries.find((entry) => entry && entry.kind !== "reference" && typeof entry.topicKey === "string");
    if (hit) return hit.topicKey as string;
  }
  return null;
}

/**
 * 넘긴 일 시트가 미리 고를 값 — 답 미리 보기(가린 글) · 건물 · 방 · 고를 수 있는 범위 · 추천 범위 · 추천 주제 · 주제 목록(보는 사람 언어).
 * 주제 추천은 모델을 부르지 않는다: ① 그 대화 AI 판정의 근거 주제 ② 손님 글 · 답에 든 주제 이름(ko · ja · en · 회사 이름) ③ 모르면 null.
 */
export async function getHandoffKbSuggestion(handoffId: string): Promise<KbHandoffSuggestionResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!isUuid(handoffId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const ctx = await loadHandoffContext(service, auth.organizationId, handoffId);
    if ("ok" in ctx) return ctx;
    const [sent, question, customRows, evidenceTopic] = await Promise.all([
      loadHandoffReplies(service, auth.organizationId, ctx.handoff.conversation_id, ctx.handoff.created_at),
      service
        .from("guest_messages")
        .select("body")
        .eq("organization_id", auth.organizationId)
        .eq("conversation_id", ctx.handoff.conversation_id)
        .eq("direction", "guest")
        .lte("sent_at", ctx.handoff.created_at)
        .order("sent_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      service.from("knowledge_topics_custom").select("key, name").eq("organization_id", auth.organizationId).order("created_at"),
      evidenceTopicOf(service, auth.organizationId, ctx),
    ]);
    if (question.error) throw new Error(`question read: ${question.error.code ?? "unknown"}`);
    if (customRows.error) throw new Error(`topics read: ${customRows.error.code ?? "unknown"}`);

    const rawQuestion = question.data?.body?.trim() || null;
    const rawAnswer = sent[0]?.body ?? null;
    const cleaned = await cleanTexts(service, auth.organizationId, [
      { lang: "answer", body: rawAnswer ?? "" },
      { lang: "question", body: rawQuestion ?? "" },
    ]);
    const answer = rawAnswer === null ? null : cleaned.texts[0].body;
    const questionText = rawQuestion === null ? null : cleaned.texts[1].body;

    const localNames = getDictionary(auth.locale).guestMessages.aiState.topics as Record<string, string>;
    const allNames = locales.map((locale) => getDictionary(locale).guestMessages.aiState.topics as Record<string, string>);
    const custom = (customRows.data ?? []).filter((row) => !isDefaultTopicKey(row.key));
    const topics: KbHandoffSuggestion["topics"] = [
      ...KB_DEFAULT_TOPIC_KEYS.map((key) => ({ key, name: localNames[key] ?? key, custom: false })),
      ...custom.map((row) => ({ key: row.key, name: pickLocalizedName(row.name, auth.locale) ?? row.key, custom: true })),
    ];
    const known = new Set(topics.map((topic) => topic.key));
    const keywordTopic = suggestTopicFromText(
      [questionText, answer],
      [
        ...KB_DEFAULT_TOPIC_KEYS.map((key) => ({ key, names: allNames.map((names) => names[key]).filter(Boolean) })),
        ...custom.map((row) => ({
          key: row.key,
          names: Object.values((row.name ?? {}) as Record<string, unknown>).filter((name): name is string => typeof name === "string"),
        })),
      ],
    );
    const suggestedTopicKey = evidenceTopic && known.has(evidenceTopic) ? evidenceTopic : keywordTopic;
    const suggestedFrom = suggestedTopicKey === null ? null : suggestedTopicKey === evidenceTopic ? "evidence" : "keyword";
    const scopes = handoffScopes(ctx);
    const roomFirst = !suggestedTopicKey || ROOM_FIRST_TOPICS.has(suggestedTopicKey);
    const suggestedScope: KbScope = ctx.roomId && roomFirst ? "room" : ctx.buildingId ? "building" : "org";
    return {
      ok: true,
      suggestion: {
        handoffId,
        answer,
        question: questionText,
        buildingId: ctx.buildingId,
        roomId: ctx.roomId,
        scopes,
        suggestedScope,
        suggestedTopicKey,
        suggestedFrom,
        topics,
      },
    };
  } catch (error) {
    logFailure("handoff suggestion", error);
    return failed;
  }
}

// ── 주제 ───────────────────────────────────────────────────────────────────────

/** 회사 주제 더하기 — 이름만 받고 키는 서버가 만든다(키는 화면에 안 보임). */
export async function createKnowledgeTopic(input: { name: Record<string, string> }): Promise<KbTopicCreateResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const name = normalizeTopicName(input?.name);
  if (!name) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const key = newCustomTopicKey();
    const { error } = await service.from("knowledge_topics_custom").insert({ organization_id: auth.organizationId, key, name });
    if (error) throw new Error(`topic insert: ${error.code ?? "unknown"}`);
    const display = name[auth.locale] ?? name.en ?? Object.values(name)[0];
    return { ok: true, topic: { key, name: display, custom: true, neverAuto: false } };
  } catch (error) {
    logFailure("topic create", error);
    return failed;
  }
}

/**
 * 「N개 주제로 시작」 — 플랫폼 기본 주제(`KB_DEFAULT_TOPIC_KEYS`)를 회사 주제 줄로 넣는다(이름 ko · ja · en = i18n).
 * 기본 주제는 줄이 없어도 표에 늘 보인다. 「시작함」(`defaultTopicsStarted`)은 기본 주제 줄이 **모두** 있다는 뜻이다 —
 * 줄 하나하나는 회사별 설정(자동 금지 = 항상 직원, 51d) 자리이기도 해서, 몇 줄만 있는 것은 시작이 아니다. 이미 있는 줄의 설정은 그대로 둔다.
 * 두 번 눌러도 새로 만들지 않는다((조직, 키) 고유 · 이미 있는 줄은 그대로).
 */
export async function createDefaultKnowledgeTopics(): Promise<KbDefaultTopicsResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const existing = await service
      .from("knowledge_topics_custom")
      .select("key")
      .eq("organization_id", auth.organizationId)
      .in("key", [...KB_DEFAULT_TOPIC_KEYS]);
    if (existing.error) throw new Error(`default topics read: ${existing.error.code ?? "unknown"}`);
    const have = new Set((existing.data ?? []).map((row) => row.key));
    const missing = KB_DEFAULT_TOPIC_KEYS.filter((key) => !have.has(key));
    let created = 0;
    if (missing.length > 0) {
      const names = locales.map((locale) => [locale, getDictionary(locale).guestMessages.aiState.topics as Record<string, string>] as const);
      const { data, error } = await service
        .from("knowledge_topics_custom")
        .upsert(
          missing.map((key) => ({
            organization_id: auth.organizationId,
            key,
            name: Object.fromEntries(names.map(([locale, map]) => [locale, map[key] ?? key])),
            never_auto: false,
            created_by: auth.userId,
          })),
          { onConflict: "organization_id,key", ignoreDuplicates: true },
        )
        .select("key");
      if (error) throw new Error(`default topics insert: ${error.code ?? "unknown"}`);
      created = (data ?? []).filter((row) => !have.has(row.key)).length;
    }
    const topics: KbTopic[] = await loadKbTopics(service, auth.organizationId, auth.locale);
    return { ok: true, created, topics };
  } catch (error) {
    logFailure("default topics", error);
    return failed;
  }
}
