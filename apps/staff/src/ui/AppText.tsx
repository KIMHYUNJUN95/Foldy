import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Platform, Text, type TextProps, type TextStyle } from 'react-native';

import type { Locale } from '../i18n/copy';
import { fontFamilyFor } from './font';
import { MAX_FONT_SCALE } from './tokens';

function fontStyle(locale: Locale): TextStyle {
  // includeFontPadding(Android): 글꼴의 가장 큰 글자 몫만큼 위아래가 더 벌어지는 것을 끈다 — 웹과 같은 높이.
  return { fontFamily: fontFamilyFor(locale, Platform.OS, Platform.Version), includeFontPadding: false };
}

const FontContext = createContext<TextStyle>(fontStyle('ko'));

/** 보는 언어에 맞는 글꼴을 아래 화면 전체에 준다(일본어는 일본 한자 모양). 언어가 바뀔 때만 글자를 다시 그린다. */
export function FontProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const value = useMemo(() => fontStyle(locale), [locale]);
  return <FontContext.Provider value={value}>{children}</FontContext.Provider>;
}

/** AppText 를 쓸 수 없는 글자(TextInput)용 — `style={[font, styles.input]}` 처럼 맨 앞에 둔다. */
export function useFontStyle(): TextStyle {
  return useContext(FontContext);
}

/** 앱 글꼴로, 기기 글자 크기를 따르되 1.35배에서 멈추는 공용 글자. */
export function AppText({ style, ...props }: TextProps) {
  const font = useFontStyle();
  return <Text maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} style={[font, style]} />;
}
