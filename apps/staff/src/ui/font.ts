// 앱 글꼴 — 웹(src/app/globals.css 의 body 글꼴 순서)과 같은 모양. 순수 파일.
// 가변 굵기(400~700) 파일 두 개를 빌드 때 심는다(app.json 의 expo-font). 굵기는 지금까지처럼 `fontWeight` 로 고른다 —
// 파일 안에 Regular · Medium · SemiBold · Bold 가 모두 있어 기기가 가짜로 굵게 만들지 않는다. 만드는 법: README 「글꼴」.
import type { Locale } from '../i18n/copy';

/** app.json 의 fontFamily · 글꼴 파일 안의 이름과 같아야 한다(시험이 지킨다). */
export const FONT_FAMILY = { ko: 'Foldy Sans KR', ja: 'Foldy Sans JP', en: 'Foldy Sans KR' } as const satisfies Record<Locale, string>;

/** Android 8(API 26)보다 낮으면 가변 굵기를 못 그려 모든 글자가 보통 굵기가 된다 — 기기 글꼴을 그대로 쓴다. */
const ANDROID_VARIABLE_FONTS = 26;

export function fontFamilyFor(locale: Locale, os: string, version: string | number): string | undefined {
  if (os === 'android' && Number(version) < ANDROID_VARIABLE_FONTS) return undefined;
  return FONT_FAMILY[locale];
}
