// 대화 보기 — 머리(손님 · 예약 한 줄 · 처리 끝 · 더 보기) · 메시지 · 답장 입력 바 · 예약 정보 시트.
// 키보드와 목록은 합격한 시험판(`src/pilot/ui/ChatScreen.tsx`)의 방식 그대로다. 답장 권한이 없으면 쓰는 것이 하나도 없다
// (입력 바 · 처리 끝 · 나중에 · 다시 보내기). 번역 보기는 보기 권한만으로 된다.
import { FlashList, type FlashListRef, type ListRenderItem } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { AlertCircle, ArrowDown, Check, ChevronLeft, Clock, Ellipsis, Lock } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Modal, Platform, StyleSheet, useWindowDimensions, View, type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent } from 'react-native';
import { KeyboardGestureArea, KeyboardStickyView } from 'react-native-keyboard-controller';
import Reanimated, { FadeIn, FadeOut, ReduceMotion, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { AppGuestEvidenceChip, AppGuestMessage, AppGuestMessageProvenance, AppGuestStateRequest, AppGuestThread } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { isAtLatest, jumpTimingAfterSend, latestOffset, offsetInset } from '../../pilot/scroll/atEnd';
import { ChatScrollBridgeContext, ChatScrollView, type ChatScrollBridge } from '../../pilot/ui/ChatScrollView';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import { AppText } from '../../ui/AppText';
import { Press, useReducedMotion } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import { sourceLineOf } from '../assist';
import { canRetryOutbox, translationFailureText, translationView, writeErrorText } from '../compose';
import {
  autoRunStatusText,
  bookingStateLabel,
  channelName,
  formatAutoAt,
  formatDay,
  formatStayParts,
  formatTime,
  formatWhen,
  guestsText,
  hostFoot,
  languageName,
  nightsText,
  noteFoot,
} from '../format';
import { composerSizes, handoffInSub, headChip, hostFootParts, LIST_PANE_WIDTH, sideGap } from '../layout';
import { liveRowState } from '../model';
import type { Photos } from '../photos';
import type { PlaceNamer } from '../places';
import { threadRows, type ThreadRow } from '../rows';
import type { MessagesState, MessagesStore } from '../store';
import type { Writer } from '../write';

import { AccessCodes } from './AccessCodes';
import { AiChip, AiSheet, AiStatusLine, EvidenceSheet, SourceChips, useAiState, type EvidenceOpen } from './AiState';
import { COLUMN_MAX, Empty, gm, Notice, Sheet, SHEET_SWAP_MS } from './common';
import { Composer, COMPOSER_INPUT_ID } from './Composer';
import { MessageBody, PhotoViewer } from './MessageBody';
import { Row, SnoozeSheet } from './SnoozeSheet';
import { TaskSheet } from './TaskSheet';
import { Toast, type ToastData } from './Toast';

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
  /** 답장 권한 — 없으면 쓰는 단추와 입력 바가 없다. */
  canReply: boolean;
  /** 자동 안내로 나간 글을 다시 보내려면 이것까지. */
  canManage: boolean;
  photos: Photos | null;
  /** 아직 웹인 화면(넘긴 일 · 만든 업무)을 앱 안에서 연다. */
  onOpenHref: (href: string) => void;
};

// 뒤집힌 목록이라 새 메시지는 목록의 「위」(화면에서는 맨 아래)에 들어온다. 맨 아래 가까이에 있으면 새 메시지를 따라가고,
// 위로 올려 읽는 중이면 보던 자리를 지킨다(밀리지 않는다).
const KEEP_PLACE = { autoscrollToTopThreshold: 80 } as const;
const keyOf = (row: ThreadRow) => row.key;
const typeOf = (row: ThreadRow) => (row.type === 'day' ? 'day' : row.message.direction);
/** 대화를 막 연 것으로 보는 시간(ms) — 이 안에 들어온 inset 신호에는 맨 끝으로 맞춘다. */
const OPENING_MS = 800;
const success = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);

