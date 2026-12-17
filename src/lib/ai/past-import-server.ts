import "server-only";

/**
 * 지난 대화 가져오기(묶음 F — docs/product/51a §12-3). 우리 DB 에 이미 저장된 대화에서 **직원 답장만** 골라 승인 대기 후보로 만든다.
 *
 * - 기간을 회사 시간대 날짜로 받아 7일씩 새 것부터 거꾸로 훑는다.
 * - 실행 줄을 고칠 때마다(소식 · 개수 · 자리 · 끝) 「내가 마지막으로 본 `updated_at` 일 때만」 바꾼다(`jobLease`) —
 *   취소했거나 다른 실행이 이어받았으면 바뀐 줄이 없어 그 자리에서 멈춘다.
 * - 묶음마다 모델을 부르기 직전에 멈춤 · 꺼짐 · 두 동의를 다시 본다(`aiImportBlock`). 걸리면 cancelled 로 끝내고 만든 후보는 남긴다.
 * - 시간이 모자라면 줄을 running 으로 남긴다. 1분 틱이 2분 넘게 조용한 줄을 이어받는다(`resumePastImport`). 같은 답은 source_ref 로 한 번만.
 * - 모델을 부르기 전 DB 오류도 같은 길로 잇는다(24시간이 지나면 stale). 모델을 부른 뒤 저장이 실패하면 failed — 비용을 되풀이하지 않게.
 * - 저장 · 전송 전에 가린다. 가리기가 실패하면 아무것도 저장하지 않고 끝낸다.
 * - 주제 추천만 모델을 쓴다(20개에 한 번). 예약이 월 한도를 넘으면 멈추고 그때까지의 후보는 남는다(`cap_reached`, 한도가 0 이면 `cap_zero`).
 */

import { addDaysKey } from "@/lib/japan-holidays";
import { zonedDateOf, zonedDayEndExclusive, zonedDayStart } from "@/lib/zoned-date";
import { KB_DEFAULT_TOPIC_KEYS } from "@/config/kb-default-topics";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import {
  finishedJobPatch,
  insertJobItems,
  insertPastCandidate,
  isKnownPastGroup,
  loadExistingPastRefs,
  loadPastRefs,
  loadPastRepliesBetween,
  maskPastPair,
  pastSourceRef,
  type KbImportCounts,
  type PastRefs,
} from "@/lib/ai/kb-import-server";
import { KB_IMPORT_DEFAULTS, groupSimilarReplies, importCaps, isUsefulPastReply, type PastReplyGroup } from "@/lib/ai/kb-import-model";
import { loadKbOrgContext, loadKbSecrets } from "@/lib/ai/kb-server";
import { maskForModel } from "@/lib/ai/mask";
import { aiImportBlock, loadAiConsents } from "@/lib/ai/org-settings-server";
import { NO_USAGE, type GuestJsonCall } from "@/lib/ai/providers/text-model";
import { reserveAiRun, settleAiRun } from "@/lib/ai/run-budget";
import type { AiPastEstimate, AiPastImport } from "@/lib/ai/setup-types";
import {
  TOPIC_CLASSIFY_BATCH,
  TOPIC_CLASSIFY_RESERVE_MICRO_USD,
  TOPIC_CLASSIFY_VERSION,
  buildClassifyPrompt,
  classifyWithClaude,
  keywordTopic,
  loadClassifyTopics,
  readClassified,
  type ClassifyTopic,
  type TopicClassifier,
} from "@/lib/ai/topic-classify";
import { guestAiCapsFor, orgMonthlyCostMicroUsd } from "@/lib/guest-messages/ai-assist-server";
import { hasAnthropicKey, isGuestAiFake } from "@/lib/guest-messages/ai-config";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type Service = ReturnType<typeof getSupabaseServiceClient>;

