import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { asStoreApp, storeBuildFromEnv, withBrandAccent, withStoreXcodeEnv, withUploadSigning } from '../../../app.config.ts';

const dev = JSON.parse(readFileSync(new URL('../../../app.json', import.meta.url), 'utf8')).expo;
const ENV = {
  FOLDY_APP_VARIANT: 'store',
  FOLDY_BUILD_NUMBER: '7',
  EXPO_PUBLIC_FOLDY_SERVER_URL: 'https://app.example.com',
  EXPO_PUBLIC_SUPABASE_URL: 'https://db.example.com',
  EXPO_PUBLIC_SUPABASE_KEY: 'public-key',
  EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: '123456789012-abc.apps.googleusercontent.com',
  EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID: '123456789012-xyz.apps.googleusercontent.com',
};

test('아무 말이 없으면 개발용 — 정식 앱 id 는 켰을 때만', () => {
  assert.equal(storeBuildFromEnv({}), null);
  assert.equal(storeBuildFromEnv({ FOLDY_APP_VARIANT: 'dev' }), null);
  assert.throws(() => storeBuildFromEnv({ ...ENV, FOLDY_APP_VARIANT: 'stroe' }), /store 또는 dev/);
  assert.notEqual(dev.ios.bundleIdentifier, 'app.foldy.staff');
  assert.notEqual(dev.android.package, 'app.foldy.staff');
});

test('정식 앱 — id · 이름 · 빌드 번호를 바꾸고 권한 문구 · 언어는 그대로', () => {
  const build = storeBuildFromEnv(ENV);
  assert.deepEqual(build, { buildNumber: 7 });
  const app = asStoreApp(dev, build!);
  assert.equal(app.name, 'Foldy');
  assert.equal(app.ios?.bundleIdentifier, 'app.foldy.staff');
  assert.equal(app.ios?.buildNumber, '7');
  assert.equal(app.android?.package, 'app.foldy.staff');
  assert.equal(app.android?.versionCode, 7);
  assert.ok(app.android?.blockedPermissions?.includes('android.permission.SYSTEM_ALERT_WINDOW'));
  assert.deepEqual(app.ios?.infoPlist, dev.ios.infoPlist);
  assert.deepEqual(app.android?.permissions, dev.android.permissions);
  assert.deepEqual(app.locales, dev.locales);
  assert.ok(!JSON.stringify(app).includes('pilot'));
});

test('정식 빌드는 값이 빠지거나 틀리면 멈추고, 값은 오류에 적지 않는다', () => {
  for (const name of Object.keys(ENV).filter((key) => key !== 'FOLDY_APP_VARIANT')) {
    assert.throws(() => storeBuildFromEnv({ ...ENV, [name]: undefined }), new RegExp(name), name);
  }
  for (const url of ['http://app.example.com', 'http://localhost:3107', 'https://app.example.com/mobile']) {
    assert.throws(() => storeBuildFromEnv({ ...ENV, EXPO_PUBLIC_FOLDY_SERVER_URL: url }), (error: Error) => error.message.includes('SERVER_URL') && !error.message.includes(url));
  }
  for (const number of ['0', '-1', '1.5', '2100000001', 'abc']) assert.throws(() => storeBuildFromEnv({ ...ENV, FOLDY_BUILD_NUMBER: number }), /BUILD_NUMBER/);
});

const GRADLE = `android {
    signingConfigs {
        debug { storeFile file('debug.keystore') }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            signingConfig signingConfigs.debug
        }
    }
}`;

test('정식 Android 는 개발 키로 서명하지 않는다 — debug 는 그대로, 두 번 돌려도 한 번만', () => {
  const out = withUploadSigning(GRADLE);
  const release = out.slice(out.indexOf('release {'));
  assert.match(release, /signingConfig signingConfigs\.upload/);
  assert.doesNotMatch(release, /signingConfigs\.debug/);
  assert.match(out.slice(out.indexOf('buildTypes {'), out.indexOf('release {')), /signingConfigs\.debug/);
  assert.equal(withUploadSigning(out), out);
  assert.throws(() => withUploadSigning('android {}'), /모양이 바뀌어/);
});

