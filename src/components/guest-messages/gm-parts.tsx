"use client";

/**
 * 손님 메시지함 공용 조각 — PC 콘솔 · 모바일 3폭이 같이 쓴다. docs/product/47-guest-messaging.md §5
 * 목록 줄 · 대화(말풍선 · 번역 · 발송 상태) · 답장 칸(내부 메모 · 번역해서 보내기 미리 보기) · 예약 정보 줄.
 * 시각 규칙(사용자): 세로 구분선 · 카드 테두리 없음, 구분선 0.5px #E4E3E9, 고른 줄 옅은 보라 배경, 급함 #c4364b, 주 버튼 #7A52E6.
 */

import Link from "next/link";
import { flushSync } from "react-dom";
import { editNativeReply, observeNativeReply, supportsNativeReply } from "./native-reply";
import {
  memo,
  useCallback,
  useEffect,
  useId,
  useSyncExternalStore,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type Dispatch,
  type SetStateAction,
  type DragEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  previewReplyTranslation,
  translateGuestMessage,
  type GuestMessageErrorKey,
} from "@/actions/guest-messages";
import { guestWrites } from "@/components/guest-messages/guest-writes";
import { composerShowsQueuedToast, type ReplySender } from "@/components/guest-messages/reply-send";
import {
  useBuildingName,
  useRoomPlaceLabel,
} from "@/components/shared/building-names";
import {
  MAX_NOTE_CHARS,
  MAX_REPLY_CHARS,
  defaultReplyTarget,
  initialReplyTarget,
  replyKeyAction,
  liveRowState,
  liveWaitingMinutes,
  outboxErrorKey,
  replyTranslationTargets,
  type StaffViewLang,
  type InboxConversationRow,
  type InboxMessage,
  type InboxReservationSummary,
  type InboxThread,
} from "@/lib/guest-messages/inbox-model";
import { haptic } from "@/lib/haptics";
import { settleWrite } from "@/lib/guest-messages/settle-write";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { tokyoDateOf } from "@/lib/tokyo-date";
import { isLongWait } from "@/lib/guest-messages/waiting";
import {
  CHANNEL_DOT,
  bookingStateLabel,
  channelName,
  waitingText,
  fill,
  formatDay,
  formatShortRange,
  formatStayParts,
  formatTime,
  languageName,
  lastLineText,
  newIdempotencyKey,
  outboxErrorText,
  searchHitText,
  waitBadge,
  type GmCopy,
  previewFailureText,
  translationFailureText,
} from "@/components/guest-messages/gm-format";
import { consentNoteIds, runAutoTranslate, type TranslationState } from "@/components/guest-messages/translation-model";
import type { InboxSearchMatch } from "@/lib/guest-messages/inbox-search";
import { InsertTools } from "@/components/guest-messages/composer-inserts";
import { AssistFieldLayer, AssistLine, useReplyAssist } from "@/components/guest-messages/ai-assist";
import { blockingSlots, fitFieldHeight, sendFailureView } from "@/components/guest-messages/ai-assist-model";
import type { AssistSimilar } from "@/lib/guest-messages/ai-assist-types";
import { useSession } from "@/components/providers/session-provider";
import { remainingComposerText, useComposerDraft } from "@/components/guest-messages/use-composer-draft";
import { MessageBodyView as MessageBody } from "@/components/guest-messages/message-body-view";
import { messagePlainText, messageTextForTranslation } from "@/lib/guest-messages/message-body";
import { TaskLinkLine } from "@/components/guest-messages/task-create";
import { insertLanguageFor } from "@/lib/guest-messages/guest-info-model";
import type { LinkSurface, ThreadLinkView } from "@/lib/guest-messages/task-link-model";
import { GuestNightNotice, type WorldClockCopy } from "@/components/shared/guest-local-time";
import "@/components/guest-messages/guest-messages.css";
import { PhotoAddButton, ReplyPhotoStrip, SentPhotoGroup } from "@/components/guest-messages/reply-photo-parts";
import { useReplyPhotos, type ReplyPhotoNotice } from "@/components/guest-messages/use-reply-photos";
import {
  canSendWithPhotos,
  dragCarriesFiles,
  isPhotoCandidate,
  groupOutgoingPhotos,
  photosBusy,
  sentPhotoSelection,
  photoBlockReason,
  photoComposerState,
  photoHintKey,
} from "@/components/guest-messages/reply-photos-model";
import { REPLY_PHOTO_LIMITS, channelAcceptsGif, isPhotoSendableChannel, isReplyPhotoMimeForChannel } from "@/lib/guest-messages/reply-photos";
import { useIsTablet } from "@/components/shell/split-list";
import { autoBookingStatus } from "@/lib/guest-messages/auto-model";
import { GmConfirm, errorText, type GmNotify } from "@/components/guest-messages/gm-common";
import { SourceChipsRow, SourceFoot, type EvidenceOpen } from "@/components/guest-messages/ai-state";
import { sourceLineOf } from "@/components/guest-messages/ai-state-model";
import type { MessageProvenance } from "@/lib/ai/provenance-types";

// 예전 경로(`gm-parts`)로 부르는 곳이 많아 그대로 내보낸다 — 정의는 `gm-common`(사진 조각과 서로 부르지 않게).
export { GmConfirm, errorText, type GmNotify };

/** 「건물 · 방」 — 방 라벨에 건물 이름이 이미 있으면 그대로 바꿔 그리고, 없으면 붙인다. */
export function usePlaceLabel() {
  const building = useBuildingName();
  const place = useRoomPlaceLabel();
  return useCallback(
    (propertyName: string | null, roomLabel: string | null): string => {
      const room = roomLabel?.trim() ?? "";
      const prop = propertyName?.trim() ?? "";
      if (room && prop && room.startsWith(prop)) {
        const rest = room.slice(prop.length).trim();
        return rest && rest !== prop
          ? `${building(prop)} · ${rest}`
          : building(prop);
      }
      if (room && prop)
        return room === prop
          ? building(prop)
          : `${building(prop)} · ${place(room)}`;
      if (room) return place(room);
      return prop ? building(prop) : "";
    },
    [building, place],
  );
}

/** 1분마다 다시 그리는 「지금」 — 기다린 시간이 화면에서 늘어나게. */
export function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), intervalMs);
    return () => window.clearInterval(id);
  }, [intervalMs]);
  return now;
}

// ── 목록 줄 ───────────────────────────────────────────────────────────────────

