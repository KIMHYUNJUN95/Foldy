import "server-only";

/**
 * 지식베이스 가져오기 실행기(묶음 E1) — 매일 06:00 틱(`/api/beds24/tick`)과 「지금 가져오기」 액션이 같이 쓴다. docs/product/51a §10-11.
 *
 * 한 실행 = `ai_import_jobs` 한 줄(kind beds24_import) + 항목 결과(`ai_import_job_items`). 순서:
 *  1) 회사 Beds24 자격으로 `GET /properties?includeTexts=property`(크레딧 기록 경로 `beds24Fetch`) — 자격이 없으면 실행을 cancelled(no_connection).
 *  2) 저장된 메시지에서 지난 90일 직원 답장(Beds24 를 부르지 않음).
 *  3) 저장 전 가리기 — 저장소(Vault) 값(`maskStoredAccessCodes`, 실패하면 던짐) → 건물 정보 칸 값 → 비밀 꼴 문장. Vault 가 안 되면
 *     대체 가리기로 저장하지 않고 전부 「미룸(mask_unavailable)」 — 다음 실행이 다시 한다.
 *  시간: 틱이 넘긴 마감(deadline)에서 뒷일 몫을 남기고 Beds24 쪽을 읽는다(AbortSignal · 남은 시간이 모자라면 다음 쪽 안 읽음).
 *  하트비트: 쪽마다 · 단계마다 실행 줄 updated_at 을 갱신 — 15분 넘게 멈춘 줄은 다음 실행이 stale 로 닫는다.
 *  4) 가린 글 해시가 지난번과 같으면 건너뜀 · 승인 자료와 같으면 matches_kb · 「자료가 틀림」 으로 버린 같은 내용이면 dismissed_before ·
 *     상한(회사 설정)에 걸리면 cap_reached 로 미룸(해시를 갱신하지 않아 다음 실행이 다시 본다).
 * 모든 쿼리는 service_role + organization_id 조건. 비밀 값 · 토큰은 로그에 남기지 않는다(오류 코드만).
 */

import { beds24Fetch } from "@/lib/beds24/credit-ledger";
import { currentBeds24ApiEnv } from "@/lib/beds24/credential-context";
import { resolveBeds24AccessToken } from "@/lib/beds24/access-token";
import { inBeds24OrganizationScope } from "@/lib/beds24/sync-targets-server";
import { maskStoredAccessCodes } from "@/lib/ai/access-codes-server";
import { resumePastImport } from "@/lib/ai/past-import-server";
import { organizePastReplies } from "@/lib/ai/kb-review-server";
import { loadKbOrgContext, loadKbSecrets } from "@/lib/ai/kb-server";
import { roomBuildings } from "@/lib/ai/rooms-server";
import { aiImportBlock, loadAiConsents, readOrgAiSwitch } from "@/lib/ai/org-settings-server";
import { consentAllows, type ConsentStates } from "@/lib/ai/setup-model";
import { replaceSecretValues, type KbSecretValues } from "@/lib/ai/kb-model";
import {
  BEDS24_TEXT_FIELDS,
  KB_IMPORT_DEFAULTS,
  sameReply,
  beds24ItemKey,
  combinedHash,
  contentHash,
  dailyImportDue,
  planDailyAttempt,
  extractPropertyTexts,
  groupSimilarReplies,
  importCaps,
  isUsefulPastReply,
  normalizeForCompare,
  normalizeLang,
  remainingCandidateBudget,
  type ImportedProperty,
  type KbImportAltKey,
  type KbImportField,
  type KbImportReasonKey,
  type DailyJobRow,
  type PastReplyGroup,
  type PastReplyInput,
} from "@/lib/ai/kb-import-model";
import { maskPastReply } from "@/lib/guest-messages/ai-assist-model";
import { scrubSecretSentences } from "@/lib/guest-messages/reply-candidates-model";
import type { getSupabaseServiceClient } from "@/lib/supabase/service";

type Service = ReturnType<typeof getSupabaseServiceClient>;

export type KbImportTrigger = "daily" | "manual";

/** `truncated` — 시간이 모자라 뒤쪽 쪽을 읽지 못함(읽은 숙소만 처리하고 실행은 일시 실패로 끝나 30분 뒤 다시). */
export type FetchPropertiesResult =
  | { ok: true; properties: unknown[]; truncated?: boolean }
  | { ok: false; reason: "no_connection" | "beds24_unavailable" };

export type FetchControl = {
  /** 읽기를 끝내야 하는 시각(epoch ms) — null 이면 시간 제한 없음(「지금 가져오기」). */
  deadline: number | null;
  /** 쪽마다 부른다 — 실행 줄 하트비트. */
  heartbeat: () => Promise<void>;
};

export type KbImportDeps = {
  service: Service;
  now: () => Date;
  /** 회사 Beds24 숙소 글 읽기 — 시험은 고정 응답을 넘긴다. */
  fetchProperties: (organizationId: string, control: FetchControl) => Promise<FetchPropertiesResult>;
};

export type KbImportCounts = { created: number; skipped: number; failed: number; deferred: number };

export type KbImportRunResult =
  | { ok: true; jobId: string; status: "done" | "cancelled"; errorCode: string | null; counts: KbImportCounts }
  | { ok: false; error: "busy" | "already_ran" | "ai_disabled" | "consent_required" | "failed"; jobId?: string };

const JOB_KIND = "beds24_import";
/** 한 실행에서 따라가는 Beds24 숙소 쪽 수 상한(쪽마다 크레딧). */
const MAX_PROPERTY_PAGES = 5;
/** Beds24 읽기 뒤 가리기 · 비교 · 저장에 남겨 두는 시간(ms). */
const AFTER_FETCH_RESERVE_MS = 15_000;
/** 한 쪽 읽기에 최소로 있어야 하는 시간(ms) — 모자라면 다음 쪽을 읽지 않는다. */
const MIN_PAGE_MS = 5_000;

type JobItem = {
  source_kind: "beds24_property_texts" | "past_conversations";
  item_key: string;
  building_id?: string | null;
  field?: string | null;
  lang?: string | null;
  outcome: "imported" | "matches_kb" | "dismissed_before" | "skipped" | "failed" | "deferred";
  reason_key?: KbImportReasonKey | null;
  alt_key?: KbImportAltKey | null;
  candidate_id?: string | null;
  content_hash?: string | null;
};

function code(error: { code?: string } | null | undefined): string {
  return error?.code ?? "unknown";
}

// ── Beds24 읽기(실제 경로) ─────────────────────────────────────────────────────

