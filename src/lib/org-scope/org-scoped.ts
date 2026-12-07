/**
 * 조직 범위 쿼리 도우미 `orgScoped()` (PMS 0-F, 문서 17 §3-3 1번).
 *
 *   const db = orgScoped(getSupabaseServiceClient(), organizationId);
 *   await db.from("properties").select("id, name").order("name");      // .eq("organization_id", id) 자동
 *   await db.from("properties").insert({ name });                        // organization_id 자동으로 채움
 *   await db.from("properties").update({ name }).eq("id", buildingId);  // .eq("organization_id", id) 자동
 *
 * - select · update · delete: 처음 만든 필터 빌더에 `.eq("organization_id", id)` 를 붙여 돌려준다.
 * - insert · upsert: 각 줄의 organization_id 를 id 로 채우고, 이미 다른 값이 있으면 `OrgScopeMismatchError` 를 던진다.
 * - upsert 는 `onConflict` 에 organization_id 가 있어야 한다(없으면 throw — 다른 조직의 같은 id 행을 덮어 옮기는 길).
 * - update 값에 organization_id 가 있으면 범위 조직과 같아야 한다(다르면 throw — 행을 다른 조직으로 옮기지 못하게).
 * - 정적 검사기 · ESLint 는 `orgScoped(...)` 를 수신자로 둔 `.from()` 을 「조건 있음」으로 본다.
 *
 * 타입 타협: 메서드 타입은 supabase-js 의 그 표 쿼리 빌더 타입(`OrgScopedQuery<T>`)을 그대로 내보낸다 — 호출부는 지금처럼
 * 열 이름 · 결과 행 타입 검사를 받는다. 안에서는 `.eq` 를 덧붙이려고 한 번 넓힌다(제네릭 표 이름으로는 supabase-js 가
 * `organization_id` 칸을 증명하지 못한다). 대상은 `public` 스키마의 조직 소유 표만 — `checkin` 스키마는 필요할 때 따로 연다.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import type { PostgrestQueryBuilder } from "@supabase/postgrest-js";
import type { Database } from "@/types/database";
import type { OrganizationId } from "@/lib/org-scope/organization-id";
import type { OrgOwnedTable } from "@/lib/org-scope/owned-tables.generated";

const ORG_COLUMN = "organization_id";

/** `public` 스키마의 조직 소유 표. */
export type OrgScopedTable = Extract<OrgOwnedTable, keyof Database["public"]["Tables"]>;

export class OrgScopeMismatchError extends Error {
  constructor(table: string, detail = "줄의 organization_id 가 범위 조직과 다르다") {
    super(`orgScoped: ${table} ${detail}`);
    this.name = "OrgScopeMismatchError";
  }
}

type Row = Record<string, unknown>;

type PublicSchema = Database["public"];

/**
 * 표 하나의 쿼리 빌더 타입 — supabase-js `client.from(table)` 이 돌려주는 것과 같은 모양을 **직접** 적는다.
 * `client.from()` 의 추론에 맡기면 제네릭 `T` 아래에서 조직 표 130여 개의 합집합을 펼쳐 `tsc` 가 메모리를 다 쓴다(2026-12-07 확인).
 */
export type OrgScopedQuery<T extends OrgScopedTable> = Pick<
  PostgrestQueryBuilder<Database["__InternalSupabase"], PublicSchema, PublicSchema["Tables"][T], T>,
  "select" | "update" | "delete" | "insert" | "upsert"
>;

function forceOrganization<V>(table: string, values: V, organizationId: OrganizationId): V {
  const fix = (row: unknown): unknown => {
    if (!row || typeof row !== "object") return row;
    const current = (row as Row)[ORG_COLUMN];
    if (current !== undefined && current !== null && current !== organizationId) {
      throw new OrgScopeMismatchError(table);
    }
    return { ...(row as Row), [ORG_COLUMN]: organizationId };
  };
  return (Array.isArray(values) ? values.map(fix) : fix(values)) as V;
}

/** update 값은 organization_id 를 바꾸지 못한다 — 없거나 범위 조직과 같을 때만 통과(행을 다른 조직으로 옮기는 길을 막는다). */
function assertUpdateKeepsOrganization(table: string, values: unknown, organizationId: OrganizationId): void {
  if (!values || typeof values !== "object" || !(ORG_COLUMN in (values as Row))) return;
  if ((values as Row)[ORG_COLUMN] !== organizationId) throw new OrgScopeMismatchError(table);
}

/**
 * upsert 는 `onConflict` 에 organization_id 가 들어 있어야 한다. 서비스 롤의 `ON CONFLICT (id) DO UPDATE` 는 다른 조직의
 * 같은 id 행을 덮어쓰며 organization_id 를 이 조직으로 바꿔 버린다(행을 빼앗는다) — 충돌 키에 조직을 넣어야 막힌다.
 */
function assertUpsertConflictHasOrganization(table: string, options: unknown): void {
  const onConflict = options && typeof options === "object" ? (options as { onConflict?: unknown }).onConflict : undefined;
  const columns = typeof onConflict === "string" ? onConflict.split(",").map((c) => c.trim()) : [];
  if (!columns.includes(ORG_COLUMN)) {
    throw new OrgScopeMismatchError(table, "upsert 의 onConflict 에 organization_id 가 없다(다른 조직 행을 덮어쓸 수 있음)");
  }
}

/** 필터 빌더 흉내 — 안에서만 쓰는 좁은 모양. */
type Filterable = { eq: (column: string, value: unknown) => unknown };
type Loose = (...args: unknown[]) => Filterable;

export function orgScoped(client: SupabaseClient<Database>, organizationId: OrganizationId) {
  if (typeof organizationId !== "string" || organizationId === "") {
    throw new TypeError("orgScoped: 조직 id 가 없다");
  }
  return {
    organizationId,
    from<T extends OrgScopedTable>(table: T): OrgScopedQuery<T> {
      // 넓은 모양으로 부른다 — 타입은 반환 타입 `OrgScopedQuery<T>` 가 맡는다(위 주석).
      const qb = (client as unknown as { from: (relation: string) => Record<"select" | "update" | "delete" | "insert" | "upsert", Loose> }).from(table);
      const scoped = (method: Loose): Loose =>
        (...args: unknown[]) => method.apply(qb, args).eq(ORG_COLUMN, organizationId) as Filterable;
      const scopedQuery = {
        select: scoped(qb.select),
        update: (values: unknown, options?: unknown) => {
          assertUpdateKeepsOrganization(table, values, organizationId);
          return qb.update.call(qb, values, options).eq(ORG_COLUMN, organizationId);
        },
        delete: scoped(qb.delete),
        insert: (values: unknown, options?: unknown) => qb.insert.call(qb, forceOrganization(table, values, organizationId), options),
        upsert: (values: unknown, options?: unknown) => {
          const rows = forceOrganization(table, values, organizationId);
          assertUpsertConflictHasOrganization(table, options);
          return qb.upsert.call(qb, rows, options);
        },
      };
      return scopedQuery as unknown as OrgScopedQuery<T>;
    },
  };
}