export function ConversationRowBody({
  row,
  copy,
  locale,
  now,
  withDates,
  match = null,
}: {
  row: InboxConversationRow;
  copy: GmCopy;
  locale: string;
  now: Date;
  withDates: boolean;
  /** 검색 결과 줄 — 메시지 내용으로 맞았으면 마지막 줄 대신 맞은 말을, 맨 아래에 맞은 곳을 적는다(47 §5-10). */
  match?: InboxSearchMatch | null;
}) {
  const placeLabel = usePlaceLabel();
  const badge = waitBadge(row, copy, locale, now);
  const unread = liveRowState(row, now) === "awaiting";
  const meta = [
    placeLabel(row.propertyName, row.roomLabel),
    bookingStateLabel(row, copy, now),
    withDates ? formatShortRange(row.checkInDate, row.checkOutDate) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const alert =
    row.outboxAlert === "failed"
      ? copy.outboxFailedShort
      : row.outboxAlert === "uncertain"
        ? copy.outboxUncertainShort
        : row.outboxAlert === "queued"
          ? copy.outboxQueuedShort
          : null;
  return (
    <>
      <span className="gm-row__main">
        <span className="gm-row__top">
          <b className="gm-row__name" data-unread={unread ? "" : undefined}>
            {row.guestName || copy.guestUnknown}
          </b>
          <span className="gm-row__wait" data-tone={badge.tone}>
            {badge.text}
          </span>
        </span>
        <span className="gm-row__line" data-unread={unread ? "" : undefined}>
          {match?.snippet
            ? fill(match.snippet.direction === "guest" ? copy.prefixGuest : copy.prefixReply, { text: match.snippet.text })
            : lastLineText(row, copy, now) || " "}
        </span>
        <span className="gm-row__meta">
          {alert ? (
            <span
              className="gm-row__alert"
              data-tone={row.outboxAlert === "queued" ? "muted" : "urgent"}
            >
              {alert}
            </span>
          ) : null}
          {/* 어느 채널인지 점만으로는 모른다 — 점 + 채널 이름(회색 글자, 칩 · 테두리 없음). */}
          <span className="gm-row__channel">
            <span
              className="gm-dot"
              aria-hidden="true"
              style={{ background: CHANNEL_DOT[row.channel ?? "none"] }}
            />
            {channelName(row.channel, copy)}
          </span>
          {meta ? (
            <>
              <span className="gm-row__sep" aria-hidden="true">
                {" · "}
              </span>
              <span className="gm-row__metatext">{meta}</span>
            </>
          ) : null}
        </span>
        {match ? <span className="gm-row__hit">{searchHitText(match, copy)}</span> : null}
      </span>
    </>
  );
}

// ── 대화 머리 한 줄(채널 · 상태 · 언어 · 기다린 시간) ─────────────────────────

export function ThreadMetaLine({
  row,
  copy,
  locale,
  now,
}: {
  row: InboxConversationRow;
  copy: GmCopy;
  locale: string;
  now: Date;
}) {
  const parts = [
    channelName(row.channel, copy),
    bookingStateLabel(row, copy, now),
    languageName(row.guestLanguage, locale),
  ].filter(Boolean);
  let wait: ReactNode = null;
  const waitMinutes = liveWaitingMinutes(row, now);
  if (liveRowState(row, now) === "awaiting" && waitMinutes > 0) {
    const text = waitingText(waitMinutes, copy);
    wait = isLongWait(waitMinutes) ? <span className="gm-wait-long">{text}</span> : <span>{text}</span>;
  }
  return (
    <span className="gm-metaline">
      <span
        className="gm-dot"
        aria-hidden="true"
        style={{ background: CHANNEL_DOT[row.channel ?? "none"] }}
      />
      {/* 항목 사이 「·」 는 CSS 가 그린다 — 줄이 바뀌어도 줄 앞 · 끝에 「·」 가 남지 않게(guest-messages.css `.gm-sep-list`). */}
      <span className="gm-sep-list">
        {parts.map((part) => (
          <span key={part as string}>{part}</span>
        ))}
        {wait}
      </span>
    </span>
  );
}

// ── 대화 ─────────────────────────────────────────────────────────────────────

const MessageBodyView = memo(MessageBody);

// 전체 대화는 검색과 스크롤 기준점 유지를 위해 남겨 두고 번역·선택이 바뀐 말만 다시 그린다.
const GuestMessageRow = memo(function GuestMessageRow({
  m, copy, locale, cached, state, translateAll, original, picked, consentNote,
  onTogglePick, setShowOriginal, translate,
}: {
  m: InboxMessage;
  copy: GmCopy;
  locale: string;
  cached?: string;
  state?: TranslationState;
  translateAll: boolean;
  original: boolean;
  picked: boolean;
  consentNote: boolean;
  onTogglePick?: (id: string) => void;
  setShowOriginal: Dispatch<SetStateAction<Record<string, boolean>>>;
  translate: (id: string, manual?: boolean) => Promise<GuestMessageErrorKey | null>;
}) {
  const translated =
    cached ?? (state?.status === "ok" ? state.text : null);
  const wantsTranslation =
    translateAll ||
    Boolean(translated) ||
    state?.status === "loading";
  const showingTranslation =
    Boolean(translated) && wantsTranslation && !original;
  // 본문은 조각(글 · 링크 · 사진)으로 그린다 — HTML 을 그대로 보이지 않게(47 §5-8).
  const shownText = showingTranslation ? translated : null;
  const ariaText = onTogglePick && (
    messagePlainText(shownText ?? m.body).text ||
    (m.images.length > 0 ? copy.photoLabel : copy.attachmentOnly));
  const bubbleBody = (interactive: boolean) => (
    <MessageBodyView
      body={m.body}
      textOverride={shownText}
      images={m.images}
      copy={copy}
      interactive={interactive}
      emptyText={copy.attachmentOnly}
    />
  );
  return (
    <div
      className="gm-msg gm-msg--guest"
      data-picked={picked ? "" : undefined}
    >
      {onTogglePick ? (
        // 업무에 붙일 말 고르기 — 고른 말은 옅은 보라 바탕(테두리 · 왼쪽 막대 대신, 시각 규칙).
        <button
          type="button"
          className="gm-bubble gm-bubble--guest gm-bubble--pick"
          aria-pressed={picked}
          aria-label={`${copy.taskSelectAria}: ${ariaText}`}
          onClick={() => {
            haptic("light");
            onTogglePick(m.id);
          }}
        >
          {bubbleBody(false)}
        </button>
      ) : (
        <div className="gm-bubble gm-bubble--guest">{bubbleBody(true)}</div>
      )}
      <span className="gm-msg__foot">
        {picked ? (
          <b className="gm-msg__picked">{copy.taskSelectedTag} ·</b>
        ) : null}
        {formatTime(m.sentAt, locale)}
        {m.attachmentCount > 0
          ? ` · ${fill(copy.attachments, { n: m.attachmentCount })}`
          : ""}
        {state?.status === "loading" ? (
          <> · {copy.translating}</>
        ) : null}
        {state?.status === "error" && (state.errorKey !== "translation_consent" || consentNote) ? (
          <>
            {" "}
            ·{" "}
            {translationFailureText(state.errorKey, copy)}
          </>
        ) : null}
        {translated ? (
          <>
            {" · "}
            {showingTranslation ? `${copy.translatedTag} · ` : null}
            <button
              type="button"
              className="gm-link"
              onClick={() =>
                setShowOriginal((prev) => ({
                  ...prev,
                  [m.id]: showingTranslation,
                }))
              }
            >
              {showingTranslation
                ? copy.viewOriginal
                : copy.viewTranslation}
            </button>
          </>
        ) : state?.status !== "loading" && messageTextForTranslation(m.body) ? (
          <>
            {" · "}
            <button
              type="button"
              className="gm-link"
              onClick={() => {
                setShowOriginal((prev) => ({
                  ...prev,
                  [m.id]: false,
                }));
                void translate(m.id, true);
              }}
            >
              {copy.translateOne}
            </button>
          </>
        ) : null}
      </span>
    </div>
  );
});

export function ThreadMessages({
  thread,
  copy,
  locale,
  canReply,
  translateAll,
  viewLang,
  notify,
  onChanged,
  surface = "mobile",
  selectable = false,
  pickedIds,
  onTogglePick,
  endRef,
  provenance,
  onOpenEvidence,
}: {
  thread: InboxThread;
  copy: GmCopy;
  locale: string;
  canReply: boolean;
  /** 대화 끝 표시 — 따라 내려가기 · 「새 메시지」는 `useThreadFollow` 가 이것으로 스크롤 칸을 찾는다(47 §5-9). */
  endRef: RefObject<HTMLDivElement | null>;
  /** 머리 「번역해서 보기」 — 켜면 손님 말을 모두 번역해 보인다. */
  translateAll: boolean;
  /** 번역해서 볼 언어(한국어 · 일본어 · 영어). 비우면 보는 사람 언어. 손님 말 옆 「번역」도 이 언어로 한다. */
  viewLang?: StaffViewLang | null;
  notify: GmNotify;
  onChanged: () => void;
  /** 업무 링크 줄의 「열기」 주소 — PC 콘솔은 admin, 모바일은 mobile(6단계). */
  surface?: LinkSurface;
  /** 업무에 붙일 손님 말 고르기(6단계) — 켜면 손님 말이 눌러 고르는 단추가 된다. */
  selectable?: boolean;
  pickedIds?: ReadonlySet<string>;
  onTogglePick?: (id: string) => void;
  /** 보낸 메시지 출처 · 근거(묶음 D ①) — 없으면 예전처럼 「자동 안내」 · 작성자 이름만. */
  provenance?: ReadonlyMap<string, MessageProvenance>;
  onOpenEvidence?: (open: EvidenceOpen) => void;
}) {
  const now = useNow();
  const [translations, setTranslations] = useState<
    Record<string, TranslationState>
  >({});
  const [showOriginal, setShowOriginal] = useState<Record<string, boolean>>({});
  const requested = useRef(new Set<string>());
  const lang: string = viewLang ?? locale;
  /** 번역은 (언어, 메시지) 마다 따로 — 언어를 바꾸면 그 언어 번역을 새로 받는다. */
  const tkey = (id: string) => `${lang}:${id}`;

  // 서버가 이미 캐시한 같은 언어 번역은 바로 쓴다(서버는 보는 사람 언어 것만 싣는다).
  const cached = useMemo(() => {
    const out: Record<string, string> = {};
    if (lang !== locale) return out;
    for (const m of thread.messages) {
      if (
        m.direction === "guest" &&
        m.bodyTranslated &&
        m.translatedLang === locale
      )
        out[m.id] = m.bodyTranslated;
    }
    return out;
  }, [thread.messages, locale, lang]);

  // 실패한 줄은 `requested` 에 남긴다 — 자동(「번역해서 보기」)으로는 다시 부르지 않고, 손님 말 옆 「번역」을 눌러야 다시 한다.
  const translate = useCallback(
    async (id: string, manual = false): Promise<GuestMessageErrorKey | null> => {
      const key = `${lang}:${id}`;
      if (requested.current.has(key) && !manual) return null;
      requested.current.add(key);
      setTranslations((prev) => ({ ...prev, [key]: { status: "loading" } }));
      const result = await translateGuestMessage(id, lang);
      setTranslations((prev) => ({
        ...prev,
        [key]: result.ok
          ? { status: "ok", text: result.text }
          : {
              status: "error",
              errorKey: result.errorKey,
              manual,
            },
      }));
      return result.ok ? null : result.errorKey;
    },
    [lang],
  );

  useEffect(() => {
    if (!translateAll) return;
    let cancelled = false;
    const waiting = thread.messages.filter(
      (m) =>
        m.direction === "guest" &&
        !cached[m.id] &&
        messageTextForTranslation(m.body) &&
        !requested.current.has(`${lang}:${m.id}`),
    );
    void runAutoTranslate(
      waiting.map((m) => m.id),
      (id) => translate(id),
      () => cancelled,
    );
    return () => {
      cancelled = true;
    };
  }, [translateAll, thread.messages, cached, translate, lang]);

  const consentNotes = consentNoteIds(
    thread.messages.map((m) => m.id),
    (id) => translations[tkey(id)],
  );

  // 말 · 업무 링크 줄을 시각 순으로 한 줄에(링크는 만든 시각 자리, 6단계).
  const groups = useMemo(() => {
    type Entry = { key: string; at: string; message?: InboxMessage; link?: ThreadLinkView; photos?: InboxMessage[] };
    const entries: Entry[] = thread.messages.map((m) => ({ key: m.id, at: m.sentAt, message: m }));
    for (const link of thread.links ?? []) {
      const index = entries.findIndex((e) => e.at > link.createdAt);
      const entry = { key: `link:${link.id}`, at: link.createdAt, link };
      if (index < 0) entries.push(entry);
      else entries.splice(index, 0, entry);
    }
    // 같은 답장의 사진 줄(한 장씩 따로 나간 줄)은 말풍선 하나로 묶는다(47 §5 「사진 붙이기」).
    const merged: Entry[] = [];
    for (const e of entries) {
      const prev = merged[merged.length - 1];
      if (e.message && prev?.photos) {
        const joined = groupOutgoingPhotos([...prev.photos, e.message]);
        if (joined.length === 1 && joined[0].kind === "photos") {
          prev.photos.push(e.message);
          continue;
        }
      }
      if (e.message && groupOutgoingPhotos([e.message])[0].kind === "photos") {
        merged.push({ ...e, photos: [e.message] });
        continue;
      }
      merged.push(e);
    }
    const out: Array<{ day: string; items: Entry[] }> = [];
    for (const e of merged) {
      const day = tokyoDateOf(e.at) ?? "";
      const last = out[out.length - 1];
      if (last && last.day === day) last.items.push(e);
      else out.push({ day, items: [e] });
    }
    return out;
  }, [thread.messages, thread.links]);

  if (thread.messages.length === 0) {
    return <p className="gm-thread__empty">{copy.noMessages}</p>;
  }

  const channel = channelName(thread.conversation.channel, copy);

  return (
    <div className="gm-thread">
      {groups.map((group) => (
        <div className="gm-day" key={group.day}>
          <span className="gm-day__label">
            {group.day ? formatDay(group.day, locale, now, copy) : null}
          </span>
          {group.items.map((entry) => {
            if (entry.link) {
              return <TaskLinkLine key={entry.key} link={entry.link} copy={copy} locale={locale} surface={surface} />;
            }
            if (entry.photos) {
              return (
                <SentPhotoGroup
                  key={entry.key}
                  conversationId={thread.conversation.id}
                  messages={entry.photos}
                  copy={copy}
                  locale={locale}
                  channel={channel}
                  canReply={canReply}
                  sendEnabled={thread.sendEnabled}
                  notify={notify}
                  onChanged={onChanged}
                />
              );
            }
            const m = entry.message as InboxMessage;
            if (m.direction === "system") {
              return (
                <p className="gm-system" key={m.id}>
                  {m.body}
                </p>
              );
            }
            if (m.direction === "internal") {
              return (
                <InternalNote key={m.id} m={m} copy={copy} locale={locale} />
              );
            }
            if (m.direction === "guest") {
              return (
                <GuestMessageRow
                  key={m.id}
                  m={m}
                  copy={copy}
                  locale={locale}
                  cached={cached[m.id]}
                  state={translations[tkey(m.id)]}
                  translateAll={translateAll}
                  original={Boolean(showOriginal[m.id])}
                  picked={Boolean(pickedIds?.has(m.id))}
                  consentNote={consentNotes.has(m.id)}
                  onTogglePick={selectable ? onTogglePick : undefined}
                  setShowOriginal={setShowOriginal}
                  translate={translate}
                />
              );
            }
            return (
              <HostMessage
                key={m.id}
                conversationId={thread.conversation.id}
                message={m}
                copy={copy}
                locale={locale}
                channel={channel}
                canReply={canReply}
                sendEnabled={thread.sendEnabled}
                notify={notify}
                onChanged={onChanged}
                provenance={provenance?.get(m.id)}
                onOpenEvidence={onOpenEvidence}
              />
            );
          })}
        </div>
      ))}
      <div ref={endRef} />
    </div>
  );
}

const InternalNote = memo(function InternalNote({ m, copy, locale }: {
  m: InboxMessage;
  copy: GmCopy;
  locale: string;
}) {
  return (
    <div className="gm-msg gm-msg--note">
      <div className="gm-bubble gm-bubble--note">
        <MessageBodyView body={m.body} images={m.images} copy={copy} />
      </div>
      <span className="gm-msg__foot">
        <LockGlyph />
        {copy.internalNote}
        {m.authorName ? ` · ${m.authorName}` : ""} ·{" "}
        {formatTime(m.sentAt, locale)}
      </span>
    </div>
  );
});

function LockGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function ClockGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

function AlertGlyph() {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16h.01" />
    </svg>
  );
}

