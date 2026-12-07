/**
 * ESLint 규칙 `foldy/org-scoped-service-query` (PMS 0-F, 문서 17 §3-3 4번) — **경고만**.
 *
 * 서비스 클라이언트(RLS 없음)로 조직 소유 표를 `.from("<표>")` 하는데 같은 체인에 조직 조건이 안 보이면 경고한다.
 * 조건으로 보는 것(한 조직으로 좁히는 것만): `.eq("organization_id", …)` · `.match({ organization_id })` ·
 * `.filter("organization_id", "eq", …)` · insert/upsert 값이 `organization_id` 키를 가진 객체 리터럴(같은 함수의 변수 초기값까지) ·
 * `orgScoped(...)` 수신자. `.in/.or` · 펼침 · 밖에서 온 값은 조건으로 보지 않는다(경고).
 * 일부러 조직을 넘는 길은 `.from` 줄(또는 바로 위 줄)에 `// org-scope: <연결 단위|사람 단위|플랫폼|부모로 확인> — <이유>` 를 단다.
 *
 * 편집기에서 바로 보이게 하는 얕은 검사다 — 진짜 문지기는 가드 테스트(`src/lib/__tests__/org-scoped-queries.test.ts`)와
 * 그 검사기(`src/lib/org-scope/analyze-org-scope.ts`, 변수 따라가기 · 도우미 함수 · 허용 목록까지 본다).
 * 표 목록은 생성 파일(`src/lib/org-scope/owned-tables.generated.ts`)을 글자로 읽는다(.mjs 에서 .ts 를 가져오지 못해서).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const generated = readFileSync(path.join(here, "../src/lib/org-scope/owned-tables.generated.ts"), "utf8");

function readTables(source) {
  const owned = source.match(/ORG_OWNED_TABLES = \[([\s\S]*?)\] as const/);
  const child = source.match(/ORG_CHILD_TABLES = \[([\s\S]*?)\] as const/);
  const names = new Set();
  for (const m of (owned?.[1] ?? "").matchAll(/"([a-z0-9_]+)"/g)) names.add(m[1]);
  for (const m of (child?.[1] ?? "").matchAll(/table: "([a-z0-9_]+)"/g)) names.add(m[1]);
  return names;
}

const TABLES = readTables(generated);
const SERVICE_FACTORY = "getSupabaseServiceClient";
const SERVICE_NAME_HINT = /service|admin(Client|Db)/i;
const EXEMPT_RE = /org-scope:\s*(연결 단위|사람 단위|플랫폼|부모로 확인)\s*[—-]\s*\S/;

function isCallTo(node, name) {
  return node?.type === "CallExpression" && node.callee.type === "Identifier" && node.callee.name === name;
}

/** 수신자가 서비스 클라이언트인가 — 팩토리 호출 · 그 결과를 받은 변수 · 이름 힌트. */
function isServiceReceiver(node, sourceCode) {
  if (isCallTo(node, SERVICE_FACTORY)) return true;
  if (node.type === "AwaitExpression") return isServiceReceiver(node.argument, sourceCode);
  if (node.type === "CallExpression" && node.callee.type === "MemberExpression" && node.callee.property.name === "schema") {
    return isServiceReceiver(node.callee.object, sourceCode);
  }
  if (node.type !== "Identifier") return false;
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name);
    if (!variable) continue;
    for (const def of variable.defs) {
      const init = def.type === "Variable" ? def.node.init : null;
      if (init && isCallTo(init.type === "AwaitExpression" ? init.argument : init, SERVICE_FACTORY)) return true;
    }
    break;
  }
  return SERVICE_NAME_HINT.test(node.name);
}

function isOrgKey(p) {
  return p.type === "Property" && ((p.key.type === "Identifier" && p.key.name === "organization_id") || (p.key.type === "Literal" && p.key.value === "organization_id"));
}

