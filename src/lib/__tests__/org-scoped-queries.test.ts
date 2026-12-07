/**
 * PMS 0-F 가드 테스트 — 조직 조건 없는 쿼리가 새로 생기지 않게 (문서 17 §3-3 3번 · 목록 17d).
 *
 * 정적 검사기(`src/lib/org-scope/analyze-org-scope.ts`)를 `src/` 전체에 돌려
 *  1. 생성 파일(`owned-tables.generated.ts`)이 DB 타입과 맞는지,
 *  2. 「조건 없음」 체인이 허용 목록(`allowlist.ts`)과 **파일 · 표 · 함수별 수까지 똑같은지**(새 것 실패 · 고친 뒤 낡은 줄 실패),
 *  3. 허용 목록 합이 천장 이하인지,
 *  4. `// org-scope:` 면제 주석의 판정이 허용 값인지,
 *  5. 캐시 키에 조직 id 가 있는지(문서 17 §2-5),
 *  6. `trustOrganizationId` 를 가져오는 파일이 정해진 곳뿐인지, `as OrganizationId` 캐스트가 org-scope 밖에 없는지,
 *  7. 면제 주석이 붙은 체인이 고정 목록(`ORG_SCOPE_EXEMPTIONS`)과 똑같은지(주석으로 천장을 우회하지 못하게),
 *  8. 표 이름이 문자열이 아닌 `.from(x)` 수가 파일별 고정 수(`ORG_SCOPE_DYNAMIC_FROM`)와 같은지 본다.
 * 실패하면: 조건을 붙인다(`orgScoped()` · `.eq("organization_id", …)`). 일부러 조직을 넘는 길이면 `.from` 줄(또는 바로 윗줄)에
 * `// org-scope: <연결 단위|사람 단위|플랫폼|부모로 확인> — <이유>` 를 달고 `ORG_SCOPE_EXEMPTIONS` 에도 적는다(리뷰에서 보임).
 * 허용 목록에 줄을 **늘리지 않는다**.
 *
 * 못 잡는 것: 같은 파일 · 표 · 함수 안에서 하나를 고치고 하나를 새로 만들면 수가 같아 통과한다(줄 번호를 키로 쓰지 않아서).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { analyzeProject, analyzeSource, listSourceFiles, EXEMPT_VERDICTS } from "@/lib/org-scope/analyze-org-scope";
import { deriveOwnedTables, renderOwnedTablesModule } from "@/lib/org-scope/derive-owned-tables";
import { ORG_CHILD_TABLES, ORG_OWNED_TABLES } from "@/lib/org-scope/owned-tables.generated";
import {
  ORG_SCOPE_ALLOWLIST,
  ORG_SCOPE_ALLOWLIST_CEILING,
  ORG_SCOPE_DYNAMIC_FROM,
  ORG_SCOPE_EXEMPTION_CEILING,
  ORG_SCOPE_EXEMPTIONS,
} from "@/lib/org-scope/allowlist";

const root = path.resolve(__dirname, "../../..");

/** `trustOrganizationId` 를 가져와도 되는 파일(세션 · 크론 · 연결 같은 신뢰 경로). 늘릴 때는 리뷰에서 이유를 본다. */
const TRUSTED_CONSTRUCTOR_IMPORTERS = new Set(["src/lib/org-scope/organization-id.ts", "src/lib/org-scope/for-each-organization.ts"]);

const key = (file: string, table: string, fn: string | null) => `${file} | ${table} | ${fn ?? "(top)"}`;

const analysis = analyzeProject(root, {
  owned: new Set<string>(ORG_OWNED_TABLES),
  child: new Set<string>(ORG_CHILD_TABLES.map((c) => c.table)),
});

