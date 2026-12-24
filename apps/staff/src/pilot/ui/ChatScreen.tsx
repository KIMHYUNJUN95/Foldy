import type { FlashListRef } from '@shopify/flash-list';
import * as Haptics from 'expo-haptics';
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextInput,
} from 'react-native';
import { KeyboardGestureArea, KeyboardStickyView } from 'react-native-keyboard-controller';
import Reanimated, { FadeIn, FadeOut, ReduceMotion, useReducedMotion, useSharedValue } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { buildFakeMessages, fakeThread, fakeThreadList, type FakeMessage } from '../data/fakeThread';
import { buildRows, toInvertedRows, type ChatRow } from '../data/rows';
import { dictionary, type Locale } from '../i18n/dictionary';
import { detectDeviceLocale } from '../i18n/locale';
import { BusyProbe } from '../selfDrive/BusyProbe';
import { useSelfDrive } from '../selfDrive/useSelfDrive';
import { isAtLatest, jumpTimingAfterSend, latestOffset, offsetInset } from '../scroll/atEnd';
import { colors, composerMetrics, layoutModeOf } from '../theme';

import { AppText } from '../../ui/AppText';
import { ChatScrollBridgeContext, type ChatScrollBridge } from './ChatScrollView';
import { Composer, COMPOSER_INPUT_NATIVE_ID } from './Composer';
import { Header } from './Header';
import { MessageList } from './MessageList';
import { ThreadListPane } from './ThreadListPane';

/** 측정 모드의 「옛 메시지 위치」: 맨 끝에서 이만큼 위(뒤집힌 목록의 스크롤 위치). */
const OLD_POSITION_OFFSET = 6000;

/*
 * 구조(라이브러리 가이드의 chat-app 예와 같다):
 *
 *   KeyboardGestureArea            ← 끌어서 닫기. 입력칸과 nativeID 로 연결
 *   ├─ FlashList(inverted)         ← 화면 아래 끝까지 깔린다. 스크롤 뷰 = KeyboardChatScrollView
 *   ├─ KeyboardStickyView          ← 「최신 메시지로」 단추
 *   └─ KeyboardStickyView          ← 입력 바(절대 위치, 하나뿐, 항상 마운트)
 *
 * KeyboardGestureArea 에 offset 을 주지 않는다: 입력 바 높이만큼 주면(손가락이 입력 바에 닿을 때부터 따라옴)
 * iOS 27 시뮬레이터에서 끌어 닫을 때 입력 바가 끄는 속도와 관계없이 제자리보다 약 50pt 내려갔다 돌아왔다.
 * offset 0 이면 그 움직임이 없고, 손가락이 키보드 윗선에 닿을 때부터 따라온다.
 *
 * 입력 바와 목록은 같은 키보드 프레임 값으로 UI 스레드에서 움직인다. JS 상태 · 타이머는 관여하지 않는다.
 * 목록이 입력 바 밑으로 비켜 주는 여백 = 고정(baseHeight, 한 줄 높이) + 늘어난 만큼(extraContentPadding).
 */
