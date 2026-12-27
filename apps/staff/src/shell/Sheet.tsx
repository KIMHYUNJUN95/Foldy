// 앱 틀의 아래 시트 — 웹 BottomSheet(src/components/shell/bottom-sheet.tsx)와 같은 모양 · 움직임.
// 막 누르기 · 손잡이나 제목을 끌어내리기 · Android 뒤로(셸이 맡음)로 닫는다. 넓은 태블릿은 가운데 카드.
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';

import { EASE_PANEL, SHEET_CLOSE_MS, SHEET_OPEN_MS, STILL_MS, sheetRelease, type Motion } from '../core/reveal';
import { useReducedMotion } from '../ui/Press';
import { metrics, ui } from '../ui/tokens';
import { useScrollTopLayer } from './scrollTopLayers';

const HANDLE = 44;
/** 태블릿 카드는 화면 밖이 아니라 조금 아래에서 올라온다. */
const CARD_RISE = 40;

type Props = {
  open: boolean;
  centred: boolean;
  topInset: number;
  bottomInset: number;
  closeLabel: string;
  onClose: () => void;
  /** 다 내려갔다 — 부른 쪽이 내용을 치운다. */
  onClosed: () => void;
  header: ReactNode;
  children: ReactNode;
};

export function Sheet({ open, centred, topInset, bottomInset, closeLabel, onClose, onClosed, header, children }: Props) {
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const scrollsToTop = useScrollTopLayer(open);
  const bottom = centred ? 20 : Math.max(20, bottomInset);
  const room = (centred ? height * 0.86 : Math.min(height * 0.94, height - topInset)) - HANDLE - bottom;
  /** 내용의 본래 높이 — 재기 전에는 그리지 않는다. */
  const [content, setContent] = useState(0);
  const body = Math.min(content, room);
  const full = HANDLE + body + bottom;
  const ready = content > 0;

  const y = useSharedValue(height);
  const scrim = useSharedValue(0);
  const bodyHeight = useSharedValue(0);
  const release = useRef<Motion | null>(null);
  const shownOnce = useRef(false);
  const drag = useRef({ startY: 0, lastY: 0, lastAt: 0, velocity: 0, offset: 0, active: false });

  const travel = useCallback(
    (to: number, dim: number, motion: Motion, done?: () => void) => {
      const config = { duration: reduced ? 0 : motion.duration, easing: Easing.bezier(...motion.bezier) };
      scrim.set(withTiming(dim, config));
      y.set(
        withTiming(to, config, (finished) => {
          if (finished && done) scheduleOnRN(done);
        }),
      );
    },
    [reduced, scrim, y],
  );

  // 처음 재면 그 높이만큼 아래에서 올라오고, 내용이 바뀌면(빠른 실행 → 탭 편집) 높이가 부드럽게 따라간다.
  useEffect(() => {
    if (!ready) return;
    bodyHeight.set(shownOnce.current && !reduced ? withTiming(body, { duration: SHEET_CLOSE_MS, easing: Easing.bezier(...EASE_PANEL) }) : body);
  }, [body, bodyHeight, ready, reduced]);

  const distance = useRef(full);
  useEffect(() => {
    distance.current = full;
  }, [full]);

  const closed = useRef(onClosed);
  useEffect(() => {
    closed.current = onClosed;
  }, [onClosed]);
  const finish = useCallback(() => closed.current(), []);

  useEffect(() => {
    if (!open) {
      const motion = release.current;
      release.current = null;
      const to = centred && !motion ? CARD_RISE : centred ? height : distance.current;
      travel(to, 0, motion ?? { duration: SHEET_CLOSE_MS, bezier: EASE_PANEL }, finish);
      return;
    }
    if (!ready) return;
    if (!shownOnce.current) {
      shownOnce.current = true;
      y.set(centred ? CARD_RISE : distance.current);
    }
    travel(0, 1, { duration: SHEET_OPEN_MS, bezier: EASE_PANEL });
  }, [centred, finish, height, open, ready, travel, y]);

  const dragHandlers = {
    onStartShouldSetResponder: ({ nativeEvent }: GestureResponderEvent) => {
      if (!open || nativeEvent.touches.length > 1) return false;
      drag.current = { startY: nativeEvent.pageY, lastY: nativeEvent.pageY, lastAt: nativeEvent.timestamp, velocity: 0, offset: 0, active: true };
      return true;
    },
    onResponderTerminationRequest: () => false,
    onResponderMove: ({ nativeEvent }: GestureResponderEvent) => {
      const d = drag.current;
      if (!d.active) return;
      const { pageY, timestamp } = nativeEvent;
      if (timestamp > d.lastAt) d.velocity = (pageY - d.lastY) / (timestamp - d.lastAt);
      d.lastY = pageY;
      d.lastAt = timestamp;
      d.offset = Math.max(0, pageY - d.startY);
      y.set(d.offset);
      scrim.set(1 - 0.5 * Math.min(1, d.offset / full));
    },
    onResponderRelease: ({ nativeEvent }: GestureResponderEvent) => {
      const d = drag.current;
      if (!d.active) return;
      d.active = false;
      const velocity = nativeEvent.timestamp - d.lastAt > STILL_MS ? 0 : d.velocity;
      const result = sheetRelease(d.offset, velocity, full);
      if (result.dismiss) {
        release.current = result.motion;
        onClose();
      } else if (d.offset > 0) travel(0, 1, result.motion);
    },
    onResponderTerminate: () => {
      if (!drag.current.active) return;
      drag.current.active = false;
      travel(0, 1, { duration: SHEET_CLOSE_MS, bezier: EASE_PANEL });
    },
  };

  const scrimStyle = useAnimatedStyle(() => ({ opacity: scrim.get() }));
  const panelStyle = useAnimatedStyle(() => ({ opacity: centred ? scrim.get() : 1, transform: [{ translateY: y.get() }] }));
  const bodyStyle = useAnimatedStyle(() => ({ height: bodyHeight.get() }));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, scrimStyle]}>
        <Pressable accessibilityRole="button" accessibilityLabel={closeLabel} onPress={onClose} style={StyleSheet.absoluteFill} />
      </Animated.View>
      <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, centred ? styles.centre : styles.bottom]}>
        <Animated.View
          accessibilityViewIsModal
          onAccessibilityEscape={onClose}
          style={[
            styles.panel,
            centred ? styles.card : styles.sheet,
            { paddingBottom: bottom, maxWidth: width >= 600 ? 560 : metrics.sheetMaxWidth },
            panelStyle,
          ]}
        >
          <View {...dragHandlers} style={styles.handleArea}>
            <View style={styles.handle} />
          </View>
          <Animated.View style={bodyStyle}>
            <ScrollView
              alwaysBounceVertical={false}
              keyboardShouldPersistTaps="handled"
              nestedScrollEnabled
              scrollEnabled={content > room + 1}
              scrollsToTop={scrollsToTop}
              showsVerticalScrollIndicator={false}
              style={styles.scroll}
            >
              <View onLayout={(event: LayoutChangeEvent) => setContent(Math.ceil(event.nativeEvent.layout.height))}>
                <View {...dragHandlers}>{header}</View>
                {children}
              </View>
            </ScrollView>
          </Animated.View>
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** 웹 `bg-slate-950/45`. */
  scrim: { backgroundColor: 'rgba(2, 6, 23, 0.45)' },
  bottom: { justifyContent: 'flex-end', alignItems: 'center' },
  centre: { justifyContent: 'center', alignItems: 'center', padding: 24 },
  panel: { width: '100%', backgroundColor: ui.background, paddingHorizontal: 20 },
  sheet: { borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  card: { borderRadius: 24, boxShadow: '0 30px 80px -30px rgba(2, 6, 23, 0.6)' },
  handleArea: { height: HANDLE, marginHorizontal: -20, alignItems: 'center', paddingTop: 10 },
  handle: { width: 38, height: 4, borderRadius: 2, backgroundColor: '#e2e8f0' },
  scroll: { flex: 1 },
});
