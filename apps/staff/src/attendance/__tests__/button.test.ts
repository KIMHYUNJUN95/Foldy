import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import ts from 'typescript';

import * as icons from '../icons.ts';
import * as look from '../look.ts';

// 화면 부품을 실제로 펼쳐 본다 — 색 표만 견주면 아이콘에 다른 색을 넘겨도 모른다.
type Node = { type: string; props: Record<string, unknown> };
const nodes: Node[] = [];
const draw = (type: unknown, props: Record<string, unknown>): unknown => {
  if (typeof type === 'function') return (type as (props: unknown) => unknown)(props);
  nodes.push({ type: String(type), props });
  return null;
};
const NATIVE: Record<string, unknown> = {
  react: {},
  'react/jsx-runtime': { jsx: draw, jsxs: draw, Fragment: 'Fragment' },
  'react-native': { StyleSheet: { create: (styles: unknown) => styles }, View: 'View' },
  'react-native-svg': { __esModule: true, default: 'Svg', Circle: 'Circle', Path: 'Path', Rect: 'Rect' },
  '../../ui/AppText': { AppText: 'AppText' },
  '../../ui/Press': { Press: 'Press' },
  '../icons': icons,
  '../look': look,
};
const ui = (name: string) => readFileSync(new URL(`../ui/${name}`, import.meta.url), 'utf8');
const code = ts.transpileModule(ui('parts.tsx'), { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
const parts: { ActionButton?: (props: object) => unknown } = {};
new Function('exports', 'require', code)(parts, (name: string) => NATIVE[name] ?? assert.fail(`모르는 모듈 ${name}`));

const inkOf = (kind: string, icon: string) => {
  nodes.length = 0;
  parts.ActionButton?.({ kind, icon, label: 'x', onPress: () => undefined });
  const shapes = nodes.filter(({ type }) => ['Path', 'Rect', 'Circle'].includes(type));
  const text = nodes.find(({ type }) => type === 'AppText');
  assert.ok(shapes.length > 0 && text);
  return { icon: [...new Set(shapes.map(({ props }) => props.stroke ?? props.fill))], text: (text.props.style as { color?: string }[])[1].color };
};

test('단추의 아이콘은 글자와 같은 색이다 — 보라 단추는 흰색', () => {
  for (const icon of ['play', 'logout', 'qr']) assert.deepEqual(inkOf('main', icon), { icon: ['#ffffff'], text: '#ffffff' }, icon);
  for (const kind of ['soft', 'off', 'locked']) {
    const ink = inkOf(kind, 'coffee');
    assert.deepEqual(ink.icon, [ink.text], kind);
  }
});

test('「휴게 종료」는 보라 단추로 그린다', () => {
  assert.match(ui('Panels.tsx'), /<ActionButton kind="main" icon="play" label=\{t\.endBreak\}/);
});

test('못 했다는 글은 iOS 에서도 읽힌다 — 모두 공용 Notice 로 감싼다', () => {
  const sources = [...readdirSync(new URL('../ui/', import.meta.url)).filter((name) => name.endsWith('.tsx')).map(ui), readFileSync(new URL('../AttendanceScreen.tsx', import.meta.url), 'utf8')];
  for (const source of sources) assert.doesNotMatch(source, /accessibilityLiveRegion|accessibilityRole="alert"/);
  assert.match(sources.join('\n'), /<Notice text=\{t\.loadError\}[\s\S]*<Notice text=\{t\.actionNetworkError\}[\s\S]*<Notice text=\{problem/);
});
