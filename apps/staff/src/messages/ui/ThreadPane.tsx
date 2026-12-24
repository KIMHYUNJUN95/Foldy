// 대화 보기 — 머리(손님 · 예약 한 줄) · 메시지 · 예약 정보 시트. 읽기만 한다: 답장 · 메모 · 처리 끝 · 번역은 R2-4 에서 옮긴다
// (누를 수 없는 가짜 단추를 두지 않는다).
import { FlashList, type ListRenderItem } from '@shopify/flash-list';
import { AlertCircle, ChevronLeft, Clock, Lock } from 'lucide-react-native';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import type { AppGuestMessage, AppGuestThread } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import {
  autoRunStatusText,
  bookingStateLabel,
  channelName,
  formatAutoAt,
  formatDay,
  formatStayParts,
  formatTime,
  guestsText,
  hostFoot,
  languageName,
  nightsText,
  noteFoot,
} from '../format';
import type { PlaceNamer } from '../places';
import { threadRows, type ThreadRow } from '../rows';
import type { MessagesState, MessagesStore } from '../store';

import { COLUMN_MAX, Empty, gm, Notice, Sheet } from './common';
import { MessageBody, PhotoViewer } from './MessageBody';

type Props = {
  store: MessagesStore;
  thread: MessagesState['thread'];
  copy: GuestCopy;
  t: Copy;
  locale: string;
  now: Date;
  /** 폰 · 폴드 — 목록으로 돌아가는 단추를 둔다(태블릿은 목록이 옆에 있다). */
  onBack: (() => void) | null;
  bottomInset: number;
  namer: PlaceNamer;
};

// 뒤집힌 목록이라 새 메시지는 목록의 「위」(화면에서는 맨 아래)에 들어온다. 맨 아래 가까이에 있으면 새 메시지를 따라가고,
// 위로 올려 읽는 중이면 보던 자리를 지킨다(밀리지 않는다).
const KEEP_PLACE = { autoscrollToTopThreshold: 80 } as const;
const keyOf = (row: ThreadRow) => row.key;
const typeOf = (row: ThreadRow) => (row.type === 'day' ? 'day' : row.message.direction);

