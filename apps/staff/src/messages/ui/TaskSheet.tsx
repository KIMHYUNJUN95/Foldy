// 대화에서 업무 만들기 — 종류 고르기 → 양식. 웹 `task-create.tsx` 와 같은 칸 · 문구.
// `submissionId` 는 종류를 골라 양식을 열 때 한 번 만든다. 보내기 · 결과 모름 · 확인 · 새 양식의 규칙은 `taskForm.ts` 가 정하고
// 양식(id · 적은 내용 · 단계 · 처음 보낸 시각)은 쓰기 저장소(`write.ts`)에 대화별로 남는다 — 대화를 나갔다 와도 같은 양식이고,
// 보내는 중에 떠나도 응답이 오면 저장소가 매듭짓는다. 이 화면은 그 상태를 그리기만 한다 — 스스로 다시 보내지 않고,
// 새 id 는 새 양식(종류 바꾸기 · 「새 양식으로」)뿐이다. 회사 바꾸기 · 로그아웃이면 저장소가 모두 버린다.
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { Check, ChevronRight } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, Switch, TextInput, View } from 'react-native';

import { GUEST_ASSIST_LIMITS, type AppGuestMessage, type AppGuestTaskFormSuccess, type AppGuestTaskKind as GuestTaskKind } from '../../core/contract';
import { fill, type Copy, type GuestCopy } from '../../i18n/copy';
import { webCopy } from '../../i18n/webCopy.generated';
import { AppText, useFontStyle } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Press } from '../../ui/Press';
import { MAX_FONT_SCALE, ui } from '../../ui/tokens';
import { buildTaskPrefill, taskFailureView } from '../assist';
import { messagePlainText } from '../body';
import { formatTime } from '../format';
import type { PlaceNamer } from '../places';
import { taskView } from '../taskForm';
import type { TaskFields, Writer } from '../write';

import { Empty, gm, Sheet } from './common';
import { Row } from './SnoozeSheet';

const BUILDING_ONLY = '\u0000building-only';
const TITLE_MAX = 200;

type Step = 'kinds' | 'form' | 'pick' | 'building' | 'room' | 'category';

type Props = {
  open: boolean;
  onClose: () => void;
  writer: Writer;
  conversationId: string;
  messages: readonly AppGuestMessage[];
  copy: GuestCopy;
  t: Copy;
  locale: string;
  namer: PlaceNamer;
  onToast: (text: string, action?: { label: string; onPress: () => void }) => void;
  onOpenHref: (href: string) => void;
};

/** 누르는 순간의 시각(그리는 중에는 부르지 않는다). */
const clock = () => Date.now();
const tap = () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
const buzz = (type: Haptics.NotificationFeedbackType) => void Haptics.notificationAsync(type).catch(() => undefined);

