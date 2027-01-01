// 로고 화면의 그림 — 웹 app-splash.css 를 그대로 옮긴 것. 시계(모이기 또는 자리 잡기 · 걷기, ms)로 모든 요소를 움직인다.
// 글자(「Foldy」 · 한 줄 소개)는 어느 쪽에나 있고 마지막 모양도 같다 — 막대가 모이는 긴 모션만 하루 한 번이다(core/splash.ts `SplashEntry`).
// 웹의 흐림(blur)은 옮기지 않았다: 새 이미지 라이브러리 없이는 iOS 에서 안 된다. 움직임 · 투명도 · 시간은 같다.
import { useEffect, useState } from 'react';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  ReduceMotion,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
  type AnimatedStyle,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Defs, Ellipse, LinearGradient, RadialGradient, Rect, Stop } from 'react-native-svg';

import { BARS, BAR_HEIGHT, OUT_MS, SETTLE_MS, SPRING, SPRING_SOFT, TILE, TILE_LIFT, barPose, sample, settlePose, splashEntry, type Bar, type SplashKind } from '../core/splash';
import { AppText } from '../ui/AppText';
import { ui } from '../ui/tokens';
import type { Spot } from './signals';

const EASE_OUT = Easing.bezierFn(0.23, 1, 0.32, 1);
const EASE_SWEEP = Easing.bezierFn(0.77, 0, 0.175, 1);
const EASE_AWAY = Easing.bezierFn(0.5, 0, 0.75, 0);
const EASE_FADE = Easing.bezierFn(0.4, 0, 1, 1);

/** 모이기가 모두 끝나는 때(빛이 글자를 다 지나간 뒤). */
const GATHER_MS = 1100;

/** `from` 에서 시작해 `ms` 동안의 진행(0~1). */
function part(clock: number, from: number, ms: number): number {
  'worklet';
  return Math.min(1, Math.max(0, (clock - from) / ms));
}

type Props = {
  kind: SplashKind;
  /** 시스템 시작 화면에서 이어진다 — 이미 모인 로고가 화면 가운데 있던 자리에서 시작한다. */
  cold: boolean;
  /** 로그인 단추 자리에서 떠오른다. */
  spot: Spot | null;
  tagline: string;
  leaving: boolean;
  /** 첫 그림이 화면에 올라갔다. */
  onShown: () => void;
};

