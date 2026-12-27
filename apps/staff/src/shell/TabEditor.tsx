// 하단 탭 편집 시트의 본문 — 웹 src/components/shell/tab-editor.tsx 와 같은 모양 · 규칙(판정은 core/tabEdit.ts).
// 위: 지금 탭(끌어서 순서, 「−」 로 빼기). 아래: 더할 수 있는 기능(누르면 끝에 들어간다). 저장은 시트가 닫힐 때 셸이 한다.
import { createElement, useEffect, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View, useWindowDimensions, type GestureResponderEvent } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import Svg, { Path } from 'react-native-svg';

import type { MenuRow } from '../core/menu';
import { DRAG_SLOP, MAX_TABS, addTab, dragTarget, moveTab, removeTab } from '../core/tabEdit';
import { fill, navTabLabel, type Copy, type Locale } from '../i18n/copy';
import { AppText } from '../ui/AppText';
import { Press, useReducedMotion } from '../ui/Press';
import { MAX_FONT_SCALE, ui } from '../ui/tokens';
import { haptic } from './haptic';
import { iconFor } from './icons';

const LEAVE_MS = 180;
const POP_MS = 320;
const SETTLE = { duration: 180, easing: Easing.bezier(0.23, 1, 0.32, 1) };

type SlotProps = {
  row: MenuRow;
  label: string;
  removeLabel: string;
  index: number;
  count: number;
  columnWidth: number;
  /** 방금 들어왔다 — 톡 튀어나온다. */
  pop: boolean;
  leaving: boolean;
  onMove: (id: string, target: number) => void;
  onRemove: (id: string) => void;
};

function Slot({ row, label, removeLabel, index, count, columnWidth, pop, leaving, onMove, onRemove }: SlotProps) {
  const reduced = useReducedMotion();
  const [dragging, setDragging] = useState(false);
  const x = useSharedValue(index * columnWidth);
  const size = useSharedValue(pop ? 0.6 : 1);
  const seen = useSharedValue(pop ? 0 : 1);
  const lift = useSharedValue(1);
  const drag = useRef({ startX: 0, startIndex: 0, moved: false });

  // 들어올 때는 톡 튀어나오고, 빠질 때는 작아지며 사라진다.
  useEffect(() => {
    const easing = leaving ? Easing.bezier(0.4, 0, 1, 1) : Easing.bezier(0.34, 1.56, 0.64, 1);
    size.set(withTiming(leaving ? 0.4 : 1, { duration: reduced ? 0 : leaving ? LEAVE_MS : POP_MS, easing }));
    seen.set(withTiming(leaving ? 0 : 1, { duration: reduced ? 0 : LEAVE_MS }));
  }, [leaving, reduced, seen, size]);

  // 끌고 있는 탭은 손을 따라가고, 나머지는 제자리로 미끄러진다.
  useEffect(() => {
    if (!dragging) x.set(reduced ? index * columnWidth : withTiming(index * columnWidth, SETTLE));
    lift.set(reduced ? 1 : withTiming(dragging ? 1.06 : 1, SETTLE));
  }, [columnWidth, dragging, index, lift, reduced, x]);

  const place = useAnimatedStyle(() => ({ opacity: seen.get(), transform: [{ translateX: x.get() }, { scale: size.get() }] }));
  const icon = useAnimatedStyle(() => ({ transform: [{ scale: lift.get() }] }));
  const drop = () => {
    drag.current.moved = false;
    setDragging(false);
  };

  return (
    <Animated.View
      onStartShouldSetResponder={({ nativeEvent }: GestureResponderEvent) => {
        if (count < 2 || leaving || nativeEvent.touches.length > 1) return false;
        drag.current = { startX: nativeEvent.pageX, startIndex: index, moved: false };
        return true;
      }}
      // true 여야 Android 가 끄는 동안 부모 스크롤을 막는다(RN 은 돌려준 값이 true 일 때만 막는다).
      onResponderGrant={() => true}
      onResponderTerminationRequest={() => false}
      onResponderMove={({ nativeEvent }: GestureResponderEvent) => {
        const d = drag.current;
        const dx = nativeEvent.pageX - d.startX;
        if (!d.moved) {
          if (Math.abs(dx) < DRAG_SLOP) return;
          d.moved = true;
          setDragging(true);
        }
        x.set(d.startIndex * columnWidth + dx);
        const target = dragTarget(d.startIndex, dx, columnWidth, count);
        if (target !== index) onMove(row.id, target);
      }}
      onResponderRelease={drop}
      onResponderTerminate={drop}
      style={[styles.slot, { width: columnWidth }, dragging && styles.slotOn, place]}
    >
      <Animated.View style={[styles.icon, dragging && styles.iconOn, icon]}>
        {createElement(iconFor(row.glyph), { color: ui.active, size: 23, strokeWidth: 1.7 })}
        {count > 1 ? (
          <Press
            accessibilityRole="button"
            accessibilityLabel={removeLabel}
            onPress={() => onRemove(row.id)}
            scaleTo={0.85}
            style={styles.minusSpace}
            contentStyle={styles.minusBox}
          >
            <View style={styles.minus}>
              <Svg width={10} height={10} viewBox="0 0 10 10" fill="none">
                <Path d="M2 5h6" stroke="#3a3746" strokeWidth={1.8} strokeLinecap="round" />
              </Svg>
            </View>
          </Press>
        ) : null}
      </Animated.View>
      <AppText numberOfLines={1} style={styles.label}>
        {label}
      </AppText>
    </Animated.View>
  );
}

