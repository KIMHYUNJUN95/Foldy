// 넓은 화면(폴드 · 접은 태블릿)의 왼쪽 레일 — 78px, 아이콘만. 웹 셸의 레일(mobile-side-nav.tsx)과 같은 자리 · 같은 치수.
import { Bell, PanelLeftOpen } from 'lucide-react-native';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { MenuRow } from '../core/menu';
import { navTabLabel, type Copy, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { metrics, ui } from '../ui/tokens';
import { Badge } from './Badge';
import { Hamburger } from './Hamburger';
import { iconFor } from './icons';

type Props = {
  tabs: MenuRow[];
  activeId: string | null;
  locale: Locale;
  t: Copy;
  initial: string;
  /** 태블릿: 사이드바 펼치기. 폴드: 메뉴 서랍 열기. */
  expands: boolean;
  topInset: number;
  badges: Record<string, number>;
  notifications: number;
  bottomInset: number;
  onMenu: () => void;
  onTab: (tab: MenuRow) => void;
  onNotifications: () => void;
  onAccount: () => void;
};

export function Rail({
  tabs,
  activeId,
  locale,
  t,
  initial,
  expands,
  topInset,
  badges,
  notifications,
  bottomInset,
  onMenu,
  onTab,
  onNotifications,
  onAccount,
}: Props) {
  return (
    <View style={[styles.rail, { paddingTop: Math.max(14, topInset), paddingBottom: Math.max(14, bottomInset) }]}>
      <Press
        accessibilityRole="button"
        accessibilityLabel={expands ? t.expandMenu : t.menu}
        onPress={onMenu}
        contentStyle={styles.menu}
        pressedStyle={styles.pressed}
      >
        {expands ? <PanelLeftOpen color={ui.muted} size={20} /> : <Hamburger color={ui.ink} />}
      </Press>
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.items}
        showsVerticalScrollIndicator={false}
        accessibilityRole="tablist"
        accessibilityLabel={t.tabBarLabel}
      >
        {tabs.map((tab) => {
          const Icon = iconFor(tab.glyph);
          const on = tab.id === activeId;
          return (
            <Press
              key={tab.id}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={navTabLabel(locale, tab.id) || t.unknownMenu}
              onPress={() => onTab(tab)}
              contentStyle={[styles.item, on && styles.itemOn]}
              pressedStyle={on ? undefined : styles.pressed}
            >
              <Icon color={on ? ui.active : ui.muted} size={22} strokeWidth={on ? 2.2 : 1.9} />
              <Badge count={badges[tab.id] ?? 0} inset={6} />
            </Press>
          );
        })}
      </ScrollView>
      <Press
        accessibilityRole="button"
        accessibilityLabel={t.notifications}
        onPress={onNotifications}
        contentStyle={styles.item}
        pressedStyle={styles.pressed}
      >
        <Bell color="#3a3746" size={21} />
        <Badge count={notifications} inset={6} />
      </Press>
      <Press accessibilityRole="button" accessibilityLabel={t.account} onPress={onAccount} contentStyle={styles.item}>
        <View style={styles.avatar}>
          <AppText style={styles.avatarText}>{initial}</AppText>
        </View>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  rail: {
    // 어둡게 덮는 상자 안에 들어 있다 — 높이를 채워야 탭 목록(flex: 1)이 보인다.
    flex: 1,
    width: metrics.railWidth,
    alignItems: 'center',
    gap: 4,
    backgroundColor: ui.background,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderRightColor: 'rgba(0,0,0,0.08)',
  },
  menu: { width: 48, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center', marginBottom: 8 },
  scroll: { flex: 1, alignSelf: 'stretch' },
  items: { alignItems: 'center', gap: 4 },
  item: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  itemOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: ui.pressFill },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 13, fontWeight: '600', color: ui.active },
});
