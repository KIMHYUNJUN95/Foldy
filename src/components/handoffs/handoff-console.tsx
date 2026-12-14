"use client";

/**
 * 「넘긴 일」 PC 콘솔(/admin/handoffs) — 세 칸: 목록(출처 · 건물 · 세 묶음 + 끝난 일 접기) | 대화(넘긴 이유 띠 · 대화 · 보내고 닫기) | 예약 패널.
 * docs/product/51a §9 · 시안 ② R. 메시지함 콘솔(.gm-console) 모양을 그대로 쓴다 — 세로 구분선 없이 바탕색으로 칸을 나눈다.
 */

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AdmDropdown } from "@/components/admin/shared/adm-dropdown";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { ReservationPanel } from "@/components/admin/messages/messages-console";
import { useBuildingName } from "@/components/shared/building-names";
import { GuestLocalTime, type WorldClockCopy } from "@/components/shared/guest-local-time";
import { Composer, InboxError, ThreadMessages, ThreadMetaLine, useNow } from "@/components/guest-messages/gm-parts";
import type { GmCopy } from "@/components/guest-messages/gm-format";
import { useThread } from "@/components/guest-messages/use-thread";
import { NewMessagesPill, useThreadFollow } from "@/components/guest-messages/thread-follow";
import { TaskCreateForm, type TaskCategoryCopy } from "@/components/guest-messages/task-create";
import {
  ChevronGlyph,
  HandoffBand,
  HandoffClosePicker,
  HandoffEmpty,
  HandoffRowBody,
  HandoffSectionHead,
  LearnSwitch,
  useHandoffQueue,
  useSendAndClose,
} from "@/components/handoffs/handoff-parts";
import {
  HANDOFF_FILTER_ALL,
  HANDOFF_GROUPS,
  buildingsOf,
  handoffErrorText,
  sendAndCloseToast,
  initialSelection,
  sectionsOf,
  type HandoffCopy,
} from "@/components/handoffs/handoff-view";
import { fill } from "@/components/guest-messages/gm-format";
import type { InboxThread } from "@/lib/guest-messages/inbox-model";
import type { LinkTargetType } from "@/lib/guest-messages/task-link-model";
import type { HandoffItem, HandoffQueue } from "@/lib/ai-handoffs/types";

