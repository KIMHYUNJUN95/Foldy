// 출근 · 퇴근 완료 — 흰 화면 한 장. 웹 `ClockDone`(attendance-capture.tsx · clock-done.css)과 같은 모습 · 차례. 시각 · 장소는 서버가 준 글자다.
import { useEffect, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useSharedValue, withDelay, withRepeat, withTiming, type SharedValue } from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from 'react-native-svg';

import { fill, type AttendanceCopy } from '../../../i18n/copy';
import { Notice } from '../../../messages/ui/common';
import { AppText } from '../../../ui/AppText';
import { Press } from '../../../ui/Press';
import { MAX_FONT_SCALE } from '../../../ui/tokens';
import { leading, look } from '../../look';
import type { DonePunch } from '../../parse';
import { SPARKS, SPRING, SPRING_BOUNCE, TIMING, done, sampled } from '../captureLook';

const AnimatedPath = Animated.createAnimatedComponent(Path);
const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const EASE_IN_OUT = Easing.bezier(0.77, 0, 0.175, 1);
const spring = (at: number) => {
  'worklet';
  return sampled(SPRING, at);
};
const bounce = (at: number) => {
  'worklet';
  return sampled(SPRING_BOUNCE, at);
};
type Curve = typeof spring | typeof EASE_OUT;

/** 0 → 1 로 한 번. 움직임 줄이기면 처음부터 1. */
function useRun([delay, duration]: readonly [number, number], easing: Curve, reduced: boolean, times = 1): SharedValue<number> {
  const run = useSharedValue(reduced ? 1 : 0);
  useEffect(() => {
    if (reduced) run.set(1);
    else run.set(withDelay(delay, withRepeat(withTiming(1, { duration, easing }), times)));
  }, [delay, duration, easing, reduced, run, times]);
  return run;
}

/** 아래에서 올라오는 한 줄 — 넘치는 몫은 잘린다. */
function Rise({ timing, reach, reduced, children }: { timing: readonly [number, number]; reach: number; reduced: boolean; children: ReactNode }) {
  const run = useRun(timing, spring, reduced);
  const moving = useAnimatedStyle(() => ({ transform: [{ translateY: (1 - run.get()) * reach }] }));
  return (
    <View style={styles.clip}>
      <Animated.View style={moving}>{children}</Animated.View>
    </View>
  );
}

function Spark({ spark, reduced }: { spark: (typeof SPARKS)[number]; reduced: boolean }) {
  const run = useRun([TIMING.spark[0] + spark.delay, TIMING.spark[1]], EASE_OUT, reduced);
  const moving = useAnimatedStyle(() => {
    const at = run.get();
    return { opacity: at < 0.12 ? at / 0.12 : (1 - at) / 0.88, transform: [{ translateX: spark.x * at }, { translateY: spark.y * at }, { scale: 0.5 + 0.1 * at }] };
  });
  const { size, color } = spark;
  return <Animated.View style={[styles.spark, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }, moving]} />;
}

function Dot({ first, reduced }: { first: boolean; reduced: boolean }) {
  const pop = useRun(TIMING.dot, bounce, reduced);
  const ring = useRun(TIMING.ring, EASE_OUT, reduced);
  const check = useRun(TIMING.check, EASE_OUT, reduced);
  const dot = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + 0.4 * pop.get() }] }));
  const halo = useAnimatedStyle(() => ({ opacity: ring.get() === 0 ? 0 : 0.5 * (1 - ring.get()), transform: [{ scale: 1 + 2.2 * ring.get() }] }));
  const drawn = useAnimatedProps(() => ({ strokeDashoffset: 24 * (1 - check.get()) }));
  return (
    <View style={styles.dotBox}>
      <Animated.View style={[styles.ring, halo]} />
      <Animated.View style={[styles.dot, dot]}>
        <Svg width={26} height={26} viewBox="0 0 24 24" fill="none">
          <AnimatedPath d="M5 12.5l4.5 4.5L19 7.5" stroke="#ffffff" strokeWidth={2.8} strokeLinecap="round" strokeLinejoin="round" strokeDasharray={24} animatedProps={drawn} />
        </Svg>
      </Animated.View>
      {first ? SPARKS.map((spark, index) => <Spark key={index} spark={spark} reduced={reduced} />) : null}
    </View>
  );
}

/** 이름 아래 보라 밑줄. */
function Underline({ reduced }: { reduced: boolean }) {
  const run = useRun(TIMING.underline, EASE_IN_OUT, reduced);
  const drawn = useAnimatedProps(() => ({ strokeDashoffset: 100 * (1 - run.get()) }));
  return (
    <Svg style={styles.underline} viewBox="0 0 100 10" preserveAspectRatio="none">
      <AnimatedPath d="M2 7 C 30 3, 60 3, 98 6" fill="none" stroke={done.spark} strokeWidth={3} strokeLinecap="round" strokeDasharray={100} animatedProps={drawn} />
    </Svg>
  );
}