describe("조직 조건 가드 (PMS 0-F)", () => {
  it("생성 파일이 DB 타입과 맞는다 — 낡았으면 `npx tsx scripts/dev/org-owned-tables.ts`", () => {
    const source = readFileSync(path.join(root, "src/types/database.ts"), "utf8");
    const expected = renderOwnedTablesModule(deriveOwnedTables(source));
    const actual = readFileSync(path.join(root, "src/lib/org-scope/owned-tables.generated.ts"), "utf8");
    expect(actual).toBe(expected);
  });

  it("검사기가 실제로 체인을 찾는다(빈 결과로 조용히 통과하지 않음)", () => {
    expect(analysis.findings.length).toBeGreaterThan(1000);
  });

  it("조직 조건 없는 체인 = 허용 목록(파일 · 표 · 함수별 수까지)", () => {
    const actual = new Map<string, number>();
    for (const f of analysis.findings) {
      if (f.scoped) continue;
      if (f.exempt && !f.exempt.invalid) continue;
      const k = key(f.file, f.table, f.functionName);
      actual.set(k, (actual.get(k) ?? 0) + 1);
    }
    const allowed = new Map<string, number>();
    for (const e of ORG_SCOPE_ALLOWLIST) {
      const k = key(e.file, e.table, e.fn);
      expect(allowed.has(k), `허용 목록에 같은 줄이 두 번: ${k}`).toBe(false);
      allowed.set(k, e.count);
    }
    const added = [...actual].filter(([k, n]) => n > (allowed.get(k) ?? 0)).map(([k, n]) => `${k} (${allowed.get(k) ?? 0} → ${n})`);
    const stale = [...allowed].filter(([k, n]) => (actual.get(k) ?? 0) < n).map(([k, n]) => `${k} (${n} → ${actual.get(k) ?? 0})`);
    expect(added, "새로 생긴 조직 조건 없는 쿼리 — orgScoped() 로 바꾸거나 // org-scope: 판정 — 이유 를 단다").toEqual([]);
    expect(stale, "고쳐진 줄 — allowlist.ts 에서 수를 줄이거나 지우고 천장도 내린다").toEqual([]);
  });

  it("허용 목록은 천장을 넘지 않는다(줄기만 한다)", () => {
    const total = ORG_SCOPE_ALLOWLIST.reduce((sum, e) => sum + e.count, 0);
    expect(total).toBeLessThanOrEqual(ORG_SCOPE_ALLOWLIST_CEILING);
    // 고친 뒤 천장도 같이 내리게 — 합과 천장이 벌어지지 않는다.
    expect(ORG_SCOPE_ALLOWLIST_CEILING).toBe(total);
  });

  it("허용 목록에 「고침」 판정이 없다(3단계 끝 — ESLint 도 고침 줄은 허용하지 않는다)", () => {
    expect(ORG_SCOPE_ALLOWLIST.filter((e) => e.verdict.startsWith("고침")).map((e) => key(e.file, e.table, e.fn))).toEqual([]);
  });

  it("면제 주석 체인 = 고정 목록(파일 · 표 · 함수별 수) — 주석으로 천장을 우회하지 못한다", () => {
    const actual = new Map<string, number>();
    for (const f of analysis.findings) {
      if (f.scoped || !f.exempt || f.exempt.invalid) continue;
      const k = key(f.file, f.table, f.functionName);
      actual.set(k, (actual.get(k) ?? 0) + 1);
    }
    const pinned = new Map(ORG_SCOPE_EXEMPTIONS.map((e) => [key(e.file, e.table, e.fn), e.count]));
    expect(Object.fromEntries(actual), "면제 주석이 늘거나 줄었다 — ORG_SCOPE_EXEMPTIONS 를 맞추고 리뷰를 받는다").toEqual(Object.fromEntries(pinned));
    const total = ORG_SCOPE_EXEMPTIONS.reduce((sum, e) => sum + e.count, 0);
    expect(total).toBeLessThanOrEqual(ORG_SCOPE_EXEMPTION_CEILING);
  });

  it("표 이름이 문자열이 아닌 .from(x) 수 = 고정 수(파일별)", () => {
    const actual: Record<string, number> = {};
    for (const d of analysis.dynamicFrom) actual[d.file] = (actual[d.file] ?? 0) + 1;
    expect(actual).toEqual(ORG_SCOPE_DYNAMIC_FROM);
  });

  it("as OrganizationId 캐스트는 src/lib/org-scope 안에서만", () => {
    const offenders = listSourceFiles(root).filter(
      (file) => !file.startsWith("src/lib/org-scope/") && /\bas\s+OrganizationId\b/.test(readFileSync(path.join(root, file), "utf8")),
    );
    expect(offenders).toEqual([]);
  });

  it("// org-scope: 면제 주석의 판정은 연결 단위 · 사람 단위 · 플랫폼 · 부모로 확인 중 하나", () => {
    const invalid = analysis.findings
      .filter((f) => f.exempt?.invalid)
      .map((f) => `${f.file}:${f.line} "${f.exempt?.verdict}" (허용: ${EXEMPT_VERDICTS.join(", ")})`);
    expect(invalid).toEqual([]);
  });

  it("캐시 키에 조직 id 가 있다(unstable_cache · \"use cache\", 문서 17 §2-5)", () => {
    expect(analysis.cacheViolations.map((v) => `${v.file}:${v.line} ${v.kind} ${v.detail}`)).toEqual([]);
  });

  it("trustOrganizationId 는 정해진 신뢰 경로에서만 가져온다", () => {
    const importers = listSourceFiles(root).filter((file) => {
      const text = readFileSync(path.join(root, file), "utf8");
      return /\btrustOrganizationId\b/.test(text);
    });
    expect(importers.filter((f) => !TRUSTED_CONSTRUCTOR_IMPORTERS.has(f))).toEqual([]);
  });
});

