/**
 * 조직 조건 정적 검사기 (PMS 0-F 1단계, 문서 17 §3-2 2번 · §3-3 3번).
 *
 * `src` 의 모든 `.from("<조직 소유 표 · 자식 표>")` 체인을 TypeScript 컴파일러 API 로 찾아
 *  - 같은 체인(또는 체인을 담은 변수에 이어 붙인 호출)에 조직 조건이 있는지 — **한 조직으로 좁히는 것만** 인정:
 *    `.eq("organization_id", …)` · `.match({ organization_id })` · `.filter("organization_id", "eq", …)`,
 *    insert/upsert 값이 `organization_id` 키를 가진 **객체 리터럴**(변수 · 같은 파일 함수 · `.map` 콜백까지 따라감),
 *    `orgScoped()` 수신자, 체인을 받아 `.eq("organization_id")` 를 붙이는 같은 파일 도우미(`guard(q)`).
 *    `.in/.or/.filter(≠eq)` 는 여러 조직을 열 수 있어 「약한 조건」(`weakScope`)으로 적고 조건 없음으로 센다.
 *  - 어떤 클라이언트인지(service · user · browser · unknown — 수신 변수를 만든 함수까지 따라감)
 *  - 예외 주석 `// org-scope: <판정> — <이유>` 이 붙었는지
 * 를 돌려준다. 가드 테스트 · 목록 스크립트가 함께 쓴다(한 판정을 두 벌로 두지 않는다).
 *
 * 정적 검사라 완벽하지 않다 — 체인을 함수 밖으로 넘겨 거기서 조건을 붙이면 「조건 없음」으로 나온다.
 * 그런 곳은 허용 목록에 이유와 함께 남기거나, `orgScoped()` 로 바꿔 검사기가 알아보게 한다.
 *
 * 서버 · 화면 코드에서 가져오지 않는다(typescript 패키지를 번들에 넣지 않으려고) — 스크립트 · 테스트 전용.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import ts from "typescript";

export type ClientKind = "service" | "user" | "browser" | "unknown";

/** 클라이언트 종류를 어떻게 알았나 — `factory` 만 확실하고 나머지는 추정. */
export type ClientEvidence = "factory" | "name-hint" | "file-import" | "none";

export type Operation = "select" | "insert" | "upsert" | "update" | "delete" | "other";

/**
 * 면제 주석에 쓸 수 있는 판정. `부모로 확인` 은 자식 표 · id 로만 고치는 줄이 **조직 조건으로 읽은 부모 행/id** 에서 왔다는 뜻 —
 * 이유에 어느 읽기로 확인했는지 적는다(4단계에서 이 판정으로 닫는다, 문서 17 §3-6).
 */
export const EXEMPT_VERDICTS = ["연결 단위", "사람 단위", "플랫폼", "부모로 확인"] as const;
export type ExemptVerdict = (typeof EXEMPT_VERDICTS)[number];

export type OrgScopeFinding = {
  /** 저장소 기준 경로(`/` 구분). */
  file: string;
  line: number;
  table: string;
  tableKind: "owned" | "child";
  operation: Operation;
  client: ClientKind;
  clientEvidence: ClientEvidence;
  scoped: boolean;
  /** 조건을 어디서 찾았나(사람이 읽는 짧은 말). */
  scopedBy: string | null;
  /** 조건 없음으로 센 이유 중 「약한 조건」 — `.in(organization_id)` · `.or(…organization_id…)` · insert 값 확인 불가 등. */
  weakScope: string | null;
  /** `// org-scope: <판정> — <이유>` 주석. 판정이 허용 값이 아니면 `invalid: true`. */
  exempt: { verdict: string; reason: string; invalid: boolean } | null;
  /** 둘러싼 함수 이름(없으면 null). 목록 문서에서 위치를 알아보기 쉽게. */
  functionName: string | null;
};

export type CacheRuleViolation = {
  file: string;
  line: number;
  kind: "unstable_cache" | "use cache";
  detail: string;
};

export type TableSets = {
  owned: ReadonlySet<string>;
  child: ReadonlySet<string>;
};

