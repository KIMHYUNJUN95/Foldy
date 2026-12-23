// 메뉴 — 서랍(폰 · 폴드)과 펼친 사이드바(태블릿)가 같이 쓴다. 웹 서랍(mobile-menu-panel.tsx)과 같은 묶음 · 순서 · 문구.
// 줄은 `/me` 가 준 것만 그린다. 고른 줄은 옅은 배경만(왼쪽 막대 없음).
import { ArrowLeftRight, ChevronDown, LogOut, PanelLeftClose, Settings, UserRound } from 'lucide-react-native';
import { useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { AppMeSuccess } from '../core/contract';
import type { MenuGroupId, MenuModel, MenuRow } from '../core/menu';
import { groupLabel, navLabel, type Copy, type GroupKey, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { FoldyMark } from '../ui/FoldyMark';
import { Press } from '../ui/Press';
import { ui } from '../ui/tokens';
import { Badge } from './Badge';
import { iconFor } from './icons';

type Props = {
  menu: MenuModel;
  me: AppMeSuccess;
  activeId: string | null;
  locale: Locale;
  t: Copy;
  badges: Record<string, number>;
  topInset: number;
  bottomInset: number;
  /** 태블릿 사이드바에서만 — 접기 단추. */
  onCollapse?: () => void;
  onOpen: (row: MenuRow) => void;
  onAccount: (href: string) => void;
  onSwitchCompany: () => void;
  onLogout: () => void;
};

export const PROFILE_HREF = '/account?mode=mobile&fill=identity';
export const ACCOUNT_HREF = '/account?mode=mobile';
export const NOTIFICATIONS_HREF = '/mobile/notifications';

export function MenuPanel({
  menu,
  me,
  activeId,
  locale,
  t,
  badges,
  topInset,
  bottomInset,
  onCollapse,
  onOpen,
  onAccount,
  onSwitchCompany,
  onLogout,
}: Props) {
  const holding = menu.groups.find((group) => group.rows.some((row) => row.id === activeId))?.id ?? null;
  const [expanded, setExpanded] = useState<MenuGroupId | null>(holding);
  const [account, setAccount] = useState(false);
  const name = me.user.name?.trim() || me.user.email;
  const initial = Array.from(name || '·')[0] ?? '·';
  const canSwitch = me.switchableOrganizations.length >= 2;

  const row = (item: MenuRow, sub: boolean) => {
    const Icon = iconFor(item.glyph);
    const on = item.id === activeId;
    const label = navLabel(locale, item.id) || t.unknownMenu;
    const count = badges[item.id] ?? 0;
    return (
      <Press
        key={item.id}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityLabel={count > 0 ? `${label} ${count}` : label}
        onPress={() => onOpen(item)}
        contentStyle={[styles.row, sub && styles.subRow, on && styles.rowOn]}
        pressedStyle={on ? undefined : styles.pressed}
      >
        <Icon color={on ? ui.menuActive : ui.muted} size={sub ? 18 : 20} strokeWidth={on ? 2.2 : 1.9} />
        <AppText style={[styles.rowText, sub && styles.subText, on && styles.rowTextOn]}>{label}</AppText>
        {count > 0 ? (
          <View style={styles.count}>
            <Badge count={count} inset={0} />
          </View>
        ) : null}
      </Press>
    );
  };

  const action = (label: string, icon: ReactNode, onPress: () => void) => (
    <Press accessibilityRole="button" accessibilityLabel={label} onPress={onPress} contentStyle={styles.row} pressedStyle={styles.pressed}>
      {icon}
      <AppText style={styles.rowText}>{label}</AppText>
    </Press>
  );

  return (
    <View style={[styles.root, { paddingTop: Math.max(14, topInset) }]}>
      <View style={styles.brand}>
        <FoldyMark size={29} />
        <AppText style={styles.brandText}>Foldy</AppText>
        {onCollapse ? (
          <Press
            accessibilityRole="button"
            accessibilityLabel={t.collapseMenu}
            onPress={onCollapse}
            style={styles.collapse}
            contentStyle={styles.collapseBox}
            pressedStyle={styles.pressed}
          >
            <PanelLeftClose color={ui.muted} size={20} />
          </Press>
        ) : null}
      </View>

      <ScrollView style={styles.scroll} contentContainerStyle={styles.list} showsVerticalScrollIndicator={false}>
        {menu.top.map((item) => row(item, false))}
        {menu.groups.map((group) => {
          const open = expanded === group.id;
          const label = groupLabel(locale, group.id as GroupKey) || t.unknownMenu;
          return (
            <View key={group.id}>
              <Press
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                accessibilityLabel={label}
                onPress={() => setExpanded(open ? null : group.id)}
                contentStyle={styles.row}
                pressedStyle={styles.pressed}
              >
                <AppText style={[styles.rowText, styles.groupText]}>{label}</AppText>
                <View style={open ? styles.chevronOpen : undefined}>
                  <ChevronDown color={ui.muted} size={18} />
                </View>
              </Press>
              {open ? group.rows.map((item) => row(item, true)) : null}
            </View>
          );
        })}
        <View style={styles.gap} />
        {menu.bottom.map((item) => row(item, false))}
      </ScrollView>

      <View style={[styles.account, { paddingBottom: Math.max(12, bottomInset) }]}>
        {account ? (
          <View style={styles.accountList}>
            {action(t.myProfile, <UserRound color={ui.muted} size={20} />, () => onAccount(PROFILE_HREF))}
            {action(t.accountSettings, <Settings color={ui.muted} size={20} />, () => onAccount(ACCOUNT_HREF))}
            {canSwitch ? action(t.switchCompany, <ArrowLeftRight color={ui.muted} size={20} />, onSwitchCompany) : null}
            {action(t.logout, <LogOut color={ui.muted} size={20} />, onLogout)}
          </View>
        ) : null}
        <Press
          accessibilityRole="button"
          accessibilityState={{ expanded: account }}
          accessibilityLabel={`${t.account} ${name}`}
          onPress={() => setAccount((v) => !v)}
          contentStyle={styles.who}
          pressedStyle={styles.pressed}
        >
          <View style={styles.avatar}>
            <AppText style={styles.avatarText}>{initial}</AppText>
          </View>
          <View style={styles.whoText}>
            <AppText numberOfLines={1} style={styles.whoName}>
              {name}
            </AppText>
            <AppText numberOfLines={1} style={styles.whoSub}>
              {me.organization.name}
            </AppText>
          </View>
          <View style={account ? undefined : styles.chevronOpen}>
            <ChevronDown color={ui.muted} size={18} />
          </View>
        </Press>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  brand: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 18, minHeight: 44, marginBottom: 8 },
  brandText: { flex: 1, fontSize: 19, fontWeight: '700', color: ui.ink, letterSpacing: -0.2 },
  collapse: { marginRight: -6 },
  collapseBox: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  scroll: { flex: 1 },
  list: { paddingHorizontal: 10, paddingBottom: 12, gap: 2 },
  row: { minHeight: 44, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 8 },
  subRow: { paddingLeft: 30, marginTop: 2 },
  rowOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: ui.pressFill },
  rowText: { flex: 1, fontSize: 16, lineHeight: 22, color: ui.ink, fontWeight: '500' },
  subText: { fontSize: 15 },
  rowTextOn: { color: ui.menuActive, fontWeight: '700' },
  groupText: { fontWeight: '600' },
  chevronOpen: { transform: [{ rotate: '180deg' }] },
  count: { width: 28, height: 16 },
  gap: { height: 10 },
  account: { paddingHorizontal: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  accountList: { gap: 2, marginBottom: 4 },
  who: { minHeight: 56, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 10, paddingVertical: 8 },
  avatar: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede7fc' },
  avatarText: { fontSize: 14, fontWeight: '600', color: ui.active },
  whoText: { flex: 1 },
  whoName: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: ui.ink },
  whoSub: { fontSize: 13, lineHeight: 18, color: ui.muted },
});
