// 답장 입력 바 — 답장 · 내부 메모 · 사진 · 번역해서 보내기. 모양은 웹 `.gm-composer--phone`, 키보드 방식은 합격한 시험판(`src/pilot/ui/Composer.tsx`) 그대로.
// 글 · 사진 · 보내기 키는 `write.ts` · `photos.ts` 가 쥔다 — 이 파일은 보여 주고 누름을 넘길 뿐이다(같은 글을 두 번 보내지 않는 판정은 저쪽 한 곳).
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { AlertCircle, ArrowUp, ChevronDown, ChevronLeft, Image as ImageIcon, Lock, RotateCw, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Keyboard, Modal, ScrollView, StyleSheet, View, type LayoutChangeEvent, type TextInputInstance } from 'react-native';

import { GUEST_WRITE_LIMITS, type AppGuestThread } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { pickFromLibrary, takePhoto, type PickResult } from '../../native/replyPhotos';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import { AppText, AppTextInput } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Press } from '../../ui/Press';
import { MAX_FONT_SCALE, ui } from '../../ui/tokens';
import { blockingSlots, draftEraseAction, insertAt } from '../assist';
import { canSendNow, photoBlock, previewFailureText, replyTargets, showsUnknownNotice, writeErrorText } from '../compose';
import { channelName, languageName } from '../format';
import { composerBar as bar, composerRoom, composerTools, isShortScreen, modeMark } from '../layout';
import type { PlaceNamer } from '../places';
import { photoGate, type Photos, type PhotosState } from '../photos';
import { charCount, type DraftMode, type SendInput, type Writer } from '../write';

import { AssistRow, toolStyles, useAssist } from './AssistRow';
import { COLUMN_MAX, gm, Sheet, useKeyboardHeight } from './common';
import { Row } from './SnoozeSheet';

export const COMPOSER_INPUT_ID = 'guest-reply-input';

type Props = {
  conversationId: string;
  data: AppGuestThread;
  writer: Writer;
  photos: Photos | null;
  copy: GuestCopy;
  t: Copy;
  locale: string;
  namer: PlaceNamer;
  bottomInset: number;
  /** 좌우 여백 — 말풍선과 같은 줄에서 시작한다. */
  side: number;
  /** 화면 높이 — 낮으면(가로 폰) 입력 바를 자판 위 남는 자리로 묶는다. */
  windowHeight: number;
  /** 대화 머리 아래부터 화면 맨 아래까지. */
  area: number;
  /** 화면 아래 안전 영역. */
  safeBottom: number;
  inputMinHeight: number;
  inputMaxHeight: number;
  onLayout: (event: LayoutChangeEvent) => void;
  /** 입력 바 바로 위 한 줄(AI 상태) — 입력 바 높이에 같이 잰다. */
  above?: React.ReactNode;
  onToast: (text: string) => void;
  /** 서버가 받았다고 한 직후(입력 칸을 비우기 전) — 목록이 맨 아래로 따라갈지 정한다. */
  onSent: () => void;
};

type Payload = Pick<SendInput, 'text' | 'body' | 'original' | 'bodyLang'>;

const DRAFT_MODES: readonly DraftMode[] = ['reply', 'note'];

const NO_PHOTOS: PhotosState = { conversationId: null, items: [], preparing: 0 };
const noSubscribe = () => () => undefined;
const noPhotos = () => NO_PHOTOS;
const success = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
/** 시트가 다 닫힌 뒤에 시스템 화면(사진 고르기 · 카메라)을 연다 — 닫히는 중에 열면 iOS 가 무시한다. */
const AFTER_SHEET_MS = 360;