export function ThreadPane({ store, thread, copy, t, locale, now, onBack, bottomInset, namer }: Props) {
  const [sheet, setSheet] = useState(false);
  const [viewer, setViewer] = useState<{ messageId: string; index: number } | null>(null);
  const data = thread.data;
  const rows = useMemo(() => (data ? threadRows(data.messages) : []), [data]);

  const channel = data ? channelName(data.conversation.channel, copy) : '';
  const sendEnabled = data?.sendEnabled ?? false;
  const mediaEpoch = thread.mediaEpoch;
  const openPhoto = useCallback((messageId: string, index: number) => setViewer({ messageId, index }), []);

  const renderItem = useCallback<ListRenderItem<ThreadRow>>(
    ({ item }) =>
      item.type === 'day' ? (
        <View style={styles.rowBox}>
          <AppText accessibilityRole="header" style={styles.day}>
            {formatDay(item.ymd, locale, now, copy)}
          </AppText>
        </View>
      ) : (
        <MessageRow
          message={item.message}
          copy={copy}
          locale={locale}
          channel={channel}
          sendEnabled={sendEnabled}
          mediaEpoch={mediaEpoch}
          onImageFailed={store.imageFailed}
          onOpenPhoto={openPhoto}
        />
      ),
    [copy, locale, now, channel, sendEnabled, mediaEpoch, store, openPhoto],
  );

  // 크게 보기에는 볼 수 있는 사진만 — 누른 사진의 자리를 그 목록 안 번호로 바꾼다(웹과 같다).
  const viewing = useMemo(() => {
    if (!viewer || !data) return null;
    const message = data.messages.find((m) => m.id === viewer.messageId);
    if (!message) return null;
    const viewable = message.images.flatMap((image, i) => (image.unavailable ? [] : [{ image, i }]));
    return { images: viewable.map((entry) => entry.image), at: Math.max(0, viewable.findIndex((entry) => entry.i === viewer.index)) };
  }, [viewer, data]);

  const conversation = data?.conversation ?? null;
  const name = conversation ? conversation.guestName || copy.guestUnknown : '';
  const sub = conversation
    ? [channel, namer.place(conversation.propertyName, conversation.roomLabel), bookingStateLabel(conversation, copy, now)].filter(Boolean).join(' · ')
    : '';

  const body = !data ? (
    thread.phase === 'missing' ? (
      <Empty title={copy.notFound} />
    ) : thread.phase === 'offline' ? (
      <Empty title={copy.offlineTitle} body={copy.offlineBody} action={{ label: copy.retryLoad, onPress: () => void store.refreshThread() }} />
    ) : thread.phase === 'error' ? (
      <Empty title={copy.loadFailed} body={copy.loadFailedBody} action={{ label: copy.retryLoad, onPress: () => void store.refreshThread() }} />
    ) : (
      <ThreadSkeleton label={copy.loading} />
    )
  ) : rows.length === 0 ? (
    <Empty title={copy.noMessages} />
  ) : (
    <FlashList
      data={rows}
      renderItem={renderItem}
      keyExtractor={keyOf}
      getItemType={typeOf}
      inverted
      maintainVisibleContentPosition={KEEP_PLACE}
      scrollsToTop={false}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={styles.listContent}
    />
  );

  return (
    <View style={[styles.root, { paddingBottom: bottomInset }]} accessibilityLabel={copy.threadLabel}>
      <View style={styles.head}>
        {onBack ? (
          <Press onPress={onBack} accessibilityRole="button" accessibilityLabel={copy.back} contentStyle={styles.back} pressedStyle={styles.pressed}>
            <ChevronLeft size={24} color={ui.ink} strokeWidth={2} />
          </Press>
        ) : null}
        {conversation ? (
          <Press
            onPress={() => setSheet(true)}
            accessibilityRole="button"
            accessibilityLabel={[name, sub].filter(Boolean).join(', ')}
            accessibilityHint={copy.bookingInfo}
            scaleTo={0.985}
            style={styles.whoWrap}
            contentStyle={[styles.who, !onBack && styles.whoWide]}
            pressedStyle={styles.pressed}
          >
            <AppText numberOfLines={1} accessibilityRole="header" style={styles.name}>
              {name}
            </AppText>
            {sub ? (
              <AppText numberOfLines={1} style={styles.sub}>
                {sub}
              </AppText>
            ) : null}
          </Press>
        ) : (
          <View style={styles.whoWrap} />
        )}
        {/* 넘긴 일이 열려 있다는 표시만 — 넘긴 일 화면은 아직 웹이라 누르는 곳이 아니다. */}
        {data?.openHandoff?.id ? (
          <View style={styles.handoff}>
            <AppText style={styles.handoffText}>{copy.handoffMark}</AppText>
          </View>
        ) : null}
      </View>
      {data && thread.stale ? (
        <Notice text={thread.stale === 'offline' ? copy.offlineTitle : copy.loadFailed} style={styles.stale}>
          <AppText style={styles.staleText}>{thread.stale === 'offline' ? copy.offlineTitle : copy.loadFailed}</AppText>
          <Press onPress={() => void store.refreshThread()} accessibilityRole="button" contentStyle={styles.action}>
            <AppText style={styles.staleAction}>{copy.retryLoad}</AppText>
          </Press>
        </Notice>
      ) : null}
      <View style={styles.fill}>{body}</View>
      {data ? (
        <Sheet
          open={sheet}
          onClose={() => setSheet(false)}
          closeLabel={t.close}
          title={namer.place(data.reservation.propertyName, data.reservation.roomLabel) || copy.bookingInfo}
        >
          <ReservationInfo data={data} copy={copy} locale={locale} />
        </Sheet>
      ) : null}
      {viewing && viewing.images.length > 0 ? (
        <PhotoViewer
          key={`${viewer?.messageId}:${viewer?.index}`}
          images={viewing.images}
          at={viewing.at}
          copy={copy}
          mediaEpoch={mediaEpoch}
          onImageFailed={store.imageFailed}
          onClose={() => setViewer(null)}
        />
      ) : null}
    </View>
  );
}

type MessageRowProps = {
  message: AppGuestMessage;
  copy: GuestCopy;
  locale: string;
  channel: string;
  sendEnabled: boolean;
  mediaEpoch: number;
  onImageFailed: (sourceUrl: string) => 'retrying' | 'gave-up';
  onOpenPhoto: (messageId: string, index: number) => void;
};

