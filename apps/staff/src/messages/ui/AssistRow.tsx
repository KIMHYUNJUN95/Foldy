// 입력 바 위 AI 줄 — 초안 만들기 · 추천 문구 · 정해 둔 문구 · 건물 정보 넣기(웹 `ai-assist` · `composer-inserts` 의 모바일 모양).
// 초안 · 넣기 자료는 이 화면의 메모리에만 있다 — 기기에 저장하지 않고 로그에 찍지 않는다. 부르는 것은 `write.ts` 한 곳.
import * as Haptics from 'expo-haptics';
import { ChevronRight, Sparkles } from 'lucide-react-native';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ActivityIndicator, AppState, Modal, ScrollView, StyleSheet, View } from 'react-native';

import {
  GUEST_ASSIST_WRONG_REASONS,
  type AppGuestAssistOverview,
  type AppGuestAssistWrongReason,
  type AppGuestComposerInserts,
  type AppGuestInsertKey,
} from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { ConfirmDialog } from '../../shell/ConfirmDialog';
import { AppText } from '../../ui/AppText';
import { Press } from '../../ui/Press';
import { ui } from '../../ui/tokens';
import {
  blockingSlots,
  capReopenDate,
  checksLeft,
  createInsertShelf,
  insertLanguageFor,
  lateDraftDiscardId,
  overwriteNeedsConfirm,
  resolveDraftResult,
  type AssistDraft,
  type AssistState,
} from '../assist';
import { languageName } from '../format';
import type { ComposerTool } from '../layout';
import { tokyoDateKey } from '../model';
import type { PlaceNamer } from '../places';
import type { Writer } from '../write';

import { gm, Sheet } from './common';

const warn = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => undefined);

type Args = {
  writer: Writer;
  conversationId: string;
  /** 가장 최근 손님 말 — 바뀌면 추천을 다시 읽고, 만들던 초안은 버린다. */
  questionId: string | null;
  /** 초안 글을 입력 칸에 넣는다. */
  applyText: (text: string) => void;
};

