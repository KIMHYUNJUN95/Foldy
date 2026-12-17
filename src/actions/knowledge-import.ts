"use server";

/**
 * 지식베이스 가져오기 액션(묶음 E1) — PC · 모바일 공용. docs/product/51a §10-11.
 *
 * - 권한은 `KB_IMPORT_ACTION_CAPABILITY` 한 표(src/config/ai-guest-policy.ts): 보기 = 보기 권한(지원 보기도) ·
 *   「지금 가져오기」 = 관리(어드민) · 「자료가 틀림」 = 답장 권한. 공용 액션이라 거부는 redirect 없이 `forbidden`.
 * - 조직 id 는 언제나 세션에서. 쓰기는 service_role + 조직 조건(사람 쓰기 RLS 정책 없음).
 * - 이유 · 다른 방법은 키로만 돌려준다 — 문구는 화면이 `dictionary.knowledgeBase.importReasons` · `importAlts` 로.
 */

import { canDoKbImportAction, type KbImportAction } from "@/config/ai-guest-policy";
import { KB_IMPORT_DEFAULTS, importCaps, manualCooldownUntil } from "@/lib/ai/kb-import-model";
import { after } from "next/server";
import { continueKbImport, defaultKbImportDeps, failKbImportJob, startKbImport } from "@/lib/ai/kb-import-server";
import { loadKbOrgContext } from "@/lib/ai/kb-server";
import { isUuid } from "@/lib/ai/kb-model";
import { aiImportBlock } from "@/lib/ai/org-settings-server";
import type {
  KbImportDismissResult,
  KbImportFailure,
  KbImportJob,
  KbImportJobDetailResult,
  KbImportJobItem,
  KbImportJobsResult,
  KbImportRunNowResult,
  KbImportStatusResult,
} from "@/lib/ai/kb-types";
import { userCreditActor, withBeds24CreditScope } from "@/lib/beds24/credit-ledger";
import { inBeds24OrganizationScope } from "@/lib/beds24/sync-targets-server";
import { getCurrentAppSession, hasOrganizationContext } from "@/lib/session";
import { getSupabaseServiceClient } from "@/lib/supabase/service";

type Gate = { ok: true; organizationId: string; userId: string; capabilities: readonly string[]; supportView: boolean } | KbImportFailure;

const forbidden: KbImportFailure = { ok: false, error: "forbidden" };
const invalid: KbImportFailure = { ok: false, error: "invalid" };
const notFound: KbImportFailure = { ok: false, error: "not_found" };
const failed: KbImportFailure = { ok: false, error: "failed" };
/** 「지금 가져오기」 한 번의 Beds24 읽기 마감 — 틱과 같은 45초(라우트 수명 안에서 뒷일 몫을 남김). */
const MANUAL_RUN_BUDGET_MS = 45_000;

const JOB_COLUMNS =
  "id, trigger, status, run_date, attempt, started_at, finished_at, imported_count, skipped_count, failed_count, deferred_count, error_code, created_at, updated_at";

type JobRow = {
  id: string;
  trigger: "daily" | "manual" | null;
  status: KbImportJob["status"];
  run_date: string | null;
  attempt: number;
  started_at: string | null;
  finished_at: string | null;
  imported_count: number;
  skipped_count: number;
  failed_count: number;
  deferred_count: number;
  error_code: string | null;
  created_at: string;
  updated_at: string;
};

async function gate(action: KbImportAction): Promise<Gate> {
  const session = await getCurrentAppSession().catch(() => null);
  if (!session || !hasOrganizationContext(session)) return forbidden;
  if (!canDoKbImportAction(action, session.capabilities, session.supportMode)) return forbidden;
  return {
    ok: true,
    organizationId: session.organization.id,
    userId: session.user.id,
    capabilities: session.capabilities,
    supportView: Boolean(session.supportMode),
  };
}

