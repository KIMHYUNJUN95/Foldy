// 폰의 하단 탭 — 흰 바 · 위 모서리 22 · 가운데 「실행 +」. 웹 탭 바(mobile-shell.tsx · globals.css `.tabbar`)와 같은 모양.
// 웹 화면에서는 앱 틀이 위에 겹쳐 그리고, 숨길 때는 아래로 미끄러진다 — 웹 화면의 크기는 바뀌지 않는다.
// 네이티브 화면에서는 그 화면의 첫 화면이 안고 있다(ui/NativeStack `TabRoot`). 글자는 웹처럼 기기 글자 크기를 따르지 않는다.
import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { Plus } from 'lucide-react-native';

import { tabBarHeight } from '../core/layout';
import type { MenuRow } from '../core/menu';
import { countText, tabBadge } from '../core/menuSearch';
import { EASE_PANEL } from '../core/reveal';
import { navTabLabel, type Copy, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press, useReducedMotion } from '../ui/Press';
import { ui } from '../ui/tokens';
import { Dim } from './Dim';
import { NavGlyph } from './NavGlyph';

/** 웹 `--dur-chrome` — 위 줄과 같이 숨고 나온다. */
const HIDE_MS = 340;

type Props = {
  tabs: MenuRow[];
  activeId: string | null;
  locale: Locale;
  t: Copy;
  bottomInset: number;
  /** 그려지는 자리의 아래가 이미 화면 끝에서 떨어진 만큼(Android 아래 안전 영역) — 그만큼 낮게 그려 같은 자리에 놓는다. */
  below?: number;
  badges: Record<string, number>;
  shown: boolean;
  /** 웹 시트가 열린 동안 — 미끄러져 나가는 바도 웹의 막과 같은 어둡기로. */
  dimmed: boolean;
  onTab: (tab: MenuRow) => void;
  onCentre: () => void;
};

export function TabBar({ tabs, activeId, locale, t, bottomInset, below = 0, badges, shown, dimmed, onTab, onCentre }: Props) {
  const reduced = useReducedMotion();
  const height = tabBarHeight(bottomInset) - below;
  const away = useSharedValue(shown ? 0 : 1);

  useEffect(() => {
    away.set(withTiming(shown ? 0 : 1, { duration: reduced ? 0 : HIDE_MS, easing: Easing.bezier(...EASE_PANEL) }));
  }, [away, reduced, shown]);

  const slide = useAnimatedStyle(() => ({ transform: [{ translateY: (height + 40) * away.get() }] }));

  const split = Math.ceil(tabs.length / 2);
  const cell = (tab: MenuRow) => {
    const on = tab.id === activeId;
    const label = navTabLabel(locale, tab.id);
    const count = tabBadge(tab.id, badges);
    return (
      <Press
        key={tab.id}
        accessibilityRole="tab"
        accessibilityState={{ selected: on }}
        accessibilityLabel={count > 0 ? `${label} ${countText(count)}` : label}
        onPress={() => onTab(tab)}
        scaleTo={0.9}
        style={styles.cell}
        contentStyle={styles.cellBox}
      >
        <View>
          <NavGlyph glyph={tab.glyph} on={on} color={on ? ui.active : ui.muted} size={24} />
          {count > 0 ? <View style={styles.dot} /> : null}
        </View>
        <AppText maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.label, on && styles.labelOn]}>
          {label}
        </AppText>
      </Press>
    );
  };

  return (
    <Animated.View
      accessibilityRole="tablist"
      accessibilityLabel={t.tabBarLabel}
      accessibilityElementsHidden={!shown}
      importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
      pointerEvents={shown ? 'auto' : 'none'}
      style={[styles.bar, { height, paddingBottom: Math.max(16, bottomInset) - below }, slide]}
    >
      <View style={styles.side}>{tabs.slice(0, split).map(cell)}</View>
      <Press
        accessibilityRole="button"
        accessibilityLabel={locale === 'ja' ? `${t.quickTab}（${t.quickTitle}）` : t.quickTitle}
        onPress={onCentre}
        scaleTo={0.93}
        style={styles.fab}
        contentStyle={styles.fabBox}
      >
        <View style={styles.circle}>
          <Plus color={ui.fabInk} size={28} strokeWidth={1.8} />
          <View pointerEvents="none" style={styles.cap}>
            <Dim on={dimmed} />
          </View>
        </View>
        <AppText maxFontSizeMultiplier={1} numberOfLines={1} style={[styles.label, styles.fabLabel]}>
          {t.quickTab}
        </AppText>
      </Press>
      <View style={styles.side}>{tabs.slice(split).map(cell)}</View>
      <View pointerEvents="none" style={styles.dim}>
        <Dim on={dimmed} />
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    alignItems: 'flex-end',
    backgroundColor: ui.background,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 14,
    boxShadow: '0 -12px 24px -20px rgba(22, 20, 31, 0.25)',
  },
  side: { flex: 2, flexDirection: 'row', alignItems: 'flex-end' },
  cell: { flex: 1, minWidth: 0 },
  cellBox: { alignItems: 'center', justifyContent: 'flex-end', gap: 4, minHeight: 44 },
  label: { fontSize: 11.5, lineHeight: 14, fontWeight: '600', color: ui.muted },
  labelOn: { color: ui.active },
  dot: {
    position: 'absolute',
    top: -2,
    right: -6,
    width: 11,
    height: 11,
    borderRadius: 5.5,
    borderWidth: 2,
    borderColor: ui.background,
    backgroundColor: ui.primary,
  },
  // 동그라미가 바 위로 16 솟는다. 솟은 부분도 누르는 자리 안이어야 하므로 여백 대신 상자를 그만큼 키운다.
  fab: { flex: 1 },
  fabBox: { alignItems: 'center', gap: 6 },
  fabLabel: { color: '#646578' },
  circle: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.fabFill, overflow: 'hidden' },
  // 바 위로 솟은 만큼(16) — 나머지는 바의 막이 덮는다.
  cap: { position: 'absolute', top: 0, left: 0, width: 54, height: 16 },
  dim: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderTopLeftRadius: 22, borderTopRightRadius: 22, overflow: 'hidden' },
});
