// app.json 이 기준이고, 여기서는 Google 로그인에 필요한 것만 얹는다(값은 빌드 환경변수 — 코드에 박지 않는다).
//
// - 항상: iOS Podfile 에 Google 로그인 라이브러리가 끌어오는 pod 세 개의 `modular_headers` 줄을 넣는다.
//   라이브러리는 값이 없어도 자동으로 링크되는데, 이 줄이 없으면 `pod install` 이 멈춘다
//   (「AppCheckCore depends upon GoogleUtilities and RecaptchaInterop, which do not define modules」).
// - EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID · EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID 가 둘 다 맞는 모양일 때만:
//   iOS 에 뒤집은 클라이언트 id 를 URL scheme 으로 넣는다(Google 로그인 화면에서 앱으로 돌아오는 길).
//   하나라도 없으면 scheme 은 넣지 않고, 앱은 Google 단추를 그리지 않는다.
//
// - FOLDY_APP_VARIANT=store 일 때만: 스토어에 올리는 정식 앱(`app.foldy.staff` · 「Foldy」)으로 바꾼다. 없으면 개발용(app.json 그대로)이라
//   한 휴대폰에 둘 다 깔 수 있다. 정식 빌드는 필요한 값이 하나라도 없으면 멈춘다 — 설정 오류 화면만 뜨는 앱이 올라가지 않게.
//
// - 항상: Android 의 강조 색(확인 창 단추 · 메뉴의 체크 · 커서)을 app.json 의 `primaryColor` 로 맞춘다.
//
// - 항상: Android 에 심는 글꼴을 압축하지 않게 한다(글꼴 자체는 app.json 의 expo-font).
//
// 네이티브 설정이므로 값을 바꾸면 `npx expo prebuild` 부터 다시 한다(JS 만 다시 묶어서는 안 된다).
//
// 이 파일은 Expo 가 혼자 읽는다(다른 .ts 를 가져올 수 없다) — id 모양 규칙은 src/core/google.ts 와 같아야 하고,
// 둘이 어긋나면 src/core/__tests__/google.test.ts 가 실패한다.
import type { ConfigContext, ExpoConfig } from 'expo/config';

const CLIENT_ID_RE = /^([0-9]+-[a-z0-9]+)\.apps\.googleusercontent\.com$/;

/** 두 값이 모두 맞는 모양일 때만 iOS URL scheme(뒤집은 iOS 클라이언트 id). */
export function googleIosUrlSchemeFromEnv(env: Record<string, string | undefined>): string | null {
  const web = CLIENT_ID_RE.exec((env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID ?? '').trim());
  const ios = CLIENT_ID_RE.exec((env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '').trim());
  return web && ios ? `com.googleusercontent.apps.${ios[1]}` : null;
}

// 라이브러리의 설정 플러그인과 같은 꼬리표 · 같은 내용 — 둘이 함께 돌아도 한 번만 들어간다.
const PODFILE_TAG = 'react-native-nitro-google-signin-google-pods';
const PODFILE_PODS = [
  "  pod 'AppCheckCore', :modular_headers => true",
  "  pod 'GoogleUtilities', :modular_headers => true",
  "  pod 'RecaptchaInterop', :modular_headers => true",
].join('\n');

/** 시험에서 이 파일을 읽을 때 Expo 도구를 싣지 않도록, 쓰는 순간에만 불러온다. */
function withGooglePods(config: ExpoConfig): ExpoConfig {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { withPodfile } = require('expo/config-plugins') as typeof import('expo/config-plugins');
  const { mergeContents } = require('@expo/config-plugins/build/utils/generateCode') as {
    mergeContents: (input: { tag: string; src: string; newSrc: string; anchor: RegExp; offset: number; comment: string }) => { contents: string };
  };
  /* eslint-enable @typescript-eslint/no-require-imports */
  return withPodfile(config, (mod) => {
    mod.modResults.contents = mergeContents({
      tag: PODFILE_TAG,
      src: mod.modResults.contents,
      newSrc: PODFILE_PODS,
      anchor: /use_native_modules/,
      offset: 0,
      comment: '#',
    }).contents;
    return mod;
  });
}

const UNCOMPRESSED_FONTS = "noCompress.add('ttf')";

/**
 * Android 는 글꼴을 압축해 담는데, 그러면 굵기마다 파일 전체를 메모리에 풀어 올린다(글꼴 2개 × 굵기 4개).
 * 압축하지 않으면 파일을 그대로 읽는다. 내려받는 크기는 스토어가 따로 압축하므로 같다.
 */