export function useAssist({ writer, conversationId, questionId, applyText }: Args) {
  const [held, setHeld] = useState<{ questionId: string; overview: AppGuestAssistOverview } | null>(null);
  // 대화를 나갔다 와도 쓰던 글이 어느 초안에서 왔는지 안다 — 초안 정보(id · 빈칸)는 글과 함께 쓰기 책상에 있다.
  const [state, setShown] = useState<AssistState>(() => {
    const kept = writer.desk(conversationId).assist;
    return kept ? { kind: 'draft', ...kept } : { kind: 'idle' };
  });
  const [noQuestionFor, setNoQuestionFor] = useState<string | null>(null);
  // 넣기 자료(직원용 번호 포함)의 주인 — 언제 들고 언제 지우는지는 `createInsertShelf` 가 정한다.
  const shelf = useMemo(() => createInsertShelf(() => writer.inserts(conversationId)), [writer, conversationId]);
  const inserts = useSyncExternalStore(shelf.subscribe, shelf.getState);
  const stateRef = useRef(state);
  const questionRef = useRef(questionId);
  useEffect(() => {
    questionRef.current = questionId;
  }, [questionId]);
  // 상태와 그 사본을 함께 바꾼다 — 기다린 뒤(초안 응답 · 떠날 때)에는 사본을 본다.
  const setState = useCallback(
    (next: AssistState) => {
      stateRef.current = next;
      setShown(next);
      // 만드는 중에는 앞 초안 정보를 그대로 둔다(글이 아직 그 초안이다).
      if (next.kind === 'loading') return;
      if (next.kind === 'draft') {
        const { kind: _kind, ...draft } = next;
        writer.setAssist(conversationId, draft);
      } else writer.setAssist(conversationId, null);
    },
    [writer, conversationId],
  );
  const ticket = useRef(0);
  const alive = useRef(true);

  const forget = useCallback((draftId: string) => void writer.assistFeedback(draftId, { kind: 'discarded' }).catch(() => undefined), [writer]);

  // 추천 · 비슷한 과거 대화 — 손님 말이 바뀔 때만 읽는다. 못 읽으면 줄을 숨긴다.
  useEffect(() => {
    let live = true;
    if (!questionId) return;
    void writer.assistOverview(conversationId).then((result) => {
      if (!live) return;
      if (result.kind !== 'ok') return;
      setHeld({ questionId, overview: result.overview });
      // 추천 문구는 누르면 바로 들어가야 한다 — 문구만 미리 읽어 둔다(건물 정보 · 직원용 번호는 들고 있지 않는다).
      if (result.overview.kind === 'ready' && result.overview.suggestions.length > 0) void shelf.preload();
    });
    return () => {
      live = false;
    };
  }, [writer, conversationId, questionId, shelf]);

  // 떠날 때 초안을 버렸다고 알리지 않는다 — 글과 초안 정보가 책상에 남아, 돌아오면 그 초안으로 잇는다.
  // (회사 바꾸기 · 로그아웃은 책상을 통째로 버린다.) 넣기 자료(직원용 번호 포함)는 지금처럼 바로 지운다.
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      ticket.current += 1;
      shelf.hide();
    };
  }, [shelf]);

  // 앱이 뒤로 가면 넣기 자료(직원용 번호 포함)를 메모리에서 지운다.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'active') shelf.resume();
      else shelf.hide();
    });
    return () => sub.remove();
  }, [shelf]);

  const makeDraft = useCallback(async () => {
    const before = stateRef.current;
    if (before.kind === 'loading') return;
    const prev: AssistDraft | null = before.kind === 'draft' ? before : null;
    const mine = (ticket.current += 1);
    const question = questionRef.current;
    setState({ kind: 'loading' });
    // 다시 부르지 않는다 — 부를 때마다 AI 한도를 쓴다.
    const result = await writer.assistDraft(conversationId);
    // 늦은 결과는 초안일 때만 버렸다고 알린다.
    const late = result.kind === 'ok' ? lateDraftDiscardId({ kind: 'ok', data: result.data }) : null;
    if (!alive.current || mine !== ticket.current) {
      if (late) forget(late);
      return;
    }
    const restore = () => setState(prev ? { kind: 'draft', ...prev } : { kind: 'idle' });
    if (result.kind === 'busy' || result.kind === 'dropped') return restore();
    // 만드는 사이 손님이 새 말을 보냈다 — 이 초안은 옛 질문의 것이다.
    if (question !== questionRef.current) {
      if (late) forget(late);
      return restore();
    }
    const resolved = resolveDraftResult(prev, result.kind === 'ok' ? { kind: 'ok', data: result.data } : { kind: 'failed', code: result.code });
    if (resolved.discardId) forget(resolved.discardId);
    if (resolved.noQuestion) setNoQuestionFor(question);
    if (resolved.state.kind === 'fail' || (resolved.state.kind === 'draft' && resolved.state.redo === 'fail')) warn();
    setState(resolved.state);
    if (resolved.text !== null) applyText(resolved.text);
  }, [writer, conversationId, forget, applyText, setState]);

  const discard = useCallback(() => {
    const current = stateRef.current;
    if (current.kind === 'draft') forget(current.draftId);
    setState({ kind: 'idle' });
  }, [forget, setState]);

  const sent = useCallback(() => setState({ kind: 'idle' }), [setState]);

  const setWrong = useCallback(
    (wrong: AssistDraft['wrong']) => {
      const current = stateRef.current;
      if (current.kind === 'draft') setState({ ...current, wrong });
    },
    [setState],
  );

  const markWrong = useCallback(
    (reason: AppGuestAssistWrongReason) => {
      const current = stateRef.current;
      if (current.kind !== 'draft') return;
      void writer.assistFeedback(current.draftId, { kind: 'wrong', reason }).catch(() => undefined);
      setWrong('noted');
    },
    [writer, setWrong],
  );

  return {
    overview: held && held.questionId === questionId ? held.overview : null,
    state,
    inserts,
    shelf,
    canDraft: noQuestionFor === null || noQuestionFor !== questionId,
    draftId: state.kind === 'draft' ? state.draftId : null,
    placeholders: state.kind === 'draft' ? state.placeholders : [],
    makeDraft,
    discard,
    sent,
    setWrong,
    markWrong,
  };
}

export type Assist = ReturnType<typeof useAssist>;

const FIELD_KEY: Record<AppGuestInsertKey, keyof GuestCopy> = {
  wifi: 'fieldWifi',
  checkIn: 'fieldCheckIn',
  checkOut: 'fieldCheckOut',
  luggage: 'fieldLuggage',
  parking: 'fieldParking',
  trash: 'fieldTrash',
  directions: 'fieldDirections',
  freeText: 'fieldFreeText',
};

