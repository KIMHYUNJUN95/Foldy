// 출근 칸 — 상태를 보여 주고 누르면 근태 화면(웹)으로 간다. **여기서 출퇴근을 기록하지 않는다.**
import { QrCode } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';

import type { HomeCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import type { HomeData } from '../parse';
import { clockView } from '../view';
import { Elapsed } from './parts';

type Props = { t: HomeCopy; clock: HomeData['clock']; now: () => number; running: boolean; onOpenHref: (href: string) => void };

export function Clock({ t, clock, now, running, onOpenHref }: Props) {
  const open = clock.status === 'ok' ? clock.data : null;
  const { status, title, sub, cta } = clockView(t, clock);
  // 흐르는 숫자는 읽지 않는다(초마다 다시 읽힌다) — 대신 출근 시각을 읽는다.
  const spoken = open ? [status, `${t.clockSite} ${open.siteName}`, `${t.clockTime} ${open.clockInTimeLabel}`, cta] : [status, title, sub, cta].filter(Boolean);

  return (
    <Press accessibilityRole="button" accessibilityLabel={spoken.join(', ')} onPress={() => onOpenHref('/mobile/attendance')} scaleTo={0.995} contentStyle={styles.card}>
      {status ? (
        <View style={styles.state}>
          <View style={[styles.ring, open && styles.ringOn]}>
            <View style={[styles.dot, open && styles.dotOn]} />
          </View>
          <AppText style={[styles.stateText, open && styles.stateOn]}>{status}</AppText>
        </View>
      ) : null}
      {open?.clockInAt ? (
        <Elapsed
          startedAt={open.clockInAt}
          now={now}
          running={running}
          render={(text) => (
            <AppText numbers numberOfLines={1} adjustsFontSizeToFit style={styles.timer}>
              {text}
            </AppText>
          )}
        />
      ) : (
        <AppText style={styles.big}>{title}</AppText>
      )}
      {sub ? <AppText style={styles.sub}>{sub}</AppText> : null}
      {open ? (
        <View style={styles.boxes}>
          <Box name={t.clockSite} value={open.siteName} />
          <Box name={t.clockTime} value={open.clockInTimeLabel} numbers />
        </View>
      ) : null}
      <View style={styles.button}>
        {clock.status === 'empty' ? <QrCode color="#ffffff" size={19} /> : null}
        <AppText style={styles.buttonText}>{cta}</AppText>
      </View>
    </Press>
  );
}

function Box({ name, value, numbers }: { name: string; value: string; numbers?: boolean }) {
  return (
    <View style={styles.box}>
      <AppText numberOfLines={1} style={styles.boxName}>
        {name}
      </AppText>
      <AppText numbers={numbers} style={styles.boxValue}>{value}</AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { gap: 12, marginBottom: 4 },
  state: { minHeight: 28, flexDirection: 'row', alignItems: 'center', gap: 4 },
  // 고리 4 를 자리에 넣어 두어 켜지고 꺼져도 글자가 움직이지 않는다. 점은 왼쪽 선에 맞춘다.
  ring: { width: 15, height: 15, borderRadius: 7.5, marginLeft: -4, alignItems: 'center', justifyContent: 'center' },
  ringOn: { backgroundColor: '#f1ecfd' },
  dot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#b4b1bf' },
  dotOn: { backgroundColor: ui.primary },
  stateText: { fontSize: 13, lineHeight: 19, fontWeight: '600', color: ui.muted },
  stateOn: { color: '#5a30cf' },
  big: { fontSize: 26, lineHeight: 36, fontWeight: '600', letterSpacing: -0.78, color: ui.ink, marginTop: 4 },
  timer: { fontSize: 52, lineHeight: 55, fontWeight: '600', letterSpacing: -1.04, color: ui.ink, marginTop: 4 },
  sub: { fontSize: 14, lineHeight: 21, color: ui.muted },
  boxes: { flexDirection: 'row', gap: 8, marginTop: 6 },
  box: { flex: 1, minHeight: 52, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 12, borderRadius: 12, borderWidth: 1, borderColor: '#e0e0e6' },
  boxName: { position: 'absolute', top: -9, left: 10, maxWidth: '90%', paddingHorizontal: 5, backgroundColor: ui.background, fontSize: 12, lineHeight: 16, fontWeight: '600', color: ui.muted },
  boxValue: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: ui.ink },
  button: { minHeight: 50, marginTop: 4, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 16, paddingVertical: 10, backgroundColor: ui.primary },
  buttonText: { flexShrink: 1, fontSize: 16, lineHeight: 23, fontWeight: '600', textAlign: 'center', color: '#ffffff' },
});
