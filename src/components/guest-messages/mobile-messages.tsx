"use client";

/**
 * 모바일 손님 메시지 — 목록(`/mobile/messages`) → 대화(`/mobile/messages/[id]`). 문서 47 §5-2 · §5-4.
 * 태블릿 가로는 공용 `SplitList`(목록 | 대화 칸, 칸 안은 같은 대화 화면을 「칸 모드」로)를 쓴다 — 상세 주소가 있는 화면 규칙(16).
 * 폴드는 폰처럼 목록 → 대화로 넘어간다(레일만 보임). 탭바는 대화 화면에서도 그대로(결정 Q1). 뒤로는 공용 화면 스와이프.
 * 실시간(47 §5-9): 목록 · 대화 모두 신호의 항목만 서버 액션으로 다시 읽어 그 자리에서 합친다(서버 렌더를 다시 받지 않음).
 * 태블릿 칸은 다른 문서(iframe)라 목록과 대화가 따로 구독한다.
 */

import { MobileConversationRow } from "./mobile-conversation-row";
import {
  AutoReplyBubble,
  AutoReplyEditor,
  AutoReplyLine,
  AutoReplyStatus,
  useAutoReplyRows,
  useAutoReplyThread,
  useComposerCopy,
} from "@/components/guest-messages/auto-reply-thread";
import { notifyPaneMutated } from "@/lib/split-pane";
import type { AutoReplyThreadCopy } from "@/lib/ai-auto-reply-i18n";
import { GuestLocalTime, type WorldClockCopy } from "@/components/shared/guest-local-time";
import { haptic } from "@/lib/haptics";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AccessCodesSection } from "@/components/guest-messages/access-codes";
import { AutoRunsList } from "@/components/guest-messages/auto-runs-list";
import { useBuildingName } from "@/components/shared/building-names";
import { TaskToast } from "@/components/tasks/task-toast";
import { HandoffInboxMark, useInboxAutoCloseSend, type InboxAutoCloseCopy } from "@/components/handoffs/inbox-auto-close";
import { StallNoticeLine } from "@/components/guest-messages/stall-notice";
import { MobileCandidatesEntry } from "@/components/guest-messages/reply-candidates";
import type { StallNotice } from "@/lib/guest-messages/channel-overview-server";
import {
  Composer,
  InboxEmpty,
  InboxError,
  InboxMore,
  ReservationRows,
  ThreadMessages,
  errorText,
  useNow,
  usePlaceLabel,
} from "@/components/guest-messages/gm-parts";
import {
  bookingStateLabel,
  channelFilterLabel,
  channelName,
  fill,
  formatWhen,
  viewLangOptions,
  type GmCopy,
} from "@/components/guest-messages/gm-format";
import { useThread } from "@/components/guest-messages/use-thread";
import { AiStatusLine, AiToggle, AutoTopicOffContext, EvidenceSheet, useConversationAi, type EvidenceOpen } from "@/components/guest-messages/ai-state";
import { useInboxLive } from "@/components/guest-messages/use-inbox-live";
import { statusIncludesDone } from "@/lib/guest-messages/inbox-paging";
import { useInboxSearchContext } from "@/components/guest-messages/inbox-search-provider";
import { InboxSearchBox, InboxSearchState, searchRows } from "@/components/guest-messages/inbox-search-view";
import { NewMessagesPill, useThreadFollow } from "@/components/guest-messages/thread-follow";
import { useLiveChanges } from "@/components/shared/live-refresh";
import { guestInboxLiveSources, guestThreadLiveSources } from "@/lib/live-sources";
import { idsOfKind, liveKeysOf, pruneLocalLeaving, touchesThread } from "@/lib/guest-messages/live-merge";
import {
  INBOX_CHANNEL_FILTERS,
  liveRowState,
  parseChannelFilter,
  type InboxChannelFilter,
  type InboxListData,
  type StaffViewLang,
  type InboxStatusFilter,
  type InboxThread,
  type SnoozeInput,
} from "@/lib/guest-messages/inbox-model";
import type { LinkTargetType } from "@/lib/guest-messages/task-link-model";
import { createPaneMessageHandler, postRowChange } from "@/lib/guest-messages/pane-messages";
import { stateAfterAction, type RowNext } from "@/lib/guest-messages/row-leave";
import { guestWriteFreshness } from "@/lib/guest-messages/write-freshness";
import {
  TaskCreateForm,
  type TaskFormDraft,
  TaskKindList,
  pickedMessages,
  pickedPreviewLine,
  type TaskCategoryCopy,
} from "@/components/guest-messages/task-create";