function reopenLabel(locale: string): string {
  const { year, month } = capReopenDate(tokyoDateKey(new Date()) || '2000-01-01');
  return new Intl.DateTimeFormat(locale, { month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, month - 1, 1)));
}

function monthLabel(iso: string, locale: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'Asia/Tokyo' }).format(date);
}

type Props = {
  assist: Assist;
  text: string;
  copy: GuestCopy;
  t: Copy;
  locale: string;
  namer: PlaceNamer;
  guestLanguage: string | null;
  /** 번역해서 보내기로 고른 언어(없으면 null). */
  translateTarget: string | null;
  /** 커서 자리에 넣는다. */
  onInsert: (text: string) => void;
  /** 초안을 지울 때 입력 칸도 비운다. */
  onClearText: () => void;
  onToast: (text: string) => void;
  onBeforeSheet: () => void;
  /** 도구 줄의 차례(`composerTools`). 문구 · 건물 정보는 여기서, 사진 · 내부 메모는 받은 것을 그 자리에 그린다. */
  tools: ComposerTool[][];
  photo: ReactNode;
  noteToggle: ReactNode;
};

export function AssistRow({ assist, text, copy, t, locale, namer, guestLanguage, translateTarget, onInsert, onClearText, onToast, onBeforeSheet, tools, photo, noteToggle }: Props) {
  const [sheet, setSheet] = useState<'similar' | 'saved' | 'building' | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { overview, state, inserts } = assist;
  const ready = overview?.kind === 'ready' ? overview : null;
  const lang = insertLanguageFor(guestLanguage, translateTarget, locale);
  const langName = languageName(lang, locale) ?? lang;
  const capped = Boolean(ready?.capReached) || state.kind === 'cap';
  const drafting = state.kind === 'loading';

  const openSheet = (next: 'similar' | 'saved' | 'building') => {
    onBeforeSheet();
    setSheet(next);
    // 열 때마다 다시 읽는다 — 그 사이 바뀐 문구 · 건물 정보가 보이게.
    if (next !== 'similar') void assist.shelf.open();
  };
  /** 시트를 닫으면 건물 정보 · 직원용 번호를 메모리에서 지운다(다시 열 때 다시 읽는다). */
  const closeSheet = () => {
    setSheet(null);
    assist.shelf.close();
  };
  /** 초안 쓰기 · 다시 시도 — 쓰던 글이 있으면 덮어쓰기 전에 묻는다. */
  const askDraft = () => {
    if (overwriteNeedsConfirm(text)) {
      onBeforeSheet();
      setConfirm(true);
    } else void assist.makeDraft();
  };

  const pressDraft = () => {
    if (drafting || capped) return;
    askDraft();
  };

  const pickReply = (reply: AppGuestComposerInserts['replies'][number]) => {
    const picked = reply.byLang[lang];
    if (!picked) return onToast(copy.insertNoLang);
    closeSheet();
    onInsert(picked.text);
    if (picked.missing.length > 0) onToast(copy.insertMissingVars);
  };

  const pickSuggestion = async (savedReplyId: string) => {
    const data = inserts.data ?? (await assist.shelf.preload());
    const reply = data?.replies.find((item) => item.id === savedReplyId);
    if (!reply) return onToast(copy.insertLoadFailed);
    pickReply(reply);
  };

  const similar = ready?.similar ?? [];
  // 문구만 남긴 상태(`partial`)에서는 건물 정보가 아직 없다 — 「건물 없음」으로 그리지 않는다.
  const building = inserts.partial ? null : (inserts.data?.building ?? null);
  const insertsPending = inserts.status === 'loading' && (!inserts.data || (inserts.partial && sheet === 'building'));
  const loadLine = insertsPending ? (
    <AppText style={styles.sheetNote}>{copy.loading}</AppText>
  ) : inserts.status === 'failed' ? (
    <View style={styles.failRow}>
      <AppText accessibilityRole="alert" style={[styles.sheetNote, styles.failText]}>
        {copy.insertLoadFailed}
      </AppText>
      <Link label={copy.retryLoad} strong onPress={() => void assist.shelf.open()} />
    </View>
  ) : null;

  let line: React.ReactNode = null;
  if (state.kind === 'loading') {
    line = (
      <View accessibilityRole="progressbar" accessibilityLabel={copy['assist.drafting']} style={styles.line}>
        <ActivityIndicator size="small" color={ui.primary} />
        <AppText style={styles.lineText}>{copy['assist.drafting']}</AppText>
      </View>
    );
  } else if (state.kind === 'draft') {
    line = (
      <DraftLine
        state={state}
        text={text}
        copy={copy}
        onSimilar={similar.length > 0 ? () => openSheet('similar') : null}
        onAsk={() => assist.setWrong('asking')}
        onCancel={() => assist.setWrong('none')}
        onKeep={() => assist.setWrong('kept')}
        onReason={assist.markWrong}
        onClear={() => {
          assist.discard();
          onClearText();
        }}
      />
    );
  } else if (state.kind === 'direct' || state.kind === 'fail' || state.kind === 'consent' || state.kind === 'cap') {
    const title = state.kind === 'direct' ? copy['assist.directTitle'] : state.kind === 'fail' ? copy['assist.failTitle'] : state.kind === 'consent' ? copy['assist.consentTitle'] : copy['assist.capTitle'];
    const body =
      state.kind === 'direct'
        ? (state.reason ?? copy['assist.directBody'])
        : state.kind === 'fail'
          ? copy['assist.failBody']
          : state.kind === 'consent'
            ? copy['assist.consentBody']
            : fill(copy['assist.capBody'], { date: reopenLabel(locale) });
    line = (
      <View accessibilityRole="alert" style={styles.quiet}>
        <AppText style={styles.quietTitle}>{title}</AppText>
        <AppText style={styles.quietBody}>{body}</AppText>
        {state.kind === 'fail' ? <Link label={copy['assist.retry']} strong onPress={askDraft} /> : null}
      </View>
    );
  }

  const suggestions = ready?.suggestions ?? [];
  const canDraft = ready !== null && assist.canDraft;
  const tool = (kind: ComposerTool): ReactNode => {
    if (kind === 'photo') return <Fragment key={kind}>{photo}</Fragment>;
    if (kind === 'note') return <Fragment key={kind}>{noteToggle}</Fragment>;
    return (
      <Press key={kind} onPress={() => openSheet(kind)} accessibilityRole="button" contentStyle={toolStyles.tool} pressedStyle={toolStyles.pressed}>
        <AppText numberOfLines={1} style={toolStyles.toolText}>
          {kind === 'saved' ? copy.insertSaved : copy.insertBuildingShort}
        </AppText>
      </Press>
    );
  };

  return (
    <View style={styles.root}>
      {line}
      {canDraft || suggestions.length > 0 ? (
        <ChipStrip>
          {canDraft ? (
            <Press
              onPress={pressDraft}
              disabled={drafting || capped}
              accessibilityRole="button"
              accessibilityLabel={`${copy['assist.label']}, ${copy['assist.draft']}`}
              accessibilityState={{ disabled: drafting || capped, busy: drafting }}
              hitSlop={CHIP_SLOP}
              contentStyle={[styles.chip, styles.chipAi, (drafting || capped) && styles.chipOff]}
            >
              <Sparkles size={14} color={ui.active} strokeWidth={2} />
              <AppText numberOfLines={1} style={[styles.chipText, styles.chipTextAi]}>
                {copy['assist.draft']}
              </AppText>
            </Press>
          ) : null}
          {suggestions.map((item) => (
            <Press
              key={item.savedReplyId}
              onPress={() => void pickSuggestion(item.savedReplyId)}
              accessibilityRole="button"
              accessibilityLabel={`${copy['assist.sugLead']}, ${item.title}`}
              hitSlop={CHIP_SLOP}
              contentStyle={styles.chip}
            >
              <AppText numberOfLines={1} style={styles.chipText}>
                {item.title}
              </AppText>
            </Press>
          ))}
        </ChipStrip>
      ) : null}
      <View style={toolStyles.tools}>
        {tools.map((group) => (
          <View key={group[0]} style={toolStyles.group}>
            {group.map(tool)}
          </View>
        ))}
      </View>
      <Sheet open={sheet === 'similar'} onClose={() => setSheet(null)} closeLabel={t.close} title={copy['assist.similarTitle']}>
        <AppText style={styles.sheetNote}>{copy['assist.similarHint']}</AppText>
        {similar.map((item, index) => {
          const meta = [item.propertyName ? namer.building(item.propertyName) : null, monthLabel(item.askedAt, locale)].filter(Boolean).join(' · ');
          return (
            <View key={`${item.conversationId}:${index}`} style={styles.sim}>
              <AppText style={styles.simQ}>{item.question}</AppText>
              {item.reply ? <AppText style={styles.simA}>{item.reply}</AppText> : null}
              {meta ? <AppText style={styles.simM}>{meta}</AppText> : null}
            </View>
          );
        })}
      </Sheet>
      <Sheet open={sheet === 'saved'} onClose={closeSheet} closeLabel={t.close} title={copy.insertSavedTitle}>
        <AppText style={styles.sheetNote}>{fill(copy.insertInLang, { lang: langName })}</AppText>
        {loadLine}
        {inserts.data && inserts.data.replies.length === 0 ? <AppText style={styles.sheetNote}>{copy.insertSavedEmpty}</AppText> : null}
        {inserts.data?.replies.map((reply) => {
          const picked = reply.byLang[lang];
          return (
            <Press
              key={reply.id}
              onPress={() => pickReply(reply)}
              disabled={!picked}
              accessibilityRole="button"
              accessibilityState={{ disabled: !picked }}
              contentStyle={styles.item}
              pressedStyle={styles.pressed}
            >
              <AppText style={[styles.itemTitle, !picked && styles.off]}>{reply.title}</AppText>
              <AppText numberOfLines={2} style={[styles.itemBody, !picked && styles.off]}>
                {picked ? picked.text : copy.insertNoLang}
              </AppText>
            </Press>
          );
        })}
      </Sheet>
      <Sheet
        open={sheet === 'building'}
        onClose={closeSheet}
        closeLabel={t.close}
        title={building ? fill(copy.insertBuildingTitle, { building: namer.building(building.canonicalName) }) : copy.insertBuildingShort}
      >
        {loadLine}
        {inserts.data && !inserts.partial && !building ? <AppText style={styles.sheetNote}>{copy.insertNoBuilding}</AppText> : null}
        {building ? (
          <>
            <AppText style={styles.sheetNote}>{fill(copy.insertInLang, { lang: langName })}</AppText>
            {building.inserts[lang].map((item) => {
              const value = item.text;
              return (
                <Press
                  key={item.key}
                  onPress={() => {
                    if (!value) return;
                    closeSheet();
                    onInsert(value);
                  }}
                  disabled={!value}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !value }}
                  contentStyle={styles.item}
                  pressedStyle={styles.pressed}
                >
                  <AppText style={[styles.itemTitle, !value && styles.off]}>{copy[FIELD_KEY[item.key]]}</AppText>
                  <AppText numberOfLines={2} style={[styles.itemBody, !value && styles.off]}>
                    {value ?? copy.insertEmpty}
                  </AppText>
                </Press>
              );
            })}
            {building.staffCodes.length > 0 ? (
              <>
                <AppText accessibilityRole="header" style={styles.group}>
                  {copy.insertStaffTitle}
                </AppText>
                <AppText style={styles.sheetNote}>{copy.insertStaffNote}</AppText>
                {building.staffCodes.map((code, index) => (
                  <Press
                    key={`${code.label}:${index}`}
                    onPress={() => {
                      closeSheet();
                      onInsert(code.code);
                    }}
                    accessibilityRole="button"
                    accessibilityLabel={fill(t.codesFor, { label: code.label, code: code.code })}
                    contentStyle={styles.item}
                    pressedStyle={styles.pressed}
                  >
                    <AppText style={styles.itemTitle}>{code.label}</AppText>
                    <AppText style={[styles.itemBody, styles.code]}>{code.code}</AppText>
                  </Press>
                ))}
              </>
            ) : null}
          </>
        ) : null}
      </Sheet>
      <Modal visible={confirm} transparent statusBarTranslucent animationType="none" onRequestClose={() => setConfirm(false)}>
        <ConfirmDialog
          open={confirm}
          title={copy['assist.overwriteTitle']}
          body={copy['assist.overwriteBody']}
          confirmLabel={copy['assist.overwriteYes']}
          cancelLabel={copy['assist.overwriteNo']}
          closeLabel={t.close}
          busy={false}
          onCancel={() => setConfirm(false)}
          onConfirm={() => {
            setConfirm(false);
            void assist.makeDraft();
          }}
        />
      </Modal>
    </View>
  );
}

