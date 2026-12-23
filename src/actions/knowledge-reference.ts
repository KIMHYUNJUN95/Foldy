"use server";

/**
 * 참고 자료 액션(묶음 E2) — PC · 모바일 공용. docs/product/51a §10-13.
 *
 * - 권한은 `KB_ACTION_CAPABILITY` 한 표: 목록 = 보기(지원 보기도) · 넣기 · 지우기 · 다시 읽기 · 「직접만」 · 가리기 고치기 = 관리(어드민) ·
 *   「가리기가 틀림」 신고 = 답장. 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 언제나 세션에서. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음).
 * - 파일: 서버가 형식 · 크기 · 회사 한도를 보고 자료 줄(processing)을 먼저 만든 뒤 서명 올림 주소를 준다(경로 `<org>/<source>/<안전한 이름>`).
 *   올린 뒤 `finalizeReferenceUpload` 가 저장소의 실제 크기 · 형식을 다시 보고 읽기를 `after()` 로 시작한다.
 */

import { after } from "next/server";
import { canDoKbAction, type KbAction } from "@/config/ai-guest-policy";
import { buildingBelongs } from "@/lib/ai/kb-server";
import { isUuid } from "@/lib/ai/kb-model";
import {
  checkFileUpload,
  checkLinkAdd,
  effectiveStatus,
  isReferenceFileMime,
  normalizeTitle,
  safeStorageName,
  type ReferenceStatus,
} from "@/lib/ai/reference-model";
import {
  REFERENCE_BUCKET,
  SOURCE_COLUMNS,
  defaultReferenceDeps,
  loadReferenceSettings,
  loadReferenceUsage,
  loadSource,
  maskReferenceTexts,
  referenceLimitKey,
  runManualReference,
  type SourceRow,
} from "@/lib/ai/reference-server";
import type {
  ReferenceAddLinkResult,
  ReferenceFailure,
  ReferenceListResult,
  ReferenceSimpleResult,
  ReferenceSource,
  ReferenceUploadUrlResult,
} from "@/lib/ai/reference-types";
import { roomBuildingOf } from "@/lib/ai/rooms-server";
import { checkUrl, isChannelHost } from "@/lib/ai/safe-fetch";
import { contentHash } from "@/lib/ai/kb-import-model";
import { maskForModel } from "@/lib/ai/mask";
import { embedTexts } from "@/lib/ai/providers/embeddings";
import { overseasBlock } from "@/lib/ai/org-settings-server";
import { toVectorLiteral } from "@/lib/guest-messages/ai-assist-model";
import { activeEmbedModel } from "@/lib/guest-messages/ai-config";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;
type Gate = { ok: true; organizationId: string; userId: string; capabilities: readonly string[]; supportView: boolean } | ReferenceFailure;

const fail = (error: ReferenceFailure["error"]): ReferenceFailure => ({ ok: false, error });
const forbidden = fail("forbidden");
const invalid = fail("invalid");
const notFound = fail("not_found");
const failed = fail("failed");

const NOTE_MAX = 1000;
const CHUNK_BODY_MAX = 8000;

async function gate(action: KbAction): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return forbidden;
  if (!canDoKbAction(action, session.capabilities, session.supportMode)) return forbidden;
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    capabilities: session.capabilities,
    supportView: Boolean(session.supportMode),
  };
}

function logFailure(where: string, error: unknown) {
  console.error(`[knowledge-reference] ${where}`, error instanceof Error ? error.message : "unknown");
}

type ScopeInput = { scope?: unknown; buildingId?: unknown; roomId?: unknown };
type Target = { scope: "org" | "building" | "room"; buildingId: string | null; roomId: string | null };

/** 자료를 해외 AI로 보내는 동작의 문 — 해외 처리 동의를 거둔 회사는 이유를 돌려준다(51a §12-4). 지우기 · 신고 닫기에는 쓰지 않는다. */
async function overseasRefusal(service: Service, organizationId: string): Promise<ReferenceFailure | null> {
  const blocked = await overseasBlock(service, organizationId);
  return blocked ? fail(blocked) : null;
}