export function ChatScreen() {
  const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions();
  const mode = layoutModeOf(width, height);
  const metrics = useMemo(() => composerMetrics(fontScale, insets.bottom, StyleSheet.hairlineWidth), [fontScale, insets.bottom]);
  const reduceMotion = useReducedMotion();

  const [locale, setLocale] = useState<Locale>(detectDeviceLocale);
  const t = dictionary[locale];

  const [messages, setMessages] = useState<FakeMessage[]>(() => buildFakeMessages());
  const [draft, setDraft] = useState('');
  const [noteMode, setNoteMode] = useState(false);
  const [atEnd, setAtEnd] = useState(true);
  const [composerHeight, setComposerHeight] = useState(metrics.baseHeight);

  const listRef = useRef<FlashListRef<ChatRow>>(null);
  const inputRef = useRef<ComponentRef<typeof TextInput>>(null);
  // 「맨 끝」 판정 재료: 스크롤 위치(onScroll)와 위쪽 inset(onContentInsetChange). 판정은 scroll/atEnd.ts.
  const scrollYRef = useRef(0);
  const insetTopRef = useRef(0);
  // 라이브러리가 알려 준 그대로의 값(커졌는지 비교용). 판정에는 insetTopRef 를 쓴다.
  const rawInsetTopRef = useRef(0);
  // 보낸 뒤 끝으로 가야 하는데 아직 못 간 상태. 'now' = 새 줄이 그려진 직후, 'afterInsetChange' = 입력 바가 줄어 inset 이 바뀐 뒤.
  const pendingJumpRef = useRef<'now' | 'afterInsetChange' | null>(null);

  const rows = useMemo(() => toInvertedRows(buildRows(messages, fakeThread.timeZone)), [messages]);

  // 입력 바가 한 줄보다 커진 만큼. 네이티브 입력칸은 줄이 늘 때 바로 커지므로 여기서도 바로 넣는다(보간 없음).
  const extraContentPadding = useSharedValue(0);
  const baseHeight = metrics.baseHeight;

  const onComposerLayout = useCallback(
    (event: LayoutChangeEvent) => {
      const next = event.nativeEvent.layout.height;
      extraContentPadding.set(Math.max(next - baseHeight, 0));
      setComposerHeight(next);
    },
    [extraContentPadding, baseHeight],
  );

  // 글자 크기 · 안전 영역이 바뀌어 기준 높이가 달라졌을 때(회전 등)도 같은 식으로 맞춘다.
  useEffect(() => {
    extraContentPadding.set(Math.max(composerHeight - baseHeight, 0));
  }, [composerHeight, baseHeight, extraContentPadding]);

  // 뒤집힌 목록의 맨 끝 = 스크롤 위치 -inset.top (키보드 · 늘어난 입력 바만큼 음수).
  const scrollToLatest = useCallback((animated: boolean) => {
    listRef.current?.scrollToOffset({ offset: latestOffset(insetTopRef.current), animated });
  }, []);

  const refreshAtEnd = useCallback(() => {
    setAtEnd(isAtLatest(scrollYRef.current, insetTopRef.current));
  }, []);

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
  }, []);

  const bridge = useMemo<ChatScrollBridge>(
    () => ({
      extraContentPadding,
      onContentInsetChange: (next) => {
        const grew = next.top > rawInsetTopRef.current;
        rawInsetTopRef.current = next.top;
        insetTopRef.current = offsetInset(next.top, Platform.OS);
        // 여러 줄 초안을 보낸 뒤: 입력 바가 줄어 inset 이 바뀌었다는 이 신호를 받고 나서 새 inset 기준 끝으로 간다.
        if (pendingJumpRef.current === 'afterInsetChange') {
          pendingJumpRef.current = null;
          scrollToLatest(false);
        }
        // inset 이 커질 때(키보드 열림 · 입력 바 늘어남)는 여기서 다시 판정하지 않는다: 라이브러리가 내용을 같이 옮기면
        // 곧 스크롤 이벤트가 오고(그때 판정), 안 옮기면 이미 「끝 아님」이다. 여기서 판정하면 스크롤 이벤트가 오기 전
        // 한순간 「끝 아님」이 되어 키보드가 열리는 중에 단추가 생겼다 사라진다.
        // 줄어들 때는 스크롤 이벤트 없이 끝이 될 수 있어(끌어 닫기) 바로 판정한다.
        if (!grew) refreshAtEnd();
      },
    }),
    [extraContentPadding, refreshAtEnd, scrollToLatest],
  );

  const extraNow = Math.max(composerHeight - baseHeight, 0);

  const onSend = useCallback(() => {
    const text = draft.trim();
    if (!text) return;
    // 네트워크 없음: 화면 안의 가짜 목록에만 더한다.
    setMessages((previous) => [
      ...previous,
      { id: `local-${previous.length + 1}`, kind: noteMode ? 'note' : 'staff', text, sentAt: Date.now() },
    ]);
    setDraft('');
    // 실제 맨 끝이면 새 줄이 끝에 들어와 그대로 보인다(입력 바가 줄 때의 이동은 라이브러리가 한다).
    // 끝이 아니면 끝으로 간다 — 입력 바가 줄어들 예정이면 inset 이 바뀐 뒤에(scroll/atEnd.ts).
    pendingJumpRef.current = isAtLatest(scrollYRef.current, insetTopRef.current) ? null : jumpTimingAfterSend(extraNow);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
  }, [draft, noteMode, extraNow]);

  useEffect(() => {
    if (pendingJumpRef.current !== 'now') return;
    pendingJumpRef.current = null;
    scrollToLatest(false);
  }, [messages, scrollToLatest]);

  const onToggleNote = useCallback(() => setNoteMode((value) => !value), []);
  const onJump = useCallback(() => scrollToLatest(!reduceMotion), [reduceMotion, scrollToLatest]);

  // 측정용 자동 조작. 빌드 때 켠 경우에만, 실행 주소로 열었을 때 동작한다(파일: selfDrive/useSelfDrive.ts).
  const { measuring, busy } = useSelfDrive({
    focusInput: () => inputRef.current?.focus(),
    blurInput: () => inputRef.current?.blur(),
    setDraft,
    scrollToEnd: () => scrollToLatest(false),
    scrollToOld: () => listRef.current?.scrollToOffset({ offset: OLD_POSITION_OFFSET, animated: false }),
  });
  const measureMessageId = measuring ? messages[messages.length - 1]?.id ?? null : null;

  // 닫힌 상태의 입력 바에는 아래 안전 영역이 들어 있으므로, 열렸을 때 그만큼 덜 올라간다.
  const stickyOffset = useMemo(() => ({ closed: 0, opened: insets.bottom }), [insets.bottom]);

  return (
    <View style={styles.root}>
      {busy ? <BusyProbe /> : null}
      {mode === 'tablet' ? (
        <ThreadListPane
          t={t}
          threads={fakeThreadList}
          selectedId={fakeThread.id}
          topInset={insets.top}
          bottomInset={insets.bottom}
        />
      ) : null}

      <View style={styles.conversation}>
        <Header
          t={t}
          guestName={fakeThread.guestName}
          placeLabel={fakeThread.placeLabel}
          locale={locale}
          onChangeLocale={setLocale}
          topInset={insets.top}
        />

        <KeyboardGestureArea
          interpolator="ios"
          textInputNativeID={COMPOSER_INPUT_NATIVE_ID}
          style={styles.area}
        >
          <ChatScrollBridgeContext.Provider value={bridge}>
            <MessageList
              listRef={listRef}
              rows={rows}
              t={t}
              locale={locale}
              timeZone={fakeThread.timeZone}
              baseHeight={baseHeight}
              onScroll={onListScroll}
              onScrollBeginDrag={onListScrollBeginDrag}
              measureMessageId={measureMessageId}
            />
          </ChatScrollBridgeContext.Provider>

          {atEnd ? null : (
            <KeyboardStickyView
              offset={stickyOffset}
              pointerEvents="box-none"
              style={[styles.jumpWrap, { bottom: composerHeight + 12 }]}
            >
              <Reanimated.View
                entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
                exiting={FadeOut.duration(120).reduceMotion(ReduceMotion.System)}
              >
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t.jumpToLatest}
                  onPress={onJump}
                  style={({ pressed }) => [styles.jump, pressed && styles.jumpPressed]}
                >
                  <AppText style={styles.jumpLabel}>{`↓  ${t.jumpToLatest}`}</AppText>
                </Pressable>
              </Reanimated.View>
            </KeyboardStickyView>
          )}

          {/* 키보드가 열렸을 때 입력 바는 키보드 바로 위에 붙는다: 닫힌 상태의 아래 안전 영역만큼 덜 올라간다. */}
          <KeyboardStickyView offset={stickyOffset} style={styles.composerWrap}>
            <Composer
              t={t}
              inputRef={inputRef}
              draft={draft}
              onChangeDraft={setDraft}
              noteMode={noteMode}
              onToggleNote={onToggleNote}
              onSend={onSend}
              metrics={metrics}
              bottomInset={insets.bottom}
              onLayout={onComposerLayout}
            />
          </KeyboardStickyView>
        </KeyboardGestureArea>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, flexDirection: 'row', backgroundColor: colors.background },
  conversation: { flex: 1, minWidth: 0, backgroundColor: colors.background },
  area: { flex: 1 },
  composerWrap: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  jumpWrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center' },
  jump: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: 22,
    backgroundColor: colors.background,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.separator,
    alignItems: 'center',
    justifyContent: 'center',
  },
  jumpPressed: { backgroundColor: colors.fill },
  jumpLabel: { fontSize: 14, fontWeight: '600', color: colors.primary },
});