function Track({ t, punch, reduced }: { t: AttendanceCopy; punch: DonePunch; reduced: boolean }) {
  const bar = useRun(TIMING.bar, EASE_IN_OUT, reduced);
  const start = useRun(TIMING.start, bounce, reduced);
  const ring = useRun(TIMING.startRing, EASE_OUT, reduced, 2);
  const grown = useAnimatedStyle(() => ({ transform: [{ scaleX: bar.get() }] }));
  const popped = useAnimatedStyle(() => ({ transform: [{ scale: 0.6 + 0.4 * start.get() }] }));
  const halo = useAnimatedStyle(() => ({ opacity: ring.get() === 0 ? 0 : 0.5 * (1 - ring.get()), transform: [{ scale: 1 + 2.2 * ring.get() }] }));
  const out = punch.mode === 'out';
  return (
    <View style={styles.track}>
      <View style={styles.bar}>
        <Animated.View style={[StyleSheet.absoluteFill, styles.grow, grown]}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
                <Stop offset="0" stopColor={done.barFrom} />
                <Stop offset="1" stopColor={done.primary} />
              </LinearGradient>
            </Defs>
            <Rect width="100%" height="100%" rx={1} fill="url(#bar)" />
          </Svg>
        </Animated.View>
      </View>
      <Animated.View style={[styles.start, popped]}>
        <Animated.View style={[styles.startRing, halo]} />
      </Animated.View>
      <View style={styles.trackText}>
        <AppText style={styles.small}>{fill(out ? t.cinTrackOut : t.cinTrackIn, { time: punch.timeLabel })}</AppText>
        <AppText style={[styles.small, styles.right]}>{out ? t.cinDayDone : t.cinRecording}</AppText>
      </View>
    </View>
  );
}

type Props = { t: AttendanceCopy; punch: DonePunch; userName: string; date: string | null; top: number; bottom: number; reduced: boolean; onHome: () => void };