/** 범위 대상 확인 — 건물 · 방이 이 회사 것인지 · 방 자료는 그 방의 건물도 같이 저장. */
async function resolveTarget(service: Service, organizationId: string, input: ScopeInput): Promise<Target | null> {
  const scope = input.scope ?? "org";
  if (scope === "org") return { scope, buildingId: null, roomId: null };
  if (scope === "building") {
    return isUuid(input.buildingId) && (await buildingBelongs(organizationId, input.buildingId)) ? { scope, buildingId: input.buildingId, roomId: null } : null;
  }
  if (scope !== "room" || !isUuid(input.roomId)) return null;
  const room = await roomBuildingOf(service, organizationId, input.roomId);
  if (!room) return null;
  if (isUuid(input.buildingId) && room.buildingId !== input.buildingId) return null;
  return { scope, buildingId: room.buildingId, roomId: input.roomId };
}

function toView(row: SourceRow, openReports: number, now: Date): ReferenceSource {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    url: row.url,
    mime: row.mime,
    pages: row.pages,
    bytes: row.bytes === null ? null : Number(row.bytes),
    scope: row.scope,
    buildingId: row.building_id,
    roomId: row.room_id,
    refreshMode: row.refresh_mode,
    status: effectiveStatus(row, now) as ReferenceStatus,
    lastOkAt: row.last_ok_at,
    lastTriedAt: row.last_tried_at,
    failSince: row.fail_since,
    lastErrorKey: row.last_error_key,
    language: row.language ?? null,
    contentChangedAt: row.content_changed_at ?? null,
    openMaskReports: openReports,
    createdAt: row.created_at,
  };
}

// ── 읽기 ───────────────────────────────────────────────────────────────────────

/** 자료 목록 · 사용량 · 한도. 보기 권한(지원 보기도). */
export async function listReferenceSources(): Promise<ReferenceListResult> {
  const auth = await gate("referenceList");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [rows, reports, usage, settings, consent] = await Promise.all([
      service.from("knowledge_sources").select(SOURCE_COLUMNS).eq("organization_id", auth.organizationId).order("created_at", { ascending: false }).range(0, 999),
      service.from("knowledge_mask_reports").select("source_id").eq("organization_id", auth.organizationId).eq("status", "open").range(0, 9999),
      loadReferenceUsage(service, auth.organizationId),
      loadReferenceSettings(service, auth.organizationId),
      overseasBlock(service, auth.organizationId),
    ]);
    if (rows.error) throw new Error(`sources read: ${rows.error.code ?? "unknown"}`);
    if (reports.error) throw new Error(`reports read: ${reports.error.code ?? "unknown"}`);
    const open = new Map<string, number>();
    for (const row of (reports.data ?? []) as Array<{ source_id: string }>) open.set(row.source_id, (open.get(row.source_id) ?? 0) + 1);
    const now = new Date();
    return {
      ok: true,
      sources: ((rows.data ?? []) as SourceRow[]).map((row) => toView(row, open.get(row.id) ?? 0, now)),
      usage,
      limits: settings.limits,
      canManage: canDoKbAction("referenceAdd", auth.capabilities, auth.supportView),
      canReport: canDoKbAction("referenceMaskReport", auth.capabilities, auth.supportView),
      consentWithdrawn: consent === "consent_required",
    };
  } catch (error) {
    logFailure("list", error);
    return failed;
  }
}

// ── 파일 ───────────────────────────────────────────────────────────────────────

export type CreateReferenceUploadInput = ScopeInput & { title?: unknown; fileName?: unknown; mime?: unknown; bytes?: unknown };

