// 네이티브 화면 위에 떠 있는 유라 — 웹 화면의 유라(src/components/ai/yura-float-layer.tsx)와 같은 그림 · 크기 · 자리.
// 누르면 동반 웹 화면이 웹과 똑같은 유라 창을 연다. 꾹(0.25초) 눌러 끌면 자리를 옮긴다. 판정은 core/yura.ts, 설계는 23a §7-29.
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureDetector, GestureHandlerRootView, useCompetingGestures, usePanGesture, useTapGesture } from 'react-native-gesture-handler';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { SvgXml } from 'react-native-svg';
import { scheduleOnRN } from 'react-native-worklets';

import { YURA_HOLD_MS, yuraHomeAt, yuraOpensAgain, yuraPoint, type YuraBox, type YuraHome } from '../core/yura';
import { haptic } from '../shell/haptic';
import { useReducedMotion } from '../ui/Press';
import { yuraArt } from './yuraArt.generated';

const EASE = Easing.out(Easing.cubic);
const IN = { duration: 180, easing: EASE };
const OUT = { duration: 120, easing: EASE };
const PRESS_IN = { duration: 100, easing: EASE };
const PRESS_OUT = { duration: 160, easing: EASE };
const MOVE = { duration: 220, easing: EASE };

type Props = {
  box: YuraBox;
  /** 놓아 둔 자리 — null 이면 처음 자리(오른쪽 아래). */
  home: YuraHome | null;
  /** 지금 보이는가 — 아니면 옅어지며 사라지고, 누를 수도 읽힐 수도 없다. */
  shown: boolean;
  /** 기다리는 손님이 있을 때의 얼굴. */
  alert: boolean;
  label: string;
  onOpen: () => void;
  onMove: (home: YuraHome) => void;
};

export function YuraFloat({ box, home, shown, alert, label, onOpen, onMove }: Props) {
  const reduced = useReducedMotion();
  const point = yuraPoint(box, home);
  const x = useSharedValue(point.x);
  const y = useSharedValue(point.y);
  const from = useSharedValue({ x: point.x, y: point.y });
  const show = useSharedValue(shown ? 1 : 0);
  const press = useSharedValue(0);
  const held = useSharedValue(0);

  useEffect(() => {
    show.set(withTiming(shown ? 1 : 0, shown ? IN : OUT));
  }, [shown, show]);

  // 화면을 돌리거나 유라 창에서 자리를 바꾸면 그 자리로 간다. 숨어 있는 동안은 움직임 없이 옮겨 둔다.
  const wasShown = useRef(shown);
  useEffect(() => {
    const glide = wasShown.current && shown && !reduced;
    wasShown.current = shown;
    x.set(glide ? withTiming(point.x, MOVE) : point.x);
    y.set(glide ? withTiming(point.y, MOVE) : point.y);
  }, [point.x, point.y, shown, reduced, x, y]);

  // 손짓과 접근성 동작이 한 번의 누름에 함께 와도(VoiceOver 두 번 탭) 한 번만 연다.
  const openedAt = useRef<number | null>(null);
  const open = () => {
    const now = Date.now();
    if (!yuraOpensAgain(openedAt.current, now)) return;
    openedAt.current = now;
    onOpen();
  };
  const lifted = () => haptic('light');
  const dropped = (px: number, py: number) => onMove(yuraHomeAt(box, { x: px, y: py }));

  const tap = useTapGesture({
    enabled: shown,
    maxDuration: YURA_HOLD_MS,
    onBegin: () => {
      'worklet';
      press.set(withTiming(1, PRESS_IN));
    },
    onActivate: () => {
      'worklet';
      scheduleOnRN(open);
    },
    onFinalize: () => {
      'worklet';
      press.set(withTiming(0, PRESS_OUT));
    },
  });
  // 한 손가락만 — 끄는 중에 다른 손가락이 닿아도 유라가 튀지 않는다.
  const drag = usePanGesture({
    enabled: shown,
    maxPointers: 1,
    activateAfterLongPress: YURA_HOLD_MS,
    onActivate: () => {
      'worklet';
      from.set({ x: x.get(), y: y.get() });
      held.set(withTiming(1, PRESS_OUT));
      scheduleOnRN(lifted);
    },
    onUpdate: (event) => {
      'worklet';
      const start = from.get();
      x.set(Math.min(Math.max(start.x + event.translationX, box.minX), box.maxX));
      y.set(Math.min(Math.max(start.y + event.translationY, box.minY), box.maxY));
    },
    onDeactivate: (event) => {
      'worklet';
      held.set(withTiming(0, PRESS_OUT));
      if (event.canceled) {
        const start = from.get();
        x.set(withTiming(start.x, MOVE));
        y.set(withTiming(start.y, MOVE));
      } else scheduleOnRN(dropped, x.get(), y.get());
    },
  });
  const gesture = useCompetingGestures(drag, tap);

  const place = useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }, { translateY: y.get() }] }));
  // 움직임 줄이기: 크기는 그대로, 옅어지기만.
  const body = useAnimatedStyle(() => ({
    opacity: show.get() * (reduced ? 1 - 0.3 * press.get() : 1),
    transform: [{ scale: reduced ? 1 : (0.9 + 0.1 * show.get()) * (1 - 0.04 * press.get() + 0.06 * held.get()) }],
  }));

  return (
    <GestureHandlerRootView style={StyleSheet.absoluteFill} pointerEvents="box-none">
      <Animated.View
        style={[styles.spot, { width: box.size, height: box.size }, place]}
        pointerEvents={shown ? 'box-none' : 'none'}
        accessibilityElementsHidden={!shown}
        importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      >
        <GestureDetector gesture={gesture}>
          <Animated.View
            testID="yura-float"
            style={[styles.fill, body]}
            accessible
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityActions={[{ name: 'activate' }]}
            onAccessibilityAction={(event) => {
              if (shown && event.nativeEvent.actionName === 'activate') open();
            }}
          >
            <View pointerEvents="none" style={styles.fill}>
              <SvgXml xml={alert ? yuraArt.alert : yuraArt.idle} width={box.size} height={box.size} />
            </View>
          </Animated.View>
        </GestureDetector>
      </Animated.View>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  spot: { position: 'absolute', left: 0, top: 0 },
  fill: { flex: 1 },
});