const SERVICE_FACTORIES = new Set(["getSupabaseServiceClient"]);
const USER_FACTORIES = new Set(["getSupabaseServerClient", "getSessionSupabaseClient"]);
const BROWSER_FACTORIES = new Set(["getSupabaseBrowserClient", "createSupabaseBrowserClient"]);
const WEAK_FILTER_METHODS = new Set(["in", "or", "filter"]);
const OPERATION_METHODS = new Set<Operation>(["select", "insert", "upsert", "update", "delete"]);
const ORG_COLUMN = "organization_id";

function unwrap(expr: ts.Expression): ts.Expression {
  let e = expr;
  for (;;) {
    if (ts.isParenthesizedExpression(e) || ts.isAwaitExpression(e) || ts.isNonNullExpression(e)) e = e.expression;
    else if (ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isTypeAssertionExpression(e)) e = e.expression;
    else return e;
  }
}

function calleeName(call: ts.CallExpression): string | null {
  const c = unwrap(call.expression);
  if (ts.isIdentifier(c)) return c.text;
  if (ts.isPropertyAccessExpression(c)) return c.name.text;
  return null;
}

function stringArg(node: ts.Expression | undefined): string | null {
  if (!node) return null;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
  return null;
}

function isFunctionLike(node: ts.Node): node is ts.SignatureDeclaration & { body?: ts.Node } {
  return (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isConstructorDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node)
  );
}

function isScopeContainer(node: ts.Node): boolean {
  return (
    ts.isSourceFile(node) ||
    ts.isBlock(node) ||
    isFunctionLike(node) ||
    ts.isForStatement(node) ||
    ts.isForOfStatement(node) ||
    ts.isForInStatement(node) ||
    ts.isCatchClause(node) ||
    ts.isCaseBlock(node)
  );
}

function containerOf(node: ts.Node): ts.Node {
  let p = node.parent;
  // 매개변수는 함수가 담는다.
  if (ts.isParameter(node)) return node.parent;
  while (p && !isScopeContainer(p)) p = p.parent;
  return p ?? node.getSourceFile();
}

function contains(outer: ts.Node, inner: ts.Node): boolean {
  return inner.getStart() >= outer.getStart() && inner.getEnd() <= outer.getEnd();
}

type Declared =
  | { kind: "var"; node: ts.VariableDeclaration }
  | { kind: "param"; node: ts.ParameterDeclaration }
  | { kind: "binding"; node: ts.BindingElement }
  | { kind: "function"; node: ts.FunctionDeclaration };

class FileIndex {
  readonly declarations = new Map<string, Declared[]>();
  readonly factoryImports = new Set<ClientKind>();