export function withUncompressedFonts(gradle: string): string {
  if (gradle.includes(UNCOMPRESSED_FONTS)) return gradle;
  const anchor = 'androidResources {';
  if (!gradle.includes(anchor)) throw new Error('build.gradle 모양이 바뀌어 글꼴 설정을 넣을 수 없다');
  return gradle.replace(anchor, `${anchor}\n        ${UNCOMPRESSED_FONTS}`);
}

function withFontPackaging(config: ExpoConfig): ExpoConfig {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { withAppBuildGradle } = require('expo/config-plugins') as typeof import('expo/config-plugins');
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = withUncompressedFonts(mod.modResults.contents);
    return mod;
  });
}

type StylesXml = { resources: { style?: { $: { name: string }; item: { _: string; $: { name: string } }[] }[] } };

/**
 * 강조 색을 정하지 않으면 Android 는 확인 창 단추를 시스템 청록색으로 그린다. 값은 Expo 가 `primaryColor` 로 만드는 `colorPrimary` 하나를 같이 쓴다.
 */
export function withBrandAccent<T extends StylesXml>(styles: T): T {
  const theme = styles.resources.style?.find((style) => style.$.name === 'AppTheme');
  if (!theme) throw new Error('styles.xml 모양이 바뀌어 강조 색을 넣을 수 없다');
  theme.item = [...(theme.item ?? []).filter((item) => item.$.name !== 'colorAccent'), { $: { name: 'colorAccent' }, _: '@color/colorPrimary' }];
  return styles;
}

function withAccentColor(config: ExpoConfig): ExpoConfig {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { withAndroidStyles } = require('expo/config-plugins') as typeof import('expo/config-plugins');
  return withAndroidStyles(config, (mod) => {
    withBrandAccent(mod.modResults as unknown as StylesXml);
    return mod;
  });
}

/** 정식 앱 id — 스토어에 등록한 뒤에는 바꿀 수 없다(2026-12-24 확정, docs/planning/23 §10-11). */
const STORE_ID = 'app.foldy.staff';

type StoreBuild = { buildNumber: number };

