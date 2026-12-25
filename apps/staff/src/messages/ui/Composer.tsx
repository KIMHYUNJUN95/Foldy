// 답장 입력 바 — 답장 · 내부 메모 · 사진 · 번역해서 보내기. 합격한 시험판(`src/pilot/ui/Composer.tsx`)의 치수와 키보드 방식을 그대로 쓴다.
// 글 · 사진 · 보내기 키는 `write.ts` · `photos.ts` 가 쥔다 — 이 파일은 보여 주고 누름을 넘길 뿐이다(같은 글을 두 번 보내지 않는 판정은 저쪽 한 곳).
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { AlertCircle, ArrowUp, ImagePlus, Languages, Lock, RotateCw, X } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Keyboard, Modal, ScrollView, StyleSheet, TextInput, View, type LayoutChangeEvent } from 'react-native';

import { GUEST_WRITE_LIMITS, type AppGuestThread } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { pickFromLibrary, takePhoto, type PickResult } from '../../native/replyPhotos';
import { composer as bar } from '../../pilot/theme';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import { AppText, useFontStyle } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Press } from '../../ui/Press';
import { MAX_FONT_SCALE, ui } from '../../ui/tokens';
import { blockingSlots, draftEraseAction, insertAt } from '../assist';
import { canSendNow, photoBlock, previewFailureText, replyTargets, showsUnknownNotice, writeErrorText } from '../compose';
import { channelName, languageName } from '../format';
import type { PlaceNamer } from '../places';
import { photoGate, type Photos, type PhotosState } from '../photos';
import { charCount, type DraftMode, type SendInput, type Writer } from '../write';

import { AssistRow, CHIP_SLOP, useAssist } from './AssistRow';
import { COLUMN_MAX, gm, Sheet } from './common';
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

const NO_PHOTOS: PhotosState = { conversationId: null, items: [], preparing: 0 };
const noSubscribe = () => () => undefined;
const noPhotos = () => NO_PHOTOS;
const success = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
/** 시트가 다 닫힌 뒤에 시스템 화면(사진 고르기 · 카메라)을 연다 — 닫히는 중에 열면 iOS 가 무시한다. */
const AFTER_SHEET_MS = 360;