/** 파일 올릴 일회용 주소 — 형식 · 크기 · 회사 한도를 서버가 보고, 자료 줄(processing)을 먼저 만든다(한도 자리를 잡음). */
export async function createReferenceUploadUrl(input: CreateReferenceUploadInput): Promise<ReferenceUploadUrlResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  if (!isReferenceFileMime(input.mime)) return fail("unsupported_type");
  const bytes = typeof input.bytes === "number" && Number.isInteger(input.bytes) && input.bytes > 0 ? input.bytes : null;
  const fileName = typeof input.fileName === "string" ? input.fileName : "";
  const title = normalizeTitle(input.title) ?? normalizeTitle(fileName);
  if (!bytes || !title) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const blocked = await overseasRefusal(service, auth.organizationId);
    if (blocked) return blocked;
    const target = await resolveTarget(service, auth.organizationId, input);
    if (!target) return invalid;
    const [usage, settings] = await Promise.all([loadReferenceUsage(service, auth.organizationId), loadReferenceSettings(service, auth.organizationId)]);
    const limitError = checkFileUpload({ usage, limits: settings.limits, bytes });
    if (limitError) return fail(limitError);
    const sourceId = crypto.randomUUID();
    const path = `${auth.organizationId}/${sourceId}/${safeStorageName(fileName, input.mime)}`;
    const inserted = await service.from("knowledge_sources").insert({
      id: sourceId,
      organization_id: auth.organizationId,
      kind: "file",
      title,
      storage_path: path,
      mime: input.mime,
      bytes,
      scope: target.scope,
      building_id: target.buildingId,
      room_id: target.roomId,
      refresh_mode: "manual",
      status: "processing",
      created_by: auth.userId,
    });
    if (inserted.error) {
      // 한도는 DB 트리거가 회사 잠금 안에서 최종 판정(위 미리 세기는 안내용) — 동시 올리기도 함께 막는다.
      const limit = referenceLimitKey(inserted.error);
      if (limit) return fail(limit);
      throw new Error(`source insert: ${inserted.error.code ?? "unknown"}`);
    }
    const signed = await service.storage.from(REFERENCE_BUCKET).createSignedUploadUrl(path);
    if (signed.error || !signed.data) {
      await service.from("knowledge_sources").delete().eq("organization_id", auth.organizationId).eq("id", sourceId);
      return failed;
    }
    return { ok: true, sourceId, bucket: REFERENCE_BUCKET, path, token: signed.data.token };
  } catch (error) {
    logFailure("upload url", error);
    return failed;
  }
}

/** 올린 뒤 — 저장소의 실제 크기 · 형식을 다시 보고(밝힌 값과 다르면 거절 · 파일 지움) 읽기를 뒤에서 시작한다. */
export async function finalizeReferenceUpload(sourceId: unknown): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  if (!isUuid(sourceId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const source = await loadSource(service, auth.organizationId, sourceId);
    if (!source || source.kind !== "file" || !source.storage_path) return notFound;
    if (source.status !== "processing" || source.last_tried_at) return fail("busy");
    const folder = `${auth.organizationId}/${sourceId}`;
    const name = source.storage_path.slice(folder.length + 1);
    const listed = await service.storage.from(REFERENCE_BUCKET).list(folder, { limit: 10 });
    if (listed.error) return failed;
    const object = (listed.data ?? []).find((entry) => entry.name === name);
    if (!object) return fail("not_uploaded");
    const meta = (object.metadata ?? {}) as { size?: unknown; mimetype?: unknown };
    const size = typeof meta.size === "number" ? meta.size : Number(meta.size);
    const [usage, settings] = await Promise.all([loadReferenceUsage(service, auth.organizationId, sourceId), loadReferenceSettings(service, auth.organizationId)]);
    const mismatch = meta.mimetype !== source.mime || !Number.isFinite(size) || size <= 0;
    const limitError = mismatch ? "unsupported_type" : checkFileUpload({ usage, limits: settings.limits, bytes: size });
    const reject = async (error: ReferenceFailure["error"]) => {
      await service.storage.from(REFERENCE_BUCKET).remove([source.storage_path!]);
      await service.from("knowledge_sources").delete().eq("organization_id", auth.organizationId).eq("id", sourceId);
      return fail(error);
    };
    // 올리는 사이 해외 처리 동의를 거뒀으면 읽지 않는다 — 올라온 파일 · 자료 줄도 지운다(고아 파일 없음).
    const consent = await overseasBlock(service, auth.organizationId);
    if (consent === "consent_required") return reject(consent);
    if (consent) return failed;
    if (limitError) return reject(limitError);
    if (size !== Number(source.bytes)) {
      const { error } = await service.from("knowledge_sources").update({ bytes: size }).eq("organization_id", auth.organizationId).eq("id", sourceId);
      const limit = referenceLimitKey(error);
      if (limit) return reject(limit);
      if (error) return failed;
    }
    const organizationId = auth.organizationId;
    const userId = auth.userId;
    after(async () => {
      await runManualReference(defaultReferenceDeps(getSupabaseServiceClient()), { organizationId, sourceId, kind: "file", actorUserId: userId });
    });
    return { ok: true };
  } catch (error) {
    logFailure("finalize", error);
    return failed;
  }
}