/** 정식 빌드면 빌드 번호를, 개발용이면 null 을. 빠지거나 틀린 값은 이름만 알리고 멈춘다(값은 적지 않는다). */
export function storeBuildFromEnv(env: Record<string, string | undefined>): StoreBuild | null {
  const variant = (env.FOLDY_APP_VARIANT ?? '').trim();
  if (!variant || variant === 'dev') return null;
  if (variant !== 'store') throw new Error('FOLDY_APP_VARIANT 는 store 또는 dev 만 된다');
  const value = (name: string) => (env[name] ?? '').trim();
  const bad = ['EXPO_PUBLIC_FOLDY_SERVER_URL', 'EXPO_PUBLIC_SUPABASE_URL'].filter((name) => !/^https:\/\/[^/\s]+\/?$/.test(value(name)));
  if (!value('EXPO_PUBLIC_SUPABASE_KEY')) bad.push('EXPO_PUBLIC_SUPABASE_KEY');
  if (!googleIosUrlSchemeFromEnv(env)) bad.push('EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
  const buildNumber = value('FOLDY_BUILD_NUMBER');
  // Android versionCode 의 상한은 2100000000.
  if (!/^[1-9][0-9]{0,8}$/.test(buildNumber)) bad.push('FOLDY_BUILD_NUMBER');
  if (bad.length) throw new Error(`정식 빌드에 필요한 값이 없거나 틀렸다: ${bad.join(', ')}`);
  return { buildNumber: Number(buildNumber) };
}

/** 정식 앱으로 바꿀 것만 얹는다. 권한 문구 · 언어는 app.json 과 같다. */
export function asStoreApp(config: ExpoConfig, build: StoreBuild): ExpoConfig {
  return {
    ...config,
    name: 'Foldy',
    slug: 'foldy-staff',
    scheme: 'foldy-staff',
    version: '1.0.0',
    // 개발 도구가 자동으로 넣는 주소(exp+…)는 정식 앱에 필요 없다.
    plugins: [...(config.plugins ?? []), ['expo-dev-client', { addGeneratedScheme: false }]],
    ios: { ...config.ios, bundleIdentifier: STORE_ID, buildNumber: String(build.buildNumber) },
    android: {
      ...config.android,
      package: STORE_ID,
      versionCode: build.buildNumber,
      // React Native 틀이 넣는 개발 메뉴용 권한 — 정식 앱에는 필요 없다.
      blockedPermissions: [...(config.android?.blockedPermissions ?? []), 'android.permission.SYSTEM_ALERT_WINDOW'],
    },
  };
}

const SIGNING_ANCHOR = 'signingConfig signingConfigs.debug';

/**
 * 정식 Android 빌드의 서명 — Expo 틀은 release 도 누구나 가진 개발 키로 서명한다. 올리기 키로 바꾸고, 키 값이 없으면 빌드를 멈춘다.
 * 키 파일 자리와 비밀번호는 저장소 밖 `~/.gradle/gradle.properties` 의 FOLDY_UPLOAD_* 에서 읽는다.
 */
export function withUploadSigning(gradle: string): string {
  if (gradle.includes('FOLDY_UPLOAD_STORE_FILE')) return gradle;
  const release = gradle.indexOf('release {', gradle.indexOf('buildTypes {'));
  const at = release < 0 ? -1 : gradle.indexOf(SIGNING_ANCHOR, release);
  const configs = gradle.indexOf('signingConfigs {');
  if (at < 0 || configs < 0) throw new Error('build.gradle 모양이 바뀌어 정식 서명을 넣을 수 없다');
  const signed = `${gradle.slice(0, at)}signingConfig signingConfigs.upload${gradle.slice(at + SIGNING_ANCHOR.length)}`;
  const inside = configs + 'signingConfigs {'.length;
  return `${signed.slice(0, inside)}
        upload {
            def missing = ['FOLDY_UPLOAD_STORE_FILE', 'FOLDY_UPLOAD_STORE_PASSWORD', 'FOLDY_UPLOAD_KEY_ALIAS', 'FOLDY_UPLOAD_KEY_PASSWORD'].findAll { !findProperty(it) }
            if (missing) throw new GradleException("정식 서명 값이 없다: " + missing.join(', '))
            // JS 는 빌드할 때 다시 묶인다 — prebuild 때의 값이 지금 없으면 설정이 빈 앱이 나온다.
            if (System.getenv('FOLDY_APP_VARIANT') != 'store') throw new GradleException('FOLDY_APP_VARIANT=store 와 정식 빌드 값을 넣고 다시 빌드한다(README 「정식 앱 만들기」)')
            storeFile file(findProperty('FOLDY_UPLOAD_STORE_FILE'))
            storePassword findProperty('FOLDY_UPLOAD_STORE_PASSWORD')
            keyAlias findProperty('FOLDY_UPLOAD_KEY_ALIAS')
            keyPassword findProperty('FOLDY_UPLOAD_KEY_PASSWORD')
        }${signed.slice(inside)}`;
}

const XCODE_ENV_MARK = '# FOLDY 정식 빌드 값';

/**
 * Xcode 를 Finder 에서 열면 터미널의 환경변수가 없다. 빌드 단계가 읽는 `ios/.xcode.env` 에 prebuild 때의 값을 적어 둔다.
 * 모두 앱 안에 그대로 들어가는 공개 값이고, `ios/` 는 저장소에 올라가지 않는다.
 */
export function withStoreXcodeEnv(contents: string, env: Record<string, string | undefined>): string {
  const names = Object.keys(env).filter((name) => env[name] && (/^EXPO_PUBLIC_[A-Z0-9_]+$/.test(name) || name === 'FOLDY_APP_VARIANT' || name === 'FOLDY_BUILD_NUMBER')).sort();
  const lines = names.map((name) => `export ${name}='${(env[name] ?? '').replaceAll("'", "'\\''")}'`);
  return `${contents.split(XCODE_ENV_MARK)[0].trimEnd()}\n${XCODE_ENV_MARK}\n${lines.join('\n')}\n`;
}

function withStoreNative(config: ExpoConfig): ExpoConfig {
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { withAppBuildGradle, withDangerousMod } = require('expo/config-plugins') as typeof import('expo/config-plugins');
  const fs = require('fs') as typeof import('fs');
  const path = require('path') as typeof import('path');
  /* eslint-enable @typescript-eslint/no-require-imports */
  const signed = withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = withUploadSigning(mod.modResults.contents);
    return mod;
  });
  return withDangerousMod(signed, [
    'ios',
    (mod) => {
      const file = path.join(mod.modRequest.platformProjectRoot, '.xcode.env');
      fs.writeFileSync(file, withStoreXcodeEnv(fs.readFileSync(file, 'utf8'), process.env));
      return mod;
    },
  ]);
}

export default ({ config }: ConfigContext): ExpoConfig => {
  const store = storeBuildFromEnv(process.env);
  const base = withAccentColor(withFontPackaging(withGooglePods(store ? withStoreNative(asStoreApp(config as ExpoConfig, store)) : (config as ExpoConfig))));
  const iosUrlScheme = googleIosUrlSchemeFromEnv(process.env);
  if (!iosUrlScheme) return base;
  return {
    ...base,
    plugins: [...(base.plugins ?? []), ['react-native-nitro-google-signin', { iosUrlScheme }]],
  };
};
