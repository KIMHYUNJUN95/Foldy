// 상태 고리 — 웹 `.att-ring`(240 · 두께 12 · 위에서 시작). 안의 글은 `children`, 화면 읽기에는 `label` 한 덩어리로 읽힌다.
import { useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedProps, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Circle, Defs, LinearGradient, Stop } from 'react-native-svg';

import { AppText } from '../../ui/AppText';
import { AMBER, IDLE_ICON_FILL, RING, RING_LENGTH, leading, look } from '../look';
import { Icon } from './parts';

const AnimatedCircle = Animated.createAnimatedComponent(Circle);
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const MIDDLE = RING.size / 2;

type Props = {
  /** 찬 만큼(0~1). null 이면 바탕 고리만. */
  pct: number | null;
  tone?: 'work' | 'rest';
  /** 끝을 자른 호(남은 시간). */
  butt?: boolean;
  reduced: boolean;
  label: string;
  children: ReactNode;
};

export function Ring({ pct, tone = 'work', butt = false, reduced, label, children }: Props) {
  const filled = useSharedValue(pct ?? 0);
  useEffect(() => {
    filled.set(reduced ? (pct ?? 0) : withTiming(pct ?? 0, { duration: 600, easing: EASE_OUT }));
  }, [filled, pct, reduced]);
  const arc = useAnimatedProps(() => ({ strokeDashoffset: RING_LENGTH * (1 - filled.get()) }));
  const common = { cx: MIDDLE, cy: MIDDLE, r: RING.radius, strokeWidth: RING.width, fill: 'none' } as const;
  return (
    <View accessible accessibilityRole="text" accessibilityLabel={label} style={styles.ring}>
      <Svg width={RING.size} height={RING.size} viewBox={`0 0 ${RING.size} ${RING.size}`} style={styles.turned}>
        <Defs>
          <LinearGradient id="rest" x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={AMBER[0][0]} />
            <Stop offset="1" stopColor={AMBER[1][0]} />
          </LinearGradient>
        </Defs>
        <Circle {...common} stroke={look.track} />
        {pct === null ? null : (
          <AnimatedCircle {...common} stroke={tone === 'rest' ? 'url(#rest)' : look.primary} strokeLinecap={butt ? 'butt' : 'round'} strokeDasharray={RING_LENGTH} animatedProps={arc} />
        )}
      </Svg>
      <View style={styles.center}>{children}</View>
    </View>
  );
}

/** 출근 전 고리. */
export function IdleRing({ text, reduced }: { text: string; reduced: boolean }) {
  return (
    <Ring pct={null} reduced={reduced} label={text}>
      <View style={styles.idleIcon}>
        <Icon name="qr" color={look.primary} size={26} />
      </View>
      <AppText style={styles.idleText}>{text}</AppText>
    </Ring>
  );
}

const styles = StyleSheet.create({
  ring: { width: RING.size, height: RING.size, alignSelf: 'center' },
  turned: { transform: [{ rotate: '-90deg' }] },
  center: { ...StyleSheet.absoluteFill, padding: 26, alignItems: 'center', justifyContent: 'center', gap: 6 },
  idleIcon: { width: 52, height: 52, borderRadius: 16, marginBottom: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: IDLE_ICON_FILL },
  idleText: { ...leading(16), fontWeight: '600', color: look.soft, textAlign: 'center' },
});
