// 로그인 화면의 등장 — 웹 auth-white.css 의 `aw-in`(6px 위로 · 40ms 간격)과 제목의 단어별 등장(greeting-line.css).
// 움직임 줄이기면 이동 없이 옅어지며 나타나기만 한다.
import type { ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import Animated, { Easing, FadeIn, FadeInDown, ReduceMotion, useReducedMotion } from 'react-native-reanimated';

import { greetingChunks } from '../core/loginForm';
import { AppText } from '../ui/AppText';

const rise = (y: number, duration: number, delay: number, bezier: [number, number, number, number]) =>
  FadeInDown.duration(duration)
    .delay(delay)
    .easing(Easing.bezier(...bezier))
    .withInitialValues({ transform: [{ translateY: y }] });

const STILL = FadeIn.duration(160).reduceMotion(ReduceMotion.Never);

type RiseProps = { order?: number; duration?: number; style?: StyleProp<ViewStyle>; children: ReactNode };

export function Rise({ order = 0, duration = 320, style, children }: RiseProps) {
  const reduced = useReducedMotion();
  return (
    <Animated.View entering={reduced ? STILL : rise(6, duration, Math.min(order, 4) * 40, [0.22, 1, 0.36, 1])} style={style}>
      {children}
    </Animated.View>
  );
}

type GreetingProps = { text: string; centred?: boolean; style: StyleProp<TextStyle> };

/** 제목 — 덩어리마다 45ms 간격으로 또렷해진다. 화면 읽기에는 한 문장이다. */
export function Greeting({ text, centred, style }: GreetingProps) {
  const reduced = useReducedMotion();
  return (
    <View accessible accessibilityRole="header" accessibilityLabel={text} style={[styles.line, centred && styles.centred]}>
      {greetingChunks(text).map((chunk, i) => (
        <Animated.View key={`${text}${i}`} entering={reduced ? undefined : rise(5, 560, i * 45, [0.23, 1, 0.32, 1])} style={styles.chunk}>
          <AppText style={[style, centred && styles.centredText]}>{chunk}</AppText>
        </Animated.View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%' },
  centred: { justifyContent: 'center' },
  centredText: { textAlign: 'center' },
  chunk: { flexShrink: 1 },
});