const JOB_KIND = "past_conversations";
export const PAST_IMPORT = {
  windowDays: 7,
  /** 구간 첫 답장의 앞 질문을 찾으려고 더 앞에서 읽는 날. */
  lookbackDays: 2,
  /** 액션 뒤(`after`)에서 한 번에 도는 시간 — 화면의 maxDuration 300초 안. */
  runBudgetMs: 240_000,
  /** 새 묶음을 시작하려면 남아 있어야 하는 시간(모델 20초 + 저장). */
  batchReserveMs: 25_000,
  /** 이만큼 조용하면 끊긴 실행 — SQL `ai_kb_import_due_organizations` 와 같은 값. */
  resumeAfterMs: 2 * 60_000,
  maxAgeMs: 24 * 60 * 60_000,
  /** 진행 없이 잇따라 이은 횟수의 한도(`failed_count`) — 넘으면 failed 로 닫아 그 회사의 Beds24 가져오기와 다른 회사 차례를 비운다. */
  maxStalledResumes: 5,
  /** 예상: 주제 추천 한 번(20개)의 보통 비용 · 시간. */
  estimateBatchMicroUsd: 20_000,
  estimateBatchMs: 8_000,
  estimateWindowMs: 1_500,
} as const;

export type PastImportDeps = { service: Service; now: () => Date; classify: TopicClassifier };
/** `classify` 가 없으면 키 · 가짜 모드에 따라 낱말 맞추기로. */
export const defaultPastImportDeps = (service: Service): PastImportDeps => ({ service, now: () => new Date(), classify: classifyWithClaude });

const code = (error: { code?: string } | null) => error?.code ?? "unknown";
const iso = (value: string) => new Date(value).toISOString();

// ── 예상 ──────────────────────────────────────────────────────────────────────

function windowCount(range: { from: string; to: string }): number {
  const days = Math.round((Date.parse(range.to) - Date.parse(range.from)) / 86_400_000) + 1;
  return Math.max(1, Math.ceil(days / PAST_IMPORT.windowDays));
}

async function countStored(service: Service, organizationId: string, timezone: string, range: { from: string; to: string }) {
  const { data, error } = await service.rpc("ai_past_conversation_counts", {
    p_organization_id: organizationId,
    p_from: iso(zonedDayStart(range.from, timezone)),
    p_to: iso(zonedDayEndExclusive(range.to, timezone)),
  });
  if (error) throw new Error(`past-import counts ${code(error)}`);
  const row = (data ?? [])[0];
  return { conversations: Number(row?.conversations ?? 0), staffReplies: Number(row?.staff_replies ?? 0) };
}

async function pendingRoom(service: Service, organizationId: string): Promise<number> {
  const [settings, pending] = await Promise.all([
    service.from("ai_org_settings").select("import_max_candidates_per_run, import_max_pending").eq("organization_id", organizationId).maybeSingle(),
    service.from("knowledge_candidates").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "pending"),
  ]);
  if (settings.error) throw new Error(`past-import settings ${code(settings.error)}`);
  if (pending.error) throw new Error(`past-import pending ${code(pending.error)}`);
  return Math.max(0, importCaps(settings.data).maxPending - (pending.count ?? 0));
}

export async function estimatePastImport(deps: PastImportDeps, organizationId: string, range: { from: string; to: string }): Promise<AiPastEstimate> {
  const { service } = deps;
  const ctx = await loadKbOrgContext(service, organizationId, deps.now());
  const [counts, caps, spent, room] = await Promise.all([
    countStored(service, organizationId, ctx.timezone, range),
    guestAiCapsFor(service, organizationId),
    orgMonthlyCostMicroUsd(service, organizationId, deps.now()),
    pendingRoom(service, organizationId),
  ]);
  // 후보는 승인 대기 상한까지만 만든다. 구간마다 묶음이 따로라 구간 수가 최소 횟수다.
  const groups = Math.min(counts.staffReplies, room);
  const windows = windowCount(range);
  const batches = groups === 0 ? 0 : Math.max(Math.ceil(groups / TOPIC_CLASSIFY_BATCH), Math.min(windows, groups));
  const estimatedMicroUsd = batches * PAST_IMPORT.estimateBatchMicroUsd;
  return {
    ...range,
    ...counts,
    estimatedMicroUsd,
    monthlyCapMicroUsd: caps.orgCapMicroUsd,
    monthlySpentMicroUsd: spent,
    estimatedMinutes: Math.max(1, Math.ceil((windows * PAST_IMPORT.estimateWindowMs + batches * PAST_IMPORT.estimateBatchMs) / 60_000)),
    exceedsCap: spent + estimatedMicroUsd > caps.orgCapMicroUsd,
  };
}

