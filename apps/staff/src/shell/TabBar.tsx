// 폰의 하단 탭 — 흰 바 · 위 모서리 22 · 가운데 단추. 웹 셸(mobile-shell.tsx 의 탭 바)과 같은 모양.
// 가운데 단추: 웹에서는 탭 편집을 연다. 앱에는 탭 저장 API 가 아직 없어 메뉴를 열고, 그림도 메뉴 모양이다(계약에 생기면 바꾼다).
import { StyleSheet, View } from 'react-native';

import type { MenuRow } from '../core/menu';
import { navTabLabel, type Copy, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';
import { Dim } from './Dim';
import { Badge } from './Badge';
import { Hamburger } from './Hamburger';
import { iconFor } from './icons';

type Props = {
  tabs: MenuRow[];
  activeId: string | null;
  locale: Locale;
  t: Copy;
  bottomInset: number;
  badges: Record<string, number>;
  onTab: (tab: MenuRow) => void;
  onCentre: () => void;
  /** 웹 시트가 열린 동안 — 바 위로 솟은 가운데 단추 윗부분도 같이 어둡게 한다(바 자체는 바깥에서 덮는다). */
  dimmed?: boolean;
};

export function TabBar({ tabs, activeId, locale, t, bottomInset, badges, onTab, onCentre, dimmed = false }: Props) {
  const split = Math.ceil(tabs.length / 2);
  const cell = (tab: MenuRow) => {
    const Icon = iconFor(tab.glyph);
    const on = tab.id === activeId;
    const label = navTabLabel(locale, tab.id) || t.unknownMenu;
    return (
      <Press
        key={tab.id}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={label}
        onPress={() => onTab(tab)}
        scaleTo={0.9}
        style={styles.cell}
        contentStyle={styles.cellBox}
      >
        <View>
          <Icon color={on ? ui.active : ui.muted} size={24} strokeWidth={on ? 2.2 : 1.9} />
          <Badge count={badges[tab.id] ?? 0} />
        </View>
        <AppText numberOfLines={1} style={[styles.label, on && styles.labelOn]}>
          {label}
        </AppText>
      </Press>
    );
  };

  return (
    <View
      accessibilityRole="tablist"
      accessibilityLabel={t.tabBarLabel}
      style={[styles.bar, { paddingBottom: Math.max(16, bottomInset) }]}
    >
      {tabs.slice(0, split).map(cell)}
      <Press
        accessibilityRole="button"
        accessibilityLabel={t.menu}
        onPress={onCentre}
        scaleTo={0.9}
        style={styles.cell}
        contentStyle={styles.cellBox}
      >
        <View style={styles.circle}>
          <Hamburger color={ui.fabInk} size={24} />
          <View pointerEvents="none" style={styles.cap}>
            <Dim on={dimmed} />
          </View>
        </View>
        <AppText numberOfLines={1} style={styles.label}>
          {t.menu}
        </AppText>
      </Press>
      {tabs.slice(split).map(cell)}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: ui.background,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingTop: 12,
    paddingHorizontal: 14,
    shadowColor: '#1b1530',
    shadowOpacity: 0.08,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: -4 },
    elevation: 12,
  },
  cell: { flex: 1 },
  cellBox: { alignItems: 'center', justifyContent: 'flex-end', gap: 4, minHeight: 48 },
  label: { fontSize: 11.5, lineHeight: 15, fontWeight: '600', color: ui.muted },
  labelOn: { color: ui.active },
  circle: {
    width: 54,
    height: 54,
    borderRadius: 27,
    marginTop: -28,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ui.fabFill,
    borderWidth: 4,
    borderColor: ui.background,
    overflow: 'hidden',
  },
  // 바 위로 솟은 높이(28 - 바 위 여백 12)만큼만. 테두리 안쪽 기준이라 4 만큼 밖으로 뺀다.
  cap: { position: 'absolute', top: -4, left: -4, width: 54, height: 16 },
});
