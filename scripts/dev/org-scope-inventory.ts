/**
 * 조직 조건 목록 문서를 다시 만든다 (PMS 0-F, 문서 17 §3-2 2번).
 *
 *   npx tsx scripts/dev/org-scope-inventory.ts
 *
 * 정적 검사기(src/lib/org-scope/analyze-org-scope.ts) + 허용 목록(src/lib/org-scope/allowlist.ts) →
 * docs/engineering/17-appendix/17d-org-scope-inventory.md. 3단계에서 줄을 고칠 때마다 다시 돌려 문서를 맞춘다.
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { analyzeProject, type OrgScopeFinding } from "../../src/lib/org-scope/analyze-org-scope";
import { ORG_CHILD_TABLES, ORG_OWNED_TABLES } from "../../src/lib/org-scope/owned-tables.generated";
import {
  ORG_SCOPE_ALLOWLIST,
  ORG_SCOPE_ALLOWLIST_CEILING,
  ORG_SCOPE_DYNAMIC_FROM,
  ORG_SCOPE_EXEMPTION_CEILING,
  ORG_SCOPE_EXEMPTIONS,
  type OrgScopeAllowlistEntry,
  type OrgScopeArea,
} from "../../src/lib/org-scope/allowlist";

const root = path.resolve(__dirname, "../..");
const today = new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Tokyo" });
const { findings, cacheViolations, dynamicFrom } = analyzeProject(root, {
  owned: new Set<string>(ORG_OWNED_TABLES),
  child: new Set<string>(ORG_CHILD_TABLES.map((c) => c.table)),
});

const key = (file: string, table: string, fn: string | null) => `${file}|${table}|${fn ?? ""}`;
const entries = new Map<string, OrgScopeAllowlistEntry>(ORG_SCOPE_ALLOWLIST.map((e) => [key(e.file, e.table, e.fn), e]));

type Row = OrgScopeFinding & { verdict: string; area: OrgScopeArea | ""; reason: string };
const rows: Row[] = findings.map((f) => {
  if (f.scoped) return { ...f, verdict: "확인됨", area: "", reason: f.scopedBy ?? "" };
  if (f.exempt && !f.exempt.invalid) return { ...f, verdict: f.exempt.verdict, area: "", reason: `주석: ${f.exempt.reason}` };
  const e = entries.get(key(f.file, f.table, f.functionName));
  const reason = [e?.reason ?? "", f.weakScope ? `약한 조건: ${f.weakScope}` : ""].filter(Boolean).join(" · ");
  return { ...f, verdict: e?.verdict ?? "목록에 없음", area: e?.area ?? "", reason };
});

const count = <T>(arr: T[], by: (x: T) => string) =>
  arr.reduce<Record<string, number>>((m, x) => ((m[by(x)] = (m[by(x)] ?? 0) + 1), m), {});
const table = (head: string[], body: (string | number)[][]) =>
  [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...body.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const esc = (s: string) => s.replace(/\|/g, "\\|");
const clientLabel = (r: Row) => (r.clientEvidence === "factory" || r.client === "unknown" ? r.client : `${r.client}(추정)`);
const loc = (r: Row) => `\`${r.file}:${r.line}\``;

const AREAS: OrgScopeArea[] = ["청소", "캘린더", "예약", "메시지", "근태/급여", "나머지"];
const VERDICTS = ["고침", "고침(확인 필요)", "부모로 확인", "연결 단위", "사람 단위", "플랫폼"];
const unscoped = rows.filter((r) => r.verdict !== "확인됨");
const byVerdict = count(rows, (r) => r.verdict);
const byClient = count(rows, (r) => r.client);
const byClientUnscoped = count(unscoped, (r) => r.client);
const scopedBy = count(
  rows.filter((r) => r.verdict === "확인됨"),
  (r) => (r.scopedBy ?? "").split(" ")[0] || "기타",
);
const fixes = unscoped.filter((r) => r.verdict.startsWith("고침"));

/** 개인 정보 · 돈 표 — 「먼저 볼 줄」을 고르는 기준(서비스 클라이언트 + 고침 + 이 표). */
const SENSITIVE = /^(hourly_rate_history|employment_type_history|payroll|transport_reimbursement|attendance_|staff_id_documents|staff_documents|leave_|reservations|guests|stays|guest_message|cleaning_sessions|announcements|memberships|profiles)/;
const danger = fixes
  .filter((r) => r.client === "service" && SENSITIVE.test(r.table))
  .sort((a, b) => Number(b.operation !== "select") - Number(a.operation !== "select"));