// ── 시작 · 취소 · 상태 ─────────────────────────────────────────────────────────

export type PastStartError = "consent_required" | "ai_disabled" | "cap_zero" | "busy" | "failed";

export async function startPastImport(
  deps: PastImportDeps,
  input: { organizationId: string; range: { from: string; to: string }; actorUserId: string },
): Promise<{ ok: true; jobId: string } | { ok: false; error: PastStartError }> {
  const { service } = deps;
  const { organizationId, range } = input;
  const now = deps.now();
  try {
    const [consents, blocked, ctx, caps] = await Promise.all([
      loadAiConsents(service, organizationId),
      aiImportBlock(service, organizationId, "past"),
      loadKbOrgContext(service, organizationId, now),
      guestAiCapsFor(service, organizationId),
    ]);
    if (blocked) return { ok: false, error: blocked };
    if (caps.orgCapMicroUsd <= 0) return { ok: false, error: "cap_zero" };
    const active = await service
      .from("ai_import_jobs")
      .select("id, kind, updated_at")
      .eq("organization_id", organizationId)
      .in("kind", [JOB_KIND, "beds24_import"])
      .in("status", ["queued", "running"]);
    if (active.error) return { ok: false, error: "failed" };
    const staleBefore = now.getTime() - KB_IMPORT_DEFAULTS.staleMinutes * 60_000;
    const rows = active.data ?? [];
    if (rows.some((row) => Date.parse(row.updated_at) >= staleBefore)) return { ok: false, error: "busy" };
    // 15분 넘게 조용한 실행은 닫고 새로 시작한다 — 두 종류를 합쳐 회사당 하나만(고유 인덱스).
    // Beds24 쪽 끝 시각은 마지막 소식(같은 날 다시 하기 30분을 거기서 센다 — kb-import-server `closeStaleJobs` 와 같음).
    for (const row of rows) {
      const closed = await service
        .from("ai_import_jobs")
        .update({ status: "failed", error_code: "stale", finished_at: row.kind === JOB_KIND ? now.toISOString() : row.updated_at })
        .eq("organization_id", organizationId)
        .eq("id", row.id)
        .eq("updated_at", row.updated_at)
        .in("status", ["queued", "running"]);
      if (closed.error) return { ok: false, error: "failed" };
    }
    const counts = await countStored(service, organizationId, ctx.timezone, range);
    const inserted = await service
      .from("ai_import_jobs")
      .insert({
        organization_id: organizationId,
        kind: JOB_KIND,
        status: "running",
        trigger: "manual",
        run_date: ctx.today,
        range_from: range.from,
        range_to: range.to,
        total_count: counts.staffReplies,
        processed_count: 0,
        candidate_count: 0,
        failed_count: 0,
        cursor_at: iso(zonedDayEndExclusive(range.to, ctx.timezone)),
        consent_id: consents.past_conversation_use.id,
        started_at: now.toISOString(),
        updated_at: now.toISOString(),
        created_by: input.actorUserId,
      })
      .select("id")
      .single();
    if (inserted.error) {
      if (inserted.error.code === "23505") return { ok: false, error: "busy" };
      console.error("[past-import] job insert failed", code(inserted.error));
      return { ok: false, error: "failed" };
    }
    return { ok: true, jobId: inserted.data.id };
  } catch (error) {
    console.error("[past-import] start failed", error instanceof Error ? error.message : "unknown");
    return { ok: false, error: "failed" };
  }
}

/** 멈추기 — 만든 후보는 남는다. 도는 것이 없으면 false. */
export async function cancelPastImport(service: Service, organizationId: string, now: Date): Promise<boolean> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .update({ status: "cancelled", finished_at: now.toISOString() })
    .eq("organization_id", organizationId)
    .eq("kind", JOB_KIND)
    .in("status", ["queued", "running"])
    .select("id");
  if (error) throw new Error(`past-import cancel ${code(error)}`);
  return (data ?? []).length > 0;
}

