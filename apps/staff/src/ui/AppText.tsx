import { createContext, useContext, useMemo, type ReactNode, type Ref } from 'react';
import { Platform, Text, TextInput, type TextInputInstance, type TextInputProps, type TextProps, type TextStyle } from 'react-native';

import type { Locale } from '../i18n/copy';
import { fontFamilyFor, numberFamilyFor } from './font';
import { MAX_FONT_SCALE, ui } from './tokens';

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

function useFontStyle(): TextStyle {
  return useContext(FontContext);
}

/**
 * 모든 입력칸의 커서 · 선택 색(브랜드 보라). Android 는 선택 바탕을 준 색 그대로 칠하므로 옅게 준다
 * (iOS 는 알아서 옅게 한다).
 */
const inputTint =
  Platform.OS === 'android'
    ? { cursorColor: ui.primary, selectionHandleColor: ui.primary, selectionColor: 'rgba(122, 82, 230, 0.28)' }
    : { selectionColor: ui.primary };

const numberStyle: TextStyle = { fontFamily: numberFamilyFor(Platform.OS, Platform.Version), fontVariant: ['tabular-nums'] };

/**
 * 앱 글꼴로, 기기 글자 크기를 따르되 1.35배에서 멈추는 공용 글자. `numbers` 는 웹이 Geist Mono 로 그리는 자리(경과 시간 · 시각) —
 * 숫자 · 콜론만 있는 글에 쓴다.
 */
export function AppText({ style, numbers = false, ...props }: TextProps & { numbers?: boolean }) {
  const font = useFontStyle();
  return <Text maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} style={[font, numbers && numberStyle, style]} />;
}

/**
 * 앱의 모든 입력칸 — 앱 글꼴 · 보라 커서. Android 가로에서 시스템의 전체 화면 입력창이 앱을 덮지 않게 한다
 * (덮이면 손님 답장인지 내부 메모인지 보이지 않는다).
 */
export function AppTextInput({ style, ref, ...props }: TextInputProps & { ref?: Ref<TextInputInstance> }) {
  const font = useFontStyle();
  return <TextInput maxFontSizeMultiplier={MAX_FONT_SCALE} {...inputTint} {...props} ref={ref} disableFullscreenUI style={[font, style]} />;
}