export function Composer({ conversationId, data, writer, photos, copy, t, locale, namer, bottomInset, side, windowHeight, area, safeBottom, inputMinHeight, inputMaxHeight, onLayout, above, onToast, onSent }: Props) {
  // 입력 바가 사라지면(뒤로 · 대화 바꾸기 · 회사 바꾸기) 자판도 함께 내린다.
  useEffect(() => () => Keyboard.dismiss(), []);
  // 보통 화면에서는 자판을 듣지 않는다 — 자판이 뜨는 순간 다시 그리면 입력 바가 튄다.
  const keyboard = useKeyboardHeight(isShortScreen(windowHeight));
  /** 스크롤 밖에 고정한 줄(입력칸 · 오류 · 번역 줄)의 잰 높이. */
  const [fixedHeight, setFixedHeight] = useState(0);
  const ws = useSyncExternalStore(writer.subscribe, writer.getState);
  const ps = useSyncExternalStore(photos ? photos.subscribe : noSubscribe, photos ? photos.getState : noPhotos);
  const [mode, setMode] = useState<DraftMode>('reply');
  // 글 · 번역 언어 · 미리 보기 · 결과 모름의 주인은 writer 의 대화별 책상이다 — 보내는 중에 나갔다 와도 같은 것을 그린다.
  const desk = useSyncExternalStore(writer.subscribe, () => writer.desk(conversationId));
  const text = mode === 'note' ? desk.note : desk.reply;
  const { target, preview } = desk;
  /** 사진 고르기 같은 이 화면만의 알림. 보내기 · 저장 결과는 책상에서 읽는다. */
  const [notice, setNotice] = useState<string | null>(null);
  const [sheet, setSheet] = useState<'photo' | 'lang' | null>(null);
  /** 결과를 모르는 답장 뒤에 고친 글 — 새 답장으로 보내기 전에 묻는다. */
  const [ask, setAsk] = useState<Payload | null>(null);
  const modeRef = useRef(mode);
  const alive = useRef(true);
  // 답장과 메모는 입력칸 · 커서가 따로다 — 조합 중에 모드를 바꿔 늦게 온 글도 쓰던 쪽에만 남는다.
  const selection = useRef<Record<DraftMode, { start: number; end: number } | null>>({ reply: null, note: null });
  const inputs = useRef<Record<DraftMode, TextInputInstance | null>>({ reply: null, note: null });

  // 가장 최근 손님 말 — AI 줄은 이 말에 대한 것이다. 답장을 못 보내는 대화에서는 부르지 않는다.
  const questionId = useMemo(() => {
    if (data.conversation.replyBlock !== null) return null;
    let last: { id: string; sentAt: string } | null = null;
    for (const message of data.messages) if (message.direction === 'guest' && (!last || message.sentAt >= last.sentAt)) last = message;
    return last?.id ?? null;
  }, [data.conversation.replyBlock, data.messages]);
  const applyDraft = useCallback(
    (next: string) => {
      // 초안은 답장 글이다 — 메모를 쓰는 중이었으면 답장 쪽에만 넣어 둔다.
      writer.setDraft(conversationId, next, 'reply');
      selection.current.reply = null;
      if (modeRef.current === 'reply') setNotice(null);
    },
    [writer, conversationId],
  );
  const assist = useAssist({ writer, conversationId, questionId, applyText: applyDraft });

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, [writer, conversationId]);

  // 사진은 대화마다 따로다 — 다른 대화에 붙여 둔 사진이 있었으면 버리고 알린다.
  useEffect(() => {
    if (photos?.open(conversationId)) onToast(copy.photoDiscarded);
    // 대화가 바뀔 때만.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [photos, conversationId]);

  const conversation = data.conversation;
  const channel = channelName(conversation.channel, copy);
  const replyBlock = conversation.replyBlock;
  const blocked = mode === 'reply' && replyBlock !== null;
  const block = photoBlock({ mode, bookingStatus: conversation.bookingStatus, channel: conversation.channel });
  const mine = ps.conversationId === conversationId ? ps : NO_PHOTOS;
  const usePhotos = block === null && photos !== null;
  const gate = usePhotos ? photoGate(mine) : 'ready';
  const photoCount = usePhotos ? mine.items.length : 0;
  const sending = Boolean(ws.sending[conversationId]);
  const noting = Boolean(ws.noting[conversationId]);
  const pending = mode === 'note' ? noting : sending || preview?.status === 'loading';
  const limit = mode === 'note' ? GUEST_WRITE_LIMITS.noteMaxChars : GUEST_WRITE_LIMITS.replyMaxChars;
  const over = charCount(text) > limit;
  // 초안에 채우지 않은 빈 자리가 남아 있으면 답장으로 보내지 못한다.
  const slots = mode === 'reply' ? blockingSlots(text, assist.placeholders) : [];
  const canSend = slots.length === 0 && canSendNow({ mode, text, photos: photoCount, gate, replyBlock, pending });
  const targets = replyTargets(locale, conversation.guestLanguage);
  const targetName = target ? (languageName(target, locale) ?? target) : null;

  /** `kind` 는 글을 받은 입력칸의 모드다 — 지금 모드가 아니다. */
  const change = (next: string, kind: DraftMode) => {
    writer.setDraft(conversationId, next, kind);
    // 초안으로 받은 글을 모두 지웠다 — 그 초안은 버린다(이제 쓰는 글은 직원의 글이다. 웹과 같다).
    // 보내는 중이거나 결과를 모르는 답장의 초안은 이미 쓰였을 수 있다 — 버림으로 알리지 않고 내려놓기만 한다.
    const erase = kind === 'reply' ? draftEraseAction(assist.state, next, writer.holds(conversationId)) : 'keep';
    if (erase === 'discard') assist.discard();
    else if (erase === 'release') assist.sent();
    if (notice && kind === modeRef.current) setNotice(null);
  };

  const insert = (raw: string) => {
    const next = insertAt(text, selection.current[mode], raw);
    selection.current[mode] = { start: next.cursor, end: next.cursor };
    change(next.text, mode);
  };

  const dropPreview = useCallback(() => writer.dropPreview(conversationId), [writer, conversationId]);

  const switchMode = (next: DraftMode) => {
    tap();
    const typing = inputs.current[modeRef.current]?.isFocused() ?? false;
    modeRef.current = next;
    // 두 칸이 다 붙어 있어 포커스만 옮긴다 — 자판이 닫혔다 다시 뜨지 않는다. 답장이 막힌 대화는 답장 칸이 곧 사라지므로 넘기지 않는다.
    if (typing && !(next === 'reply' && replyBlock !== null)) inputs.current[next]?.focus();
    setMode(next);
    setNotice(null);
  };

  // 글을 비우고 · 사진을 치우고 · 결과 모름을 남기는 것은 writer 가 한다(이 화면이 사라져 있어도). 여기는 알리기만 한다.
  const sendNow = async (payload: Payload, confirmed = false) => {
    setNotice(null);
    const result = await writer.send(
      conversationId,
      { ...payload, photos: usePhotos && photos ? photos.ready() : [], assistDraftId: assist.draftId },
      confirmed ? { confirmed: true } : undefined,
    );
    if (!alive.current) return;
    if (result.kind === 'confirm') return setAsk(payload);
    if (result.kind !== 'ok') return;
    // 서버가 받았다고 한 뒤에만 성공을 알린다.
    success();
    onSent();
    assist.sent();
    onToast(result.sendEnabled ? copy.queuedToast : copy.queuedDisabledToast);
  };

  const submit = async () => {
    if (!canSend) return;
    setNotice(null);
    if (mode === 'note') {
      const result = await writer.note(conversationId, text);
      if (!alive.current || result.kind !== 'ok') return;
      success();
      onSent();
      onToast(copy.noteSaved);
      return;
    }
    // 사진만 보내는 답장은 번역하지 않는다.
    if (target && text.trim()) return void writer.requestPreview(conversationId);
    await sendNow({ text, body: text, original: null, bodyLang: null });
  };

  const addPhotos = (pick: () => Promise<PickResult>) => {
    setSheet(null);
    setTimeout(() => {
      void (async () => {
        const picked = await pick();
        if (!alive.current || !photos) return;
        if (picked.kind === 'denied') return setNotice(t.photoNoAccess);
        if (picked.kind !== 'picked') return;
        const added = await photos.add(picked.sources);
        if (!alive.current || !added) return;
        setNotice(added === 'max' ? fill(copy.photoMax, { n: GUEST_WRITE_LIMITS.photoMaxCount }) : added === 'too_large' ? copy.photoTooLarge : copy.photoUnreadable);
      })();
    }, AFTER_SHEET_MS);
  };
  const room = GUEST_WRITE_LIMITS.photoMaxCount - mine.items.length - mine.preparing;

  let hint: string;
  if (preview?.status === 'loading') hint = copy.translating;
  else if (mode === 'note') hint = copy.noteHint;
  else if (block === 'cancelled') hint = copy.photoCancelled;
  else {
    hint = targetName ? fill(copy.channelHintTranslated, { lang: targetName, channel }) : fill(copy.channelHint, { channel });
    if (gate === 'busy') hint = copy.photoWaitUpload;
    else if (photoCount >= GUEST_WRITE_LIMITS.photoMaxCount) hint = `${hint} · ${fill(copy.photoMax, { n: GUEST_WRITE_LIMITS.photoMaxCount })}`;
    else if (photoCount > 0) hint = `${hint} · ${copy.photoSeparateHint}`;
  }

  const fail = mode === 'reply' ? desk.failReply : desk.failNote;
  const error =
    notice ??
    (fail
      ? fail.code === 'unknown'
        ? t.noteUnknown
        : writeErrorText(fail.code, copy, t, mode)
      : mode === 'reply' && showsUnknownNotice({ unknown: desk.unknown, sending, text, photos: photoCount })
        ? t.sendUnknown
        : null);
  const errorLine = error ? (
    <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
      {error}
    </AppText>
  ) : null;

  // 위쪽 줄은 낮은 화면에서 스크롤하고, `fixed`(입력칸 · 보내기)는 늘 보인다. 화면 높이가 바뀌어도 같은 트리다 — 포커스 · 시트가 남는다.
  // 번역에 실패한 화면에는 입력칸이 없다 — 답장 막힘처럼 통째로 스크롤한다.
  const view = blocked || (mode === 'reply' && preview?.status === 'failed') ? 'blocked' : mode === 'reply' && preview?.status === 'ready' ? 'preview' : 'write';
  const space = composerRoom({
    height: windowHeight,
    area,
    bottomInset: safeBottom,
    keyboard,
    view,
    waiting: mode === 'reply' && gate === 'busy',
    fixed: view === 'write' ? Math.max(fixedHeight, inputMinHeight) : 0,
    inputMinHeight,
    inputMaxHeight,
  });
  const { compact } = space;
  const waitLine = (
    <AppText numberOfLines={2} accessibilityLiveRegion="polite" style={styles.wait}>
      {copy.photoWaitUpload}
    </AppText>
  );
  let content: React.ReactNode;
  let fixed: React.ReactNode = null;
  if (blocked) {
    const email = data.reservation.guestEmail;
    content = (
      <View style={styles.blocked}>
        <View style={styles.blockedRow}>
          <AlertCircle size={16} color={ui.muted} strokeWidth={2} style={styles.blockedIcon} />
          <AppText style={styles.blockedText}>{replyBlock === 'direct_booking' ? copy.directBlocked : copy.unknownBlocked}</AppText>
        </View>
        {replyBlock === 'direct_booking' ? (
          <AppText selectable={Boolean(email)} accessibilityLabel={email ? `${t.guestEmailLabel}, ${email}` : undefined} style={styles.email}>
            {email ?? copy.noEmail}
          </AppText>
        ) : null}
        <Press onPress={() => switchMode('note')} accessibilityRole="button" contentStyle={styles.textButton} pressedStyle={styles.pressed}>
          <Lock size={14} color={ui.active} strokeWidth={2} />
          <AppText style={styles.textButtonLabel}>{copy.writeNote}</AppText>
        </Press>
      </View>
    );
  } else if (mode === 'reply' && preview && preview.status !== 'loading') {
    const ready = preview.status === 'ready' ? preview : null;
    const previewOver = ready ? charCount(ready.text) > GUEST_WRITE_LIMITS.replyMaxChars : false;
    content = (
      <View style={[styles.preview, compact && styles.previewCompact]}>
        {ready ? (
          <>
            {compact ? null : (
              <AppText accessibilityRole="header" style={styles.previewTitle}>
                {`${copy.previewTitle} · ${languageName(ready.language, locale) ?? ready.language}`}
              </AppText>
            )}
            {compact ? null : <AppText style={styles.hint}>{copy.previewHint}</AppText>}
            {/* 가로 폰에서 자판이 뜨면 번역문 칸 한 줄만 남긴다 — 왼쪽은 돌아가기, 오른쪽은 보내기. */}
            <View style={styles.inputRow}>
              {compact ? (
                <Press
                  onPress={dropPreview}
                  disabled={sending}
                  accessibilityRole="button"
                  accessibilityLabel={copy.previewTitle}
                  accessibilityHint={copy.backToEdit}
                  style={styles.modeWrap}
                  contentStyle={styles.mode}
                  pressedStyle={styles.pressed}
                >
                  <ChevronLeft size={16} color={ui.ink} strokeWidth={2} />
                  <AppText numberOfLines={1} style={styles.modeText}>
                    {copy.previewTitle}
                  </AppText>
                </Press>
              ) : null}
              {space.scroll.includes('wait') ? waitLine : null}
              <View style={styles.inputBox}>
                <AppTextInput
                  nativeID={COMPOSER_INPUT_ID}
                  value={ready.text}
                  onChangeText={(next) => writer.editPreview(conversationId, next)}
                  multiline
                  accessibilityLabel={copy.previewTitle}
                  maxFontSizeMultiplier={MAX_FONT_SCALE}
                  style={[styles.input, compact ? null : styles.previewInput, { minHeight: inputMinHeight, maxHeight: space.inputMax }]}
                />
                {compact ? (
                  <SendButton
                    label={sending ? copy.sending : copy.sendTranslated}
                    busy={sending}
                    disabled={sending || previewOver || !ready.text.trim() || gate !== 'ready'}
                    onPress={() => void sendNow({ text: desk.reply, body: ready.text, original: ready.source, bodyLang: ready.language })}
                  />
                ) : null}
              </View>
            </View>
            {previewOver ? <AppText style={styles.error}>{fill(copy.tooLong, { n: GUEST_WRITE_LIMITS.replyMaxChars })}</AppText> : null}
            {compact ? null : <AppText numberOfLines={3} style={styles.hint}>{`${copy.previewYourText}: ${ready.source}`}</AppText>}
          </>
        ) : (
          <AppText accessibilityRole="alert" style={styles.previewFailed}>
            {previewFailureText(preview.status === 'failed' ? preview.code : '', copy)}
          </AppText>
        )}
        {errorLine}
        {compact && ready ? null : (
          <View style={styles.previewActions}>
            <Press onPress={dropPreview} disabled={sending} accessibilityRole="button" contentStyle={styles.textButton} pressedStyle={styles.pressed}>
              <AppText style={styles.textButtonLabel}>{copy.backToEdit}</AppText>
            </Press>
            {ready ? (
              <Press
                onPress={() => void sendNow({ text: desk.reply, body: ready.source, original: null, bodyLang: null })}
                disabled={sending || gate !== 'ready'}
                accessibilityState={{ disabled: sending || gate !== 'ready' }}
                accessibilityRole="button"
                contentStyle={styles.textButton}
                pressedStyle={styles.pressed}
              >
                <AppText style={styles.textButtonLabel}>{copy.sendOriginalInstead}</AppText>
              </Press>
            ) : null}
          </View>
        )}
        {compact && ready ? null : ready ? (
          <Button
            label={copy.sendTranslated}
            busy={sending}
            disabled={previewOver || !ready.text.trim() || gate !== 'ready'}
            onPress={() => void sendNow({ text: desk.reply, body: ready.text, original: ready.source, bodyLang: ready.language })}
          />
        ) : (
          <Button
            label={copy.sendOriginalInstead}
            busy={sending}
            disabled={gate !== 'ready'}
            onPress={() => void sendNow({ text: desk.reply, body: preview.source, original: null, bodyLang: null })}
          />
        )}
      </View>
    );
  } else {
    const note = mode === 'note';
    const photoOff = block !== null || room <= 0;
    const photoButton = photos ? (
      <Press
        onPress={() => {
          Keyboard.dismiss();
          setSheet('photo');
        }}
        disabled={photoOff}
        accessibilityRole="button"
        accessibilityLabel={copy.photoAdd}
        accessibilityState={{ disabled: photoOff }}
        contentStyle={[toolStyles.icon, photoOff && toolStyles.off]}
        pressedStyle={toolStyles.pressed}
      >
        <ImageIcon size={16} color={ui.muted} strokeWidth={2} />
      </Press>
    ) : null;
    const noteToggle =
      space.scroll.includes('mode') && (replyBlock === null || note) ? (
        <Press
          onPress={() => switchMode(note ? 'reply' : 'note')}
          accessibilityRole="switch"
          accessibilityState={{ checked: note }}
          accessibilityLabel={copy.noteLabel}
          contentStyle={[toolStyles.tool, note && toolStyles.on]}
          pressedStyle={note ? undefined : toolStyles.pressed}
        >
          <Lock size={12} color={ui.muted} strokeWidth={2} />
          <AppText numberOfLines={1} style={[toolStyles.toolText, note && toolStyles.toolTextOn]}>
            {copy.noteToggleShort}
          </AppText>
        </Press>
      ) : null;
    const mark = modeMark(mode, copy);
    const targetLabel = targetName ? fill(copy.translateToggle, { lang: targetName }) : copy.translateNone;
    content = (
      <>
        {!note ? (
          <AssistRow
            assist={assist}
            text={text}
            copy={copy}
            t={t}
            locale={locale}
            namer={namer}
            guestLanguage={conversation.guestLanguage}
            translateTarget={target}
            onInsert={insert}
            onClearText={() => change('', 'reply')}
            onToast={onToast}
            onBeforeSheet={Keyboard.dismiss}
            tools={composerTools({ note, photoBlock: block })}
            photo={photoButton}
            noteToggle={noteToggle}
          />
        ) : null}
        {note && noteToggle ? <View style={toolStyles.tools}>{noteToggle}</View> : null}
        {!note && usePhotos && (mine.items.length > 0 || mine.preparing > 0) ? (
          <ScrollView horizontal scrollsToTop={false} showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.strip} contentContainerStyle={styles.stripContent}>
            {mine.items.map((item, index) => {
              const n = index + 1;
              return (
                <View key={item.id} style={styles.tile}>
                  <Image source={{ uri: item.uri }} style={styles.tileImage} contentFit="cover" accessibilityIgnoresInvertColors accessible={false} />
                  {item.status === 'uploading' ? (
                    <View
                      accessible
                      accessibilityRole="progressbar"
                      accessibilityLabel={fill(copy.photoUploading, { n })}
                      accessibilityValue={{ min: 0, max: 100, now: Math.round(item.progress * 100) }}
                      style={styles.tileCover}
                    >
                      <AppText style={styles.tileCoverText}>{`${Math.round(item.progress * 100)}%`}</AppText>
                      <View style={styles.track}>
                        <View style={[styles.trackFill, { width: `${Math.round(item.progress * 100)}%` }]} />
                      </View>
                    </View>
                  ) : item.status === 'failed' ? (
                    <Press
                      onPress={() => photos?.retry(item.id)}
                      accessibilityRole="button"
                      accessibilityLabel={fill(copy.photoRetryAria, { n })}
                      style={StyleSheet.absoluteFill}
                      contentStyle={[styles.tileCover, styles.tileFailed]}
                    >
                      <RotateCw size={16} color="#ffffff" strokeWidth={2.25} />
                      <AppText style={styles.tileCoverText}>{copy.photoRetryShort}</AppText>
                    </Press>
                  ) : null}
                  <Press
                    onPress={() => photos?.remove(item.id)}
                    accessibilityRole="button"
                    accessibilityLabel={fill(copy.photoRemove, { n })}
                    hitSlop={8}
                    style={styles.remove}
                    contentStyle={styles.removeDot}
                  >
                    <X size={14} color="#ffffff" strokeWidth={2.5} />
                  </Press>
                </View>
              );
            })}
            {Array.from({ length: mine.preparing }, (_, index) => (
              <View key={`preparing-${index}`} style={[styles.tile, styles.tilePreparing]}>
                <ActivityIndicator color={ui.muted} />
              </View>
            ))}
          </ScrollView>
        ) : null}
      </>
    );
    fixed = (
      <>
        <View style={styles.inputRow}>
          {/* 가로 폰에서 글을 쓰는 동안에는 도구 줄이 가려진다 — 손님 답장인지 내부 메모인지 입력칸 곁에 늘 적는다. */}
          {space.fixed.includes('mode') ? (
            <Press
              onPress={() => switchMode(note ? 'reply' : 'note')}
              accessibilityRole="button"
              accessibilityLabel={mark.text}
              accessibilityHint={mark.hint}
              style={styles.modeWrap}
              contentStyle={[styles.mode, note && toolStyles.on]}
              pressedStyle={styles.pressed}
            >
              {note ? <Lock size={14} color={ui.ink} strokeWidth={2} /> : null}
              <AppText numberOfLines={1} style={styles.modeText}>
                {mark.text}
              </AppText>
            </Press>
          ) : null}
          {space.fixed.includes('wait') ? waitLine : null}
          <View style={styles.inputBox}>
            {DRAFT_MODES.map((kind) => {
              const active = kind === mode;
              const forNote = kind === 'note';
              const value = forNote ? desk.note : desk.reply;
              return (
                <View
                  // 평탄화를 막는다 — 숨김 속성이 바뀔 때 감싼 View 가 생겼다 없어지면 입력칸이 옮겨 붙어 포커스를 잃는다.
                  // 포커스 직후에 잃으면 keyboard-controller(iOS)가 신호 받는 곳을 다른 칸 것으로 되돌려 두 글이 섞인다.
                  key={kind}
                  collapsable={false}
                  pointerEvents={active ? 'auto' : 'none'}
                  accessibilityElementsHidden={!active}
                  importantForAccessibility={active ? 'auto' : 'no-hide-descendants'}
                  style={active ? null : [styles.inputAway, { height: inputMinHeight }]}
                >
                  <AppTextInput
                    ref={(node) => {
                      inputs.current[kind] = node;
                    }}
                    nativeID={COMPOSER_INPUT_ID}
                    value={value}
                    onChangeText={(next) => change(next, kind)}
                    onSelectionChange={(event) => {
                      selection.current[kind] = event.nativeEvent.selection;
                    }}
                    // 하드웨어 자판의 Tab 으로 안 보이는 칸에 들어가면 보이는 칸으로 돌려보낸다.
                    onFocus={() => {
                      if (kind !== modeRef.current) inputs.current[modeRef.current]?.focus();
                    }}
                    multiline
                    placeholder={forNote ? copy.notePlaceholder : copy.replyPlaceholder}
                    placeholderTextColor={ui.muted}
                    accessibilityLabel={forNote ? copy.noteLabel : targetName ? fill(copy.replyLabelTranslate, { lang: targetName }) : copy.replyLabel}
                    maxFontSizeMultiplier={MAX_FONT_SCALE}
                    // 코드로 비운 여러 줄 입력 칸은 iOS 에서 높이를 다시 재지 않는다 — 빈 칸은 처음 높이로 못 박는다.
                    style={[styles.input, forNote && styles.inputNote, { minHeight: inputMinHeight, maxHeight: space.inputMax }, value.length === 0 && { height: inputMinHeight }]}
                  />
                </View>
              );
            })}
            <SendButton
              label={pending ? copy.sending : note ? copy.saveNote : fill(copy.sendTo, { channel })}
              busy={pending}
              disabled={!canSend}
              onPress={() => void submit()}
            />
          </View>
        </View>
        {over ? <AppText style={styles.error}>{fill(copy.tooLong, { n: limit })}</AppText> : null}
        {slots.length > 0 ? <AppText style={styles.error}>{fill(copy['assist.slotHint'], { text: slots[0] })}</AppText> : null}
        {errorLine}
        {!note && gate === 'failed' ? <AppText style={styles.error}>{copy.photoUploadFailed}</AppText> : null}
        {/* 번역 고르기는 입력칸 아래 왼쪽, 안내 글이 그 옆 — 좁거나 글자가 크면 안내가 다음 줄로 간다(웹 `.gm-composer__langline`). */}
        {space.fixed.includes('lang') ? (
          <View style={styles.langLine}>
            {!note && targets.length > 0 ? (
              <Press
                onPress={() => {
                  Keyboard.dismiss();
                  setSheet('lang');
                }}
                accessibilityRole="button"
                accessibilityLabel={`${copy.translateTargetLabel}, ${targetLabel}`}
                style={styles.langWrap}
                contentStyle={styles.lang}
                pressedStyle={styles.pressed}
              >
                <AppText numberOfLines={1} style={styles.langText}>
                  {targetLabel}
                </AppText>
                <ChevronDown size={14} color={ui.muted} strokeWidth={2} />
              </Press>
            ) : null}
            <AppText style={[styles.hint, styles.langHint]}>{hint}</AppText>
          </View>
        ) : null}
      </>
    );
  }

  return (
    <View onLayout={onLayout}>
      <View style={[styles.bar, { paddingHorizontal: side, paddingBottom: space.padBottom + bottomInset }]}>
        <View style={[styles.column, { paddingTop: space.padTop }]}>
          <ScrollView
            scrollsToTop={false}
            style={[styles.scroll, space.topMax !== null && { maxHeight: space.topMax }, space.topMax === 0 && styles.hidden]}
            scrollEnabled={space.topMax !== null}
            accessibilityElementsHidden={space.topMax === 0}
            importantForAccessibility={space.topMax === 0 ? 'no-hide-descendants' : 'auto'}
            showsVerticalScrollIndicator={false}
            bounces={false}
            keyboardShouldPersistTaps="handled"
          >
            {space.scroll.includes('status') ? above : null}
            <View style={styles.content}>{content}</View>
          </ScrollView>
          {fixed ? (
            <View onLayout={(event) => setFixedHeight(event.nativeEvent.layout.height)} style={styles.content}>
              {fixed}
            </View>
          ) : null}
        </View>
      </View>
      <Sheet open={sheet === 'photo'} onClose={() => setSheet(null)} closeLabel={t.close} title={copy.photoAdd}>
        <Row label={t.photoFromLibrary} onPress={() => addPhotos(() => pickFromLibrary(Math.max(1, room)))} />
        <Row label={t.photoTakeNew} onPress={() => addPhotos(takePhoto)} />
      </Sheet>
      <Sheet open={sheet === 'lang'} onClose={() => setSheet(null)} closeLabel={t.close} title={copy.translateTargetLabel}>
        <Row
          label={copy.translateNone}
          selected={target === null}
          onPress={() => {
            writer.setTarget(conversationId, null);
            setSheet(null);
          }}
        />
        {targets.map((lang) => {
          const name = languageName(lang, locale) ?? lang;
          return (
            <Row
              key={lang}
              label={fill(lang === conversation.guestLanguage ? copy.translateToggleGuest : copy.translateToggle, { lang: name })}
              selected={target === lang}
              onPress={() => {
                writer.setTarget(conversationId, lang);
                setSheet(null);
              }}
            />
          );
        })}
      </Sheet>
      <Modal visible={ask !== null} transparent statusBarTranslucent animationType="none" onRequestClose={() => setAsk(null)}>
        <ConfirmDialog
          open={ask !== null}
          title={t.resendChangedTitle}
          body={t.resendChangedBody}
          confirmLabel={t.resendChangedYes}
          cancelLabel={t.resendChangedNo}
          closeLabel={t.close}
          busy={false}
          onCancel={() => setAsk(null)}
          onConfirm={() => {
            const payload = ask;
            setAsk(null);
            if (payload) void sendNow(payload, true);
          }}
        />
      </Modal>
    </View>
  );
}