export async function latestPastImport(service: Service, organizationId: string): Promise<AiPastImport | null> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .select("id, status, range_from, range_to, total_count, processed_count, candidate_count, error_code, started_at, finished_at")
    .eq("organization_id", organizationId)
    .eq("kind", JOB_KIND)
    .order("created_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`past-import status ${code(error)}`);
  const row = (data ?? [])[0];
  if (!row) return null;
  return {
    jobId: row.id,
    status: row.status,
    from: row.range_from ?? "",
    to: row.range_to ?? "",
    total: row.total_count,
    processed: row.processed_count,
    candidates: row.candidate_count,
    errorCode: row.error_code,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  };
}

// ── 실행 ──────────────────────────────────────────────────────────────────────

/** done = 끝(한도 · 승인 대기 가득 포함) · paused = 시간이 다 됨(틱이 이어받음) · stopped = 취소 · 멈춤 · 동의 없음 · 다른 실행이 이어받음. */
export type PastRunOutcome = "done" | "paused" | "stopped" | "failed";

type JobState = { cursor: string; processed: number; candidates: number };

type JobPatch = Database["public"]["Tables"]["ai_import_jobs"]["Update"];
/** 실행 줄을 고친다 — 아직 내 것이면 true. 취소됐거나 다른 실행이 잡았으면 아무것도 바꾸지 않고 false. */
type JobLease = (patch?: JobPatch) => Promise<boolean>;

function jobLease(service: Service, organizationId: string, jobId: string, seenAt: string): JobLease {
  let seen = seenAt;
  return async (patch = {}) => {
    const { data, error } = await service
      .from("ai_import_jobs")
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq("organization_id", organizationId)
      .eq("id", jobId)
      .eq("updated_at", seen)
      .in("status", ["queued", "running"])
      .select("updated_at");
    if (error) throw new Error(`past-import job write ${code(error)}`);
    const row = (data ?? [])[0];
    if (!row) return false;
    seen = row.updated_at;
    return true;
  };
}

/** 한 묶음(최대 20개)의 주제. 키 없음 · 가짜 모드 · 예약이나 호출 실패 → 낱말 맞추기(맞는 낱말이 없으면 null). */
async function suggestTopics(
  deps: PastImportDeps,
  organizationId: string,
  groups: readonly PastReplyGroup[],
  topics: readonly ClassifyTopic[],
  secrets: readonly string[],
): Promise<Array<string | null> | "cap_reached" | "cap_zero"> {
  const text = (group: PastReplyGroup) => group.question ?? group.answer;
  const byKeyword = () => groups.map((group) => keywordTopic(text(group), topics));
  if (isGuestAiFake() || (deps.classify === classifyWithClaude && !hasAnthropicKey())) return byKeyword();
  const reserved = await reserveAiRun(deps.service, {
    organizationId,
    kind: "kb_extract",
    reserveMicroUsd: TOPIC_CLASSIFY_RESERVE_MICRO_USD,
    now: deps.now(),
  });
  if (!reserved.ok) return reserved.reason === "failed" ? byKeyword() : reserved.reason;
  let call: GuestJsonCall;
  try {
    const masked = groups.map((group) => maskForModel(text(group), { source: "guest", secrets }));
    call = await deps.classify(buildClassifyPrompt(masked, topics));
  } catch {
    call = { ok: false, reason: "failed", ...NO_USAGE };
  }
  await settleAiRun(deps.service, organizationId, reserved.runId, call, { promptVersion: TOPIC_CLASSIFY_VERSION });
  if (!call.ok) return byKeyword();
  // 모델이 none · 없는 키를 주거나 번호를 빠뜨린 항목만 낱말 맞추기로 — 그래도 없으면 주제 없음(직원이 고른다).
  return readClassified(call.parsed, groups.length, topics).map((topic, index) => topic ?? keywordTopic(text(groups[index]), topics));
}

