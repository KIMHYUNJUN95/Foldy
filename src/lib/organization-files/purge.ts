import "server-only";

/**
 * 지운 회사의 저장소 파일 정리. 작업 줄은 DB 함수 `ops_delete_empty_organization` 만 만든다(삭제와 같은 거래).
 *
 * 다른 회사 파일을 지우지 않게 하는 확인은 세 겹이다: 작업 줄이 있는 소문자 UUID 만 · 지우기 묶음마다 회사 줄이 없는지 다시 조회
 * (조회 오류면 멈춤) · 지울 경로마다 `{회사 id}/` 로 시작하는지 확인. 로그에는 버킷 이름과 오류 코드만 남긴다.
 *
 * 끝남 = 요청 뒤 24시간이 지나 다시 봤을 때 모든 버킷이 처음부터 비어 있음. 삭제 직전에 발급된 올림 주소나 돌고 있던
 * 사진 복사가 늦게 넣은 파일까지 지우기 위해서다. 지우기는 여러 번 해도 같아 두 실행이 겹쳐도 된다.
 *
 * 같은 id 의 회사가 다시 있으면(`blocked`) 아무것도 지우지 않고 작업만 남겨 둔다. 다시 지우면 DB 함수가 처음부터 새로 예약한다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { ORGANIZATION_FILE_BUCKETS } from "@/lib/organization-files/buckets";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import type { Database } from "@/types/database";

type Service = SupabaseClient<Database>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** Storage 목록 한 번의 최대 줄 수. */
const LIST_PAGE = 1000;
const REMOVE_BATCH = 200;
const MAX_REMOVE_FAILURES = 3;
const MAX_JOBS_PER_RUN = 50;
const STORAGE_TIMEOUT_MS = 20_000;
const DB_TIMEOUT_MS = 10_000;
/** 훑기는 마감보다 이만큼 먼저 멈춘다 — 모아 둔 파일을 지울 시간을 남겨, 폴더만 훑다 끝나는 일이 되풀이되지 않게. */
const REMOVE_RESERVE_MS = 10_000;
/** 이 시간이 지난 뒤에도 비어 있어야 끝낸다. */
export const PURGE_SETTLE_MS = 24 * 60 * 60 * 1000;
/** 회사 삭제 직후 한 번 — 남으면 크론이 잇는다. */
const IMMEDIATE_BUDGET_MS = 40_000;

export type PurgeErrorCode =
  | "invalid_id"
  | "job_read_failed"
  | "job_write_failed"
  | "organization_exists"
  | "organization_check_failed"
  | "list_failed"
  | "remove_failed"
  | "not_removed"
  | "unsafe_path"
  | "request_timeout"
  | "unexpected"
  | "time_limit";

export type PurgeResult = {
  status: "completed" | "pending" | "failed" | "blocked" | "skipped";
  removed: number;
  errorCode: PurgeErrorCode | null;
};

class PurgeError extends Error {
  /** `abort` 면 다른 버킷도 진행하지 않는다. */
  constructor(
    readonly code: PurgeErrorCode,
    readonly abort = false,
  ) {
    super(code);
  }
}

/** 응답이 없는 요청에 묶이지 않게 기다리는 시간을 마감 안으로 자른다. 마감 때문에 잘렸으면 `time_limit`. */
async function withTimeout<T>(work: PromiseLike<T>, limitMs: number, deadline = Infinity): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const ms = Math.max(0, Math.min(limitMs, deadline - Date.now()));
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new PurgeError(Date.now() >= deadline ? "time_limit" : "request_timeout")), ms);
  });
  return Promise.race([work, late]).finally(() => clearTimeout(timer));
}

/** DB 조회 · 저장 — 던진 오류와 시간 초과를 `error` 로 돌려준다. */
async function dbCall<T extends { data: unknown; error: unknown }>(work: PromiseLike<T>, deadline?: number): Promise<T | { data: null; error: unknown }> {
  try {
    return await withTimeout(work, DB_TIMEOUT_MS, deadline);
  } catch (error) {
    return { data: null, error };
  }
}

const isTimeLimit = (error: unknown) => error instanceof PurgeError && error.code === "time_limit";

/** 회사 줄이 확실히 없을 때만 지나간다 — 있거나 모르면 던진다. */
async function assertOrganizationGone(service: Service, organizationId: string, deadline: number) {
  const { data, error } = await dbCall(service.from("organizations").select("id").eq("id", organizationId).maybeSingle(), deadline);
  if (error) throw new PurgeError(isTimeLimit(error) ? "time_limit" : "organization_check_failed", true);
  if (data) throw new PurgeError("organization_exists", true);
}

function isOwnedPath(organizationId: string, path: string) {
  const segments = path.split("/");
  const unsafe = segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === "..");
  return !unsafe && path.startsWith(`${organizationId}/`);
}

