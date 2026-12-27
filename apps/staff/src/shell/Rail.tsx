// 넓은 화면의 왼쪽 레일(78px, 아이콘만) — 웹 레일(mobile-side-nav.tsx)과 같은 차례 · 치수.
// 폴드: 햄버거 → 탭 편집 → 하단 탭에서 고른 탭 → 알림 · 내 정보. 접은 태블릿: 펼치기 → 탭 편집 → 메뉴 묶음 → 고정 줄 → 알림 · 내 정보.
import { BedDouble, Bell, BriefcaseBusiness, ChartNoAxesCombined, MessagesSquare, PanelLeftOpen, Settings, Users, type LucideIcon } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import Svg, { Rect } from 'react-native-svg';

import type { MenuGroupId, MenuModel, MenuRow } from '../core/menu';
import { badgeSummary, countText, tabBadge } from '../core/menuSearch';
import { groupLabel, navLabel, type Copy, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press } from '../ui/Press';
import { metrics, ui } from '../ui/tokens';
import { Hamburger } from './Hamburger';
import { NavGlyph, hasGlyph } from './NavGlyph';
import { iconFor } from './icons';

const GROUP_ICONS: Record<MenuGroupId, LucideIcon> = {
  rooms: BedDouble,
  guests: MessagesSquare,
  work: BriefcaseBusiness,
  people: Users,
  ops: ChartNoAxesCombined,
  settings: Settings,
};

type Props = {
  tabs: MenuRow[];
  menu: MenuModel;
  activeId: string | null;
  locale: Locale;
  t: Copy;
  initial: string;
  /** 태블릿(접은 사이드바)이면 true, 폴드면 false. */
  expands: boolean;
  topInset: number;
  leftInset: number;
  bottomInset: number;
  badges: Record<string, number>;
  notifications: number;
  onMenu: () => void;
  onEdit: () => void;
  /** 이 묶음을 펼친 채 사이드바를 연다. */
  onGroup: (id: MenuGroupId) => void;
  onTab: (tab: MenuRow) => void;
  onOpen: (row: MenuRow) => void;
  onNotifications: () => void;
  onAccount: () => void;
};

function RailBadge({ count, bell = false }: { count: number; bell?: boolean }) {
  if (!(count > 0)) return null;
  return (
    <View style={[styles.badge, bell ? styles.badgeBell : styles.badgeRing]}>
      <AppText maxFontSizeMultiplier={1} style={styles.badgeText}>
        {countText(count)}
      </AppText>
    </View>
  );
}

const counted = (label: string, count: number) => (count > 0 ? `${label} (${countText(count)})` : label);