async function fetchPropertyPages(control: FetchControl): Promise<FetchPropertiesResult> {
  const env = currentBeds24ApiEnv();
  if (!env) return { ok: false, reason: "no_connection" };
  const token = await resolveBeds24AccessToken("kb_import");
  if (!token.ok) return { ok: false, reason: "beds24_unavailable" };
  const properties: unknown[] = [];
  for (let page = 1; page <= MAX_PROPERTY_PAGES; page += 1) {
    const left = control.deadline === null ? null : control.deadline - Date.now();
    if (left !== null && left < MIN_PAGE_MS) {
      return page === 1 ? { ok: false, reason: "beds24_unavailable" } : { ok: true, properties, truncated: true };
    }
    const url = `${env.baseUrl.replace(/\/$/, "")}/properties?includeTexts=property${page > 1 ? `&page=${page}` : ""}`;
    let response: Response;
    try {
      response = await beds24Fetch(
        url,
        {
          headers: { accept: "application/json", token: token.token },
          cache: "no-store",
          ...(left !== null ? { signal: AbortSignal.timeout(left) } : {}),
        },
        { feature: "rooms_sync", action: "properties.texts.get", job: "kb_import" },
      );
    } catch (error) {
      // 2쪽 이후 시간 초과 — 이미 읽은 쪽은 살리고 실행은 일시 실패(같은 날 다시)로 끝난다.
      if (page > 1 && isTimeout(error)) return { ok: true, properties, truncated: true };
      throw error;
    }
    if (!response.ok) return { ok: false, reason: "beds24_unavailable" };
    const json = (await response.json().catch(() => null)) as { data?: unknown; pages?: { nextPageExists?: unknown } } | null;
    if (!json || !Array.isArray(json.data)) return { ok: false, reason: "beds24_unavailable" };
    properties.push(...json.data);
    await control.heartbeat();
    if (json.pages?.nextPageExists !== true) break;
  }
  return { ok: true, properties };
}

function isTimeout(error: unknown): boolean {
  return error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
}

/** 회사 자격 범위 안에서 숙소 글 읽기 — 연결도 기본 회사 env 도 아니면 no_connection(Beds24 를 부르지 않음). */
export async function fetchBeds24PropertyTexts(service: Service, organizationId: string, control: FetchControl): Promise<FetchPropertiesResult> {
  try {
    return await inBeds24OrganizationScope<FetchPropertiesResult>(service, organizationId, () => fetchPropertyPages(control), () => ({
      ok: false,
      reason: "no_connection",
    }));
  } catch (error) {
    console.error("[kb-import] beds24 read failed", { message: error instanceof Error ? error.name : "unknown" });
    return { ok: false, reason: "beds24_unavailable" };
  }
}

export function defaultKbImportDeps(service: Service): KbImportDeps {
  return { service, now: () => new Date(), fetchProperties: (organizationId, control) => fetchBeds24PropertyTexts(service, organizationId, control) };
}

// ── 실행 줄 ───────────────────────────────────────────────────────────────────

/** 하트비트가 15분 넘게 멈춘 실행을 failed(stale) 로 닫는다. finished_at 은 마지막 하트비트 — 같은 날 다시 하기 30분을 거기서 센다(SQL 과 같음). */
async function closeStaleJobs(service: Service, organizationId: string, now: Date): Promise<void> {
  const before = new Date(now.getTime() - KB_IMPORT_DEFAULTS.staleMinutes * 60_000).toISOString();
  const stale = await service
    .from("ai_import_jobs")
    .select("id, updated_at")
    .eq("organization_id", organizationId)
    .eq("kind", JOB_KIND)
    .in("status", ["queued", "running"])
    .lt("updated_at", before);
  if (stale.error) {
    console.error("[kb-import] stale read failed", code(stale.error));
    return;
  }
  for (const row of (stale.data ?? []) as Array<{ id: string; updated_at: string }>) {
    const { error } = await service
      .from("ai_import_jobs")
      .update({ status: "failed", error_code: "stale", finished_at: row.updated_at })
      .eq("organization_id", organizationId)
      .eq("id", row.id)
      .in("status", ["queued", "running"]);
    if (error) console.error("[kb-import] stale close failed", code(error));
  }
}

async function touchJob(service: Service, organizationId: string, jobId: string): Promise<void> {
  const { error } = await service
    .from("ai_import_jobs")
    .update({ updated_at: new Date().toISOString() })
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    .in("status", ["queued", "running"]);
  if (error) console.error("[kb-import] heartbeat failed", code(error));
}

/**
 * 지난 대화 가져오기(§12 세팅 마법사)가 안 끝났나 — 둘이 같이 돌면 같은 답을 두 번 만든다(DB 유일 인덱스도 막는다).
 * 조용해진 줄도 안 끝난 것으로 본다: 틱이 곧 잇거나 24시간이 지났으면 닫는다(`resumePastImport`). 읽기 실패는 null.
 */
async function pastImportActive(service: Service, organizationId: string): Promise<boolean | null> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .select("id")
    .eq("organization_id", organizationId)
    .eq("kind", "past_conversations")
    .in("status", ["queued", "running"])
    .limit(1);
  return error ? null : (data ?? []).length > 0;
}

type StartFailure = "busy" | "already_ran" | "failed";

async function startJob(
  service: Service,
  input: { organizationId: string; trigger: KbImportTrigger; runDate: string; actorUserId: string | null; now: Date },
): Promise<{ ok: true; jobId: string } | { ok: false; error: StartFailure; attempt?: number }> {
  await closeStaleJobs(service, input.organizationId, input.now);
  const active = await service
    .from("ai_import_jobs")
    .select("id")
    .eq("organization_id", input.organizationId)
    .eq("kind", JOB_KIND)
    .in("status", ["queued", "running"])
    .limit(1);
  if (active.error) return { ok: false, error: "failed" };
  if ((active.data ?? []).length > 0) return { ok: false, error: "busy" };
  const past = await pastImportActive(service, input.organizationId);
  if (past === null) return { ok: false, error: "failed" };
  if (past) return { ok: false, error: "busy" };
  let attempt = 1;
  if (input.trigger === "daily") {
    const [daily, manualDone] = await Promise.all([
      service
        .from("ai_import_jobs")
        .select("attempt, status, error_code, finished_at, updated_at")
        .eq("organization_id", input.organizationId)
        .eq("kind", JOB_KIND)
        .eq("trigger", "daily")
        .eq("run_date", input.runDate),
      service
        .from("ai_import_jobs")
        .select("id")
        .eq("organization_id", input.organizationId)
        .eq("kind", JOB_KIND)
        .eq("trigger", "manual")
        .eq("run_date", input.runDate)
        .eq("status", "done")
        .is("error_code", null)
        .limit(1),
    ]);
    if (daily.error || manualDone.error) return { ok: false, error: "failed" };
    const plan = planDailyAttempt({
      dailyRows: (daily.data ?? []) as DailyJobRow[],
      manualDoneToday: (manualDone.data ?? []).length > 0,
      now: input.now,
    });
    if (!plan.ok) return { ok: false, error: "already_ran" };
    attempt = plan.attempt;
  }
  const inserted = await service
    .from("ai_import_jobs")
    .insert({
      organization_id: input.organizationId,
      kind: JOB_KIND,
      status: "running",
      trigger: input.trigger,
      run_date: input.runDate,
      attempt,
      started_at: input.now.toISOString(),
      created_by: input.actorUserId,
    })
    .select("id")
    .single();
  if (inserted.error) {
    // 고유 인덱스(겹침 · 날짜 · 시도 번호)가 막은 경쟁 — 다른 실행이 먼저 잡았다.
    if (inserted.error.code === "23505") return { ok: false, error: input.trigger === "daily" ? "already_ran" : "busy" };
    console.error("[kb-import] job insert failed", code(inserted.error));
    return { ok: false, error: "failed", attempt };
  }
  return { ok: true, jobId: (inserted.data as { id: string }).id };
}

