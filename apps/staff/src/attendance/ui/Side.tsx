// 근태 홈의 안내 · 바로가기 · 오늘 기록 — 모습은 웹 attendance-home.tsx 의 `att-warn` · `att-idcard` · `entryrow` · `att-todaylog`.
import { StyleSheet, View } from 'react-native';
import Svg, { Line } from 'react-native-svg';

import type { AttendanceCopy } from '../../i18n/copy';
import { TOUCH } from '../../home/ui/parts';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import type { IconName } from '../icons';
import { SMEAR, leading, look, pay, size, warnBody, warnTitle } from '../look';
import type { LogRow, NoticeView, idCardText, monthOf } from '../view';
import { Icon } from './parts';

export function Notices({ items }: { items: NoticeView[] }) {
  if (items.length === 0) return null;
  return (
    <View style={styles.notices}>
      {items.map(({ key, title, body, over }) => (
        <View key={key} accessible style={[styles.warn, over && styles.over]}>
          <AppText style={[styles.warnTitle, over && styles.overTitle]}>{title}</AppText>
          <AppText style={styles.warnBody}>{body}</AppText>
        </View>
      ))}
    </View>
  );
}

export function IdCard({ t, card, onOpen }: { t: AttendanceCopy; card: NonNullable<ReturnType<typeof idCardText>>; onOpen: () => void }) {
  const { title, body, expired } = card;
  return (
    <Press accessibilityRole="link" accessibilityLabel={`${title}, ${body}, ${t.idCardAction}`} onPress={onOpen} style={styles.cardGap} contentStyle={[styles.card, expired && styles.over]}>
      <View style={styles.cardText}>
        <AppText style={[styles.cardTitle, expired && styles.expired]}>{title}</AppText>
        <AppText style={styles.cardBody}>{body}</AppText>
      </View>
      <AppText style={[styles.cardAction, expired && styles.expired]}>{t.idCardAction}</AppText>
    </Press>
  );
}

/** 가린 금액 — 웹은 글자를 흐리지만, 앱은 금액을 아예 그리지 않고 같은 옅기의 자국만 그린다(화면 읽기 · 캡처에도 없다). */
function Smear({ none }: { none: boolean }) {
  const { width, opacity } = none ? SMEAR.none : SMEAR.amount;
  const [w, h] = [width + SMEAR.spread * 2, SMEAR.height + SMEAR.spread * 2];
  return (
    <Svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} style={styles.smear}>
      {SMEAR.layers.map((thick) => (
        <Line key={thick} x1={h / 2} x2={w - h / 2} y1={h / 2} y2={h / 2} stroke={pay} strokeWidth={thick} strokeLinecap="round" strokeOpacity={opacity / SMEAR.layers.length} />
      ))}
    </Svg>
  );
}

type ShortcutsProps = {
  t: AttendanceCopy;
  month: ReturnType<typeof monthOf>;
  /** 이번 달 값을 아직 읽는 중 — 값 자리를 비워 둔다. */
  loading: boolean;
  masked: boolean;
  onMask: () => void;
  onOpenHref: (href: string) => void;
  /** 오른쪽 칸의 맨 위(태블릿) — 웹처럼 제목 위를 좁힌다. */
  first: boolean;
};

type Row = { key: string; icon: IconName; title: string; sub: string };

export function Shortcuts({ t, month, loading, masked, onMask, onOpenHref, first }: ShortcutsProps) {
  const rows: Row[] = [
    { key: 'history', icon: 'clock', title: t.homeHistTitle, sub: t.homeHistSub },
    { key: 'pay', icon: 'wallet', title: t.homePayTitle, sub: t.homePaySub },
    { key: 'leave', icon: 'beach', title: t.homeLeaveTitle, sub: t.homeLeaveSub },
    { key: 'roster', icon: 'users', title: t.homeRosterTitle, sub: t.homeRosterSub },
    { key: 'transport', icon: 'bus', title: t.transportTitle, sub: t.transportSub },
  ];
  return (
    <View>
      <AppText accessibilityRole="header" style={[styles.section, first && styles.sectionFirst]}>
        {t.homeShortcutLabel}
      </AppText>
      {rows.map(({ key, icon, title, sub }, index) => {
        const isPay = key === 'pay';
        // 못 읽은 값은 「없음」처럼 두지 않고 부제 자리에 적는다. 가려 두었어도 적는다.
        const failed = month.failed && !loading && (isPay || key === 'history');
        const line = failed ? t.loadError : sub;
        const value = loading || failed ? null : isPay ? (masked ? null : (month.pay ?? '---')) : key === 'history' ? month.hours : null;
        const open = () => onOpenHref(`/mobile/attendance/${key}`);
        return (
          <View key={key}>
            {index > 0 ? <View style={styles.line} /> : null}
            <View style={styles.rowWrap}>
              <Press
                accessibilityRole="link"
                accessibilityLabel={[title, line, value].filter(Boolean).join(', ')}
                onPress={open}
                scaleTo={1}
                style={styles.fill}
                contentStyle={styles.row}
                pressedStyle={styles.pressed}
              >
                <View style={styles.tile}>
                  <Icon name={icon} color={look.primaryInk} size={19} />
                </View>
                <View style={styles.fill}>
                  <AppText style={styles.rowTitle}>{title}</AppText>
                  <AppText style={styles.rowSub}>{line}</AppText>
                </View>
                <View style={styles.end}>
                  {value ? <AppText style={[styles.value, isPay && styles.pay]}>{value}</AppText> : isPay && masked && !loading && !failed ? <Smear none={month.pay === null} /> : null}
                  {isPay ? null : <Icon name="chevR" color={look.chevron} size={16} />}
                </View>
              </Press>
              {isPay ? (
                // 줄 안에 단추를 넣으면 화면 읽기가 못 고른다 — 나란히 둔다.
                <>
                  <Press accessibilityRole="switch" accessibilityLabel={t.homePayHide} accessibilityState={{ checked: masked }} onPress={onMask} style={styles.eye}>
                    <Icon name={masked ? 'eyeOff' : 'eye'} color={look.faint} size={15} />
                  </Press>
                  <Icon name="chevR" color={look.chevron} size={16} />
                </>
              ) : null}
            </View>
          </View>
        );
      })}
    </View>
  );
}

