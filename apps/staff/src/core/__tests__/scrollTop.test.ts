import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

import { screenScroll, scrollTopOwner } from '../scrollTop.ts';

const WEB = { ready: true, native: false, webSheet: false, keepsPlace: false };

test('보는 화면 — 웹 · 네이티브 · 없음', () => {
  assert.equal(screenScroll(WEB), 'web');
  assert.equal(screenScroll({ ...WEB, native: true }), 'native');
  assert.equal(screenScroll({ ...WEB, ready: false }), 'none');
  assert.equal(screenScroll({ ...WEB, ready: false, native: true }), 'none');
  // 웹 시트 뒤의 화면은 움직이지 않는다. 웹 대화 화면은 읽던 자리를 지킨다.
  assert.equal(screenScroll({ ...WEB, webSheet: true }), 'none');
  assert.equal(screenScroll({ ...WEB, keepsPlace: true }), 'none');
});

test('메뉴 · 시트가 열리면 맨 위의 것만 — 뒤의 화면은 끈다', () => {
  assert.equal(scrollTopOwner([], 'web'), 'web');
  assert.equal(scrollTopOwner([], 'native'), 'native');
  assert.equal(scrollTopOwner([], 'none'), null);
  assert.equal(scrollTopOwner(['menu'], 'web'), 'menu');
  assert.equal(scrollTopOwner(['menu', 'sheet'], 'native'), 'sheet');
});

/** 소스에 적힌 스크롤 부품마다 `scrollsToTop` 이 있는가 — 빠뜨리면 기본값이 「켜짐」이라 iOS 에서 둘이 되어 아무것도 안 올라간다. */
function missing(name: string, code: string): string[] {
  const file = ts.createSourceFile(name, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const out: string[] = [];
  const visit = (node: ts.Node) => {
    if ((ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) && /(ScrollView|FlatList|FlashList|SectionList|VirtualizedList)$/.test(node.tagName.getText(file))) {
      const set = node.attributes.properties.some((item) => ts.isJsxAttribute(item) && item.name.getText(file) === 'scrollsToTop');
      if (!set) out.push(`${name}:${file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1} <${node.tagName.getText(file)}>`);
    }
    node.forEachChild(visit);
  };
  visit(file);
  return out;
}

test('새 스크롤 목록은 scrollsToTop 을 꼭 정한다', () => {
  assert.equal(missing('a.tsx', '<Animated.ScrollView {...rest} />').length, 1);
  assert.equal(missing('a.tsx', '<FlashList<Row> data={x}>{y}</FlashList>').length, 1);
  assert.deepEqual(missing('a.tsx', '<ScrollView scrollsToTop={false} />'), []);

  const src = join(import.meta.dirname, '../..');
  const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.tsx'));
  assert.ok(files.length > 30);
  assert.deepEqual(files.flatMap((name) => missing(name, readFileSync(join(src, name), 'utf8'))), []);
});