/** 입력칸 안 오른쪽 아래의 둥근 보내기 단추. */
function SendButton({ label, busy, disabled, onPress }: { label: string; busy: boolean; disabled: boolean; onPress: () => void }) {
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      hitSlop={3}
      scaleTo={0.94}
      style={styles.sendWrap}
      contentStyle={[styles.send, disabled && !busy && styles.sendOff]}
      pressedStyle={styles.sendPressed}
    >
      {busy ? <ActivityIndicator size="small" color="#ffffff" /> : <ArrowUp size={20} color={disabled ? gm.sendOffInk : '#ffffff'} strokeWidth={2.2} />}
    </Press>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: ui.background },
  column: { width: '100%', maxWidth: COLUMN_MAX, alignSelf: 'center', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator, gap: bar.gap },
  content: { gap: bar.gap },
  scroll: { flexGrow: 0, flexShrink: 0 },
  // `display: none` 은 iOS 에서 네이티브 뷰를 뗀다 — 높이 0 으로 접고 줄 간격도 거둔다.
  hidden: { marginBottom: -bar.gap },
  inputRow: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  inputBox: { flex: 1 },
  // 쓰지 않는 모드의 입력칸 — 포커스를 바로 넘기려고 떼지 않고 겹쳐 숨긴다.
  inputAway: { position: 'absolute', top: 0, left: 0, right: 0, opacity: 0, overflow: 'hidden' },
  wait: { flexShrink: 1, maxWidth: 150, alignSelf: 'center', fontSize: 12, lineHeight: 17, color: ui.muted },
  modeWrap: { flexShrink: 1, maxWidth: '40%' },
  mode: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 10 },
  modeText: { flexShrink: 1, fontSize: 13, lineHeight: 19.5, fontWeight: '600', color: ui.ink },
  langLine: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: 6, columnGap: 10 },
  langWrap: { flexShrink: 1, maxWidth: '100%' },
  lang: { minHeight: bar.rowHeight, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingLeft: 8, paddingRight: 10 },
  langText: { flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: ui.muted },
  langHint: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  pressed: { backgroundColor: ui.pressFill },
  strip: { flexGrow: 0, marginHorizontal: -12 },
  stripContent: { gap: 8, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 2 },
  tile: { width: 72, height: 72, borderRadius: 12, backgroundColor: gm.tile, overflow: 'visible' },
  tilePreparing: { alignItems: 'center', justifyContent: 'center' },
  tileImage: { width: 72, height: 72, borderRadius: 12 },
  tileCover: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: 12,
    backgroundColor: 'rgba(20,18,28,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  tileFailed: { backgroundColor: 'rgba(140,28,48,0.72)' },
  tileCoverText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: '#ffffff', fontVariant: ['tabular-nums'] },
  track: { width: 44, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.35)', overflow: 'hidden' },
  trackFill: { height: 3, backgroundColor: '#ffffff' },
  remove: { position: 'absolute', top: -5, right: -5 },
  removeDot: { width: 24, height: 24, borderRadius: 12, backgroundColor: '#26232f', alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: ui.background },
  input: {
    backgroundColor: gm.fill,
    borderRadius: 22,
    paddingTop: bar.inputPadV,
    paddingBottom: bar.inputPadV,
    paddingLeft: 16,
    paddingRight: 56,
    fontSize: bar.inputFontSize,
    lineHeight: bar.inputLineHeight,
    color: ui.ink,
    textAlignVertical: 'top',
  },
  inputNote: { backgroundColor: gm.note, color: gm.noteInk },
  sendWrap: { position: 'absolute', right: 4, bottom: 4 },
  send: { width: bar.sendSize, height: bar.sendSize, borderRadius: bar.sendSize / 2, backgroundColor: ui.primary, alignItems: 'center', justifyContent: 'center' },
  sendOff: { backgroundColor: gm.sendOff },
  sendPressed: { backgroundColor: ui.primaryPress },
  hint: { fontSize: 12, lineHeight: 18, color: ui.muted, paddingHorizontal: 4 },
  error: { fontSize: 13, lineHeight: 18, color: gm.urgent, paddingHorizontal: 4 },
  blocked: { gap: 6, paddingTop: 6, paddingHorizontal: 4 },
  blockedRow: { flexDirection: 'row', gap: 8 },
  blockedIcon: { marginTop: 3 },
  blockedText: { flex: 1, fontSize: 14, lineHeight: 21, color: ui.ink },
  email: { fontSize: 14, lineHeight: 21, color: ui.ink, fontWeight: '600', paddingLeft: 24 },
  textButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 10 },
  textButtonLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.active },
  preview: { gap: 6, paddingTop: 6 },
  previewCompact: { paddingTop: 0 },
  previewTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: ui.ink, paddingHorizontal: 4 },
  previewInput: { paddingRight: 16, borderRadius: 16 },
  previewFailed: { fontSize: 14, lineHeight: 21, color: gm.urgent, paddingHorizontal: 4 },
  previewActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginLeft: -6 },
});