const HostMessage = memo(function HostMessage({
  conversationId,
  message,
  copy,
  locale,
  channel,
  canReply,
  sendEnabled,
  notify,
  onChanged,
  provenance,
  onOpenEvidence,
}: {
  conversationId: string;
  message: InboxMessage;
  copy: GmCopy;
  locale: string;
  channel: string;
  canReply: boolean;
  sendEnabled: boolean;
  notify: GmNotify;
  onChanged: () => void;
  provenance?: MessageProvenance;
  onOpenEvidence?: (open: EvidenceOpen) => void;
}) {
  const [showWritten, setShowWritten] = useState(false);
  const [confirmRetry, setConfirmRetry] = useState(false);
  const [pending, startTransition] = useTransition();
  const outbox = message.outbox;
  const status = outbox?.status ?? "sent";

  const run = (
    work: () => Promise<{ ok: boolean; errorKey?: GuestMessageErrorKey }>,
    okText: string,
  ) => {
    startTransition(async () => {
      const result = await settleWrite(async () => {
        const r = await work();
        return r.ok ? { ok: true as const } : { ok: false as const, errorKey: r.errorKey ?? ("failed" as const) };
      });
      if (result.ok) {
        haptic("success");
        notify(okText);
        onChanged();
      } else {
        haptic("error");
        notify(errorText(result.errorKey ?? "failed", copy), "error");
      }
    });
  };

  const foot = (() => {
    if (status === "sent")
      return (
        <>
          {formatTime(message.sentAt, locale)} · {copy.sentLabel}
          {message.bodyLang && message.bodyTranslated
            ? ` · ${languageName(message.bodyLang, locale) ?? message.bodyLang}`
            : ""}
        </>
      );
    if (status === "sending") return <>{copy.sendingLabel}</>;
    if (status === "queued") {
      return (
        <span className="gm-status">
          <ClockGlyph />
          {copy.queuedLabel} ·{" "}
          {sendEnabled ? copy.queuedHint : copy.queuedHintDisabled}
        </span>
      );
    }
    if (status === "uncertain") {
      return (
        <span className="gm-urgent gm-status">
          <AlertGlyph />
          {fill(copy.uncertainLabel, { channel })}
        </span>
      );
    }
    if (status === "cancelled") return <>{copy.cancelledLabel}</>;
    return (
      <span className="gm-urgent gm-status">
        <AlertGlyph />
        {copy.failedLabel} ·{" "}
        {outboxErrorText(outboxErrorKey(outbox?.errorCode), copy, channel)}
      </span>
    );
  })();

  const sourceLine = sourceLineOf(message, provenance);
  return (
    <div className="gm-msg gm-msg--host" data-status={status}>
      <div className="gm-bubble gm-bubble--host">
        {showWritten && message.bodyTranslated ? (
          message.bodyTranslated
        ) : (
          <MessageBodyView body={message.body} images={message.images} copy={copy} emptyText={copy.attachmentOnly} />
        )}
      </div>
      {/* 항목 사이 「·」 는 CSS(`.gm-sep-list`) — 줄이 바뀌어도 줄 앞에 「·」 가 남지 않게. */}
      <span className="gm-msg__foot gm-sep-list gm-sep-list--end">
        <span>{foot}</span>
        <SourceFoot line={sourceLine} copy={copy.aiState} autoLabel={copy.autoMessageLabel} />
        {message.bodyTranslated ? (
          <span>
            <button
              type="button"
              className="gm-link"
              onClick={() => setShowWritten((v) => !v)}
            >
              {showWritten ? copy.viewTranslation : copy.previewYourText}
            </button>
          </span>
        ) : null}
      </span>
      <SourceChipsRow
        line={sourceLine}
        copy={copy.aiState}
        referenceConflict={provenance?.referenceConflict ?? false}
        onOpenChip={
          onOpenEvidence
            ? (chip) => onOpenEvidence({ chip, sentTexts: [message.body, message.bodyTranslated ?? ""] })
            : undefined
        }
      />
      {canReply &&
      outbox &&
      !outbox.locked &&
      ((status === "failed" && outboxErrorKey(outbox.errorCode) === "rejected") ||
        ((status === "failed" || status === "uncertain") && outbox.retryable)) ? (
        <div className="gm-msg__tools">
          {status === "failed" && outboxErrorKey(outbox.errorCode) === "rejected" ? (
            <span className="gm-hint">{copy.errCancelledHint}</span>
          ) : null}
          {outbox.retryable && (status === "failed" || status === "uncertain") ? (
            <span className="gm-msg__buttons">
              <button
                type="button"
                className="gm-btn gm-btn--sm"
                disabled={pending}
                onClick={() =>
                  status === "uncertain"
                    ? setConfirmRetry(true)
                    : run(() => guestWrites.retry(conversationId, outbox.id), copy.retryToast)
                }
              >
                {copy.retry}
              </button>
            </span>
          ) : null}
        </div>
      ) : null}
      {confirmRetry && outbox ? (
        <GmConfirm
          title={copy.retryUncertainTitle}
          body={copy.retryUncertainBody}
          confirmLabel={copy.retryUncertainConfirm}
          cancelLabel={copy.confirmCancel}
          onCancel={() => setConfirmRetry(false)}
          onConfirm={() => {
            setConfirmRetry(false);
            run(
              () => guestWrites.retry(conversationId, outbox.id, { confirmUncertain: true }),
              copy.retryToast,
            );
          }}
        />
      ) : null}
    </div>
  );
});

// ── 답장 칸 ───────────────────────────────────────────────────────────────────

type Preview =
  | { kind: "none" }
  | { kind: "loading" }
  | { kind: "ready"; text: string; language: string }
  | { kind: "failed"; errorKey: string | undefined };

