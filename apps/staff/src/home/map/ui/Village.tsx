// 건물 모형들 — 모형 하나는 그림(`village.ts`)이 바뀔 때만, 칸 하나는 제 글이 바뀔 때만 다시 그린다.
import { memo, useCallback, useEffect, useRef, type ComponentRef } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withDelay, withSequence, withTiming } from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient, Path, Stop } from 'react-native-svg';

import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { ui } from '../../../ui/tokens';
import { badgeTone, map } from '../palette';
import { gridOf, type BadgeTone, type MapShape } from '../view';
import { SHADOW, villagePicture, type VillageProps } from '../village';
import { EASE_OUT } from './motion';

export const VillageModel = memo(function VillageModel({ house, floors, wide, variant }: VillageProps) {
  const { viewBox, ratio, marks } = villagePicture({ house, floors, wide, variant });
  return (
    <Svg viewBox={viewBox} style={[styles.svg, { aspectRatio: ratio }]}>
      <Defs>
        <LinearGradient id="leaf" x1="0" y1="0" x2="1" y2="0.4">
          <Stop offset="0" stopColor="#d4ead7" />
          <Stop offset="0.52" stopColor="#a4cdb9" />
          <Stop offset="1" stopColor="#72a99a" />
        </LinearGradient>
      </Defs>
      {SHADOW.rings.map(([rx, ry]) => (
        <Ellipse key={rx} cx={SHADOW.cx} cy={SHADOW.cy} rx={rx} ry={ry} fill={SHADOW.color} fillOpacity={SHADOW.opacity} />
      ))}
      {marks.map(({ d, ellipse, fill, stroke, width }, index) =>
        ellipse ? (
          <Ellipse key={index} cx={ellipse[0]} cy={ellipse[1]} rx={ellipse[2]} ry={ellipse[3]} fill={fill === 'leaf' ? 'url(#leaf)' : fill} />
        ) : (
          <Path key={index} d={d} fill={fill ?? 'none'} stroke={stroke} strokeWidth={width} />
        ),
      )}
    </Svg>
  );
});

type LotProps = VillageProps & {
  property: string;
  name: string;
  badge: string | null;
  tone: BadgeTone;
  /** 값이 바뀐 횟수 — 늘어날 때 배지가 한 번 움직인다. */
  pulse: number;
  selected: boolean;
  /** 카드가 한 번이라도 화면에 들어왔다. */
  seen: boolean;
  reduced: boolean;
  /** 등장 순서. */
  order: number;
  narrow: boolean;
  width: number;
  onPress: (property: string) => void;
  /** 칸의 자리를 알린다 — 상세를 닫으면 이리로 돌아온다. */
  onNode: (property: string, node: ComponentRef<typeof View> | null) => void;
};

