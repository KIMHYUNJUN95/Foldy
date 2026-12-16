"use client";

/**
 * 「넘긴 일」 모바일 — 목록(/mobile/handoffs, 태블릿은 `SplitList`) · 한 건(/mobile/handoffs/[id]).
 * 맡기 전에는 아래 고정 버튼 줄(더 보기 · 업무 만들기 · 맡기), 맡으면 답장 칸(보내고 닫기). 밀어서 맡기 없음(시안 ② 결정).
 * docs/product/51a §9 · 16-mobile-navigation.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AccessCodesSection } from "@/components/guest-messages/access-codes";
import { AutoRunsList } from "@/components/guest-messages/auto-runs-list";
import { Composer, InboxError, ReservationRows, ThreadMessages, useNow, usePlaceLabel } from "@/components/guest-messages/gm-parts";
import { bookingStateLabel, channelName, fill, type GmCopy } from "@/components/guest-messages/gm-format";
import { NewMessagesPill, useThreadFollow } from "@/components/guest-messages/thread-follow";
import { TaskCreateForm, type TaskCategoryCopy } from "@/components/guest-messages/task-create";
import { useThread } from "@/components/guest-messages/use-thread";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import { useBuildingName } from "@/components/shared/building-names";
import { GuestLocalTime, type WorldClockCopy } from "@/components/shared/guest-local-time";
import { TaskToast } from "@/components/tasks/task-toast";
import type { ReplySender } from "@/components/guest-messages/reply-send";
import { HandoffKbSheet } from "./handoff-kb-sheet";
import {
  ChevronGlyph,
  HandoffBand,
  HandoffClosePicker,
  HandoffEmpty,
  HandoffRowBody,
  HandoffSectionHead,
  useHandoffQueue,
  useSendAndClose,
  type HandoffNotify,
} from "@/components/handoffs/handoff-parts";
import {
  HANDOFF_FILTER_ALL,
  HANDOFF_GROUPS,
  buildingsOf,
  detailItemState,
  handoffErrorText,
  kbSheetAnswer,
  sendAndCloseToast,
  replaceItem,
  sectionsOf,
  type HandoffCopy,
} from "@/components/handoffs/handoff-view";
import { haptic } from "@/lib/haptics";
import type { InboxThread } from "@/lib/guest-messages/inbox-model";
import type { LinkTargetType } from "@/lib/guest-messages/task-link-model";
import type { HandoffItem, HandoffQueue } from "@/lib/ai-handoffs/types";

type ToastState = { id: number; message: string; action?: { label: string; onAction: () => void } } | null;

function usePhoneToast() {
  const [toast, setToast] = useState<ToastState>(null);
  const timer = useRef<number | null>(null);
  const show: HandoffNotify = useCallback((message, action) => {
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

// ── 목록 ──────────────────────────────────────────────────────────────────────

export function HandoffMobileList({
  copy,
  gmCopy,
  locale,
  initial,
  myName,
  aiEnabled,
  canManage,
  readOnly = false,
}: {
  copy: HandoffCopy;
  gmCopy: GmCopy;
  locale: string;
  initial: HandoffQueue | null;
  myName: string | null;
  aiEnabled: boolean;
  canManage: boolean;
  /** 지원 보기 세션 — 읽기만. */
  readOnly?: boolean;
}) {
  const now = useNow(30_000);
  const buildingName = useBuildingName();
  const { toast, show, dismiss } = usePhoneToast();
  const hq = useHandoffQueue({ initial, copy, myName, notify: show, readOnly });
  // 태블릿 2분할 — 오른쪽 칸의 쓰기 뒤 `SplitList` 가 서버 렌더를 다시 받고, 큐는 그 새 `initial` 을 쓴다(한 번만 읽음).
  const [source, setSource] = useState(HANDOFF_FILTER_ALL);
  const [building, setBuilding] = useState(HANDOFF_FILTER_ALL);
  const [doneOpen, setDoneOpen] = useState(false);
  const sections = useMemo(() => sectionsOf(hq.queue, { source, building }), [hq.queue, source, building]);
  const buildings = useMemo(() => buildingsOf(hq.queue), [hq.queue]);
  const open = sections.unclaimed.length + sections.mine.length + sections.others.length;
  const isEmpty = hq.queue !== null && open === 0 && sections.done.length === 0;
  const groupLabel = { unclaimed: copy.groupUnclaimed, mine: copy.groupMine, others: copy.groupOthers } as const;

  const row = (item: HandoffItem) => (
    <div className="row-collapse" key={item.id} data-leaving={hq.leaving.has(item.id) ? "" : undefined}>
      <div>
        <Link className="gm-row" href={`/mobile/handoffs/${item.id}`}>
          <HandoffRowBody item={item} now={now} locale={locale} copy={copy} />
        </Link>
      </div>
    </div>
  );

  return (
    <div className="gm-root">
      <div className="gm-mlist-head">
        <h1>{copy.title}</h1>
        <div className="gm-mselects dd-scope">
          <AdmDropdown
            ariaLabel={copy.filterSource}
            value={source}
            options={[
              { value: HANDOFF_FILTER_ALL, label: copy.filterAll },
              { value: "guest_message", label: copy.sources.guest_message },
              { value: "pricing", label: copy.sources.pricing },
              { value: "checkin", label: copy.sources.checkin },
            ]}
            onChange={(value) => {
              haptic("light");
              setSource(value);
            }}
          />
          <AdmDropdown
            ariaLabel={copy.filterBuilding}
            value={building}
            options={[
              { value: HANDOFF_FILTER_ALL, label: copy.filterAllBuildings },
              ...buildings.map((entry) => ({ value: entry.key, label: buildingName(entry.name) })),
            ]}
            onChange={(value) => {
              haptic("light");
              setBuilding(value);
            }}
          />
        </div>
      </div>
      {hq.queue && hq.loadFailed ? <InboxError copy={gmCopy} onRetry={() => void hq.refresh()} /> : null}
      {!hq.queue ? (
        <InboxError copy={gmCopy} onRetry={() => void hq.refresh()} />
      ) : isEmpty ? (
        <HandoffEmpty copy={copy} aiEnabled={aiEnabled} canManage={canManage} messagesHref="/mobile/messages" settingsHref={null} />
      ) : (
        <div className="gm-mrows">
          {HANDOFF_GROUPS.map((group) =>
            sections[group].length > 0 ? (
              <MobileGroup key={group} label={groupLabel[group]} items={sections[group]} render={row} />
            ) : null,
          )}
          {sections.done.length > 0 ? (
            <button type="button" className="hf-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((v) => !v)}>
              <ChevronGlyph />
              {copy.groupDone} {sections.done.length} · {copy.doneRange}
            </button>
          ) : null}
          {doneOpen ? sections.done.map(row) : null}
        </div>
      )}
      {toast ? <TaskToast key={toast.id} message={toast.message} action={toast.action} onDismiss={dismiss} /> : null}
    </div>
  );
}