export function TodayLog({ t, rows }: { t: AttendanceCopy; rows: LogRow[] }) {
  if (rows.length === 0) return null;
  return (
    <View>
      <AppText accessibilityRole="header" style={[styles.section, styles.logTitle]}>
        {t.homeTodayLog}
      </AppText>
      {rows.map(({ key, text, time, now }, index) => (
        <View key={key} accessible>
          {index > 0 ? <View style={[styles.line, styles.logLine]} /> : null}
          <View style={styles.log}>
            <View style={[styles.logDot, now && styles.logDotNow]} />
            <AppText style={styles.logText}>{text}</AppText>
            {time ? (
              <AppText numbers style={styles.logTime}>
                {time}
              </AppText>
            ) : null}
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  notices: { marginTop: 20, gap: 12 },
  warn: { gap: 4, paddingVertical: 13, paddingHorizontal: 15, borderRadius: 14, backgroundColor: look.warnFill },
  over: { backgroundColor: look.overFill },
  warnTitle: { ...leading(13), fontWeight: '600', color: warnTitle },
  overTitle: { color: look.overInk },
  warnBody: { fontSize: 12.5, lineHeight: 19, fontWeight: '600', color: warnBody },
  cardGap: { marginBottom: 14 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 13, paddingHorizontal: 15, borderRadius: 14, backgroundColor: look.tile },
  cardText: { flex: 1, gap: 3 },
  cardTitle: { fontSize: 14, lineHeight: 19, fontWeight: '600', color: look.cardTitle },
  cardBody: { fontSize: 12.5, lineHeight: 19, fontWeight: '500', color: look.cardBody },
  cardAction: { fontSize: 13, fontWeight: '600', color: look.primaryInk },
  expired: { color: look.expiredInk },
  section: { marginTop: 24, minHeight: 44, lineHeight: 44, fontSize: 17, fontWeight: '600', letterSpacing: -0.17, color: look.ink },
  sectionFirst: { marginTop: 6 },
  line: { height: StyleSheet.hairlineWidth, marginLeft: 48, backgroundColor: ui.separator },
  rowWrap: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  end: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  smear: { margin: -SMEAR.spread },
  row: { minHeight: size.row, flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 8 },
  pressed: { backgroundColor: look.wash },
  tile: { width: size.tile, height: size.tile, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: look.tile },
  rowTitle: { ...leading(16), fontWeight: '500', color: look.ink },
  rowSub: { marginTop: 2, ...leading(13), color: look.faint },
  value: { fontSize: 15, fontWeight: '500', color: look.faint, fontVariant: ['tabular-nums'] },
  pay: { color: pay },
  // 웹처럼 바탕이 없고 줄에서는 28 만 차지한다. 누르는 자리는 44 · 48 그대로라 옆과 겹친다.
  eye: { width: TOUCH, height: TOUCH, marginHorizontal: -(TOUCH - 28) / 2, alignItems: 'center', justifyContent: 'center' },
  logTitle: { marginTop: 22 },
  logLine: { marginLeft: 20 },
  log: { minHeight: size.logRow, flexDirection: 'row', alignItems: 'center', gap: 12 },
  logDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: look.dot },
  logDotNow: { backgroundColor: look.primary },
  logText: { flex: 1, fontSize: 16, color: look.ink },
  logTime: { fontSize: 13, color: look.faint },
});