type ComposerProps = {
  /** 쓰던 글 보관 칸을 조직별로 나눈다(같은 기기를 다른 조직이 쓸 때 섞이지 않게). */
  organizationId: string;
  thread: InboxThread;
  copy: GmCopy;
  /** 답장 칸 위 밤 안내 문구(`dictionary.worldClock`). */
  clockCopy: WorldClockCopy;
  locale: string;
  canReply: boolean;
  variant: "pc" | "phone";
  notify: GmNotify;
  onSent: () => void;
  /** 「문구 관리」 링크(PC, `guest_messages.manage`). */
  canManageReplies?: boolean;
  /** PC 만 — 「건물 정보 고치기」 패널 열기. */
  onEditBuilding?: (canonicalName: string) => void;
  /** 바뀌면 넣기 목록을 다시 읽는다(건물 정보 저장 뒤). */
  insertsRefreshKey?: number;
  /** PC 만 — AI 도우미가 찾은 비슷한 과거 대화(오른쪽 패널에 그린다, 49 §8-5). */
  onAssistSimilar?: (similar: AssistSimilar[]) => void;
  /** 「넘긴 일」 보내고 닫기(51a §9)가 보내기 경로만 바꾼다 — 결과 모양은 메시지함 답장과 같다. */
  sendReply?: ReplySender;
  /** 보내기 버튼 글(기본 「보내기」). */
  sendLabel?: string;
};

export function Composer(props: ComposerProps) {
  const { session } = useSession();
  if (!props.canReply || !session?.user.id || session.organization?.id !== props.organizationId) {
    return <p className="gm-composer__readonly">{props.copy.readOnly}</p>;
  }
  // 같은 탭에서 직원이 바뀌어도 이전 입력과 첨부 상태를 이어받지 않는다.
  const key = [props.organizationId, session.user.id, props.thread.conversation.id].join(":");
  return <StaffComposer key={key} {...props} userId={session.user.id} />;
}

