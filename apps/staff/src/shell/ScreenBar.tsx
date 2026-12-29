// 네이티브 화면의 폰 머리 — 메뉴 · 알림 · 내 정보. 웹 셸 머리 · 자리 표시(web/PagePlaceholder)와 같은 자리 · 모양.
// 레일 · 사이드바가 있는 폭에서는 같은 단추가 거기에 있으므로 그리지 않는다.
import { Bell } from 'lucide-react-native';
import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import type { Copy } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press, useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { Badge } from './Badge';
import { Hamburger } from './Hamburger';

type Props = {
  t: Copy;
  /** 알림 숫자 — 웹 화면이 알려 준 값(앱이 세지 않는다). */
  notifications: number;
  /** 내 이름 첫 글자. */
  initial: string;
  /** 화면의 큰 제목이 스크롤로 사라지면(`shown`) 가운데에 뜨는 작은 제목 — 웹 셸과 같다. */
  compactTitle?: { text: string; shown: boolean };
  onMenu: () => void;
  onNotifications: () => void;
  onAccount: () => void;
};

export function ScreenBar({ t, notifications, initial, compactTitle, onMenu, onNotifications, onAccount }: Props) {
  return (
    <View style={styles.bar}>
      <Press onPress={onMenu} accessibilityRole="button" accessibilityLabel={t.menu} contentStyle={styles.menu} pressedStyle={styles.pressed}>
        <Hamburger color={ui.ink} />
      </Press>
      {compactTitle ? <CompactTitle {...compactTitle} /> : null}
      <View style={styles.actions}>
        <Press onPress={onNotifications} accessibilityRole="button" accessibilityLabel={notifications > 0 ? `${t.notifications}, ${notifications > 99 ? '99+' : notifications}` : t.notifications} contentStyle={styles.action}>
          <Bell color="#3a3746" size={21} />
          <Badge count={notifications} inset={9} />
        </Press>
        <Press onPress={onAccount} accessibilityRole="button" accessibilityLabel={t.account} contentStyle={styles.action}>
          <View style={styles.avatar}>
            <AppText maxFontSizeMultiplier={1.2} style={styles.avatarText}>
              {initial}
            </AppText>
          </View>
        </Press>
      </View>
    </View>
  );
}

/** 큰 제목이 이미 화면 제목으로 읽히므로 화면 읽기에는 넣지 않는다. */
function CompactTitle({ text, shown }: { text: string; shown: boolean }) {
  const reduced = useReducedMotion();
  const [value] = useState(() => new Animated.Value(0));
  useEffect(() => {
    const move = Animated.timing(value, { toValue: shown ? 1 : 0, duration: shown ? 200 : 140, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    move.start();
    return () => move.stop();
  }, [shown, value]);
  const rise = value.interpolate({ inputRange: [0, 1], outputRange: [reduced ? 0 : 4, 0] });
  return (
    <Animated.View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[styles.compact, { opacity: value, transform: [{ translateY: rise }] }]}
    >
      <AppText numberOfLines={1} style={styles.compactText}>
        {text}
      </AppText>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  // 높이 64 안에서 위 8 부터 48 짜리 줄, 메뉴 단추는 왼쪽 16, 내 정보 동그라미는 오른쪽 22 에서 끝난다.
  bar: { height: 64, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 16, paddingRight: 17 },
  // 오른쪽 단추 둘의 폭에 맞춰 양쪽을 같이 비운다 — 화면 가운데에 온다.
  compact: { position: 'absolute', left: 104, right: 104, top: 0, bottom: 0, alignItems: 'center', justifyContent: 'center' },
  compactText: { fontSize: 17, lineHeight: 24, fontWeight: '600', color: ui.ink },
  menu: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  // 보이는 크기는 웹과 같은 38, 누르는 자리는 44(옆 단추와 겹치지 않게 간격을 줄였다).
  actions: { flexDirection: 'row', alignItems: 'center' },
  action: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#5a30cf' },
  pressed: { backgroundColor: ui.pressFill },
});
