// 로그인의 큰 단추 — 웹 login-motion.css 와 같은 움직임: 확인 중에는 가운데 보라 점으로 오므라들어 로고 막대 셋이 숨 쉬고,
// 틀려서 돌아오면 한 번 흔들린다. 움직임 줄이기면 모양만 바로 바뀐다.
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, View, type ViewInstance } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated';

import { rememberLoginSpot } from '../splash/signals';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';

const HEIGHT = 52;
/** 확인 중에 자판이 내려가면 단추도 움직인다 — 로고가 떠오를 자리를 이 간격으로 다시 잰다. */
const SPOT_EVERY_MS = 200;
const BARS = [15, 21, 29] as const;

function Bar({ width, order, on }: { width: number; order: number; on: boolean }) {
  const scale = useSharedValue(1);
  useEffect(() => {
    if (on) scale.set(withDelay(order * 90, withRepeat(withTiming(0.58, { duration: 700, easing: Easing.bezier(0.37, 0, 0.63, 1) }), -1, true)));
    return () => {
      cancelAnimation(scale);
      scale.set(1);
    };
  }, [on, order, scale]);
  const style = useAnimatedStyle(() => ({ transform: [{ scaleX: scale.get() }] }));
  return <Animated.View style={[styles.bar, { width }, style]} />;
}

type Props = {
  label: string;
  onPress: () => void;
  testID?: string;
  busy?: boolean;
  disabled?: boolean;
  /** 실패한 횟수 — 늘 때마다 한 번 흔들린다. */
  failures?: number;
};

export function SubmitButton({ label, onPress, testID, busy = false, disabled = false, failures = 0 }: Props) {
  const reduced = useReducedMotion();
  const [width, setWidth] = useState(0);
  const shrink = useSharedValue(0);
  const text = useSharedValue(1);
  const bars = useSharedValue(0);
  const shake = useSharedValue(0);

  useEffect(() => {
    const ms = (value: number) => (reduced ? 0 : value);
    shrink.set(withTiming(busy ? 1 : 0, { duration: ms(380), easing: Easing.bezier(0.77, 0, 0.175, 1) }));
    text.set(withTiming(busy ? 0 : 1, { duration: ms(200) }));
    bars.set(withDelay(ms(busy ? 260 : 0), withTiming(busy ? 1 : 0, { duration: ms(180) })));
  }, [bars, busy, reduced, shrink, text]);

  // 성공하면 이 화면은 바로 사라지고, 로고가 이 점 자리에서 떠오른다(splash/SplashGate.tsx).
  const box = useRef<ViewInstance>(null);
  useEffect(() => {
    if (!busy) return rememberLoginSpot(null);
    const read = () =>
      box.current?.measureInWindow((x, y, w, h) => {
        if (w > 0) rememberLoginSpot({ x: x + w / 2, y: y + h / 2 });
      });
    read();
    const timer = setInterval(read, SPOT_EVERY_MS);
    return () => clearInterval(timer);
  }, [busy]);

  // 새로 그려질 때(막힘 · 점검 안내에서 돌아옴) 이미 있던 실패로는 흔들지 않는다 — 보이는 동안 늘어난 것만.
  const seen = useRef(failures);
  useEffect(() => {
    const more = failures > seen.current;
    seen.current = failures;
    if (!more || reduced) return;
    shake.set(
      withSequence(withTiming(-5, { duration: 76 }), withTiming(5, { duration: 95 }), withTiming(-2, { duration: 95 }), withTiming(0, { duration: 114 })),
    );
  }, [failures, reduced, shake]);

  const shakeStyle = useAnimatedStyle(() => ({ transform: [{ translateX: shake.get() }] }));
  const fillStyle = useAnimatedStyle(() => {
    const side = shrink.get() * Math.max(0, width / 2 - HEIGHT / 2);
    return { left: side, right: side, borderRadius: 14 + 12 * shrink.get() };
  });
  const textStyle = useAnimatedStyle(() => ({ opacity: text.get(), transform: [{ scale: 0.94 + 0.06 * text.get() }] }));
  const barsStyle = useAnimatedStyle(() => ({ opacity: bars.get() }));

  return (
    <Animated.View style={shakeStyle} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      <Press
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled: disabled || busy, busy }}
        disabled={disabled || busy}
        onPress={onPress}
        contentStyle={styles.box}
      >
        <View ref={box} collapsable={false} pointerEvents="none" style={StyleSheet.absoluteFill} />
        <Animated.View style={[styles.fill, disabled && !busy && styles.fillOff, fillStyle]} />
        <Animated.View style={textStyle}>
          <AppText numberOfLines={1} style={[styles.label, disabled && !busy && styles.labelOff]}>
            {label}
          </AppText>
        </Animated.View>
        <Animated.View pointerEvents="none" style={[styles.bars, barsStyle]}>
          <View style={styles.stack}>
            {BARS.map((bar, i) => (
              <Bar key={bar} width={bar} order={i} on={busy && !reduced} />
            ))}
          </View>
        </Animated.View>
      </Press>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  box: { height: HEIGHT, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 18 },
  fill: { position: 'absolute', top: 0, bottom: 0, backgroundColor: ui.primary },
  fillOff: { backgroundColor: ui.disabledFill },
  label: { fontSize: 16, fontWeight: '600', color: '#ffffff', textAlign: 'center' },
  labelOff: { color: ui.disabledInk },
  bars: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
  stack: { height: 23.5, justifyContent: 'space-between', alignItems: 'center' },
  bar: { height: 5.5, borderRadius: 3, backgroundColor: '#ffffff' },
});