function StaffComposer({
  userId,
  organizationId,
  thread,
  copy,
  clockCopy,
  locale,
  canReply,
  variant,
  notify,
  onSent,
  canManageReplies = false,
  onEditBuilding,
  insertsRefreshKey = 0,
  onAssistSimilar,
  sendReply = guestWrites.sendReply,
  sendLabel,
}: ComposerProps & { userId: string }) {
  const row = thread.conversation;
  // 답장이 막힌 대화(직접 예약 등)도 처음엔 「답장」 자리 — 막힘 안내(이메일 복사 · 내부 메모 쓰기)가 먼저 보인다(시안 States).
  const [mode, setMode] = useState<"reply" | "note">("reply");
  // 메모는 이 작성기에만 남긴다. 자동 초안·복원·번역은 항상 답장만 다룬다.
  const [replyText, setReplyText] = useState("");
  const [noteText, setNoteText] = useState("");
  const text = mode === "note" ? noteText : replyText;
  const [preview, setPreview] = useState<Preview>({ kind: "none" });
  const [translatedDraft, setTranslatedDraft] = useState("");
  const [pending, startTransition] = useTransition();
  const keyRef = useRef<string>(newIdempotencyKey());
  /** 지금 키로 보낸(보내려던) 글. */
  const keyBodyRef = useRef<string | null>(null);
  const [editing, setEditing] = useState(false);
  const editor = useRef<AbortController | null>(null);
  const cancelEditor = useCallback(() => {
    if (!editor.current) return;
    editor.current.abort();
    editor.current = null;
    setEditing(false);
  }, []);
  const inputId = useId();
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const channel = channelName(row.channel, copy);
  // 번역해서 보낼 언어(§9) — 처음엔 번역 안 함(2026-11-22), 직원이 영어 · 일본어 · 한국어로 바꾸거나 끌 수 있다.
  const targets = replyTranslationTargets(locale, row.guestLanguage);
  const guestTarget = defaultReplyTarget(locale, row.guestLanguage);
  const [target, setTarget] = useState<string | null>(initialReplyTarget());
  // 대기 중 원문이나 언어가 바뀐 번역은 미리 보기와 전송에 쓰지 않는다.
  const translationVersion = useRef(0);
  useLayoutEffect(() => {
    translationVersion.current += 1;
  }, [replyText, target, mode]);
  const targetName = target ? languageName(target, locale) : null;

  // 「해결됐어요」 초안(6단계, 시안 R2PhoneThread) — 이어진 업무가 끝났고 그 뒤 답장이 없으면 빈 답장 칸에 띄운다. **보내지 않는다** —
  // 보내기는 언제나 직원이 누른다. 넣는 언어는 넣기 목록과 같은 규칙(번역해서 보낼 때는 직원 언어, `insertLanguageFor`).
  const draft = canReply && !row.replyBlock ? thread.resolvedDraft : null;
  const draftTextFor = (to: string | null) =>
    draft ? draft.texts[insertLanguageFor(row.guestLanguage, to, locale)] : "";
  const [draftText, setDraftText] = useState<string | null>(null);
  const [seenDraft, setSeenDraft] = useState<string | null>(null);
  if (draft && seenDraft !== draft.linkId) {
    setSeenDraft(draft.linkId);
    if (!replyText.trim()) {
      const next = draftTextFor(target);
      setReplyText(next);
      setDraftText(next);
    }
  }
  const draftActive = Boolean(draft && draftText !== null && text.trim() && mode === "reply");

  // AI 답장 도우미(49 §8-5) — 마지막 손님 메시지 기준. 초안은 칸에 넣기만 하고, 보내기는 언제나 직원이 누른다.
  let latestGuestMessageId: string | null = null;
  for (let i = thread.messages.length - 1; i >= 0; i -= 1) {
    if (thread.messages[i].direction === "guest") {
      latestGuestMessageId = thread.messages[i].id;
      break;
    }
  }
  /** AI 가 마지막으로 칸에 넣은 글 — 이것과 다르면 직원이 쓴 글이 있는 것(덮기 전에 묻는다). */
  const aiTextRef = useRef<string | null>(null);
  const assist = useReplyAssist({
    conversationId: row.id,
    latestGuestMessageId,
    enabled: canReply && !row.replyBlock,
    onDraftText: (next) => {
      aiTextRef.current = next;
      setReplyText(next);
      setDraftText(null);
      setPreview({ kind: "none" });
    },
    onSimilar: onAssistSimilar,
  });
  const [askOverwrite, setAskOverwrite] = useState(false);
  // 긴 초안을 스크롤할 때 작성 폼 전체를 다시 그리지 않고 강조 표시만 옮긴다.
  const highlightRef = useRef<HTMLDivElement | null>(null);
  function syncHighlight() {
    if (highlightRef.current && inputRef.current) {
      highlightRef.current.style.transform = `translateY(${-inputRef.current.scrollTop}px)`;
    }
  }
  const [seenFade, setSeenFade] = useState(0);
  const [fading, setFading] = useState(false);
  /** 서버가 보내기를 막은 이유(칸 아래 빨간 줄) — 그 뒤 글을 고치면 사라진다. */
  const [sendError, setSendError] = useState<{ text: string; message: string } | null>(null);
  const sendErrorText = mode === "reply" && sendError && sendError.text === text ? sendError.message : null;
  if (seenFade !== assist.fadeKey) {
    setSeenFade(assist.fadeKey);
    setFading(true);
  }
  const aiDraft = mode === "reply" && assist.state.kind === "draft" ? assist.state : null;
  const aiLoading = mode === "reply" && assist.state.kind === "loading";
  // AI 초안이 든 칸은 글에 맞춰 늘린다 — 최대 줄 수까지, 언제나 줄 단위로 끝나게(폰에서 마지막 줄이 반쯤 잘리던 것).
  const aiSized = Boolean(aiDraft) || aiLoading;
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (editing) return;
    if (!aiSized) {
      el.style.height = "";
      return;
    }
    if (aiLoading) return;
    const css = getComputedStyle(el);
    const lineHeight = parseFloat(css.lineHeight);
    const padding = parseFloat(css.paddingTop) + parseFloat(css.paddingBottom);
    const chrome = padding + parseFloat(css.borderTopWidth) + parseFloat(css.borderBottomWidth);
    el.style.height = "auto";
    el.style.height = `${fitFieldHeight({
      contentHeight: el.scrollHeight - padding,
      lineHeight,
      chrome,
      minLines: variant === "pc" ? 4 : 5,
      maxLines: variant === "pc" ? 10 : 8,
    })}px`;
  }, [aiSized, aiLoading, text, variant, editing]);
  useLayoutEffect(syncHighlight, [aiDraft, text, mode, variant, editing]);
  // 초안 상태와 상관없이 글 기준 — 다시 만들기 실패 · 상태가 바뀌어도 남은 자리 표시는 손님에게 못 나간다.
  const slotsLeft = mode === "reply" ? blockingSlots(text, aiDraft?.placeholders) : [];

  // 쓰던 글은 대화마다 이 탭 세션에 보관한다 — 뒤로 가기 · 다른 대화 · 다시 그리기 · 새로고침 뒤에도 돌아온다.
  // 타이핑 · 정해 둔 문구 · AI 초안 · 번역 언어 바꿈 모두 `text` 하나로 모이므로 여기서 한 번에 다룬다(글만, 사진 제외).
  const { clearDraft, clearReplyDraftIfSame } = useComposerDraft({
    organizationId,
    userId,
    conversationId: row.id,
    text: replyText,
    enabled: canReply,
    // 자동으로 들어온 글(「해결됐어요」 초안 · AI 초안)은 직원이 고치기 전까지 보관하지 않는다.
    isUntouchedAuto: (value) => (draftText !== null && value === draftText) || (aiTextRef.current !== null && value === aiTextRef.current),
    onRestore: (saved) => {
      setReplyText(saved);
      setDraftText(null);
    },
    onSentElsewhere: () => {
      if (mode === "reply") cancelEditor();
      setReplyText("");
      setDraftText(null);
    },
  });

  // 답장 사진(47 §5 「사진 붙이기」) — 내부 메모 · 취소된 예약 · 사진 안 되는 채널이면 숨기고 보내지 않는다(넣어 둔 사진은 그대로).
  const photoNotice = (notice: ReplyPhotoNotice) => {
    if (notice === "discarded") {
      notify(copy.photoDiscarded);
      return;
    }
    haptic("error");
    notify(
      notice === "too_large"
        ? copy.photoTooLarge
        : notice === "unreadable"
          ? copy.photoUnreadable
          : notice === "max"
            ? fill(copy.photoMax, { n: REPLY_PHOTO_LIMITS.maxCount })
            : copy.photoUploadFailed,
      "error",
    );
  };
  const photosApi = useReplyPhotos(row.id, photoNotice, channelAcceptsGif(row.channel), isReplyPhotoMimeForChannel(row.channel, "image/png"));
  const photoChannelOk = isPhotoSendableChannel(row.channel);
  const bookingCancelled = autoBookingStatus(thread.reservation.bookingStatus, row.bookingStatus) === "cancelled";
  const photoBlock = photoBlockReason({ mode, cancelled: bookingCancelled, channelOk: photoChannelOk });
  const photos = photoComposerState(photosApi.items, photoBlock, photosApi.compressing);
  const photoReason =
    !photoChannelOk || row.replyBlock ? null : photoBlock === "note" ? copy.photoNoteBlocked : photoBlock === "cancelled" ? copy.photoCancelled : null;
  // 보내는 중 · 번역 확인 중에는 사진을 더 넣지 않는다 — 그 사이 넣은 사진이 이번 답장에서 빠지거나 지워지지 않게.
  const photoAddLocked = photoBlock !== null || pending || preview.kind !== "none";
  const addPhotos = (files: File[]) => {
    if (photoAddLocked) return;
    void photosApi.addFiles(files);
  };
  // 끌어 놓기(PC · 모바일 태블릿 폭 ≥1000×≥600) — 사진 넣기 단추 · 붙여넣기와 같은 `addPhotos` 로 들어간다(같은 한도 · 형식 · 알림).
  // 막힌 곳(내부 메모 · 취소 · 보내는 중)은 겉그림 없이 받지 않는다. 폰 · 폴드는 끌어 놓기 없음(예전 그대로).
  const isTablet = useIsTablet();
  const dropEnabled = variant === "pc" || isTablet;
  const [dropActive, setDropActive] = useState(false);
  const dragDepth = useRef(0);
  const dropLocked = photoAddLocked || Boolean(row.replyBlock);
  const composerRootRef = useRef<HTMLDivElement | null>(null);
  // 답장 칸을 살짝 빗나가 놓아도 브라우저가 파일을 열어 쓰던 답장이 날아가지 않게, 칸 밖 파일 끌기는 창에서 막는다(글 · 링크 끌기는 그대로).
  useEffect(() => {
    if (!dropEnabled) return;
    const outside = (event: globalThis.DragEvent) =>
      dragCarriesFiles(event.dataTransfer?.types) && !(event.target instanceof Node && composerRootRef.current?.contains(event.target));
    const onOver = (event: globalThis.DragEvent) => {
      if (!outside(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    };
    const onDrop = (event: globalThis.DragEvent) => {
      if (outside(event)) event.preventDefault();
    };
    window.addEventListener("dragover", onOver);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onOver);
      window.removeEventListener("drop", onDrop);
    };
  }, [dropEnabled]);
  const dragHandlers =
    dropEnabled
      ? {
          onDragEnter: (event: DragEvent<HTMLDivElement>) => {
            if (!dragCarriesFiles(event.dataTransfer.types)) return;
            event.preventDefault();
            dragDepth.current += 1;
            if (!dropLocked) setDropActive(true);
          },
          onDragOver: (event: DragEvent<HTMLDivElement>) => {
            if (!dragCarriesFiles(event.dataTransfer.types)) return;
            event.preventDefault(); // 이게 없으면 브라우저가 파일을 열어 버린다.
            event.dataTransfer.dropEffect = dropLocked ? "none" : "copy";
          },
          onDragLeave: (event: DragEvent<HTMLDivElement>) => {
            if (!dragCarriesFiles(event.dataTransfer.types)) return;
            // 안쪽 칸을 넘나들 때 enter · leave 가 짝으로 오므로 깊이로 센다(깜빡임 방지).
            dragDepth.current = Math.max(0, dragDepth.current - 1);
            if (dragDepth.current === 0) setDropActive(false);
          },
          onDrop: (event: DragEvent<HTMLDivElement>) => {
            if (!dragCarriesFiles(event.dataTransfer.types)) return;
            event.preventDefault();
            dragDepth.current = 0;
            setDropActive(false);
            if (dropLocked) return;
            const files = Array.from(event.dataTransfer.files);
            if (files.length > 0) addPhotos(files);
          },
        }
      : {};

  // 대화가 바뀌면 칸을 비운다 — 부르는 쪽이 `key={대화 id}` 로 새로 그린다(효과 안 setState 대신).

  const limit = mode === "note" ? MAX_NOTE_CHARS : MAX_REPLY_CHARS;
  const tooLong = Array.from(text).length > limit;
  // 서버와 같은 기준(코드포인트) — 번역문이 원문보다 길어질 수 있다.
  const draftTooLong =
    Array.from(translatedDraft.trim()).length > MAX_REPLY_CHARS;

  const finishSend = (
    body: string,
    original: string | null,
    bodyLang: string | null = null,
  ) => {
    if (Array.from(body).length > MAX_REPLY_CHARS) {
      haptic("error");
      notify(fill(copy.tooLong, { n: MAX_REPLY_CHARS }), "error");
      return;
    }
    // 줄이는 중 · 올리는 중 · 못 올린 사진이 있으면 어느 단추(번역 확인 창 포함)로도 보내지 않는다.
    if (photosBusy(photos)) return;
    const sent = sentPhotoSelection(photosApi.items, photoBlock);
    const sendPhotos = sent.paths;
    // 같은 글 · 사진을 두 번 누르면 같은 키(서버가 한 줄만), 바뀌었으면 새 키 — 고친 답장이 옛 키로 묻히지 않게.
    const keyBody = `${body}\u0000${sendPhotos.join("\u0000")}`;
    if (keyBodyRef.current !== null && keyBodyRef.current !== keyBody)
      keyRef.current = newIdempotencyKey();
    keyBodyRef.current = keyBody;
    startTransition(async () => {
      const result = await settleWrite(() => sendReply({
        conversationId: row.id,
        body,
        idempotencyKey: keyRef.current,
        original,
        bodyLang: original ? bodyLang : null,
        // 초안에서 온 글이면 서버가 그대로 보냄 / 고쳐 보냄을 기록한다(D6).
        assistDraftId: assist.draftId ?? undefined,
        photos: sendPhotos.length > 0 ? sendPhotos : undefined,
      }));
      if (result.ok) {
        // 성공 햅틱은 서버가 큐에 넣었다고 확인한 뒤에만(16 「햅틱 — 공용 규칙」).
        haptic("success");
        if (composerShowsQueuedToast(result))
          notify(
            result.sendEnabled ? copy.queuedToast : copy.queuedDisabledToast,
          );
        // 보내는 동안 화면을 떠났어도 상태로는 못 비우므로 보낸 원문과 같은 보관 글만 지운다.
        clearDraft();
        setReplyText((current) => remainingComposerText(current, text));
        // 나간 사진만 뺀다 — 막혀서 글만 나갔으면(취소된 예약) 사진은 그대로 남는다.
        photosApi.removeMany(sent.ids);
        setDraftText(null);
        setPreview({ kind: "none" });
        assist.sent();
        aiTextRef.current = null;
        keyRef.current = newIdempotencyKey();
        keyBodyRef.current = null;
        onSent();
      } else {
        haptic("error");
        const view = sendFailureView(result.errorKey);
        // 자리 표시로 막힘 — 번역 확인 창을 닫고 칸 아래에 바로 보인다(창 뒤에 숨은 토스트 대신).
        if (view.closePreview) setPreview({ kind: "none" });
        if (view.inline) setSendError({ text, message: errorText(result.errorKey, copy) });
        else if (!("toastShown" in result && result.toastShown)) notify(errorText(result.errorKey, copy), "error");
      }
    });
  };

  const submit = () => {
    const body = text.trim();
    if (!canSendWithPhotos(text, photos, mode) || tooLong || pending || aiLoading) return;
    if (mode === "reply" && slotsLeft.length > 0) return;
    if (mode === "note") {
      startTransition(async () => {
        const result = await settleWrite(() => guestWrites.addNote({
          conversationId: row.id,
          body,
        }));
        if (result.ok) {
          haptic("success");
          notify(copy.noteSaved);
          clearReplyDraftIfSame(body);
          setNoteText((current) => remainingComposerText(current, text));
          onSent();
        } else {
          haptic("error");
          notify(errorText(result.errorKey, copy), "error");
        }
      });
      return;
    }
    // 사진만 보낼 때는 번역할 글이 없다.
    if (target && body) {
      const version = translationVersion.current;
      setPreview({ kind: "loading" });
      startTransition(async () => {
        const result = await settleWrite(() =>
          previewReplyTranslation({
            conversationId: row.id,
            text: body,
            targetLang: target,
          }),
        );
        if (version !== translationVersion.current) {
          setPreview({ kind: "none" });
          return;
        }
        if (result.ok) {
          setTranslatedDraft(result.text);
          setPreview({
            kind: "ready",
            text: result.text,
            language: result.language,
          });
        } else {
          // 실패 안내를 보이므로 error(16 「햅틱 — 공용 규칙」).
          haptic("error");
          setPreview({
            kind: "failed",
            errorKey: result.errorKey,
          });
        }
      });
      return;
    }
    finishSend(body, null);
  };

  // 「정해 둔 문구」 · 「건물 정보」 넣기 — 커서 자리에 넣고(고른 글이 있으면 바꿈) 커서를 넣은 글 뒤로(§6-3).
  const insertAtCursor = (raw: string) => {
    // textarea.value와 커서 위치는 줄바꿈을 LF로 센다.
    const insert = raw.replace(/\r\n?/g, "\n");
    const el = inputRef.current;
    const start = el ? el.selectionStart : text.length;
    const end = el ? el.selectionEnd : text.length;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const gap = before && !/\s$/.test(before) ? " " : "";
    const next = `${before}${gap}${insert}${after}`;
    const caret = before.length + gap.length + insert.length;
    const previousFocus = document.activeElement;
    setReplyText(next);
    setPreview({ kind: "none" });
    requestAnimationFrame(() => {
      const node = inputRef.current;
      if (!node || node !== el || !node.isConnected || node.readOnly || node.disabled || node.value !== next) return;
      const active = document.activeElement;
      if (active !== node) {
        // 시트를 닫는 사이 다른 입력칸으로 이동했다면 키보드를 다시 열지 않는다.
        if (active !== previousFocus && active !== document.body) return;
        node.focus({ preventScroll: true });
      }
      node.setSelectionRange(caret, caret);
    });
  };
  const insertTools =
    mode === "reply" ? (
      <InsertTools
        conversationId={row.id}
        guestLanguage={row.guestLanguage}
        translateTarget={target}
        locale={locale}
        copy={copy}
        variant={variant}
        canManageReplies={canManageReplies}
        onInsert={insertAtCursor}
        onEditBuilding={onEditBuilding}
        notify={(message) => notify(message)}
        refreshKey={insertsRefreshKey}
      />
    ) : null;

  // 「초안 만들기」 · 「다시 만들기」 — 직원이 쓴 글(AI 글과 다른 글)이 있으면 덮기 전에 묻는다.
  const requestDraft = () => {
    const typed = text.trim() && text !== aiTextRef.current;
    if (typed) {
      setAskOverwrite(true);
      return;
    }
    assist.makeDraft();
  };
  const clearAiDraft = () => {
    haptic("light");
    setReplyText("");
    aiTextRef.current = null;
    assist.discard();
  };
  const assistLine =
    mode === "reply" && !row.replyBlock ? (
      <AssistLine
        assist={assist}
        copy={copy}
        locale={locale}
        variant={variant}
        text={text}
        guestLanguage={row.guestLanguage}
        translateTarget={target}
        onInsert={insertAtCursor}
        onDraftRequest={requestDraft}
        onClear={clearAiDraft}
        notify={(message) => notify(message)}
      />
    ) : null;
  const sendBlocked = mode === "reply" && (slotsLeft.length > 0 || aiLoading);

  const blocked = mode === "reply" ? row.replyBlock : null;
  const label =
    mode === "note"
      ? copy.noteLabel
      : draftActive && draft
        ? fill(copy.resolvedDraftLabel, { kind: copy.taskKind[draft.targetType] })
        : targetName
        ? fill(copy.replyLabelTranslate, { lang: targetName })
        : copy.replyLabel;
  const hint =
    mode === "note"
      ? copy.noteHint
      : slotsLeft.length > 0
        ? fill(copy.assist.slotHint, { text: slotsLeft[0] })
      : draftActive
        ? `${copy.resolvedNote} · ${targetName ? fill(copy.channelHintTranslated, { lang: targetName, channel }) : fill(copy.channelHint, { channel })}`
        : targetName
        ? fill(copy.channelHintTranslated, { lang: targetName, channel })
        : fill(copy.channelHint, { channel });
  const photoHint = photoHintKey(photos);
  const hintWithPhotos =
    photoHint === "wait"
      ? copy.photoWaitUpload
      : photoHint === "gif_choice"
        ? copy.photoGifTooLarge
        : photoHint === "still"
          ? `${hint} · ${copy.photoGifStill}`
          : photoHint === "max"
        ? `${hint} · ${fill(copy.photoMax, { n: REPLY_PHOTO_LIMITS.maxCount })}`
        : photoHint === "separate"
          ? `${hint} · ${copy.photoSeparateHint}`
          : hint;
  const sendDisabled =
    pending || !canSendWithPhotos(text, photos, mode) || tooLong || sendBlocked || (mode === "reply" && Boolean(row.replyBlock));
  const updateText = (next: string) => {
    if (mode === "note") return setNoteText(next);
    setReplyText(next);
    if (aiDraft && !next.trim()) {
      aiTextRef.current = null;
      assist.discard();
    }
  };

  const available = useSyncExternalStore(observeNativeReply, supportsNativeReply, () => false);
  const [webOnly, setWebOnly] = useState(false);
  const sendButton = useRef<HTMLButtonElement>(null);
  const eligible = available && variant === "phone" && !blocked && !aiLoading && !slotsLeft.length &&
    !pending && preview.kind === "none" && !photosApi.items.length && !photosApi.compressing;
  const native = eligible && !webOnly;
  // StaffComposer is keyed by organization, user and conversation. Also invalidate
  // outstanding callbacks on permission, recipient, language or editing-mode changes.
  useLayoutEffect(() => {
    window.addEventListener("pagehide", cancelEditor);
    window.addEventListener("popstate", cancelEditor);
    return () => {
      window.removeEventListener("pagehide", cancelEditor);
      window.removeEventListener("popstate", cancelEditor);
      cancelEditor();
    };
  }, [native, mode, target, row.channel, cancelEditor]);

  // Collapsing the sticky web footer can clamp scrollTop. Restore the same
  // conversation before paint, following new messages only if already at the end.
  const readingPosition = useRef<{ scroll: HTMLElement; top: number; follow: boolean } | null>(null);
  useLayoutEffect(() => {
    if (editing || !readingPosition.current) return;
    const { scroll, top, follow } = readingPosition.current;
    readingPosition.current = null;
    if (scroll.contains(composerRootRef.current)) {
      scroll.scrollTop = follow ? scroll.scrollHeight : top;
    }
  }, [editing]);

  const openEditor = async () => {
    if (!native || editor.current) return;
    const controller = new AbortController();
    editor.current = controller;
    const path = location.pathname;
    const current = () => !controller.signal.aborted && editor.current === controller && location.pathname === path;
    const scroll = composerRootRef.current?.closest<HTMLElement>("[data-shell-scroll]");
    if (scroll) {
      const top = scroll.scrollTop;
      readingPosition.current = { scroll, top, follow: scroll.scrollHeight - scroll.clientHeight - top <= 2 };
    }
    setEditing(true);
    try {
      const result = await editNativeReply({
        id: newIdempotencyKey(), text, label,
        placeholder: mode === "note" ? copy.notePlaceholder : copy.replyPlaceholder,
        sendLabel: mode === "note" ? copy.saveNote : target ? copy.previewTitle : (sendLabel ?? copy.send),
        doneLabel: copy.confirmCancel, canSend: eligible, maxLength: limit,
      }, controller.signal, next => { if (current()) updateText(next); });
      if (!result || !current()) return;
      // Send through the existing button after React has committed the final IME text.
      // This keeps slot checks, translation previews and idempotency in one place.
      flushSync(() => {
        updateText(result.text);
        setEditing(false);
      });
      if (current() && result.send && result.text.trim() && inputRef.current?.value === result.text) {
        sendButton.current?.click();
      }
    } catch {
      if (current()) {
        flushSync(() => { setWebOnly(true); setEditing(false); });
        inputRef.current?.focus({ preventScroll: true });
      }
    } finally {
      if (editor.current === controller) editor.current = null;
      if (!editor.current) setEditing(false);
    }
  };

  const photoButton = (v: "pc" | "phone") =>
    photoChannelOk && !row.replyBlock ? (
      <PhotoAddButton variant={v} copy={copy} disabled={photoAddLocked || !photos.canAdd} onFiles={addPhotos} />
    ) : null;
  const photoStrip = photos.visible ? (
    <ReplyPhotoStrip
      items={photosApi.items}
      variant={variant}
      copy={copy}
      canAdd={photos.canAdd}
      addDisabled={photoAddLocked}
      max={photosApi.max}
      onAdd={addPhotos}
      onRemove={photosApi.remove}
      onRetry={photosApi.retry}
      onConvert={(id) => void photosApi.convertGif(id)}
    />
  ) : null;
  // 번역 언어 고르기 — 칩 대신 드롭다운 하나(시각 규칙). 폰은 짧은 이름, PC 는 손님 언어에 「손님 언어」 꼬리표.
  const onTargetChange = (value: string) => {
    const next = value || null;
    // 이미 고른 항목을 다시 눌러도 미리 보기 · 햅틱을 건드리지 않는다.
    if (next === target) return;
    haptic("light");
    setTarget(next);
    setPreview({ kind: "none" });
    // 손대지 않은 초안은 넣는 언어가 바뀌면 그 언어 글로 바꾼다(번역해서 보낼 때 두 번 번역되지 않게).
    if (draft && draftText !== null && text === draftText) {
      const swapped = draftTextFor(next);
      setReplyText(swapped);
      setDraftText(swapped);
    }
  };
  const targetLabel = (code: string) => {
    const name = languageName(code, locale) ?? code;
    return code === guestTarget && variant === "pc"
      ? fill(copy.translateToggleGuest, { lang: name })
      : fill(copy.translateToggle, { lang: name });
  };
  // PC 는 공용 관리자 드롭다운(시스템 팝업이 콘솔과 안 맞음), 폰은 OS 선택기를 그대로 쓴다. 작성기가 화면 아래라 위로 연다.
  const targetSelect =
    mode === "reply" && targets.length > 0 ? (
      variant === "pc" ? (
        <AdmDropdown
          size="sm"
          placement="up"
          ariaLabel={copy.translateTargetLabel}
          value={target ?? ""}
          onChange={onTargetChange}
          options={[
            { value: "", label: copy.translateNone },
            ...targets.map((code) => ({ value: code, label: targetLabel(code) })),
          ]}
        />
      ) : (
        <select
          className="gm-select gm-select--target"
          aria-label={copy.translateTargetLabel}
          value={target ?? ""}
          onChange={(event) => onTargetChange(event.target.value)}
        >
          <option value="">{copy.translateNone}</option>
          {targets.map((code) => (
            <option key={code} value={code}>
              {targetLabel(code)}
            </option>
          ))}
        </select>
      )
    ) : null;

  return (
    <div ref={composerRootRef} data-native-editing={editing ? "" : undefined} className={`gm-composer gm-composer--${variant}`} data-mode={mode} data-drop={dropActive ? "" : undefined} data-dropzone={dropEnabled ? "" : undefined} {...dragHandlers}>
      {dropActive ? (
        <div className="gm-drop" aria-hidden="true">
          <span className="gm-drop__text">{copy.photoDropHere}</span>
        </div>
      ) : null}
      {blocked ? (
        <BlockedNotice
          block={blocked}
          copy={copy}
          email={thread.reservation.guestEmail}
          notify={notify}
          onWriteNote={() => setMode("note")}
        />
      ) : null}
      {/* 손님 쪽이 밤이면 조용한 안내 한 줄 — 보내기는 그대로(내부 메모 쓸 때는 안 보인다). */}
      {!blocked && mode === "reply" ? (
        <GuestNightNotice className="gm-composer__night" copy={clockCopy} country={thread.reservation.guestCountry} />
      ) : null}

      {preview.kind === "ready" || preview.kind === "failed" ? (
        <div className="gm-preview" role="group" aria-label={copy.previewTitle}>
          {preview.kind === "ready" ? (
            <>
              <b className="gm-preview__title">
                {copy.previewTitle} ·{" "}
                {languageName(preview.language, locale) ?? preview.language}
              </b>
              <span className="gm-hint">{copy.previewHint}</span>
              <textarea
                className="gm-input"
                aria-label={copy.previewTitle}
                value={translatedDraft}
                readOnly={pending}
                onChange={(event) => setTranslatedDraft(event.target.value)}
                rows={variant === "pc" ? 3 : 4}
              />
              {draftTooLong ? (
                <span className="gm-hint gm-urgent">
                  {fill(copy.tooLong, { n: MAX_REPLY_CHARS })}
                </span>
              ) : null}
              <span className="gm-hint">
                {copy.previewYourText}: {text.trim()}
              </span>
              <div className="gm-actions">
                <button
                  type="button"
                  className="gm-btn"
                  disabled={pending}
                  onClick={() => setPreview({ kind: "none" })}
                >
                  {copy.backToEdit}
                </button>
                <button
                  type="button"
                  className="gm-btn"
                  disabled={pending || !canSendWithPhotos(text, photos, mode)}
                  onClick={() => finishSend(text.trim(), null)}
                >
                  {copy.sendOriginalInstead}
                </button>
                <button
                  type="button"
                  className="gm-btn gm-btn--primary"
                  disabled={pending || !translatedDraft.trim() || draftTooLong || photosBusy(photos)}
                  onClick={() =>
                    finishSend(
                      translatedDraft.trim(),
                      text.trim(),
                      preview.kind === "ready" ? preview.language : null,
                    )
                  }
                >
                  {pending ? copy.sending : copy.sendTranslated}
                </button>
              </div>
            </>
          ) : (
            <>
              <b className="gm-preview__title">
                {previewFailureText(preview.errorKey, copy, MAX_REPLY_CHARS)}
              </b>
              <div className="gm-actions">
                <button
                  type="button"
                  className="gm-btn"
                  disabled={pending}
                  onClick={() => setPreview({ kind: "none" })}
                >
                  {copy.backToEdit}
                </button>
                <button
                  type="button"
                  className="gm-btn gm-btn--primary"
                  disabled={pending || !canSendWithPhotos(text, photos, mode)}
                  onClick={() => finishSend(text.trim(), null)}
                >
                  {pending ? copy.sending : copy.sendOriginalInstead}
                </button>
              </div>
            </>
          )}
        </div>
      ) : blocked ? null : (
        // 막힌 대화는 위 안내(이메일 복사 · 내부 메모 쓰기)만 — 쓸 수 없는 답장 칸을 같이 그리지 않는다.
        <>
          {assistLine}
          {variant === "phone" ? (
            <div className="gm-tools" data-swipe-back="off">
              {photoButton("phone")}
              {insertTools}
              {!row.replyBlock || mode === "note" ? (
                <button
                  type="button"
                  className="gm-chipbtn"
                  disabled={pending}
                  aria-pressed={mode === "note"}
                  onClick={() => {
                    haptic("light");
                    setMode((m) => (m === "note" ? "reply" : "note"));
                  }}
                >
                  <LockGlyph />
                  {copy.noteToggleShort}
                </button>
              ) : null}
            </div>
          ) : null}
          {variant === "phone" && photoReason ? <span className="gm-hint gm-att-reason">{photoReason}</span> : null}
          {photoStrip}
          <div className="gm-composer__row">
            <label
              className={fading && aiDraft ? "gm-field ax-fade" : "gm-field"}
              htmlFor={inputId}
              inert={native}
              data-mode={mode}
              data-draft={draftActive || aiDraft ? "" : undefined}
              data-ai={aiDraft || aiLoading ? "" : undefined}
              onAnimationEnd={() => setFading(false)}
            >
              <span className="gm-field__label">{label}</span>
              {mode === "reply" ? <AssistFieldLayer state={assist.state} text={text} highlightRef={highlightRef} /> : null}
              <textarea
                ref={inputRef}
                id={inputId}
                className="gm-field__input"
                value={text}
                placeholder={
                  mode === "note" ? copy.notePlaceholder : copy.replyPlaceholder
                }
                onChange={(event) => updateText(event.target.value)}
                onScroll={syncHighlight}
                onPaste={(event) => {
                  // 사진 붙이기(⌘V · Ctrl+V · 모바일 길게 눌러 붙여넣기 — 2026-12-02 모바일도). 글이 함께 있으면 글은 그대로 들어간다.
                  const files = Array.from(event.clipboardData.files).filter(isPhotoCandidate);
                  if (files.length === 0 || photoAddLocked) return;
                  if (!event.clipboardData.getData("text/plain")) event.preventDefault();
                  addPhotos(files);
                }}
                readOnly={aiLoading || native}
                aria-busy={aiLoading || undefined}
                onKeyDown={(event) => {
                  const action = replyKeyAction(
                    {
                      key: event.key,
                      shiftKey: event.shiftKey,
                      metaKey: event.metaKey,
                      ctrlKey: event.ctrlKey,
                      altKey: event.altKey,
                      isComposing: event.nativeEvent.isComposing,
                      keyCode: event.keyCode,
                    },
                    variant,
                  );
                  if (action === "send") {
                    event.preventDefault();
                    submit();
                  }
                }}
                rows={variant === "pc" ? 3 : 2}
                disabled={mode === "reply" && Boolean(row.replyBlock)}
              />
            </label>
            {native ? (
              <button
                type="button"
                className="gm-native-edit"
                aria-label={text ? `${label}, ${text}` : label}
                onClick={openEditor}
              />
            ) : null}
            {variant === "phone" ? (
              <button
                type="button"
                ref={sendButton}
                className="gm-send-round"
                aria-label={
                  mode === "note"
                    ? copy.saveNote
                    : (sendLabel ?? fill(copy.sendTo, { channel }))
                }
                disabled={sendDisabled}
                onClick={submit}
              >
                <svg
                  width="20"
                  height="20"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M12 19V5M5 12l7-7 7 7" />
                </svg>
              </button>
            ) : null}
          </div>
          {tooLong ? (
            <span className="gm-hint gm-urgent">
              {fill(copy.tooLong, { n: limit })}
            </span>
          ) : null}
          {sendErrorText && !tooLong ? (
            <span className="gm-hint gm-urgent" role="alert">
              {sendErrorText}
            </span>
          ) : null}
          {photos.failed ? (
            <span className="gm-hint gm-urgent" role="alert">
              {copy.photoUploadFailed}
            </span>
          ) : null}
          {variant === "pc" && photoReason ? <span className="gm-hint gm-att-reason">{photoReason}</span> : null}
          {variant === "pc" ? (
            <div className="gm-composer__bar">
              {photoButton("pc")}
              {insertTools}
              {!row.replyBlock || mode === "note" ? (
                <button
                  type="button"
                  className="gm-btn"
                  disabled={pending}
                  aria-pressed={mode === "note"}
                  onClick={() =>
                    setMode((m) => (m === "note" ? "reply" : "note"))
                  }
                >
                  {mode === "note" ? copy.replyLabel : copy.noteToggle}
                </button>
              ) : null}
              {targetSelect}
              <span className="gm-hint gm-composer__hint">{hintWithPhotos}</span>
              <button
                type="button"
                className="gm-btn gm-btn--primary gm-btn--lg"
                disabled={sendDisabled}
                onClick={submit}
              >
                {pending || preview.kind === "loading"
                  ? copy.sending
                  : mode === "note"
                    ? copy.saveNote
                    : (sendLabel ?? copy.send)}
              </button>
            </div>
          ) : (
            // 폰 · 폴드 · 태블릿: 번역 언어는 도구 줄이 아니라 입력 칸 아래 자기 줄에(가로로 넘기지 않게) — 안내 글과 같은 줄, 좁으면 안내가 아래로.
            <div className="gm-composer__langline">
              {targetSelect}
              {eligible ? (
                <button type="button" className="gm-chipbtn" onClick={() => setWebOnly(value => !value)}>
                  {webOnly ? copy.useNativeEditor : copy.useWebEditor}
                </button>
              ) : null}
              <span className="gm-hint gm-composer__hint">
                {preview.kind === "loading" ? copy.translating : hintWithPhotos}
              </span>
            </div>
          )}
        </>
      )}
      {askOverwrite ? (
        <GmConfirm
          title={copy.assist.overwriteTitle}
          body={copy.assist.overwriteBody}
          confirmLabel={copy.assist.overwriteYes}
          cancelLabel={copy.assist.overwriteNo}
          onCancel={() => setAskOverwrite(false)}
          onConfirm={() => {
            setAskOverwrite(false);
            assist.makeDraft();
          }}
        />
      ) : null}
    </div>
  );
}