const out: string[] = [];
out.push(`# 17d. 0-F 조직 조건 목록 (자동 생성)

> **생성 파일 — 손으로 고치지 않는다.** \`npx tsx scripts/dev/org-scope-inventory.ts\` 로 다시 만든다(마지막 ${today}).
> 본문: [\`17-multi-tenant-foundation.md\`](../17-multi-tenant-foundation.md) §3. 판정 원본: \`src/lib/org-scope/allowlist.ts\` ·
> 검사기: \`src/lib/org-scope/analyze-org-scope.ts\` · 가드 테스트: \`src/lib/__tests__/org-scoped-queries.test.ts\`.
> 줄 번호는 생성 시점 기준이다 — 허용 목록은 줄 번호 대신 **파일 · 표 · 둘러싼 함수**로 묶는다.

## 1. 요약

- 조직 소유 표 ${ORG_OWNED_TABLES.length}개 · organization_id 없는 자식 표 ${ORG_CHILD_TABLES.length}개(부모로 확인).
- \`.from("<그 표>")\` 체인 **${rows.length}개** — 조건 있음(확인됨) **${byVerdict["확인됨"] ?? 0}** · 조건 없음 **${unscoped.length}**(허용 목록 천장 ${ORG_SCOPE_ALLOWLIST_CEILING}).
- 캐시 키 규칙(§2-5) 위반 ${cacheViolations.length}곳.
- 약한 조건(\`.in/.or/.filter(≠eq)\` · 키 뒤 펼침 · 리터럴 아닌 insert 값)으로 「조건 없음」에 센 체인 ${rows.filter((r) => r.weakScope && r.verdict !== "확인됨").length}개.
- 판정 주석 면제 ${rows.filter((r) => r.exempt && !r.exempt.invalid).length}곳(고정 목록 ${ORG_SCOPE_EXEMPTIONS.length} · 천장 ${ORG_SCOPE_EXEMPTION_CEILING}) · 표 이름이 글자가 아닌 \`.from(변수)\` ${dynamicFrom.length}곳(고정 ${Object.values(ORG_SCOPE_DYNAMIC_FROM).reduce((n, c) => n + c, 0)}).

${table(["판정", "체인 수"], [["확인됨", byVerdict["확인됨"] ?? 0], ...VERDICTS.map((v) => [v, byVerdict[v] ?? 0]), ...(byVerdict["목록에 없음"] ? [["목록에 없음", byVerdict["목록에 없음"]]] : [])])}

${table(["클라이언트", "전체", "조건 없음"], Object.keys(byClient).sort().map((c) => [c, byClient[c], byClientUnscoped[c] ?? 0]))}

- 클라이언트 종류: \`service\`(RLS 없음 — 조직 조건이 유일한 방어선) · \`user\`(RLS 가 「내 소속 전부」를 엶) · \`unknown\`(인자로 받은 클라이언트 등).
  「(추정)」은 팩토리 호출을 직접 못 보고 변수 이름 · 파일이 가져온 팩토리로 정한 것.
- 「확인됨」이 찾은 조건: ${Object.entries(scopedBy).map(([k, v]) => `${k} ${v}`).join(" · ")}.

${table(["영역", ...AREAS], [["고침 · 고침(확인 필요)", ...AREAS.map((a) => fixes.filter((r) => r.area === a).length)]])}

### 검사기가 못 보는 것 (3단계에서 손으로 확인)

- \`.eq("organization_id", x)\` 가 있으면 x 가 어디서 왔는지 상관없이 「확인됨」 — x 가 몸통 · 주소에서 왔다면 여전히 위험(브랜드 타입 \`OrganizationId\` 로 옮기며 잡는다).
- 쿼리를 같은 파일의 도우미 함수에 넘겨 그 안에서 \`.eq("organization_id", …)\` 를 붙이는 모양은 따라간다 — 다른 파일 도우미는 「조건 없음」(「고침(확인 필요)」).
- \`.from(변수)\` 는 표를 몰라 검사하지 못한다 — 수를 고정해 늘면 가드 테스트가 깨진다(§9).
- 고정 목록은 수만 센다 — 한 줄을 고치고 같은 파일 · 표 · 함수에 새 줄을 더하면 수가 같아 통과한다(3단계 리뷰에서 diff 로 본다).
- 읽은 뒤 코드에서 organization_id 를 비교하는 모양도 「조건 없음」 — 동작은 안전할 수 있으나 3단계에서 쿼리 조건으로 옮긴다.
- \`.rpc()\` · 저장소(storage) · 실시간 구독은 대상이 아니다(RPC 안의 조건은 마이그레이션 쪽 점검).

## 2. 먼저 볼 줄 — 서비스 클라이언트 + 개인 정보 · 돈 표

${table(["파일:줄", "표", "동작", "함수", "이유"], danger.slice(0, 25).map((r) => [loc(r), r.table, r.operation, r.functionName ?? "", esc(r.reason)]))}
`);