/** 칩은 34 높이로 보이지만 누르는 자리는 44 다 — 줄(`stripContent`)이 44 높이라 ScrollView 에 잘리지 않는다. 옆 칩과는 8 떨어져 있어 좌우는 4. */
const CHIP_SLOP = { top: 5, bottom: 5, left: 4, right: 4 } as const;

/** AI 줄(초안 만들기 · 추천 문구) — 옆으로 밀고, 오른쪽에 더 있으면 가장자리에 표시한다. */
function ChipStrip({ children }: { children: ReactNode }) {
  const [more, setMore] = useState(false);
  const box = useRef({ width: 0, content: 0, x: 0 });
  const measure = () => {
    const { width, content, x } = box.current;
    setMore(width > 0 && content - width - x > 8);
  };
  return (
    <View style={styles.strip}>
      <ScrollView
        horizontal
        scrollsToTop={false}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        contentContainerStyle={styles.stripContent}
        onLayout={(event) => {
          box.current.width = event.nativeEvent.layout.width;
          measure();
        }}
        onContentSizeChange={(width) => {
          box.current.content = width;
          measure();
        }}
        onScroll={(event) => {
          box.current.x = event.nativeEvent.contentOffset.x;
          measure();
        }}
      >
        {children}
      </ScrollView>
      {more ? (
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.more}>
          <ChevronRight size={16} color={ui.muted} strokeWidth={2} />
        </View>
      ) : null}
    </View>
  );
}