export const Lot = memo(function Lot({ property, name, badge, tone, pulse, selected, seen, reduced, order, narrow, width, onPress, onNode, house, floors, wide, variant }: LotProps) {
  const box = useCallback((node: ComponentRef<typeof View> | null) => onNode(property, node), [onNode, property]);
  const rise = useSharedValue(9);
  const lift = useSharedValue(0);
  useEffect(() => {
    if (reduced) rise.set(0);
    else if (seen) rise.set(withDelay(Math.min(order, 7) * 45, withTiming(0, { duration: 480, easing: EASE_OUT })));
    // 순서가 바뀌어도 다시 등장하지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduced, rise, seen]);
  useEffect(() => {
    // 고른 것은 움직임 줄이기에서도 이름표 테두리로 보인다.
    lift.set(withTiming(selected && !reduced ? -5 : 0, { duration: reduced ? 0 : 220, easing: EASE_OUT }));
  }, [lift, reduced, selected]);
  const model = useAnimatedStyle(() => ({ transform: [{ translateY: rise.get() + lift.get() }] }));
  return (
    <Press
      ref={box}
      accessibilityRole="button"
      accessibilityLabel={badge ? `${name}, ${badge}` : name}
      accessibilityState={{ selected }}
      onPress={() => onPress(property)}
      style={{ width }}
      contentStyle={styles.pressIn}
    >
      <Animated.View style={[styles.model, { maxWidth: narrow ? 205 : 260 }, model]}>
        <VillageModel house={house} floors={floors} wide={wide} variant={variant} />
      </Animated.View>
      <View style={[styles.label, narrow && styles.labelNarrow, selected && styles.labelOn]}>
        <AppText style={[styles.name, narrow && styles.nameNarrow]}>{name}</AppText>
        <Badge text={badge ?? '—'} tone={tone} pulse={pulse} reduced={reduced} narrow={narrow} />
      </View>
    </Press>
  );
});

function Badge({ text, tone, pulse, reduced, narrow }: { text: string; tone: BadgeTone; pulse: number; reduced: boolean; narrow: boolean }) {
  const beat = useSharedValue(0);
  const last = useRef(pulse);
  useEffect(() => {
    if (last.current === pulse) return;
    last.current = pulse;
    if (reduced) return;
    const easing = Easing.out(Easing.quad);
    beat.set(withSequence(withTiming(1, { duration: 195, easing }), withTiming(0, { duration: 455, easing })));
  }, [beat, pulse, reduced]);
  const scale = useAnimatedStyle(() => ({ transform: [{ scale: 1 + 0.06 * beat.get() }] }));
  const ring = useAnimatedStyle(() => ({ opacity: beat.get() }));
  const { ink, fill } = badgeTone[tone];
  return (
    <Animated.View style={[styles.badge, narrow && styles.badgeNarrow, { backgroundColor: fill }, scale]}>
      <Animated.View pointerEvents="none" style={[styles.ring, ring]} />
      <AppText style={[styles.badgeText, narrow && styles.badgeTextNarrow, { color: ink }]}>{text}</AppText>
    </Animated.View>
  );
}

/**
 * 건물 칸들 — 줄로 묶지 않고 한 상자에서 줄을 바꾼다. 칸 수 · 건물 수가 바뀌어도 칸이 새로 만들어지지 않아 등장이 되풀이되지 않는다.
 * 같은 줄의 칸은 높이가 같아 이름표의 아래 끝이 맞고, 마지막 줄은 왼쪽부터 찬다.
 */
export function VillageGrid({ shape, children }: { shape: MapShape; children: React.ReactElement[] }) {
  const { padding, gap } = gridOf(shape);
  return <View style={[styles.village, shape.columns === 4 ? styles.villageWide : styles.villageNarrow, { paddingHorizontal: padding, columnGap: gap }]}>{children}</View>;
}

const styles = StyleSheet.create({
  svg: { width: '100%' },
  village: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', backgroundColor: ui.background, experimental_backgroundImage: `linear-gradient(${ui.background}, ${map.villageEnd})` },
  villageWide: { paddingTop: 12, paddingBottom: 26, rowGap: 18 },
  villageNarrow: { paddingTop: 6, paddingBottom: 18, rowGap: 10 },
  pressIn: { flex: 1, alignItems: 'center', justifyContent: 'flex-end' },
  model: { width: '100%' },
  label: {
    maxWidth: '100%',
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 6,
    paddingHorizontal: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: map.labelBorder,
    backgroundColor: ui.background,
    boxShadow: '0 4px 10px #48357908',
  },
  labelNarrow: { gap: 4, paddingVertical: 4, paddingHorizontal: 5 },
  labelOn: { borderColor: map.labelOn, boxShadow: `0 0 0 3px ${map.labelRing}` },
  name: { flexShrink: 1, fontSize: 15, lineHeight: 22, fontWeight: '600', color: map.ink, textAlign: 'center' },
  nameNarrow: { fontSize: 13, lineHeight: 19 },
  badge: { flexShrink: 1, paddingVertical: 4, paddingHorizontal: 8, borderRadius: 7 },
  badgeNarrow: { paddingHorizontal: 5 },
  badgeText: { fontSize: 13, lineHeight: 19, fontWeight: '600', textAlign: 'center' },
  badgeTextNarrow: { fontSize: 12, lineHeight: 18 },
  ring: { position: 'absolute', top: -4, left: -4, right: -4, bottom: -4, borderRadius: 11, borderWidth: 4, borderColor: '#7a52e622' },
});