function BlockedNotice({
  block,
  copy,
  email,
  notify,
  onWriteNote,
}: {
  block: "direct_booking" | "unknown_channel";
  copy: GmCopy;
  email: string | null;
  notify: GmNotify;
  onWriteNote: () => void;
}) {
  return (
    <div className="gm-blocked" role="note">
      <span className="gm-blocked__text">
        <AlertGlyph />
        {block === "direct_booking" ? copy.directBlocked : copy.unknownBlocked}
      </span>
      <span className="gm-blocked__row">
        {block === "direct_booking" ? (
          <span className="gm-blocked__email">{email ?? copy.noEmail}</span>
        ) : null}
        {block === "direct_booking" && email ? (
          <button
            type="button"
            className="gm-btn gm-btn--sm"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(email);
                haptic("light");
                notify(copy.emailCopied);
              } catch {
                notify(copy.actionFailed, "error");
              }
            }}
          >
            {copy.copyEmail}
          </button>
        ) : null}
        <button
          type="button"
          className="gm-btn gm-btn--sm"
          onClick={onWriteNote}
        >
          {copy.writeNote}
        </button>
      </span>
    </div>
  );
}

// ── 예약 정보 줄 ──────────────────────────────────────────────────────────────

export function calendarHref(
  reservation: InboxReservationSummary,
  surface: "admin" | "mobile",
): string | null {
  if (surface === "mobile") {
    return reservation.reservationId
      ? `/mobile/calendar?reservationId=${encodeURIComponent(reservation.reservationId)}`
      : null;
  }
  if (!reservation.checkInDate) return null;
  const params = new URLSearchParams({
    month: reservation.checkInDate.slice(0, 7),
  });
  if (reservation.propertyName)
    params.set("property", reservation.propertyName);
  return `/admin/calendar?${params.toString()}`;
}