/** 변수의 초기값(같은 파일 · 위쪽 스코프) — 못 찾으면 null. */
function initOf(node, sourceCode) {
  for (let scope = sourceCode.getScope(node); scope; scope = scope.upper) {
    const variable = scope.set.get(node.name);
    if (!variable) continue;
    const def = variable.defs.find((d) => d.type === "Variable");
    return def?.node.init ?? null;
  }
  return null;
}

/** insert/upsert 값이 organization_id 키를 확실히 가진 리터럴인지 — 키 뒤 펼침 · 매개변수 · 함수 결과는 아니라고 본다. */
function objectHasOrg(node, sourceCode, depth = 0) {
  if (!node || depth > 3) return false;
  if (node.type === "ArrayExpression") return node.elements.length > 0 && node.elements.every((el) => el && el.type !== "SpreadElement" && objectHasOrg(el, sourceCode, depth + 1));
  if (node.type === "ObjectExpression") {
    const at = node.properties.findLastIndex(isOrgKey);
    return at >= 0 && !node.properties.slice(at + 1).some((p) => p.type === "SpreadElement");
  }
  if (node.type === "Identifier") return objectHasOrg(initOf(node, sourceCode), sourceCode, depth + 1);
  if (node.type === "TSAsExpression" || node.type === "TSSatisfiesExpression") return objectHasOrg(node.expression, sourceCode, depth);
  return false;
}

/** `.from()` 호출부터 바깥으로 체인을 따라가며 조직 조건이 있는지 본다. */
function chainHasOrgScope(fromCall, sourceCode) {
  let node = fromCall;
  while (node.parent?.type === "MemberExpression" && node.parent.object === node && node.parent.parent?.type === "CallExpression") {
    const call = node.parent.parent;
    const method = node.parent.property.name;
    const first = call.arguments[0];
    const orgColumn = first?.type === "Literal" && first.value === "organization_id";
    if (method === "eq" && orgColumn) return true;
    if (method === "filter" && orgColumn && call.arguments[1]?.type === "Literal" && call.arguments[1].value === "eq") return true;
    if (method === "match" && first?.type === "ObjectExpression" && objectHasOrg(first, sourceCode)) return true;
    if ((method === "insert" || method === "upsert") && objectHasOrg(first, sourceCode)) return true;
    node = call;
  }
  return false;
}

/** `.from` 이 있는 줄 · 바로 윗줄의 주석만 — 문장 전체에 걸지 않는다(한 주석이 여러 체인을 덮지 않게). */
function hasExemptComment(sourceCode, fromCall) {
  const line = fromCall.callee.property.loc.start.line;
  return sourceCode.getAllComments().some((c) => (c.loc.end.line === line - 1 || c.loc.start.line === line) && EXEMPT_RE.test(c.value));
}

const rule = {
  meta: {
    type: "problem",
    docs: { description: "서비스 클라이언트로 조직 소유 표를 읽고 쓸 때 조직 조건(orgScoped · organization_id)을 요구한다" },
    schema: [],
    messages: {
      unscoped:
        "서비스 클라이언트로 조직 소유 표 \"{{table}}\" 를 조직 조건 없이 쓴다 — orgScoped(service, organizationId) 를 쓰거나, 일부러면 .from 줄(또는 바로 윗줄)에 `// org-scope: <연결 단위|사람 단위|플랫폼|부모로 확인> — <이유>` (문서 17 §3).",
    },
  },
  create(context) {
    const sourceCode = context.sourceCode;
    return {
      CallExpression(node) {
        if (node.callee.type !== "MemberExpression" || node.callee.property.name !== "from") return;
        const arg = node.arguments[0];
        if (arg?.type !== "Literal" || typeof arg.value !== "string" || !TABLES.has(arg.value)) return;
        const receiver = node.callee.object;
        if (isCallTo(receiver, "orgScoped")) return;
        if (!isServiceReceiver(receiver, sourceCode)) return;
        if (chainHasOrgScope(node, sourceCode)) return;
        if (hasExemptComment(sourceCode, node)) return;
        context.report({ node: arg, messageId: "unscoped", data: { table: arg.value } });
      },
    };
  },
};

export const orgScopePlugin = { rules: { "org-scoped-service-query": rule } };