export function ThreadPane({ store, thread, copy, t, locale, now, onBack, bottomInset, namer, canReply, canManage, photos, onOpenHref }: Props) {
  const writer = store.writer;
  const ws = useSyncExternalStore(writer.subscribe, writer.getState);
  const insets = useSafeAreaInsets();
  const { fontScale, width: windowWidth, height: windowHeight } = useWindowDimensions();
  const side = sideGap({ width: windowWidth, pane: onBack ? null : 'thread' });
  const reduceMotion = useReducedMotion();
  const [sheet, setSheet] = useState<'info' | 'more' | 'snooze' | 'ai' | 'task' | null>(null);
  // iOS 는 앞 시트(Modal)가 완전히 떨어지기 전에 다음 시트를 못 올린다 — 닫히는 움직임이 끝난 뒤에 연다.
  const swapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const swapSheet = useCallback((next: 'info' | 'snooze' | 'task') => {
    setSheet(null);
    if (swapTimer.current) clearTimeout(swapTimer.current);
    swapTimer.current = setTimeout(() => {
      swapTimer.current = null;
      setSheet(next);
    }, SHEET_SWAP_MS);
  }, []);
  useEffect(
    () => () => {
      if (swapTimer.current) clearTimeout(swapTimer.current);
    },
    [],
  );
  const [viewer, setViewer] = useState<{ messageId: string; index: number } | null>(null);
  const [toast, setToast] = useState<ToastData | null>(null);
  const [confirmRetry, setConfirmRetry] = useState<string | null>(null);
  // 번역은 이 화면이 떠 있는 동안 메모리에만 둔다.
  const [fetched, setFetched] = useState<Record<string, string>>({});
  const [original, setOriginal] = useState<Record<string, true>>({});
  const [translating, setTranslating] = useState<Record<string, true>>({});
  const [translateError, setTranslateError] = useState<Record<string, string>>({});
  const data = thread.data;
  const conversationId = data?.conversation.id ?? null;
  const rows = useMemo(() => (data ? threadRows(data.messages) : []), [data]);
  const composing = canReply && data !== null;
  const alive = useRef(true);
  const toastSeq = useRef(0);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const show = useCallback((text: string, action?: ToastData['action']) => {
    toastSeq.current += 1;
    setToast({ id: toastSeq.current, text, action });
  }, []);
  const hideToast = useCallback(() => setToast(null), []);
  const showText = useCallback((text: string) => show(text), [show]);
  const ai = useAiState({ writer, conversationId, refreshKey: data?.messages[data.messages.length - 1]?.id ?? '', copy, onToast: showText });
  const [evidence, setEvidence] = useState<EvidenceOpen | null>(null);
  const openEvidence = useCallback((message: AppGuestMessage, chip: AppGuestEvidenceChip) => setEvidence({ chip, sentTexts: [message.body, message.bodyTranslated ?? ''] }), []);
  const openHandoff = useCallback((id: string) => onOpenHref(`/mobile/handoffs/${id}`), [onOpenHref]);

  // ── 키보드 · 목록(시험판과 같은 방식) ──
  const metrics = useMemo(
    () => composerSizes({ fontScale, height: windowHeight, bottomInset, hairline: StyleSheet.hairlineWidth }),
    [fontScale, windowHeight, bottomInset],
  );
  const baseHeight = metrics.baseHeight;
  const [composerHeight, setComposerHeight] = useState(baseHeight);
  /** 대화 머리 아래 자리의 잰 높이 — 가로 폰에서 입력 바가 머리를 덮지 않게 하는 한도. 자판이 떠도 바뀌지 않는다. */
  const [bodyHeight, setBodyHeight] = useState<number | null>(null);
  const [paneWidth, setPaneWidth] = useState(onBack ? windowWidth : windowWidth - LIST_PANE_WIDTH);
  const [atEnd, setAtEnd] = useState(true);
  const listRef = useRef<FlashListRef<ThreadRow>>(null);
  const scrollYRef = useRef(0);
  const insetTopRef = useRef(0);
  // 라이브러리가 알려 준 그대로의 값(커졌는지 비교용). 판정에는 insetTopRef 를 쓴다.
  const rawInsetTopRef = useRef(0);
  const pendingJumpRef = useRef<'now' | 'afterInsetChange' | null>(null);
  // 여러 줄 쓰던 글이 있는 대화를 열면 입력 바가 한 줄보다 커서 inset 이 뒤늦게 들어온다 —
  // 막 연 동안에는 그 신호마다 맨 끝으로 맞춘다(안 그러면 마지막 글이 입력 바 뒤에 가린다).
  const openingRef = useRef(true);
  const extraContentPadding = useSharedValue(0);

  const onComposerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = event.nativeEvent.layout.height;
      extraContentPadding.set(Math.max(next - baseHeight, 0));
      setComposerHeight(next);
    },
    [extraContentPadding, baseHeight],
  );
  useEffect(() => {
    extraContentPadding.set(composing ? Math.max(composerHeight - baseHeight, 0) : 0);
  }, [composing, composerHeight, baseHeight, extraContentPadding]);

  const scrollToLatest = useCallback((animated: boolean) => {
    listRef.current?.scrollToOffset({ offset: latestOffset(insetTopRef.current), animated });
  }, []);
  const refreshAtEnd = useCallback(() => setAtEnd(isAtLatest(scrollYRef.current, insetTopRef.current)), []);
  const onListScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrollYRef.current = event.nativeEvent.contentOffset.y;
      refreshAtEnd();
    },
    [refreshAtEnd],
  );
  // 사람이 직접 끌기 시작하면 밀린 「끝으로 가기」는 버린다(읽던 사람을 끌고 가지 않는다).
  const onListScrollBeginDrag = useCallback(() => {
    pendingJumpRef.current = null;
    openingRef.current = false;
  }, []);
  const bridge = useMemo<ChatScrollBridge>(
    () => ({
      extraContentPadding,
      onContentInsetChange: (next) => {
        const grew = next.top > rawInsetTopRef.current;
        rawInsetTopRef.current = next.top;
        insetTopRef.current = offsetInset(next.top, Platform.OS);
        if (pendingJumpRef.current === 'afterInsetChange' || openingRef.current) {
          pendingJumpRef.current = null;
          scrollToLatest(false);
        }
        if (!grew) refreshAtEnd();
      },
    }),
    [extraContentPadding, refreshAtEnd, scrollToLatest],
  );
  const extraNow = Math.max(composerHeight - baseHeight, 0);
  // 내가 보낸 글은 다시 읽은 대화에 들어온다 — 올려 읽던 중이어도 보낸 사람은 맨 아래로 데려간다.
  const onSent = useCallback(() => {
    pendingJumpRef.current = isAtLatest(scrollYRef.current, insetTopRef.current) ? 'now' : jumpTimingAfterSend(extraNow);
  }, [extraNow]);
  const messages = data?.messages;
  useEffect(() => {
    if (pendingJumpRef.current !== 'now') return;
    pendingJumpRef.current = null;
    scrollToLatest(false);
  }, [messages, scrollToLatest]);
  const loaded = data !== null;
  useEffect(() => {
    if (!loaded) return;
    const timer = setTimeout(() => {
      openingRef.current = false;
    }, OPENING_MS);
    return () => clearTimeout(timer);
  }, [loaded]);
  const stickyOffset = useMemo(() => ({ closed: 0, opened: insets.bottom }), [insets.bottom]);

  // ── 쓰기 ──
  const failText = useCallback(
    (result: { kind: string; code?: string }) => (result.kind === 'unknown' ? t.actionUnknown : result.kind === 'failed' ? writeErrorText(result.code ?? '', copy, t) : null),
    [copy, t],
  );

  // 「되돌리기」는 토스트가 떠 있는 동안의 최신 함수를 부른다.
  const undo = useRef<() => void>(() => undefined);
  const setConversationState = useCallback(
    async (request: AppGuestStateRequest) => {
      if (!conversationId) return;
      const result = await writer.setState(conversationId, request);
      if (!alive.current) return;
      if (result.kind !== 'ok') {
        const text = failText(result);
        if (text) show(text);
        return;
      }
      success();
      if (request.action === 'done') show(copy.doneToast, { label: copy.undo, onPress: () => undo.current() });
      else if (request.action === 'snooze' && result.snoozeUntil) show(fill(copy.snoozedToast, { time: formatWhen(result.snoozeUntil, locale, new Date()) }));
      else show(copy.reopenToast);
    },
    [conversationId, writer, failText, show, copy, locale],
  );
  useEffect(() => {
    undo.current = () => void setConversationState({ action: 'reopen' });
  }, [setConversationState]);

  const retry = useCallback(
    async (outboxId: string, confirmUncertain: boolean) => {
      if (!conversationId) return;
      const result = await writer.retry(conversationId, outboxId, confirmUncertain);
      if (!alive.current) return;
      if (result.kind === 'ok') {
        success();
        show(copy.retryToast);
      } else {
        const text = failText(result);
        if (text) show(text);
      }
    },
    [conversationId, writer, failText, show, copy],
  );
  // 결과를 모르는 글은 손님이 이미 받았을 수 있다 — 확인을 받고 다시 보낸다.
  const onRetry = useCallback(
    (outboxId: string, uncertain: boolean) => {
      if (uncertain) setConfirmRetry(outboxId);
      else void retry(outboxId, false);
    },
    [retry],
  );

  const onTranslate = useCallback(
    async (messageId: string) => {
      setTranslating((previous) => ({ ...previous, [messageId]: true }));
      setTranslateError((previous) => {
        if (!(messageId in previous)) return previous;
        const next = { ...previous };
        delete next[messageId];
        return next;
      });
      const result = await writer.translate(messageId, null);
      if (!alive.current) return;
      setTranslating((previous) => {
        const next = { ...previous };
        delete next[messageId];
        return next;
      });
      if (result.kind === 'ok') setFetched((previous) => ({ ...previous, [messageId]: result.text }));
      else if (result.kind === 'failed') setTranslateError((previous) => ({ ...previous, [messageId]: translationFailureText(result.code, copy) }));
    },
    [writer, copy],
  );
  const onToggleOriginal = useCallback((messageId: string) => {
    setOriginal((previous) => {
      const next = { ...previous };
      if (next[messageId]) delete next[messageId];
      else next[messageId] = true;
      return next;
    });
  }, []);

  const channel = data ? channelName(data.conversation.channel, copy) : '';
  const sendEnabled = data?.sendEnabled ?? false;
  const mediaEpoch = thread.mediaEpoch;
  const openPhoto = useCallback((messageId: string, index: number) => setViewer({ messageId, index }), []);

  const renderItem = useCallback<ListRenderItem<ThreadRow>>(
    ({ item }) =>
      item.type === 'day' ? (
        <View style={[styles.rowBox, rowGap(side)]}>
          <AppText accessibilityRole="header" style={styles.day}>
            {formatDay(item.ymd, locale, now, copy)}
          </AppText>
        </View>
      ) : (
        <MessageRow
          message={item.message}
          side={side}
          copy={copy}
          locale={locale}
          channel={channel}
          sendEnabled={sendEnabled}
          mediaEpoch={mediaEpoch}
          onImageFailed={store.imageFailed}
          onOpenPhoto={openPhoto}
          fetched={fetched[item.message.id]}
          showOriginal={Boolean(original[item.message.id])}
          translating={Boolean(translating[item.message.id])}
          translateError={translateError[item.message.id] ?? null}
          onTranslate={onTranslate}
          onToggleOriginal={onToggleOriginal}
          provenance={ai.provenance.get(item.message.id) ?? null}
          onOpenEvidence={openEvidence}
          canRetry={canRetryOutbox(item.message.outbox, { canReply, canManage })}
          retrying={Boolean(item.message.outbox && ws.retrying[item.message.outbox.id])}
          onRetry={onRetry}
        />
      ),
    [
      copy,
      side,
      locale,
      now,
      channel,
      sendEnabled,
      mediaEpoch,
      store,
      openPhoto,
      fetched,
      original,
      translating,
      translateError,
      onTranslate,
      onToggleOriginal,
      ai.provenance,
      openEvidence,
      canReply,
      canManage,
      ws.retrying,
      onRetry,
    ],
  );

  // 크게 보기에는 볼 수 있는 사진만 — 누른 사진의 자리를 그 목록 안 번호로 바꾼다(웹과 같다).
  const viewing = useMemo(() => {
    if (!viewer || !data) return null;
    const message = data.messages.find((m) => m.id === viewer.messageId);
    if (!message) return null;
    const viewable = message.images.flatMap((image, i) => (image.unavailable ? [] : [{ image, i }]));
    return {
      images: viewable.map((entry) => entry.image),
      at: Math.max(
        0,
        viewable.findIndex((entry) => entry.i === viewer.index),
      ),
    };
  }, [viewer, data]);

  const conversation = data?.conversation ?? null;
  const name = conversation ? conversation.guestName || copy.guestUnknown : '';
  const sub = conversation
    ? [channel, namer.place(conversation.propertyName, conversation.roomLabel), bookingStateLabel(conversation, copy, now)].filter(Boolean).join(' · ')
    : '';
  const handedOff = Boolean(data?.openHandoff?.id);
  const handoffLow = handedOff && handoffInSub({ width: paneWidth, fontScale });
  const rowState = conversation ? liveRowState(conversation, now) : 'awaiting';
  const stating = Boolean(conversationId && ws.stating[conversationId]);

  const body = !data ? (
    thread.phase === 'missing' ? (
      <Empty title={copy.notFound} />
    ) : thread.phase === 'offline' ? (
      <Empty title={copy.offlineTitle} body={copy.offlineBody} action={{ label: copy.retryLoad, onPress: () => void store.refreshThread() }} />
    ) : thread.phase === 'error' ? (
      <Empty title={copy.loadFailed} body={copy.loadFailedBody} action={{ label: copy.retryLoad, onPress: () => void store.refreshThread() }} />
    ) : (
      <ThreadSkeleton label={copy.loading} side={side} />
    )
  ) : rows.length === 0 ? (
    <View style={[styles.fill, composing && { paddingBottom: composerHeight }]}>
      <Empty title={copy.noMessages} />
    </View>
  ) : (
    <FlashList
      ref={listRef}
      data={rows}
      renderItem={renderItem}
      keyExtractor={keyOf}
      getItemType={typeOf}
      inverted
      maintainVisibleContentPosition={KEEP_PLACE}
      renderScrollComponent={composing ? ChatScrollView : undefined}
      onScroll={onListScroll}
      onScrollBeginDrag={onListScrollBeginDrag}
      scrollEventThrottle={16}
      scrollsToTop={false}
      showsVerticalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={composing ? { paddingTop: baseHeight, paddingBottom: 12 } : styles.listContent}
    />
  );

  return (
    <View style={[styles.root, !composing && { paddingBottom: bottomInset }]} accessibilityLabel={copy.threadLabel}>
      <View style={styles.head}>
        {onBack ? (
          <Press onPress={onBack} accessibilityRole="button" accessibilityLabel={copy.back} contentStyle={styles.back} pressedStyle={styles.pressed}>
            <ChevronLeft size={HEAD_ICON} color={ui.ink} strokeWidth={2} />
          </Press>
        ) : null}
        {conversation ? (
          <Press
            onPress={() => setSheet('info')}
            accessibilityRole="button"
            accessibilityLabel={[name, handoffLow ? copy.handoffMark : '', sub].filter(Boolean).join(', ')}
            accessibilityHint={copy.bookingInfo}
            scaleTo={0.985}
            style={styles.whoWrap}
            contentStyle={[styles.who, !onBack && styles.whoWide]}
            pressedStyle={styles.pressed}
          >
            <AppText numberOfLines={1} accessibilityRole="header" style={styles.name}>
              {name}
            </AppText>
            {sub || handoffLow ? (
              <AppText numberOfLines={1} style={styles.sub}>
                {handoffLow ? <AppText style={styles.subHandoff}>{copy.handoffMark}</AppText> : null}
                {handoffLow && sub ? ` · ${sub}` : sub}
              </AppText>
            ) : null}
          </Press>
        ) : (
          <View style={styles.whoWrap} />
        )}
        {ai.view && conversation ? <AiChip view={ai.view} copy={copy} onPress={() => setSheet('ai')} /> : null}
        {/* 넘긴 일이 열려 있다는 표시만 — 넘긴 일 화면은 아직 웹이라 누르는 곳이 아니다. */}
        {handedOff && !handoffLow ? (
          <View style={styles.handoff}>
            <AppText style={styles.handoffText}>{copy.handoffMark}</AppText>
          </View>
        ) : null}
        {canReply && conversation ? (
          <>
            <Press
              onPress={() => void setConversationState({ action: rowState === 'done' ? 'reopen' : 'done' })}
              disabled={stating}
              accessibilityRole="button"
              accessibilityLabel={rowState === 'done' ? copy.reopen : copy.done}
              accessibilityState={{ disabled: stating, busy: stating }}
              scaleTo={0.9}
              contentStyle={styles.done}
            >
              {/* 누르는 자리는 44, 보이는 표시는 옆 칩과 같은 높이 — 켜고 꺼도 바탕색과 체크 색만 바뀐다. */}
              <View style={[styles.doneMark, rowState === 'done' && styles.doneOn]}>
                <Check size={16} color={rowState === 'done' ? ui.active : ui.ink} strokeWidth={2} />
              </View>
            </Press>
            <Press onPress={() => setSheet('more')} accessibilityRole="button" accessibilityLabel={copy.more} hitSlop={MORE_SLOP} scaleTo={0.9} contentStyle={styles.more}>
              <Ellipsis size={HEAD_ICON} color={ui.ink} strokeWidth={2} />
            </Press>
          </>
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
      <KeyboardGestureArea
        interpolator="ios"
        textInputNativeID={COMPOSER_INPUT_ID}
        onLayout={(event) => {
          setBodyHeight(event.nativeEvent.layout.height);
          setPaneWidth(event.nativeEvent.layout.width);
        }}
        style={styles.fill}
      >
        <ChatScrollBridgeContext.Provider value={bridge}>{body}</ChatScrollBridgeContext.Provider>
        <Toast toast={toast} onDone={hideToast} />
        {data && rows.length > 0 && !atEnd ? (
          <KeyboardStickyView offset={stickyOffset} pointerEvents="box-none" style={[styles.jumpLayer, { bottom: (composing ? composerHeight : 0) + 12 }]}>
            <Reanimated.View entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)} exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}>
              <Press
                onPress={() => scrollToLatest(!reduceMotion)}
                accessibilityRole="button"
                accessibilityLabel={t.toLatest}
                contentStyle={styles.jump}
                pressedStyle={styles.pressed}
              >
                <ArrowDown size={20} color={ui.ink} strokeWidth={2} />
              </Press>
            </Reanimated.View>
          </KeyboardStickyView>
        ) : null}
        {composing && data && conversationId ? (
          <KeyboardStickyView offset={stickyOffset} style={styles.composerLayer}>
            <Composer
              conversationId={conversationId}
              data={data}
              writer={writer}
              photos={photos}
              copy={copy}
              t={t}
              locale={locale}
              namer={namer}
              bottomInset={bottomInset}
              side={side}
              windowHeight={windowHeight}
              // 자판 높이는 화면 맨 아래부터다 — 셸이 아래 안전 영역을 이미 뺐으면(Android) 그만큼 더한다.
              area={(bodyHeight ?? windowHeight - insets.top - HEAD_MIN) + insets.bottom - bottomInset}
              safeBottom={insets.bottom}
              inputMinHeight={metrics.inputMinHeight}
              inputMaxHeight={metrics.inputMaxHeight}
              onLayout={onComposerLayout}
              above={<AiStatusLine ai={ai} copy={copy} onOpenHandoff={openHandoff} />}
              onToast={show}
              onSent={onSent}
            />
            {/* 반투명한 자판 뒤로 대화가 비치지 않게 입력 바 아래를 채운다. */}
            <View pointerEvents="none" style={styles.underKeyboard} />
          </KeyboardStickyView>
        ) : null}
      </KeyboardGestureArea>
      {!composing && data ? (
        <View style={[styles.statusBox, rowGap(side)]}>
          <AiStatusLine ai={ai} copy={copy} onOpenHandoff={openHandoff} />
        </View>
      ) : null}
      <AiSheet open={sheet === 'ai'} onClose={() => setSheet(null)} ai={ai} copy={copy} t={t} />
      <EvidenceSheet open={evidence} onClose={() => setEvidence(null)} writer={writer} copy={copy} t={t} />
      {data ? (
        <Sheet
          open={sheet === 'info'}
          onClose={() => setSheet(null)}
          closeLabel={t.close}
          title={namer.place(data.reservation.propertyName, data.reservation.roomLabel) || copy.bookingInfo}
        >
          <ReservationInfo data={data} copy={copy} t={t} locale={locale} writer={sheet === 'info' ? writer : null} />
        </Sheet>
      ) : null}
      {canReply ? (
        <>
          <Sheet open={sheet === 'more'} onClose={() => setSheet(null)} closeLabel={t.close} title={copy.moreTitle}>
            {rowState === 'snoozed' ? (
              <Row
                label={copy.unsnooze}
                onPress={() => {
                  setSheet(null);
                  void setConversationState({ action: 'unsnooze' });
                }}
              />
            ) : (
              <Row label={copy.snooze} onPress={() => swapSheet('snooze')} />
            )}
            <Row label={copy.bookingInfo} onPress={() => swapSheet('info')} />
            <Row label={copy.taskMake} onPress={() => swapSheet('task')} />
          </Sheet>
          {data && conversationId ? (
            <TaskSheet
              open={sheet === 'task'}
              onClose={() => setSheet(null)}
              writer={writer}
              conversationId={conversationId}
              messages={data.messages}
              copy={copy}
              t={t}
              locale={locale}
              namer={namer}
              onToast={show}
              onOpenHref={onOpenHref}
            />
          ) : null}
          <SnoozeSheet
            open={sheet === 'snooze'}
            onClose={() => setSheet(null)}
            onPick={(request) => {
              setSheet(null);
              void setConversationState(request);
            }}
            copy={copy}
            t={t}
            locale={locale}
            now={now}
          />
          <Modal visible={confirmRetry !== null} transparent statusBarTranslucent animationType="none" onRequestClose={() => setConfirmRetry(null)}>
            <ConfirmDialog
              open={confirmRetry !== null}
              title={copy.retryUncertainTitle}
              body={copy.retryUncertainBody}
              confirmLabel={copy.retryUncertainConfirm}
              cancelLabel={copy.confirmCancel}
              closeLabel={t.close}
              busy={false}
              onCancel={() => setConfirmRetry(null)}
              onConfirm={() => {
                const outboxId = confirmRetry;
                setConfirmRetry(null);
                if (outboxId) void retry(outboxId, true);
              }}
            />
          </Modal>
        </>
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

/** 목록 · 입력 바와 같은 기둥 — 여백을 뺀 폭이 760 까지. */
const rowGap = (side: number) => ({ maxWidth: COLUMN_MAX + side * 2, paddingHorizontal: side });

/**
 * 보낸 말풍선 아래 줄(웹 `.gm-sep-list--end`) — 짧으면 「시각 · 보냄 · 이름」이 오른쪽에 한 줄, 상태가 길면 말풍선 왼쪽부터 줄을 바꾸고
 * 이름은 그 아래 줄 오른쪽 끝에 온다. 「·」 는 항목마다 오른쪽 14 안에 있고 줄 끝 것은 바깥 상자가 잘라 숨긴다.
 */
function FootParts({ parts, icon, urgent }: { parts: string[]; icon: 'clock' | 'alert' | null; urgent: boolean }) {
  const Icon = icon === 'clock' ? Clock : icon === 'alert' ? AlertCircle : null;
  return (
    <View accessible accessibilityLabel={parts.join(' · ')} style={styles.footClip}>
      <View style={styles.footParts}>
        {parts.map((part, index) => (
          <View key={index} style={styles.footPart}>
            <AppText style={[styles.foot, index === 0 && urgent && styles.footUrgent]}>
              {index === 0 && Icon ? (
                <View style={styles.footIcon}>
                  <Icon size={12} color={urgent ? gm.urgent : ui.muted} strokeWidth={2} />
                </View>
              ) : null}
              {part}
            </AppText>
            {index < parts.length - 1 ? <AppText style={[styles.foot, styles.footDot]}>·</AppText> : null}
          </View>
        ))}
      </View>
    </View>
  );
}

type MessageRowProps = {
  message: AppGuestMessage;
  side: number;
  copy: GuestCopy;
  locale: string;
  channel: string;
  sendEnabled: boolean;
  mediaEpoch: number;
  onImageFailed: (sourceUrl: string) => 'retrying' | 'gave-up';
  onOpenPhoto: (messageId: string, index: number) => void;
  fetched: string | undefined;
  showOriginal: boolean;
  translating: boolean;
  translateError: string | null;
  onTranslate: (messageId: string) => void;
  onToggleOriginal: (messageId: string) => void;
  provenance: AppGuestMessageProvenance | null;
  onOpenEvidence: (message: AppGuestMessage, chip: AppGuestEvidenceChip) => void;
  canRetry: boolean;
  retrying: boolean;
  onRetry: (outboxId: string, uncertain: boolean) => void;
};

const MessageRow = memo(function MessageRow({
  message,
  side: gap,
  copy,
  locale,
  channel,
  sendEnabled,
  mediaEpoch,
  onImageFailed,
  onOpenPhoto,
  fetched,
  showOriginal,
  translating,
  translateError,
  onTranslate,
  onToggleOriginal,
  provenance,
  onOpenEvidence,
  canRetry,
  retrying,
  onRetry,
}: MessageRowProps) {
  const openPhoto = useCallback((index: number) => onOpenPhoto(message.id, index), [onOpenPhoto, message.id]);
  if (message.direction === 'system') {
    return (
      <View style={[styles.rowBox, rowGap(gap)]}>
        <AppText style={styles.system}>{message.body}</AppText>
      </View>
    );
  }
  const side = message.direction === 'guest' ? 'guest' : 'ours';
  const view = message.direction === 'guest' ? translationView(message, locale, fetched) : null;
  const showingTranslation = Boolean(view?.translated) && !showOriginal;
  const body = (
    <MessageBody
      body={message.body}
      textOverride={showingTranslation ? view?.translated : null}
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
    const tag = showingTranslation ? ` · ${copy.translatedTag}` : translating ? ` · ${copy.translating}` : '';
    const link = view?.translated ? (showingTranslation ? copy.viewOriginal : copy.viewTranslation) : view?.canAsk && !translating ? copy.translateOne : null;
    foot = (
      <View style={styles.footCol}>
        <View style={styles.footRow}>
          <AppText style={[styles.foot, styles.footShrink]}>{`${formatTime(message.sentAt, locale)}${extra}${tag}`}</AppText>
          {link ? (
            <Press
              onPress={() => (view?.translated ? onToggleOriginal(message.id) : onTranslate(message.id))}
              accessibilityRole="button"
              hitSlop={{ top: 14, bottom: 14, left: 8, right: 12 }}
              contentStyle={styles.footLinkBox}
            >
              <AppText style={styles.footLink}>{link}</AppText>
            </Press>
          ) : null}
        </View>
        {translateError ? (
          <AppText accessibilityRole="alert" style={[styles.foot, styles.urgent]}>
            {translateError}
          </AppText>
        ) : null}
      </View>
    );
  } else if (message.direction === 'internal') {
    foot = (
      <View style={styles.footRow}>
        <Lock size={11} color={ui.muted} strokeWidth={2} />
        <AppText style={[styles.foot, styles.footShrink]}>{noteFoot(message, copy, locale)}</AppText>
      </View>
    );
  } else {
    const line = hostFoot(message, { copy, locale, channel, sendEnabled });
    const outbox = message.outbox;
    const status = outbox?.status;
    dim = status === 'queued' || status === 'sending';
    // 누가 · 무엇이 보냈는지(자동 안내 · AI · 직원 이름) — 웹과 같이 상태 뒤에 둔다.
    const source = sourceLineOf(message, provenance);
    const parts = hostFootParts(line.text, source, copy);
    const chips = source.kind === 'ai_auto' || source.kind === 'ai_draft' ? source.chips : [];
    foot = (
      <View style={[styles.footCol, styles.footColEnd]}>
        <FootParts parts={parts} icon={line.icon} urgent={line.urgent} />
        <SourceChips chips={chips} conflict={Boolean(provenance?.referenceConflict)} copy={copy} onOpen={(chip) => onOpenEvidence(message, chip)} />
        {canRetry && outbox ? (
          <Press
            onPress={() => onRetry(outbox.id, outbox.status === 'uncertain')}
            disabled={retrying}
            accessibilityRole="button"
            accessibilityState={{ disabled: retrying, busy: retrying }}
            contentStyle={styles.retry}
            pressedStyle={styles.pressed}
          >
            <AppText style={[styles.retryText, retrying && styles.retryBusy]}>{retrying ? copy.sending : copy.retry}</AppText>
          </Press>
        ) : null}
      </View>
    );
  }
  return (
    <View style={[styles.rowBox, rowGap(gap)]}>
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

function ReservationInfo({ data, copy, t, locale, writer }: { data: AppGuestThread; copy: GuestCopy; t: Copy; locale: string; writer: Writer | null }) {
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

function ThreadSkeleton({ label, side }: { label: string; side: number }) {
  return (
    <View accessible accessibilityRole="progressbar" accessibilityLabel={label} style={[styles.skeleton, rowGap(side)]}>
      <View style={[styles.bone, styles.fromGuest, { width: '58%', height: 54 }]} />
      <View style={[styles.bone, styles.fromUs, { width: '66%', height: 72 }]} />
      <View style={[styles.bone, styles.fromGuest, { width: '42%', height: 40 }]} />
    </View>
  );
}

/** 대화 머리 줄의 가장 낮은 높이. */
const HEAD_MIN = 56;
/** 머리줄 단추(뒤로 · 점 셋)의 아이콘 크기. */
const HEAD_ICON = 22;
/** 점 셋은 폭 38 + 머리줄 오른쪽 여백 6 = 44. */
const MORE_SLOP = { right: 6 };

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: ui.background },
  fill: { flex: 1 },
  head: { minHeight: HEAD_MIN, flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 6, paddingVertical: 4 },
  back: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  // 표시를 점 셋 쪽으로 2 옮겨 칩 · 점 셋과의 사이를 고르게 한다(10 · 13).
  done: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', paddingLeft: 4 },
  doneMark: { width: 32, height: headChip.height, borderRadius: headChip.radius, alignItems: 'center', justifyContent: 'center' },
  // 점 셋의 오른쪽 끝은 말풍선 끝(20)과 같은 줄이다.
  more: { width: 38, height: 44, alignItems: 'flex-end', justifyContent: 'center', paddingRight: 11 },
  whoWrap: { flex: 1 },
  who: { minHeight: 44, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 8, paddingVertical: 4 },
  whoWide: { paddingHorizontal: 14 },
  pressed: { backgroundColor: ui.pressFill },
  name: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: ui.ink },
  sub: { fontSize: 12, lineHeight: 17, color: ui.muted },
  handoff: { minHeight: 30, justifyContent: 'center', paddingHorizontal: 10, borderRadius: 15, backgroundColor: '#f4f1fd', marginLeft: 4 },
  subHandoff: { fontWeight: '600', color: '#5b3cc4' },
  handoffText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: '#5b3cc4' },
  stale: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 6,
    borderRadius: 12,
    backgroundColor: gm.fill,
    paddingHorizontal: 12,
  },
  action: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  staleText: { flex: 1, fontSize: 13, lineHeight: 18, color: ui.ink },
  staleAction: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  listContent: { paddingVertical: 12 },
  statusBox: { width: '100%', alignSelf: 'center' },
  rowBox: { width: '100%', alignSelf: 'center', paddingVertical: 7 },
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
  foot: { fontSize: 12, lineHeight: 18, color: ui.muted },
  footUrgent: { color: gm.urgent, fontWeight: '600' },
  footClip: { maxWidth: '100%', overflow: 'hidden' },
  footParts: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 4, marginRight: -14 },
  footPart: { maxWidth: '100%', paddingRight: 14 },
  footDot: { position: 'absolute', right: 0, bottom: 0, width: 14, textAlign: 'center' },
  // 글자 줄 안의 아이콘 — 둘째 줄이 아이콘 밑에서 시작한다. 글자 밑선보다 2 내린다(웹 vertical-align −2).
  footIcon: { width: 16, height: 12, transform: [{ translateY: 2 }] },
  footRow: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
  footShrink: { flexShrink: 1 },
  urgent: { color: gm.urgent },
  footCol: { gap: 4, maxWidth: '100%', alignItems: 'flex-start' },
  footColEnd: { alignItems: 'flex-end' },
  footLinkBox: { minHeight: 17, justifyContent: 'center' },
  footLink: { fontSize: 12, lineHeight: 17, fontWeight: '600', color: ui.active },
  retry: { minHeight: 36, justifyContent: 'center', borderRadius: 10, paddingHorizontal: 12, backgroundColor: gm.fill, marginTop: 2 },
  retryText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.active },
  retryBusy: { color: ui.muted },
  doneOn: { backgroundColor: gm.select },
  jumpLayer: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  jump: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: ui.background,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: ui.separator,
    shadowColor: '#1b1730',
    shadowOpacity: 0.12,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 3 },
    elevation: 3,
  },
  composerLayer: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  underKeyboard: { position: 'absolute', left: 0, right: 0, top: '100%', height: 600, backgroundColor: ui.background },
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
  skeleton: { width: '100%', alignSelf: 'center', paddingTop: 20, gap: 16 },
  bone: { borderRadius: 18, backgroundColor: gm.fill },
});