function logFailure(where: string, error: unknown) {
  console.error(`[knowledge-import] ${where}`, error instanceof Error ? error.message : "unknown");
}

function toJob(row: JobRow): KbImportJob {
  return {
    id: row.id,
    trigger: row.trigger ?? "manual",
    status: row.status,
    runDate: row.run_date ?? "",
    attempt: row.attempt ?? 1,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    created: row.imported_count,
    skipped: row.skipped_count,
    failed: row.failed_count,
    deferred: row.deferred_count,
    errorCode: row.error_code,
  };
}

type Service = ReturnType<typeof getSupabaseServiceClient>;

async function loadJobs(service: Service, organizationId: string, limit: number): Promise<JobRow[]> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .select(JOB_COLUMNS)
    .eq("organization_id", organizationId)
    .eq("kind", "beds24_import")
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw new Error(`jobs read: ${error.code ?? "unknown"}`);
  return (data ?? []) as JobRow[];
}

async function lastManualStart(service: Service, organizationId: string): Promise<string | null> {
  const { data, error } = await service
    .from("ai_import_jobs")
    .select("started_at")
    .eq("organization_id", organizationId)
    .eq("kind", "beds24_import")
    .eq("trigger", "manual")
    // 쿨다운은 실제로 돈 실행만 센다 — 시작하지 못하고 닫힌(cancelled) · 실패한(failed) 실행은 빼서 바로 다시 누를 수 있게.
    .in("status", ["queued", "running", "done"])
    .order("started_at", { ascending: false })
    .limit(1);
  if (error) throw new Error(`last manual read: ${error.code ?? "unknown"}`);
  return ((data ?? []) as Array<{ started_at: string | null }>)[0]?.started_at ?? null;
}

// ── 읽기 ───────────────────────────────────────────────────────────────────────

/** 가져오기 상태 — 마지막 실행 · 도는 중 · 쿨다운 · 누를 수 있나 · 상한 · 승인 대기 수. 보기 권한. */
export async function getKnowledgeImportStatus(): Promise<KbImportStatusResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const [jobs, lastManual, settings, pending, block] = await Promise.all([
      loadJobs(service, auth.organizationId, 1),
      lastManualStart(service, auth.organizationId),
      service
        .from("ai_org_settings")
        .select("import_max_candidates_per_run, import_max_pending")
        .eq("organization_id", auth.organizationId)
        .maybeSingle(),
      service
        .from("knowledge_candidates")
        .select("id", { count: "exact", head: true })
        .eq("organization_id", auth.organizationId)
        .eq("status", "pending"),
      aiImportBlock(service, auth.organizationId, "beds24"),
    ]);
    if (settings.error) throw new Error(`settings read: ${settings.error.code ?? "unknown"}`);
    if (pending.error) throw new Error(`pending read: ${pending.error.code ?? "unknown"}`);
    const last = jobs[0] ? toJob(jobs[0]) : null;
    // 하트비트가 멈춘 지 15분이 넘은 running/queued 는 멈춘 실행 — 도는 중으로 보이지 않게.
    const fresh = jobs[0] ? Date.parse(jobs[0].updated_at) > Date.now() - KB_IMPORT_DEFAULTS.staleMinutes * 60_000 : false;
    return {
      ok: true,
      status: {
        lastJob: last,
        running: (last?.status === "running" || last?.status === "queued") && fresh,
        cooldownUntil: manualCooldownUntil(lastManual, new Date()),
        canRun: canDoKbImportAction("run", auth.capabilities, auth.supportView),
        needsConsent: block === "consent_required",
        caps: importCaps(settings.data),
        pendingCandidates: pending.count ?? 0,
      },
    };
  } catch (error) {
    logFailure("status", error);
    return failed;
  }
}

