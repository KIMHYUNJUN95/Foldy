// 손님 정보(예약 · 자동 안내 · 출입 번호) — 좁은 화면은 대화 위로 밀려 들어오는 화면(`InfoPane`), 두 칸은 대화의 시트가 같은 내용(`ReservationInfo`)을 그린다.
import { ChevronLeft } from 'lucide-react-native';
import { ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native';

import type { AppGuestThread } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { autoRunStatusText, channelName, formatAutoAt, formatStayParts, guestsText, languageName, nightsText } from '../format';
import { sideGap } from '../layout';
import type { PlaceNamer } from '../places';
import type { Writer } from '../write';

import { AccessCodes } from './AccessCodes';
import { COLUMN_MAX, gm } from './common';

type Props = {
  data: AppGuestThread;
  copy: GuestCopy;
  t: Copy;
  locale: string;
  namer: PlaceNamer;
  /** 이 화면을 보고 있을 때만 준다 — 다른 탭으로 가면 null 이 되어 받아 둔 출입 번호를 지운다. */
  writer: Writer | null;
  bottomInset: number;
  onBack: () => void;
};

export function InfoPane({ data, copy, t, locale, namer, writer, bottomInset, onBack }: Props) {
  const { width } = useWindowDimensions();
  const side = sideGap({ width, pane: null });
  return (
    <View style={styles.root}>
      <View style={styles.head}>
        <Press onPress={onBack} accessibilityRole="button" accessibilityLabel={copy.back} contentStyle={styles.back} pressedStyle={styles.pressed}>
          <ChevronLeft size={22} color={ui.ink} strokeWidth={2} />
        </Press>
        <AppText numberOfLines={1} accessibilityRole="header" style={styles.title}>
          {namer.place(data.reservation.propertyName, data.reservation.roomLabel) || copy.bookingInfo}
        </AppText>
      </View>
      {/* 상태 줄 누르기는 목록만 받는다. */}
      <ScrollView
        scrollsToTop={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[styles.content, { maxWidth: COLUMN_MAX + side * 2, paddingHorizontal: side, paddingBottom: 24 + bottomInset }]}
      >
        <ReservationInfo data={data} copy={copy} t={t} locale={locale} writer={writer} />
      </ScrollView>
    </View>
  );
}

export function ReservationInfo({ data, copy, t, locale, writer }: { data: AppGuestThread; copy: GuestCopy; t: Copy; locale: string; writer: Writer | null }) {
  const r = data.reservation;
  const stay = formatStayParts(r.checkInDate, r.checkOutDate, locale);
  const nights = nightsText(r, copy);
  const guests = guestsText(r, copy);
  const language = languageName(r.guestLanguage, locale);
  // 채널 번호를 먼저(직원이 채널 화면에서 찾는 번호) — Beds24 번호는 그 아래.
  const number = r.channelReference ?? r.bookingNumber;
  return (
    <View>
      <InfoRow label={copy.dates} value={stay ? `${stay.from} – ${stay.to}` : copy.unknownValue} sub={stay ? nights : null} first />
      <InfoRow label={copy.guests} value={guests ?? copy.unknownValue} />
      <InfoRow label={copy.channel} value={[channelName(r.channel, copy), language].filter(Boolean).join(' · ')} />
      <InfoRow label={copy.bookingNumber} value={number} sub={r.channelReference && r.bookingNumber ? fill(copy.beds24Number, { n: r.bookingNumber }) : null} selectable />
      {r.guestEmail ? <InfoRow label={t.guestEmailLabel} value={r.guestEmail} selectable /> : null}
      <View style={styles.runs}>
        <AppText accessibilityRole="header" style={styles.runsTitle}>
          {copy.autoPanelTitle}
        </AppText>
        {data.autoRuns.length === 0 ? (
          <AppText style={styles.runsEmpty}>{copy.autoPanelEmpty}</AppText>
        ) : (
          data.autoRuns.map((run) => {
            const status = autoRunStatusText(run, copy);
            return (
              <View key={run.id} style={styles.run}>
                <AppText style={styles.runName}>{run.ruleName}</AppText>
                <AppText style={[styles.runLine, status.urgent && styles.urgent]}>{`${formatAutoAt(run.scheduledAt, locale)} · ${status.text}`}</AppText>
              </View>
            );
          })
        )}
      </View>
      {writer ? <AccessCodes writer={writer} conversationId={data.conversation.id} copy={copy} /> : null}
    </View>
  );
}

function InfoRow({ label, value, sub, first, selectable }: { label: string; value: string; sub?: string | null; first?: boolean; selectable?: boolean }) {
  return (
    <View style={[styles.info, !first && styles.infoLine]} accessible={!selectable} accessibilityLabel={selectable ? undefined : [label, value, sub].filter(Boolean).join(', ')}>
      <AppText style={styles.infoLabel}>{label}</AppText>
      <View style={styles.infoValueBox}>
        <AppText selectable={selectable} style={styles.infoValue}>
          {value}
        </AppText>
        {sub ? <AppText style={styles.infoSub}>{sub}</AppText> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  // 대화 머리와 같은 줄 — 밀려 들어올 때 뒤로 단추 자리가 바뀌지 않는다.
  head: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingVertical: 4 },
  back: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: ui.pressFill },
  title: { flex: 1, paddingHorizontal: 8, fontSize: 18, lineHeight: 24, fontWeight: '700', color: ui.ink },
  content: { width: '100%', alignSelf: 'center' },
  urgent: { color: gm.urgent },
  info: { minHeight: 44, flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10 },
  infoLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  infoLabel: { width: 84, fontSize: 13, lineHeight: 20, color: ui.muted },
  infoValueBox: { flex: 1, gap: 2 },
  infoValue: { fontSize: 14, lineHeight: 20, color: ui.ink, fontVariant: ['tabular-nums'] },
  infoSub: { fontSize: 12, lineHeight: 17, color: ui.muted, fontVariant: ['tabular-nums'] },
  runs: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator, paddingTop: 14, marginTop: 4, paddingBottom: 4 },
  runsTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.ink, marginBottom: 4 },
  runsEmpty: { fontSize: 13, lineHeight: 19, color: ui.muted, paddingVertical: 6 },
  run: { minHeight: 48, justifyContent: 'center', paddingVertical: 6, gap: 2 },
  runName: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.ink },
  runLine: { fontSize: 12, lineHeight: 17, color: ui.muted },
});