/**
 * 매일 실행을 시작하지 못한 날 — 그날 줄을 cancelled 로 남겨 SQL 이 매분 다시 고르지 않게.
 * `consent_required` 는 같은 줄의 시각만 새로 쓴다: 30분마다 다시 보되 하루 3번 시도를 쓰지 않는다(동의하면 그날 이어서 돈다).
 */
export async function recordDailySkip(
  service: Service,
  input: { organizationId: string; kind: "beds24_import" | "reference_refresh"; runDate: string; errorCode: string; now: Date },
): Promise<void> {
  const { organizationId, kind, runDate, errorCode } = input;
  const at = input.now.toISOString();
  const daily = await service
    .from("ai_import_jobs")
    .select("id, attempt, status, error_code")
    .eq("organization_id", organizationId)
    .eq("kind", kind)
    .eq("trigger", "daily")
    .eq("run_date", runDate);
  if (daily.error) {
    console.error("[ai-daily] skip read failed", code(daily.error));
    return;
  }
  const last = [...((daily.data ?? []) as Array<{ id: string; attempt: number; status: string; error_code: string | null }>)].sort((a, b) => b.attempt - a.attempt)[0];
  if (errorCode === "consent_required" && last?.status === "cancelled" && last.error_code === errorCode) {
    const { error } = await service.from("ai_import_jobs").update({ finished_at: at }).eq("organization_id", organizationId).eq("id", last.id);
    if (error) console.error("[ai-daily] skip update failed", code(error));
    return;
  }
  const attempt = (last?.attempt ?? 0) + 1;
  if (attempt > KB_IMPORT_DEFAULTS.dailyMaxAttempts) return;
  const { error } = await service.from("ai_import_jobs").insert({
    organization_id: organizationId,
    kind,
    status: "cancelled",
    trigger: "daily",
    run_date: runDate,
    attempt,
    error_code: errorCode,
    started_at: at,
    finished_at: at,
  });
  if (error && error.code !== "23505") console.error("[ai-daily] skip insert failed", code(error));
}

type FinishPatch = { status: "done" | "failed" | "cancelled"; errorCode: string | null; counts: KbImportCounts; now: Date };
/** 끝난 실행 줄에 쓰는 칸 — 두 가져오기가 같이 쓴다. */
export const finishedJobPatch = (patch: FinishPatch) => ({
  status: patch.status,
  error_code: patch.errorCode,
  imported_count: patch.counts.created,
  candidate_count: patch.counts.created,
  skipped_count: patch.counts.skipped,
  failed_count: patch.counts.failed,
  deferred_count: patch.counts.deferred,
  finished_at: patch.now.toISOString(),
});

async function finishJob(service: Service, organizationId: string, jobId: string, patch: FinishPatch): Promise<void> {
  const { error } = await service
    .from("ai_import_jobs")
    .update(finishedJobPatch(patch))
    .eq("organization_id", organizationId)
    .eq("id", jobId)
    // 멈춤(stale)으로 이미 닫힌 실행은 덮어쓰지 않는다.
    .in("status", ["queued", "running"]);
  if (error) console.error("[kb-import] job finish failed", code(error));
}

export async function insertJobItems(service: Service, organizationId: string, jobId: string, items: readonly JobItem[]): Promise<void> {
  for (let i = 0; i < items.length; i += 200) {
    const rows = items.slice(i, i + 200).map((item) => ({ ...item, organization_id: organizationId, job_id: jobId }));
    const { error } = await service.from("ai_import_job_items").insert(rows);
    if (error) console.error("[kb-import] job items insert failed", code(error));
  }
}

// ── 읽기 도우미 ───────────────────────────────────────────────────────────────

type KbItemForCompare = { id: string; buildingId: string; topicKey: string; texts: Map<string, string> };

async function loadCompareItems(service: Service, organizationId: string, today: string): Promise<Map<string, KbItemForCompare>> {
  const topics = BEDS24_TEXT_FIELDS.map((spec) => spec.topicKey).filter((key): key is string => key !== null);
  const items = await service
    .from("knowledge_items")
    .select("id, building_id, topic_key, valid_from, valid_until")
    .eq("organization_id", organizationId)
    .eq("status", "approved")
    .eq("scope", "building")
    .is("room_id", null)
    .in("topic_key", topics);
  if (items.error) throw new Error(`kb-import items read ${code(items.error)}`);
  const live = ((items.data ?? []) as Array<{ id: string; building_id: string | null; topic_key: string; valid_from: string | null; valid_until: string | null }>)
    .filter((row) => row.building_id && (!row.valid_from || row.valid_from <= today) && (!row.valid_until || row.valid_until >= today));
  const out = new Map<string, KbItemForCompare>();
  if (live.length === 0) return out;
  const texts = await service
    .from("knowledge_item_texts")
    .select("item_id, lang, body")
    .eq("organization_id", organizationId)
    .in("item_id", live.map((row) => row.id));
  if (texts.error) throw new Error(`kb-import texts read ${code(texts.error)}`);
  for (const row of live) {
    const key = `${row.building_id}|${row.topic_key}`;
    if (out.has(key)) continue;
    out.set(key, { id: row.id, buildingId: row.building_id!, topicKey: row.topic_key, texts: new Map() });
  }
  const byId = new Map([...out.values()].map((item) => [item.id, item]));
  for (const text of (texts.data ?? []) as Array<{ item_id: string; lang: string; body: string }>) {
    byId.get(text.item_id)?.texts.set(text.lang, text.body);
  }
  return out;
}

export type PastReply = PastReplyInput & { lang: string | null; guestName: string | null };
type PastMessage = { conversation_id: string; direction: string; origin: string | null; body: string; body_lang: string | null; sent_at: string };

const PAST_PAGE = 1_000;
/** 마감 없이 부른 실행이 답장 정리에 쓰는 시간. */
const ORGANIZE_BUDGET_MS = 30_000;