export function ReservationRows({
  reservation,
  copy,
  locale,
  surface,
}: {
  reservation: InboxReservationSummary;
  copy: GmCopy;
  locale: string;
  surface: "admin" | "mobile";
}) {
  const range = formatStayParts(
    reservation.checkInDate,
    reservation.checkOutDate,
    locale,
  );
  const nights =
    reservation.nights === null
      ? null
      : reservation.nights === 1
        ? copy.nightOne
        : fill(copy.nights, { n: reservation.nights });
  const guests =
    reservation.adults !== null
      ? [
          fill(copy.adults, { n: reservation.adults }),
          reservation.children
            ? fill(copy.children, { n: reservation.children })
            : null,
        ]
          .filter(Boolean)
          .join(" · ")
      : reservation.totalGuests !== null
        ? fill(copy.guestsTotal, { n: reservation.totalGuests })
        : null;
  const lang = languageName(reservation.guestLanguage, locale);
  const href = calendarHref(reservation, surface);
  return (
    <dl className="gm-resv">
      <div className="gm-resv__row">
        <dt>{copy.dates}</dt>
        <dd>
          {range ? (
            <>
              {/* 날짜 하나 · 「N박」은 끊기지 않게 묶는다 — 줄은 두 날짜 사이에서만 바뀐다. */}
              <span className="gm-nw">{range.from} –</span>{" "}
              <span className="gm-nw">{range.to}</span>
              {nights ? (
                <span className="gm-resv__sub gm-nw">{nights}</span>
              ) : null}
            </>
          ) : (
            copy.unknownValue
          )}
        </dd>
      </div>
      <div className="gm-resv__row">
        <dt>{copy.guests}</dt>
        <dd>{guests ?? copy.unknownValue}</dd>
      </div>
      <div className="gm-resv__row">
        <dt>{copy.channel}</dt>
        <dd>
          {[channelName(reservation.channel, copy), lang]
            .filter(Boolean)
            .join(" · ")}
        </dd>
      </div>
      <div className="gm-resv__row">
        <dt>{copy.bookingNumber}</dt>
        <dd className="gm-resv__num">
          <span>
            {reservation.channelReference ?? reservation.bookingNumber}
            {reservation.channelReference ? (
              <span className="gm-resv__sub">
                {fill(copy.beds24Number, { n: reservation.bookingNumber })}
              </span>
            ) : null}
          </span>
          {href ? (
            <Link className="gm-link" href={href}>
              {copy.openCalendar}
            </Link>
          ) : null}
        </dd>
      </div>
    </dl>
  );
}