export function SplashLogo({ kind, cold, spot, tagline, leaving, onShown }: Props) {
  const { width, height } = useWindowDimensions();
  const clock = useSharedValue(0);
  const out = useSharedValue(0);
  const full = kind === 'full';
  const gathers = full && !spot;
  const entry = splashEntry(kind, cold);
  /** 짧은 쪽이 자리 잡는 시계 — 돌아올 때(`none`)는 처음부터 끝나 있다. */
  const settle = useSharedValue(entry === 'lift' || entry === 'swap' ? 0 : SETTLE_MS);

  const onLayout = () => {
    if (full && clock.get() === 0) clock.set(withTiming(GATHER_MS, { duration: GATHER_MS, easing: Easing.linear }));
    // 움직임 줄이기에서도 이 시계는 돈다 — 그쪽(`swap`)은 진하기만 바꾸고, 건너뛰면 가운데 로고가 뚝 자리를 옮긴다.
    if (!full && settle.get() === 0) settle.set(withTiming(SETTLE_MS, { duration: SETTLE_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never }));
    onShown();
  };
  useEffect(() => {
    // 움직임 줄이기의 로고(`still`)는 자리를 옮기지 않고 흐려지기만 한다 — 그 흐려짐까지 건너뛰면 로고가 뚝 사라진다.
    const reduceMotion = kind === 'still' ? ReduceMotion.Never : ReduceMotion.System;
    if (leaving) out.set(withTiming(OUT_MS, { duration: OUT_MS, easing: Easing.linear, reduceMotion }));
  }, [kind, leaving, out]);

  const rootStyle = useAnimatedStyle(() => ({
    opacity: kind === 'still' ? 1 - part(out.get(), 0, 160) : 1 - EASE_FADE(part(out.get(), 120, 320)),
  }));
  const groupStyle = useAnimatedStyle(() => {
    const away = kind === 'still' ? 0 : EASE_AWAY(part(out.get(), 0, 360));
    return { opacity: 1 - away, transform: [{ scale: 1 + 0.35 * away }] };
  });
  const glowStyle = useAnimatedStyle(() => ({ opacity: EASE_OUT(part(clock.get(), 180, 540)) }));

  const riseX = spot ? spot.x - width / 2 : 0;
  const riseY = spot ? spot.y - (height / 2 - TILE_LIFT) : 0;
  const tileStyle = useAnimatedStyle(() => {
    if (spot) {
      const p = sample(SPRING_SOFT, part(clock.get(), 50, 540));
      return { opacity: 1, transform: [{ translateX: riseX * (1 - p) }, { translateY: riseY * (1 - p) }, { scale: 0.4727 + 0.5273 * p }] };
    }
    if (!full) {
      // 켤 때 짧은 쪽도 시스템 시작 화면의 가운데 로고가 그대로 올라간다. 움직임 줄이기는 올라가지 않고 제자리에서 진해진다.
      const pose = settlePose(entry, settle.get());
      return { opacity: entry === 'swap' ? pose.words : 1, transform: [{ translateX: 0 }, { translateY: pose.lift }, { scale: 1 }] };
    }
    const p = sample(SPRING_SOFT, part(clock.get(), 40, 320));
    // 켤 때는 시스템 시작 화면의 로고 네모가 그대로 제자리로 올라간다(사라졌다 다시 나오지 않는다).
    if (cold) return { opacity: 1, transform: [{ translateX: 0 }, { translateY: TILE_LIFT * (1 - p) }, { scale: 1 }] };
    return { opacity: Math.min(1, p), transform: [{ translateX: 0 }, { translateY: 0 }, { scale: 0.92 + 0.08 * p }] };
  });
  const wordsStyle = useAnimatedStyle(() => {
    const pose = settlePose(entry, settle.get());
    return { opacity: pose.words, transform: [{ translateY: pose.wordsY }] };
  });
  const ghostStyle = useAnimatedStyle(() => ({ opacity: settlePose(entry, settle.get()).ghost }));
  const cornerStyle = useAnimatedStyle(() => ({
    borderRadius: spot ? 55 - 27 * EASE_OUT(part(clock.get(), 50, 310)) : 28,
  }));
  const coverStyle = useAnimatedStyle(() => ({ opacity: 1 - EASE_OUT(part(clock.get(), 70, 260)) }));
  // 켤 때의 전체 모션: 시작 화면에 모여 있던 막대가 옅어지며 흩어진다.
  const settledStyle = useAnimatedStyle(() => ({ opacity: gathers ? (cold ? 1 - part(clock.get(), 0, 140) : 0) : 1 }));

  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      // 걷히는 동안에는 뒤 화면을 바로 누를 수 있다.
      pointerEvents={leaving ? 'none' : 'auto'}
      onLayout={onLayout}
      style={[StyleSheet.absoluteFill, styles.root, rootStyle]}
    >
      {gathers ? <Haze /> : null}
      {entry === 'swap' ? (
        // 움직임 줄이기로 켤 때: 시스템 시작 화면의 로고 자리(화면 한가운데)에 같은 로고를 두고 옅어지게 한다.
        <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.ghost, ghostStyle]}>
          <View style={[styles.tile, styles.round]}>
            <View style={[StyleSheet.absoluteFill, styles.clip, styles.round]}>
              <TileFill />
            </View>
            <SettledBars />
          </View>
        </Animated.View>
      ) : null}
      <Animated.View style={[styles.group, groupStyle]}>
        {full ? (
          <Animated.View style={[styles.glow, glowStyle]}>
            <Radial size={260} reach={0.65} opacity={0.34} />
          </Animated.View>
        ) : null}
        {kind === 'still' ? null : <Breath on={!leaving} />}
        <Animated.View style={[styles.tile, cornerStyle, tileStyle]}>
          <Animated.View style={[StyleSheet.absoluteFill, styles.clip, cornerStyle]}>
            <TileFill />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, settledStyle]}>
            <SettledBars />
          </Animated.View>
          {gathers ? BARS.map((bar) => <FlyingBar key={bar.id} bar={bar} clock={clock} />) : null}
          {spot ? <Animated.View style={[StyleSheet.absoluteFill, styles.cover, cornerStyle, coverStyle]} /> : null}
        </Animated.View>
        {full ? <Words clock={clock} tagline={tagline} /> : <SettledWords tagline={tagline} style={wordsStyle} />}
      </Animated.View>
    </Animated.View>
  );
}