  constructor(readonly sf: ts.SourceFile) {
    const visit = (node: ts.Node) => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) this.add(node.name.text, { kind: "var", node });
      else if (ts.isParameter(node) && ts.isIdentifier(node.name)) this.add(node.name.text, { kind: "param", node });
      else if (ts.isBindingElement(node) && ts.isIdentifier(node.name)) this.add(node.name.text, { kind: "binding", node });
      else if (ts.isFunctionDeclaration(node) && node.name) this.add(node.name.text, { kind: "function", node });
      if (ts.isImportDeclaration(node) && node.importClause?.namedBindings && ts.isNamedImports(node.importClause.namedBindings)) {
        for (const el of node.importClause.namedBindings.elements) {
          const name = (el.propertyName ?? el.name).text;
          if (SERVICE_FACTORIES.has(name)) this.factoryImports.add("service");
          if (USER_FACTORIES.has(name)) this.factoryImports.add("user");
          if (BROWSER_FACTORIES.has(name)) this.factoryImports.add("browser");
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  private add(name: string, d: Declared) {
    const list = this.declarations.get(name) ?? [];
    list.push(d);
    this.declarations.set(name, list);
  }

  /** 쓰는 곳에서 보이는 가장 안쪽 선언. */
  resolve(id: ts.Identifier): Declared | null {
    const list = this.declarations.get(id.text);
    if (!list) return null;
    let best: Declared | null = null;
    let bestStart = -1;
    for (const d of list) {
      if (d.node === id.parent) continue;
      const scope = d.kind === "function" ? containerOf(d.node) : containerOf(d.kind === "binding" ? d.node : d.node);
      if (!contains(scope, id)) continue;
      const start = scope.getStart();
      if (start >= bestStart) {
        best = d;
        bestStart = start;
      }
    }
    return best;
  }
}

type ClientGuess = { client: ClientKind; evidence: ClientEvidence; viaOrgScoped: boolean; schema: string | null };

function nameHint(name: string): ClientKind | null {
  if (/service|admin(Client|Db)/i.test(name)) return "service";
  return null;
}

function classifyReceiver(expr: ts.Expression, index: FileIndex, depth = 0): ClientGuess {
  const none: ClientGuess = { client: "unknown", evidence: "none", viaOrgScoped: false, schema: null };
  if (depth > 6) return none;
  const e = unwrap(expr);
  if (ts.isCallExpression(e)) {
    const name = calleeName(e);
    if (name && SERVICE_FACTORIES.has(name)) return { ...none, client: "service", evidence: "factory" };
    if (name && USER_FACTORIES.has(name)) return { ...none, client: "user", evidence: "factory" };
    if (name && BROWSER_FACTORIES.has(name)) return { ...none, client: "browser", evidence: "factory" };
    if (name === "orgScoped") {
      const inner = e.arguments[0] ? classifyReceiver(e.arguments[0], index, depth + 1) : none;
      return { ...inner, viaOrgScoped: true };
    }
    const callee = unwrap(e.expression);
    if (name === "schema" && ts.isPropertyAccessExpression(callee)) {
      const inner = classifyReceiver(callee.expression, index, depth + 1);
      return { ...inner, schema: stringArg(e.arguments[0]) };
    }
    if (name) {
      // 같은 파일의 감싼 함수(`function db() { return getSupabaseServiceClient(); }`)를 따라간다.
      if (ts.isIdentifier(callee)) {
        const d = index.resolve(callee);
        if (d?.kind === "function" && d.node.body) {
          const ret = d.node.body.statements.find(ts.isReturnStatement);
          if (ret?.expression) return classifyReceiver(ret.expression, index, depth + 1);
        }
      }
      const hint = nameHint(name);
      if (hint) return { ...none, client: hint, evidence: "name-hint" };
    }
    return none;
  }
  if (ts.isIdentifier(e)) {
    const d = index.resolve(e);
    if (d?.kind === "var" && d.node.initializer) {
      const init = unwrap(d.node.initializer);
      if (ts.isConditionalExpression(init)) {
        const a = classifyReceiver(init.whenTrue, index, depth + 1);
        const b = classifyReceiver(init.whenFalse, index, depth + 1);
        if (a.client === b.client) return a;
      } else {
        const r = classifyReceiver(init, index, depth + 1);
        if (r.client !== "unknown") return r;
      }
    }
    if (d?.kind === "param" && d.node.initializer) {
      const r = classifyReceiver(d.node.initializer, index, depth + 1);
      if (r.client !== "unknown") return r;
    }
    const hint = nameHint(e.text);
    if (hint) return { ...none, client: hint, evidence: "name-hint" };
    return none;
  }
  if (ts.isPropertyAccessExpression(e)) {
    const hint = nameHint(e.name.text);
    if (hint) return { ...none, client: hint, evidence: "name-hint" };
  }
  return none;
}

/** `.from()` 부터 위로 이어진 메서드 호출들. 마지막(가장 바깥) 호출 노드도 돌려준다. */
function walkChain(start: ts.Expression): { calls: ts.CallExpression[]; top: ts.Expression } {
  const calls: ts.CallExpression[] = [];
  let cur: ts.Expression = start;
  for (;;) {
    let p: ts.Node = cur.parent;
    // `(await q).eq(...)` 같은 감싸기는 건너뛴다.
    let wrapped: ts.Expression = cur;
    while (p && (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression(p))) {
      wrapped = p as ts.Expression;
      p = p.parent;
    }
    if (p && ts.isPropertyAccessExpression(p) && p.expression === wrapped && p.parent && ts.isCallExpression(p.parent) && p.parent.expression === p) {
      calls.push(p.parent);
      cur = p.parent;
      continue;
    }
    return { calls, top: cur };
  }
}

function methodOf(call: ts.CallExpression): string | null {
  const c = call.expression;
  return ts.isPropertyAccessExpression(c) ? c.name.text : null;
}

function hasOrgKey(obj: ts.ObjectLiteralExpression): boolean {
  return obj.properties.some((p) => {
    if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
      const n = p.name;
      return (ts.isIdentifier(n) || ts.isStringLiteral(n)) && n.text === ORG_COLUMN;
    }
    return false;
  });
}

function isOrgColumn(s: string): boolean {
  return s === ORG_COLUMN || s.endsWith(`.${ORG_COLUMN}`);
}

/** 필터 호출이 조직 조건인지 — `strong`: 한 조직으로 좁힘, `weak`: 조직 칸을 보지만 여러 조직을 열 수 있음. */
function filterScope(call: ts.CallExpression): "strong" | "weak" | null {
  const m = methodOf(call);
  const first = call.arguments[0];
  if (!m || !first) return null;
  const s = stringArg(first);
  if (m === "eq") return s !== null && isOrgColumn(s) ? "strong" : null;
  if (m === "match") return ts.isObjectLiteralExpression(first) && hasOrgKey(first) ? "strong" : null;
  if (m === "filter") {
    if (s === null || !isOrgColumn(s)) return null;
    return stringArg(call.arguments[1]) === "eq" ? "strong" : "weak";
  }
  if (m === "or") return s !== null && s.includes(ORG_COLUMN) ? "weak" : null;
  if (WEAK_FILTER_METHODS.has(m)) return s !== null && isOrgColumn(s) ? "weak" : null;
  return null;
}

/** 객체 리터럴이 organization_id 키를 갖고, 그 뒤에 덮어쓸 수 있는 펼침(`...x`)이 없는지. */
function literalHasOrg(obj: ts.ObjectLiteralExpression): boolean {
  let at = -1;
  obj.properties.forEach((p, i) => {
    if ((ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) && (ts.isIdentifier(p.name) || ts.isStringLiteral(p.name)) && p.name.text === ORG_COLUMN) at = i;
  });
  return at >= 0 && !obj.properties.slice(at + 1).some(ts.isSpreadAssignment);
}

/** 함수(화살표 · 함수식 · 선언)가 돌려주는 값이 모두 조직 키를 가진 리터럴인지. */
function returnsOrgLiteral(fn: ts.Node, index: FileIndex, depth: number, seen: Set<ts.Node>): boolean {
  if (!(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) || !fn.body) return false;
  if (!ts.isBlock(fn.body)) return payloadHasOrg(fn.body, index, depth + 1, seen);
  const returns: ts.Expression[] = [];
  let bare = false;
  const scan = (n: ts.Node) => {
    if (n !== fn && isFunctionLike(n)) return;
    if (ts.isReturnStatement(n)) {
      if (n.expression) returns.push(n.expression);
      else bare = true;
    }
    ts.forEachChild(n, scan);
  };
  scan(fn.body);
  return !bare && returns.length > 0 && returns.every((r) => payloadHasOrg(r, index, depth + 1, seen));
}

/**
 * insert/upsert 값이 organization_id 를 **확실히** 담는지 — 키가 있는 객체 리터럴만 인정한다.
 * 따라가는 것: 배열 리터럴 · 조건식 양쪽 · 변수의 초기값(빈 배열이면 `.push()` 인자 모두, 또는 `x.organization_id =` 대입) ·
 * 같은 파일 함수의 return · `.map(cb)` 콜백의 return. 매개변수 · 펼침 · 밖에서 온 값은 확인 불가(false).
 */
function payloadHasOrg(expr: ts.Expression, index: FileIndex, depth = 0, seen = new Set<ts.Node>()): boolean {
  const e = unwrap(expr);
  if (seen.has(e) || depth > 6) return false;
  seen.add(e);
  if (ts.isObjectLiteralExpression(e)) return literalHasOrg(e);
  if (ts.isArrayLiteralExpression(e)) {
    return e.elements.length > 0 && e.elements.every((el) => !ts.isSpreadElement(el) && payloadHasOrg(el, index, depth + 1, seen));
  }
  if (ts.isConditionalExpression(e)) {
    return payloadHasOrg(e.whenTrue, index, depth + 1, seen) && payloadHasOrg(e.whenFalse, index, depth + 1, seen);
  }
  if (ts.isIdentifier(e)) {
    const d = index.resolve(e);
    if (d?.kind === "function") return returnsOrgLiteral(d.node, index, depth, seen);
    if (d?.kind !== "var") return false;
    const init = d.node.initializer;
    if (init && !(ts.isArrayLiteralExpression(unwrap(init)) && (unwrap(init) as ts.ArrayLiteralExpression).elements.length === 0)) {
      if (payloadHasOrg(init, index, depth + 1, seen)) return true;
    }
    // 빈 배열 + rows.push({ organization_id, … }) 또는 row.organization_id = … 대입.
    const name = e.text;
    const pushes: ts.Expression[] = [];
    let assigned = false;
    const scan = (n: ts.Node) => {
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === name && ["push", "unshift"].includes(n.expression.name.text)) {
        pushes.push(...n.arguments);
      }
      if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && n.left.getText() === `${name}.${ORG_COLUMN}`) assigned = true;
      ts.forEachChild(n, scan);
    };
    scan(containerOf(d.node));
    if (assigned) return true;
    return pushes.length > 0 && pushes.every((a) => !ts.isSpreadElement(a) && payloadHasOrg(a, index, depth + 1, seen));
  }
  if (ts.isCallExpression(e)) {
    const callee = unwrap(e.expression);
    if (ts.isIdentifier(callee)) {
      const d = index.resolve(callee);
      if (d?.kind === "function") return returnsOrgLiteral(d.node, index, depth, seen);
      if (d?.kind === "var" && d.node.initializer) return returnsOrgLiteral(unwrap(d.node.initializer), index, depth, seen);
      return false;
    }
    if (ts.isPropertyAccessExpression(callee) && callee.name.text === "map" && e.arguments[0]) {
      const cb = unwrap(e.arguments[0]);
      if (ts.isIdentifier(cb)) {
        const d = index.resolve(cb);
        if (d?.kind === "function") return returnsOrgLiteral(d.node, index, depth, seen);
        if (d?.kind === "var" && d.node.initializer) return returnsOrgLiteral(unwrap(d.node.initializer), index, depth, seen);
        return false;
      }
      return returnsOrgLiteral(cb, index, depth, seen);
    }
  }
  return false;
}

