// 화면 구조 — 소스 글자로 본다(react-native 를 부르지 않는다). 사진 주소가 새지 않는 것 · 바깥 링크의 길 · 웹으로 이어지는 길 · 시뮬레이터 확인용 이름.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

import { servedRoutes } from '../../core/nativeRoutes.ts';
import { REQUESTS_SCREEN_ID } from '../../core/requests.ts';
import { NATIVE_SCREENS } from '../../shell/nativeScreens.ts';

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const screen = read('ui/RequestsScreen.tsx');
const list = read('ui/ListPane.tsx');
const detail = read('ui/Detail.tsx');
const photos = read('ui/Photos.tsx');
const sheet = read('ui/FilterSheet.tsx');
const views = [screen, list, detail, photos, sheet];
const all = [...views, read('store.ts'), read('parse.ts'), read('view.ts'), read('stack.ts'), read('look.ts')];
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

test('요청 폴더의 모든 파일을 본다', () => {
  const files = [...readdirSync(new URL('..', import.meta.url)), ...readdirSync(new URL('../ui', import.meta.url))].filter((name) => /\.tsx?$/.test(name));
  assert.deepEqual(files.sort(), ['Detail.tsx', 'FilterSheet.tsx', 'ListPane.tsx', 'Photos.tsx', 'RequestsScreen.tsx', 'look.ts', 'parse.ts', 'stack.ts', 'store.ts', 'view.ts', 'webDelete.ts']);
});

test('사진 주소 · 요청 내용은 기기에 저장하지 않고 로그에 남기지 않는다', () => {
  for (const source of all) {
    assert.doesNotMatch(source, /AsyncStorage|SecureStore|expo-secure-store|expo-file-system|tokenStore|localStorage|Clipboard/);
    assert.doesNotMatch(source, /console\.|Sentry|logger/);
  }
});

test('바깥 링크는 openOutside 로만 연다', () => {
  for (const source of all) assert.doesNotMatch(source, /Linking|WebBrowser|expo-linking/);
  assert.match(screen, /useOpenOutside\(\)/);
  assert.match(screen, /openOutside\(url, 'web'\)/);
});

test('안 보이면 읽기를 멈추고, 회사 · 사람이 바뀌면 화면을 통째로 다시 만든다', () => {
  assert.match(screen, /store\.shown\(visible\)/);
  assert.match(screen, /store\.shown\(false\)/);
  assert.match(screen, /key=\{`\$\{me\.organization\.id\}:\$\{me\.user\.id\}`\}/);
  assert.match(screen, /wantRequests\(wanted\)/);
  assert.match(screen, /\(\) => \(\) => wantRequests\(false\)/);
});

test('상세에서는 유라가 숨고 목록에서는 보인다', () => {
  assert.match(screen, /onYuraRoom\(detailOpen \? null : 0\)/);
  assert.match(screen, /\+ yuraSpare/);
});

test('처리 · 삭제 · 새로 쓰기 · 내역 · 달력 · 리넨은 웹 화면으로 이어진다', () => {
  assert.match(detail, /onOpenHref\(requestWebHref\(/);
  assert.match(detail, /can\.handle/);
  assert.match(detail, /can\.delete/);
  for (const name of ['REQUEST_NEW_LOST_HREF', 'REQUEST_NEW_MAINTENANCE_HREF', 'REQUEST_NEW_ORDER_HREF', 'REQUEST_LOST_RETURNED_HREF', 'REQUEST_LOST_DISPOSED_HREF', 'REQUEST_DELIVERY_CALENDAR_HREF'])
    assert.match(list, new RegExp(`onOpenHref\\(${name}\\)`), name);
  assert.match(screen, /LINEN_TAB_ID/);
  // 권한이 없어도 웹 상세로 가는 길이 하나 있다(따라가기 · 손님 메시지 링크는 웹 상세에만 있다).
  assert.match(detail, /const web = ref \? \(\s*<Press testID="requests-detail-web" onPress=\{\(\) => onOpenHref\(requestWebHref\(ref\)\)\}/);
  // 삭제는 알림창으로 알린 뒤 웹 목록으로 — 창은 공용 확인 창 하나로만 띄운다.
  const webDelete = read('webDelete.ts');
  assert.match(webDelete, /useConfirm\(/);
  assert.match(webDelete, /if \(yes\) onOpenHref\(requestDeleteHref\(kind\)\)/);
  assert.match(webDelete, /\?type=\$\{WEB_TYPE\[kind\]\}&app=web/);
  assert.match(list, /row\.canDelete/);
  assert.match(list, /useWebDelete\(/);
  assert.match(detail, /useWebDelete\(/);
  for (const source of [...views, webDelete]) assert.doesNotMatch(code(source), /Alert\./);
  // 어두운 사진 보기에서는 상태 줄 글자를 밝게.
  assert.match(photos, /<StatusBar style="light" \/>/);
  // 네이티브에는 쓰기 호출이 없다.
  for (const source of views) assert.doesNotMatch(source, /deps\.call|fetch\(/);
});

test('구역마다 못 읽음을 따로 그리고 「없음」과 섞지 않는다', () => {
  for (const id of ['requests-denied', 'requests-failed', 'requests-loading', 'requests-not-fresh', 'requests-truncated', 'requests-empty', 'requests-${kind}-error']) assert.ok(list.includes(id), id);
  assert.match(list, /view\.groups\.length === 0 && view\.failed\.length === 0/);
  for (const id of ['requests-detail-missing', 'requests-detail-denied', 'requests-detail-failed', 'requests-detail-loading', 'requests-detail-not-fresh']) assert.ok(detail.includes(id), id);
});

test('시뮬레이터에서 찾을 이름이 있다', () => {
  for (const id of ['requests-screen', 'requests-tab-${tab}', 'requests-scope-${scope}', 'requests-filter-open', 'requests-row', 'requests-new-lost', 'requests-new-maintenance', 'requests-new-order', 'requests-linen', 'requests-delivery-calendar', 'requests-lost-returned', 'requests-lost-disposed', 'requests-row-delete'])
    assert.ok(list.includes(id), id);
  for (const id of ['requests-detail', 'requests-detail-handle', 'requests-detail-delete', 'requests-detail-web']) assert.ok(detail.includes(id), id);
  for (const id of ['requests-filter', 'requests-filter-apply', 'requests-filter-clear']) assert.ok(sheet.includes(id), id);
  for (const id of ['requests-photo-viewer', 'requests-photo-close']) assert.ok(photos.includes(id), id);
});

test('도쿄 · 박아 둔 문구가 없다', () => {
  for (const source of views) {
    assert.doesNotMatch(source, /Asia\/Tokyo|new Date\(/);
    // 보이는 글은 모두 문구 묶음 · 서버 값에서 온다.
    assert.doesNotMatch(code(source), /[가-힣ぁ-んァ-ヶ一-龥]/);
  }
});

test('세로 구분선 · 왼쪽 강조 막대 · 카드 테두리가 없다', () => {
  for (const source of views) assert.doesNotMatch(code(source), /borderLeftWidth|borderRightWidth|borderLeftColor/);
});

test('스위치가 켜진 사람에게만 등록된다', () => {
  assert.ok(servedRoutes(NATIVE_SCREENS, ['requests']).some((route) => route.id === REQUESTS_SCREEN_ID));
  assert.ok(!servedRoutes(NATIVE_SCREENS, []).some((route) => route.id === REQUESTS_SCREEN_ID));
});