/** 제자리에 모여 있는 막대 셋. */
function SettledBars() {
  return BARS.map((bar) => (
    <View key={bar.id} style={[styles.bar, barBox(bar)]}>
      {bar.id === 1 ? <View style={styles.line} /> : null}
    </View>
  ));
}

const barBox = (bar: Bar) => ({ left: bar.left, top: bar.top, width: bar.width, backgroundColor: bar.color });

/**
 * 도는 막대 하나. iOS 는 같은 부모의 형제 레이어끼리 3D 로 겹침을 따져, 막대를 네모 바탕과 나란히 두면 바탕 면(z=0)을 뚫고 들어간
 * 절반이 잘린다. 보통 레이어(CALayer)는 자식을 자기 면에 납작하게 그리므로, 막대마다 돌지 않는 상자로 감싸면 바탕 · 다른 막대와는
 * 평면끼리 순서대로 겹친다. `collapsable={false}` 가 없으면 RN 이 이 빈 상자를 없앤다.
 */
function FlyingBar({ bar, clock }: { bar: Bar; clock: SharedValue<number> }) {
  const style = useAnimatedStyle(() => {
    const pose = barPose(bar, clock.get());
    return {
      opacity: pose.opacity,
      transform: [
        { perspective: pose.perspective },
        { translateX: pose.x },
        { translateY: pose.y },
        { scale: pose.scale },
        { rotateX: `${pose.rotateX}deg` },
        { rotateY: `${pose.rotateY}deg` },
      ],
    };
  });
  const line = useAnimatedStyle(() => ({ transform: [{ scaleX: EASE_OUT(part(clock.get(), 570, 180)) }] }));
  return (
    <View collapsable={false} style={StyleSheet.absoluteFill}>
      <Animated.View style={[styles.bar, barBox(bar), style]}>
        {bar.id === 1 ? <Animated.View style={[styles.line, line]} /> : null}
      </Animated.View>
    </View>
  );
}

/** 오래 기다리는 동안(0.9초 뒤부터) 로고 뒤 빛이 천천히 숨 쉰다. */
function Breath({ on }: { on: boolean }) {
  const value = useSharedValue(0);
  useEffect(() => {
    if (on) value.set(withDelay(900, withRepeat(withTiming(1, { duration: 700, easing: Easing.bezier(0.37, 0, 0.63, 1) }), -1, true)));
    return () => cancelAnimation(value);
  }, [on, value]);
  const style = useAnimatedStyle(() => ({ opacity: value.get(), transform: [{ scale: 1 + 0.08 * value.get() }] }));
  return (
    <Animated.View style={[styles.breath, style]}>
      <Radial size={142} reach={0.7} opacity={0.45} />
    </Animated.View>
  );
}