out.push(`## 3. 고침 — 영역별 (청소 → 캘린더 → 예약 → 메시지 → 근태/급여 → 나머지)\n`);
for (const area of AREAS) {
  const list = fixes.filter((r) => r.area === area);
  out.push(`### 3-${AREAS.indexOf(area) + 1}. ${area} (${list.length})\n`);
  out.push(
    list.length
      ? table(["파일:줄", "표", "클라이언트", "동작", "판정", "함수", "메모"], list.map((r) => [loc(r), r.table, clientLabel(r), r.operation, r.verdict, r.functionName ?? "", esc(r.reason)]))
      : "없음.",
  );
  out.push("");
}

const section = (n: string, title: string, verdict: string, note: string) => {
  const list = unscoped.filter((r) => r.verdict === verdict);
  out.push(`## ${n}. ${title} (${list.length})\n\n${note}\n`);
  out.push(
    list.length
      ? table(["파일:줄", "표", "클라이언트", "동작", "함수", "이유"], list.map((r) => [loc(r), r.table, clientLabel(r), r.operation, r.functionName ?? "", esc(r.reason)]))
      : "없음.",
  );
  out.push("");
};
section("4", "부모로 확인 — organization_id 없는 자식 표", "부모로 확인", `자식 표: ${ORG_CHILD_TABLES.map((c) => `\`${c.table}\` → \`${c.parent}\``).join(" · ")}. 부모 행이 세션 조직인지 앞에서 확인하는지 3단계에서 본다.`);
section("5", "연결 단위", "연결 단위", "Beds24 · 외부 연동 — 0-C 이후 「연결 → 조직」으로 조직을 정한다. 옮길 때 `// org-scope: 연결 단위 — <이유>` 주석으로 바꾼다.");
section("6", "사람 단위", "사람 단위", "한 사람(user_id)의 소속 전부를 일부러 보는 곳 — 조직 조건을 붙이면 오히려 틀린다.");
section("7", "플랫폼", "플랫폼", "조직 전부를 일부러 도는 크론 · 개발자 화면 · 입구(초대 코드) — 크론은 `forEachOrganization()` 으로 옮길 후보.");

const unlisted = unscoped.filter((r) => r.verdict === "목록에 없음");
if (unlisted.length) section("7-a", "목록에 없음 (가드 테스트 실패 상태)", "목록에 없음", "허용 목록에 없는 새 줄 — 고치거나 판정 주석을 단다.");

out.push(`## 9. 표 이름이 변수인 \`.from()\` (${dynamicFrom.length})\n\n검사기가 표를 모른다 — 3단계에서 손으로 본다. 수는 \`ORG_SCOPE_DYNAMIC_FROM\` 에 고정.\n`);
out.push(dynamicFrom.length ? table(["파일:줄", "함수", "인자"], dynamicFrom.map((d) => [`\`${d.file}:${d.line}\``, d.functionName ?? "", `\`${esc(d.arg)}\``])) : "없음.");
out.push("");

const confirmedByFile = count(rows.filter((r) => r.verdict === "확인됨"), (r) => r.file);
out.push(`## 10. 확인됨 — 파일별 수 (${byVerdict["확인됨"] ?? 0})\n\n줄마다 적지 않는다(문서 크기). 파일 안 줄은 검사기를 돌려 본다.\n`);
out.push(table(["파일", "확인됨"], Object.entries(confirmedByFile).sort(([a], [b]) => a.localeCompare(b)).map(([f, n]) => [`\`${f}\``, n])));
out.push("");

const target = path.join(root, "docs/engineering/17-appendix/17d-org-scope-inventory.md");
writeFileSync(target, out.join("\n"));
console.log(`체인 ${rows.length} · 확인됨 ${byVerdict["확인됨"] ?? 0} · 조건 없음 ${unscoped.length} · 고침 ${fixes.length} → ${path.relative(root, target)}`);