/** 칸(iframe) 안 대화 → 왼쪽 목록에 「이 대화가 곧 `next` 가 된다」(`null` = 실패, 다시 편다)를 서버 답 전에 알린다(`pane-messages`).
 *  접을지는 바깥 목록이 자기 탭 · 검색 상태로 정한다. 폰(칸이 아님)은 보내지 않는다. */
function tellList(id: string, next: RowNext | null) {
  if (typeof window === "undefined") return;
  postRowChange(window, id, next);
}

const NO_MESSAGES: InboxThread["messages"] = [];
const NO_ROWS: InboxListData["rows"] = [];

type ToastState = {
  id: number;
  message: string;
  action?: { label: string; onAction: () => void };
} | null;

function useMobileToast() {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<number | null>(null);
  const show = useCallback((message: string, action?: { label: string; onAction: () => void }) => {
    if (timer.current) window.clearTimeout(timer.current);
    const id = Date.now();
    setToast({ id, message, action });
    timer.current = window.setTimeout(() => setToast((t) => (t?.id === id ? null : t)), action ? 5000 : 2600);
  }, []);
  const dismiss = useCallback(() => setToast(null), []);
  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    [],
  );
  return { toast, show, dismiss };
}

function listHref(status: InboxStatusFilter, building: string | null, channel: InboxChannelFilter, q: string | null = null) {
  const params = new URLSearchParams();
  if (status !== "all") params.set("status", status);
  if (building) params.set("building", building);
  if (channel !== "all") params.set("channel", channel);
  if (q) params.set("q", q);
  const query = params.toString();
  return query ? `/mobile/messages?${query}` : "/mobile/messages";
}

// ── 목록 ──────────────────────────────────────────────────────────────────────