/** 조직 키를 확실히 못 본 insert/upsert 값의 이유 — 아예 없는 리터럴이면 null(그냥 조건 없음). */
function payloadWeakReason(arg: ts.Expression): string | null {
  const e = unwrap(arg);
  if (ts.isObjectLiteralExpression(e)) {
    if (hasOrgKey(e)) return "값의 organization_id 뒤에 펼침(...) — 덮어쓸 수 있음(키를 맨 뒤로)";
    if (e.properties.some(ts.isSpreadAssignment)) return "값의 organization_id 가 펼침(...) 안에 있음 — 확인 불가";
    return null;
  }
  return "값이 리터럴이 아님 — organization_id 확인 불가";
}

type ChainFacts = { operation: Operation; scopedBy: string | null; weakScope: string | null };

function factsOfCalls(calls: readonly ts.CallExpression[], index: FileIndex, facts: ChainFacts) {
  for (const call of calls) {
    const m = methodOf(call);
    if (!m) continue;
    if (facts.operation === "other" && OPERATION_METHODS.has(m as Operation)) facts.operation = m as Operation;
    if (facts.scopedBy) continue;
    const scope = filterScope(call);
    if (scope === "strong") facts.scopedBy = `.${m}(organization_id)`;
    else if (scope === "weak") facts.weakScope ??= `.${m}(organization_id) — 여러 조직을 열 수 있음`;
    else if ((m === "insert" || m === "upsert") && call.arguments[0]) {
      if (payloadHasOrg(call.arguments[0], index)) facts.scopedBy = `${m} 값에 organization_id`;
      else {
        const weak = payloadWeakReason(call.arguments[0]);
        if (weak) facts.weakScope ??= `${m} ${weak}`;
      }
    }
  }
}