/** 최근 실행 목록(최대 20). 보기 권한. */
export async function listKnowledgeImportJobs(): Promise<KbImportJobsResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  try {
    const rows = await loadJobs(getSupabaseServiceClient(), auth.organizationId, 20);
    return { ok: true, jobs: rows.map(toJob) };
  } catch (error) {
    logFailure("jobs", error);
    return failed;
  }
}

/** 실행 하나의 항목 결과(가져옴 · 못 가져옴 · 이유 키 · 다른 방법 키). 보기 권한. */
export async function getKnowledgeImportJob(jobId: string): Promise<KbImportJobDetailResult> {
  const auth = await gate("read");
  if (!auth.ok) return auth;
  if (!isUuid(jobId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const job = await service
      .from("ai_import_jobs")
      .select(JOB_COLUMNS)
      .eq("organization_id", auth.organizationId)
      .eq("kind", "beds24_import")
      .eq("id", jobId)
      .maybeSingle();
    if (job.error) throw new Error(`job read: ${job.error.code ?? "unknown"}`);
    if (!job.data) return notFound;
    const items = await service
      .from("ai_import_job_items")
      .select("id, source_kind, item_key, building_id, field, lang, outcome, reason_key, alt_key, candidate_id")
      .eq("organization_id", auth.organizationId)
      .eq("job_id", jobId)
      .order("created_at")
      .limit(500);
    if (items.error) throw new Error(`items read: ${items.error.code ?? "unknown"}`);
    return {
      ok: true,
      job: toJob(job.data as JobRow),
      items: ((items.data ?? []) as Array<Record<string, unknown>>).map(
        (row): KbImportJobItem => ({
          id: row.id as string,
          sourceKind: row.source_kind as KbImportJobItem["sourceKind"],
          itemKey: row.item_key as string,
          buildingId: (row.building_id as string | null) ?? null,
          field: (row.field as string | null) ?? null,
          lang: (row.lang as string | null) ?? null,
          outcome: row.outcome as KbImportJobItem["outcome"],
          reasonKey: (row.reason_key as string | null) ?? null,
          altKey: (row.alt_key as string | null) ?? null,
          candidateId: (row.candidate_id as string | null) ?? null,
        }),
      ),
    };
  } catch (error) {
    logFailure("job", error);
    return failed;
  }
}

// ── 쓰기 ───────────────────────────────────────────────────────────────────────

/**
 * 「지금 가져오기」 — 관리 권한. 직전 수동 실행 시작부터 10분 쿨다운(`cooldown` + `retryAt`). 도는 중이면 `busy`.
 * Beds24 자격이 없으면 실행 줄을 cancelled 로 남기고 `no_connection`. 막는 판정 · 실행 줄(running) 잡기까지만 바로 하고 `{ jobId, job }` 을 돌려준다 —
 * 읽기 · 후보 만들기는 `after()` 로(서버 액션은 한 번에 하나씩 돌아 45초 동안 화면의 다른 액션을 막지 않게). 끝은 화면이 상태를 다시 읽어 본다.
 * `after()` 는 이 페이지 함수 시간 안에서 돈다 — 부르는 페이지(/admin/ai-replies)는 `maxDuration = 60`.
 * 크레딧 기록에 누른 사람을 남긴다.
 */
export async function runBeds24ImportNow(): Promise<KbImportRunNowResult> {
  const auth = await gate("run");
  if (!auth.ok) return auth;
  try {
    const service = getSupabaseServiceClient();
    const now = new Date();
    const retryAt = manualCooldownUntil(await lastManualStart(service, auth.organizationId), now);
    if (retryAt) return { ok: false, error: "cooldown", retryAt };
    const organizationId = auth.organizationId;
    const ctx = await loadKbOrgContext(service, organizationId, now);
    const deps = defaultKbImportDeps(service);
    const input = { organizationId, trigger: "manual" as const, runDate: ctx.today, actorUserId: auth.userId, deadline: Date.now() + MANUAL_RUN_BUDGET_MS };
    const started = await startKbImport(deps, input);
    if (!started.ok) {
      if (started.error === "ai_disabled") return { ok: false, error: "ai_disabled" };
      if (started.error === "consent_required") return { ok: false, error: "ai_disabled", needsConsent: true };
      return started.error === "failed" ? failed : { ok: false, error: "busy" };
    }
    const jobId = started.jobId;
    // Beds24 자격이 없으면 Beds24 를 부르지 않고 바로 끝난다 — 실행 줄을 cancelled(no_connection)로 닫고 그대로 알린다.
    const connected = await inBeds24OrganizationScope(service, organizationId, async () => true, () => false).catch(async (error: unknown) => {
      await failKbImportJob(service, organizationId, jobId).catch(() => undefined);
      throw error;
    });
    if (!connected) {
      await continueKbImport(deps, input, jobId);
      return { ok: false, error: "no_connection" };
    }
    // 돌려줄 실행 줄은 `after()` 전에 만든다 — 실행이 시작된 뒤 다시 읽기가 실패해 `failed` 를 돌려주는 일이 없게.
    const startedJob: KbImportJob = {
      id: jobId,
      trigger: "manual",
      status: "running",
      runDate: ctx.today,
      attempt: 1,
      startedAt: now.toISOString(),
      finishedAt: null,
      created: 0,
      skipped: 0,
      failed: 0,
      deferred: 0,
      errorCode: null,
    };
    after(async () => {
      try {
        await withBeds24CreditScope({ actor: userCreditActor({ id: auth.userId }), organizationId }, () => continueKbImport(deps, input, jobId));
      } catch (error) {
        logFailure("run", error);
        await failKbImportJob(service, organizationId, jobId).catch(() => undefined);
      }
    });
    return { ok: true, jobId, job: startedJob };
  } catch (error) {
    logFailure("run", error);
    return failed;
  }
}

/**
 * 「자료가 틀림」 — 가져온 차이(자료와 다른 Beds24 글) 후보를 버리고, 같은 자료 · 같은 내용이면 다음부터 묻지 않는다. 답장 권한.
 * 「자료와 다름」 표시가 있는 승인 대기 후보만.
 */
export async function dismissImportedDifference(candidateId: string): Promise<KbImportDismissResult> {
  const auth = await gate("dismiss");
  if (!auth.ok) return auth;
  if (!isUuid(candidateId)) return invalid;
  try {
    const service = getSupabaseServiceClient();
    const found = await service
      .from("knowledge_candidates")
      .select("id, status, differs_from_item_id, content_hash")
      .eq("organization_id", auth.organizationId)
      .eq("id", candidateId)
      .eq("source", "beds24_import")
      .maybeSingle();
    if (found.error) throw new Error(`candidate read: ${found.error.code ?? "unknown"}`);
    const row = found.data as { id: string; status: string; differs_from_item_id: string | null; content_hash: string | null } | null;
    if (!row || row.status !== "pending" || !row.differs_from_item_id || !row.content_hash) return notFound;
    const now = new Date().toISOString();
    const dismissal = await service.from("knowledge_source_dismissals").upsert(
      { organization_id: auth.organizationId, item_id: row.differs_from_item_id, content_hash: row.content_hash, dismissed_by: auth.userId },
      { onConflict: "organization_id,item_id,content_hash", ignoreDuplicates: true },
    );
    if (dismissal.error) throw new Error(`dismissal save: ${dismissal.error.code ?? "unknown"}`);
    const updated = await service
      .from("knowledge_candidates")
      .update({ status: "dismissed", decided_by: auth.userId, decided_at: now })
      .eq("organization_id", auth.organizationId)
      .eq("id", row.id)
      .eq("status", "pending")
      .select("id");
    if (updated.error) throw new Error(`candidate dismiss: ${updated.error.code ?? "unknown"}`);
    return { ok: true, candidateId: row.id };
  } catch (error) {
    logFailure("dismiss", error);
    return failed;
  }
}