export function MobileInbox({
  organizationId,
  copy,
  autoCopy,
  autoStarted,
  locale,
  data,
  status,
  building,
  channel,
  stall = null,
  candidates = null,
  title,
  sectionTabs,
}: {
  /** 실시간 구독 필터(조직) — 권한 · 조직 판정은 서버 액션이 다시 한다. */
  organizationId: string;
  copy: GmCopy;
  /** AI 대기 답 문구(`aiAutoReplyDictionary[locale].thread`). */
  autoCopy: AutoReplyThreadCopy;
  /** 이 회사가 자동 응답을 시작했나 — 아니면 대기 답을 묻지 않는다. */
  autoStarted: boolean;
  locale: string;
  data: InboxListData | null;
  status: InboxStatusFilter;
  building: string | null;
  channel: InboxChannelFilter;
  /** `guest_messages.manage` 일 때만 서버가 채운다 — 받는 통로 멈춤 줄. */
  stall?: StallNotice | null;
  /** 과거 답장 후보 남은 수(서버가 권한 있는 종류만 센다) — 0 이면 입구 줄을 숨긴다. 문서 49 §9-6. */
  candidates?: { replies: number; info: number } | null;
  /** 합친 메뉴(0-H 「손님 메시지」) 제목 — 없으면 `copy.title`. */
  title?: string;
  /** 「메시지 | 피드백」 탭 줄(서버가 그린 것) — 제목 바로 아래. 피드백을 못 보는 회사 · 사람이면 없다. */
  sectionTabs?: ReactNode;
}) {
  const router = useRouter();
  const { toast, show: notify, dismiss } = useMobileToast();
  const now = useNow();
  const buildingName = useBuildingName();
  const [leaving, setLeaving] = useState<ReadonlySet<string>>(new Set());
  const inbox = useInboxLive(data, { status, building, channel });
  const list = inbox.list;
  const search = useInboxSearchContext();
  const found = search.active ? searchRows(search) : null;
  const listed = useAutoReplyRows(found ? found.map((each) => each.row) : (list?.rows ?? NO_ROWS), copy, autoCopy, autoStarted, list);
  const liveSources = useMemo(() => guestInboxLiveSources(organizationId), [organizationId]);
  // 검색 중에도 목록은 계속 합쳐 둔다(지우면 바로 맞는 목록). 결과는 그 안 대화만 줄을 고친다 — 검색 전체는 다시 돌리지 않는다(`useInboxSearch`).
  useLiveChanges(liveSources, {
    toKeys: (change) => liveKeysOf(change).filter((key) => key.startsWith("c:")),
    onFlush: (keys) => {
      const ids = idsOfKind(keys, "c");
      void inbox.applyIds(ids);
      search.changed(ids);
    },
    onCatchUp: () => {
      void inbox.reload();
      search.catchUp();
    },
  });

  // 칸 안 대화가 보낸 신호(`pane-messages`) — 「빠짐 / 되돌림」은 서버 응답 전에 줄을 접고 실패하면 다시 편다(16 「줄 접힘」).
  // 「썼다」는 이 창에도 쓰기 표시를 남기고 그 줄을 바로 다시 읽는다 — 메뉴 숫자(레일 · 사이드바)도 실시간 신호 없이 같이 고쳐진다.
  // 검색 중이면 접지 않는다(`row-leave`) — 칸의 쓰기 뒤엔 검색 결과의 그 줄도 다시 읽는다(검색 줄 상태 표시가 따라오게).
  const applyIds = inbox.applyIds;
  const searching = search.active;
  const searchChanged = search.changed;
  useEffect(() => {
    const onMessage = createPaneMessageHandler({
      self: window,
      freshness: guestWriteFreshness,
      applyIds: (ids) => {
        searchChanged(ids);
        return applyIds(ids);
      },
      rowRule: { searching, filter: status },
      setRowLeaving: (id, isLeaving) =>
        setLeaving((prev) => {
          const next = new Set(prev);
          if (isLeaving) next.add(id);
          else next.delete(id);
          return next;
        }),
    });
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [applyIds, searchChanged, searching, status]);

  // 먼저 접어 둔 줄은 서버 답이 올 때까지 접힌 채 — 다른 줄의 실시간 합치기로 펴지 않는다(16 「줄 접힘」: 실패할 때만 다시 편다).
  // 그 줄이 목록에서 빠지면 표시를 지운다(나중에 같은 대화가 다시 들어오면 펴진 채로 나타나게).
  const rowIds = list?.rows.map((row) => row.id).join("|") ?? "";
  const [seenRowIds, setSeenRowIds] = useState(rowIds);
  if (seenRowIds !== rowIds) {
    setSeenRowIds(rowIds);
    const pruned = pruneLocalLeaving(leaving, list?.rows ?? []);
    if (pruned !== leaving) setLeaving(pruned);
  }

  return (
    <div className="gm-root">
      <div className="gm-mlist-head">
        {sectionTabs ? (
          <div>
            <h1>{title ?? copy.title}</h1>
            {sectionTabs}
          </div>
        ) : (
          <h1>{title ?? copy.title}</h1>
        )}
        <StallNoticeLine notice={stall} copy={copy} locale={locale} notify={(message) => notify(message)} />
        <InboxSearchBox search={search} copy={copy} />
        {/* 공용 드롭다운(관리자 콘솔과 같은 것) — iOS 네이티브 select 의 시스템 메뉴 대신(2026-11-16). */}
        <div className="gm-mselects dd-scope">
          <AdmDropdown
            ariaLabel={copy.filterStatus}
            value={status}
            options={[
              { value: "awaiting", label: list ? fill(copy.filterAwaitingCount, { n: list.awaitingCount }) : copy.filterAwaiting },
              { value: "snoozed", label: copy.filterSnoozed },
              { value: "done", label: copy.filterDone },
              { value: "all", label: copy.filterAll },
            ]}
            onChange={(value) => {
              haptic("light");
              router.replace(listHref(value as InboxStatusFilter, building, channel, search.query));
            }}
          />
          <AdmDropdown
            ariaLabel={copy.filterBuilding}
            value={building ?? ""}
            options={[
              { value: "", label: copy.buildingAll },
              ...(list?.buildings ?? []).map((name) => ({ value: name, label: buildingName(name) })),
            ]}
            onChange={(value) => {
              haptic("light");
              router.replace(listHref(status, value || null, channel, search.query));
            }}
          />
          <AdmDropdown
            ariaLabel={copy.filterChannel}
            value={channel}
            options={INBOX_CHANNEL_FILTERS.map((value) => ({ value, label: channelFilterLabel(value, copy) }))}
            onChange={(value) => {
              haptic("light");
              router.replace(listHref(status, building, parseChannelFilter(value), search.query));
            }}
          />
        </div>
      </div>
      {candidates && !search.active ? <MobileCandidatesEntry copy={copy} replies={candidates.replies} info={candidates.info} /> : null}
      {search.active ? (
        <>
          <InboxSearchState search={search} copy={copy} />
          {found && found.length > 0 ? (
            <div className="gm-mrows" data-stale={search.loading ? "" : undefined}>
              {found.map(({ row, match }) => (
                // 검색 줄은 접지 않는다(`row-leave`) — 결과는 그 줄 다시 읽기(`search.changed`)로 새 상태를 받는다.
                <div className="row-collapse" key={row.id}>
                  <div>
                    <Link className="gm-row" href={`/mobile/messages/${row.id}`}>
                      <MobileConversationRow {...listed(row)} locale={locale} now={now} withDates={false} match={match} />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : !list ? (
        <InboxError copy={copy} onRetry={() => void inbox.reload()} />
      ) : list.rows.length === 0 ? (
        <InboxEmpty filter={status} copy={copy} />
      ) : (
        <div className="gm-mrows">
          {list.rows.map((row) => (
            <div
              className="row-collapse"
              key={row.id}
              data-leaving={leaving.has(row.id) || inbox.leaving.has(row.id) ? "" : undefined}
              data-entering={inbox.entered.has(row.id) ? "" : undefined}
            >
              <div>
                <Link className="gm-row" href={`/mobile/messages/${row.id}`}>
                  <MobileConversationRow {...listed(row)} locale={locale} now={now} withDates={false} />
                </Link>
              </div>
            </div>
          ))}
        </div>
      )}
      {list && !search.active ? (
        <InboxMore
          showsDone={statusIncludesDone(status)}
          hasDone={list.rows.some((row) => row.status === "done")}
          hasMore={list.doneHasMore}
          cursor={list.doneCursor}
          round={inbox.moreRound}
          state={inbox.more}
          onMore={() => void inbox.loadMore()}
          copy={copy}
        />
      ) : null}
      {toast ? <TaskToast key={toast.id} message={toast.message} action={toast.action} onDismiss={dismiss} /> : null}
    </div>
  );
}

// ── 대화 화면(폰 · 폴드 · 태블릿 칸 안) ────────────────────────────────────────

export function MobileThreadScreen({
  organizationId,
  conversationId,
  initial,
  copy,
  clockCopy,
  locale,
  canReply,
  canManage = false,
  canSeeAccessCodes = false,
  taskKinds = [],
  taskCategoryCopy,
  handoffCopy = null,
  autoCopy,
  autoStarted,
}: {
  /** 실시간 구독 필터(조직 — 자동 안내 실행 줄). */
  organizationId: string;
  conversationId: string;
  initial: InboxThread | null;
  copy: GmCopy;
  /** 손님 현지 시각 · 밤 안내 문구(`dictionary.worldClock`). */
  clockCopy: WorldClockCopy;
  locale: string;
  canReply: boolean;
  canManage?: boolean;
  /** 출입 번호를 볼 수 있는지(`canSeeStaffCodes`) — 참/거짓만. 번호는 「번호 보기」 때 서버 액션으로. */
  canSeeAccessCodes?: boolean;
  /** 이 사람이 메시지에서 만들 수 있는 업무(6단계 — 서버 `creatableKinds`). */
  taskKinds?: LinkTargetType[];
  taskCategoryCopy: TaskCategoryCopy;
  /** 「넘긴 일」 문구 — 있으면 답장이 넘긴 일을 같이 닫을 때 되돌리기 토스트(51a §9). 답할 권한이 없으면 null. */
  handoffCopy?: InboxAutoCloseCopy | null;
  /** AI 대기 답 문구(`aiAutoReplyDictionary[locale].thread`). */
  autoCopy: AutoReplyThreadCopy;
  /** 이 회사가 자동 응답을 시작했나 — 아니면 대기 답을 묻지 않는다. */
  autoStarted: boolean;
}) {
  const router = useRouter();
  const now = useNow();
  const placeLabel = usePlaceLabel();
  const { toast, show: notify, dismiss } = useMobileToast();
  const controller = useThread(conversationId, initial);
  const thread = controller.thread;
  const follow = useThreadFollow(thread);
  const lastMessageId = thread?.messages[thread.messages.length - 1]?.id ?? "";
  const ai = useConversationAi(thread?.conversation.id ?? null, lastMessageId, copy.aiState, notify);
  const [evidence, setEvidence] = useState<EvidenceOpen | null>(null);
  const bookingNumber = thread?.reservation.bookingNumber ?? null;
  // 실시간(47 §5-9) — 이 대화의 새 말 · 발송 상태 · 사진 사본 · 자동 안내 줄. 들어온 말에는 햅틱 없음.
  const liveSources = useMemo(() => guestThreadLiveSources(organizationId, conversationId), [organizationId, conversationId]);
  const refreshThread = controller.refresh;
  useLiveChanges(liveSources, {
    toKeys: (change) => (touchesThread(liveKeysOf(change), conversationId, bookingNumber) ? ["thread"] : []),
    onFlush: () => refreshThread(),
    onCatchUp: () => refreshThread(),
  });
  // 번역해서 볼 언어 — 비우면 원문.
  const [viewLang, setViewLang] = useState<StaffViewLang | null>(null);
  const [sheet, setSheet] = useState<"none" | "info" | "more" | "snooze" | "lang" | "task" | "taskForm">("none");
  // 업무 만들기(6단계, 시안 R2PhoneTask) — 종류 시트 → 만들기 시트. 「손님 말 고르기」를 누르면 시트를 닫고 대화에서 말을 고른다.
  const [taskKind, setTaskKind] = useState<LinkTargetType | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const togglePick = useCallback((id: string) => {
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);
  const [selecting, setSelecting] = useState(false);
  // 만들기 칸에 쓰던 값 — 「손님 말 고르기」로 시트가 닫혔다 다시 열려도 잇는다(만들거나 시트를 닫으면 비운다).
  const taskDraftRef = useRef<TaskFormDraft | null>(null);
  const subId = useId();
  const nameId = useId();

  const notifyThread = useCallback((message: string) => notify(message), [notify]);
  const afterSend = () => {
    follow.follow();
    controller.refresh();
  };
  const sendWithHandoff = useInboxAutoCloseSend(handoffCopy, notify, controller.refresh);
  const auto = useAutoReplyThread({
    organizationId,
    started: autoStarted,
    paused: ai.view?.paused === true,
    conversationId: thread?.conversation.id ?? null,
    messages: thread?.messages ?? NO_MESSAGES,
    copy: autoCopy,
    canReply,
    canManage,
    notify,
    onChanged: () => {
      afterSend();
      notifyPaneMutated();
    },
  });
  const composerCopy = useComposerCopy(copy, autoCopy, auto.reply !== null);

  const setDone = (done: boolean) => {
    tellList(conversationId, stateAfterAction(done ? "done" : "reopen"));
    controller.setDone(done, (result) => {
      if (!result.ok) {
        tellList(conversationId, null);
        notify(errorText(result.errorKey, copy));
        return;
      }
      if (done)
        notify(copy.doneToast, {
          label: copy.undo,
          onAction: () => setDone(false),
        });
      else notify(copy.reopenToast);
    });
  };

  // 「처리 끝」 · 「나중에」와 같은 길 — 칸이면 바깥 목록에 알리고(풀린 뒤 상태는 서버가 정함), 실패면 다시 편다.
  const unsnooze = () => {
    setSheet("none");
    tellList(conversationId, stateAfterAction("unsnooze"));
    controller.unsnooze((result) => {
      if (!result.ok) {
        tellList(conversationId, null);
        notify(errorText(result.errorKey, copy));
      }
    });
  };

  const snooze = (input: SnoozeInput) => {
    setSheet("none");
    tellList(conversationId, stateAfterAction("snooze"));
    controller.snooze(input, (result) => {
      if (!result.ok) {
        tellList(conversationId, null);
        notify(errorText(result.errorKey, copy));
        return;
      }
      notify(
        fill(copy.snoozedToast, {
          time: result.snoozeUntil ? formatWhen(result.snoozeUntil, locale, new Date()) : "",
        }),
      );
    });
  };

  if (!thread) {
    return controller.error ? (
      <InboxError copy={copy} onRetry={controller.refresh} />
    ) : (
      <p className="gm-empty" aria-busy="true">
        {copy.loading}
      </p>
    );
  }

  const row = thread.conversation;
  const state = controller.state ?? liveRowState(row, now);
  const openTaskSheet = () => {
    if (picked.size === 0) {
      // 처음엔 마지막 손님 말 하나를 붙여 둔다.
      const lastGuest = [...thread.messages].reverse().find((m) => m.direction === "guest");
      if (lastGuest) setPicked(new Set([lastGuest.id]));
    }
    setSheet("task");
  };
  const startSelecting = () => {
    setSheet("none");
    setSelecting(true);
  };
  const finishSelecting = () => {
    setSelecting(false);
    setSheet(taskKind ? "taskForm" : "task");
  };
  const pickedList = pickedMessages(thread, picked);
  const sub = [channelName(row.channel, copy), placeLabel(row.propertyName, row.roomLabel), bookingStateLabel(row, copy, now)]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="gm-root gm-mthread">
      <div className="gm-mthread__head">
        {/* 버튼 이름은 손님 이름만(1분마다 바뀌는 시각이 이름에 섞이지 않게) — 「예약 정보 보기」는 덧붙인 설명으로 읽는다. */}
        {/* 「AI 켜짐」은 이름 아래 작은 줄(51 §6-2a 결정 3) — 예약 정보 버튼 안에 버튼을 넣지 않게 형제로 둔다. */}
        <div className="gm-mthread__whocol">
          <button type="button" className="gm-mthread__who" onClick={() => setSheet("info")} aria-labelledby={nameId} aria-describedby={subId}>
            <h1 id={nameId}>{row.guestName || copy.guestUnknown}</h1>
            <span className="gm-mthread__sub">{sub}</span>
            <GuestLocalTime className="gm-mthread__local" copy={clockCopy} country={thread.reservation.guestCountry} compact />
            <span id={subId} className="gm-sr-only">
              {copy.bookingInfo}
            </span>
          </button>
          <AiToggle ai={ai} copy={copy.aiState} variant="phone" />
        </div>
        <HandoffInboxMark copy={handoffCopy} handoffId={thread.openHandoff?.id} surface="mobile" />
        <button
          type="button"
          className="gm-iconbtn"
          aria-pressed={viewLang !== null}
          aria-haspopup="dialog"
          aria-label={copy.viewLangLabel}
          onClick={() => setSheet("lang")}
        >
          <TranslateGlyph />
        </button>
        {canReply ? (
          <button
            type="button"
            className="gm-iconbtn"
            aria-label={state === "done" ? copy.reopen : copy.done}
            aria-pressed={state === "done"}
            disabled={controller.pending}
            onClick={() => setDone(state !== "done")}
          >
            <CheckGlyph />
          </button>
        ) : null}
        <button type="button" className="gm-iconbtn" aria-label={copy.more} onClick={() => setSheet("more")}>
          <MoreGlyph />
        </button>
      </div>
      <div className="gm-mthread__body">
        <AutoTopicOffContext.Provider value={auto.topicOff}>
          <ThreadMessages
            thread={thread}
            copy={copy}
            locale={locale}
            canReply={canReply}
            translateAll={viewLang !== null}
            viewLang={viewLang}
            notify={notifyThread}
            onChanged={refreshThread}
            surface="mobile"
            selectable={selecting}
            pickedIds={picked}
            onTogglePick={togglePick}
            endRef={follow.endRef}
            provenance={ai.provenance}
            onOpenEvidence={setEvidence}
          />
        </AutoTopicOffContext.Provider>
        <AutoReplyBubble auto={auto} copy={autoCopy} aiCopy={copy.aiState} onOpenEvidence={setEvidence} />
      </div>
      <div className="gm-mfoot">
        <NewMessagesPill count={follow.unseen} copy={copy} onJump={follow.jump} />
        {selecting ? null : auto.reply ? (
          <AutoReplyLine auto={auto} copy={autoCopy} />
        ) : (
          <AiStatusLine ai={ai} copy={copy.aiState} handoffHref={(id) => `/mobile/handoffs/${id}`} />
        )}
        <AutoReplyStatus auto={auto} copy={autoCopy} />
        <div hidden={selecting}>
          <AutoReplyEditor auto={auto} copy={autoCopy} />
        </div>
        {selecting ? (
          <div className="gm-tselect" role="group" aria-label={copy.taskPickMessages}>
            <span className="gm-hint">{picked.size > 0 ? fill(copy.taskPickedCount, { n: picked.size }) : copy.taskSelectHint}</span>
            <button
              type="button"
              className="gm-btn"
              onClick={() => {
                setSelecting(false);
                setTaskKind(null);
                taskDraftRef.current = null;
              }}
            >
              {copy.taskSelectCancel}
            </button>
            <button type="button" className="gm-btn gm-btn--primary" onClick={finishSelecting}>
              {copy.taskSelectDone}
            </button>
          </div>
        ) : null}
        {/* 고르는 동안에도 답장 칸은 그대로 둔다(쓰던 글이 사라지지 않게) — 숨기기만. */}
        <div hidden={selecting || auto.editing !== null}>
          <Composer
            key={`${row.id}:${auto.composerEpoch}`}
            organizationId={organizationId}
            thread={thread}
            copy={composerCopy}
            clockCopy={clockCopy}
            locale={locale}
            canReply={canReply}
            canManageReplies={canManage}
            variant="phone"
            notify={(message) => notify(message)}
            onSent={afterSend}
            sendReply={sendWithHandoff}
          />
        </div>
      </div>

      <EvidenceSheet open={evidence} copy={copy.aiState} onClose={() => setEvidence(null)} />
      {sheet === "info" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.bookingInfo} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{placeLabel(row.propertyName, row.roomLabel) || copy.bookingInfo}</h2>
            <ReservationRows reservation={thread.reservation} copy={copy} locale={locale} surface="mobile" />
            {/* 출입 번호(47 §5-14) — 볼 수 있는 사람만, 누를 때 받는다. 시트를 닫으면 사라져 다시 숨긴 상태로. */}
            {canSeeAccessCodes ? (
              <AccessCodesSection
                key={`${thread.conversation.id}|${row.propertyName ?? ""}|${row.roomLabel ?? ""}`}
                conversationId={thread.conversation.id}
                copy={copy}
                notify={(message) => notify(message)}
              />
            ) : null}
            {/* 자동 안내(5단계) — 읽기만. 규칙 · 멈추기는 PC 전용. */}
            <AutoRunsList runs={thread.autoRuns} copy={copy} locale={locale} guestName={thread.conversation.guestName} />
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "lang" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.viewLangLabel} className="gm-root">
          <div className="gm-sheet" role="radiogroup" aria-label={copy.viewLangLabel}>
            <h2 className="gm-sheet__title">{copy.viewLangLabel}</h2>
            {viewLangOptions(copy, locale).map((option) => (
              <button
                key={option.value ?? "original"}
                type="button"
                role="radio"
                aria-checked={viewLang === option.value}
                className="gm-sheet__item"
                onClick={() => {
                  haptic("light");
                  setViewLang(option.value);
                  setSheet("none");
                }}
              >
                <span className="gm-sheet__label">{option.label}</span>
                {viewLang === option.value ? <CheckGlyph /> : null}
              </button>
            ))}
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "more" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.moreTitle} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{copy.moreTitle}</h2>
            {canReply ? (
              state === "snoozed" ? (
                <button
                  type="button"
                  className="gm-sheet__item"
                  onClick={() => unsnooze()}
                >
                  {copy.unsnooze}
                </button>
              ) : (
                <button type="button" className="gm-sheet__item" onClick={() => setSheet("snooze")}>
                  {copy.snooze}
                </button>
              )
            ) : null}
            {taskKinds.length > 0 ? (
              <button type="button" className="gm-sheet__item" onClick={openTaskSheet}>
                {copy.taskMake}
              </button>
            ) : null}
            <button type="button" className="gm-sheet__item" onClick={() => setSheet("info")}>
              {copy.bookingInfo}
            </button>
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "task" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.taskMake} className="gm-root">
          <TaskKindList
            kinds={taskKinds}
            copy={copy}
            pickedPreview={pickedPreviewLine(pickedList, copy)}
            prefilledLine={
              placeLabel(row.propertyName, row.roomLabel)
                ? fill(copy.taskPrefilled, { place: placeLabel(row.propertyName, row.roomLabel), guest: row.guestName || copy.guestUnknown })
                : null
            }
            onPick={(kind) => {
              haptic("light");
              setTaskKind(kind);
              setSheet("taskForm");
            }}
            onPickMessages={startSelecting}
          />
        </BottomSheet>
      ) : null}
      {sheet === "taskForm" && taskKind ? (
        <BottomSheet
          onClose={() => {
            // 직접 내린 것 — 쓰던 값을 버린다(고르기 모드로 닫히는 것은 이 길을 지나지 않는다).
            taskDraftRef.current = null;
            setSheet("none");
          }}
          ariaLabel={copy.taskMake}
          className="gm-root flex max-h-[88dvh] flex-col"
        >
          {/* 칸이 길어 시트 안에서 스크롤 — 태블릿 가운데 카드(86dvh)에서 「만들기」가 카드 밖으로 밀려나던 것(2026-11-13 화면 확인). */}
          <div className="gm-tform-scroll">
          <TaskCreateForm
            thread={thread}
            kind={taskKind}
            kinds={taskKinds}
            onKindChange={setTaskKind}
            pickedIds={picked}
            copy={copy}
            locale={locale}
            categoryCopy={taskCategoryCopy}
            variant="phone"
            onClose={() => setSheet("none")}
            onPickMessages={startSelecting}
            draftRef={taskDraftRef}
            onBackgroundError={(message) => notify(message)}
            onCreated={(result) => {
              taskDraftRef.current = null;
              setSheet("none");
              setTaskKind(null);
              setPicked(new Set());
              controller.refresh();
              notify(
                result.linkFailed ? copy.taskLinkFailed : fill(copy.taskCreated, { kind: copy.taskKind[result.kind] }),
                { label: copy.taskOpen, onAction: () => router.push(result.mobileHref) },
              );
            }}
          />
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "snooze" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.snoozeTitle} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{copy.snoozeTitle}</h2>
            <button type="button" className="gm-sheet__item" onClick={() => snooze({ preset: "1h" })}>
              {copy.snooze1h}
            </button>
            <button type="button" className="gm-sheet__item" onClick={() => snooze({ preset: "3h" })}>
              {copy.snooze3h}
            </button>
            <button type="button" className="gm-sheet__item" onClick={() => snooze({ preset: "tomorrow9" })}>
              {copy.snoozeTomorrow}
            </button>
          </div>
        </BottomSheet>
      ) : null}

      {toast ? <TaskToast key={toast.id} message={toast.message} action={toast.action} onDismiss={dismiss} /> : null}
    </div>
  );
}

function TranslateGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M4 5h9M8.5 3v2M6 5c.5 3 2.6 5.6 5 7M11 5c-.6 3.4-3 6.4-6.5 8" />
      <path d="m13 21 4-9 4 9M14.5 18h5" />
    </svg>
  );
}

function CheckGlyph() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="m8 12.5 2.7 2.7L16 9.8" />
    </svg>
  );
}

function MoreGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5.5" cy="12" r="1.6" />
      <circle cx="12" cy="12" r="1.6" />
      <circle cx="18.5" cy="12" r="1.6" />
    </svg>
  );
}