function MobileGroup({ label, items, render }: { label: string; items: HandoffItem[]; render: (item: HandoffItem) => React.ReactNode }) {
  return (
    <>
      <HandoffSectionHead label={label} count={items.length} />
      {items.map(render)}
    </>
  );
}

// ── 한 건 ─────────────────────────────────────────────────────────────────────

function queueOf(item: HandoffItem, serverNow: string): HandoffQueue {
  const empty: HandoffQueue = {
    unclaimed: [],
    mine: [],
    others: [],
    done: [],
    counts: { unclaimed: 0, mine: 0, others: 0, done: 0, overdue: 0 },
    serverNow,
  };
  return replaceItem(empty, item);
}

export function HandoffMobileDetail({
  organizationId,
  copy,
  gmCopy,
  clockCopy,
  locale,
  initialItem,
  serverNow,
  initialThread,
  myName,
  canSeeAccessCodes,
  taskKinds,
  taskCategoryCopy,
  readOnly = false,
}: {
  organizationId: string;
  copy: HandoffCopy;
  gmCopy: GmCopy;
  clockCopy: WorldClockCopy;
  locale: string;
  initialItem: HandoffItem;
  serverNow: string;
  initialThread: InboxThread | null;
  myName: string | null;
  canSeeAccessCodes: boolean;
  taskKinds: LinkTargetType[];
  taskCategoryCopy: TaskCategoryCopy;
  /** 지원 보기 세션 — 읽기만(아래 버튼 줄 · 답장 칸 · 더 보기 없음). */
  readOnly?: boolean;
}) {
  const now = useNow(30_000);
  const placeLabel = usePlaceLabel();
  const { toast, show, dismiss } = usePhoneToast();
  const [initialQueue] = useState(() => queueOf(initialItem, serverNow));
  const hq = useHandoffQueue({ initial: initialQueue, copy, myName, notify: show, readOnly });
  const { item, open: itemOpen } = detailItemState(hq.findItem(initialItem.id), initialItem, hq.refreshed);
  const controller = useThread(item.conversationId, initialThread);
  const thread = controller.thread;
  const follow = useThreadFollow(thread);
  const [sheet, setSheet] = useState<"none" | "info" | "more" | "close" | "take" | "task" | "kb">("none");
  const [taskKind, setTaskKind] = useState<LinkTargetType | null>(taskKinds[0] ?? null);
  // 폰은 스위치 대신 닫은 뒤 시트로 묻는다(51a §10) — 보낼 때 후보를 따로 만들지 않는다.
  const lastBody = useRef<string | null>(null);
  const [kbAnswer, setKbAnswer] = useState<string | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const markSeen = hq.markSeen;
  useEffect(() => {
    markSeen(item);
  }, [item, markSeen]);

  const sendReply = useSendAndClose({
    handoffId: item.id,
    learn: false,
    onStart: () => setSendFailed(false),
    onDone: (done) => {
      const toast = sendAndCloseToast(done, copy);
      if (done.closed) {
        hq.settleClosed(done.item, toast.message, done.closedIds);
        const answer = kbSheetAnswer(lastBody.current);
        if (answer && !readOnly) {
          setKbAnswer(answer);
          setSheet("kb");
        }
      } else {
        // 답장은 나갔지만 그 사이 남이 가져갔거나 닫았다 — 되돌리기 없이 알리고 큐를 다시 읽는다.
        show(toast.message);
        void hq.refresh();
      }
    },
    onSendFailed: () => setSendFailed(true),
    onRejected: (error) => {
      show(handoffErrorText(error, copy));
      void hq.refresh();
    },
  });
  const sendAndAsk = useCallback<ReplySender>(
    (input) => {
      lastBody.current = input.body;
      return sendReply(input);
    },
    [sendReply],
  );

  const open = itemOpen;
  const race = hq.race?.id === item.id ? hq.race.name : null;
  const row = thread?.conversation ?? null;
  const sub = row
    ? [channelName(row.channel, gmCopy), placeLabel(row.propertyName, row.roomLabel), bookingStateLabel(row, gmCopy, now)].filter(Boolean).join(" · ")
    : placeLabel(item.buildingCanonicalName, item.roomLabel);

  return (
    <div className="gm-root gm-mthread">
      <div className="gm-mthread__head">
        <button
          type="button"
          className="gm-mthread__who"
          onClick={() => setSheet("info")}
          disabled={!thread}
          aria-label={`${item.guestName || copy.guestFallback} · ${copy.reservationInfo}`}
        >
          <h1>{row?.guestName || item.guestName || copy.guestFallback}</h1>
          <span className="gm-mthread__sub">{sub}</span>
          {thread ? <GuestLocalTime className="gm-mthread__local" copy={clockCopy} country={thread.reservation.guestCountry} compact /> : null}
        </button>
        {open && !readOnly && item.group === "mine" ? (
          <button type="button" className="gm-iconbtn" aria-label={copy.more} aria-haspopup="dialog" onClick={() => setSheet("more")}>
            <MoreGlyph />
          </button>
        ) : null}
      </div>
      <HandoffBand item={item} now={now} locale={locale} copy={copy} race={race} sendFailed={sendFailed} />
      <div className="gm-mthread__body">
        {!item.conversationId ? (
          <p className="gm-empty">{copy.noConversation}</p>
        ) : thread ? (
          <ThreadMessages
            thread={thread}
            copy={gmCopy}
            locale={locale}
            canReply={item.group === "mine" && open && !readOnly}
            translateAll={false}
            notify={(message) => show(message)}
            onChanged={controller.refresh}
            surface="mobile"
            endRef={follow.endRef}
          />
        ) : controller.error ? (
          <InboxError copy={gmCopy} onRetry={controller.refresh} />
        ) : (
          <p className="gm-empty" aria-busy="true">
            {gmCopy.loading}
          </p>
        )}
      </div>
      {open ? (
        <div className="gm-mfoot">
          <NewMessagesPill count={follow.unseen} copy={gmCopy} onJump={follow.jump} />
          {readOnly ? (
            <p className="hf-foothint">{copy.supportReadOnly}</p>
          ) : item.group === "mine" && thread ? (
            <>
              <Composer
                key={thread.conversation.id}
                organizationId={organizationId}
                thread={thread}
                copy={gmCopy}
                clockCopy={clockCopy}
                locale={locale}
                canReply
                variant="phone"
                notify={(message) => show(message)}
                onSent={() => {
                  follow.follow();
                  controller.refresh();
                }}
                sendReply={sendAndAsk}
                sendLabel={copy.sendClose}
              />
            </>
          ) : item.group !== "mine" ? (
            <div className="hf-mbar">
              {/* 남이 맡은 일 + 대화 없음이면 더 보기 시트가 비어서 숨긴다(시트엔 예약 정보 · 닫기뿐, 남의 일은 닫기 없음). */}
              {item.group !== "others" || thread ? (
                <button type="button" className="gm-btn" aria-haspopup="dialog" onClick={() => setSheet("more")}>
                  {copy.more}
                </button>
              ) : null}
              {taskKinds.length > 0 && thread ? (
                <button type="button" className="gm-btn" aria-haspopup="dialog" onClick={() => setSheet("task")}>
                  {copy.createTask}
                </button>
              ) : null}
              {item.group === "unclaimed" ? (
                <button type="button" className="gm-btn gm-btn--primary" disabled={hq.pending} onClick={() => hq.claim(item.id)}>
                  {copy.claim}
                </button>
              ) : (
                <button type="button" className="gm-btn gm-btn--primary" aria-haspopup="dialog" onClick={() => setSheet("take")}>
                  {copy.takeOver}
                </button>
              )}
            </div>
          ) : null}
        </div>
      ) : null}

      {sheet === "info" && thread ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.reservationInfo} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{placeLabel(thread.conversation.propertyName, thread.conversation.roomLabel) || copy.reservationInfo}</h2>
            <ReservationRows reservation={thread.reservation} copy={gmCopy} locale={locale} surface="mobile" />
            {canSeeAccessCodes ? (
              <AccessCodesSection conversationId={thread.conversation.id} copy={gmCopy} notify={(message) => show(message)} />
            ) : null}
            <AutoRunsList runs={thread.autoRuns} copy={gmCopy} locale={locale} guestName={thread.conversation.guestName} />
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "more" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.more} className="gm-root">
          <div className="gm-sheet">
            {thread ? (
              <button type="button" className="gm-sheet__item" onClick={() => setSheet("info")}>
                <span className="gm-sheet__label">{copy.reservationInfo}</span>
              </button>
            ) : null}
            {item.group === "mine" && taskKinds.length > 0 && thread ? (
              <button type="button" className="gm-sheet__item" onClick={() => setSheet("task")}>
                <span className="gm-sheet__label">{copy.createTask}</span>
              </button>
            ) : null}
            {item.group !== "others" ? (
              <button type="button" className="gm-sheet__item" onClick={() => setSheet("close")}>
                <span className="gm-sheet__label">{copy.close}</span>
              </button>
            ) : null}
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "close" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.closeTitle} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{copy.closeTitle}</h2>
            <HandoffClosePicker
              copy={copy}
              pending={hq.pending}
              onSubmit={async (reason, note) => {
                const error = await hq.close(item.id, reason, note);
                if (!error) setSheet("none");
                return error;
              }}
            />
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "take" ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={copy.takeOver} className="gm-root">
          <div className="gm-sheet">
            <h2 className="gm-sheet__title">{fill(copy.takeQuestion, { name: item.assignedToName ?? copy.someone })}</h2>
            <div className="hf-mbar">
              <button type="button" className="gm-btn" onClick={() => setSheet("none")}>
                {copy.takeCancel}
              </button>
              <button type="button" className="gm-btn gm-btn--primary" disabled={hq.pending} onClick={() => hq.takeOver(item.id, () => setSheet("none"))}>
                {copy.takeGo}
              </button>
            </div>
          </div>
        </BottomSheet>
      ) : null}
      {sheet === "task" && thread && taskKind ? (
        <BottomSheet onClose={() => setSheet("none")} ariaLabel={gmCopy.taskMake} className="gm-root">
          <TaskCreateForm
            thread={thread}
            kind={taskKind}
            kinds={taskKinds}
            onKindChange={setTaskKind}
            pickedIds={EMPTY_PICKED}
            copy={gmCopy}
            locale={locale}
            categoryCopy={taskCategoryCopy}
            variant="phone"
            onClose={() => setSheet("none")}
            onBackgroundError={(message) => show(message)}
            onCreated={(result) => {
              show(result.linkFailed ? gmCopy.taskLinkFailed : fill(gmCopy.taskCreated, { kind: gmCopy.taskKind[result.kind] }));
              setSheet("none");
              controller.refresh();
            }}
          />
        </BottomSheet>
      ) : null}
      {sheet === "kb" && kbAnswer ? (
        <HandoffKbSheet
          handoffId={item.id}
          answer={kbAnswer}
          place={placeLabel(item.buildingCanonicalName, item.roomLabel)}
          buildingName={item.buildingCanonicalName}
          copy={copy.kbSheet}
          notify={(message) => show(message)}
          onClose={() => setSheet("none")}
        />
      ) : null}
      {toast ? (
        <TaskToast key={toast.id} message={toast.message} action={toast.action} onDismiss={dismiss} elevated={sheet === "kb"} top={sheet === "kb"} />
      ) : null}
    </div>
  );
}

const EMPTY_PICKED: ReadonlySet<string> = new Set();

function MoreGlyph() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <circle cx="5" cy="12" r="1.8" />
      <circle cx="12" cy="12" r="1.8" />
      <circle cx="19" cy="12" r="1.8" />
    </svg>
  );
}