type Walk = { files: string[]; sawEntries: boolean; sawAttempted: boolean; sawUnsafe: boolean; timedOut: boolean };

/**
 * 회사 폴더 아래를 훑어 아직 시도하지 않은 파일을 한 묶음 모은다. 훑는 동안에는 지우지 않아 offset 이 밀리지 않고,
 * 지운 뒤에는 맨 위부터 다시 훑는다. 이름이 이상한 항목(빈 칸 · `.` · `..`)은 지우지도 들어가지도 않고 표시만 한다.
 */
async function collectFiles(service: Service, bucketName: string, organizationId: string, attempted: Set<string>, deadline: number): Promise<Walk> {
  const bucket = service.storage.from(bucketName);
  const walk: Walk = { files: [], sawEntries: false, sawAttempted: false, sawUnsafe: false, timedOut: false };
  const stack = [{ folder: organizationId, offset: 0 }];
  for (let next = stack.pop(); next; next = stack.pop()) {
    if (Date.now() >= deadline - REMOVE_RESERVE_MS) return { ...walk, timedOut: true };
    const { folder, offset } = next;
    const { data, error } = await withTimeout(
      bucket.list(folder, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } }),
      STORAGE_TIMEOUT_MS,
      deadline,
    );
    if (error || !data) throw new PurgeError("list_failed");
    if (data.length > 0) walk.sawEntries = true;
    if (data.length === LIST_PAGE) stack.push({ folder, offset: offset + LIST_PAGE });
    for (const entry of data) {
      const path = `${folder}/${entry.name}`;
      if (!entry.name || entry.name.includes("/") || !isOwnedPath(organizationId, path)) walk.sawUnsafe = true;
      else if (!entry.id) stack.push({ folder: path, offset: 0 });
      else if (attempted.has(path)) walk.sawAttempted = true;
      else walk.files.push(path);
    }
    if (walk.files.length >= REMOVE_BATCH) break;
  }
  return walk;
}

type BucketResult = { removed: number; wasEmpty: boolean; errorCode: PurgeErrorCode | null };

async function purgeBucket(service: Service, bucketName: string, organizationId: string, deadline: number): Promise<BucketResult> {
  const bucket = service.storage.from(bucketName);
  const attempted = new Set<string>();
  const result: BucketResult = { removed: 0, wasEmpty: false, errorCode: null };
  let failures = 0;
  let sawUnsafe = false;
  try {
    for (let round = 0; ; round += 1) {
      const walk = await collectFiles(service, bucketName, organizationId, attempted, deadline);
      sawUnsafe ||= walk.sawUnsafe;
      if (round === 0) result.wasEmpty = !walk.sawEntries && !walk.timedOut;
      for (let i = 0; i < walk.files.length; i += REMOVE_BATCH) {
        const batch = walk.files.slice(i, i + REMOVE_BATCH);
        await assertOrganizationGone(service, organizationId, deadline);
        if (!batch.every((path) => isOwnedPath(organizationId, path))) throw new PurgeError("unsafe_path");
        const removal = await withTimeout(bucket.remove(batch), STORAGE_TIMEOUT_MS, deadline).catch((error: unknown) => ({ error }));
        for (const path of batch) attempted.add(path);
        if (!removal.error) result.removed += batch.length;
        else if (isTimeLimit(removal.error)) return { ...result, errorCode: failures > 0 ? "remove_failed" : "time_limit" };
        else if ((failures += 1) >= MAX_REMOVE_FAILURES) return { ...result, errorCode: "remove_failed" };
        if (Date.now() >= deadline) return { ...result, errorCode: failures > 0 ? "remove_failed" : "time_limit" };
      }
      if (walk.timedOut) return { ...result, errorCode: failures > 0 ? "remove_failed" : "time_limit" };
      if (walk.files.length === 0) {
        if (failures > 0) result.errorCode = "remove_failed";
        else if (walk.sawAttempted) result.errorCode = "not_removed";
        else if (sawUnsafe) result.errorCode = "unsafe_path";
        return result;
      }
    }
  } catch (error) {
    // 앞서 지우기가 실패했으면 그 뒤의 시간 초과가 실패를 가리지 않게 한다.
    const timedOut = error instanceof PurgeError && (error.code === "time_limit" || error.code === "request_timeout");
    if (timedOut && failures > 0) return { ...result, errorCode: "remove_failed" };
    if (error instanceof PurgeError && error.abort) throw error;
    return { ...result, errorCode: error instanceof PurgeError ? error.code : "unexpected" };
  }
}