export function TaskSheet({ open, onClose, writer, conversationId, messages, copy, t, locale, namer, onToast, onOpenHref }: Props) {
  const words = copy as unknown as Record<string, string>;
  const font = useFontStyle();
  const [context, setContext] = useState<AppGuestTaskFormSuccess | null>(null);
  const [contextFailed, setContextFailed] = useState<string | null>(null);
  const [loadTick, setLoadTick] = useState(0);
  const desk = useSyncExternalStore(
    writer.subscribe,
    () => writer.taskDesk(conversationId),
    () => writer.taskDesk(conversationId),
  );
  const draft = desk.draft;
  const created = desk.created;
  // 쓰던 양식이 있으면 바로 그 양식으로 연다.
  const [step, setStep] = useState<Step>(() => (writer.taskDesk(conversationId).draft ? 'form' : 'kinds'));
  const kind = draft?.kind ?? null;
  const form = draft?.form ?? null;
  const picked = draft?.fields.picked ?? null;
  const title = draft?.fields.title ?? '';
  const body = draft?.fields.body ?? '';
  const titleDirty = draft?.fields.titleDirty ?? false;
  const bodyDirty = draft?.fields.bodyDirty ?? false;
  const urgent = draft?.fields.urgent ?? null;
  const category = draft?.fields.category ?? 'other';
  const building = draft?.fields.building ?? null;
  const room = draft?.fields.room ?? null;
  const edit = (patch: Partial<TaskFields>) => writer.taskEdit(conversationId, patch);
  const [now, setNow] = useState(() => Date.now());
  const openRef = useRef(open);
  const mounted = useRef(true);

  const onToastRef = useRef(onToast);
  const onOpenHrefRef = useRef(onOpenHref);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    openRef.current = open;
    onToastRef.current = onToast;
    onOpenHrefRef.current = onOpenHref;
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // 양식 자료(만들 수 있는 종류 · 건물과 방 · 예약의 위치)는 시트를 열 때 한 번 받는다.
  const needContext = open && !context;
  useEffect(() => {
    if (!needContext) return;
    let cancelled = false;
    void writer.taskForm(conversationId).then((result) => {
      if (cancelled) return;
      if (result.kind === 'ok') {
        setContext(result.data);
        setContextFailed(null);
      } else if (result.kind === 'failed') setContextFailed(result.code);
      else if (result.kind !== 'dropped') setContextFailed('failed');
    });
    return () => {
      cancelled = true;
    };
  }, [needContext, writer, conversationId, loadTick]);

  // 「10분이 넘었어요」 안내는 시간이 지나면 스스로 나타나야 한다.
  const waiting = open && form?.phase === 'unknown';
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, [waiting]);

  const guestMessages = useMemo(() => messages.filter((message) => message.direction === 'guest'), [messages]);
  // 처음에는 손님의 마지막 말 하나를 붙인다(웹과 같다).
  const lastGuestId = guestMessages.length > 0 ? guestMessages[guestMessages.length - 1].id : null;
  const pickedIds = useMemo(() => new Set(picked ?? (lastGuestId ? [lastGuestId] : [])), [picked, lastGuestId]);
  const pickedMessages = useMemo(() => guestMessages.filter((message) => pickedIds.has(message.id)), [guestMessages, pickedIds]);

  const prefill = useMemo(
    () =>
      buildTaskPrefill(
        pickedMessages.map((message) => ({
          body: messagePlainText(message.body).text,
          translated: message.translatedLang === locale ? message.bodyTranslated : null,
          timeLabel: formatTime(message.sentAt, locale),
        })),
        { guestSaid: copy.taskGuestSaid, original: copy.taskOriginal },
      ),
    [pickedMessages, locale, copy.taskGuestSaid, copy.taskOriginal],
  );
  // 고른 말이 바뀌면 손대지 않은 칸만 다시 채운다(잠긴 양식은 저장소가 고치지 않는다).
  const refillTitle = draft !== null && !titleDirty && title !== prefill.title ? prefill.title : null;
  const refillBody = draft !== null && !bodyDirty && body !== prefill.body ? prefill.body : null;
  useEffect(() => {
    if (refillTitle === null && refillBody === null) return;
    writer.taskEdit(conversationId, { ...(refillTitle !== null ? { title: refillTitle } : {}), ...(refillBody !== null ? { body: refillBody } : {}) });
  }, [writer, conversationId, refillTitle, refillBody]);

  // 만들어졌다 — 떠나 있는 사이에 끝났어도 돌아왔을 때 한 번 알린다. 알린 뒤 저장소에서 비운다.
  useEffect(() => {
    if (!created) return;
    const href = created.mobileHref;
    onToastRef.current(created.linkFailed ? copy.taskLinkFailed : fill(copy.taskCreated, { kind: words[`taskKind.${created.kind}`] ?? created.kind }), {
      label: copy.taskOpen,
      onPress: () => onOpenHrefRef.current(href),
    });
    writer.taskSeen(conversationId);
    if (openRef.current) onCloseRef.current();
  }, [created, writer, conversationId, copy, words]);

  const kindLabel = (value: GuestTaskKind) => words[`taskKind.${value}`] ?? value;
  const needsPlace = kind === 'maintenance' || kind === 'lost_found';
  const urgentValue = urgent ?? Boolean(context?.stayingNow);
  const rooms = context?.places.find((place) => place.propertyName === building)?.rooms ?? [];
  const fromReservation = Boolean(context?.place && building === context.place.propertyName && room === context.place.roomLabel);
  const categories =
    kind === 'maintenance'
      ? webCopy.shared.maintenanceCategories.map((value) => ({ value, label: words[`maintenanceCategory.${value}`] ?? value }))
      : kind === 'lost_found'
        ? webCopy.shared.lostItemCategories.map((value) => ({ value, label: words[`lostCategory.${value}`] ?? value }))
        : [];
  const photoCount = pickedMessages.reduce((count, message) => count + Math.max(message.attachmentCount, message.images.length), 0);
  const view = form ? taskView(form, now) : null;
  const locked = view?.locked ?? false;
  const busy = view?.button === 'creating';
  const noticeText = view?.notice === 'unknown' ? t.taskUnknown : view?.notice === 'check' ? t.taskStale : view?.notice === 'conflict' ? t.taskConflict : null;

  const problemText = (code: string): string => {
    const field = taskFailureView(code).field;
    if (field === 'title') return copy.taskErrMissingTitle;
    if (field === 'building') return copy.taskErrMissingBuilding;
    if (field === 'room') return copy.taskErrInvalidRoom;
    return code === 'forbidden' ? copy.forbidden : code === 'not_found' ? copy.notFound : copy.actionFailed;
  };
  const problem = draft?.problem ? problemText(draft.problem) : null;

  const startKind = (next: GuestTaskKind) => {
    tap();
    // 같은 종류면 쓰던 양식과 id 를 잇고, 종류가 바뀌면 다른 양식이다(새 id). 결과를 모르는 양식이 있으면 저장소가 바꾸지 않는다.
    const before = writer.taskDesk(conversationId).draft?.fields;
    const keptRoom = before ? before.room : (context?.place?.roomLabel ?? null);
    writer.taskBegin(conversationId, next, Crypto.randomUUID(), {
      picked: before?.picked ?? null,
      title: before && (before.title || before.titleDirty) ? before.title : prefill.title,
      body: before && (before.body || before.bodyDirty) ? before.body : prefill.body,
      titleDirty: before?.titleDirty ?? false,
      bodyDirty: before?.bodyDirty ?? false,
      urgent: before?.urgent ?? null,
      category: 'other',
      building: before ? before.building : (context?.place?.propertyName ?? null),
      room: next !== 'maintenance' && keptRoom === BUILDING_ONLY ? null : keptRoom,
    });
    setStep('form');
  };

  const alarm = (text: string) => {
    buzz(Haptics.NotificationFeedbackType.Error);
    // 저장 중에 시트를 내렸으면 칸 안 문구는 아무도 못 본다 — 토스트로도 알린다.
    if (!openRef.current) onToast(text);
  };
  const fail = (code: string) => {
    writer.taskProblem(conversationId, code);
    alarm(problemText(code));
  };

  const submit = async () => {
    // 누르는 순간의 판정은 그려진 상태가 아니라 저장소로 한다 — 빠르게 두 번 눌러도 한 번만 보낸다.
    const current = writer.taskDesk(conversationId).draft;
    if (!current) return;
    const fields = current.fields;
    const place = current.kind === 'maintenance' || current.kind === 'lost_found';
    if (current.form.phase === 'editing') {
      if (!fields.title.trim()) return fail('missing_title');
      if (place && !fields.building) return fail('missing_building');
      if (place && !fields.room) return fail('invalid_room');
    }
    // 10분 판정은 누르는 순간에 다시 한다 — 지났으면 보내지 않고 확인 안내로 바뀐다.
    const pressedAt = clock();
    setNow(pressedAt);
    // 결과를 모르는 양식의 다시 시도는 저장소가 처음 보낸 요청을 그대로 다시 보낸다(이 값은 처음 보낼 때만 쓰인다).
    const result = await writer.taskSubmit(
      conversationId,
      {
        kind: current.kind,
        submissionId: current.form.id,
        title: fields.title.trim(),
        body: fields.body.trim(),
        messageIds: [...pickedIds].filter((id) => guestMessages.some((message) => message.id === id)),
        urgent: (current.kind === 'maintenance' || current.kind === 'task') && urgentValue,
        category: categories.length > 0 ? fields.category : undefined,
        propertyName: place ? fields.building : null,
        roomLabel: place && fields.room !== BUILDING_ONLY ? fields.room : null,
        buildingOnly: current.kind === 'maintenance' && fields.room === BUILDING_ONLY,
      },
      pressedAt,
    );
    // 화면이 사라졌어도 결과는 저장소에 남았다 — 돌아오면 그 상태로 그린다.
    if (!mounted.current) return;
    if (result.kind === 'held' || result.kind === 'dropped' || result.kind === 'busy') return;
    // 성공 햅틱은 서버가 저장을 확인한 뒤에만. 알림 · 닫기는 저장소의 「만들어졌다」를 보는 쪽이 한다.
    if (result.kind === 'ok') return buzz(Haptics.NotificationFeedbackType.Success);
    setNow(clock());
    const failure = result.kind === 'unknown' ? { outcome: 'unknown' as const } : taskFailureView(result.code);
    if (failure.outcome === 'unknown') return alarm(t.taskUnknown);
    if (failure.outcome === 'conflict') return alarm(t.taskConflict);
    alarm(problemText(result.kind === 'failed' ? result.code : ''));
  };

  /** 「새 양식으로」 — 업무 목록에서 확인한 뒤. 적은 내용은 그대로 두고 id 만 새로 만든다. */
  const fresh = () => {
    tap();
    const at = clock();
    setNow(at);
    writer.taskFresh(conversationId, at, Crypto.randomUUID());
  };

  const togglePick = (id: string) => {
    tap();
    const next = new Set(pickedIds);
    if (next.has(id)) next.delete(id);
    else if (next.size < GUEST_ASSIST_LIMITS.taskMaxMessages) next.add(id);
    edit({ picked: [...next] });
  };

  const sheetTitle =
    step === 'form' && kind
      ? `${copy.taskMake} · ${kindLabel(kind)}`
      : step === 'pick'
        ? copy.taskPickMessages
        : step === 'building'
          ? copy.taskPickBuilding
          : step === 'room'
            ? copy.taskPickRoom
            : step === 'category'
              ? copy.taskFieldCategory
              : copy.taskMake;

  let content: React.ReactNode;
  let footer: React.ReactNode = null;
  if (!context) {
    content = contextFailed ? (
      <Empty
        title={contextFailed === 'forbidden' ? copy.forbidden : contextFailed === 'not_found' ? copy.notFound : copy.actionFailed}
        action={
          contextFailed === 'forbidden' || contextFailed === 'not_found'
            ? undefined
            : { label: copy.retryLoad, onPress: () => (setContextFailed(null), setLoadTick((n) => n + 1)) }
        }
      />
    ) : (
      <Empty title={copy.loading} busy />
    );
  } else if (step === 'kinds' || !kind) {
    content =
      context.kinds.length === 0 ? (
        <Empty title={copy.taskNoKinds} />
      ) : (
        <View accessibilityLabel={copy.taskKindsLabel}>
          {context.kinds.map((value) => (
            <Press
              key={value}
              onPress={() => startKind(value)}
              accessibilityRole="button"
              accessibilityLabel={kindLabel(value)}
              accessibilityHint={words[`taskKindHint.${value}`]}
              contentStyle={styles.kindRow}
              pressedStyle={styles.pressed}
            >
              <View style={styles.kindText}>
                <AppText style={styles.kindName}>{kindLabel(value)}</AppText>
                <AppText style={styles.hint}>{words[`taskKindHint.${value}`]}</AppText>
              </View>
              {value === kind ? <Check size={18} color={ui.primary} /> : <ChevronRight size={18} color={ui.muted} />}
            </Press>
          ))}
          <AppText style={[styles.hint, styles.foot]}>{copy.taskOnlyAllowed}</AppText>
        </View>
      );
  } else if (step === 'pick') {
    content = (
      <View>
        <AppText style={styles.hint}>{pickedIds.size > 0 ? fill(copy.taskPickedCount, { n: pickedIds.size }) : copy.taskSelectHint}</AppText>
        {guestMessages.map((message) => {
          const on = pickedIds.has(message.id);
          const shown = (message.translatedLang === locale && message.bodyTranslated?.trim()) || messagePlainText(message.body).text;
          return (
            <Press
              key={message.id}
              onPress={() => togglePick(message.id)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: on }}
              accessibilityLabel={`${copy.taskSelectAria}, ${formatTime(message.sentAt, locale)}, ${shown}`}
              contentStyle={[styles.pickRow, on && styles.pickRowOn]}
              pressedStyle={styles.pressed}
            >
              <View style={[styles.box, on && styles.boxOn]}>{on ? <Check size={14} color="#ffffff" strokeWidth={3} /> : null}</View>
              <View style={styles.kindText}>
                <AppText style={styles.pickBody} numberOfLines={4}>
                  {shown}
                </AppText>
                <AppText style={styles.hint}>{formatTime(message.sentAt, locale)}</AppText>
              </View>
            </Press>
          );
        })}
        <View style={styles.actions}>
          <Button label={copy.taskSelectDone} onPress={() => setStep('form')} />
          {pickedIds.size > 0 ? <Button kind="quiet" label={t.taskPickClear} onPress={() => edit({ picked: [] })} /> : null}
        </View>
      </View>
    );
  } else if (step === 'building') {
    content = (
      <View>
        {context.places.map((place) => (
          <Row
            key={place.propertyName}
            label={namer.building(place.propertyName)}
            selected={place.propertyName === building}
            onPress={() => {
              if (place.propertyName !== building) edit({ building: place.propertyName, room: null });
              else writer.taskProblem(conversationId, null);
              setStep('form');
            }}
          />
        ))}
      </View>
    );
  } else if (step === 'room') {
    const pick = (value: string) => {
      if (value !== room) edit({ room: value });
      else writer.taskProblem(conversationId, null);
      setStep('form');
    };
    content = (
      <View>
        {kind === 'maintenance' ? <Row label={copy.taskBuildingOnly} selected={room === BUILDING_ONLY} onPress={() => pick(BUILDING_ONLY)} /> : null}
        {rooms.map((value) => (
          <Row key={value} label={namer.place(null, value)} selected={value === room} onPress={() => pick(value)} />
        ))}
      </View>
    );
  } else if (step === 'category') {
    content = (
      <View>
        {categories.map((option) => (
          <Row key={option.value} label={option.label} selected={option.value === category} onPress={() => (edit({ category: option.value }), setStep('form'))} />
        ))}
      </View>
    );
  } else {
    const roomText = room === BUILDING_ONLY ? copy.taskBuildingOnly : room ? namer.place(null, room) : copy.taskPickRoom;
    content = (
      <View style={styles.form}>
        {context.kinds.length > 1 && !locked ? (
          <Press onPress={() => setStep('kinds')} accessibilityRole="button" contentStyle={styles.back} hitSlop={8}>
            <AppText style={styles.link}>{copy.taskBack}</AppText>
          </Press>
        ) : null}
        {needsPlace ? (
          <>
            <Field
              label={copy.taskFieldBuilding}
              value={building ? namer.building(building) : copy.taskPickBuilding}
              empty={!building}
              onPress={() => setStep('building')}
              disabled={locked}
            />
            <Field
              label={copy.taskFieldRoom}
              value={roomText}
              empty={!room}
              note={fromReservation ? copy.taskFromReservation : null}
              onPress={() => setStep('room')}
              disabled={locked || !building}
            />
          </>
        ) : null}
        <View style={styles.block}>
          <AppText style={styles.label}>{kind === 'lost_found' ? copy.taskFieldItemName : copy.taskFieldTitle}</AppText>
          <TextInput
            value={title}
            onChangeText={(value) => edit({ title: value, titleDirty: true })}
            maxLength={TITLE_MAX}
            editable={!locked}
            accessibilityLabel={kind === 'lost_found' ? copy.taskFieldItemName : copy.taskFieldTitle}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[font, styles.input]}
          />
        </View>
        <View style={styles.block}>
          <AppText style={styles.label}>{kind === 'lost_found' ? copy.taskFieldMemo : copy.taskFieldBody}</AppText>
          <TextInput
            value={body}
            onChangeText={(value) => edit({ body: value, bodyDirty: true })}
            multiline
            editable={!locked}
            accessibilityLabel={kind === 'lost_found' ? copy.taskFieldMemo : copy.taskFieldBody}
            maxFontSizeMultiplier={MAX_FONT_SCALE}
            style={[font, styles.input, styles.area]}
            textAlignVertical="top"
          />
        </View>
        <Field
          label={copy.taskPickMessages}
          value={pickedIds.size > 0 ? fill(copy.taskPickedCount, { n: pickedIds.size }) : copy.taskPickedNone}
          empty={pickedIds.size === 0}
          onPress={() => setStep('pick')}
          disabled={locked || guestMessages.length === 0}
        />
        {photoCount > 0 ? <AppText style={styles.hint}>{fill(copy.taskPhotosInBeds24, { n: photoCount })}</AppText> : null}
        {categories.length > 0 ? (
          <Field
            label={copy.taskFieldCategory}
            value={categories.find((option) => option.value === category)?.label ?? category}
            onPress={() => setStep('category')}
            disabled={locked}
          />
        ) : null}
        {kind === 'maintenance' || kind === 'task' ? (
          <View style={styles.urgent}>
            <AppText style={styles.urgentText}>{context.stayingNow ? copy.taskUrgentStaying : copy.taskUrgent}</AppText>
            <Switch
              style={styles.urgentSwitch}
              value={urgentValue}
              onValueChange={(value) => edit({ urgent: value })}
              disabled={locked}
              accessibilityLabel={context.stayingNow ? copy.taskUrgentStaying : copy.taskUrgent}
              trackColor={{ true: ui.primary, false: '#d9d7e0' }}
              thumbColor="#ffffff"
            />
          </View>
        ) : null}
      </View>
    );
    footer = (
      <>
        {problem || noticeText ? (
          <AppText accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.error}>
            {noticeText ?? problem}
          </AppText>
        ) : null}
        <AppText style={styles.hint}>{fill(copy.taskSaveHint, { kind: kindLabel(kind) })}</AppText>
        {view?.button === 'fresh' ? (
          <Button label={t.taskFresh} onPress={fresh} />
        ) : (
          <Button label={busy ? copy.taskCreating : view?.button === 'retry' ? t.taskRetry : copy.taskCreate} onPress={() => void submit()} busy={busy} disabled={busy} />
        )}
      </>
    );
  }

  return (
    <Sheet open={open} onClose={onClose} closeLabel={copy.taskClose} title={sheetTitle} footer={footer}>
      {content}
    </Sheet>
  );
}

