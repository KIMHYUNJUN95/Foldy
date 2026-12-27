// 메뉴 — 뒤에서 나오는 메뉴(폰 · 폴드)와 펼친 사이드바(태블릿)가 같이 쓴다. 웹 메뉴(mobile-menu-panel.tsx · mobile-menu.css)와 같은 치수 · 규칙.
// 줄은 `/me` 가 준 것만 그린다. 고른 줄은 옅은 연보라 배경만(왼쪽 막대 없음 — 사용자 결정).
import { ArrowLeftRight, Bell, ChevronRight, ChevronsUpDown, PanelLeftClose, Search, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import type { AppMeSuccess } from '../core/contract';
import { allRows, type MenuGroupId, type MenuModel, type MenuRow } from '../core/menu';
import { badgeSummary, countText, normalizeQuery, searchRows } from '../core/menuSearch';
import { EASE_PANEL } from '../core/reveal';
import { fill, groupLabel, navLabel, searchNames, type Copy, type Locale } from '../i18n/copy';
import { AppText, AppTextInput } from '../ui/AppText';
import { FoldyMark } from '../ui/FoldyMark';
import { Press, useReducedMotion } from '../ui/Press';
import { MAX_FONT_SCALE, ui } from '../ui/tokens';
import { Badge } from './Badge';
import { EXPAND_MS, Expand } from './Expand';
import { useBlockMenuDrag } from './Reveal';
import { useScrollTopLayer } from './scrollTopLayers';

export const HOME_HREF = '/mobile';
export const PROFILE_HREF = '/account?mode=mobile&fill=identity';
export const ACCOUNT_HREF = '/account?mode=mobile';
export const NOTIFICATIONS_HREF = '/mobile/notifications';

type Props = {
  /** 보이는가 — 닫히면 찾던 글과 내 정보 상자를 치운다. 펼친 묶음은 남는다. */
  open: boolean;
  menu: MenuModel;
  me: AppMeSuccess;
  activeId: string | null;
  locale: Locale;
  t: Copy;
  badges: Record<string, number>;
  /** 처음 펼칠 묶음 — 없으면 모두 접힌 채로 연다(웹과 같다). */
  initialGroup?: MenuGroupId | null;
  insets: { top: number; bottom: number; left: number };
  /** 태블릿 사이드바에서만 — 위 줄의 알림 · 접기. */
  sidebar?: { notifications: number; onNotifications: () => void; onCollapse: () => void };
  onOpen: (href: string) => void;
  onSwitchCompany: () => void;
  onLogout: () => void;
};

function Chevron({ open }: { open: boolean }) {
  const reduced = useReducedMotion();
  const turn = useSharedValue(open ? 1 : 0);
  useEffect(() => {
    turn.set(withTiming(open ? 1 : 0, { duration: reduced ? 0 : EXPAND_MS, easing: Easing.bezier(...EASE_PANEL) }));
  }, [open, reduced, turn]);
  const style = useAnimatedStyle(() => ({ transform: [{ rotate: `${90 * turn.get()}deg` }] }));
  return (
    <Animated.View style={[styles.chevron, style]}>
      <ChevronRight color="#747689" size={16} />
    </Animated.View>
  );
}

export function MenuPanel(props: Props) {
  const { open, menu, me, activeId, locale, t, badges, initialGroup = null, insets, sidebar, onOpen, onSwitchCompany, onLogout } = props;
  const blockDrag = useBlockMenuDrag();
  const reduced = useReducedMotion();
  const { height: windowHeight } = useWindowDimensions();
  // 늘 떠 있는 사이드바는 받지 않는다 — 본문이 받는다.
  const scrollsToTop = useScrollTopLayer(open && !sidebar);
  const [expanded, setExpanded] = useState<MenuGroupId | null>(initialGroup);
  const [searching, setSearching] = useState(false);
  const [query, setQuery] = useState('');
  const [profile, setProfile] = useState(false);
  const [meHeight, setMeHeight] = useState(60);
  const [wasOpen, setWasOpen] = useState(open);
  if (wasOpen !== open) {
    setWasOpen(open);
    if (!open) {
      setSearching(false);
      setQuery('');
      setProfile(false);
    }
  }

  const list = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const view = useRef({ scroll: 0, height: 0 });
  const boxes = useRef(new Map<string, { y: number; height: number }>());
  /** 펼친 묶음이 목록 아래로 넘치면 보이는 만큼 올린다(웹 `revealGroup`). */
  const reveal = (id: MenuGroupId) => {
    const box = boxes.current.get(id);
    if (!box) return;
    const top = box.y - view.current.scroll;
    const delta = Math.min(top, Math.max(0, top + box.height - view.current.height));
    if (delta) list.current?.scrollTo({ y: view.current.scroll + delta, animated: !reduced });
  };

  const name = me.user.name?.trim() || me.user.email;
  const initial = Array.from(name || '·')[0] ?? '·';
  const { tier } = me.user;
  const tierName = tier === 'admin' ? t.tierAdmin : tier === 'manager' ? t.tierManager : tier === 'staff' ? t.tierStaff : '';
  const sub = sidebar ? me.organization.name || tierName : [me.organization.name, tierName].filter(Boolean).join(' · ');
  const others = me.switchableOrganizations.filter((org) => org.id !== me.organization.id).length;

  const q = normalizeQuery(query);
  const results = q ? searchRows(allRows(menu), q, searchNames) : [];

  const go = (href: string) => {
    setSearching(false);
    setQuery('');
    setProfile(false);
    onOpen(href);
  };

  const row = (item: MenuRow, kind?: 'sub' | 'pinned') => {
    const on = item.id === activeId;
    const label = navLabel(locale, item.id);
    const count = badges[item.id] ?? 0;
    return (
      <Press
        key={item.id}
        accessibilityRole="button"
        accessibilityState={{ selected: on }}
        accessibilityLabel={count > 0 ? `${label} ${countText(count)}` : label}
        onPress={() => go(item.href)}
        contentStyle={[styles.row, kind === 'sub' && styles.subRow, on && styles.rowOn]}
        pressedStyle={on ? undefined : styles.pressed}
      >
        <AppText style={[styles.rowText, kind === 'sub' && styles.subText, kind === 'pinned' && styles.pinnedText, on && styles.rowTextOn]}>{label}</AppText>
        {count > 0 ? (
          <View style={styles.count}>
            <AppText style={styles.countText}>{countText(count)}</AppText>
          </View>
        ) : null}
      </Press>
    );
  };

  const popupRow = (label: string, onPress: () => void) => (
    <Press accessibilityRole="button" onPress={onPress} contentStyle={styles.row} pressedStyle={styles.pressed}>
      <AppText style={[styles.rowText, styles.pinnedText]}>{label}</AppText>
    </Press>
  );

  return (
    <View
      style={[
        styles.root,
        sidebar
          ? { paddingTop: Math.max(12, insets.top), paddingBottom: Math.max(14, insets.bottom), paddingLeft: 12 + insets.left, paddingRight: 12 }
          : { paddingTop: Math.max(6, insets.top), paddingBottom: Math.max(6, insets.bottom), paddingLeft: Math.max(16, insets.left), paddingRight: 16 },
      ]}
    >
      <View style={styles.body}>
        <View style={styles.top}>
          <Press accessibilityRole="button" accessibilityLabel="Foldy" onPress={() => go(HOME_HREF)} style={styles.brandSpace} contentStyle={styles.brand}>
            <FoldyMark size={29} />
            <AppText style={styles.brandText}>Foldy</AppText>
          </Press>
          <Press
            accessibilityRole="button"
            accessibilityLabel={searching ? t.clear : t.menuSearch}
            accessibilityState={{ expanded: searching }}
            onPress={() => {
              setQuery('');
              setSearching(!searching);
            }}
            hitSlop={{ left: 2, right: 2 }}
            contentStyle={styles.topButton}
          >
            {searching ? <X color="#545568" size={19} /> : <Search color="#545568" size={19} />}
          </Press>
          {sidebar ? (
            <>
              <Press
                accessibilityRole="button"
                accessibilityLabel={sidebar.notifications > 0 ? `${t.notifications} (${countText(sidebar.notifications)})` : t.notifications}
                onPress={sidebar.onNotifications}
                hitSlop={{ left: 2, right: 2 }}
                contentStyle={styles.topButton}
              >
                <Bell color="#545568" size={19} />
                <Badge count={sidebar.notifications} inset={0} />
              </Press>
              <Press accessibilityRole="button" accessibilityLabel={t.collapseMenu} onPress={sidebar.onCollapse} hitSlop={{ left: 2, right: 2 }} contentStyle={styles.topButton}>
                <PanelLeftClose color="#545568" size={19} />
              </Press>
            </>
          ) : null}
        </View>

        {searching ? (
          <AppTextInput
            accessibilityLabel={t.menuSearch}
            autoCapitalize="none"
            autoCorrect={false}
            autoFocus
            clearButtonMode="while-editing"
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            onChangeText={setQuery}
            onTouchStart={blockDrag}
            placeholder={t.menuSearch}
            placeholderTextColor="#767485"
            returnKeyType="search"
            style={styles.search}
            value={query}
          />
        ) : null}

        <ScrollView
          ref={list}
          keyboardShouldPersistTaps="handled"
          onLayout={(event) => (view.current.height = event.nativeEvent.layout.height)}
          onScroll={(event) => (view.current.scroll = event.nativeEvent.contentOffset.y)}
          scrollEventThrottle={32}
          scrollsToTop={scrollsToTop}
          showsVerticalScrollIndicator={false}
          style={styles.scroll}
        >
          {q ? (
            results.length > 0 ? (
              results.map((item) => row(item))
            ) : (
              <AppText accessibilityLiveRegion="polite" style={styles.empty}>
                {t.menuSearchEmpty}
              </AppText>
            )
          ) : (
            <>
              {menu.top.map((item) => row(item))}
              {menu.groups.map((group) => {
                const visible = expanded === group.id;
                const label = groupLabel(locale, group.id);
                const summary = visible ? '' : badgeSummary(group.rows, badges, (id) => navLabel(locale, id));
                const current = !visible && group.rows.some((item) => item.id === activeId);
                return (
                  <View key={group.id} onLayout={(event) => boxes.current.set(group.id, event.nativeEvent.layout)}>
                    <Press
                      accessibilityRole="button"
                      accessibilityState={{ expanded: visible }}
                      accessibilityLabel={summary ? `${label}, ${summary}` : label}
                      onPress={() => setExpanded(visible ? null : group.id)}
                      contentStyle={[styles.row, current && styles.rowOn]}
                      pressedStyle={current ? undefined : styles.pressed}
                    >
                      <AppText style={[styles.rowText, current && styles.rowTextOn]}>{label}</AppText>
                      {summary ? <View style={styles.dot} /> : null}
                      <Chevron open={visible} />
                    </Press>
                    <Expand open={visible} onExpanded={() => reveal(group.id)}>
                      {group.rows.map((item) => row(item, 'sub'))}
                    </Expand>
                  </View>
                );
              })}
            </>
          )}
        </ScrollView>

        {q ? null : (
          <ScrollView alwaysBounceVertical={false} scrollsToTop={false} showsVerticalScrollIndicator={false} style={[styles.pinned, { maxHeight: windowHeight * 0.32 }]}>
            {menu.bottom.map((item) => row(item, 'pinned'))}
          </ScrollView>
        )}

        {profile ? (
          <Pressable accessibilityElementsHidden importantForAccessibility="no" onPress={() => setProfile(false)} style={StyleSheet.absoluteFill} />
        ) : null}
        <View onLayout={(event) => setMeHeight(event.nativeEvent.layout.height)}>
          <Press
            accessibilityRole="button"
            accessibilityState={{ expanded: profile }}
            accessibilityLabel={[t.account, name, sub].filter(Boolean).join(', ')}
            onPress={() => setProfile(!profile)}
            contentStyle={[styles.me, profile && styles.pressed]}
            pressedStyle={styles.pressed}
          >
            <View style={styles.avatar}>
              <AppText maxFontSizeMultiplier={1.2} style={styles.avatarText}>
                {initial}
              </AppText>
            </View>
            <View style={styles.meText}>
              <AppText numberOfLines={1} style={styles.meName}>
                {name}
              </AppText>
              {sub ? (
                <AppText numberOfLines={1} style={styles.meSub}>
                  {sub}
                </AppText>
              ) : null}
            </View>
            <ChevronsUpDown color="#262636" size={16} />
          </Press>
        </View>
        {profile ? (
          <View style={[styles.popup, { bottom: meHeight + 3 }]}>
            <ScrollView alwaysBounceVertical={false} scrollsToTop={false} showsVerticalScrollIndicator={false} style={{ maxHeight: windowHeight * 0.6 }}>
              {popupRow(groupLabel(locale, 'profile'), () => go(PROFILE_HREF))}
              {popupRow(t.accountSettings, () => go(ACCOUNT_HREF))}
              {me.switchableOrganizations.length >= 2 ? (
                <Press
                  accessibilityRole="button"
                  onPress={() => {
                    setProfile(false);
                    onSwitchCompany();
                  }}
                  style={styles.companySpace}
                  contentStyle={styles.company}
                >
                  <ArrowLeftRight color={ui.muted} size={18} />
                  <AppText style={styles.companyText}>{t.switchCompany}</AppText>
                  {sidebar ? null : <AppText style={styles.companyMeta}>{fill(t.moreCount, { count: others })}</AppText>}
                  <ChevronRight color="#b4b1bf" size={16} />
                </Press>
              ) : null}
              <View style={styles.logout}>
                <Press
                  accessibilityRole="button"
                  onPress={() => {
                    setProfile(false);
                    onLogout();
                  }}
                  contentStyle={styles.row}
                  pressedStyle={styles.pressed}
                >
                  <AppText style={[styles.rowText, styles.pinnedText, styles.logoutText]}>{t.logout}</AppText>
                </Press>
              </View>
            </ScrollView>
          </View>
        ) : null}
      </View>
    </View>
  );
}

const INK = '#262636';
/** 웹 `letter-spacing: -0.025em`. */
const tight = (size: number) => -0.025 * size;

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  body: { flex: 1 },
  top: { minHeight: 60, flexDirection: 'row', alignItems: 'center' },
  brandSpace: { marginRight: 'auto' },
  brand: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7 },
  brandText: { fontSize: 21, fontWeight: '600', letterSpacing: -0.63, color: INK },
  topButton: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center' },
  search: { minHeight: 44, borderRadius: 12, backgroundColor: '#f5f5f8', paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, letterSpacing: tight(16), color: INK },
  scroll: { flex: 1 },
  row: { minHeight: 44, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 6 },
  subRow: { paddingLeft: 30 },
  rowOn: { backgroundColor: ui.activeFill },
  pressed: { backgroundColor: '#f6f5fa' },
  rowText: { flexShrink: 1, fontSize: 16, lineHeight: 21.6, fontWeight: '500', letterSpacing: tight(16), color: INK },
  subText: { fontSize: 15, lineHeight: 20.25, fontWeight: '400', letterSpacing: tight(15), color: '#49485b' },
  pinnedText: { fontSize: 15, lineHeight: 20.25, letterSpacing: tight(15) },
  rowTextOn: { fontWeight: '700', color: ui.menuActive },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: ui.primary },
  chevron: { marginLeft: 'auto' },
  count: { marginLeft: 'auto', borderRadius: 20, backgroundColor: '#eee9ff', paddingHorizontal: 9, paddingVertical: 2 },
  countText: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: ui.menuActive },
  empty: { padding: 16, fontSize: 16, lineHeight: 24, letterSpacing: tight(16), color: '#656578' },
  pinned: { flexGrow: 0, flexShrink: 0, borderTopWidth: 1, borderTopColor: '#ececf2' },
  me: { minHeight: 60, borderRadius: 10, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingVertical: 6 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center', backgroundColor: '#ede9fc' },
  avatarText: { fontSize: 15, lineHeight: 20, fontWeight: '500', color: ui.menuActive },
  meText: { flex: 1, minWidth: 0 },
  meName: { fontSize: 15, lineHeight: 20.25, fontWeight: '700', letterSpacing: tight(15), color: INK },
  meSub: { fontSize: 12, lineHeight: 16, letterSpacing: tight(12), color: ui.muted },
  popup: {
    position: 'absolute',
    left: 0,
    right: 0,
    padding: 7,
    borderRadius: 17,
    borderWidth: 1,
    borderColor: '#ededf2',
    backgroundColor: ui.background,
    boxShadow: '0 8px 34px #1b153326, 0 1px 4px #1b15330d',
  },
  companySpace: { marginVertical: 8 },
  company: { minHeight: 44, borderRadius: 12, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, backgroundColor: '#f7f7f9' },
  companyText: { flex: 1, paddingVertical: 10, fontSize: 15, lineHeight: 19.5, letterSpacing: tight(15), color: ui.ink },
  companyMeta: { fontSize: 13, lineHeight: 18, color: ui.muted },
  logout: { borderTopWidth: 1, borderTopColor: '#eeeeee' },
  logoutText: { color: '#ab3544' },
});