function Link({ label, onPress, strong }: { label: string; onPress: () => void; strong?: boolean }) {
  return (
    <Press onPress={onPress} accessibilityRole="button" hitSlop={6} contentStyle={styles.link} pressedStyle={styles.pressed}>
      <AppText style={[styles.linkText, strong && styles.linkStrong]}>{label}</AppText>
    </Press>
  );
}

type DraftLineProps = {
  state: Extract<AssistState, { kind: 'draft' }>;
  text: string;
  copy: GuestCopy;
  onSimilar: (() => void) | null;
  onAsk: () => void;
  onCancel: () => void;
  onKeep: () => void;
  onReason: (reason: AppGuestAssistWrongReason) => void;
  onClear: () => void;
};

function DraftLine({ state, text, copy, onSimilar, onAsk, onCancel, onKeep, onReason, onClear }: DraftLineProps) {
  if (state.wrong === 'asking') {
    return (
      <View style={styles.lineWrap}>
        <AppText style={styles.lineText}>{copy['assist.wrongAsk']}</AppText>
        <View style={styles.links}>
          {GUEST_ASSIST_WRONG_REASONS.map((reason) => (
            <Link key={reason} label={copy[`assist.wrongReason.${reason}`]} strong onPress={() => onReason(reason)} />
          ))}
          <Link label={copy['assist.wrongCancel']} onPress={onCancel} />
        </View>
      </View>
    );
  }
  const redoLead =
    state.redo === 'fail' ? copy['assist.failTitle'] : state.redo === 'cap' ? copy['assist.capTitle'] : state.redo === 'consent' ? copy['assist.consentTitle'] : state.redo === 'direct' ? copy['assist.directTitle'] : null;
  const slots = blockingSlots(text, state.placeholders);
  const checks = checksLeft(text, state.checks);
  const marks: string[] = [];
  if (slots.length > 0) marks.push(fill(copy['assist.slotsShort'], { n: slots.length }));
  if (checks > 0) marks.push(fill(copy['assist.checks'], { n: checks }));
  if (state.needsHuman) marks.push(copy['assist.needsHuman']);
  return (
    <View style={styles.lineWrap}>
      <View accessible accessibilityLiveRegion="polite" style={styles.line}>
        <Sparkles size={13} color={ui.active} strokeWidth={2} />
        <AppText style={[styles.lineText, styles.lineGrow]}>
          {redoLead ?? copy['assist.lineDraft']}
          {marks.map((mark) => (
            <AppText key={mark} style={styles.mark}>{` · ${mark}`}</AppText>
          ))}
        </AppText>
      </View>
      {state.needsHuman && state.reason ? <AppText style={styles.reason}>{state.reason}</AppText> : null}
      <View style={styles.links}>
        {state.wrong === 'noted' ? (
          <>
            <AppText style={styles.noted}>{copy['assist.wrongNoted']}</AppText>
            <Link label={copy['assist.clearDraft']} strong onPress={onClear} />
            <Link label={copy['assist.keepDraft']} onPress={onKeep} />
          </>
        ) : (
          <>
            {onSimilar ? <Link label={copy['assist.similar']} onPress={onSimilar} /> : null}
            {state.wrong === 'none' ? <Link label={copy['assist.wrong']} onPress={onAsk} /> : null}
          </>
        )}
      </View>
    </View>
  );
}