const MessageRow = memo(function MessageRow({ message, copy, locale, channel, sendEnabled, mediaEpoch, onImageFailed, onOpenPhoto }: MessageRowProps) {
  const openPhoto = useCallback((index: number) => onOpenPhoto(message.id, index), [onOpenPhoto, message.id]);
  if (message.direction === 'system') {
    return (
      <View style={styles.rowBox}>
        <AppText style={styles.system}>{message.body}</AppText>
      </View>
    );
  }
  const side = message.direction === 'guest' ? 'guest' : 'ours';
  const body = (
    <MessageBody
      body={message.body}
      images={message.images}
      copy={copy}
      textStyle={message.direction === 'internal' ? styles.noteText : styles.text}
      mediaEpoch={mediaEpoch}
      onImageFailed={onImageFailed}
      onOpenPhoto={openPhoto}
    />
  );
  let foot: React.ReactNode;
  let dim = false;
  if (message.direction === 'guest') {
    const extra = message.attachmentCount > 0 ? ` · ${fill(copy.attachments, { n: message.attachmentCount })}` : '';
    foot = <AppText style={styles.foot}>{`${formatTime(message.sentAt, locale)}${extra}`}</AppText>;
  } else if (message.direction === 'internal') {
    foot = (
      <View style={styles.footRow}>
        <Lock size={11} color={ui.muted} strokeWidth={2} />
        <AppText style={[styles.foot, styles.footShrink]}>{noteFoot(message, copy, locale)}</AppText>
      </View>
    );
  } else {
    const line = hostFoot(message, { copy, locale, channel, sendEnabled });
    const status = message.outbox?.status;
    dim = status === 'queued' || status === 'sending';
    const color = line.urgent ? gm.urgent : ui.muted;
    foot = (
      <View style={styles.footRow}>
        {line.icon === 'clock' ? <Clock size={11} color={color} strokeWidth={2} /> : line.icon === 'alert' ? <AlertCircle size={11} color={color} strokeWidth={2} /> : null}
        <AppText style={[styles.foot, styles.footShrink, line.urgent && styles.urgent, styles.footEnd]}>{line.text}</AppText>
      </View>
    );
  }
  return (
    <View style={styles.rowBox}>
      <View style={[styles.message, side === 'guest' ? styles.fromGuest : styles.fromUs]}>
        <View
          style={[
            styles.bubble,
            message.direction === 'guest' ? styles.bubbleGuest : message.direction === 'internal' ? styles.bubbleNote : styles.bubbleHost,
            dim && styles.dim,
          ]}
        >
          {body}
        </View>
        {foot}
      </View>
    </View>
  );
});

function ReservationInfo({ data, copy, locale }: { data: AppGuestThread; copy: GuestCopy; locale: string }) {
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

function ThreadSkeleton({ label }: { label: string }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={styles.skeleton}>
      <View style={[styles.bone, styles.fromGuest, { width: '58%', height: 54 }]} />
      <View style={[styles.bone, styles.fromUs, { width: '66%', height: 72 }]} />
      <View style={[styles.bone, styles.fromGuest, { width: '42%', height: 40 }]} />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  fill: { flex: 1 },
  head: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingVertical: 4 },
  back: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  whoWrap: { flex: 1 },
  who: { minHeight: 44, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  whoWide: { paddingHorizontal: 14 },
  pressed: { backgroundColor: ui.pressFill },
  name: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: ui.ink },
  sub: { fontSize: 12, lineHeight: 17, color: ui.muted },
  handoff: { minHeight: 30, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 15, backgroundColor: '#f4f1fd', marginRight: 10 },
  handoffText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#5b3cc4' },
  stale: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginHorizontal: 16, marginBottom: 6, borderRadius: 12, backgroundColor: gm.fill, paddingHorizontal: 12 },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  staleText: { flex: 1, fontSize: 13, lineHeight: 18, color: ui.ink },
  staleAction: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  listContent: { paddingVertical: 12 },
  rowBox: { width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', paddingHorizontal: 16, paddingVertical: 7 },
  day: { textAlign: 'center', fontSize: 12, lineHeight: 17, color: ui.muted },
  system: { alignSelf: 'center', maxWidth: '80%', textAlign: 'center', fontSize: 12, lineHeight: 17, color: ui.muted },
  message: { maxWidth: '84%', gap: 4 },
  fromGuest: { alignSelf: 'flex-start', alignItems: 'flex-start' },
  fromUs: { alignSelf: 'flex-end', alignItems: 'flex-end' },
  bubble: { paddingVertical: 12, paddingHorizontal: 14 },
  bubbleGuest: { backgroundColor: gm.fill, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomRightRadius: 18, borderBottomLeftRadius: 6 },
  bubbleHost: { backgroundColor: gm.select, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomRightRadius: 6, borderBottomLeftRadius: 18 },
  bubbleNote: { backgroundColor: gm.note, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderBottomRightRadius: 6, borderBottomLeftRadius: 18 },
  dim: { opacity: 0.72 },
  text: { fontSize: 15, lineHeight: 23, color: ui.ink },
  noteText: { fontSize: 15, lineHeight: 23, color: gm.noteInk },
  foot: { fontSize: 12, lineHeight: 17, color: ui.muted },
  footRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  footShrink: { flexShrink: 1 },
  footEnd: { textAlign: 'right' },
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
  skeleton: { width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', paddingHorizontal: 16, paddingTop: 20, gap: 16 },
  bone: { borderRadius: 18, backgroundColor: gm.fill },
});