export function Composer({ conversationId, data, writer, photos, copy, t, locale, namer, bottomInset, inputMinHeight, inputMaxHeight, onLayout, above, onToast, onSent }: Props) {
  // 입력 바가 사라지면(뒤로 · 대화 바꾸기 · 회사 바꾸기) 자판도 함께 내린다.
  useEffect(() => () => Keyboard.dismiss(), []);
  const font = useFontStyle();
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
  const selection = useRef<{ start: number; end: number } | null>(null);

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
      if (modeRef.current === 'reply') {
        selection.current = null;
        setNotice(null);
      }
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

  const change = (next: string) => {
    writer.setDraft(conversationId, next, modeRef.current);
    // 초안으로 받은 글을 모두 지웠다 — 그 초안은 버린다(이제 쓰는 글은 직원의 글이다. 웹과 같다).
    // 보내는 중이거나 결과를 모르는 답장의 초안은 이미 쓰였을 수 있다 — 버림으로 알리지 않고 내려놓기만 한다.
    const erase = modeRef.current === 'reply' ? draftEraseAction(assist.state, next, writer.holds(conversationId)) : 'keep';
    if (erase === 'discard') assist.discard();
    else if (erase === 'release') assist.sent();
    if (notice) setNotice(null);
  };

  const insert = (raw: string) => {
    const next = insertAt(text, selection.current, raw);
    selection.current = { start: next.cursor, end: next.cursor };
    change(next.text);
  };

  const dropPreview = useCallback(() => writer.dropPreview(conversationId), [writer, conversationId]);

  const switchMode = (next: DraftMode) => {
    tap();
    modeRef.current = next;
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

  let content: React.ReactNode;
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
      <View style={styles.preview}>
        {ready ? (
          <>
            <AppText accessibilityRole="header" style={styles.previewTitle}>
              {`${copy.previewTitle} · ${languageName(ready.language, locale) ?? ready.language}`}
            </AppText>
            <AppText style={styles.hint}>{copy.previewHint}</AppText>
            <TextInput
              nativeID={COMPOSER_INPUT_ID}
              value={ready.text}
              onChangeText={(next) => writer.editPreview(conversationId, next)}
              multiline
              accessibilityLabel={copy.previewTitle}
              maxFontSizeMultiplier={MAX_FONT_SCALE}
              style={[font, styles.input, styles.previewInput, { minHeight: inputMinHeight, maxHeight: inputMaxHeight }]}
            />
            {previewOver ? <AppText style={styles.error}>{fill(copy.tooLong, { n: GUEST_WRITE_LIMITS.replyMaxChars })}</AppText> : null}
            <AppText numberOfLines={3} style={styles.hint}>{`${copy.previewYourText}: ${ready.source}`}</AppText>
          </>
        ) : (
          <AppText accessibilityRole="alert" style={styles.previewFailed}>
            {previewFailureText(preview.status === 'failed' ? preview.code : '', copy)}
          </AppText>
        )}
        {errorLine}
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
        {ready ? (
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
    const photoChip = (
      <>
        {!note && photos ? (
          <Press
            onPress={() => {
              Keyboard.dismiss();
              setSheet('photo');
            }}
            disabled={block !== null || room <= 0}
            accessibilityRole="button"
            accessibilityLabel={copy.photoAdd}
            accessibilityState={{ disabled: block !== null || room <= 0 }}
            hitSlop={ICON_SLOP}
            contentStyle={styles.iconChip}
            pressedStyle={styles.pressed}
          >
            <ImagePlus size={20} color={block !== null || room <= 0 ? ui.disabledInk : ui.ink} strokeWidth={2} />
          </Press>
        ) : null}
      </>
    );
    const modeChips = (
      <>
        {replyBlock === null || note ? (
          <Press
            onPress={() => switchMode(note ? 'reply' : 'note')}
            accessibilityRole="switch"
            accessibilityState={{ checked: note }}
            accessibilityLabel={copy.noteLabel}
            hitSlop={CHIP_SLOP}
            contentStyle={[styles.chip, note && styles.chipNote]}
          >
            <Lock size={13} color={note ? gm.noteInk : ui.muted} strokeWidth={2} />
            <AppText numberOfLines={1} style={[styles.chipText, note && styles.chipTextNote]}>
              {copy.noteToggleShort}
            </AppText>
          </Press>
        ) : null}
        {!note && targets.length > 0 ? (
          <Press
            onPress={() => {
              Keyboard.dismiss();
              setSheet('lang');
            }}
            accessibilityRole="button"
            accessibilityLabel={`${copy.translateTargetLabel}, ${targetName ? fill(copy.translateToggle, { lang: targetName }) : copy.translateNone}`}
            hitSlop={CHIP_SLOP}
            contentStyle={[styles.chip, target !== null && styles.chipOn]}
          >
            <Languages size={14} color={target !== null ? ui.active : ui.muted} strokeWidth={2} />
            <AppText numberOfLines={1} style={[styles.chipText, target !== null && styles.chipTextOn]}>
              {targetName ? fill(copy.translateToggle, { lang: targetName }) : copy.translateNone}
            </AppText>
          </Press>
        ) : null}
      </>
    );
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
            onClearText={() => change('')}
            onToast={onToast}
            onBeforeSheet={Keyboard.dismiss}
            lead={photoChip}
            tail={modeChips}
          />
        ) : null}
        {note ? <View style={styles.tools}>{modeChips}</View> : null}
        {!note && usePhotos && (mine.items.length > 0 || mine.preparing > 0) ? (
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.strip} contentContainerStyle={styles.stripContent}>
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
        <View>
          <TextInput
            nativeID={COMPOSER_INPUT_ID}
            value={text}
            onChangeText={change}
            onSelectionChange={(event) => {
              selection.current = event.nativeEvent.selection;
            }}
            multiline
            placeholder={note ? copy.notePlaceholder : copy.replyPlaceholder}
            placeholderTextColor={ui.muted}
            accessibilityLabel={note ? copy.noteLabel : targetName ? fill(copy.replyLabelTranslate, { lang: targetName }) : copy.replyLabel}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            // 코드로 비운 여러 줄 입력 칸은 iOS 에서 높이를 다시 재지 않는다 — 빈 칸은 한 줄 높이로 못 박는다.
            style={[font, styles.input, note && styles.inputNote, { minHeight: inputMinHeight, maxHeight: inputMaxHeight }, text.length === 0 && { height: inputMinHeight }]}
          />
          <Press
            onPress={() => void submit()}
            disabled={!canSend}
            accessibilityRole="button"
            accessibilityLabel={pending ? copy.sending : note ? copy.saveNote : fill(copy.sendTo, { channel })}
            accessibilityState={{ disabled: !canSend, busy: pending }}
            hitSlop={3}
            scaleTo={0.94}
            style={styles.sendWrap}
            contentStyle={[styles.send, !canSend && !pending && styles.sendOff]}
            pressedStyle={styles.sendPressed}
          >
            {pending ? <ActivityIndicator size="small" color="#ffffff" /> : <ArrowUp size={20} color={canSend ? '#ffffff' : ui.disabledInk} strokeWidth={2.5} />}
          </Press>
        </View>
        {over ? <AppText style={styles.error}>{fill(copy.tooLong, { n: limit })}</AppText> : null}
        {slots.length > 0 ? <AppText style={styles.error}>{fill(copy['assist.slotHint'], { text: slots[0] })}</AppText> : null}
        {errorLine}
        {!note && gate === 'failed' ? <AppText style={styles.error}>{copy.photoUploadFailed}</AppText> : null}
        <AppText numberOfLines={2} style={styles.hint}>
          {hint}
        </AppText>
      </>
    );
  }

  return (
    <View onLayout={onLayout}>
      {above}
      <View style={[styles.bar, { paddingBottom: bar.padBottom + bottomInset }]}>
        <View style={styles.column}>{content}</View>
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

/** 사진 칩(36×32)의 누르는 자리 44×44. */
const ICON_SLOP = { top: 6, bottom: 6, left: 4, right: 4 } as const;

const styles = StyleSheet.create({
  bar: { backgroundColor: ui.background, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator, paddingTop: bar.padTop, paddingHorizontal: 12 },
  column: { width: '100%', maxWidth: COLUMN_MAX - 24, alignSelf: 'center', gap: bar.gap },
  // 메모 줄도 칩 줄과 같다 — 누르는 자리만큼(44) 높고 위아래 -4 로 보이는 자리는 그대로.
  tools: { height: bar.toolsHeight + 8, marginVertical: -4, flexDirection: 'row', alignItems: 'center', gap: 6 },
  iconChip: { width: 36, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  chip: { height: 30, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: 10, paddingHorizontal: 10, backgroundColor: gm.fill },
  chipOn: { backgroundColor: gm.select },
  chipNote: { backgroundColor: gm.note },
  chipText: { fontSize: 13, lineHeight: 18, color: ui.ink, maxWidth: 200 },
  chipTextOn: { fontWeight: '600', color: ui.active },
  chipTextNote: { fontWeight: '600', color: gm.noteInk },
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
  sendOff: { backgroundColor: ui.disabledFill },
  sendPressed: { backgroundColor: ui.primaryPress },
  hint: { fontSize: 12, lineHeight: 17, color: ui.muted, paddingHorizontal: 4 },
  error: { fontSize: 13, lineHeight: 18, color: gm.urgent, paddingHorizontal: 4 },
  blocked: { gap: 6, paddingTop: 6, paddingHorizontal: 4 },
  blockedRow: { flexDirection: 'row', gap: 8 },
  blockedIcon: { marginTop: 3 },
  blockedText: { flex: 1, fontSize: 14, lineHeight: 21, color: ui.ink },
  email: { fontSize: 14, lineHeight: 21, color: ui.ink, fontWeight: '600', paddingLeft: 24 },
  textButton: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', borderRadius: 12, paddingHorizontal: 10 },
  textButtonLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.active },
  preview: { gap: 6, paddingTop: 6 },
  previewTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: ui.ink, paddingHorizontal: 4 },
  previewInput: { paddingRight: 16, borderRadius: 16 },
  previewFailed: { fontSize: 14, lineHeight: 21, color: gm.urgent, paddingHorizontal: 4 },
  previewActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginLeft: -6 },
});
