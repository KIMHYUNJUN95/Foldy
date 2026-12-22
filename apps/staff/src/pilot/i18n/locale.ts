import type { Locale } from './dictionary.ts';

/** BCP 47 태그(ko-KR, ja_JP, en-US …)를 지원 언어로. 모르는 언어는 en. */
export function resolveLocale(tag: string | null | undefined): Locale {
  const lang = (tag ?? '').trim().toLowerCase().split(/[-_]/)[0];
  if (lang === 'ko') return 'ko';
  if (lang === 'ja') return 'ja';
  return 'en';
}

/** 기기 언어. 추가 패키지 없이 Intl 만 쓴다(Hermes · node 공통). */
export function detectDeviceLocale(): Locale {
  try {
    return resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale);
  } catch {
    return 'en';
  }
}