type FieldProps = { label: string; value: string; empty?: boolean; note?: string | null; onPress: () => void; disabled?: boolean };

function Field({ label, value, empty, note, onPress, disabled }: FieldProps) {
  return (
    <Press
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={`${label}, ${value}`}
      accessibilityState={{ disabled: Boolean(disabled) }}
      contentStyle={styles.field}
      pressedStyle={styles.pressed}
    >
      <AppText style={styles.label}>{label}</AppText>
      <View style={styles.fieldValue}>
        <AppText style={[styles.value, empty && styles.valueEmpty]} numberOfLines={2}>
          {value}
        </AppText>
        {note ? <AppText style={styles.hint}>{note}</AppText> : null}
      </View>
      <ChevronRight size={16} color={disabled ? ui.disabledInk : ui.muted} />
    </Press>
  );
}

const styles = StyleSheet.create({
  form: { gap: 12, paddingBottom: 4 },
  back: { alignSelf: 'flex-start', minHeight: 32, justifyContent: 'center' },
  link: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: ui.primary },
  block: { gap: 6 },
  label: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: ui.muted },
  input: { backgroundColor: gm.field, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, lineHeight: 22, color: ui.ink, minHeight: 48 },
  area: { minHeight: 96, maxHeight: 180 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48, paddingVertical: 6 },
  fieldValue: { flex: 1, alignItems: 'flex-end', gap: 2 },
  value: { fontSize: 15, lineHeight: 21, color: ui.ink, textAlign: 'right' },
  valueEmpty: { color: ui.muted },
  hint: { fontSize: 13, lineHeight: 18, color: ui.muted },
  foot: { paddingTop: 12 },
  error: { fontSize: 13, lineHeight: 18, color: gm.urgent },
  urgent: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, minHeight: 48 },
  urgentText: { flex: 1, fontSize: 15, lineHeight: 21, color: ui.ink },
  // Switch 는 스스로 위쪽에 붙으므로(alignSelf: flex-start) 줄 가운데로 다시 맞춘다.
  urgentSwitch: { alignSelf: 'center' },
  kindRow: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingVertical: 10 },
  kindText: { flex: 1, gap: 2 },
  kindName: { fontSize: 16, lineHeight: 22, fontWeight: '600', color: ui.ink },
  pressed: { backgroundColor: ui.pressFill },
  pickRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingVertical: 10, paddingHorizontal: 12, marginHorizontal: -12, borderRadius: 12, marginTop: 6 },
  pickRowOn: { backgroundColor: gm.select },
  pickBody: { fontSize: 15, lineHeight: 21, color: ui.ink },
  box: { width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: '#b9b6c4', alignItems: 'center', justifyContent: 'center', marginTop: 1 },
  boxOn: { backgroundColor: ui.primary, borderColor: ui.primary },
  actions: { gap: 8, paddingTop: 14 },
});