/** 체인이 변수에 담기면(`let q = sb.from(..)…; q = q.eq(..)`) 같은 함수 안에서 그 변수에 이어 붙인 호출도 본다. */
function followVariable(top: ts.Expression, index: FileIndex, facts: ChainFacts) {
  let p: ts.Node = top.parent;
  while (p && (ts.isAwaitExpression(p) || ts.isParenthesizedExpression(p) || ts.isAsExpression(p))) p = p.parent;
  let name: string | null = null;
  if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) name = p.name.text;
  else if (p && ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.EqualsToken && ts.isIdentifier(p.left)) name = p.left.text;
  if (!name) return;
  let scope: ts.Node = p;
  while (scope.parent && !isFunctionLike(scope) && !ts.isSourceFile(scope)) scope = scope.parent;
  const declaredAt = p;
  const visit = (n: ts.Node) => {
    if (facts.scopedBy) return;
    if (ts.isIdentifier(n) && n.text === name && n !== (declaredAt as ts.VariableDeclaration).name) {
      const { calls } = walkChain(n);
      if (calls.length) {
        if (!appliedConditionally(n, declaredAt, name)) factsOfCalls(calls, index, facts);
        else {
          // `if (orgId) q = q.eq("organization_id", orgId)` — 값이 없으면 조직 전부가 열린다. `.in` 처럼 약한 조건으로 센다.
          const branch: ChainFacts = { operation: facts.operation, scopedBy: null, weakScope: null };
          factsOfCalls(calls, index, branch);
          if (facts.operation === "other") facts.operation = branch.operation;
          if (branch.scopedBy) facts.weakScope ??= `조건부 ${branch.scopedBy} — 조건이 거짓이면 조직 전부`;
          else if (branch.weakScope) facts.weakScope ??= branch.weakScope;
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(scope);
}

/**
 * 변수 선언(또는 첫 대입) 뒤 `if` · 삼항 · `&&`/`||`/`??` 오른쪽 · 반복문 안에서만 붙는 호출인가.
 * 삼항의 다른 쪽이 그 변수를 쓰지 않으면(`ok ? await q.eq(org) : { data: [] }`) 조건 없는 쿼리는 실행되지 않으니 조건부가 아니다.
 */
function appliedConditionally(use: ts.Node, declaredAt: ts.Node, name: string): boolean {
  let child: ts.Node = use;
  for (let n = use.parent; n && n !== declaredAt.parent && !isFunctionLike(n); child = n, n = n.parent) {
    if (n.pos <= declaredAt.pos && declaredAt.end <= n.end) return false;
    if (ts.isIfStatement(n) && child !== n.expression) return true;
    if (ts.isConditionalExpression(n) && child !== n.condition) {
      if (mentions(child === n.whenTrue ? n.whenFalse : n.whenTrue, name)) return true;
      continue;
    }
    if (ts.isBinaryExpression(n) && child === n.right && LOGICAL_OPERATORS.has(n.operatorToken.kind)) return true;
    if (ts.isIterationStatement(n, false) || ts.isSwitchStatement(n) || ts.isCatchClause(n)) return true;
  }
  return false;
}

function mentions(node: ts.Node, name: string): boolean {
  if (ts.isIdentifier(node) && node.text === name) return true;
  return ts.forEachChild(node, (c) => mentions(c, name) || undefined) ?? false;
}

const LOGICAL_OPERATORS = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.AmpersandAmpersandToken,
  ts.SyntaxKind.BarBarToken,
  ts.SyntaxKind.QuestionQuestionToken,
]);

/**
 * 체인이 같은 파일 도우미의 인자로 넘어가고(`guard(service.from(..).update(..))`), 그 도우미가 받은 값에
 * `.eq("organization_id", …)` 를 붙여 돌려주면 조건 있음으로 본다.
 */
function followHelper(top: ts.Expression, index: FileIndex, facts: ChainFacts) {
  let arg: ts.Node = top;
  while (arg.parent && (ts.isAwaitExpression(arg.parent) || ts.isParenthesizedExpression(arg.parent) || ts.isAsExpression(arg.parent))) arg = arg.parent;
  const call = arg.parent;
  if (!call || !ts.isCallExpression(call) || !call.arguments.includes(arg as ts.Expression)) return;
  const callee = unwrap(call.expression);
  if (!ts.isIdentifier(callee)) return;
  const d = index.resolve(callee);
  const fn = d?.kind === "function" ? d.node : d?.kind === "var" && d.node.initializer ? unwrap(d.node.initializer) : null;
  if (!fn || !(ts.isArrowFunction(fn) || ts.isFunctionExpression(fn) || ts.isFunctionDeclaration(fn)) || !fn.body) return;
  const position = call.arguments.indexOf(arg as ts.Expression);
  const param = fn.parameters[position];
  if (!param || !ts.isIdentifier(param.name)) return;
  const paramName = param.name.text;
  let found = false;
  const scan = (n: ts.Node) => {
    if (found) return;
    if (ts.isIdentifier(n) && n.text === paramName && n.parent !== param) {
      const { calls } = walkChain(n);
      if (calls.some((c) => filterScope(c) === "strong")) found = true;
    }
    ts.forEachChild(n, scan);
  };
  scan(fn.body);
  if (found) {
    facts.scopedBy = `${callee.text}() 도우미의 .eq(organization_id)`;
    facts.weakScope = null;
  }
  // 도우미 결과에 이어 붙인 호출도 본다(`guard(q).eq(...)`).
  if (!facts.scopedBy) factsOfCalls(walkChain(call).calls, index, facts);
}

const EXEMPT_RE = /\/\/\s*org-scope:\s*([^—\-–]+?)\s*[—–-]+\s*(.+)$/;

function exemptComment(sf: ts.SourceFile, node: ts.Node): OrgScopeFinding["exempt"] {
  // 면제 이유는 4자 이상, 「부모로 확인」은 어느 읽기로 확인했는지 적게 8자 이상.
  const lines = sf.text.split("\n");
  // `.from` 이 있는 줄 · 바로 윗줄만 — 문장 전체에 걸면 한 주석이 여러 체인을 덮는다.
  const name = ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) ? node.expression.name : node;
  const fromLine = sf.getLineAndCharacterOfPosition(name.getStart()).line;
  for (const l of [fromLine, fromLine - 1]) {
    const m = lines[l]?.match(EXEMPT_RE);
    if (m) {
      const verdict = m[1].trim();
      const reason = m[2].trim();
      const minReason = verdict === "부모로 확인" ? 8 : 4;
      const invalid = !(EXEMPT_VERDICTS as readonly string[]).includes(verdict) || reason.length < minReason;
      return { verdict, reason, invalid };
    }
  }
  return null;
}

