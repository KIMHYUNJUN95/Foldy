// 홈의 건물 지도 구역 — 볼 수 없는 사람 · 건물이 없는 회사에는 자리도 없다. 못 읽었으면 다른 구역처럼 문구와 다시 시도.
import { StyleSheet, View } from 'react-native';

import type { HomeCopy } from '../../../i18n/copy';
import { ui } from '../../../ui/tokens';
import type { HomeMapState } from '../../store';
import { LoadError, SectionTitle } from '../../ui/parts';
import type { Scroller } from '../../ui/scroller';
import { map as color } from '../palette';
import { MapCard } from './MapCard';

export const showsMap = ({ phase, data }: HomeMapState) => phase !== 'hidden' && data?.buildings.length !== 0;

type Props = {
  t: HomeCopy;
  loading: string;
  map: HomeMapState;
  scroller: Scroller;
  /** 바뀌지 않는 함수 — 카드가 자료가 바뀔 때만 다시 그려지게. */
  onRetry: () => void;
  onOpenHref: (href: string) => void;
};

export function MapSection({ t, loading, map, scroller, onRetry, onOpenHref }: Props) {
  if (!showsMap(map)) return null;
  const error = <LoadError t={t} reload={{ onRetry, busy: map.busy }} align={map.data ? 'flex-start' : 'center'} size={map.data ? 13 : 14} style={map.data ? undefined : styles.none} />;
  return (
    <>
      <SectionTitle>{t['map.title']}</SectionTitle>
      {map.data ? (
        <>
          {/* 보던 지도는 남기되 새것이 아님을 알린다. */}
          {map.failed ? error : null}
          <MapCard t={t} data={map.data} scroller={scroller} onOpenHref={onOpenHref} />
        </>
      ) : map.phase === 'loading' ? (
        <Bones label={loading} />
      ) : (
        error
      )}
    </>
  );
}

/** 처음 읽는 동안의 자리. */
function Bones({ label }: { label: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.card}>
      <View style={[styles.bone, styles.short]} />
      <View style={[styles.bone, styles.long]} />
      {[0, 1].map((row) => (
        <View key={row} style={styles.row}>
          {[0, 1].map((lot) => (
            <View key={lot} style={styles.lot}>
              <View style={styles.model} />
              <View style={[styles.bone, styles.name]} />
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

const BONE = '#f4f4f7';
const styles = StyleSheet.create({
  none: { paddingVertical: 18, paddingHorizontal: 4 },
  card: { gap: 14, padding: 14, borderWidth: 1, borderColor: color.border, borderRadius: 24, backgroundColor: ui.background },
  bone: { height: 10, borderRadius: 5, backgroundColor: BONE },
  short: { width: '18%' },
  long: { width: '62%' },
  row: { flexDirection: 'row', gap: 14 },
  lot: { flex: 1, alignItems: 'center', gap: 10 },
  model: { width: '78%', maxWidth: 200, height: 110, borderRadius: 16, backgroundColor: BONE },
  name: { width: '56%', maxWidth: 140, height: 22, borderRadius: 9 },
});