// ── 링크 ───────────────────────────────────────────────────────────────────────

export type AddReferenceLinkInput = ScopeInput & { title?: unknown; url?: unknown; refreshMode?: unknown };

/** 공개 링크 넣기 — 주소 꼴(https · 포트 · 계정 없음)과 링크 수를 보고 줄을 만든 뒤 첫 읽기를 뒤에서. 내부 주소 막기는 읽을 때(DNS 뒤). */
export async function addReferenceLink(input: AddReferenceLinkInput): Promise<ReferenceAddLinkResult> {
  const auth = await gate("referenceAdd");
  if (!auth.ok) return auth;
  if (typeof input.url !== "string" || input.url.length > 2048) return invalid;
  const checked = checkUrl(input.url);
  if (!checked.ok) return fail(checked.error);
  // 예약 채널 페이지는 읽지 않는다 — 줄을 만들기 전에 거절(이미 저장된 링크는 safeFetch 가 매번 거절).
  if (isChannelHost(checked.host)) return fail("invalid_url");
  const url = checked.url.href;
  if (url.length > 2048) return invalid;
  const refreshMode = input.refreshMode === "manual" ? "manual" : input.refreshMode === undefined || input.refreshMode === "daily" ? "daily" : null;
  if (!refreshMode) return invalid;
  const title = normalizeTitle(input.title) ?? normalizeTitle(checked.host);
  if (!title) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const blocked = await overseasRefusal(service, auth.organizationId);
    if (blocked) return blocked;
    const target = await resolveTarget(service, auth.organizationId, input);
    if (!target) return invalid;
    const [usage, settings] = await Promise.all([loadReferenceUsage(service, auth.organizationId), loadReferenceSettings(service, auth.organizationId)]);
    const limitError = checkLinkAdd(usage, settings.limits);
    if (limitError) return fail(limitError);
    const sourceId = crypto.randomUUID();
    const inserted = await service.from("knowledge_sources").insert({
      id: sourceId,
      organization_id: auth.organizationId,
      kind: "link",
      title,
      url,
      scope: target.scope,
      building_id: target.buildingId,
      room_id: target.roomId,
      refresh_mode: refreshMode,
      status: "processing",
      created_by: auth.userId,
    });
    if (inserted.error) {
      if (inserted.error.code === "23505") return fail("duplicate");
      const limit = referenceLimitKey(inserted.error);
      if (limit) return fail(limit);
      throw new Error(`link insert: ${inserted.error.code ?? "unknown"}`);
    }
    const organizationId = auth.organizationId;
    const userId = auth.userId;
    after(async () => {
      await runManualReference(defaultReferenceDeps(getSupabaseServiceClient()), { organizationId, sourceId, kind: "link", actorUserId: userId });
    });
    return { ok: true, sourceId };
  } catch (error) {
    logFailure("add link", error);
    return failed;
  }
}

