// 웹 시트가 열린 동안 앱 틀(탭 바 · 레일 · 사이드바 · 상태 줄)을 웹의 뒤 어둡기와 같은 색으로 덮고 누르지 못하게 한다.
// 크기는 바꾸지 않는다 — 덮기만 한다.
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet } from 'react-native';
import { useReducedMotion } from 'react-native-reanimated';

/** 웹 BottomSheet 의 `bg-slate-950/45`. */
const SCRIM = 'rgba(2, 6, 23, 0.45)';

export function Dim({ on }: { on: boolean }) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const animation = Animated.timing(value, {
      toValue: on ? 1 : 0,
      duration: reduced ? 0 : 200,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    animation.start();
    return () => animation.stop();
  }, [on, reduced, value]);

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents={on ? 'auto' : 'none'}
      style={[styles.dim, { opacity: value }]}
    />
  );
}

const styles = StyleSheet.create({
  dim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: SCRIM },
});