// ── 빈 · 오류 상태 ────────────────────────────────────────────────────────────

export function InboxEmpty({ filter, copy }: { filter: string; copy: GmCopy }) {
  const awaiting = filter === "awaiting";
  return (
    <div className="gm-empty">
      <svg
        width="28"
        height="28"
        viewBox="0 0 24 24"
        fill="none"
        stroke="#7A52E6"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
        {awaiting ? <path d="m9 12 2 2 4-4" /> : null}
      </svg>
      <b>{awaiting ? copy.emptyAwaitingTitle : copy.emptyOtherTitle}</b>
      <span>{awaiting ? copy.emptyAwaitingBody : copy.emptyOtherBody}</span>
    </div>
  );
}

export function InboxError({
  copy,
  onRetry,
}: {
  copy: GmCopy;
  onRetry?: () => void;
}) {
  return (
    <div className="gm-empty" role="alert">
      <b>{copy.loadFailed}</b>
      <span>{copy.loadFailedBody}</span>
      {onRetry ? (
        <button type="button" className="gm-btn" onClick={onRetry}>
          {copy.retryLoad}
        </button>
      ) : null}
    </div>
  );
}

// ── 목록 끝 · 지난 대화 더 불러오기(무한 스크롤, 2026-11-26) ─────────────────

/** 가장 가까운 세로 스크롤 칸(PC `.gm-scroll` · 태블릿 목록 칸). 없으면 null = 화면(폰은 창이 스크롤). */
function scrollParentOf(node: HTMLElement): HTMLElement | null {
  let parent = node.parentElement;
  while (parent) {
    const overflowY = getComputedStyle(parent).overflowY;
    if ((overflowY === "auto" || overflowY === "scroll") && parent.scrollHeight > parent.clientHeight) return parent;
    parent = parent.parentElement;
  }
  return null;
}

/**
 * 목록 맨 아래 — 처리 끝 대화가 더 있으면 보이기 직전에(`rootMargin`) 다음 묶음을 부른다. 47 §5
 * 관찰 기준은 목록이 실제로 스크롤되는 칸(창이 아니라). 화면 읽기 · 키보드용으로 「더 보기」 단추를 같이 둔다.
 * 실패하면 다시 해 보기 단추. 다 받았으면 조용한 끝 줄(처리 끝이 하나라도 있을 때만). 상태 탭이 처리 끝을 빼면 아무것도 없다.
 */
export function InboxMore({
  showsDone,
  hasDone,
  hasMore,
  cursor,
  round,
  state,
  onMore,
  copy,
}: {
  showsDone: boolean;
  hasDone: boolean;
  hasMore: boolean;
  cursor: string | null;
  /** 요청이 끝난 횟수 — 바뀌면 다시 관찰(끝 줄이 아직 보이면 다음 묶음). */
  round: number;
  state: "idle" | "loading" | "error";
  onMore: () => void;
  copy: GmCopy;
}) {
  const sentinel = useRef<HTMLDivElement>(null);
  const onMoreRef = useRef(onMore);
  useEffect(() => {
    onMoreRef.current = onMore;
  });
  const watching = showsDone && hasMore && state === "idle";
  // 커서 · 요청 회차가 바뀔 때마다 다시 관찰 — 붙인 뒤에도 끝 줄이 아직 보이면 바로 다음 묶음.
  useEffect(() => {
    const node = sentinel.current;
    if (!watching || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) onMoreRef.current();
      },
      { root: scrollParentOf(node), rootMargin: "0px 0px 600px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [watching, cursor, round]);

  if (!showsDone) return null;
  if (!hasMore) {
    return hasDone ? (
      <div className="gm-more" data-end="">
        {copy.listEnd}
      </div>
    ) : null;
  }
  return (
    <div className="gm-more" ref={sentinel}>
      <span className="sr-only" aria-live="polite">
        {state === "loading" ? copy.listLoadingMore : state === "error" ? copy.listMoreFailed : ""}
      </span>
      {state === "loading" ? (
        <span className="gm-more__loading" aria-hidden="true">
          <span className="gm-more__dot" />
          {copy.listLoadingMore}
        </span>
      ) : state === "error" ? (
        <>
          <span className="gm-more__fail" aria-hidden="true">
            {copy.listMoreFailed}
          </span>
          <button type="button" className="gm-more__btn" onClick={() => onMore()}>
            {copy.retryLoad}
          </button>
        </>
      ) : (
        <button type="button" className="gm-more__btn" onClick={() => onMore()}>
          {copy.listLoadMore}
        </button>
      )}
    </div>
  );
}