/** 회사 하나 — 작업 줄이 없거나 끝났으면 아무것도 하지 않는다. */
export async function purgeOrganizationFiles(service: Service, organizationId: string, deadline: number): Promise<PurgeResult> {
  if (!UUID.test(organizationId)) return { status: "failed", removed: 0, errorCode: "invalid_id" };

  const { data: job, error: jobError } = await dbCall(
    service
      .from("organization_file_purge_jobs")
      .select("requested_at, attempts")
      .eq("organization_id", organizationId)
      .is("completed_at", null)
      .maybeSingle(),
  );
  if (jobError) return { status: "failed", removed: 0, errorCode: "job_read_failed" };
  if (!job) return { status: "skipped", removed: 0, errorCode: null };

  // `requested_at` 까지 맞춰, 그사이 새로 예약된 작업을 옛 실행이 끝났다고 적지 않게 한다.
  const save = async (patch: Database["public"]["Tables"]["organization_file_purge_jobs"]["Update"]) => {
    const { error } = await dbCall(
      service
        .from("organization_file_purge_jobs")
        .update(patch)
        .eq("organization_id", organizationId)
        .eq("requested_at", job.requested_at)
        .is("completed_at", null),
    );
    return !error;
  };

  // 시작할 때 적어 둔다 — 도중에 끊긴 실행도 다음 순서에서 뒤로 간다.
  const startedAt = Date.now();
  if (!(await save({ attempts: job.attempts + 1, last_attempt_at: new Date(startedAt).toISOString() }))) {
    return { status: "failed", removed: 0, errorCode: "job_write_failed" };
  }

  let removed = 0;
  let allEmpty = true;
  let errorCode: PurgeErrorCode | null = null;
  try {
    await assertOrganizationGone(service, organizationId, deadline);
    // 시도할 때마다 시작 버킷을 돌린다 — 큰 버킷 하나가 시간을 다 써도 뒤 버킷이 밀리지 않게.
    const start = job.attempts % ORGANIZATION_FILE_BUCKETS.length;
    for (const bucketName of [...ORGANIZATION_FILE_BUCKETS.slice(start), ...ORGANIZATION_FILE_BUCKETS.slice(0, start)]) {
      const result = await purgeBucket(service, bucketName, organizationId, deadline);
      removed += result.removed;
      if (!result.wasEmpty || result.errorCode) allEmpty = false;
      if (result.errorCode && result.errorCode !== "time_limit") {
        console.error("[organization-files] bucket failed", { bucket: bucketName, code: result.errorCode });
      }
      if (result.errorCode && (errorCode === null || errorCode === "time_limit")) errorCode = result.errorCode;
    }
  } catch (error) {
    allEmpty = false;
    const code = error instanceof PurgeError ? error.code : "unexpected";
    if (code !== "time_limit") console.error("[organization-files] stopped", { code });
    if (code !== "time_limit" || errorCode === null) errorCode = code;
  }

  const completed = allEmpty && startedAt - Date.parse(job.requested_at) >= PURGE_SETTLE_MS;
  const saved = await save({ last_error_code: errorCode, ...(completed ? { completed_at: new Date().toISOString() } : {}) });
  if (!saved) return { status: "failed", removed, errorCode: "job_write_failed" };
  if (completed) return { status: "completed", removed, errorCode: null };
  if (errorCode === "organization_exists") return { status: "blocked", removed, errorCode };
  return { status: errorCode && errorCode !== "time_limit" ? "failed" : "pending", removed, errorCode };
}

/** 남은 작업 — 가장 오래 손대지 않은 회사부터. 작업 목록을 못 읽으면 null. */
export async function purgePendingOrganizationFiles(service: Service, deadline: number) {
  // 모든 회사를 도는 플랫폼 크론이라 회사 조건이 없다 — DB 함수는 끝나지 않은 작업의 회사 id 만 돌려준다.
  const { data, error } = await dbCall(service.rpc("organization_file_purge_pending", { p_limit: MAX_JOBS_PER_RUN }), deadline);
  if (error || !data) {
    console.error("[organization-files] job list failed", { code: (error as { code?: string } | null)?.code ?? null });
    return null;
  }
  const totals = { blocked: 0, completed: 0, failed: 0, pending: 0, removed: 0 };
  for (const [index, row] of data.entries()) {
    if (Date.now() >= deadline) {
      totals.pending += data.length - index;
      break;
    }
    const result = await purgeOrganizationFiles(service, row.organization_id, deadline);
    totals.removed += result.removed;
    if (result.status !== "skipped") totals[result.status] += 1;
  }
  return totals;
}

/** 회사 삭제 응답 뒤 바로 한 번. 여기서 무엇이 실패해도 삭제 결과는 그대로다. */
export function scheduleOrganizationFilePurge(organizationId: string): void {
  try {
    after(async () => {
      try {
        // DB 는 uuid 를 소문자로 저장한다.
        const result = await purgeOrganizationFiles(getSupabaseServiceClient(), organizationId.toLowerCase(), Date.now() + IMMEDIATE_BUDGET_MS);
        if (result.status === "failed") console.error("[organization-files] first run failed", { code: result.errorCode });
      } catch {
        console.error("[organization-files] first run failed", { code: "unexpected" });
      }
    });
  } catch {
    console.error("[organization-files] first run not scheduled");
  }
}
