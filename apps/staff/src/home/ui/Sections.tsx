// 홈의 나머지 구역 — 중요 공지 · 진행 중 청소 · 빠른 실행 · 오늘 기록. 모습은 웹 홈(src/app/mobile/page.tsx)과 같다.
import { ChevronRight, Package, Search, Shirt, Sparkles, Timer, Wrench, type LucideIcon } from 'lucide-react-native';
import { useLayoutEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, View, useWindowDimensions } from 'react-native';

import type { AppHomeActivityType, AppHomeImportantNotice } from '../../core/contract';
import type { QuickActionId } from '../../core/tabEdit';
import type { Copy, HomeCopy } from '../../i18n/copy';
import { QUICK_LOOK } from '../../shell/QuickSheet';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import type { HomeData } from '../parse';
import { QUICK_GAP, activityText, quickColumns, taskText, type HomeLayout } from '../view';
import { Elapsed, LoadError, TOUCH, tone, type Reload } from './parts';

export function ImportantNotice({ t, notice, layout, onOpenHref }: { t: HomeCopy; notice: AppHomeImportantNotice; layout: HomeLayout; onOpenHref: (href: string) => void }) {
  const wide = layout !== 'phone';
  return (
    <Press
      accessibilityRole="button"
      accessibilityLabel={`${t.noticeTitle}, ${t.noticeImportant}, ${notice.title}`}
      onPress={() => onOpenHref(notice.href)}
      contentStyle={[styles.notice, wide && styles.noticeWide, layout === 'tablet' && styles.noticeTablet]}
    >
      <View style={[styles.fill, wide && styles.noticeRow]}>
        <View style={[styles.noticeHead, wide && styles.flat]}>
          {wide ? null : (
            <>
              <AppText style={styles.noticeKind}>{t.noticeTitle}</AppText>
              <AppText style={styles.noticeDot}>·</AppText>
            </>
          )}
          <AppText style={[styles.noticeMark, wide && styles.noticeMarkWide]}>{t.noticeImportant}</AppText>
        </View>
        <AppText numberOfLines={1} style={[styles.strongLine, wide && styles.shrink]}>
          {notice.title}
        </AppText>
      </View>
      <ChevronRight color={tone.dim} size={18} />
    </Press>
  );
}

export function Cleaning({ t, cleaning, now, running, reload }: { t: HomeCopy; cleaning: HomeData['cleaning']; now: () => number; running: boolean; reload: Reload }) {
  if (cleaning.status === 'error') return <LoadError t={t} reload={reload} align="flex-start" size={13} style={styles.taskNone} />;
  if (cleaning.status === 'empty') return <AppText style={[styles.taskNone, styles.taskNoneText]}>{t.cleaningNone}</AppText>;
  const { place, task, startedAt } = cleaning.data;
  const kind = taskText(t, task);
  return (
    <View style={styles.task}>
      <View style={styles.taskIcon}>
        <Timer color={ui.primary} size={22} />
      </View>
      <View accessible style={styles.fill}>
        {/* 좁은 칸에서 건물 이름에 밀려 방 번호가 잘리지 않게 두 줄까지. */}
        <AppText numberOfLines={2} style={styles.strongLine}>
          {place}
        </AppText>
        {kind ? <AppText style={styles.taskKind}>{kind}</AppText> : null}
      </View>
      <View accessible style={styles.taskRight}>
        <AppText style={styles.taskElapsedName}>{t.cleaningElapsed}</AppText>
        <Elapsed startedAt={startedAt} now={now} running={running} render={(text) => <AppText numbers style={styles.taskElapsed}>{text}</AppText>} />
      </View>
    </View>
  );
}

export function QuickActions({ t, actions, narrow, onOpenHref }: { t: Copy; actions: readonly { id: QuickActionId; href: string }[]; narrow: boolean; onOpenHref: (href: string) => void }) {
  const { fontScale } = useWindowDimensions();
  const row = useRef<ComponentRef<typeof View>>(null);
  /** 놓을 자리의 실제 폭 — 그리기 전에 잰다. */
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    row.current?.measure((_x, _y, measured) => setWidth(measured));
  }, []);
  const columns = width > 0 ? quickColumns(width, narrow ? 12 : 13, fontScale) : 4;
  return (
    <View ref={row} onLayout={(event) => setWidth(event.nativeEvent.layout.width)} style={styles.quick}>
      {actions.map(({ id, href }) => {
        const { icon: Icon, label } = QUICK_LOOK[id];
        return (
          <Press key={id} accessibilityRole="button" accessibilityLabel={t[label]} onPress={() => onOpenHref(href)} style={columns === 4 ? styles.quickFour : styles.quickTwo} contentStyle={styles.quickItem}>
            <View style={styles.quickIcon}>
              <Icon color={ui.primary} size={24} />
            </View>
            {/* 웹은 한 줄에서 자르지만, 글자를 키운 기기에서 이름이 잘리지 않게 두 줄까지 둔다. */}
            <AppText numberOfLines={2} style={[styles.quickName, narrow && styles.quickNarrow]}>
              {t[label]}
            </AppText>
          </Press>
        );
      })}
    </View>
  );
}

