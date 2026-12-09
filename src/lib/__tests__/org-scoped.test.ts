/**
 * PMS 0-F — 조직 범위 쿼리 도우미 `orgScoped()` · 브랜드 `OrganizationId` (문서 17 §3-3 1번).
 */
import { describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import { orgScoped, OrgScopeMismatchError } from "@/lib/org-scope/org-scoped";
import { trustOrganizationId, sessionOrganizationId } from "@/lib/org-scope/organization-id";

type Call = { method: string; args: unknown[] };

/** supabase-js 체인 흉내 — 부른 메서드를 순서대로 적는다. */
function fakeClient() {
  const calls: Call[] = [];
  const builder: Record<string, unknown> = {};
  for (const m of ["select", "insert", "upsert", "update", "delete", "eq", "in", "order", "limit", "maybeSingle"]) {
    builder[m] = (...args: unknown[]) => {
      calls.push({ method: m, args });
      return builder;
    };
  }
  const client = {
    from: (table: string) => {
      calls.push({ method: "from", args: [table] });
      return builder;
    },
  } as unknown as SupabaseClient<Database>;
  return { client, calls };
}

const ORG_A = trustOrganizationId("11111111-1111-4111-8111-111111111111");

describe("orgScoped", () => {
  it("select 는 organization_id 조건을 자동으로 붙인다", () => {
    const { client, calls } = fakeClient();
    orgScoped(client, ORG_A).from("properties").select("id, name");
    expect(calls).toEqual([
      { method: "from", args: ["properties"] },
      { method: "select", args: ["id, name"] },
      { method: "eq", args: ["organization_id", ORG_A] },
    ]);
  });

  it("update · delete 도 조건을 붙인다", () => {
    const { client, calls } = fakeClient();
    orgScoped(client, ORG_A).from("properties").update({ name: "x" } as never);
    orgScoped(client, ORG_A).from("properties").delete();
    expect(calls.filter((c) => c.method === "eq")).toEqual([
      { method: "eq", args: ["organization_id", ORG_A] },
      { method: "eq", args: ["organization_id", ORG_A] },
    ]);
  });

  it("insert 는 비어 있는 organization_id 를 채운다(한 줄 · 여러 줄)", () => {
    const { client, calls } = fakeClient();
    const scoped = orgScoped(client, ORG_A).from("properties");
    scoped.insert({ name: "A" } as never);
    scoped.insert([{ name: "B" }, { name: "C", organization_id: ORG_A }] as never);
    const inserts = calls.filter((c) => c.method === "insert").map((c) => c.args[0]);
    expect(inserts[0]).toEqual({ name: "A", organization_id: ORG_A });
    expect(inserts[1]).toEqual([
      { name: "B", organization_id: ORG_A },
      { name: "C", organization_id: ORG_A },
    ]);
  });

  it("insert · upsert 줄의 organization_id 가 다르면 throw", () => {
    const { client } = fakeClient();
    const scoped = orgScoped(client, ORG_A).from("properties");
    expect(() => scoped.insert({ name: "A", organization_id: "other" } as never)).toThrow(OrgScopeMismatchError);
    expect(() => scoped.upsert([{ name: "A", organization_id: "other" }] as never)).toThrow(OrgScopeMismatchError);
  });

  it("upsert 는 onConflict 에 organization_id 가 없으면 throw — 다른 조직 행을 덮어 옮기지 못하게", () => {
    const { client, calls } = fakeClient();
    const scoped = orgScoped(client, ORG_A).from("properties");
    expect(() => scoped.upsert({ name: "A" } as never)).toThrow(OrgScopeMismatchError);
    expect(() => scoped.upsert({ id: "x", name: "A" } as never, { onConflict: "id" })).toThrow(OrgScopeMismatchError);
    expect(() => scoped.upsert({ name: "A" } as never, { onConflict: "name,organization_idx" })).toThrow(OrgScopeMismatchError);
    expect(calls.filter((c) => c.method === "upsert")).toEqual([]);
  });

  it("update 값의 organization_id 가 범위 조직과 다르면 throw(같으면 통과)", () => {
    const { client, calls } = fakeClient();
    const scoped = orgScoped(client, ORG_A).from("properties");
    expect(() => scoped.update({ name: "x", organization_id: "other" } as never)).toThrow(OrgScopeMismatchError);
    expect(() => scoped.update({ organization_id: null } as never)).toThrow(OrgScopeMismatchError);
    scoped.update({ name: "y", organization_id: ORG_A } as never);
    expect(calls.filter((c) => c.method === "update").map((c) => c.args[0])).toEqual([{ name: "y", organization_id: ORG_A }]);
  });

  it("upsert 는 옵션을 그대로 넘긴다", () => {
    const { client, calls } = fakeClient();
    orgScoped(client, ORG_A).from("properties").upsert({ name: "A" } as never, { onConflict: "organization_id,name" });
    expect(calls.at(-1)).toEqual({
      method: "upsert",
      args: [{ name: "A", organization_id: ORG_A }, { onConflict: "organization_id,name" }],
    });
  });

  it("조직 id 가 비어 있으면 만들 때부터 throw", () => {
    const { client } = fakeClient();
    expect(() => orgScoped(client, "" as never)).toThrow();
  });
});

describe("OrganizationId 만들기", () => {
  it("trustOrganizationId 는 빈 값을 거부한다", () => {
    expect(() => trustOrganizationId("")).toThrow();
    expect(() => trustOrganizationId("  ")).toThrow();
    expect(trustOrganizationId("abc")).toBe("abc");
  });

  // 0-G G1 — 가짜 회사 "platform" 은 없앴다. 세션은 늘 멤버십 회사를 가지고, 빈 id 만 null.
  it("sessionOrganizationId 는 빈 조직 id 에 null", () => {
    expect(sessionOrganizationId({ organization: { id: "", name: "" } })).toBeNull();
    expect(sessionOrganizationId({ organization: { id: "org-1", name: "A" } })).toBe("org-1");
  });
});
