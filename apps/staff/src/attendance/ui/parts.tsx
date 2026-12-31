// 근태 홈의 작은 부품 — 아이콘 · 단추 · 흐르는 시각.
import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { shapesOf, type IconName } from '../icons';
import { look, size } from '../look';

export function Icon({ name, color, size: box }: { name: IconName; color: string; size: number }) {
  return (
    <Svg width={box} height={box} viewBox="0 0 24 24" fill="none">
      {shapesOf(name).map((shape, index) => {
        const paint = shape.w === null ? { fill: color } : { stroke: color, strokeWidth: shape.w, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
        if ('d' in shape) return <Path key={index} d={shape.d} {...paint} />;
        if ('rect' in shape) {
          const [x, y, width, height, rx] = shape.rect;
          return <Rect key={index} x={x} y={y} width={width} height={height} rx={rx} {...paint} />;
        }
        const [cx, cy, r] = shape.circle;
        return <Circle key={index} cx={cx} cy={cy} r={r} {...paint} />;
      })}
    </Svg>
  );
}

const KINDS = {
  /** 출근 · 퇴근 · 휴게 끝. */
  main: { fill: look.primary, ink: '#ffffff' },
  soft: { fill: look.tint, ink: look.primaryInk },
  off: { fill: look.offFill, ink: look.offInk },
  locked: { fill: look.lockFill, ink: look.soft },
} as const;

type ButtonProps = { kind: keyof typeof KINDS; icon?: IconName; label: string; onPress?: () => void; disabled?: boolean; busy?: boolean; style?: StyleProp<ViewStyle>; testID?: string };

/** 웹 `.clockbtn` · `.breakbtn`. `onPress` 가 없으면 눌리지 않는 단추로 읽힌다. */
export function ActionButton({ kind, icon, label, onPress, disabled = false, busy = false, style, testID }: ButtonProps) {
  const { fill, ink } = KINDS[kind];
  const off = disabled || !onPress;
  return (
    <Press
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={style}
      contentStyle={[styles.button, { backgroundColor: fill }, disabled && styles.dim]}
    >
      {icon ? <Icon name={icon} color={ink} size={kind === 'soft' ? 18 : 21} /> : null}
      <AppText style={[styles.buttonText, { color: ink }]}>{label}</AppText>
    </Press>
  );
}

/**
 * 서버의 지금 — 보이는 동안만 흐른다. `wait` = 다음에 바뀔 때까지(ms).
 * `now` · `wait` 는 바뀌지 않는 함수여야 한다(바뀌면 시계를 다시 건다).
 */
export function useServerTime(now: () => number, running: boolean, wait: (at: number) => number, onTick?: () => void): number {
  const [at, setAt] = useState(now);
  useEffect(() => {
    if (!running) return;
    let timer: ReturnType<typeof setTimeout>;
    const tick = () => {
      const time = now();
      setAt(time);
      onTick?.();
      timer = setTimeout(tick, Math.max(50, wait(time)));
    };
    timer = setTimeout(tick, 0);
    return () => clearTimeout(timer);
  }, [now, onTick, running, wait]);
  return at;
}

export function TwoButtons({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return <View style={[styles.two, style]}>{children}</View>;
}

const styles = StyleSheet.create({
  // 큰 글자 · 긴 en / ja 에서도 잘리지 않게 높이는 최소로만 준다.
  button: { minHeight: size.button, borderRadius: size.buttonRadius, paddingHorizontal: 12, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  buttonText: { flexShrink: 1, fontSize: 16, fontWeight: '600', textAlign: 'center' },
  dim: { opacity: 0.6 },
  two: { flexDirection: 'row', gap: 10 },
});