/** 도구 줄 — 배경 없는 글자 단추, 높이 44. 옆으로 밀지 않고 모자라면 묶음째 다음 줄로 간다(웹 `.gm-tools` · `.gm-chipbtn`). */
export const toolStyles = StyleSheet.create({
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 2 },
  group: { flexDirection: 'row', gap: 8, maxWidth: '100%' },
  tool: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 8 },
  icon: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  on: { backgroundColor: gm.select },
  off: { opacity: 0.4 },
  toolText: { flexShrink: 1, fontSize: 13, lineHeight: 19.5, color: ui.muted },
  toolTextOn: { fontWeight: '600' },
  pressed: { backgroundColor: ui.pressFill },
});

const styles = StyleSheet.create({
  root: { gap: 6 },
  // 줄은 누르는 자리만큼(44) 높고, 위아래 -5 로 보이는 자리(34)는 그대로다.
  strip: { marginVertical: -5 },
  stripContent: { height: 44, gap: 8, alignItems: 'center' },
  more: { position: 'absolute', right: 0, top: 0, bottom: 0, width: 30, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.92)' },
  chip: { minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: 10, paddingHorizontal: 12, backgroundColor: gm.fill },
  chipAi: { backgroundColor: gm.select },
  chipOff: { opacity: 0.45 },
  chipText: { fontSize: 13, lineHeight: 18, color: ui.ink, maxWidth: 200 },
  chipTextAi: { fontWeight: '600', color: ui.active },
  lineWrap: { gap: 2 },
  line: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4 },
  lineText: { fontSize: 13, lineHeight: 18, color: ui.ink },
  lineGrow: { flex: 1 },
  mark: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: ui.ink },
  reason: { fontSize: 12, lineHeight: 17, color: ui.muted, paddingHorizontal: 4 },
  links: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 2, marginLeft: -4 },
  link: { minHeight: 36, justifyContent: 'center', borderRadius: 10, paddingHorizontal: 8 },
  linkText: { fontSize: 13, lineHeight: 18, color: ui.muted, textDecorationLine: 'underline' },
  linkStrong: { color: ui.active, fontWeight: '600', textDecorationLine: 'none' },
  noted: { fontSize: 13, lineHeight: 18, color: ui.muted, paddingHorizontal: 8 },
  quiet: { paddingHorizontal: 4, gap: 2 },
  quietTitle: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: ui.ink },
  quietBody: { fontSize: 13, lineHeight: 18, color: ui.muted },
  sheetNote: { fontSize: 13, lineHeight: 19, color: ui.muted, paddingBottom: 8 },
  failRow: { flexDirection: 'row', alignItems: 'center' },
  failText: { flex: 1, color: gm.urgent, paddingBottom: 0 },
  item: { minHeight: 52, justifyContent: 'center', borderRadius: 12, paddingHorizontal: 12, marginHorizontal: -12, paddingVertical: 10, gap: 2 },
  itemTitle: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: ui.ink },
  itemBody: { fontSize: 13, lineHeight: 19, color: ui.muted },
  code: { color: ui.ink, fontVariant: ['tabular-nums'] },
  off: { color: ui.disabledInk },
  group: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: ui.ink, paddingTop: 14, paddingBottom: 4 },
  pressed: { backgroundColor: ui.pressFill },
  sim: { paddingVertical: 10, gap: 4, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator },
  simQ: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.ink },
  simA: { fontSize: 14, lineHeight: 20, color: ui.ink },
  simM: { fontSize: 12, lineHeight: 17, color: ui.muted },
});