export function Rail(props: Props) {
  const { tabs, menu, activeId, locale, t, initial, expands, topInset, leftInset, bottomInset, badges, notifications } = props;
  const { onMenu, onEdit, onGroup, onTab, onOpen, onNotifications, onAccount } = props;

  const item = (row: MenuRow, count: number, onPress: () => void, tab: boolean): ReactNode => {
    const on = row.id === activeId;
    const color = on ? ui.active : ui.muted;
    const Icon = iconFor(row.glyph);
    return (
      <Press
        key={row.id}
        accessibilityRole={tab ? 'tab' : 'button'}
        accessibilityState={{ selected: on }}
        accessibilityLabel={counted(navLabel(locale, row.id), count)}
        onPress={onPress}
        contentStyle={[styles.item, on && styles.itemOn]}
        pressedStyle={on ? undefined : styles.pressed}
      >
        {hasGlyph(row.glyph) ? <NavGlyph glyph={row.glyph} on={on} color={color} size={22} knock={ui.activeFill} /> : <Icon color={color} size={21} />}
        <RailBadge count={count} />
      </Press>
    );
  };

  return (
    <ScrollView
      scrollsToTop={false}
      showsVerticalScrollIndicator={false}
      alwaysBounceVertical={false}
      style={[styles.rail, { width: metrics.railWidth + leftInset }]}
      contentContainerStyle={[
        styles.content,
        { paddingTop: Math.max(14, topInset), paddingBottom: Math.max(14, bottomInset), paddingLeft: leftInset },
      ]}
    >
      <Press
        accessibilityRole="button"
        accessibilityLabel={expands ? t.expandMenu : t.menu}
        onPress={onMenu}
        contentStyle={expands ? styles.item : styles.menu}
        pressedStyle={styles.pressed}
      >
        {expands ? <PanelLeftOpen color={ui.muted} size={18} /> : <Hamburger color={ui.ink} />}
      </Press>
      <Press accessibilityRole="button" accessibilityLabel={t.editBottomBar} onPress={onEdit} hitSlop={2} style={styles.editSpace} contentStyle={styles.edit}>
        <Svg width={23} height={23} viewBox="0 0 24 24" fill="none">
          {[4, 13.5].flatMap((top) =>
            [4, 13.5].map((left) => (
              <Rect key={`${left}:${top}`} x={left} y={top} width={6.5} height={6.5} rx={1.6} stroke={ui.active} strokeWidth={1.9} />
            )),
          )}
        </Svg>
      </Press>
      {expands ? (
        <View style={styles.list}>
          {menu.top.map((row) => item(row, badges[row.id] ?? 0, () => onOpen(row), false))}
          {menu.groups.map((group) => {
            const Icon = GROUP_ICONS[group.id];
            const label = groupLabel(locale, group.id);
            const summary = badgeSummary(group.rows, badges, (id) => navLabel(locale, id));
            const on = group.rows.some((row) => row.id === activeId);
            return (
              <Press
                key={group.id}
                accessibilityRole="button"
                accessibilityLabel={summary ? `${label}, ${summary}` : label}
                onPress={() => onGroup(group.id)}
                contentStyle={[styles.item, on && styles.itemOn]}
                pressedStyle={on ? undefined : styles.pressed}
              >
                <Icon color={on ? '#6432cf' : ui.muted} size={21} />
                {summary ? <View style={styles.dot} /> : null}
              </Press>
            );
          })}
        </View>
      ) : (
        <View style={styles.list} accessibilityRole="tablist" accessibilityLabel={t.tabBarLabel}>
          {tabs.map((tab) => item(tab, tabBadge(tab.id, badges), () => onTab(tab), true))}
        </View>
      )}
      <View style={styles.space} />
      {expands ? <View>{menu.bottom.map((row) => item(row, badges[row.id] ?? 0, () => onOpen(row), false))}</View> : null}
      <Press
        accessibilityRole="button"
        accessibilityLabel={counted(t.notifications, notifications)}
        onPress={onNotifications}
        contentStyle={styles.item}
        pressedStyle={styles.pressed}
      >
        <Bell color="#3a3746" size={21} />
        <RailBadge bell count={notifications} />
      </Press>
      <Press accessibilityRole="button" accessibilityLabel={t.account} onPress={onAccount} contentStyle={styles.item}>
        <View style={styles.avatar}>
          <AppText maxFontSizeMultiplier={1.2} style={styles.avatarText}>
            {initial}
          </AppText>
        </View>
      </Press>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  // 어둡게 덮는 상자 안에 들어 있다 — 높이를 채운다.
  rail: { flex: 1, backgroundColor: ui.background, borderRightWidth: 1, borderRightColor: 'rgba(0,0,0,0.05)' },
  content: { flexGrow: 1, alignItems: 'center', gap: 4 },
  menu: { width: 48, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  editSpace: { marginTop: 2, marginBottom: 12 },
  edit: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: ui.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ui.background,
  },
  list: { alignItems: 'center', gap: 4 },
  space: { flex: 1, minHeight: 8 },
  item: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  itemOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: ui.pressFill },
  badge: { position: 'absolute', minWidth: 16, height: 16, borderRadius: 8, paddingHorizontal: 4, alignItems: 'center', justifyContent: 'center', backgroundColor: '#e5484d' },
  // 웹의 바깥 고리(ring-2)만큼 상자를 키운다.
  badgeRing: { left: 35, top: 0, minWidth: 20, height: 20, borderRadius: 10, borderWidth: 2, borderColor: '#f7f7f9' },
  badgeBell: { right: 2, top: 4 },
  badgeText: { fontSize: 9.5, lineHeight: 13, fontWeight: '600', color: '#ffffff' },
  dot: { position: 'absolute', top: 4, right: 4, width: 11, height: 11, borderRadius: 5.5, borderWidth: 2, borderColor: ui.background, backgroundColor: ui.primary },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 13, fontWeight: '600', color: ui.active },
});