const LOG_ICON: Record<AppHomeActivityType, LucideIcon> = {
  cleaning_completed: Sparkles,
  lost_item_reported: Search,
  maintenance_reported: Wrench,
  order_requested: Package,
  linen_returned: Shirt,
};

export function Log({ t, activity, reload }: { t: HomeCopy; activity: HomeData['activity']; reload: Reload }) {
  if (activity.status === 'error') return <LoadError t={t} reload={reload} align="center" style={styles.logNone} />;
  if (activity.status === 'empty') return <AppText style={[styles.logNone, styles.logNoneText]}>{t.logEmpty}</AppText>;
  return (
    <View>
      {activity.data.map((row, index) => {
        const Icon = LOG_ICON[row.type];
        return (
          <View key={row.id} accessible style={styles.log}>
            <Icon color={tone.faint} size={18} />
            {/* 구분선은 글자가 시작하는 곳부터. */}
            <View style={[styles.logBody, index > 0 && styles.line]}>
              <View style={styles.fill}>
                <AppText style={styles.logWhat}>{activityText(t, row)}</AppText>
                {row.place ? (
                  <AppText numberOfLines={2} style={styles.logPlace}>
                    {row.place}
                  </AppText>
                ) : null}
              </View>
              <AppText numbers style={styles.logTime}>{row.timeLabel}</AppText>
            </View>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  shrink: { flexShrink: 1 },
  flat: { marginBottom: 0 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  strongLine: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: ui.ink },

  notice: { minHeight: TOUCH, flexDirection: 'row', alignItems: 'center', gap: 12 },
  noticeWide: { paddingVertical: 12, paddingHorizontal: 14, borderRadius: 12, backgroundColor: tone.wash, marginBottom: 4 },
  noticeTablet: { paddingVertical: 10, marginBottom: 0 },
  noticeRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  noticeHead: { flexDirection: 'row', alignItems: 'center', gap: 7, marginBottom: 4 },
  noticeKind: { fontSize: 12, lineHeight: 18, color: tone.faint },
  noticeDot: { fontSize: 12, lineHeight: 18, color: '#c9c6d3' },
  noticeMark: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: ui.danger },
  noticeMarkWide: { fontSize: 13, lineHeight: 19 },

  task: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  taskIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: tone.tile },
  taskKind: { marginTop: 2, fontSize: 13, lineHeight: 19, color: tone.faint },
  taskRight: { alignItems: 'flex-end' },
  taskElapsedName: { fontSize: 11, lineHeight: 16, color: tone.faint },
  taskElapsed: { marginTop: 2, fontSize: 15, lineHeight: 22, fontWeight: '600', color: ui.ink },
  taskNone: { paddingVertical: 4 },
  taskNoneText: { fontSize: 14, lineHeight: 21, color: ui.muted },

  quick: { flexDirection: 'row', flexWrap: 'wrap', columnGap: QUICK_GAP, rowGap: 16 },
  // 네 칸 기준 폭 — 권한이 없어 셋이 되어도 칸이 넓어지지 않는다.
  quickFour: { width: '23%', flexGrow: 1, maxWidth: '25%' },
  quickTwo: { width: '48%', flexGrow: 1, maxWidth: '50%' },
  quickItem: { alignItems: 'center', gap: 8, paddingVertical: 2 },
  quickIcon: { width: 58, height: 58, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: tone.tile },
  quickName: { fontSize: 13, lineHeight: 18, fontWeight: '500', textAlign: 'center', color: tone.soft },
  quickNarrow: { fontSize: 12, lineHeight: 17, letterSpacing: -0.24 },

  log: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  logBody: { flex: 1, minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  logWhat: { fontSize: 15, lineHeight: 22, color: ui.ink },
  logPlace: { marginTop: 2, fontSize: 13, lineHeight: 19, color: ui.muted },
  logTime: { fontSize: 13, lineHeight: 19, color: tone.faint },
  logNone: { paddingVertical: 18, paddingHorizontal: 4 },
  logNoneText: { fontSize: 14, lineHeight: 21, textAlign: 'center', color: ui.muted },
});