export async function runPastImport(
  deps: PastImportDeps,
  input: { organizationId: string; jobId: string; deadline: number },
): Promise<PastRunOutcome> {
  const { service } = deps;
  const { organizationId, jobId } = input;
  const counts: KbImportCounts = { created: 0, skipped: 0, failed: 0, deferred: 0 };
  let lease: JobLease | null = null;
  // 모델을 부르고 그 묶음을 다 저장하기 전 — 이때 던지면 이어서 돌 때 같은 묶음 비용을 또 낸다.
  const spend = { open: false };
  const finish = async (status: "done" | "failed" | "cancelled", errorCode: string | null, extra: JobPatch = {}) =>
    (await lease?.({ ...finishedJobPatch({ status, errorCode, counts, now: deps.now() }), ...extra })) ?? false;
  try {
    const job = await service
      .from("ai_import_jobs")
      .select("status, range_from, range_to, cursor_at, total_count, processed_count, candidate_count, failed_count, updated_at")
      .eq("organization_id", organizationId)
      .eq("id", jobId)
      .eq("kind", JOB_KIND)
      .maybeSingle();
    if (job.error) throw new Error(`past-import job read ${code(job.error)}`);
    const row = job.data;
    if (!row || (row.status !== "running" && row.status !== "queued") || !row.cursor_at || !row.range_from) return "stopped";
    counts.created = row.candidate_count;
    lease = jobLease(service, organizationId, jobId, row.updated_at);
    const blocked = await aiImportBlock(service, organizationId, "past");
    if (blocked) {
      await finish("cancelled", blocked);
      return "stopped";
    }
    const ctx = await loadKbOrgContext(service, organizationId, deps.now());
    const custom = await service.from("knowledge_topics_custom").select("key").eq("organization_id", organizationId);
    if (custom.error) throw new Error(`past-import topics ${code(custom.error)}`);
    const [topics, known] = await Promise.all([
      loadClassifyTopics(service, organizationId, [...KB_DEFAULT_TOPIC_KEYS, ...(custom.data ?? []).map((topic) => topic.key)]),
      loadPastRefs(service, organizationId),
    ]);
    const start = Date.parse(zonedDayStart(row.range_from, ctx.timezone));
    let stalledResumes = row.failed_count ?? 0;
    const state: JobState = { cursor: row.cursor_at, processed: row.processed_count, candidates: row.candidate_count };

    while (Date.parse(state.cursor) > start) {
      if (Date.now() + PAST_IMPORT.batchReserveMs > input.deadline) {
        // 시간이 모자라 쉬는 것은 실패가 아니다 — 이으면서 올린 횟수를 되돌린다.
        if (stalledResumes > 0 && !(await lease({ failed_count: stalledResumes - 1 }))) return "stopped";
        return "paused";
      }
      const cursorDate = zonedDateOf(Date.parse(state.cursor), ctx.timezone);
      if (!cursorDate) {
        // 다시 읽어도 낫지 않는 자리 값 — 이어서 돌지 않게 닫는다.
        await finish("failed", "failed");
        return "failed";
      }
      const from = Math.max(start, Date.parse(zonedDayStart(addDaysKey(cursorDate, -PAST_IMPORT.windowDays), ctx.timezone)));
      const step = await importWindow(deps, {
        organizationId,
        jobId,
        fromIso: new Date(from).toISOString(),
        toIso: state.cursor,
        lookbackIso: new Date(from - PAST_IMPORT.lookbackDays * 86_400_000).toISOString(),
        topics,
        known,
        candidates: state.candidates,
        lease,
        spend,
        deadline: input.deadline,
      });
      state.candidates += step.created;
      counts.created = state.candidates;
      counts.skipped += step.skipped;
      counts.deferred += step.deferred;
      if (step.end === "stopped" || step.end === "paused") return step.end;
      if (step.end === "consent_required" || step.end === "ai_disabled") {
        await finish("cancelled", step.end);
        return "stopped";
      }
      if (step.end === "mask_unavailable") {
        await finish("failed", "mask_unavailable");
        return "failed";
      }
      if (step.end === "cap_reached" || step.end === "cap_zero" || step.end === "pending_full") {
        await finish("done", step.end);
        return "done";
      }
      const next = { cursor: new Date(from).toISOString(), processed: Math.min(row.total_count, state.processed + step.replies) };
      if (!(await lease({ cursor_at: next.cursor, processed_count: next.processed, candidate_count: state.candidates, failed_count: 0 }))) return "stopped";
      stalledResumes = 0;
      Object.assign(state, next);
    }
    // 짝이 없어 쓰지 않은 답(앞 질문이 없는 채널 답)까지 다 본 것 — 진행률을 끝까지.
    if (!(await finish("done", null, { processed_count: row.total_count }))) return "stopped";
    return "done";
  } catch (error) {
    console.error("[past-import] run failed", error instanceof Error ? error.message : "unknown");
    // 모델을 부르기 전의 DB 오류는 일시적일 수 있다 — 줄을 그대로 두면 틱이 2분 뒤 마지막 자리부터 잇는다.
    // 진행 없이 다섯 번 이어도 낫지 않으면 `resumePastImport` 가 failed 로 닫는다(하루가 지나면 stale).
    if (!spend.open) return "paused";
    await finish("failed", "failed").catch(() => undefined);
    return "failed";
  }
}

