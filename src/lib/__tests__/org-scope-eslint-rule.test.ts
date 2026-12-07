/**
 * ESLint 규칙 `foldy/org-scoped-service-query` (PMS 0-F 4단계, 문서 17 §3-3 2번).
 * 규칙이 가드 테스트와 같은 검사기 · 허용 목록(`allowlist.ts`)을 읽는지, 그리고 오류로 켜져 있는지 본다.
 */
import { existsSync } from "node:fs";
import path from "node:path";
import { ESLint, RuleTester } from "eslint";
import { describe, expect, it } from "vitest";
import { createOrgScopeRule, repoPath } from "../../../eslint-rules/org-scope.mjs";

const root = path.resolve(__dirname, "../../..");
const at = (file: string) => path.join(root, file);
// 실제 허용 목록이 아니라 고정 목록 — 실제 줄이 바뀌어도 이 테스트는 그대로.
const rule = createOrgScopeRule({
  allowlist: [
    { file: "src/lib/fixture-a.ts", table: "invite_codes", fn: "validateInviteCode", count: 1, verdict: "플랫폼" },
    { file: "src/lib/fixture-a.ts", table: "reservations", fn: "stillBroken", count: 1, verdict: "고침" },
  ],
  exemptions: [],
});

/** 같은 폴더를 가리키는 대소문자 다른 경로(macOS 기본 디스크) — 없으면 그 경우는 건너뛴다. */
const caseVariant = (() => {
  const flipped = root.replace(/\/([A-Za-z])/, (_, c: string) => `/${c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase()}`);
  return flipped !== root && existsSync(flipped) ? flipped : null;
})();

RuleTester.describe = describe;
RuleTester.it = it;
const tester = new RuleTester({ languageOptions: { ecmaVersion: 2022, sourceType: "module" } });

const body = (fn: string, chain: string) =>
  `import { getSupabaseServiceClient } from "@/lib/supabase/service";\nexport async function ${fn}(code, orgId) {\n  const s = getSupabaseServiceClient();\n  ${chain}\n}`;

tester.run("foldy/org-scoped-service-query", rule, {
  valid: [
    // 고정 목록 줄(fixture-a.ts · invite_codes · validateInviteCode · 1개)
    { filename: at("src/lib/fixture-a.ts"), code: body("validateInviteCode", `await s.from("invite_codes").select("id").eq("code", code);`) },
    // 조직 조건 — .map 콜백 리터럴까지(옛 얕은 규칙은 이걸 경고했다)
    { filename: at("src/lib/x.ts"), code: body("f", `await s.from("reservations").insert([1].map(() => ({ name: "a", organization_id: orgId })));`) },
    { filename: at("src/lib/x.ts"), code: body("f", `let q = s.from("reservations").select("id");\n  q = q.eq("organization_id", orgId);\n  await q;`) },
    // 검사 대상 밖(테스트 · org-scope 자신)
    { filename: at("src/lib/__tests__/x.test.ts"), code: body("f", `await s.from("reservations").select("id");`) },
  ],
  invalid: [
    // 허용 목록에 없는 함수
    { filename: at("src/lib/fixture-a.ts"), code: body("other", `await s.from("invite_codes").select("id").eq("code", code);`), errors: [{ messageId: "unscoped" }] },
    // 허용 목록 수(1)보다 많음 — 그 함수의 줄 모두 표시
    {
      filename: at("src/lib/fixture-a.ts"),
      code: body("validateInviteCode", `await s.from("invite_codes").select("id");\n  await s.from("invite_codes").select("code");`),
      errors: [{ messageId: "overCount" }, { messageId: "overCount" }],
    },
    // 「고침」 판정 줄은 목록에 있어도 허용이 아니다
    { filename: at("src/lib/fixture-a.ts"), code: body("stillBroken", `await s.from("reservations").select("id");`), errors: [{ messageId: "unscoped" }] },
    // 조건부로만 붙는 조직 조건은 약한 조건 — 값이 없으면 조직 전부
    { filename: at("src/lib/x.ts"), code: body("f", `let q = s.from("reservations").select("id");\n  if (orgId) q = q.eq("organization_id", orgId);\n  await q;`), errors: [{ messageId: "unscoped" }] },
    // .in 은 약한 조건 — 조건 없음
    { filename: at("src/lib/x.ts"), code: body("f", `await s.from("reservations").select("id").in("organization_id", [orgId]);`), errors: [{ messageId: "unscoped" }] },
    // 면제 주석은 고정 목록(지금 0개) 밖이면 오류 · 모르는 판정도 오류
    { filename: at("src/lib/x.ts"), code: body("f", `// org-scope: 플랫폼 — 조직 전부를 도는 크론\n  await s.from("reservations").select("id");`), errors: [{ messageId: "unpinnedExemption" }] },
    { filename: at("src/lib/x.ts"), code: body("f", `// org-scope: 괜찮음 — 그냥 둔다\n  await s.from("reservations").select("id");`), errors: [{ messageId: "badExemption" }] },
  ],
});

describe("파일 경로 맞추기", () => {
  it("대소문자가 다른 경로로 열어도(편집기 · 심볼릭 링크) 저장소 경로로 읽는다 — 아니면 규칙이 조용히 꺼진다", () => {
    expect(repoPath(at("src/lib/auth-invite.ts"))).toBe("src/lib/auth-invite.ts");
    if (caseVariant) expect(repoPath(path.join(caseVariant, "src/lib/auth-invite.ts"))).toBe("src/lib/auth-invite.ts");
    expect(repoPath(at("src/lib/__tests__/x.test.ts"))).toBeNull();
    expect(repoPath(at("src/lib/org-scope/allowlist.ts"))).toBeNull();
  });
});

describe("ESLint 설정", () => {
  it("src 파일에서 오류(2)로 켜져 있다", async () => {
    const config = await new ESLint({ cwd: root }).calculateConfigForFile(at("src/lib/auth-invite.ts"));
    const setting = config.rules?.["foldy/org-scoped-service-query"];
    expect(Array.isArray(setting) ? setting[0] : setting).toBe(2);
  });
});