type Props = {
  /** 지금 탭으로 고를 수 있는 것 전부(이름 · 그림). */
  pool: MenuRow[];
  candidates: MenuRow[];
  ids: string[];
  setIds: (update: (ids: string[]) => string[]) => void;
  locale: Locale;
  t: Copy;
  onDone: () => void;
};

export function TabEditor({ pool, candidates, ids, setIds, locale, t, onDone }: Props) {
  const { height, fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const [popId, setPopId] = useState<string | null>(null);
  /** 방금 뺀 탭 — 목록에서는 바로 빠지고(바로 닫아도 저장된다) 그림만 잠깐 남아 사라진다. */
  const [leaving, setLeaving] = useState<{ row: MenuRow; index: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const current = ids.flatMap((id) => pool.find((row) => row.id === id) ?? []);
  const gone = leaving && !ids.includes(leaving.row.id) ? leaving : null;
  const slots = [...current.map((row, index) => ({ row, index })), ...(gone ? [gone] : [])];
  const addable = candidates.filter((row) => !ids.includes(row.id));
  const isFull = ids.length >= MAX_TABS;
  const columnWidth = width / MAX_TABS;
  // 탭 이름 한 줄의 높이는 기기 글자 크기를 따른다.
  const slotHeight = 56 + 6 + Math.ceil(16 * Math.min(fontScale, MAX_FONT_SCALE));

  const remove = (id: string) => {
    const index = current.findIndex((row) => row.id === id);
    if (leaving || index < 0 || current.length <= 1) return;
    haptic('light');
    setLeaving({ row: current[index], index });
    setIds((list) => removeTab(list, id));
    timer.current = setTimeout(() => setLeaving(null), LEAVE_MS);
  };

  return (
    <View style={styles.root}>
      <View style={styles.current}>
        <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={{ height: slotHeight }}>
          {width > 0
            ? slots.map(({ row, index }) => {
                const label = navTabLabel(locale, row.id);
                return (
                  <Slot
                    key={row.id}
                    row={row}
                    label={label}
                    removeLabel={fill(t.tabEditRemove, { name: label })}
                    index={index}
                    count={current.length}
                    columnWidth={columnWidth}
                    pop={popId === row.id}
                    leaving={gone?.row === row}
                    onMove={(id, target) => {
                      haptic('light');
                      setIds((list) => moveTab(list, id, target));
                    }}
                    onRemove={remove}
                  />
                );
              })
            : null}
        </View>
      </View>

      <AppText accessibilityLiveRegion="polite" style={styles.guide}>
        {isFull ? t.bottomBarFull : t.tabEditAddable}
      </AppText>
      <ScrollView nestedScrollEnabled scrollsToTop={false} showsVerticalScrollIndicator={false} style={{ maxHeight: height * 0.46 }}>
        <View style={styles.grid}>
          {addable.map((row) => {
            const Icon = iconFor(row.glyph);
            const label = navTabLabel(locale, row.id);
            return (
              <Press
                key={row.id}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ disabled: isFull }}
                disabled={isFull}
                onPress={() => {
                  haptic('light');
                  setPopId(row.id);
                  setIds((list) => addTab(list, row.id));
                }}
                scaleTo={0.94}
                style={[styles.addSpace, isFull && styles.faded]}
                contentStyle={styles.add}
              >
                <View style={styles.addIcon}>
                  <Icon color={ui.muted} size={22} strokeWidth={1.7} />
                </View>
                <AppText numberOfLines={1} style={styles.label}>
                  {label}
                </AppText>
              </Press>
            );
          })}
        </View>
      </ScrollView>

      <Press accessibilityRole="button" onPress={onDone} contentStyle={styles.done}>
        <AppText style={styles.doneText}>{t.tabEditDone}</AppText>
      </Press>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { gap: 18 },
  current: { borderRadius: 16, backgroundColor: '#faf8ff', paddingVertical: 14 },
  slot: { position: 'absolute', top: 0, left: 0, alignItems: 'center', gap: 6 },
  slotOn: { zIndex: 2 },
  icon: { width: 56, height: 56, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.fabFill },
  iconOn: { boxShadow: '0 10px 22px -10px rgba(90, 48, 207, 0.45)' },
  minusSpace: { position: 'absolute', top: -18, right: -18 },
  minusBox: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  minus: {
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: ui.background,
    boxShadow: '0 0 0 1px #e4e2ea, 0 2px 6px -2px rgba(22, 20, 31, 0.25)',
  },
  label: { maxWidth: '100%', paddingHorizontal: 2, fontSize: 12, lineHeight: 16, color: '#3a3746' },
  guide: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.muted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 16, paddingBottom: 4 },
  addSpace: { width: '25%' },
  add: { alignItems: 'center', gap: 6 },
  addIcon: { width: 52, height: 52, borderRadius: 16, alignItems: 'center', justifyContent: 'center', backgroundColor: '#f7f7f9' },
  faded: { opacity: 0.4 },
  done: { minHeight: 50, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: ui.primary },
  doneText: { fontSize: 15, lineHeight: 20, fontWeight: '600', color: '#ffffff' },
});
