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
import {
  isUuid,
  newCustomTopicKey,
  normalizeIdList,
  normalizeItemInput,
  normalizeTexts,
  normalizeTopicName,
  sanitizeTexts,
  windowsOverlap,
  type NormalizedItemInput,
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
  KbDeleteResult,
  KbDismissResult,
  KbFailure,
  KbGridResult,
  KbItemPatch,
  KbItemResult,
  KbSaveResult,
  KbTextInput,
  KbTopicCreateResult,
} from "@/lib/ai/kb-types";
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
    const [ctx, topics, buildings, rows, texts, usage, pending] = await Promise.all([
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
    ]);
    if (pending.error) throw new Error(`pending count: ${pending.error.code ?? "unknown"}`);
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
    const [rows, secrets] = await Promise.all([
      loadCandidateRows(service, auth.organizationId, { pendingOnly: true }),
      loadKbSecrets(service, auth.organizationId),
    ]);
    const views = rows.map((row) => candidateForView(row, secrets));
    return { ok: true, candidates: await maskCandidateViews(service, auth.organizationId, views) };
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
    texts.push(view.question ?? "", view.answer ?? "", ...Object.values(view.bodies));
  }
  const masked = await maskStoredAccessCodes(service, organizationId, texts);
  let at = 0;
  return views.map((view) => {
    const question = masked[at++];
    const answer = masked[at++];
    const bodies = Object.fromEntries(Object.keys(view.bodies).map((lang) => [lang, masked[at++]]));
    return { ...view, question: view.question === null ? null : question, answer: view.answer === null ? null : answer, bodies };
  });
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
  if (input.replacesItemId) {
    replaced = (await loadItemRows(service, organizationId, [input.replacesItemId]))[0] ?? null;
    if (!replaced) return notFound;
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
      .update({ valid_until: replaced.valid_until, version: replaced.version + 2 })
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

    const updated = await service
      .from("knowledge_items")
      .update({ audience, valid_from: validFrom, valid_until: validUntil, version: row.version + 1 })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("version", row.version)
      .select("id")
      .maybeSingle();
    if (updated.error) throw new Error(`item update: ${updated.error.code ?? "unknown"}`);
    if (!updated.data) return { ok: false, error: "stale" };

    if (cleaned) {
      // (item_id, lang) 고유 키는 조직을 안 담아서 upsert 대신 — 이 회사 항목의 글만 고치기 · 넣기 · 지우기.
      const existing = new Set((await loadTextRows(service, auth.organizationId, [row.id])).map((text) => text.lang));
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

/**
 * 후보 승인 — 하나든 여럿이든(「합쳐 승인」, 결정 5) 항목 하나로. `item` 은 화면에서 다듬은 최종 글 · 범위.
 * 먼저 후보들을 「승인」으로 잡고(조건부), 다 못 잡으면 되돌리고 `already_decided`. 항목 저장이 실패해도 되돌린다.
 */
export async function approveKnowledgeCandidates(input: { candidateIds: string[]; item: unknown }): Promise<KbApproveResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  const ids = normalizeIdList(input?.candidateIds);
  const normalized = normalizeItemInput(input?.item);
  if (!ids || !normalized) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const rows = await loadCandidateRows(service, auth.organizationId, { ids });
    if (rows.length !== ids.length) return notFound;
    if (rows.some((row) => row.status !== "pending")) return { ok: false, error: "already_decided" };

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

    let created: CreateOutcome;
    try {
      const ctx = await loadKbOrgContext(service, auth.organizationId);
      created = await createItem(
        service,
        auth,
        normalized,
        { source: ITEM_SOURCE_OF_CANDIDATE[rows[0].source] ?? "manual", sourceRef: `candidate:${ids.join(",")}`.slice(0, 500) },
        ctx.today,
      );
    } catch (error) {
      await release();
      throw error;
    }
    if (!created.ok) {
      await release();
      return created;
    }
    const linked = await service
      .from("knowledge_candidates")
      .update({ item_id: created.itemId })
      .eq("organization_id", auth.organizationId)
      .in("id", ids);
    if (linked.error) logFailure("candidate link", new Error(linked.error.code ?? "unknown"));
    const detail = await detailOrFail(service, auth.organizationId, created.itemId);
    if (!detail.ok) return detail;
    return { ok: true, item: detail.item, approvedCandidateIds: ids, maskedSecrets: created.maskedSecrets, endedItemId: created.endedItemId };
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

/**
 * 닫힌 넘긴 일의 직원 답장 → 승인 대기 후보(모바일 「지식베이스에 넣을까요」). 답장 권한.
 * `answer` 를 안 주면 넘긴 뒤 마지막 직원 답장을 쓴다. 방은 대화의 방(`guest_conversations.room_id`).
 */
export async function createCandidateFromHandoff(input: { handoffId: string; answer?: string; topicKey?: string | null }): Promise<KbCandidateCreateResult> {
  const auth = await gate("write");
  if (!auth.ok) return auth;
  if (!input || !isUuid(input.handoffId)) return invalid;
  const answerInput = typeof input.answer === "string" ? input.answer.trim() : "";
  const topicKey = input.topicKey ?? null;
  if (topicKey !== null && (typeof topicKey !== "string" || !/^[a-z0-9_.]{2,64}$/.test(topicKey))) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const handoff = await service
      .from("ai_handoffs")
      .select("id, status, conversation_id, building_id, reason_code, created_at")
      .eq("organization_id", auth.organizationId)
      .eq("id", input.handoffId)
      .maybeSingle();
    if (handoff.error) throw new Error(`handoff read: ${handoff.error.code ?? "unknown"}`);
    if (!handoff.data) return notFound;
    if (handoff.data.status !== "resolved") return { ok: false, error: "not_closed" };
    const conversationId = handoff.data.conversation_id;
    if (!conversationId) return { ok: false, error: "no_reply" };
    if (topicKey && !(await topicExists(service, auth.organizationId, topicKey))) return invalid;

    // 답은 서버가 읽은 실제 보낸 글만 — 화면이 보낸 answer 는 넘긴 뒤 그 대화에 보낸 우리 글과 같을 때만 그 글을 고른다.
    const [conversation, sent] = await Promise.all([
      service.from("guest_conversations").select("room_id").eq("organization_id", auth.organizationId).eq("id", conversationId).maybeSingle(),
      loadHandoffReplies(service, auth.organizationId, conversationId, handoff.data.created_at),
    ]);
    if (conversation.error) throw new Error(`conversation read: ${conversation.error.code ?? "unknown"}`);
    if (sent.length === 0) return { ok: false, error: "no_reply" };
    const answer = answerInput ? pickSentAnswer(sent, [answerInput]) : sent[0].body;
    if (!answer) return invalid;

    const saved = await saveHandoffKbCandidate(service, {
      organizationId: auth.organizationId,
      handoffId: handoff.data.id,
      conversationId,
      buildingId: handoff.data.building_id,
      roomId: conversation.data?.room_id ?? null,
      topicKey,
      reasonCode: handoff.data.reason_code,
      createdAt: handoff.data.created_at,
      answer,
    });
    if (!saved) return failed;
    return { ok: true, candidateId: saved.id, created: saved.created };
  } catch (error) {
    logFailure("candidate from handoff", error);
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