/** 매일 가져오기 — 지난 90일(새 글부터 `pastMessageLimit` 개). */
async function loadPastReplies(service: Service, organizationId: string, now: Date): Promise<PastReply[]> {
  const since = new Date(now.getTime() - KB_IMPORT_DEFAULTS.pastDays * 86_400_000).toISOString();
  const messages = await service
    .from("guest_messages")
    .select("conversation_id, direction, origin, body, body_lang, sent_at")
    .eq("organization_id", organizationId)
    .in("direction", ["guest", "host"])
    .gte("sent_at", since)
    .order("sent_at", { ascending: false })
    .limit(KB_IMPORT_DEFAULTS.pastMessageLimit);
  if (messages.error) throw new Error(`kb-import messages read ${code(messages.error)}`);
  return pairStaffReplies(service, organizationId, (messages.data ?? []) as PastMessage[]);
}

/**
 * 지난 대화 가져오기(§12) — `[fromIso, toIso)` 안의 직원 답장 전부(1,000줄씩 끝까지). 앞의 손님 질문을 찾으려고
 * `lookbackIso` 부터 읽되, 답은 구간 안의 것만 돌려준다(구간끼리 겹치지 않게).
 */
export async function loadPastRepliesBetween(
  service: Service,
  organizationId: string,
  window: { lookbackIso: string; fromIso: string; toIso: string },
): Promise<PastReply[]> {
  const rows: PastMessage[] = [];
  for (let from = 0; ; from += PAST_PAGE) {
    const page = await service
      .from("guest_messages")
      .select("conversation_id, direction, origin, body, body_lang, sent_at")
      .eq("organization_id", organizationId)
      .in("direction", ["guest", "host"])
      .gte("sent_at", window.lookbackIso)
      .lt("sent_at", window.toIso)
      .order("sent_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, from + PAST_PAGE - 1);
    if (page.error) throw new Error(`past-import messages read ${code(page.error)}`);
    const batch = (page.data ?? []) as PastMessage[];
    rows.push(...batch);
    if (batch.length < PAST_PAGE) break;
  }
  const from = Date.parse(window.fromIso);
  return (await pairStaffReplies(service, organizationId, rows)).filter((reply) => Date.parse(reply.sentAt) >= from);
}

/** 직원 답장 + 바로 앞 손님 질문 — 최근 것부터. */
async function pairStaffReplies(service: Service, organizationId: string, rows: readonly PastMessage[]): Promise<PastReply[]> {
  type Msg = PastMessage;
  const byConversation = new Map<string, Msg[]>();
  for (const row of rows) {
    const list = byConversation.get(row.conversation_id) ?? [];
    list.push(row);
    byConversation.set(row.conversation_id, list);
  }
  const names = new Map<string, string | null>();
  const roomOf = new Map<string, string>();
  const ids = [...byConversation.keys()];
  for (let i = 0; i < ids.length; i += 200) {
    const conv = await service
      .from("guest_conversations")
      .select("id, guest_name, room_id")
      .eq("organization_id", organizationId)
      .in("id", ids.slice(i, i + 200));
    if (conv.error) throw new Error(`kb-import conversations read ${code(conv.error)}`);
    for (const row of (conv.data ?? []) as Array<{ id: string; guest_name: string | null; room_id: string | null }>) {
      names.set(row.id, row.guest_name);
      if (row.room_id) roomOf.set(row.id, row.room_id);
    }
  }
  const buildings = await roomBuildings(service, organizationId, [...new Set(roomOf.values())]);
  const out: PastReply[] = [];
  for (const [conversationId, list] of byConversation) {
    const ordered = [...list].sort((a, b) => a.sent_at.localeCompare(b.sent_at));
    let lastGuest: string | null = null;
    for (const row of ordered) {
      if (row.direction === "guest") {
        lastGuest = row.body;
        continue;
      }
      // 직원 답장만: origin staff, 또는 알 수 없음(null — 채널에서 직접 보낸 답) 중 바로 앞에 손님 질문이 있는 것.
      // 자동 안내 · AI 초안/자동 · 시스템 글은 뺀다.
      const staffLike = row.origin === "staff" || (row.origin === null && lastGuest !== null);
      if (staffLike && row.body.trim()) {
        out.push({ question: lastGuest, answer: row.body, sentAt: row.sent_at, lang: normalizeLang(row.body_lang), guestName: names.get(conversationId) ?? null, buildingId: buildings.get(roomOf.get(conversationId) ?? "") ?? null });
      }
      lastGuest = null;
    }
  }
  return out.sort((a, b) => b.sentAt.localeCompare(a.sentAt));
}

/** 비밀 값 → 자리 표시, 그래도 비밀 꼴이 남은 문장은 통째로 `[…]`. */
export function cleanSecrets(text: string, secrets: KbSecretValues): string {
  const replaced = replaceSecretValues(text, secrets);
  return replaced.secretLike ? scrubSecretSentences(replaced.body, [...secrets.wifi, ...secrets.entry]) : replaced.body;
}

/** 가린 지난 답장 — 질문도 답과 같은 기준(URL · 메일 · 금액 · 전화 · 방 번호 · 숫자 묶음)으로. 글은 `maskStoredAccessCodes` 를 이미 거친 것. */
export function maskPastPair(
  reply: PastReply,
  vaultMasked: { answer: string; question: string },
  secrets: KbSecretValues,
): PastReplyInput & { lang: string | null } {
  const secretList = [...secrets.entry, ...secrets.wifi];
  const clean = (text: string) => cleanSecrets(maskPastReply(text, secretList, [reply.guestName]), secrets);
  return { question: reply.question ? clean(vaultMasked.question) : null, answer: clean(vaultMasked.answer), sentAt: reply.sentAt, lang: reply.lang, buildingId: reply.buildingId ?? null };
}

export type PastRefs = { refs: Set<string | null>; answers: string[] };

/** 이미 있는 지난 대화 후보(상태 무관, 최근 1,000개) — 같은 답 · 비슷한 답을 다시 만들지 않게. */
export async function loadPastRefs(service: Service, organizationId: string): Promise<PastRefs> {
  const existing = await service
    .from("knowledge_candidates")
    .select("source_ref, draft_body")
    .eq("organization_id", organizationId)
    .eq("source", "past_conversation")
    .like("source_ref", "past:%")
    .order("created_at", { ascending: false })
    .limit(1000);
  if (existing.error) throw new Error(`kb-import past refs read ${code(existing.error)}`);
  const rows = (existing.data ?? []) as Array<{ source_ref: string | null; draft_body: unknown }>;
  return {
    refs: new Set(rows.map((row) => row.source_ref)),
    answers: rows
      .map((row) => (row.draft_body && typeof row.draft_body === "object" ? (row.draft_body as { answer?: unknown }).answer : null))
      .filter((answer): answer is string => typeof answer === "string" && answer.length > 0),
  };
}

/**
 * 준 source_ref 가운데 이미 후보가 있는 것 — `loadPastRefs` 의 1,000개 밖도 본다. 모델을 부르기 전에 써서 같은 묶음 비용을 다시 내지 않는다.
 * 읽기 실패는 던진다(모르면 부르지 않는다).
 */
export async function loadExistingPastRefs(service: Service, organizationId: string, refs: readonly string[]): Promise<Set<string>> {
  const found = new Set<string>();
  for (let at = 0; at < refs.length; at += PAST_REF_LOOKUP_BATCH) {
    const { data, error } = await service
      .from("knowledge_candidates")
      .select("source_ref")
      .eq("organization_id", organizationId)
      .eq("source", "past_conversation")
      .in("source_ref", refs.slice(at, at + PAST_REF_LOOKUP_BATCH));
    if (error) throw new Error(`kb-import past refs lookup ${code(error)}`);
    for (const row of data ?? []) if (row.source_ref) found.add(row.source_ref);
  }
  return found;
}
/** 한 번에 물을 source_ref 수 — 조회 주소가 너무 길어지지 않게. */
const PAST_REF_LOOKUP_BATCH = 100;

export const pastSourceRef = (group: PastReplyGroup) => `past:${group.hash.slice(0, 32)}`;

export function isKnownPastGroup(group: PastReplyGroup, known: PastRefs): boolean {
  return known.refs.has(pastSourceRef(group)) || known.answers.some((answer) => sameReply(answer, group.answer));
}

/** 지난 답장 후보 한 줄 — 같은 source_ref 가 이미 있으면 null. */
export async function insertPastCandidate(
  service: Service,
  input: { organizationId: string; jobId: string; group: PastReplyGroup; lang: string | null; topicKey: string | null },
): Promise<string | null> {
  const { group } = input;
  const created = await service
    .from("knowledge_candidates")
    .upsert(
      {
        organization_id: input.organizationId,
        source: "past_conversation",
        status: "pending",
        source_ref: pastSourceRef(group),
        topic_key: input.topicKey,
        building_id: null,
        draft_body: { kind: "past_reply", question: group.question, answer: group.answer, count: group.count, lang: input.lang, latest_at: group.latestAt, ...(group.buildingId ? { building_hint: group.buildingId } : {}) },
        content_hash: group.hash,
        import_job_id: input.jobId,
      },
      { onConflict: "organization_id,source,source_ref", ignoreDuplicates: true },
    )
    .select("id");
  if (created.error) throw new Error(`kb-import past candidate insert ${code(created.error)}`);
  return ((created.data ?? []) as Array<{ id: string }>)[0]?.id ?? null;
}

// ── 실행 ──────────────────────────────────────────────────────────────────────

type KbImportInput = { organizationId: string; trigger: KbImportTrigger; runDate: string; actorUserId: string | null; deadline?: number };

/**
 * 한 회사 가져오기 한 번 = `startKbImport`(실행 줄 잡기) + `continueKbImport`(읽기 · 후보 · 마무리). 틱은 이어서 부르고,
 * 「지금 가져오기」는 시작만 바로 하고 나머지는 `after()` 로 돌린다(서버 액션이 45초 동안 화면의 다른 액션을 막지 않게).
 */
export async function runKbImport(deps: KbImportDeps, input: KbImportInput): Promise<KbImportRunResult> {
  const started = await startKbImport(deps, input);
  if (!started.ok) return started;
  return continueKbImport(deps, input, started.jobId);
}

/**
 * 지금 가져오면 안 되는 이유. 매일 실행은 켜기 문(`readOrgAiSwitch`)과 지금 판의 해외 처리 동의.
 * 사람이 누른 실행은 켜진 회사면 해외 처리 동의를 거두지만 않았으면 통과하고(기록 없이 쓰던 회사 포함),
 * 꺼진 회사는 세팅 중이고 동의했을 때만 통과(`aiImportBlock`, 51a §12-3 · §12-4).
 */
async function importBlock(service: Service, input: KbImportInput): Promise<"ai_disabled" | "consent_required" | "failed" | null> {
  if (input.trigger === "manual") return aiImportBlock(service, input.organizationId, "beds24");
  const orgSwitch = await readOrgAiSwitch(service, input.organizationId);
  if (orgSwitch === "unknown") return "failed";
  if (orgSwitch !== "on") return "ai_disabled";
  const { overseas_processing } = await loadAiConsents(service, input.organizationId);
  return consentAllows(overseas_processing, consentNeed(input.trigger)) ? null : "consent_required";
}

/** 매일 자동은 지금 판 서명이, 사람이 누른 실행은 거두지 않은 것이 조건 — 해외 처리 · 지난 답장에 같은 기준(51a §12-4). */
function consentNeed(trigger: KbImportTrigger): Parameters<typeof consentAllows>[1] {
  return trigger === "daily" ? "signed" : "not_withdrawn";
}

/** 지난 직원 답장 부분만의 문 — 안 되면 그 부분만 건너뛰고 Beds24 글은 그대로 가져온다. */
function pastAllowed(states: ConsentStates, trigger: KbImportTrigger): boolean {
  return consentAllows(states.past_conversation_use, consentNeed(trigger));
}

/**
 * 지금 가져오면 안 되는 회사(`importBlock`)는 실행 줄 없이 그 이유를 돌려준다.
 * 실행 줄을 잡지 못하면(이미 도는 중 · 오늘 매일 실행 끝 · 다시 하기 전) `ok:false`. 잡으면 running 줄의 id.
 */
export async function startKbImport(
  deps: KbImportDeps,
  input: KbImportInput,
): Promise<{ ok: true; jobId: string } | { ok: false; error: "busy" | "already_ran" | "ai_disabled" | "consent_required" | "failed" }> {
  const block = await importBlock(deps.service, input).catch(() => "failed" as const);
  if (block) return { ok: false, error: block };
  const started = await startJob(deps.service, { ...input, now: deps.now() });
  if (!started.ok) return { ok: false, error: started.error };
  return { ok: true, jobId: started.jobId };
}

/** 실행 줄이 잡힌 뒤 마지막까지 — 무엇이 던져도 실행 줄은 끝 상태(error_code 있음)로 닫는다. 실패 결과에는 jobId 가 있다. */
export async function failKbImportJob(service: Service, organizationId: string, jobId: string): Promise<void> {
  await finishJob(service, organizationId, jobId, { status: "failed", errorCode: "failed", counts: { created: 0, skipped: 0, failed: 0, deferred: 0 }, now: new Date() });
}

/**
 * Beds24 자격이 없으면 실행 줄을 cancelled(no_connection)로 닫는다(매일 실행이 오늘 다시 불리지 않게).
 * `deadline`(epoch ms) — 틱(또는 「지금 가져오기」)의 마감. Beds24 읽기는 뒷일 몫을 남기고 그 안에서 끝낸다.
 */
export async function continueKbImport(deps: KbImportDeps, input: KbImportInput, jobId: string): Promise<KbImportRunResult> {
  const { service } = deps;
  const organizationId = input.organizationId;
  const heartbeat = () => touchJob(service, organizationId, jobId);
  const counts: KbImportCounts = { created: 0, skipped: 0, failed: 0, deferred: 0 };
  const items: JobItem[] = [];
  // 시작 줄을 잡은 뒤 멈추거나 동의를 거뒀으면 더 읽지도 저장하지도 않는다(사람이 누른 실행 · 매일 실행 모두 시작할 때와 같은 문).
  // 매일 실행의 닫는 코드는 둘 다 같은 날 다시 하기 목록(`KB_IMPORT_RETRYABLE_ERRORS` · SQL)에 있다 — 30분 뒤 · 하루 3번까지.
  const stopIfBlocked = async (): Promise<KbImportRunResult | null> => {
    const block = await importBlock(service, input);
    if (block === "failed") throw new Error("kb-import switch read");
    if (!block) return null;
    await insertJobItems(service, organizationId, jobId, items);
    await finishJob(service, organizationId, jobId, { status: "cancelled", errorCode: block, counts, now: deps.now() });
    return { ok: true, jobId, status: "cancelled", errorCode: block, counts };
  };
  try {
    const stoppedBefore = await stopIfBlocked();
    if (stoppedBefore) return stoppedBefore;
    const fetched = await deps.fetchProperties(organizationId, {
      deadline: input.deadline === undefined ? null : input.deadline - AFTER_FETCH_RESERVE_MS,
      heartbeat,
    });
    await heartbeat();
    const stoppedAfter = await stopIfBlocked();
    if (stoppedAfter) return stoppedAfter;
    if (!fetched.ok && fetched.reason === "no_connection") {
      items.push({ source_kind: "beds24_property_texts", item_key: "beds24", outcome: "failed", reason_key: "no_connection", alt_key: "connect_beds24" });
      counts.failed += 1;
      await insertJobItems(service, organizationId, jobId, items);
      await finishJob(service, organizationId, jobId, { status: "cancelled", errorCode: "no_connection", counts, now: deps.now() });
      return { ok: true, jobId, status: "cancelled", errorCode: "no_connection", counts };
    }

    const now = deps.now();
    const [ctx, settings, pending, mapping] = await Promise.all([
      loadKbOrgContext(service, organizationId, now),
      service.from("ai_org_settings").select("import_max_candidates_per_run, import_max_pending").eq("organization_id", organizationId).maybeSingle(),
      service.from("knowledge_candidates").select("id", { count: "exact", head: true }).eq("organization_id", organizationId).eq("status", "pending"),
      service.from("properties").select("external_property_id, building_id").eq("organization_id", organizationId).eq("external_provider", "beds24"),
    ]);
    if (settings.error) throw new Error(`kb-import settings read ${code(settings.error)}`);
    if (pending.error) throw new Error(`kb-import pending read ${code(pending.error)}`);
    if (mapping.error) throw new Error(`kb-import mapping read ${code(mapping.error)}`);
    let budget = remainingCandidateBudget(importCaps(settings.data), pending.count ?? 0);
    const buildingOf = new Map<string, string | null>();
    for (const row of (mapping.data ?? []) as Array<{ external_property_id: string | null; building_id: string | null }>) {
      if (row.external_property_id) buildingOf.set(String(row.external_property_id), row.building_id);
    }

    // 숙소 글 → 매핑된 숙소만. 건물에 안 이어진 숙소는 칸 수만 건너뜀으로 세고 실행당 요약 한 줄.
    let errorCode: string | null = null;
    const properties: Array<ImportedProperty & { buildingId: string }> = [];
    if (fetched.ok) {
      let unmappedFields = 0;
      for (const raw of fetched.properties) {
        const property = extractPropertyTexts(raw, ctx.baseLang, ctx.languages);
        if (!property || property.texts.length === 0) continue;
        const buildingId = buildingOf.get(property.externalPropertyId) ?? null;
        if (!buildingId) {
          unmappedFields += new Set(property.texts.map((text) => text.field)).size;
          continue;
        }
        properties.push({ ...property, buildingId });
      }
      if (unmappedFields > 0) {
        items.push({ source_kind: "beds24_property_texts", item_key: "beds24:unmapped", outcome: "skipped", reason_key: "property_not_mapped", alt_key: "map_property" });
        counts.skipped += unmappedFields;
      }
      if (fetched.truncated) {
        // 시간이 모자라 뒤쪽 숙소를 못 읽음 — 읽은 것만 처리하고 일시 실패로 끝내 30분 뒤 다시.
        errorCode = "beds24_unavailable";
        items.push({ source_kind: "beds24_property_texts", item_key: "beds24:more", outcome: "deferred", reason_key: "beds24_unavailable", alt_key: "retry_later" });
        counts.deferred += 1;
      }
    } else {
      errorCode = "beds24_unavailable";
      items.push({ source_kind: "beds24_property_texts", item_key: "beds24", outcome: "failed", reason_key: "beds24_unavailable", alt_key: "retry_later" });
      counts.failed += 1;
    }

    const readPast = pastAllowed(await loadAiConsents(service, organizationId), input.trigger);
    const pastRaw = readPast ? await loadPastReplies(service, organizationId, now) : [];
    await heartbeat();

    // 저장 전 가리기 — Vault 값은 DB 안에서 한 번에. 실패하면 아무것도 저장하지 않는다(대체 가리기 금지).
    const rawTexts = [
      ...properties.flatMap((property) => property.texts.map((text) => text.body)),
      ...pastRaw.flatMap((reply) => [reply.answer, reply.question ?? ""]),
    ];
    const [vaultMasked, secrets] = await Promise.all([
      maskStoredAccessCodes(service, organizationId, rawTexts).catch(() => null),
      loadKbSecrets(service, organizationId).catch(() => null),
    ]);
    if (!vaultMasked || !secrets) {
      errorCode = "mask_unavailable";
      for (const property of properties) {
        for (const field of new Set(property.texts.map((text) => text.field))) {
          items.push({
            source_kind: "beds24_property_texts",
            item_key: `beds24:${property.externalPropertyId}:${field}`,
            building_id: property.buildingId,
            field,
            outcome: "deferred",
            reason_key: "mask_unavailable",
            alt_key: "retry_later",
          });
          counts.deferred += 1;
        }
      }
      if (pastRaw.length > 0) {
        items.push({ source_kind: "past_conversations", item_key: "past", outcome: "deferred", reason_key: "mask_unavailable", alt_key: "retry_later" });
        counts.deferred += 1;
      }
      await insertJobItems(service, organizationId, jobId, items);
      await finishJob(service, organizationId, jobId, { status: "done", errorCode, counts, now: deps.now() });
      return { ok: true, jobId, status: "done", errorCode, counts };
    }

    let cursor = 0;
    const take = () => vaultMasked[cursor++];
    const maskedProperties = properties.map((property) => ({
      ...property,
      texts: property.texts.map((text) => ({ ...text, body: cleanSecrets(take(), secrets) })),
    }));
    const maskedPast = pastRaw
      .map((reply) => {
        const answer = take();
        return maskPastPair(reply, { answer, question: take() }, secrets);
      })
      .filter((reply) => isUsefulPastReply(reply.answer));

    const [compareItems, hashRows, dismissals, existingPast] = await Promise.all([
      loadCompareItems(service, organizationId, ctx.today),
      maskedProperties.length > 0
        ? service.from("ai_import_text_hashes").select("item_key, content_hash").eq("organization_id", organizationId).like("item_key", "beds24:%")
        : Promise.resolve({ data: [], error: null }),
      service.from("knowledge_source_dismissals").select("item_id, content_hash").eq("organization_id", organizationId),
      loadPastRefs(service, organizationId),
    ]);
    if (hashRows.error) throw new Error(`kb-import hashes read ${code(hashRows.error)}`);
    if (dismissals.error) throw new Error(`kb-import dismissals read ${code(dismissals.error)}`);
    await heartbeat();
    const stoppedBeforeSave = await stopIfBlocked();
    if (stoppedBeforeSave) return stoppedBeforeSave;
    const lastHash = new Map(((hashRows.data ?? []) as Array<{ item_key: string; content_hash: string }>).map((row) => [row.item_key, row.content_hash]));
    const dismissed = new Set(((dismissals.data ?? []) as Array<{ item_id: string; content_hash: string }>).map((row) => `${row.item_id}|${row.content_hash}`));
    // 90일 창이 매일 밀리면 묶음 대표 답이 바뀌어 해시가 달라진다 — 이미 있는 후보(`existingPast`)와 비슷한 답이면 새로 만들지 않는다.
    const hashUpdates: Array<{ organization_id: string; item_key: string; content_hash: string; seen_at: string }> = [];
    const seenAt = now.toISOString();

    // ── 숙소 글: 숙소 · 칸마다 후보 하나(언어별 글을 같이) ──
    for (const property of maskedProperties) {
      const byField = new Map<KbImportField, Array<{ lang: string; body: string }>>();
      for (const text of property.texts) byField.set(text.field, [...(byField.get(text.field) ?? []), { lang: text.lang, body: text.body }]);
      for (const [field, texts] of byField) {
        const keyed = texts.map((text) => ({ ...text, key: beds24ItemKey(property.externalPropertyId, field, text.lang), hash: contentHash(text.body) }));
        if (keyed.every((text) => lastHash.get(text.key) === text.hash)) {
          counts.skipped += 1;
          continue;
        }
        const remember = () => {
          for (const text of keyed) hashUpdates.push({ organization_id: organizationId, item_key: text.key, content_hash: text.hash, seen_at: seenAt });
        };
        const hash = combinedHash(texts);
        const topicKey = BEDS24_TEXT_FIELDS.find((spec) => spec.field === field)?.topicKey ?? null;
        const kbItem = topicKey ? compareItems.get(`${property.buildingId}|${topicKey}`) : undefined;
        const base = {
          source_kind: "beds24_property_texts" as const,
          item_key: `beds24:${property.externalPropertyId}:${field}`,
          building_id: property.buildingId,
          field,
          content_hash: hash,
        };
        if (kbItem) {
          const same = texts.every((text) => {
            const current = kbItem.texts.get(text.lang);
            return current !== undefined && normalizeForCompare(current) === normalizeForCompare(text.body);
          });
          if (same) {
            items.push({ ...base, outcome: "matches_kb" });
            counts.skipped += 1;
            remember();
            continue;
          }
          if (dismissed.has(`${kbItem.id}|${hash}`)) {
            items.push({ ...base, outcome: "dismissed_before", reason_key: "dismissed_before" });
            counts.skipped += 1;
            remember();
            continue;
          }
        }
        if (budget <= 0) {
          items.push({ ...base, outcome: "deferred", reason_key: "cap_reached", alt_key: "review_pending" });
          counts.deferred += 1;
          continue;
        }
        const sourceRef = `beds24:${property.externalPropertyId}:${field}:${hash.slice(0, 32)}`;
        const created = await service
          .from("knowledge_candidates")
          .upsert(
            {
              organization_id: organizationId,
              source: "beds24_import",
              status: "pending",
              source_ref: sourceRef,
              topic_key: topicKey,
              building_id: property.buildingId,
              draft_body: {
                kind: "beds24_text",
                external_property_id: property.externalPropertyId,
                field,
                bodies: Object.fromEntries(texts.map((text) => [text.lang, text.body])),
              },
              differs_from_item_id: kbItem?.id ?? null,
              content_hash: hash,
              import_job_id: jobId,
            },
            { onConflict: "organization_id,source,source_ref", ignoreDuplicates: true },
          )
          .select("id");
        if (created.error) throw new Error(`kb-import candidate insert ${code(created.error)}`);
        const candidateId = ((created.data ?? []) as Array<{ id: string }>)[0]?.id ?? null;
        // 같은 source_ref 가 이미 있으면(해시 기록이 없던 경우) 새로 만들지 않은 것 — 건너뜀으로 센다.
        if (!candidateId) {
          counts.skipped += 1;
          remember();
          continue;
        }
        items.push({ ...base, outcome: "imported", candidate_id: candidateId });
        counts.created += 1;
        budget -= 1;
        remember();
      }
    }

    await heartbeat();
    const stoppedBeforePast = await stopIfBlocked();
    if (stoppedBeforePast) return stoppedBeforePast;
    // ── 지난 직원 답장: 비슷한 답 하나로 · 이미 있는 후보는 건너뜀 ──
    // 읽는 사이 지난 대화 동의를 거뒀으면 여기서 버린다. 이 뒤의 겹침은 DB 트리거가 막는다(저장한 줄이 없으면 건너뜀으로 센다).
    const keepPast = maskedPast.length > 0 && pastAllowed(await loadAiConsents(service, organizationId), input.trigger);
    const groups = groupSimilarReplies(keepPast ? maskedPast : []);
    let pastCapped = 0;
    for (const group of groups) {
      const sourceRef = pastSourceRef(group);
      if (isKnownPastGroup(group, existingPast)) {
        counts.skipped += 1;
        continue;
      }
      if (budget <= 0) {
        pastCapped += 1;
        continue;
      }
      const lang = maskedPast.find((reply) => reply.answer === group.answer)?.lang ?? null;
      const candidateId = await insertPastCandidate(service, { organizationId, jobId, group, lang, topicKey: null });
      existingPast.refs.add(sourceRef);
      if (!candidateId) {
        counts.skipped += 1;
        continue;
      }
      items.push({ source_kind: "past_conversations", item_key: sourceRef, lang, outcome: "imported", candidate_id: candidateId, content_hash: group.hash });
      counts.created += 1;
      budget -= 1;
    }
    if (pastCapped > 0) {
      items.push({ source_kind: "past_conversations", item_key: "past", outcome: "deferred", reason_key: "cap_reached", alt_key: "review_pending" });
      counts.deferred += pastCapped;
    }

    if (hashUpdates.length > 0) {
      const { error } = await service.from("ai_import_text_hashes").upsert(hashUpdates, { onConflict: "organization_id,item_key" });
      if (error) console.error("[kb-import] hashes save failed", code(error));
    }
    // ── 답장 정리(§10-17) — 남은 시간만큼만. 못 끝낸 답장은 「검토 필요」의 「정리하기」 나 다음 실행이 이어서 한다. 실패해도 가져오기는 끝난 것. ──
    if (readPast) {
      await heartbeat();
      await organizePastReplies({ service, now: deps.now }, { organizationId, deadline: input.deadline ?? Date.now() + ORGANIZE_BUDGET_MS }).catch(() =>
        console.error("[kb-import] organize failed"),
      );
    }
    await insertJobItems(service, organizationId, jobId, items);
    await finishJob(service, organizationId, jobId, { status: "done", errorCode, counts, now: deps.now() });
    return { ok: true, jobId, status: "done", errorCode, counts };
  } catch (error) {
    console.error("[kb-import] run failed", { message: error instanceof Error ? error.message : "unknown" });
    await insertJobItems(service, organizationId, jobId, items).catch(() => undefined);
    await finishJob(service, organizationId, jobId, { status: "failed", errorCode: "failed", counts, now: deps.now() });
    return { ok: false, error: "failed", jobId };
  }
}

// ── 매일 실행(틱) ─────────────────────────────────────────────────────────────

/** 한 틱에 매일 가져오기를 도는 회사 수 — 한 회사가 틱 수명(60초)을 다 쓸 수 있어 1곳만. 남은 회사는 다음 틱(1분 뒤)이 이어받는다. */
export const KB_IMPORTS_PER_TICK = 1;

/** `run_date` 가 null = 매일 가져오기가 아니라 끊긴 지난 대화 가져오기를 이을 회사. */
export type KbImportDueRow = { organization_id: string; run_date: string | null; timezone: string };

/** 오늘 06:00(회사 시간대)이 지나고 아직 매일 실행이 없는 회사 — SQL `ai_kb_import_due_organizations`. 읽기 실패는 빈 목록. */
export async function loadDueKbImports(service: Service, limit: number): Promise<KbImportDueRow[]> {
  // 읽기 실패로 틱의 다른 일(가격 작업 · 재조회)까지 멈추지 않게 — 오늘은 건너뛰고 다음 틱이 다시 본다.
  try {
    const due = await service.rpc("ai_kb_import_due_organizations", { p_limit: limit });
    if (due.error) {
      console.error("[kb-import] due read failed", code(due.error));
      return [];
    }
    return (due.data ?? []) as KbImportDueRow[];
  } catch (error) {
    console.error("[kb-import] due read failed", error instanceof Error ? error.name : "unknown");
    return [];
  }
}

/** 틱이 부른다 — 고른 회사를 남은 시간 안에서 차례로(틱은 회사 1곳만 넘긴다). 한 회사가 던져도 다음 회사는 돈다. */
export async function runDueKbImports(
  deps: KbImportDeps,
  rows: readonly KbImportDueRow[],
  deadline: number,
): Promise<Array<{ organizationId: string; result: string }>> {
  const out: Array<{ organizationId: string; result: string }> = [];
  for (const row of rows.slice(0, KB_IMPORTS_PER_TICK)) {
    if (Date.now() > deadline) break;
    try {
      // 끊긴 지난 대화 가져오기가 있으면 그것부터 잇는다(SQL 도 먼저 고른다) — 시각 · 매일 실행과 무관.
      const resumed = await resumePastImport(deps.service, row.organization_id, { now: deps.now, deadline });
      if (resumed) {
        out.push({ organizationId: row.organization_id, result: `past_${resumed}` });
        continue;
      }
      const runDate = row.run_date;
      if (!runDate) {
        // 고른 뒤 다른 실행이 이미 끝냈다 — 매일 조건을 통과한 회사가 아니라 여기서 끝.
        out.push({ organizationId: row.organization_id, result: "past_none" });
        continue;
      }
      const skip = (errorCode: string) => recordDailySkip(deps.service, { organizationId: row.organization_id, kind: JOB_KIND, runDate, errorCode, now: deps.now() });
      // SQL 이 고른 회사를 회사 시간대로 한 번 더 본다. 날짜가 다르면 그날 줄을 cancelled(date_mismatch)로 남겨 매분 다시 고르지 않게,
      // 날짜는 같고 06:00 전(경계의 몇 초 차이)이면 기록 없이 넘긴다 — 다음 틱이 다시 고른다.
      const check = dailyImportDue({ timezone: row.timezone, now: deps.now(), lastDailyRunDate: null });
      if (check.runDate === runDate && !check.due) {
        out.push({ organizationId: row.organization_id, result: "not_due" });
        continue;
      }
      if (check.runDate !== runDate) {
        await skip("date_mismatch");
        out.push({ organizationId: row.organization_id, result: "date_mismatch" });
        continue;
      }
      // 매일 자동으로 읽는 것은 지금 판의 해외 처리 동의가 있을 때만(§12-4). SQL 은 동의가 있는지만 보고 글 판은 여기서 — 읽기 실패는 아래 catch.
      if (!consentAllows((await loadAiConsents(deps.service, row.organization_id)).overseas_processing, "signed")) {
        await skip("consent_required");
        out.push({ organizationId: row.organization_id, result: "consent_required" });
        continue;
      }
      const result = await runKbImport(deps, { organizationId: row.organization_id, trigger: "daily", runDate, actorUserId: null, deadline });
      if (!result.ok && result.error === "failed" && !result.jobId) {
        // 실행 줄을 못 만든 오류(DB 읽기 · 23505 아닌 쓰기) — 그날 줄을 start_failed 로 남긴다. 일시 실패라 30분 뒤 다시(하루 3번 상한 안).
        // 실행 줄이 있었으면 이미 failed 로 닫혔다.
        await skip("start_failed");
      }
      out.push({ organizationId: row.organization_id, result: result.ok ? (result.errorCode ?? result.status) : result.error });
    } catch (error) {
      console.error("[kb-import] daily run threw", { message: error instanceof Error ? error.name : "unknown" });
      out.push({ organizationId: row.organization_id, result: "failed" });
    }
  }
  return out;
}