/** 「지금 다시 읽기」 — 링크는 다시 읽기, 파일은 다시 꺼내기(가리기 · 임베딩을 못 써 실패했을 때). 같은 자료를 2분 안에 또 누르면 busy. */
export async function refreshReferenceNow(sourceId: unknown): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceRefresh");
  if (!auth.ok) return auth;
  if (!isUuid(sourceId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const blocked = await overseasRefusal(service, auth.organizationId);
    if (blocked) return blocked;
    const source = await loadSource(service, auth.organizationId, sourceId);
    if (!source) return notFound;
    if (source.last_tried_at && Date.now() - Date.parse(source.last_tried_at) < 120_000) return fail("busy");
    // 올림 마무리가 끝나지 않은 파일(마무리 중 일시 실패) — 마무리 검사부터 다시(크기 · 형식 · 한도). 결과 코드는 마무리와 같다.
    if (source.kind === "file" && source.status === "processing" && !source.last_tried_at) return finalizeReferenceUpload(sourceId);
    const organizationId = auth.organizationId;
    const userId = auth.userId;
    const kind = source.kind;
    after(async () => {
      await runManualReference(defaultReferenceDeps(getSupabaseServiceClient()), { organizationId, sourceId, kind, actorUserId: userId });
    });
    return { ok: true };
  } catch (error) {
    logFailure("refresh", error);
    return failed;
  }
}

/** 링크의 「매일」 ↔ 「직접만」. 파일은 늘 직접만이라 invalid. */
export async function setReferenceRefreshMode(sourceId: unknown, mode: unknown): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceMode");
  if (!auth.ok) return auth;
  if (!isUuid(sourceId) || (mode !== "daily" && mode !== "manual")) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const source = await loadSource(service, auth.organizationId, sourceId);
    if (!source) return notFound;
    if (source.kind !== "link") return invalid;
    const { error } = await service.from("knowledge_sources").update({ refresh_mode: mode }).eq("organization_id", auth.organizationId).eq("id", sourceId);
    if (error) throw new Error(`mode update: ${error.code ?? "unknown"}`);
    return { ok: true };
  } catch (error) {
    logFailure("mode", error);
    return failed;
  }
}

/** 자료 지우기(하드 삭제) — 저장소 파일 → 대목 → 자료 줄. 파일 지우기가 실패하면 줄을 남겨 다시 누를 수 있게. */
export async function deleteReferenceSource(sourceId: unknown): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceDelete");
  if (!auth.ok) return auth;
  if (!isUuid(sourceId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const source = await loadSource(service, auth.organizationId, sourceId);
    if (!source) return notFound;
    if (source.storage_path) {
      const removed = await service.storage.from(REFERENCE_BUCKET).remove([source.storage_path]);
      if (removed.error) return failed;
    }
    const chunks = await service.from("knowledge_source_chunks").delete().eq("organization_id", auth.organizationId).eq("source_id", sourceId);
    if (chunks.error) throw new Error(`chunks delete: ${chunks.error.code ?? "unknown"}`);
    const { error } = await service.from("knowledge_sources").delete().eq("organization_id", auth.organizationId).eq("id", sourceId);
    if (error) throw new Error(`source delete: ${error.code ?? "unknown"}`);
    return { ok: true };
  } catch (error) {
    logFailure("delete", error);
    return failed;
  }
}

// ── 「가리기가 틀림」 ──────────────────────────────────────────────────────────

export type ReportReferenceMaskInput = { sourceId?: unknown; chunkId?: unknown; page?: unknown; note?: unknown };

/** 신고 — 답장 권한. 대목은 그 자료 것이어야 한다. 메모는 1000자까지(가려서 저장하지 않음 — 화면 안내: 비밀 값을 적지 말 것). */
export async function reportReferenceMask(input: ReportReferenceMaskInput): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceMaskReport");
  if (!auth.ok) return auth;
  if (!isUuid(input.sourceId)) return invalid;
  if (input.chunkId !== undefined && input.chunkId !== null && !isUuid(input.chunkId)) return invalid;
  const page = input.page === undefined || input.page === null ? null : Number.isInteger(input.page) && (input.page as number) >= 1 && (input.page as number) <= 100_000 ? (input.page as number) : undefined;
  if (page === undefined) return invalid;
  const note = typeof input.note === "string" ? input.note.trim().slice(0, NOTE_MAX) || null : null;
  try {
    const service = getSupabaseServiceClient();
    const source = await loadSource(service, auth.organizationId, input.sourceId);
    if (!source) return notFound;
    const chunkId = isUuid(input.chunkId) ? input.chunkId : null;
    if (chunkId) {
      const chunk = await service.from("knowledge_source_chunks").select("id").eq("organization_id", auth.organizationId).eq("source_id", source.id).eq("id", chunkId).limit(1);
      if (chunk.error) throw new Error(`chunk read: ${chunk.error.code ?? "unknown"}`);
      if ((chunk.data ?? []).length === 0) return notFound;
    }
    const { error } = await service.from("knowledge_mask_reports").insert({
      organization_id: auth.organizationId,
      source_id: source.id,
      chunk_id: chunkId,
      page,
      reported_by: auth.userId,
      status: "open",
      note,
    });
    if (error) throw new Error(`report insert: ${error.code ?? "unknown"}`);
    return { ok: true };
  } catch (error) {
    logFailure("report", error);
    return failed;
  }
}