export function HandoffConsole({
  organizationId,
  copy,
  gmCopy,
  clockCopy,
  locale,
  initial,
  requestedId,
  initialThread,
  myName,
  aiEnabled,
  canManage,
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
  initial: HandoffQueue | null;
  requestedId: string | null;
  /** 처음 고른 일의 대화(서버가 같이 읽음) — 없으면 고를 때 읽는다. */
  initialThread: InboxThread | null;
  myName: string | null;
  aiEnabled: boolean;
  canManage: boolean;
  canSeeAccessCodes: boolean;
  taskKinds: LinkTargetType[];
  taskCategoryCopy: TaskCategoryCopy;
  /** 지원 보기 세션 — 읽기만(맡기 · 넘겨받기 · 닫기 · 답장 · 업무 만들기 없음). 서버도 쓰기를 막는다. */
  readOnly?: boolean;
}) {
  const router = useRouter();
  const now = useNow(30_000);
  const buildingName = useBuildingName();
  const { toast, showToast, showActionToast, dismiss, setPaused } = useAdminToast();
  const hq = useHandoffQueue({
    initial,
    copy,
    myName,
    readOnly,
    notify: (message, action) => (action ? showActionToast(message, action) : showToast(message)),
  });
  const [source, setSource] = useState(HANDOFF_FILTER_ALL);
  const [building, setBuilding] = useState(HANDOFF_FILTER_ALL);
  const [doneOpen, setDoneOpen] = useState(false);
  const [selected, setSelected] = useState<string | null>(() => initialSelection(initial, requestedId));
  const sections = useMemo(() => sectionsOf(hq.queue, { source, building }), [hq.queue, source, building]);
  const buildings = useMemo(() => buildingsOf(hq.queue), [hq.queue]);
  const item = selected ? hq.findItem(selected) : null;

  const choose = (id: string) => {
    setSelected(id);
    // 주소만 바꾼다(새로고침 · 알림 링크가 같은 일을 연다) — 서버를 다시 읽지 않는다.
    window.history.replaceState(null, "", `/admin/handoffs?handoff=${id}`);
  };

  const total = sections.unclaimed.length + sections.mine.length + sections.others.length;
  const isEmpty = hq.queue !== null && total === 0 && sections.done.length === 0;
  const groupLabel = { unclaimed: copy.groupUnclaimed, mine: copy.groupMine, others: copy.groupOthers } as const;

  const row = (entry: HandoffItem) => (
    <div className="row-collapse" key={entry.id} data-leaving={hq.leaving.has(entry.id) ? "" : undefined}>
      <div>
        <button type="button" className="gm-row" aria-current={entry.id === selected ? "true" : undefined} onClick={() => choose(entry.id)}>
          <HandoffRowBody item={entry} now={now} locale={locale} copy={copy} />
        </button>
      </div>
    </div>
  );

  return (
    <div className="gm-console">
      <section className="gm-console__list" aria-label={copy.title}>
        <div className="gm-filters">
          <AdmDropdown
            ariaLabel={copy.filterSource}
            value={source}
            options={[
              { value: HANDOFF_FILTER_ALL, label: copy.filterAll },
              { value: "guest_message", label: copy.sources.guest_message },
              { value: "pricing", label: copy.sources.pricing },
              { value: "checkin", label: copy.sources.checkin },
            ]}
            onChange={setSource}
          />
          <AdmDropdown
            ariaLabel={copy.filterBuilding}
            value={building}
            options={[
              { value: HANDOFF_FILTER_ALL, label: copy.filterAllBuildings },
              ...buildings.map((entry) => ({ value: entry.key, label: buildingName(entry.name) })),
            ]}
            onChange={setBuilding}
          />
        </div>
        <div className="gm-scroll">
          {hq.queue && hq.loadFailed ? <InboxError copy={gmCopy} onRetry={() => void hq.refresh()} /> : null}
          {!hq.queue ? (
            <InboxError copy={gmCopy} onRetry={() => void hq.refresh()} />
          ) : isEmpty ? (
            <HandoffEmpty copy={copy} aiEnabled={aiEnabled} canManage={canManage} messagesHref="/admin/messages" settingsHref="/admin/messages?tab=settings" />
          ) : (
            <>
              {HANDOFF_GROUPS.map((group) =>
                sections[group].length > 0 ? (
                  <HandoffGroupBlock key={group} label={groupLabel[group]} items={sections[group]} render={row} />
                ) : null,
              )}
              {sections.done.length > 0 ? (
                <>
                  <button type="button" className="hf-fold" aria-expanded={doneOpen} onClick={() => setDoneOpen((open) => !open)}>
                    <ChevronGlyph />
                    {copy.groupDone} {sections.done.length} · {copy.doneRange}
                  </button>
                  {doneOpen ? sections.done.map(row) : null}
                </>
              ) : null}
            </>
          )}
        </div>
      </section>

      {item ? (
        <HandoffThreadPane
          key={item.id}
          organizationId={organizationId}
          item={item}
          copy={copy}
          gmCopy={gmCopy}
          clockCopy={clockCopy}
          locale={locale}
          now={now}
          initialThread={initialThread}
          hq={hq}
          canManage={canManage}
          canSeeAccessCodes={canSeeAccessCodes}
          taskKinds={readOnly ? NO_TASK_KINDS : taskKinds}
          taskCategoryCopy={taskCategoryCopy}
          readOnly={readOnly}
          notify={(message) => showToast(message)}
          onRefreshServer={() => router.refresh()}
        />
      ) : (
        <>
          <section className="gm-console__thread" aria-label={gmCopy.threadLabel}>
            <p className="gm-empty">{isEmpty ? "" : copy.selectPrompt}</p>
          </section>
          <aside className="gm-console__panel" aria-label={gmCopy.panelLabel} />
        </>
      )}
      {toast ? <AdminToast key={toast.id} message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} /> : null}
    </div>
  );
}

function HandoffGroupBlock({ label, items, render }: { label: string; items: HandoffItem[]; render: (item: HandoffItem) => React.ReactNode }) {
  return (
    <>
      <HandoffSectionHead label={label} count={items.length} />
      {items.map(render)}
    </>
  );
}

type Hq = ReturnType<typeof useHandoffQueue>;

