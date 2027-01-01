"use client";

// 대화 한 건 — 메시지 · 흘러오는 답 · 근거 칩 · 막힘 문구 · 입력 칸.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { Yura } from "@/components/ai/yura";
import type { YuraMessage } from "@/lib/ai-yura/chat/chat-model";
import { YURA_CHAT_LIMITS } from "@/lib/ai-yura/chat/chat-model";
import type { YuraChatBlockReason, YuraChatDictionary } from "@/lib/yura-chat-i18n";
import {
  yuraBlockLocksComposer,
  yuraEvidenceHref,
  yuraEvidenceKind,
  yuraToolName,
  YURA_STREAM_IDLE,
  type YuraChatSurface,
} from "@/components/ai/yura-chat/yura-chat-model";
import { useYuraChatSession, yuraChatStore } from "@/components/ai/yura-chat/yura-chat-store";
import type { YuraCards } from "@/components/ai/yura-chat/use-yura-cards";
import { findYuraCardTitle, showYuraCardTitle, YuraActionCard, YuraWaitBar, type YuraCardHandlers } from "@/components/ai/yura-chat/yura-card";
import { groupYuraCards, waitingYuraCard, type YuraHeldCard } from "@/components/ai/yura-chat/yura-card-model";
import { yuraCardText } from "@/components/ai/yura-chat/yura-card-text";
import { useBuildingName } from "@/components/shared/building-names";
import type { Locale } from "@/lib/i18n";
import { YcIcon } from "@/components/ai/yura-chat/yura-chat-bits";

export type YuraThreadState = {
  status: "ready" | "loading" | "error";
  messages: YuraMessage[];
  hasMore: boolean;
  loadingOlder: boolean;
};

/** 카드를 그리는 데 필요한 것 — 카드가 없는 메시지에는 주지 않는다(시계가 바뀌어도 다시 그리지 않게). */
type MessageCards = { list: readonly YuraHeldCard[]; locale: Locale; now: number; on: YuraCardHandlers; timeZone: string };