const WORD = 'Foldy';
/** 빛 띠(글자 폭의 0.48배)를 나눈 조각 — 가운데로 갈수록 보라. 글자를 오려 내는 라이브러리 없이 그라데이션처럼 보인다. */
const SLICES = ['#25204b', '#433380', '#6146b4', '#7f5ae0', '#7f5ae0', '#6146b4', '#433380', '#25204b'] as const;
const SLICE = 0.48 / SLICES.length;

function Words({ clock, tagline }: { clock: SharedValue<number>; tagline: string }) {
  const [width, setWidth] = useState(0);
  const word = useAnimatedStyle(() => ({ transform: [{ translateY: 47.5 * (1 - sample(SPRING, part(clock.get(), 390, 420))) }] }));
  const tag = useAnimatedStyle(() => {
    const p = EASE_OUT(part(clock.get(), 540, 250));
    return { opacity: p, transform: [{ translateY: 8 * (1 - p) }] };
  });
  return (
    <>
      <View style={styles.wordBox}>
        <Animated.View style={word}>
          <AppText allowFontScaling={false} numberOfLines={1} onLayout={(event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width)} style={styles.word}>
            {WORD}
          </AppText>
          {width > 0 ? SLICES.map((color, i) => <Slice key={i} clock={clock} color={color} index={i} width={width} />) : null}
        </Animated.View>
      </View>
      <Animated.View style={[styles.tagBox, tag]}>
        <AppText style={styles.tag}>{tagline}</AppText>
      </Animated.View>
    </>
  );
}

/** 짧은 쪽의 글자 — 전체 모션이 끝났을 때와 같은 자리 · 같은 모양. 빛 띠 없이 통째로 나온다. */
function SettledWords({ tagline, style }: { tagline: string; style: AnimatedStyle<ViewStyle> }) {
  return (
    <Animated.View style={[styles.settledWords, style]}>
      <View style={styles.wordBox}>
        <AppText allowFontScaling={false} numberOfLines={1} style={styles.word}>
          {WORD}
        </AppText>
      </View>
      <View style={styles.tagBox}>
        <AppText style={styles.tag}>{tagline}</AppText>
      </View>
    </Animated.View>
  );
}

/** 빛 띠의 한 조각 — 창이 글자 위를 지나가고 안의 글자는 제자리에 있다. */
function Slice({ clock, color, index, width }: { clock: SharedValue<number>; color: string; index: number; width: number }) {
  // 웹의 background-position 160% → -60% (바탕 폭 300%)를 글자 폭 단위로 옮긴 값.
  const at = (ms: number) => {
    'worklet';
    return width * (-3.2 + 4.4 * EASE_SWEEP(part(ms, 540, 540)) + 1.2 + index * SLICE);
  };
  const frame = useAnimatedStyle(() => ({ transform: [{ translateX: at(clock.get()) }] }));
  const text = useAnimatedStyle(() => ({ transform: [{ translateX: -at(clock.get()) }] }));
  return (
    <Animated.View style={[styles.slice, { width: width * SLICE + 0.5 }, frame]}>
      <Animated.View style={[{ width: width + 1 }, text]}>
        <AppText allowFontScaling={false} numberOfLines={1} style={[styles.word, { color }]}>
          {WORD}
        </AppText>
      </Animated.View>
    </Animated.View>
  );
}

/** css `radial-gradient(circle, …)` — 반지름은 가장 먼 모서리까지. */
function Radial({ size, reach, opacity }: { size: number; reach: number; opacity: number }) {
  const r = (size / 2) * Math.SQRT2;
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id="r" gradientUnits="userSpaceOnUse" cx={size / 2} cy={size / 2} r={r}>
          <Stop offset={0} stopColor="#b9a0fa" stopOpacity={opacity} />
          <Stop offset={reach} stopColor="#b9a0fa" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width={size} height={size} fill="url(#r)" />
    </Svg>
  );
}