/**
 * 저장하는 사이 사람이 취소한 실행 — 이미 만든 후보 수를 맞춘다. 취소된 줄은 다시 돌지 않고, 늘리기만 한다.
 * 다른 실행이 이어받아 도는 줄(running)은 그 실행이 센다.
 */
async function saveCancelledCount(service: Service, organizationId: string, jobId: string, candidates: number): Promise<void> {
  const { error } = await service
    .from("ai_import_jobs")
    .update({ candidate_count: candidates })
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    .eq("status", "cancelled")
    .lt("candidate_count", candidates);
  if (error) console.error("[past-import] count failed", code(error));
}

type WindowInput = {
  organizationId: string;
  jobId: string;
  lookbackIso: string;
  fromIso: string;
  toIso: string;
  topics: readonly ClassifyTopic[];
  known: PastRefs;
  /** 이 구간 전까지 만든 후보 수. */
  candidates: number;
  lease: JobLease;
  /** 모델 호출 ~ 그 묶음 저장 끝까지 열림(`runPastImport` 의 오류 처리가 본다). */
  spend: { open: boolean };
  deadline: number;
};
type WindowStep = {
  end: "next" | "paused" | "stopped" | "cap_reached" | "cap_zero" | "pending_full" | "mask_unavailable" | "consent_required" | "ai_disabled";
  replies: number;
  created: number;
  skipped: number;
  deferred: number;
};

async function importWindow(deps: PastImportDeps, input: WindowInput): Promise<WindowStep> {
  const { service } = deps;
  const { organizationId, jobId, lease } = input;
  const step: WindowStep = { end: "next", replies: 0, created: 0, skipped: 0, deferred: 0 };
  if (!(await lease())) return { ...step, end: "stopped" };
  const raw = await loadPastRepliesBetween(service, organizationId, input);
  step.replies = raw.length;
  if (raw.length === 0) return step;
  if (!(await lease())) return { ...step, end: "stopped" };
  const [vaultMasked, secrets] = await Promise.all([
    maskStoredAccessCodes(service, organizationId, raw.flatMap((reply) => [reply.answer, reply.question ?? ""])).catch(() => null),
    loadKbSecrets(service, organizationId).catch(() => null),
  ]);
  if (!vaultMasked || !secrets) return { ...step, end: "mask_unavailable" };
  const masked = raw
    .map((reply, index) => maskPastPair(reply, { answer: vaultMasked[index * 2], question: vaultMasked[index * 2 + 1] }, secrets))
    .filter((reply) => isUsefulPastReply(reply.answer));
  const groups = groupSimilarReplies(masked);
  const unseen = groups.filter((group) => !isKnownPastGroup(group, input.known));
  // `known` 은 최근 1,000개뿐 — 모델 비용을 내기 전에 이 구간 묶음을 DB 에서 직접 찾는다. 실패하면 던진다(모델을 부르지 않고 틱이 다시).
  const existing = await loadExistingPastRefs(service, organizationId, unseen.map(pastSourceRef));
  const fresh = unseen.filter((group) => !existing.has(pastSourceRef(group)));
  step.skipped = groups.length - fresh.length;
  const secretList = [...secrets.entry, ...secrets.wifi];

  for (let at = 0; at < fresh.length; ) {
    if (at > 0 && Date.now() + PAST_IMPORT.batchReserveMs > input.deadline) return { ...step, end: "paused" };
    const room = await pendingRoom(service, organizationId);
    const blocked = await aiImportBlock(service, organizationId, "past");
    if (blocked) return { ...step, end: blocked };
    if (!(await lease())) return { ...step, end: "stopped" };
    const batch = fresh.slice(at, at + Math.min(TOPIC_CLASSIFY_BATCH, room));
    input.spend.open = batch.length > 0;
    const suggested = batch.length === 0 ? ("pending_full" as const) : await suggestTopics(deps, organizationId, batch, input.topics, secretList);
    if (typeof suggested === "string") {
      step.deferred = fresh.length - at;
      await insertJobItems(service, organizationId, jobId, [
        {
          source_kind: JOB_KIND,
          item_key: "past",
          outcome: "deferred",
          reason_key: suggested === "cap_zero" ? "cap_zero" : "cap_reached",
          // 한도 0 은 다시 돌려도 풀리지 않아 「다음에 다시」를 적지 않는다.
          alt_key: suggested === "pending_full" ? "review_pending" : suggested === "cap_zero" ? null : "retry_later",
        },
      ]);
      return { ...step, end: suggested };
    }
    // 모델이 답하는 사이 취소했거나 다른 실행이 이어받았을 수 있다 — 저장 바로 전에 한 번 더.
    if (!(await lease())) return { ...step, end: "stopped" };
    for (const [index, group] of batch.entries()) {
      const lang = masked.find((reply) => reply.answer === group.answer)?.lang ?? null;
      const candidateId = await insertPastCandidate(service, { organizationId, jobId, group, lang, topicKey: suggested[index] });
      input.known.refs.add(pastSourceRef(group));
      input.known.answers.push(group.answer);
      if (!candidateId) {
        step.skipped += 1;
        continue;
      }
      step.created += 1;
      await insertJobItems(service, organizationId, jobId, [
        { source_kind: JOB_KIND, item_key: pastSourceRef(group), lang, outcome: "imported", candidate_id: candidateId, content_hash: group.hash },
      ]);
    }
    if (!(await lease({ candidate_count: input.candidates + step.created, failed_count: 0 }))) {
      await saveCancelledCount(service, organizationId, jobId, input.candidates + step.created);
      return { ...step, end: "stopped" };
    }
    input.spend.open = false;
    at += batch.length;
  }
  return step;
}

