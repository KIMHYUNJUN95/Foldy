// 메뉴 열기 — 메뉴는 뒤에 있고, 본문 전체(상태 줄 자리 · 웹 화면 · 탭 바)가 카드처럼 오른쪽으로 밀리며 작아진다(웹 reveal.css).
// 본문은 늘 같은 부모 아래 있고 transform · 모서리 · 막만 바뀐다 — 여닫아도 웹 화면은 다시 만들어지거나 다시 읽히지 않는다.
// 손짓: 햄버거를 잡고 끌어 열기 · 열린 동안 어디서나 끌어 닫기. 판정과 치수는 core/reveal.ts.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { EASE_PANEL, MENU_CLOSE_MS, MENU_OPEN_MS, STILL_MS, dragIntent, menuRelease, revealShape, type Motion } from '../core/reveal';
import { useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { haptic } from './haptic';

const BlockDrag = createContext<() => void>(() => undefined);

/** 이 자리에서 시작한 손짓은 메뉴를 끌지 않는다(글자 입력칸의 `onTouchStart` 에 단다). */
export const useBlockMenuDrag = () => useContext(BlockDrag);

type Props = {
  open: boolean;
  /** 사이드바가 있는 폭에서는 끈다 — 바로 닫힌 자리로 간다. */
  enabled: boolean;
  /** 이 자리(화면 좌표)가 끌어서 여는 손잡이인가. */
  onHandle: (x: number, y: number) => boolean;
  menu: ReactNode;
  children: ReactNode;
  closeLabel: string;
  onOpen: () => void;
  onClose: () => void;
};

type Drag = {
  phase: 'idle' | 'pending' | 'dragging';
  startX: number;
  startY: number;
  origin: number;
  offset: number;
  peak: number;
  lastX: number;
  lastAt: number;
  velocity: number;
  /** 움직이던 중에 잡아 멈춰 세웠다 — 끌지 않고 놓으면 가던 길을 마저 간다. */
  frozen: boolean;
};

const IDLE: Drag = { phase: 'idle', startX: 0, startY: 0, origin: 0, offset: 0, peak: 0, lastX: 0, lastAt: 0, velocity: 0, frozen: false };

/** 누르기 · 뒤로로 여닫을 때. */
const plain = (next: boolean): Motion => ({ duration: next ? MENU_OPEN_MS : MENU_CLOSE_MS, bezier: EASE_PANEL });

export function Reveal({ open, enabled, onHandle, menu, children, closeLabel, onOpen, onClose }: Props) {
  const { width: windowWidth } = useWindowDimensions();
  const reduced = useReducedMotion();
  const { width, scale, shade } = revealShape(windowWidth);
  const progress = useSharedValue(0);
  const drag = useRef<Drag>({ ...IDLE });
  const blocked = useRef(false);
  /** 지금 도는 움직임의 번호 — 0 이면 멈춰 있다. */
  const moving = useRef(0);
  const turns = useRef(0);
  /** 손을 놓아 여닫을 때의 시간 · 곡선. 다음 움직임 한 번에만 쓴다. */
  const release = useRef<Motion | null>(null);
  const [lifted, setLifted] = useState(open);
  if (open && !lifted) setLifted(true);

  const settled = useCallback((turn: number, opened: boolean) => {
    if (moving.current !== turn) return;
    moving.current = 0;
    if (!opened) setLifted(false);
  }, []);

  const go = useCallback(
    (next: boolean, motion: Motion) => {
      const turn = (turns.current += 1);
      moving.current = turn;
      progress.set(
        withTiming(next ? 1 : 0, { duration: reduced || !enabled ? 0 : motion.duration, easing: Easing.bezier(...motion.bezier) }, (finished) => {
          if (finished) scheduleOnRN(settled, turn, next);
        }),
      );
    },
    [enabled, progress, reduced, settled],
  );

  useEffect(() => {
    const next = open && enabled;
    const motion = release.current ?? plain(next);
    release.current = null;
    drag.current.phase = 'idle';
    go(next, motion);
  }, [enabled, go, open]);

  /** 끌기를 그만둔다 — 가던(또는 있던) 자리로 돌아간다. */
  const cancel = () => {
    const d = drag.current;
    const back = d.phase === 'dragging' || (d.phase === 'pending' && d.frozen);
    d.phase = 'idle';
    d.frozen = false;
    if (back) go(open, plain(open));
  };

  const start = ({ nativeEvent }: GestureResponderEvent) => {
    blocked.current = false;
    const d = drag.current;
    if (d.phase !== 'idle') cancel();
    const { pageX, pageY, timestamp, touches } = nativeEvent;
    if (!enabled || touches.length > 1 || (!open && !onHandle(pageX, pageY))) return false;
    let origin = open ? width : 0;
    let frozen = false;
    if (moving.current) {
      // 움직이는 중에 잡으면 목적지가 아니라 지금 보이는 자리에서 이어 간다.
      const now = progress.get();
      progress.set(now);
      moving.current = 0;
      origin = now * width;
      frozen = true;
    }
    drag.current = { ...IDLE, phase: 'pending', startX: pageX, startY: pageY, origin, lastX: pageX, lastAt: timestamp, frozen };
    return false;
  };

  const claim = ({ nativeEvent }: GestureResponderEvent) => {
    const d = drag.current;
    if (d.phase !== 'pending') return false;
    if (blocked.current || nativeEvent.touches.length > 1) {
      cancel();
      return false;
    }
    const intent = dragIntent(open, nativeEvent.pageX - d.startX, nativeEvent.pageY - d.startY);
    if (intent === 'wait') return false;
    if (intent === 'cancel') {
      cancel();
      return false;
    }
    d.phase = 'dragging';
    setLifted(true);
    Keyboard.dismiss();
    return true;
  };

  const move = ({ nativeEvent }: GestureResponderEvent) => {
    const d = drag.current;
    if (d.phase !== 'dragging') return;
    if (nativeEvent.touches.length > 1) return cancel();
    const { pageX, timestamp } = nativeEvent;
    if (timestamp > d.lastAt) d.velocity = (pageX - d.lastX) / (timestamp - d.lastAt);
    d.lastX = pageX;
    d.lastAt = timestamp;
    d.offset = pageX - d.startX;
    d.peak = Math.max(d.peak, d.offset * (open ? -1 : 1));
    progress.set(Math.min(1, Math.max(0, (d.origin + d.offset) / width)));
  };

  const end = ({ nativeEvent }: GestureResponderEvent) => {
    const d = drag.current;
    if (d.phase !== 'dragging') return;
    d.phase = 'idle';
    const velocity = nativeEvent.timestamp - d.lastAt > STILL_MS ? 0 : d.velocity;
    const result = menuRelease({ open, width, origin: d.origin, offset: d.offset, peak: d.peak, velocity });
    if (!result.commit) return go(open, result.motion);
    haptic('light');
    release.current = result.motion;
    if (result.open) onOpen();
    else onClose();
  };

  const menuStyle = useAnimatedStyle(() => ({ transform: [{ translateX: -14 + 14 * progress.get() }] }));
  const pageStyle = useAnimatedStyle(() => ({
    borderRadius: 28 * progress.get(),
    transform: [{ translateX: width * progress.get() }, { scale: 1 - scale * progress.get() }],
  }));
  const clipStyle = useAnimatedStyle(() => ({ borderRadius: 28 * progress.get() }));
  const shadeStyle = useAnimatedStyle(() => ({ opacity: shade * progress.get() }));
  const block = useMemo(() => () => void (blocked.current = true), []);

  return (
    <View
      style={styles.root}
      onStartShouldSetResponderCapture={start}
      onMoveShouldSetResponderCapture={claim}
      onResponderMove={move}
      onResponderRelease={end}
      onResponderTerminate={cancel}
      onResponderTerminationRequest={() => false}
      // 끌기로 이어지지 않은 손짓은 여기서 끝난다(끌기는 위의 놓기가 맡는다).
      onTouchEnd={() => drag.current.phase === 'pending' && cancel()}
      onTouchCancel={() => drag.current.phase === 'pending' && cancel()}
    >
      <BlockDrag.Provider value={block}>
        <Animated.View
          accessibilityElementsHidden={!open}
          importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
          onAccessibilityEscape={onClose}
          pointerEvents={open ? 'auto' : 'none'}
          style={[styles.menu, { width }, menuStyle]}
        >
          {menu}
        </Animated.View>
        <Animated.View style={[styles.page, lifted && styles.lifted, pageStyle]}>
          <Animated.View style={[styles.clip, clipStyle]}>
            {/* `collapsable={false}` — 여닫을 때 읽기 속성이 바뀌어도 아래 웹 화면이 네이티브에서 떨어지지 않는다. */}
            <View
              collapsable={false}
              accessibilityElementsHidden={open}
              importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
              style={styles.fill}
            >
              {children}
            </View>
            <Animated.View
              accessibilityElementsHidden={!open}
              importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
              pointerEvents={open ? 'auto' : 'none'}
              style={[StyleSheet.absoluteFill, styles.shade, shadeStyle]}
            >
              <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={styles.fill} />
            </Animated.View>
          </Animated.View>
        </Animated.View>
      </BlockDrag.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  fill: { flex: 1 },
  menu: { position: 'absolute', top: 0, bottom: 0, left: 0 },
  page: { flex: 1, backgroundColor: ui.background, transformOrigin: 'left center' },
  lifted: { boxShadow: '-6px 6px 32px #26204226' },
  clip: { flex: 1, overflow: 'hidden', backgroundColor: ui.background },
  shade: { backgroundColor: '#19172c' },
});
