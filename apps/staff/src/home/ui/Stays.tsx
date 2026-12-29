// 오늘 체크인 · 체크아웃 — 숫자 둘과, 누르면 뜨는 건물별 손님 시트. 웹 home-checkinout 과 같다.
import { CalendarCheck2, House } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppHomeReservationList } from '../../core/contract';
import type { HomeCopy } from '../../i18n/copy';
import { haptic } from '../../shell/haptic';
import { AppText } from '../../ui/AppText';
import { NativeSheet } from '../../ui/NativeSheet';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import type { HomeData } from '../parse';
import { LoadError, tone, type Reload } from './parts';

type Kind = 'in' | 'out';
const NONE: AppHomeReservationList = { count: 0, groups: [] };

/** 못 읽었으면 null — 0 으로 그리지 않는다. */
function listOf(stays: HomeData['checkInOut'], kind: Kind): AppHomeReservationList | null {
  if (stays.status === 'error') return null;
  if (stays.status === 'empty') return NONE;
  return kind === 'in' ? stays.data.checkIns : stays.data.checkOuts;
}

export function Stays({ t, stays, reload, align, onOpen }: { t: HomeCopy; stays: HomeData['checkInOut']; reload: Reload; align: 'center' | 'flex-start'; onOpen: (kind: Kind) => void }) {
  if (stays.status === 'error') return <LoadError t={t} reload={reload} align={align} size={15} />;
  return (
    <View style={styles.tiles}>
      {(['in', 'out'] as const).map((kind) => {
        const label = kind === 'in' ? t.stayIn : t.stayOut;
        const count = listOf(stays, kind)?.count ?? 0;
        return (
          <Press
            key={kind}
            accessibilityRole="button"
            accessibilityLabel={`${label} ${count}`}
            onPress={() => {
              haptic('light');
              onOpen(kind);
            }}
            scaleTo={0.98}
            style={styles.fill}
            contentStyle={styles.tile}
          >
            <AppText style={styles.tileName}>{label}</AppText>
            <AppText style={styles.tileCount}>{count}</AppText>
          </Press>
        );
      })}
    </View>
  );
}

/** 시트의 열림 — 화면 배치가 바뀌어도(폴드를 펴도) 닫히지 않게 홈이 들고 있는다. 자료가 비워지면(회사 바꾸기 · 로그아웃) 닫는다. */
export function useStaySheet(hasData: boolean) {
  const [sheet, setSheet] = useState<{ kind: Kind; open: boolean }>({ kind: 'in', open: false });
  if (sheet.open && !hasData) setSheet({ ...sheet, open: false });
  return { ...sheet, show: (kind: Kind) => setSheet({ kind, open: true }), close: () => setSheet((now) => ({ ...now, open: false })) };
}

export function StaySheet({ t, stays, sheet }: { t: HomeCopy; stays: HomeData['checkInOut'] | null; sheet: ReturnType<typeof useStaySheet> }) {
  const { kind } = sheet;
  const list = stays && listOf(stays, kind);
  const title = kind === 'in' ? t.stayInToday : t.stayOutToday;
  const Icon = kind === 'in' ? CalendarCheck2 : House;
  return (
    <NativeSheet
      open={sheet.open}
      onClose={sheet.close}
      header={
        <View accessible accessibilityRole="header" accessibilityLabel={list ? `${title} ${list.count}` : title} style={styles.head}>
          <View style={styles.headIcon}>
            <Icon color={ui.primary} size={19} />
          </View>
          <AppText style={styles.headTitle}>{title}</AppText>
          {list ? <AppText style={styles.headCount}>{list.count}</AppText> : null}
        </View>
      }
    >
      {!list || list.count === 0 ? (
        <AppText style={styles.none}>{!list ? t.loadError : kind === 'in' ? t.stayInEmpty : t.stayOutEmpty}</AppText>
      ) : (
        list.groups.map((group, index) => (
          <View key={group.key} style={index > 0 && styles.groupGap}>
            <View accessible accessibilityRole="header" accessibilityLabel={`${group.label} ${group.items.length}`} style={styles.groupHead}>
              <AppText style={styles.groupName}>{group.label}</AppText>
              <AppText style={styles.groupCount}>{group.items.length}</AppText>
            </View>
            {group.items.map((item, row) => (
              <View key={item.id} accessible style={[styles.guest, row > 0 && styles.line]}>
                {item.place ? <AppText style={styles.room}>{item.place}</AppText> : null}
                <AppText numberOfLines={1} style={styles.guestName}>
                  {item.guestName || t.guestUnknown}
                </AppText>
                {item.source ? <AppText style={styles.source}>{item.source}</AppText> : null}
              </View>
            ))}
          </View>
        ))
      )}
    </NativeSheet>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  tiles: { flexDirection: 'row', gap: 16 },
  tile: { gap: 6, paddingVertical: 2 },
  tileName: { fontSize: 15, lineHeight: 22, color: ui.muted },
  tileCount: { fontSize: 34, lineHeight: 38, fontWeight: '600', letterSpacing: -1.02, color: ui.ink },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9, marginBottom: 12 },
  headIcon: { width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: tone.tile },
  headTitle: { flexShrink: 1, fontSize: 17, lineHeight: 24, fontWeight: '600', color: ui.ink },
  headCount: { fontSize: 13, lineHeight: 19, color: tone.faint },
  groupGap: { marginTop: 14 },
  groupHead: { flexDirection: 'row', alignItems: 'baseline', gap: 6, paddingTop: 4, paddingBottom: 2, paddingHorizontal: 2 },
  groupName: { flexShrink: 1, fontSize: 13, lineHeight: 19, fontWeight: '600', color: ui.muted },
  groupCount: { fontSize: 12, lineHeight: 18, color: tone.faint },
  guest: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 2 },
  line: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  room: { minWidth: 40, maxWidth: '40%', fontSize: 14, lineHeight: 20, fontWeight: '600', fontVariant: ['tabular-nums'], color: ui.ink },
  guestName: { flex: 1, fontSize: 15, lineHeight: 22, fontWeight: '600', color: ui.ink },
  source: { maxWidth: '35%', fontSize: 12, lineHeight: 18, color: tone.faint },
  none: { paddingVertical: 34, paddingHorizontal: 4, fontSize: 14, lineHeight: 21, textAlign: 'center', color: ui.muted },
});