export function ClockDone({ t, punch, userName, date, top, bottom, reduced, onHome }: Props) {
  const { width, height } = useWindowDimensions();
  const first = punch.firstEver;
  const title = punch.mode === 'out' ? t.resultOutTitle : t.resultInTitle;
  const place = [punch.siteName, date].filter(Boolean).join(' · ');
  const open = useRun(TIMING.open, EASE_IN_OUT, reduced);
  const meta = useRun(TIMING.meta, EASE_OUT, reduced);
  const button = useRun(TIMING.button, spring, reduced);
  // 흰 원이 (가로 가운데, 위에서 30%)에서 퍼진다 — 가장 먼 모서리까지 덮는 크기.
  const reach = Math.hypot(width / 2, height * 0.7) + 2;
  const opened = useAnimatedStyle(() => ({ transform: [{ scale: open.get() }] }));
  const faded = useAnimatedStyle(() => ({ opacity: meta.get(), transform: [{ translateY: 8 * (1 - meta.get()) }] }));
  const lifted = useAnimatedStyle(() => ({ opacity: Math.min(1, button.get()), transform: [{ translateY: 16 * (1 - button.get()) }] }));
  const [padTop, padBottom] = [Math.max(24, top), Math.max(24, bottom)];
  // 큰 시각은 좁은 폰 · 큰 글자에서 줄을 넘지 않을 만큼만 커진다.
  const timeScale = Math.max(1, Math.min(MAX_FONT_SCALE, (width - 56) / (done.time * 2.8)));
  const digits = first ? TIMING.digitsFirst : TIMING.digits;
  return (
    <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
      <Animated.View style={[styles.circle, { left: width / 2 - reach, top: height * 0.3 - reach, width: reach * 2, height: reach * 2, borderRadius: reach }, opened]} />
      <ScrollView scrollsToTop={false} bounces={false} showsVerticalScrollIndicator={false} contentContainerStyle={[styles.page, { paddingTop: padTop, paddingBottom: padBottom }]}>
        <View accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden style={[styles.top, { marginTop: Math.max(0, height * 0.3 - 28 - padTop) }]}>
          <Dot first={first} reduced={reduced} />
        </View>
        <Notice text={[first ? t.cinWelcome : title, punch.timeLabel, place].join(', ')} style={styles.body}>
          <Rise timing={TIMING.line1} reach={30} reduced={reduced}>
            <AppText accessibilityRole="header" style={styles.kicker}>
              {first ? t.cinWelcome : title}
            </AppText>
          </Rise>
          {first ? (
            <>
              <View style={styles.name}>
                <Rise timing={TIMING.line2} reach={48} reduced={reduced}>
                  <View style={styles.nameBox}>
                    <AppText style={styles.welcome}>{fill(t.cinName, { name: userName })}</AppText>
                    <Underline reduced={reduced} />
                  </View>
                </Rise>
              </View>
              <Rise timing={TIMING.line3} reach={48} reduced={reduced}>
                <AppText style={styles.welcome}>{t.cinTogether}</AppText>
              </Rise>
            </>
          ) : null}
          <View accessible accessibilityLabel={punch.timeLabel} style={[styles.time, first && styles.timeFirst]}>
            {punch.timeLabel.split('').map((char, index) => (
              <Rise key={index} timing={[digits[0] + index * TIMING.digitStep, digits[1]]} reach={done.time * 1.35 * timeScale} reduced={reduced}>
                <AppText maxFontSizeMultiplier={timeScale} style={[styles.digit, char === ':' && styles.colon]}>
                  {char}
                </AppText>
              </Rise>
            ))}
          </View>
          <Animated.View style={faded}>
            <AppText style={styles.meta}>
              {punch.siteName ? <AppText style={styles.site}>{punch.siteName}</AppText> : null}
              {punch.siteName && date ? ' · ' : ''}
              {date}
            </AppText>
            <Track t={t} punch={punch} reduced={reduced} />
          </Animated.View>
        </Notice>
        <Animated.View style={[styles.foot, lifted]}>
          <Press accessibilityRole="button" onPress={onHome} contentStyle={styles.button}>
            <AppText style={styles.buttonText}>{t.resultConfirm}</AppText>
          </Press>
        </Animated.View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  circle: { position: 'absolute', backgroundColor: '#ffffff' },
  page: { flexGrow: 1, paddingHorizontal: 28 },
  top: { alignItems: 'center' },
  dotBox: { width: 56, height: 56, alignItems: 'center', justifyContent: 'center' },
  ring: { ...StyleSheet.absoluteFill, borderRadius: 28, borderWidth: 1.5, borderColor: done.ring },
  dot: { width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: done.dot, boxShadow: '0 10px 24px -10px rgba(34, 160, 107, .75)' },
  spark: { position: 'absolute' },
  body: { width: '100%', maxWidth: 440, alignSelf: 'center', marginTop: 40 },
  clip: { overflow: 'hidden', alignSelf: 'flex-start' },
  kicker: { ...leading(14), fontWeight: '600', color: done.kicker },
  name: { marginTop: 6 },
  nameBox: { paddingBottom: 6 },
  welcome: { fontSize: 26, lineHeight: 34, fontWeight: '700', letterSpacing: -1.04, color: look.ink },
  underline: { position: 'absolute', left: -2, right: -2, bottom: 0, height: 10 },
  // 웹은 줄 높이 1 — 글꼴 높이(1.3)만큼 주고 넘치는 몫은 위아래에서 뺀다.
  time: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 10 - 13, marginBottom: -12 },
  timeFirst: { marginTop: 18 - 13 },
  // 웹은 굵기 300 — 앱 글꼴에는 400 부터 있어 가장 가까운 400 으로 그린다.
  digit: { fontSize: done.time, lineHeight: Math.ceil(done.time * 1.3), fontWeight: '400', letterSpacing: -4.2, fontVariant: ['tabular-nums'], color: look.ink },
  colon: { color: done.colon, marginHorizontal: 2 },
  meta: { ...leading(15), marginTop: 12, color: look.muted },
  site: { fontWeight: '600', color: look.ink },
  track: { marginTop: 34, minHeight: 30 },
  bar: { position: 'absolute', left: 0, right: 0, top: 7, height: 2, borderRadius: 1, backgroundColor: done.bar },
  grow: { transformOrigin: 'left' },
  start: { position: 'absolute', left: -1, top: 3, width: 10, height: 10, borderRadius: 5, backgroundColor: done.primary },
  startRing: { ...StyleSheet.absoluteFill, borderRadius: 5, borderWidth: 2, borderColor: done.spark },
  trackText: { marginTop: 20, flexDirection: 'row', justifyContent: 'space-between', gap: 12 },
  small: { ...leading(12), flexShrink: 1, color: look.faint },
  right: { textAlign: 'right' },
  foot: { width: '100%', maxWidth: 440, alignSelf: 'center', marginTop: 'auto', paddingTop: 24 },
  button: { minHeight: 54, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: done.primary, boxShadow: '0 14px 28px -16px rgba(91, 43, 214, .8)' },
  buttonText: { fontSize: 16, fontWeight: '600', color: '#ffffff', textAlign: 'center' },
});