/**
 * 1분 틱 — 2분 넘게 조용한 실행을 이어서 돈다. 이을 것이 없으면 null(다른 틱이 먼저 잡은 것은 "stopped").
 * 시작한 지 하루가 넘은 것은 failed(stale), 진행 없이 다섯 번 이은 것은 failed(failed)로 닫는다 — 횟수는 이을 때 올려 도중에 끊긴 실행도 센다. `updated_at` 을 읽은 값일 때만 바꿔 잡아 두 틱이 같이 잇지 않는다.
 */
export async function resumePastImport(
  service: Service,
  organizationId: string,
  options: { now: () => Date; deadline: number; classify?: TopicClassifier },
): Promise<PastRunOutcome | null> {
  const now = options.now();
  const stalled = await service
    .from("ai_import_jobs")
    .select("id, failed_count, created_at, updated_at")
    .eq("organization_id", organizationId)
    .eq("kind", JOB_KIND)
    .in("status", ["queued", "running"])
    .lt("updated_at", new Date(now.getTime() - PAST_IMPORT.resumeAfterMs).toISOString())
    .limit(1);
  if (stalled.error) throw new Error(`past-import resume read ${code(stalled.error)}`);
  const row = (stalled.data ?? [])[0];
  if (!row) return null;
  const expired = Date.parse(row.created_at) <= now.getTime() - PAST_IMPORT.maxAgeMs;
  const stalledResumes = row.failed_count ?? 0;
  const closeCode = expired ? "stale" : stalledResumes >= PAST_IMPORT.maxStalledResumes ? "failed" : null;
  const claimed = await service
    .from("ai_import_jobs")
    .update(
      closeCode
        ? { status: "failed", error_code: closeCode, finished_at: now.toISOString() }
        : { updated_at: now.toISOString(), failed_count: stalledResumes + 1 },
    )
    .eq("organization_id", organizationId)
    .eq("id", row.id)
    .eq("updated_at", row.updated_at)
    .in("status", ["queued", "running"])
    .select("id");
  if (claimed.error) throw new Error(`past-import resume claim ${code(claimed.error)}`);
  if ((claimed.data ?? []).length === 0) return "stopped";
  if (closeCode) return "failed";
  return runPastImport({ service, now: options.now, classify: options.classify ?? classifyWithClaude }, { organizationId, jobId: row.id, deadline: options.deadline });
}