function HandoffThreadPane({
  organizationId,
  item,
  copy,
  gmCopy,
  clockCopy,
  locale,
  now,
  initialThread,
  hq,
  canManage,
  canSeeAccessCodes,
  taskKinds,
  taskCategoryCopy,
  readOnly,
  notify,
  onRefreshServer,
}: {
  organizationId: string;
  item: HandoffItem;
  copy: HandoffCopy;
  gmCopy: GmCopy;
  clockCopy: WorldClockCopy;
  locale: string;
  now: Date;
  initialThread: InboxThread | null;
  hq: Hq;
  canManage: boolean;
  canSeeAccessCodes: boolean;
  taskKinds: LinkTargetType[];
  taskCategoryCopy: TaskCategoryCopy;
  readOnly: boolean;
  notify: (message: string) => void;
  onRefreshServer: () => void;
}) {
  const controller = useThread(item.conversationId, initialThread);
  const thread = controller.thread;
  const follow = useThreadFollow(thread);
  const [popover, setPopover] = useState<"none" | "close" | "take">("none");
  const [taskKind, setTaskKind] = useState<LinkTargetType | null>(null);
  const [learn, setLearn] = useState(item.suggestSaveAsKb);
  const [sendFailed, setSendFailed] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);
  const markSeen = hq.markSeen;
  useEffect(() => {
    markSeen(item);
  }, [item, markSeen]);

  useEffect(() => {
    if (popover === "none") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setPopover("none");
    };
    const onDown = (event: PointerEvent) => {
      if (popRef.current && !popRef.current.contains(event.target as Node)) setPopover("none");
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onDown);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onDown);
    };
  }, [popover]);

  const sendReply = useSendAndClose({
    handoffId: item.id,
    learn,
    onStart: () => setSendFailed(false),
    onDone: (done) => {
      const toast = sendAndCloseToast(done, copy);
      if (done.closed) hq.settleClosed(done.item, toast.message, done.closedIds);
      else {
        // 답장은 나갔지만 그 사이 남이 가져갔거나 닫았다 — 되돌리기 없이 알리고 큐를 다시 읽는다.
        notify(toast.message);
        void hq.refresh();
      }
    },
    onSendFailed: () => setSendFailed(true),
    onRejected: (error) => {
      notify(handoffErrorText(error, copy));
      void hq.refresh();
    },
  });

  const race = hq.race?.id === item.id ? hq.race.name : null;
  const open = item.group !== "done";
  const taskButton =
    taskKinds.length > 0 && thread ? (
      <button type="button" className="gm-btn" onClick={() => setTaskKind(taskKinds[0])}>
        {copy.createTask}
      </button>
    ) : null;

  const submitClose = async (reason: Parameters<typeof hq.close>[1], note: string) => {
    const error = await hq.close(item.id, reason, note);
    if (!error) setPopover("none");
    return error;
  };

  const actions = !open || readOnly ? null : item.group === "unclaimed" ? (
    <div ref={popRef} className="hf-band__actions">
      <button type="button" className="gm-btn" aria-haspopup="dialog" aria-expanded={popover === "close"} onClick={() => setPopover((p) => (p === "close" ? "none" : "close"))}>
        {copy.close}
      </button>
      {taskButton}
      <button type="button" className="gm-btn gm-btn--primary" disabled={hq.pending} onClick={() => hq.claim(item.id)}>
        {copy.claim}
      </button>
      {popover === "close" ? <ClosePopover copy={copy} pending={hq.pending} onSubmit={(reason, note) => submitClose(reason, note)} /> : null}
    </div>
  ) : item.group === "mine" ? (
    <div ref={popRef} className="hf-band__actions">
      <button type="button" className="gm-btn" aria-haspopup="dialog" aria-expanded={popover === "close"} onClick={() => setPopover((p) => (p === "close" ? "none" : "close"))}>
        {copy.close}
      </button>
      {taskButton}
      {popover === "close" ? <ClosePopover copy={copy} pending={hq.pending} onSubmit={(reason, note) => submitClose(reason, note)} /> : null}
    </div>
  ) : (
    <div ref={popRef} className="hf-band__actions">
      {taskButton}
      <button type="button" className="gm-btn gm-btn--primary" aria-haspopup="dialog" aria-expanded={popover === "take"} onClick={() => setPopover((p) => (p === "take" ? "none" : "take"))}>
        {copy.takeOver}
      </button>
      {popover === "take" ? (
        <div className="gm-pop hf-pop" role="dialog" aria-label={copy.takeOver}>
          <p className="gm-pop__title">{fill(copy.takeQuestion, { name: item.assignedToName ?? copy.someone })}</p>
          <div className="hf-close__go">
            <button type="button" className="gm-btn" onClick={() => setPopover("none")}>
              {copy.takeCancel}
            </button>
            <button type="button" className="gm-btn gm-btn--primary" disabled={hq.pending} onClick={() => hq.takeOver(item.id, () => setPopover("none"))}>
              {copy.takeGo}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );

  return (
    <>
      <section className="gm-console__thread" aria-label={gmCopy.threadLabel}>
        {!item.conversationId ? (
          <>
            <HandoffBand item={item} now={now} locale={locale} copy={copy} race={race} actions={actions} />
            <p className="gm-empty">{copy.noConversation}</p>
          </>
        ) : !thread ? (
          controller.error ? (
            <InboxError copy={gmCopy} onRetry={controller.refresh} />
          ) : (
            <p className="gm-empty" aria-busy="true">
              {gmCopy.loading}
            </p>
          )
        ) : (
          <>
            <div className="gm-thead">
              <div className="gm-thead__who">
                <b className="gm-thead__name">{thread.conversation.guestName || item.guestName || copy.guestFallback}</b>
                <ThreadMetaLine row={thread.conversation} copy={gmCopy} locale={locale} now={now} />
                <GuestLocalTime className="gm-thead__local" copy={clockCopy} country={thread.reservation.guestCountry} compact />
              </div>
            </div>
            <HandoffBand item={item} now={now} locale={locale} copy={copy} race={race} actions={actions} sendFailed={sendFailed} />
            <div className="gm-tbody">
              <ThreadMessages
                thread={thread}
                copy={gmCopy}
                locale={locale}
                canReply={item.group === "mine" && !readOnly}
                translateAll={false}
                notify={(message) => notify(message)}
                onChanged={controller.refresh}
                surface="admin"
                endRef={follow.endRef}
              />
            </div>
            <div className="gm-tfoot">
              <NewMessagesPill count={follow.unseen} copy={gmCopy} onJump={follow.jump} />
              {readOnly ? (
                <p className="hf-foothint">{copy.supportReadOnly}</p>
              ) : item.group === "mine" ? (
                <>
                  <LearnSwitch checked={learn} onChange={setLearn} copy={copy} />
                  <Composer
                    key={thread.conversation.id}
                    organizationId={organizationId}
                    thread={thread}
                    copy={gmCopy}
                    clockCopy={clockCopy}
                    locale={locale}
                    canReply
                    variant="pc"
                    notify={(message) => notify(message)}
                    onSent={() => {
                      follow.follow();
                      controller.refresh();
                    }}
                    sendReply={sendReply}
                    sendLabel={copy.sendClose}
                  />
                </>
              ) : (
                <p className="hf-foothint">
                  {item.group === "unclaimed"
                    ? copy.claimHint
                    : item.group === "others"
                      ? fill(copy.takeHint, { name: item.assignedToName ?? copy.someone })
                      : fill(copy.doneBy, { reason: copy.closeReasons[item.closeReason ?? "already_replied"], name: item.resolvedByName ?? copy.someone })}
                </p>
              )}
            </div>
          </>
        )}
      </section>
      {thread && taskKind ? (
        <aside className="gm-console__panel gm-console__panel--task" aria-label={gmCopy.taskMake}>
          <TaskCreateForm
            key={thread.conversation.id}
            thread={thread}
            kind={taskKind}
            kinds={taskKinds}
            onKindChange={setTaskKind}
            pickedIds={EMPTY_PICKED}
            copy={gmCopy}
            locale={locale}
            categoryCopy={taskCategoryCopy}
            variant="pc"
            onClose={() => setTaskKind(null)}
            onBackgroundError={(message) => notify(message)}
            onCreated={(result) => {
              notify(result.linkFailed ? gmCopy.taskLinkFailed : fill(gmCopy.taskCreated, { kind: gmCopy.taskKind[result.kind] }));
              setTaskKind(null);
              controller.refresh();
              onRefreshServer();
            }}
          />
        </aside>
      ) : thread ? (
        <ReservationPanel
          key={thread.conversation.id}
          thread={thread}
          copy={gmCopy}
          locale={locale}
          now={now}
          canPause={item.group === "mine" && !readOnly}
          canManage={canManage && !readOnly}
          canSeeAccessCodes={canSeeAccessCodes}
          notify={(message) => notify(message)}
          taskKinds={taskKinds}
          onPickTask={setTaskKind}
          similar={[]}
        />
      ) : (
        <aside className="gm-console__panel" aria-label={gmCopy.panelLabel} />
      )}
    </>
  );
}

const EMPTY_PICKED: ReadonlySet<string> = new Set();
const NO_TASK_KINDS: LinkTargetType[] = [];

function ClosePopover({
  copy,
  pending,
  onSubmit,
}: {
  copy: HandoffCopy;
  pending: boolean;
  onSubmit: Parameters<typeof HandoffClosePicker>[0]["onSubmit"];
}) {
  return (
    <div className="gm-pop hf-pop" role="dialog" aria-label={copy.closeTitle}>
      <p className="gm-pop__title">{copy.closeTitle}</p>
      <HandoffClosePicker copy={copy} pending={pending} onSubmit={onSubmit} />
    </div>
  );
}