describe("검사기 판정 (작은 예)", () => {
  const tables = { owned: new Set(["buildings"]), child: new Set(["task_updates"]) };
  const run = (body: string) =>
    analyzeSource(
      "src/x.ts",
      `import { getSupabaseServiceClient } from "@/lib/supabase/service";\nasync function f(orgId: string, id: string) {\n const s = getSupabaseServiceClient();\n${body}\n}`,
      tables,
    );

  it("조건 없는 서비스 클라이언트 select 는 scoped=false · client=service", () => {
    const [f] = run(`await s.from("buildings").select("id").eq("id", id);`);
    expect(f).toMatchObject({ table: "buildings", scoped: false, client: "service", operation: "select", functionName: "f" });
  });

  it(".eq(organization_id) · insert 줄의 organization_id · orgScoped() 는 scoped", () => {
    expect(run(`await s.from("buildings").select("id").eq("organization_id", orgId);`)[0].scoped).toBe(true);
    expect(run(`await s.from("buildings").insert({ name: "a", organization_id: orgId });`)[0].scoped).toBe(true);
    expect(run(`await orgScoped(s, orgId as never).from("buildings").delete();`)[0].scoped).toBe(true);
  });

  it("let q 로 나눠 붙인 조건도 따라간다", () => {
    const [f] = run(`let q = s.from("buildings").select("id");\n q = q.eq("organization_id", orgId);\n await q;`);
    expect(f.scoped).toBe(true);
  });

  it("조건부로만 붙는 조직 조건(if · 삼항 · &&)은 약한 조건 — 다른 쪽이 쿼리를 안 쓰는 삼항은 조건 있음", () => {
    const viaIf = run(`let q = s.from("buildings").select("id");\n if (orgId) q = q.eq("organization_id", orgId);\n await q;`)[0];
    expect(viaIf).toMatchObject({ scoped: false });
    expect(viaIf.weakScope).toContain("조건부");
    expect(run(`const q = s.from("buildings").select("id");\n await (orgId ? q.eq("organization_id", orgId) : q);`)[0].scoped).toBe(false);
    expect(run(`let q = s.from("buildings").select("id");\n orgId && (q = q.eq("organization_id", orgId));\n await q;`)[0].scoped).toBe(false);
    expect(run(`const q = s.from("buildings").select("id");\n const r = orgId ? await q.eq("organization_id", orgId) : { data: [] };`)[0].scoped).toBe(true);
  });

  it("// org-scope: 면제 주석을 읽고, 모르는 판정은 invalid", () => {
    const [ok] = run(`// org-scope: 플랫폼 — 조직 전부를 도는 크론\nawait s.from("buildings").select("id");`);
    expect(ok.exempt).toMatchObject({ verdict: "플랫폼", invalid: false });
    const [bad] = run(`// org-scope: 괜찮음 — 그냥\nawait s.from("buildings").select("id");`);
    expect(bad.exempt?.invalid).toBe(true);
  });

  it(".in · .or · .filter(≠eq) 는 조건 없음(약한 조건) — .filter(eq) · .match 는 조건 있음", () => {
    const inList = run(`await s.from("buildings").select("id").in("organization_id", [orgId, "x"]);`)[0];
    expect(inList).toMatchObject({ scoped: false });
    expect(inList.weakScope).toContain(".in");
    expect(run(`await s.from("buildings").select("id").or(\`organization_id.eq.\${orgId},id.eq.\${id}\`);`)[0].scoped).toBe(false);
    expect(run(`await s.from("buildings").select("id").filter("organization_id", "neq", orgId);`)[0].scoped).toBe(false);
    expect(run(`await s.from("buildings").select("id").filter("organization_id", "eq", orgId);`)[0].scoped).toBe(true);
    expect(run(`await s.from("buildings").select("id").match({ organization_id: orgId });`)[0].scoped).toBe(true);
  });

  it("insert 값은 organization_id 키가 있는 리터럴만 — 변수 · 함수 · .map 은 따라가고, 펼침 · 밖에서 온 값은 아님", () => {
    expect(run(`const row = { name: "a", organization_id: orgId };
await s.from("buildings").insert(row);`)[0].scoped).toBe(true);
    expect(run(`await s.from("buildings").insert([1, 2].map((n) => ({ name: String(n), organization_id: orgId })));`)[0].scoped).toBe(true);
    expect(run(`const rows = [];
rows.push({ name: "a", organization_id: orgId });
await s.from("buildings").insert(rows);`)[0].scoped).toBe(true);
    // 매개변수(밖에서 온 값) · 펼침 · 키 뒤 펼침 · 문자열에만 나오는 organization_id 는 확인 불가.
    expect(run(`await s.from("buildings").insert(id as never);`)[0]).toMatchObject({ scoped: false });
    expect(run(`const base = { organization_id: orgId };
await s.from("buildings").insert({ ...base, name: "a" });`)[0].scoped).toBe(false);
    expect(run(`const extra = {};
await s.from("buildings").insert({ organization_id: orgId, ...extra });`)[0].weakScope).toContain("뒤에 펼침");
    expect(run(`const note = "organization_id";
await s.from("buildings").insert({ name: note });`)[0].scoped).toBe(false);
  });

  it("체인을 받아 .eq(organization_id) 를 붙이는 같은 파일 도우미는 조건 있음", () => {
    const [f] = run(`const guard = (q: any) => q.eq("id", id).eq("organization_id", orgId);
await guard(s.from("buildings").update({ name: "a" }));`);
    expect(f.scoped).toBe(true);
    const [g] = run(`const nope = (q: any) => q.eq("id", id);
await nope(s.from("buildings").update({ name: "a" }));`);
    expect(g.scoped).toBe(false);
  });

  it("면제 주석은 .from 줄 · 바로 윗줄에만 걸린다(문장 전체가 아님), 부모로 확인은 이유가 필요", () => {
    const far = run(`// org-scope: 플랫폼 — 조직 전부를 도는 크론
const [a, b] = await Promise.all([
  s.from("buildings").select("id"),
  s.from("buildings").select("id"),
]);`);
    expect(far.map((f) => f.exempt)).toEqual([null, null]);
    const near = run(`const q = s
  // org-scope: 부모로 확인 — 건물 id 는 조직 조건 읽기에서 옴
  .from("buildings").select("id");`);
    expect(near[0].exempt).toMatchObject({ verdict: "부모로 확인", invalid: false });
    const short = run(`// org-scope: 부모로 확인 — 부모
await s.from("buildings").select("id");`);
    expect(short[0].exempt?.invalid).toBe(true);
  });

  it("조직 소유가 아닌 표는 보지 않는다", () => {
    expect(run(`await s.from("organizations").select("id");`)).toEqual([]);
  });
});
