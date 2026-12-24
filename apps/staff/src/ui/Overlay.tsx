// 서랍 · 시트 · 가운데 확인 창이 같이 쓰는 덮개 — 어두운 바탕을 누르면 닫히고, 열려 있는 동안 뒤 화면은 읽히지 않는다.
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Easing, Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

import { useReducedMotion } from './Press';
import { DRAWER_EASING, DRAWER_MS, ui } from './tokens';

type Props = {
  open: boolean;
  onClose: () => void;
  closeLabel: string;
  /** 왼쪽에서 · 아래에서 · 가운데에서. */
  from: 'left' | 'bottom' | 'center';
  children: ReactNode;
  panelStyle?: StyleProp<ViewStyle>;
};

export function Overlay({ open, onClose, closeLabel, from, children, panelStyle }: Props) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));
  const [mounted, setMounted] = useState(open);

  if (open && !mounted) setMounted(true);

  useEffect(() => {
    const animation = Animated.timing(value, {
      toValue: open ? 1 : 0,
      duration: open ? DRAWER_MS : 220,
      easing: Easing.bezier(...DRAWER_EASING),
      useNativeDriver: true,
    });
    animation.start(({ finished }) => {
      if (finished && !open) setMounted(false);
    });
    return () => animation.stop();
  }, [open, value]);

  if (!mounted) return null;

  const moving = reduced || from === 'center'
    ? from === 'center' && !reduced
      ? [{ scale: value.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) }]
      : []
    : from === 'left'
      ? [{ translateX: value.interpolate({ inputRange: [0, 1], outputRange: [-340, 0] }) }]
      : [{ translateY: value.interpolate({ inputRange: [0, 1], outputRange: [480, 0] }) }];

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents={open ? 'auto' : 'none'}>
      <Animated.View style={[StyleSheet.absoluteFill, styles.scrim, { opacity: value }]}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityRole="button" accessibilityLabel={closeLabel} />
      </Animated.View>
      <View
        pointerEvents="box-none"
        style={[
          StyleSheet.absoluteFill,
          from === 'left' && styles.left,
          from === 'bottom' && styles.bottom,
          from === 'center' && styles.center,
        ]}
      >
        <Animated.View
          accessibilityViewIsModal
          // 화면 읽기에서는 바탕의 닫기 버튼이 가려진다(위 속성) — 두 손가락 문지르기(닫기 동작)로 닫는다.
          onAccessibilityEscape={onClose}
          style={[panelStyle, { transform: moving, opacity: reduced || from === 'center' ? value : 1 }]}
        >
          {children}
        </Animated.View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scrim: { backgroundColor: ui.scrim },
  left: { flexDirection: 'row', justifyContent: 'flex-start' },
  bottom: { justifyContent: 'flex-end', alignItems: 'center' },
  center: { justifyContent: 'center', alignItems: 'center', padding: 24 },
});
