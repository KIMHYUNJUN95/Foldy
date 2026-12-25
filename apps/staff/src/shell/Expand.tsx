// 접고 펼치는 자리 — 안쪽은 본래 높이로 두고 바깥 높이만 움직여 잘라 보인다(웹 `.mm__sub`).
import { useCallback, useEffect, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { EASE_PANEL } from '../core/reveal';
import { useReducedMotion } from '../ui/Press';

/** 웹 `--dur-expand`. */
export const EXPAND_MS = 300;

export function Expand({ open, onExpanded, children }: { open: boolean; onExpanded: () => void; children: ReactNode }) {
  const reduced = useReducedMotion();
  const content = useSharedValue(0);
  const shown = useSharedValue(open ? 1 : 0);
  const done = useRef(onExpanded);
  useEffect(() => {
    done.current = onExpanded;
  }, [onExpanded]);
  const finish = useCallback(() => done.current(), []);
  const first = useRef(true);

  useEffect(() => {
    const quiet = first.current;
    first.current = false;
    if (quiet) return;
    shown.set(
      withTiming(open ? 1 : 0, { duration: reduced ? 0 : EXPAND_MS, easing: Easing.bezier(...EASE_PANEL) }, (finished) => {
        if (finished && open) scheduleOnRN(finish);
      }),
    );
  }, [finish, open, reduced, shown]);

  const box = useAnimatedStyle(() => ({ height: content.get() * shown.get() }));
  return (
    <Animated.View
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
      pointerEvents={open ? 'auto' : 'none'}
      style={[styles.clip, box]}
    >
      <View onLayout={(event) => content.set(event.nativeEvent.layout.height)} style={styles.content}>
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  clip: { overflow: 'hidden' },
  content: { position: 'absolute', top: 0, left: 0, right: 0 },
});