function enclosingFunctionName(node: ts.Node): string | null {
  let p: ts.Node | undefined = node.parent;
  while (p) {
    if (ts.isFunctionDeclaration(p) && p.name) return p.name.text;
    if (ts.isMethodDeclaration(p) && ts.isIdentifier(p.name)) return p.name.text;
    if ((ts.isArrowFunction(p) || ts.isFunctionExpression(p)) && ts.isVariableDeclaration(p.parent) && ts.isIdentifier(p.parent.name)) return p.parent.name.text;
    p = p.parent;
  }
  return null;
}

export function analyzeSource(file: string, text: string, tables: TableSets): OrgScopeFinding[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const index = new FileIndex(sf);
  const findings: OrgScopeFinding[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && node.arguments.length === 1) {
      const table = stringArg(node.arguments[0]);
      const tableKind = table && tables.owned.has(table) ? "owned" : table && tables.child.has(table) ? "child" : null;
      if (table && tableKind) {
        const receiver = classifyReceiver(node.expression.expression, index);
        let { client, evidence } = receiver;
        if (client === "unknown" && index.factoryImports.size === 1) {
          client = [...index.factoryImports][0];
          evidence = "file-import";
        }
        const facts: ChainFacts = { operation: "other", scopedBy: receiver.viaOrgScoped ? "orgScoped()" : null, weakScope: null };
        const { calls, top } = walkChain(node);
        factsOfCalls(calls, index, facts);
        if (!facts.scopedBy) followVariable(top, index, facts);
        if (!facts.scopedBy) followHelper(top, index, facts);
        findings.push({
          file,
          line: sf.getLineAndCharacterOfPosition(node.expression.name.getStart()).line + 1,
          table,
          tableKind,
          operation: facts.operation,
          client,
          clientEvidence: evidence,
          scoped: facts.scopedBy !== null,
          scopedBy: facts.scopedBy,
          weakScope: facts.scopedBy ? null : facts.weakScope,
          exempt: exemptComment(sf, node),
          functionName: enclosingFunctionName(node),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

export type DynamicFrom = { file: string; line: number; functionName: string | null; arg: string };

/** `.from(<문자열 아님>)` 수신자 중 데이터 표가 아닌 것 — 저장소 버킷 · 배열 · 버퍼 등. */
const NON_TABLE_FROM_RECEIVERS = new Set(["Array", "Buffer", "Set", "Map", "Object", "Promise", "Uint8Array", "storage"]);

/**
 * 표 이름이 문자열이 아닌 `.from(x)` — 검사기가 표를 알 수 없어 조건을 볼 수 없다. 가드 테스트가 파일별 수를 묶는다(늘면 실패).
 * `x.storage.from(bucket)` · `Array.from(…)` 같은 비(非)표 호출은 뺀다.
 */
export function findDynamicFrom(file: string, text: string): DynamicFrom[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out: DynamicFrom[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === "from" && node.arguments.length === 1 && stringArg(node.arguments[0]) === null) {
      const recv = unwrap(node.expression.expression);
      const recvName = ts.isIdentifier(recv) ? recv.text : ts.isPropertyAccessExpression(recv) ? recv.name.text : null;
      if (!recvName || !NON_TABLE_FROM_RECEIVERS.has(recvName)) {
        out.push({
          file,
          line: sf.getLineAndCharacterOfPosition(node.expression.name.getStart()).line + 1,
          functionName: enclosingFunctionName(node),
          arg: node.arguments[0].getText().slice(0, 60),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** 요청 사이 캐시 규칙(문서 17 §2-5): 캐시 키에 조직 id 가 있어야 한다. */
export function findCacheRuleViolations(file: string, text: string): CacheRuleViolation[] {
  if (!text.includes("unstable_cache") && !text.includes("use cache")) return [];
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const out: CacheRuleViolation[] = [];
  const orgArg = /^(organizationId|orgId)$|\.(organizationId|orgId)$|organization\.id$/;
  const lineOf = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && calleeName(node) === "unstable_cache") {
      const keys = node.arguments[1];
      const ok = keys && ts.isArrayLiteralExpression(keys) && keys.elements.some((el) => orgArg.test(el.getText()));
      if (!ok) out.push({ file, line: lineOf(node), kind: "unstable_cache", detail: "키 배열에 organizationId 가 없다" });
    }
    if (isFunctionLike(node) && node.body && ts.isBlock(node.body)) {
      const first = node.body.statements[0];
      if (first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === "use cache") {
        const ok = node.parameters.some((p) => ts.isIdentifier(p.name) && /^(organizationId|orgId)$/.test(p.name.text));
        if (!ok) out.push({ file, line: lineOf(node), kind: "use cache", detail: "캐시 함수가 organizationId 인자를 받지 않는다" });
      }
    }
    ts.forEachChild(node, visit);
  };
  // 파일 맨 위 "use cache" — 파일 전체가 캐시 범위라 함수마다 위 규칙으로 본다. 맨 위 지시문 자체도 표시.
  const top = sf.statements[0];
  if (top && ts.isExpressionStatement(top) && ts.isStringLiteral(top.expression) && top.expression.text === "use cache") {
    out.push({ file, line: lineOf(top), kind: "use cache", detail: "파일 전체 \"use cache\" — 함수마다 organizationId 인자로 나눠 쓴다" });
  }
  visit(sf);
  return out;
}

const SKIP_DIRS = new Set(["node_modules", ".next", "__tests__", "__mocks__"]);

/** 검사 대상 파일 — 테스트 · 이 검사기 자신은 뺀다. */
export function listSourceFiles(root: string, dir = "src"): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(path.join(root, rel))) {
      const r = `${rel}/${name}`;
      const st = statSync(path.join(root, r));
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(name)) walk(r);
      } else if (/\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) && !name.endsWith(".d.ts")) {
        out.push(r);
      }
    }
  };
  walk(dir);
  return out.sort();
}

export function analyzeProject(root: string, tables: TableSets): {
  findings: OrgScopeFinding[];
  cacheViolations: CacheRuleViolation[];
  dynamicFrom: DynamicFrom[];
} {
  const findings: OrgScopeFinding[] = [];
  const cacheViolations: CacheRuleViolation[] = [];
  const dynamicFrom: DynamicFrom[] = [];
  for (const file of listSourceFiles(root)) {
    if (file.startsWith("src/lib/org-scope/")) continue;
    const text = readFileSync(path.join(root, file), "utf8");
    if (text.includes(".from(")) {
      findings.push(...analyzeSource(file, text, tables));
      dynamicFrom.push(...findDynamicFrom(file, text));
    }
    cacheViolations.push(...findCacheRuleViolations(file, text));
  }
  return { findings, cacheViolations, dynamicFrom };
}