export type ResolveReferenceMaskInput = { reportId?: unknown; status?: unknown; chunkBody?: unknown };

/**
 * 신고 처리 — 관리. `fixed` + `chunkBody` 면 그 대목 글을 고치고(다시 가린 뒤) 임베딩을 다시 만든다. `dismissed` 는 기록만.
 * 자료 내용 해시는 그대로 둔다 — 같은 원문을 다시 읽으면 「바뀌지 않음」이라 고친 대목이 남는다(원문이 바뀌면 새로 꺼낸다).
 */
export async function resolveReferenceMaskReport(input: ResolveReferenceMaskInput): Promise<ReferenceSimpleResult> {
  const auth = await gate("referenceMaskFix");
  if (!auth.ok) return auth;
  if (!isUuid(input.reportId) || (input.status !== "fixed" && input.status !== "dismissed")) return invalid;
  const body = typeof input.chunkBody === "string" ? input.chunkBody.trim() : null;
  if (body !== null && (body.length === 0 || body.length > CHUNK_BODY_MAX)) return invalid;
  if (input.status === "dismissed" && body !== null) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const report = await service
      .from("knowledge_mask_reports")
      .select("id, source_id, chunk_id, status")
      .eq("organization_id", auth.organizationId)
      .eq("id", input.reportId)
      .limit(1);
    if (report.error) throw new Error(`report read: ${report.error.code ?? "unknown"}`);
    const row = ((report.data ?? []) as Array<{ id: string; source_id: string; chunk_id: string | null; status: string }>)[0];
    if (!row) return notFound;
    if (row.status !== "open") return fail("busy");
    if (body !== null) {
      if (!row.chunk_id) return invalid;
      const blocked = await overseasRefusal(service, auth.organizationId);
      if (blocked) return blocked;
      const masked = await maskReferenceTexts(service, auth.organizationId, [body]);
      if (!masked) return failed;
      const vectors = await embedTexts([maskForModel(masked[0], { source: "org" })], "document");
      if (!vectors || vectors.length !== 1) return failed;
      const { data, error } = await service
        .from("knowledge_source_chunks")
        .update({ body: masked[0], content_hash: contentHash(masked[0]), embedding: toVectorLiteral(vectors[0]), embed_model: activeEmbedModel() })
        .eq("organization_id", auth.organizationId)
        .eq("source_id", row.source_id)
        .eq("id", row.chunk_id)
        .select("id");
      if (error) throw new Error(`chunk update: ${error.code ?? "unknown"}`);
      // 다시 읽기가 대목을 통째로 바꿔 그 대목이 사라졌으면 신고를 닫지 않는다(고친 줄 0개 = 처리 안 됨).
      if ((data ?? []).length === 0) return notFound;
    }
    const { data, error } = await service
      .from("knowledge_mask_reports")
      .update({ status: input.status, resolved_by: auth.userId, resolved_at: new Date().toISOString() })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("status", "open")
      .select("id");
    if (error) throw new Error(`report update: ${error.code ?? "unknown"}`);
    // 그 사이 다른 사람이 처리했으면 0줄 — 성공으로 말하지 않는다(위 「이미 처리됨」과 같은 코드).
    if ((data ?? []).length === 0) return fail("busy");
    return { ok: true };
  } catch (error) {
    logFailure("resolve", error);
    return failed;
  }
}
