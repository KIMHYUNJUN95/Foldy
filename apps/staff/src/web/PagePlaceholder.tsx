// 웹 화면의 첫 문서가 보이기 전 자리 표시 — 웹 셸(mobile-shell.tsx)의 머리 줄 · 본문 여백과 같은 자리라, 걷힐 때 머리가 움직이지 않는다.
// 금방 열리면 보이지 않는다. 흐려지기만 하고(움직임 없음) 반짝이지 않는다. 언제 걷는지는 core/pagePainted.ts.
import { Bell } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, ReduceMotion, useAnimatedStyle, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { Hamburger } from '../shell/Hamburger';
import { AppText } from '../ui/AppText';
import { ui } from '../ui/tokens';

const WAIT_MS = 200;
const IN_MS = 200;
const OUT_MS = 160;
const EASE_OUT = [0.23, 1, 0.32, 1] as const;

type Props = {
  waiting: boolean;
  label: string;
  initial: string;
  /** 앱이 레일 · 사이드바를 그리는 중 — 웹도 메뉴 단추들을 숨긴다. */
  rail: boolean;
  /** 웹 화면의 폭이 웹의 `fold:`(600) 이상 — 머리 줄이 없고 본문은 가운데 760. */
  wide: boolean;
  /** 아래에 비워 둘 높이 — 네이티브 화면은 하단 탭을 화면 안에 그리므로, 걷히는 동안 탭을 덮지 않는다. */
  bottom: number;
};

export function PagePlaceholder({ waiting, label, initial, rail, wide, bottom }: Props) {
  const opacity = useSharedValue(0);
  const [gone, setGone] = useState(!waiting);
  if (waiting && gone) setGone(false);

  useEffect(() => {
    // 흐려지기뿐이라 움직임 줄이기에서도 그대로 쓴다. 줄이기를 따르게 두면 기다림까지 건너뛰어 빠른 화면에서 번쩍인다.
    const timing = (to: number, duration: number, done?: () => void) =>
      withTiming(to, { duration, easing: Easing.bezier(...EASE_OUT), reduceMotion: ReduceMotion.Never }, (finished) => {
        'worklet';
        if (finished && done) scheduleOnRN(done);
      });
    if (waiting) opacity.set(withDelay(WAIT_MS, timing(1, IN_MS), ReduceMotion.Never));
    else opacity.set(timing(0, OUT_MS, () => setGone(true)));
  }, [opacity, waiting]);

  const fade = useAnimatedStyle(() => ({ opacity: opacity.get() }));
  if (gone) return null;
  return (
    <Animated.View
      accessible={waiting}
      accessibilityElementsHidden={!waiting}
      importantForAccessibility={waiting ? 'yes' : 'no-hide-descendants'}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, styles.root, { bottom }, fade]}
    >
      {rail || wide ? null : (
        <View style={styles.bar}>
          <View style={styles.button}>
            <Hamburger color={ui.ink} size={20} />
          </View>
          <View style={styles.actions}>
            <View style={styles.button}>
              <Bell color="#3a3746" size={21} />
            </View>
            <View style={styles.button}>
              <View style={styles.avatar}>
                <AppText maxFontSizeMultiplier={1.2} style={styles.avatarText}>
                  {initial}
                </AppText>
              </View>
            </View>
          </View>
        </View>
      )}
      <View style={wide ? styles.wide : styles.phone}>
        <View style={styles.column}>
          <View style={[styles.bone, styles.title]} />
          {[0, 1, 2, 3].map((index) => (
            <View key={index} style={styles.row}>
              <View style={[styles.bone, { width: index % 2 === 0 ? '38%' : '30%' }]} />
              <View style={[styles.bone, { width: index % 3 === 0 ? '82%' : '68%' }]} />
              <View style={[styles.bone, { width: '46%' }]} />
            </View>
          ))}
        </View>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  root: { backgroundColor: ui.background, overflow: 'hidden' },
  // 웹 머리 줄 — 높이 64 안에서 위 8 부터 48 짜리 줄. 메뉴 단추는 왼쪽 16, 내 정보 동그라미는 오른쪽 22 에서 끝난다.
  bar: { position: 'absolute', top: 8, left: 0, right: 0, height: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 17 },
  actions: { flexDirection: 'row' },
  button: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#5a30cf' },
  phone: { paddingTop: 84, paddingHorizontal: 20 },
  wide: { paddingTop: 24, paddingHorizontal: 28 },
  column: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  title: { width: 132, height: 28, borderRadius: 8, marginTop: 6, marginBottom: 20 },
  row: { paddingVertical: 14, gap: 8 },
  bone: { height: 10, borderRadius: 5, backgroundColor: '#f4f4f7' },
});
