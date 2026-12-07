/**
 * ESLint 규칙 `foldy/org-scoped-service-query` (PMS 0-F, 문서 17 §3-3 2번) — **오류**(4단계, 2026-12-07).
 *
 * 판정 · 목록을 따로 두지 않는다 — 가드 테스트(`src/lib/__tests__/org-scoped-queries.test.ts`)와 **같은 두 원본**을 읽는다:
 *  - 판정: 검사기 `src/lib/org-scope/analyze-org-scope.ts` 의 `analyzeSource`(변수 · `.map` · 같은 파일 도우미까지 따라감)
 *  - 허용: `src/lib/org-scope/allowlist.ts` 의 `ORG_SCOPE_ALLOWLIST`(파일 · 표 · 둘러싼 함수별 수) · `ORG_SCOPE_EXEMPTIONS`
 * 그래서 「가드 테스트가 실패할 줄」만 편집기에서 바로 빨갛게 보인다. 오류가 나면: `orgScoped()` · `.eq("organization_id", …)` 로 고친다.
 * 일부러 조직을 넘는 길이면 허용 목록에 판정 · 이유와 함께 적고 천장을 맞춘다(리뷰에서 보임).
 * .ts 원본은 jiti 로 읽는다(.mjs 에서 .ts 를 바로 못 가져와서). 허용 목록을 고치면 편집기의 ESLint 서버를 다시 띄운다.
 */
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createJiti } from "jiti";

/** 실제 경로(대소문자 · 심볼릭 링크 맞춤) — 이 Mac 은 `~/foldy` 와 `~/Foldy` 가 같은 곳이라, 안 맞추면 상대 경로가 `../` 가 되어 규칙이 조용히 꺼진다. */
function canonical(p) {
  try {
    return realpathSync.native(p);
  } catch {
    return path.resolve(p);
  }
}

const root = canonical(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
const jiti = createJiti(import.meta.url);
const { analyzeSource } = await jiti.import(path.join(root, "src/lib/org-scope/analyze-org-scope.ts"));
const { ORG_OWNED_TABLES, ORG_CHILD_TABLES } = await jiti.import(path.join(root, "src/lib/org-scope/owned-tables.generated.ts"));
const { ORG_SCOPE_ALLOWLIST, ORG_SCOPE_EXEMPTIONS } = await jiti.import(path.join(root, "src/lib/org-scope/allowlist.ts"));

const TABLES = { owned: new Set(ORG_OWNED_TABLES), child: new Set(ORG_CHILD_TABLES.map((c) => c.table)) };
const key = (file, table, fn) => `${file} | ${table} | ${fn ?? "(top)"}`;

/** 저장소 기준 경로 — 검사기 · 가드 테스트가 보는 파일(src 안, 테스트 · org-scope 자신 제외)만. */
export function repoPath(filename) {
  const rel = path.relative(root, canonical(filename)).split(path.sep).join("/");
  if (!rel.startsWith("src/") || rel.startsWith("src/lib/org-scope/")) return null;
  if (/\.(test|spec)\.tsx?$/.test(rel) || rel.includes("/__tests__/") || rel.includes("/__mocks__/")) return null;
  return rel;
}

/**
 * 규칙 만들기 — 기본은 실제 허용 목록, 테스트는 고정 목록을 넣는다(실제 목록 줄이 바뀌어도 규칙 테스트가 흔들리지 않게).
 * @param {{ allowlist: ReadonlyArray<{ file: string; table: string; fn: string | null; count: number; verdict: string }>; exemptions: ReadonlyArray<{ file: string; table: string; fn: string | null; count: number }> }} lists
 * @returns {import("eslint").Rule.RuleModule}
 */
export function createOrgScopeRule({ allowlist, exemptions }) {
  // 「고침」 판정 줄은 허용이 아니다 — 고칠 줄이 목록에 남아 있으면 계속 오류로 보인다.
  const ALLOWED = new Map(allowlist.filter((e) => !e.verdict.startsWith("고침")).map((e) => [key(e.file, e.table, e.fn), e]));
  const PINNED_EXEMPTIONS = new Map(exemptions.map((e) => [key(e.file, e.table, e.fn), e.count]));
  return {
    meta: {
      type: "problem",
      docs: { description: "조직 소유 표를 조직 조건(orgScoped · organization_id) 없이 읽고 쓰는 것을 허용 목록 밖에서 막는다" },
      schema: [],
      messages: {
        unscoped:
          '조직 소유 표 "{{table}}" 를 조직 조건 없이 쓴다 — orgScoped(service, organizationId) · .eq("organization_id", …) 로 고친다. 일부러면 src/lib/org-scope/allowlist.ts 에 판정 · 이유를 적는다(문서 17 §3).',
        overCount:
          '조직 조건 없는 "{{table}}" 체인이 {{fn}} 에 {{actual}}개 — 허용 목록은 {{allowed}}개({{verdict}}). 새로 생긴 줄을 orgScoped() · .eq("organization_id", …) 로 고친다.',
        badExemption: '`// org-scope:` 판정 "{{verdict}}" 가 허용 값이 아니거나 이유가 짧다(연결 단위 · 사람 단위 · 플랫폼 · 부모로 확인).',
        unpinnedExemption: "`// org-scope:` 면제 주석은 ORG_SCOPE_EXEMPTIONS 에 고정된 것만 — 허용 목록(allowlist.ts)에 적는다.",
      },
    },
    create(context) {
      const file = repoPath(context.filename);
      if (!file) return {};
      return {
        Program() {
          const text = context.sourceCode.text;
          if (!text.includes(".from(")) return;
          const unscoped = new Map();
          const exempted = new Map();
          for (const f of analyzeSource(file, text, TABLES)) {
            if (f.scoped) continue;
            const loc = { line: f.line, column: 0 };
            if (f.exempt?.invalid) {
              context.report({ loc, messageId: "badExemption", data: { verdict: f.exempt.verdict } });
              continue;
            }
            const bucket = f.exempt ? exempted : unscoped;
            const k = key(f.file, f.table, f.functionName);
            bucket.set(k, [...(bucket.get(k) ?? []), f]);
          }
          for (const [k, list] of unscoped) {
            const entry = ALLOWED.get(k);
            if (entry && list.length <= entry.count) continue;
            for (const f of list) {
              if (!entry) context.report({ loc: { line: f.line, column: 0 }, messageId: "unscoped", data: { table: f.table } });
              else
                context.report({
                  loc: { line: f.line, column: 0 },
                  messageId: "overCount",
                  data: { table: f.table, fn: f.functionName ?? "(top)", actual: String(list.length), allowed: String(entry.count), verdict: entry.verdict },
                });
            }
          }
          for (const [k, list] of exempted) {
            if (list.length <= (PINNED_EXEMPTIONS.get(k) ?? 0)) continue;
            for (const f of list) context.report({ loc: { line: f.line, column: 0 }, messageId: "unpinnedExemption" });
          }
        },
      };
    },
  };
}

export const orgScopePlugin = {
  rules: { "org-scoped-service-query": createOrgScopeRule({ allowlist: ORG_SCOPE_ALLOWLIST, exemptions: ORG_SCOPE_EXEMPTIONS }) },
};
