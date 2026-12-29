// Android 테두리(modules/foldy-web-guard)를 빠뜨리지 않게 — 웹 화면을 여는 길은 하나이고, 테두리가 이어받는 라이브러리 판은 고정이다.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const root = new URL('../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), 'utf8');

test('react-native-webview 를 바로 쓰는 곳은 AppWebView 하나다', () => {
  const files = (readdirSync(new URL('src', root), { recursive: true }) as string[]).filter((name) => /\.tsx?$/.test(name) && !name.includes('__tests__'));
  assert.deepEqual(files.filter((name) => /from 'react-native-webview'/.test(read(`src/${name}`))), ['web/AppWebView.ts']);
});

test('라이브러리 판을 올리면 테두리가 기대는 자리를 다시 본다(README 「권한」)', () => {
  assert.equal(JSON.parse(read('package.json')).dependencies['react-native-webview'], '14.0.1');
  const library = 'node_modules/react-native-webview/android/src';
  const client = read(`${library}/main/java/com/reactnativecommunity/webview/RNCWebViewClient.java`);
  assert.match(client, /public boolean shouldOverrideUrlLoading\(WebView view, WebResourceRequest request\)/);
  assert.match(client, /public void onPageStarted\(/);
  assert.match(read(`${library}/main/java/com/reactnativecommunity/webview/RNCWebChromeClient.java`), /public void onPermissionRequest\(/);
  // web client 는 뷰를 만들 때 한 번만 끼운다 — 나중에 다시 끼우면 테두리가 벗겨진다.
  const manager = read(`${library}/newarch/com/reactnativecommunity/webview/RNCWebViewManager.java`);
  assert.equal(manager.split('setWebViewClient(').length - 1, 1);
  assert.match(manager, /void addEventEmitters\([^{]*\{[^}]*setWebViewClient\(/);
});

test('정식 Android 앱에 지키는 모듈이 없으면 빈 화면이 아니라 바로 멈춘다', () => {
  // `requireNativeView` 는 모듈이 없어도 던지지 않는다.
  assert.match(read('src/native/webGuard.ts'), /\n  requireNativeModule\('FoldyWebGuard'\);\n  return requireNativeView/);
});

test('바깥에서 뒤로 되돌리지 못했으면 우리 /mobile 을 연다 — 뒤로 가기를 되풀이하지 않는다', () => {
  const guard = read('modules/foldy-web-guard/android/src/main/java/expo/modules/foldywebguard/FoldyWebGuardModule.kt');
  // 짧은 사이 또 바깥이면(되풀이) 뒤로 가지 않는다.
  assert.match(guard, /canGoBack\(\) && now - wentBackAt > BACK_WAIT_MS/);
  // 뒤로 가기가 취소되면(보낸 폼을 다시 보내야 하는 화면) 신호가 오지 않는다 — 잠시 뒤 아직 바깥인지 본다.
  assert.match(guard, /postDelayed\(\{[^}]*mayOpen\([^}]*loadUrl\(home\)/);
});