const Message = memo(function Message({
  message,
  cards,
  surface,
  ungrounded,
  t,
  onNavigate,
}: {
  message: YuraMessage;
  cards: MessageCards | undefined;
  surface: YuraChatSurface;
  ungrounded: boolean;
  t: YuraChatDictionary;
  onNavigate: () => void;
}) {
  if (message.role === "user") {
    return (
      <li className="yc-msg yc-msg--user">
        <span className="sr-only">{t.you}</span>
        <p className="yc-bubble">{message.content}</p>
      </li>
    );
  }
  return (
    <li className="yc-msg yc-msg--yura">
      <span className="sr-only">{t.yura}</span>
      <p className="yc-answer">{message.content}</p>
      {ungrounded ? <p className="yc-ungrounded">{t.ungrounded}</p> : null}
      {message.evidence.length > 0 ? (
        <ul className="yc-evidence" aria-label={t.evidenceLabel}>
          {message.evidence.map((item, index) => {
            const kind = t.evidence[yuraEvidenceKind(item.kind)];
            const href = yuraEvidenceHref(surface, item);
            const body = (
              <>
                <span className="yc-chip__kind">{kind}</span>
                {item.label ? <span className="yc-chip__label">{item.label}</span> : null}
              </>
            );
            return (
              <li key={`${item.kind}:${item.id ?? item.href ?? ""}:${index}`}>
                {href ? (
                  <Link href={href} className="yc-chip" onClick={onNavigate}>
                    {body}
                    <YcIcon.link />
                  </Link>
                ) : (
                  <span className="yc-chip" data-static="">
                    {body}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {cards?.list.map((held) => (
        <YuraActionCard key={held.view.id} held={held} now={cards.now} locale={cards.locale} timeZone={cards.timeZone} surface={surface} on={cards.on} />
      ))}
    </li>
  );
});

export function YuraThread({
  surface,
  autoFocus,
  t,
  locale,
  timeZone,
  thread,
  cards,
  cardOn,
  ungrounded,
  block,
  blockAction,
  announce,
  intro,
  onSend,
  onStop,
  onOlder,
  onRetryLoad,
  onNavigate,
}: {
  surface: YuraChatSurface;
  /** 붙을 때 입력 칸에 초점을 줄까. */
  autoFocus: boolean;
  t: YuraChatDictionary;
  locale: Locale;
  timeZone: string;
  thread: YuraThreadState;
  cards: Pick<YuraCards, "now" | "state">;
  /** 늘 같은 참조여야 한다(카드마다 다시 그리지 않게). */
  cardOn: YuraCardHandlers;
  ungrounded: ReadonlySet<string>;
  block: YuraChatBlockReason | null;
  /** 막힘 문구 옆의 갈 곳(AI 설정 등) — 없으면 null. */
  blockAction: ReactNode;
  /** 답이 끝났을 때 화면 낭독기에 한 번 알릴 말(흐르는 글자는 읽지 않는다). */
  announce: string;
  /** 메시지가 없을 때의 첫 화면. */
  intro: (ask: (question: string) => void) => ReactNode;
  /** 보낸다. 결과는 저장소가 부모에 알린다 — 실패하면 질문이 입력 칸으로 돌아온다. */
  onSend: (question: string) => void;
  onStop: () => void;
  onOlder: () => void;
  onRetryLoad: () => void;
  onNavigate: () => void;
}) {
  // 쓰던 글 · 흐르는 답은 화면 밖 저장소에 있다 — 페이지를 옮겨 이 화면이 다시 붙어도 그대로다. 여기서만 구독해서
  // 글자가 흘러오는 동안 목록 · 머리줄은 다시 그리지 않는다.
  const draft = useYuraChatSession((session) => session.draft);
  const ask = useYuraChatSession((session) => session.ask);
  const stream = ask && !ask.outcome ? ask.view : YURA_STREAM_IDLE;
  /** 보냈고 아직 저장 전인 질문(답이 끝나야 저장된다). */
  const pending = ask?.question ?? null;

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const formRef = useRef<HTMLFormElement | null>(null);
  const stickRef = useRef(true);
  const heightRef = useRef<number | null>(null);
  const composingRef = useRef(false);
  const busy = stream.phase !== "idle";
  // 대화를 못 불러왔으면 입력도 잠근다 — 안 보이는 대화에 물으면 답이 와도 보이지 않는다(「다시 시도」가 먼저).
  const locked = thread.status === "error" || (block !== null && yuraBlockLocksComposer(block));
  const first = thread.messages[0]?.id;

  // 사용자가 방금 열었거나 대화를 바꿨을 때만 초점을 준다(부모가 판정) — 페이지를 옮겨 다시 붙을 때는 뒤 화면의 초점을 뺏지 않는다.
  // 모바일은 키보드가 불쑥 올라오지 않게 주지 않는다.
  useEffect(() => {
    if (autoFocus) inputRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // 입력 칸 높이 — 내용만큼(최대 다섯 줄쯤).
  useLayoutEffect(() => {
    const node = inputRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight, 132)}px`;
  }, [draft]);

  // 알림(토스트)이 입력 칸에 가리지 않게 — 입력 줄 높이를 채팅 틀에 알려 그 위에 띄운다.
  useEffect(() => {
    const form = formRef.current;
    const root = form?.closest<HTMLElement>(".yc");
    if (!form || !root || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => root.style.setProperty("--yc-composer-h", `${form.offsetHeight}px`));
    observer.observe(form);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--yc-composer-h");
    };
  }, []);

  // 맨 아래를 보고 있었으면 새 글자를 따라 내려간다. 「이전 대화 더 보기」로 위에 붙으면 보던 자리를 지킨다
  // (못 불러왔거나 더 없었으면 높이 차이가 0 이라 그대로 — 적어 둔 높이는 끝나는 대로 비운다).
  useLayoutEffect(() => {
    const node = scrollRef.current;
    if (!node) return;
    if (heightRef.current !== null) {
      if (thread.loadingOlder) return;
      node.scrollTop += node.scrollHeight - heightRef.current;
      heightRef.current = null;
      return;
    }
    if (stickRef.current) node.scrollTop = node.scrollHeight;
  }, [first, thread.messages.length, thread.loadingOlder, stream.text, stream.phase, stream.tool, pending, block, thread.status, cards.state]);

  // 내가 방금 물었으면, 위를 보고 있었더라도 맨 아래로 내려간다.
  useLayoutEffect(() => {
    if (pending === null) return;
    stickRef.current = true;
    const node = scrollRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [pending]);

  const byMessage = useMemo(() => {
    const groups = new Map<string, MessageCards>();
    for (const [id, list] of groupYuraCards(cards.state)) groups.set(id, { list, locale, now: cards.now, on: cardOn, timeZone });
    return groups;
  }, [cardOn, cards.now, cards.state, locale, timeZone]);

  // 기다리는 카드가 화면 밖으로 나갔나 — 나갔으면 입력 칸 위에 한 줄로 알린다.
  const building = useBuildingName();
  const waiting = waitingYuraCard(cards.state, cards.now, (view) => yuraCardText(view, { building, locale, t: t.card, timeZone }).readable);
  const waitingId = waiting && thread.messages.some((message) => message.id === waiting.view.messageId) ? waiting.view.id : null;
  const [away, setAway] = useState<{ below: boolean; id: string } | null>(null);
  useEffect(() => {
    const root = scrollRef.current;
    const card = waitingId ? findYuraCardTitle(root, waitingId)?.closest("[data-card]") : null;
    if (!root || !card || !waitingId || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        setAway(entry.isIntersecting ? null : { below: entry.boundingClientRect.top > (entry.rootBounds?.top ?? 0), id: waitingId });
      },
      { root, rootMargin: "-24px 0px" },
    );
    observer.observe(card);
    return () => observer.disconnect();
  }, [waitingId]);
  const showCard = () => showYuraCardTitle(waitingId ? findYuraCardTitle(scrollRef.current, waitingId) : null, true);

  const send = (text: string) => {
    const question = text.trim();
    if (!question || busy || locked) return;
    yuraChatStore.setDraft("");
    onSend(question);
  };

  const empty = thread.status === "ready" && thread.messages.length === 0 && pending === null;
  const status = stream.tool ? t.tool[yuraToolName(stream.tool)] : t.thinking;

  return (
    <div className="yc-thread">
      <div
        ref={scrollRef}
        className="yc-scroll"
        onScroll={(event) => {
          const node = event.currentTarget;
          stickRef.current = node.scrollHeight - node.scrollTop - node.clientHeight < 72;
        }}
      >
        {thread.status === "loading" ? (
          <p className="yc-note" role="status">
            {t.loading}
          </p>
        ) : thread.status === "error" ? (
          <div className="yc-note">
            <p>{t.loadFailed}</p>
            <button type="button" className="yc-btn" onClick={onRetryLoad}>
              {t.retry}
            </button>
          </div>
        ) : empty ? (
          intro(send)
        ) : (
          <ol className="yc-msgs">
            {thread.hasMore ? (
              <li className="yc-older">
                <button
                  type="button"
                  className="yc-btn"
                  disabled={thread.loadingOlder}
                  onClick={() => {
                    heightRef.current = scrollRef.current?.scrollHeight ?? null;
                    onOlder();
                  }}
                >
                  {t.olderMessages}
                </button>
              </li>
            ) : null}
            {thread.messages.map((message) => (
              <Message
                key={message.id}
                message={message}
                cards={byMessage.get(message.id)}
                surface={surface}
                ungrounded={ungrounded.has(message.id)}
                t={t}
                onNavigate={onNavigate}
              />
            ))}
            {cards.state.unread ? (
              <li className="yc-unread" role="status">
                <p>{t.card.unread}</p>
                <button type="button" className="yc-act__link" onClick={cardOn.refresh}>
                  {t.card.unreadRetry}
                </button>
              </li>
            ) : null}
            {pending !== null ? (
              <li className="yc-msg yc-msg--user" data-pending="">
                <span className="sr-only">{t.you}</span>
                <p className="yc-bubble">{pending}</p>
              </li>
            ) : null}
            {busy ? (
              <li className="yc-msg yc-msg--yura" aria-busy="true">
                {stream.text ? (
                  <p className="yc-answer" data-streaming="" aria-hidden="true">
                    {stream.text}
                  </p>
                ) : null}
                {stream.phase === "waiting" ? (
                  <p className="yc-status" role="status">
                    <Yura state={stream.tool ? "search" : "think"} size={24} />
                    <span>{status}</span>
                  </p>
                ) : null}
              </li>
            ) : null}
          </ol>
        )}
      </div>

      {/* 흐르는 글자는 낭독기에 숨겨 두고(조각마다 읽히지 않게), 답이 끝나면 여기서 한 번만 읽는다. */}
      <p className="sr-only" aria-live="polite" aria-atomic="true">
        {announce}
      </p>

      {waiting && waitingId && away?.id === waitingId ? (
        <YuraWaitBar held={waiting} locale={locale} timeZone={timeZone} below={away.below} onOpen={showCard} />
      ) : null}

      {block ? (
        <div className="yc-block" role="alert" data-deny={block === "forbidden" ? "" : undefined}>
          {block === "forbidden" ? <b>{t.denyTitle}</b> : null}
          <p>
            {t.block[block]}
            {block === "forbidden" ? ` ${t.denyAsk}` : ""}
          </p>
          {blockAction}
        </div>
      ) : null}

      <form
        ref={formRef}
        className="yc-composer"
        data-locked={locked ? "" : undefined}
        onSubmit={(event) => {
          event.preventDefault();
          send(draft);
        }}
      >
        <textarea
          ref={inputRef}
          className="yc-input"
          rows={1}
          value={draft}
          maxLength={YURA_CHAT_LIMITS.userMessageMax}
          placeholder={t.composerPlaceholder}
          aria-label={t.composerLabel}
          disabled={locked}
          enterKeyHint={surface === "mobile" ? "enter" : "send"}
          onChange={(event) => yuraChatStore.setDraft(event.target.value)}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
          }}
          onKeyDown={(event) => {
            // 대시보드: Enter 로 보내고 Shift+Enter 로 줄바꿈. 모바일: Enter 는 줄바꿈(보내기는 버튼). 한글 · 일본어 조합 중에는 보내지
            // 않는다 — Safari 는 변환을 확정하는 Enter 에서 isComposing 이 이미 false 라 keyCode 229 도 같이 본다.
            if (surface !== "admin" || event.key !== "Enter" || event.shiftKey) return;
            if (composingRef.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
            event.preventDefault();
            send(draft);
          }}
        />
        {busy ? (
          <button type="button" className="yc-send" data-stop="" aria-label={t.stop} onClick={onStop}>
            <YcIcon.stop />
          </button>
        ) : (
          <button type="submit" className="yc-send" aria-label={t.send} disabled={locked || draft.trim() === ""}>
            <YcIcon.send />
          </button>
        )}
      </form>
    </div>
  );
}
