// app.json 이 기준이고, 여기서는 Google 로그인에 필요한 것만 얹는다(값은 빌드 환경변수 — 코드에 박지 않는다).
//
// - 항상: iOS Podfile 에 Google 로그인 라이브러리가 끌어오는 pod 세 개의 `modular_headers` 줄을 넣는다.
//   라이브러리는 값이 없어도 자동으로 링크되는데, 이 줄이 없으면 `pod install` 이 멈춘다
//   (「AppCheckCore depends upon GoogleUtilities and RecaptchaInterop, which do not define modules」).
// - EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID · EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID 가 둘 다 맞는 모양일 때만:
//   iOS 에 뒤집은 클라이언트 id 를 URL scheme 으로 넣는다(Google 로그인 화면에서 앱으로 돌아오는 길).
//   하나라도 없으면 scheme 은 넣지 않고, 앱은 Google 단추를 그리지 않는다.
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

export default ({ config }: ConfigContext): ExpoConfig => {
  const base = withGooglePods(config as ExpoConfig);
  const iosUrlScheme = googleIosUrlSchemeFromEnv(process.env);
  if (!iosUrlScheme) return base;
  return {
    ...base,
    plugins: [...(base.plugins ?? []), ['react-native-nitro-google-signin', { iosUrlScheme }]],
  };
};