test('빌드할 때 값이 빠지지 않게 — Android 는 멈추고, iOS 는 prebuild 때의 값을 적어 둔다', () => {
  assert.match(withUploadSigning(GRADLE), /System\.getenv\('FOLDY_APP_VARIANT'\) != 'store'/);
  const env = { ...ENV, EXPO_PUBLIC_SUPABASE_KEY: "a'b", HOME: '/secret', SUPABASE_SERVICE_ROLE_KEY: 'secret' };
  const once = withStoreXcodeEnv('export NODE_BINARY=node\n', env);
  assert.match(once, /^export NODE_BINARY=node$/m);
  assert.match(once, /^export FOLDY_APP_VARIANT='store'$/m);
  assert.ok(once.includes(`export EXPO_PUBLIC_SUPABASE_KEY='a'\\''b'`));
  assert.ok(!once.includes('secret'));
  assert.equal(withStoreXcodeEnv(once, env), once);
});

test('개인정보 신고 — 예전 앱의 신고 항목이 빠지지 않는다', () => {
  const old = readFileSync(new URL('../../../../../ios/App/App/PrivacyInfo.xcprivacy', import.meta.url), 'utf8');
  const names = [...old.matchAll(/<string>(NSPrivacyCollectedDataType(?!Purpose)[A-Za-z]+)<\/string>/g)].map((match) => match[1]);
  const mine = dev.ios.privacyManifests.NSPrivacyCollectedDataTypes.map((row: { NSPrivacyCollectedDataType: string }) => row.NSPrivacyCollectedDataType);
  assert.ok(names.length > 5);
  for (const name of names) assert.ok(mine.includes(name), name);
});

test('앱 아이콘은 Foldy 로고 — Expo 기본 그림이 스토어에 올라가지 않게', () => {
  const icon = readFileSync(new URL('../../../assets/icon.png', import.meta.url));
  assert.ok(icon.equals(readFileSync(new URL('../../../../../store-assets/icon-1024.png', import.meta.url))));
});

test('위치 문구 — 「항상」 키는 앱스토어 올리기 검사용이고 내용은 「사용 중」과 같다', () => {
  for (const lang of ['ko', 'ja', 'en']) {
    const copy = JSON.parse(readFileSync(new URL(`../../../locales/${lang}.json`, import.meta.url), 'utf8'));
    // iOS 문구는 `ios` 아래에만 — 밖에 두면 Android 글에도 들어가 정식 빌드의 lint 가 멈춘다.
    assert.deepEqual(Object.keys(copy), ['ios']);
    assert.ok(copy.ios.NSLocationWhenInUseUsageDescription);
    assert.equal(copy.ios.NSLocationAlwaysAndWhenInUseUsageDescription, copy.ios.NSLocationWhenInUseUsageDescription);
  }
});

test('Android 강조 색 — 앱 테마에만, 두 번 돌려도 한 줄. 색은 브랜드 보라 하나', () => {
  const styles = () => ({
    resources: {
      style: [
        { $: { name: 'AppTheme' }, item: [{ $: { name: 'colorPrimary' }, _: '@color/colorPrimary' }] },
        { $: { name: 'Theme.App.SplashScreen' }, item: [] },
      ],
    },
  });
  const [app, splash] = withBrandAccent(withBrandAccent(styles())).resources.style;
  assert.deepEqual(app.item.map((item) => `${item.$.name}=${item._}`), ['colorPrimary=@color/colorPrimary', 'colorAccent=@color/colorPrimary']);
  assert.deepEqual(splash.item, []);
  assert.throws(() => withBrandAccent({ resources: {} }), /styles.xml/);
  assert.equal(dev.primaryColor.toLowerCase(), readFileSync(new URL('../../ui/tokens.ts', import.meta.url), 'utf8').match(/ primary: '(#[0-9a-fA-F]{6})'/)?.[1].toLowerCase());
});

test('마이크 — 직원 호출 통화에만 쓴다. 문구는 세 언어, iOS 본문과 사진 고르기 플러그인의 글이 같다', () => {
  const say = dev.ios.infoPlist.NSMicrophoneUsageDescription;
  const picker = dev.plugins.find((plugin: unknown) => Array.isArray(plugin) && plugin[0] === 'expo-image-picker')[1];
  assert.equal(picker.microphonePermission, say);
  for (const lang of ['ko', 'ja', 'en']) {
    const copy = JSON.parse(readFileSync(new URL(`../../../locales/${lang}.json`, import.meta.url), 'utf8')).ios;
    assert.ok(copy.NSMicrophoneUsageDescription, lang);
    if (lang === 'en') assert.equal(copy.NSMicrophoneUsageDescription, say);
  }
  for (const name of ['RECORD_AUDIO', 'MODIFY_AUDIO_SETTINGS']) assert.ok(dev.android.permissions.includes(`android.permission.${name}`), name);
});