/** 로고 네모의 바탕 — 시스템 시작 화면 그림(scripts/dev/generate-app-icons.mjs)과 같은 그라데이션 · 위쪽 1px 밝은 줄. */
function TileFill() {
  return (
    <Svg width={TILE} height={TILE}>
      <Defs>
        <LinearGradient id="t" gradientUnits="userSpaceOnUse" x1={24.1} y1={-11.25} x2={85.9} y2={121.25}>
          <Stop offset={0} stopColor="#f4eeff" />
          <Stop offset={1} stopColor="#eae0fe" />
        </LinearGradient>
      </Defs>
      <Rect width={TILE} height={TILE} fill="#ffffff" />
      <Rect y={1} width={TILE} height={TILE} rx={28} fill="url(#t)" />
    </Svg>
  );
}

/** 전체 모션의 바탕 — 흰 바탕 위 옅은 보라 두 점. */
function Haze() {
  const { width, height } = useWindowDimensions();
  const spots = [
    { id: 'a', cx: 0.28, cy: 0.22, rx: 0.55, ry: 0.35, color: '#b9a0fa', opacity: 0.16 },
    { id: 'b', cx: 0.82, cy: 0.74, rx: 0.5, ry: 0.4, color: '#d9ccfb', opacity: 0.22 },
  ];
  return (
    <Svg style={StyleSheet.absoluteFill} width={width} height={height}>
      <Defs>
        {spots.map((spot) => (
          <RadialGradient key={spot.id} id={spot.id}>
            <Stop offset={0} stopColor={spot.color} stopOpacity={spot.opacity} />
            <Stop offset={0.7} stopColor={spot.color} stopOpacity={0} />
          </RadialGradient>
        ))}
      </Defs>
      {spots.map((spot) => (
        <Ellipse key={spot.id} cx={spot.cx * width} cy={spot.cy * height} rx={spot.rx * width} ry={spot.ry * height} fill={`url(#${spot.id})`} />
      ))}
    </Svg>
  );
}

const WORD_LINE = 43;
const TAG_LINE = 21;

const styles = StyleSheet.create({
  root: { backgroundColor: ui.background, alignItems: 'center', justifyContent: 'center' },
  /** 높이를 못박는다 — 한 줄 소개가 큰 글자로 커져도 로고 자리(TILE_LIFT)는 그대로다. 위로 30 올린 가운데(웹 `margin-top: -60px`). */
  group: { height: TILE + 28 + WORD_LINE + 8 + TAG_LINE, marginTop: -60, alignItems: 'center' },
  ghost: { alignItems: 'center', justifyContent: 'center' },
  round: { borderRadius: 28 },
  settledWords: { alignItems: 'center' },
  glow: { position: 'absolute', top: -75, width: 260, height: 260, alignSelf: 'center' },
  breath: { position: 'absolute', top: -16, width: 142, height: 142, borderRadius: 44, overflow: 'hidden', alignSelf: 'center' },
  tile: { width: TILE, height: TILE, boxShadow: '0px 24px 48px -22px rgba(91, 43, 214, 0.45)' },
  clip: { overflow: 'hidden' },
  cover: { backgroundColor: ui.primary },
  bar: { position: 'absolute', height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2 },
  line: { position: 'absolute', left: 14, top: 8, width: 26, height: 2.5, borderRadius: 2, backgroundColor: '#efe7ff', transformOrigin: 'left' },
  wordBox: { marginTop: 28, height: WORD_LINE, overflow: 'hidden', paddingHorizontal: 6 },
  /** 앱 글꼴의 가장 굵은 값이 700 이다(웹은 800). */
  word: { fontSize: 36, lineHeight: WORD_LINE, fontWeight: '700', letterSpacing: -1.8, color: ui.ink },
  slice: { position: 'absolute', left: 0, top: 0, height: WORD_LINE, overflow: 'hidden' },
  tagBox: { marginTop: 8 },
  tag: { fontSize: 14, lineHeight: TAG_LINE, color: '#6f6c7c', textAlign: 'center' },
});
