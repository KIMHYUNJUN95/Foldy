import { Text, type TextProps } from 'react-native';

import { MAX_FONT_SCALE } from '../theme';

/** 기기 글자 크기를 따르되 1.35배에서 멈추는 공용 글자. */
export function AppText(props: TextProps) {
  return <Text maxFontSizeMultiplier={MAX_FONT_SCALE} {...props} />;
}
