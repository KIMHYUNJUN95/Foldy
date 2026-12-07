import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { getSupabaseServiceClient } from "@/lib/supabase/service";
import { trustOrganizationId, type OrganizationId } from "@/lib/org-scope/organization-id";

/**
 * 조직 전부를 도는 플랫폼 크론의 한 길 (PMS 0-F, 문서 17 §3-5).
 *
 * - **활성(`status = 'active'`) 조직만** — 멈춘 · 보관 조직은 돌지 않는다.
 * - 조직마다 따로 try/catch — 한 조직 실패가 다른 조직을 멈추지 않는다.
 * - 조직마다 결과를 한 줄씩 기록(성공 info · 실패 error) — 어느 회사에서 깨졌는지 로그로 바로 보인다.
 * - 순서대로 하나씩(동시 실행 안 함) — 크론 한 번의 DB 부하를 조직 수에 비례해 예측 가능하게.
 * - 조직 목록을 못 읽으면 throw — 「0곳 처리」로 조용히 넘어가지 않는다.
 * - 조직 목록은 1000줄씩 나눠 끝까지 읽는다(PostgREST 기본 상한 1000줄에서 잘리지 않게).
 *
 * **`fn` 의 약속: 실패하면 throw 한다.** Supabase 결과 `{ error }` 를 그대로 돌려주면 성공으로 기록된다 —
 * 그래서 돌려준 값이 `{ error: <null 아님> }` 모양이면 실패로 본다(놓친 throw 를 잡는 안전망일 뿐, throw 가 기본).
 *
 * `fn` 이 받는 `org.id` 는 `OrganizationId` — 안에서 `orgScoped(service, org.id)` 로 쓴다.
 * 0-C 이후 Beds24 크론은 조직이 아니라 **연결**을 돈다(`integration_claim_due_jobs`) — 여기를 쓰지 않는다.
 */

export type ForEachOrganizationTarget = {
  id: OrganizationId;
  name: string;
};

export type OrganizationRunResult<T> =
  | { organizationId: OrganizationId; ok: true; value: T; ms: number }
  | { organizationId: OrganizationId; ok: false; error: string; ms: number };

export type ForEachOrganizationOptions = {
  /** 로그 머리말(크론 이름). */
  label: string;
  /** 테스트 · 이미 만든 서비스 클라이언트. 없으면 서비스 클라이언트. */
  client?: SupabaseClient<Database>;
  logger?: Pick<Console, "info" | "error">;
};

/** 한 번에 읽는 조직 수 — PostgREST 기본 `max-rows`(1000)와 같게. */
export const ORGANIZATION_PAGE_SIZE = 1000;

/** `fn` 이 throw 대신 `{ error }` 를 돌려준 경우의 메시지. */
function returnedErrorMessage(value: unknown): string | null {
  if (!value || typeof value !== "object" || !("error" in value)) return null;
  const error = (value as { error: unknown }).error;
  if (error === null || error === undefined || error === false) return null;
  if (typeof error === "string") return error;
  if (typeof error === "object" && "message" in error) return String((error as { message: unknown }).message);
  return String(error);
}

async function readActiveOrganizations(client: SupabaseClient<Database>, label: string): Promise<{ id: string; name: string }[]> {
  const rows: { id: string; name: string }[] = [];
  for (let from = 0; ; from += ORGANIZATION_PAGE_SIZE) {
    const { data, error } = await client
      .from("organizations")
      .select("id, name")
      .eq("status", "active")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + ORGANIZATION_PAGE_SIZE - 1);
    if (error || !data) {
      throw new Error(`[${label}] 활성 조직 목록을 못 읽었다: ${error?.message ?? "no data"}`);
    }
    rows.push(...(data as { id: string; name: string }[]));
    if (data.length < ORGANIZATION_PAGE_SIZE) return rows;
  }
}

export async function forEachOrganization<T>(
  fn: (org: ForEachOrganizationTarget) => Promise<T>,
  options: ForEachOrganizationOptions,
): Promise<OrganizationRunResult<T>[]> {
  const client = options.client ?? getSupabaseServiceClient();
  const logger = options.logger ?? console;
  const organizations = await readActiveOrganizations(client, options.label);

  const results: OrganizationRunResult<T>[] = [];
  for (const row of organizations) {
    const organizationId = trustOrganizationId(row.id);
    const started = Date.now();
    try {
      const value = await fn({ id: organizationId, name: row.name });
      const returnedError = returnedErrorMessage(value);
      if (returnedError !== null) throw new Error(returnedError);
      const ms = Date.now() - started;
      results.push({ organizationId, ok: true, value, ms });
      logger.info(`[${options.label}] org=${organizationId} ok ${ms}ms`);
    } catch (caught: unknown) {
      const ms = Date.now() - started;
      const message = caught instanceof Error ? caught.message : String(caught);
      results.push({ organizationId, ok: false, error: message, ms });
      logger.error(`[${options.label}] org=${organizationId} failed ${ms}ms`, message);
    }
  }
  return results;
}
