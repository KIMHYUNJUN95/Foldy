import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import test from 'node:test';

import ts from 'typescript';

/**
 * 최상위 worklet 함수는 만들어질 때 바깥 값을 잡아 둔다(babel 이 `const` 로 바꾼다) — 같은 파일에서 **뒤에** 정의된
 * 최상위 이름을 쓰면 실행 때 `undefined` 다(2027-01-02 로고 화면 Render Error). 또 worklet 이 같은 파일의 worklet 아닌
 * 최상위 함수를 부르면 UI 스레드에서 죽는다. 타입 검사 · lint 는 둘 다 못 잡아서 여기서 막는다.
 */
const SRC = join(import.meta.dirname, '..', '..');

function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : files(path);
    return /\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts') ? [path] : [];
  });
}

type Fn = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;
type Top = { name: string; pos: number; fn: Fn | null; worklet: boolean };

function isWorklet(fn: Fn): boolean {
  const first = fn.body && ts.isBlock(fn.body) ? fn.body.statements[0] : undefined;
  return !!first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression) && first.expression.text === 'worklet';
}

function tops(source: ts.SourceFile): Top[] {
  const out: Top[] = [];
  for (const statement of source.statements) {
    if (ts.isFunctionDeclaration(statement) && statement.name) {
      out.push({ name: statement.name.text, pos: statement.getStart(source), fn: statement, worklet: isWorklet(statement) });
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name)) continue;
        const init = declaration.initializer;
        const fn = init && (ts.isArrowFunction(init) || ts.isFunctionExpression(init)) ? init : null;
        out.push({ name: declaration.name.text, pos: statement.getStart(source), fn, worklet: !!fn && isWorklet(fn) });
      }
    } else if ((ts.isClassDeclaration(statement) || ts.isEnumDeclaration(statement)) && statement.name) {
      out.push({ name: statement.name.text, pos: statement.getStart(source), fn: null, worklet: false });
    }
  }
  return out;
}

/** 함수 안에서 쓰는 바깥 이름과, 그중 부르는 이름. 안에서 만든 이름(인자 · 변수 · 안쪽 함수)은 뺀다. */
function uses(fn: Fn): { read: Set<string>; called: Set<string> } {
  const local = new Set<string>();
  const read = new Set<string>();
  const called = new Set<string>();
  const bind = (name: ts.BindingName) => {
    if (ts.isIdentifier(name)) local.add(name.text);
    else name.elements.forEach((element) => !ts.isOmittedExpression(element) && bind(element.name));
  };
  const visit = (node: ts.Node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isParameter(node) || ts.isVariableDeclaration(node)) bind(node.name);
    if (ts.isFunctionDeclaration(node) && node.name && node !== fn) local.add(node.name.text);
    if (ts.isIdentifier(node)) {
      const parent = node.parent;
      const label =
        (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
        (ts.isPropertyAssignment(parent) && parent.name === node) ||
        (ts.isBindingElement(parent) && parent.propertyName === node) ||
        ((ts.isParameter(parent) || ts.isVariableDeclaration(parent) || ts.isFunctionDeclaration(parent) || ts.isBindingElement(parent)) && parent.name === node);
      if (!label) {
        read.add(node.text);
        if (ts.isCallExpression(parent) && parent.expression === node) called.add(node.text);
      }
    }
    ts.forEachChild(node, visit);
  };
  fn.parameters.forEach(visit);
  if (fn.body) visit(fn.body);
  for (const name of local) {
    read.delete(name);
    called.delete(name);
  }
  return { read, called };
}

export function workletProblems(path: string, text: string): string[] {
  const source = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const all = tops(source);
  const byName = new Map(all.map((top) => [top.name, top]));
  const problems: string[] = [];
  for (const top of all) {
    if (!top.worklet || !top.fn) continue;
    const { read, called } = uses(top.fn);
    for (const name of read) {
      const other = byName.get(name);
      if (other && other !== top && other.pos > top.pos) problems.push(`${path}: worklet ${top.name} 이 뒤에 정의된 ${name} 을 쓴다`);
    }
    for (const name of called) {
      const other = byName.get(name);
      if (other && other.fn && !other.worklet) problems.push(`${path}: worklet ${top.name} 이 worklet 아닌 ${name} 을 부른다`);
    }
  }
  return problems;
}

test('판정기 — 뒤에 정의된 이름 · worklet 아닌 함수를 잡고, 앞에 있는 것 · 안에서 만든 이름은 지나간다', () => {
  const bad = `export function a(x: number) { 'worklet'; return b(K, x); }\nexport const K = [1];\nexport function b(k: number[], x: number) { 'worklet'; return k[0] + x; }`;
  assert.equal(workletProblems('bad.ts', bad).length, 2);
  const plain = `function helper(x: number) { return x; }\nexport function a(x: number) { 'worklet'; return helper(x); }`;
  assert.deepEqual(workletProblems('plain.ts', plain), ['plain.ts: worklet a 이 worklet 아닌 helper 을 부른다']);
  const good = `const K = 2;\nfunction b(x: number) { 'worklet'; return x * K; }\nexport function a(later: number) { 'worklet'; const K2 = b(later); return { later: K2 }; }\nexport const later = 1;`;
  assert.deepEqual(workletProblems('good.ts', good), []);
});

test('src 의 최상위 worklet 은 같은 파일에서 앞에 정의된 것만 쓰고, worklet 아닌 함수를 부르지 않는다', () => {
  const problems = files(SRC).flatMap((path) => workletProblems(relative(SRC, path), readFileSync(path, 'utf8')));
  assert.deepEqual(problems, []);
});
