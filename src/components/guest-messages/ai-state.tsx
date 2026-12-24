"use client";

/**
 * 메시지함 ① — 「AI 켜짐 ▾」 · 답장 칸 위 상태 줄 · 출처 줄 · 근거 칩 · 근거 글. `/admin` · `/mobile` 공용. docs/product/51 §6-2a.
 * 판정은 `ai-state-model.ts`(순수) · 권한은 서버(`getConversationAiView().canToggle` · 끄기/켜기 액션이 다시 본다).
 */

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useTransition, type ReactNode } from "react";
import {
  getConversationAiView,
  getEvidenceText,
  type ConversationAiToggleResult,
  pauseConversationAi,
  resumeConversationAi,
} from "@/actions/guest-conversation-ai";
import { Yura } from "@/components/ai/yura";
import { fill, type GmCopy } from "@/components/guest-messages/gm-format";
import { aiStatusOf, evidenceChipLabel, highlightUsed, type SourceLine } from "@/components/guest-messages/ai-state-model";
import { BottomSheet } from "@/components/shell/bottom-sheet";
import type { ConversationAiView, KbEvidenceText } from "@/lib/ai/conversation-ai-view";
import type { EvidenceChip, MessageProvenance } from "@/lib/ai/provenance-types";
import { haptic } from "@/lib/haptics";

type AiCopy = GmCopy["aiState"];

/** 근거 칩을 눌렀을 때 넘기는 것 — 칩 + 그 답(원문 · 번역, 강조 판정용). */
export type EvidenceOpen = { chip: EvidenceChip; sentTexts: string[] };

export type ConversationAi = {
  view: ConversationAiView | null;
  provenance: ReadonlyMap<string, MessageProvenance>;
  pending: boolean;
  pause: () => void;
  resume: () => void;
};

/** 대화 AI 상태 읽기 + 끄기 · 켜기. `refreshKey` 가 바뀌면(새 메시지 등) 다시 읽는다. */
export function useConversationAi(
  conversationId: string | null,
  refreshKey: string,
  copy: AiCopy,
  notify: (message: string) => void,
): ConversationAi {
  const [state, setState] = useState<{ id: string; view: ConversationAiView } | null>(null);
  const [pending, startTransition] = useTransition();
  const current = useRef(conversationId);
  // 가장 마지막에 시작한 읽기만 반영한다. 끄기/켜기 중인 **그 대화**의 읽기 결과는 버리고(늦게 온 옛 값이 덮지 않게),
  // 버린 게 있으면 끝난 뒤 한 번 다시 읽는다. 다른 대화로 옮겨 간 읽기는 막지 않는다.
  const seq = useRef(0);
  const togglingId = useRef<string | null>(null);
  const dropped = useRef(false);

  const load = useCallback((id: string) => {
    const mine = ++seq.current;
    getConversationAiView(id).then(
      (result) => {
        if (current.current !== id) return;
        if (mine !== seq.current || togglingId.current === id) {
          if (togglingId.current === id) dropped.current = true;
          return;
        }
        if (result.ok) setState({ id, view: result.view });
      },
      () => {},
    );
  }, []);

  useEffect(() => {
    current.current = conversationId;
    if (conversationId) load(conversationId);
  }, [conversationId, refreshKey, load]);

  const view = state && state.id === conversationId ? state.view : null;
  const provenance = useMemo(
    () => new Map((view?.provenance ?? []).map((row) => [row.messageId, row] as const)),
    [view],
  );

  const toggle = useCallback(
    (nextPaused: boolean) => {
      if (!conversationId || !view?.canToggle || togglingId.current) return;
      togglingId.current = conversationId;
      dropped.current = false;
      seq.current += 1;
      const patch = (paused: boolean, pausedByName: string | null) =>
        setState((prev) =>
          prev && prev.id === conversationId ? { id: conversationId, view: { ...prev.view, paused, pausedByName } } : prev,
        );
      const beforeName = view.pausedByName;
      patch(nextPaused, null);
      startTransition(async () => {
        // 액션이 던져도(네트워크 · 500) 실패로 접는다 — 오류 경계로 올라가 메시지함이 통째로 바뀌지 않게.
        let result: ConversationAiToggleResult;
        try {
          result = nextPaused ? await pauseConversationAi(conversationId) : await resumeConversationAi(conversationId);
        } catch {
          result = { ok: false, error: "failed" };
        }
        const missed = dropped.current;
        togglingId.current = null;
        dropped.current = false;
        if (result.ok) {
          haptic("success");
          if (current.current === conversationId) notify(nextPaused ? copy.turnedOff : copy.turnedOn);
        } else {
          // 지금 상태 위에서 이 칸만 되돌린다 — 옛 view 통째로 덮지 않는다(다른 대화면 patch 가 아무것도 안 함).
          patch(!nextPaused, beforeName);
          if (current.current === conversationId) notify(copy.toggleFailed);
        }
        if ((result.ok || missed) && current.current === conversationId) load(conversationId);
      });
    },
    [conversationId, view, copy, notify, load],
  );

  return { view, provenance, pending, pause: () => toggle(true), resume: () => toggle(false) };
}

function Chevron() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function CheckMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5 10 17l9-10" />
    </svg>
  );
}

/** 메뉴 두 줄 + 아래 설명(결정 4) — PC 팝오버 · 모바일 시트가 같은 내용. */
export function AiMenuBody({ ai, copy, onDone }: { ai: ConversationAi; copy: AiCopy; onDone: () => void }) {
  const view = ai.view;
  if (!view) return null;
  const disabled = !view.canToggle || ai.pending;
  const pick = (paused: boolean) => {
    if (disabled) return;
    if (paused !== view.paused) (paused ? ai.pause : ai.resume)();
    onDone();
  };
  return (
    <>
      <div role="menu" aria-label={copy.menuAria} className="gm-aimenu">
        {([false, true] as const).map((paused) => (
          <button
            key={String(paused)}
            type="button"
            role="menuitemradio"
            aria-checked={view.paused === paused}
            aria-disabled={disabled || undefined}
            className="gm-pop__item gm-aimenu__item"
            onClick={() => pick(paused)}
          >
            <span>{paused ? copy.menuOff : copy.menuOn}</span>
            {view.paused === paused ? <CheckMark /> : null}
          </button>
        ))}
      </div>
      <div className="gm-aimenu__foot">
        {view.paused && view.pausedByName ? <span>{fill(copy.pausedBy, { name: view.pausedByName })}</span> : null}
        <span>{view.canToggle ? copy.whoCan : view.supportView ? copy.supportViewOnly : copy.viewOnly}</span>
      </div>
    </>
  );
}

/** 「● AI 켜짐 ▾」(결정 3) — PC 는 이름 옆 팝오버, 모바일은 이름 아래 작은 줄 + 시트. */
export function AiToggle({ ai, copy, variant }: { ai: ConversationAi; copy: AiCopy; variant: "pc" | "phone" }) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open || variant !== "pc") return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onDown = (event: MouseEvent) => {
      if (wrap.current && !wrap.current.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousedown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousedown", onDown);
    };
  }, [open, variant]);

  if (!ai.view) return null;
  const on = !ai.view.paused;
  const trigger = (
    <button
      type="button"
      className="gm-aichip"
      data-on={on ? "" : undefined}
      aria-haspopup={variant === "pc" ? "menu" : "dialog"}
      aria-expanded={open}
      aria-label={`${copy.menuAria}: ${on ? copy.on : copy.off}`}
      title={on ? copy.on : copy.off}
      onClick={() => setOpen((value) => !value)}
    >
      <span className="gm-aichip__dot" aria-hidden="true" />
      <span className="gm-aichip__label">{on ? copy.on : copy.off}</span>
      <Chevron />
    </button>
  );

  if (variant === "phone") {
    return (
      <>
        {trigger}
        {open ? (
          <BottomSheet ariaLabel={copy.menuAria} onClose={() => setOpen(false)}>
            <div className="gm-aisheet">
              <AiMenuBody ai={ai} copy={copy} onDone={() => setOpen(false)} />
            </div>
          </BottomSheet>
        ) : null}
      </>
    );
  }
  return (
    <span className="gm-aitoggle" ref={wrap}>
      {trigger}
      {open ? (
        <div className="gm-pop gm-pop--ai">
          <AiMenuBody ai={ai} copy={copy} onDone={() => setOpen(false)} />
        </div>
      ) : null}
    </span>
  );
}

/** 답장 칸 위 상태 한 줄(결정 6 · 7). 상태가 없으면 아무것도 그리지 않는다. */
export function AiStatusLine({
  ai,
  copy,
  handoffHref,
}: {
  ai: ConversationAi;
  copy: AiCopy;
  /** 「넘긴 일로 가기」 주소 — 화면(admin · mobile)마다 다르다. */
  handoffHref: (id: string) => string;
}) {
  const view = ai.view;
  const status = aiStatusOf(view);
  if (!view || !status) return null;
  let text: ReactNode;
  let action: ReactNode = null;
  if (status === "paused") {
    text = copy.pausedLine;
    if (view.canToggle)
      action = (
        <button type="button" className="ax-link ax-link--ink ax-quiet__act" disabled={ai.pending} onClick={ai.resume}>
          {copy.resume}
        </button>
      );
  } else if (status === "human_active") {
    text = view.humanActive?.name ? fill(copy.humanActive, { name: view.humanActive.name }) : copy.humanActiveNoName;
  } else if (status === "no_evidence") {
    text = copy.noEvidence;
    if (view.handoff)
      action = (
        <a className="ax-link ax-link--ink ax-quiet__act" href={handoffHref(view.handoff.id)}>
          {copy.goHandoff}
        </a>
      );
  } else {
    return (
      <div className="ax-quiet gm-aistatus" role="status">
        <span className="ax-yura" aria-hidden="true">
          <Yura state="idle" size={28} />
        </span>
        <div className="ax-quiet__text">
          {copy.kbEmptyTitle}
          <span>{copy.kbEmptyBody}</span>
        </div>
      </div>
    );
  }
  return (
    <div className="gm-aistatus gm-aistatus--line" role="status" data-status={status}>
      <span className="gm-aichip__dot" aria-hidden="true" data-on={status === "paused" ? undefined : ""} />
      <span className="gm-aistatus__text">{text}</span>
      {action}
    </div>
  );
}

/** 근거 칩 줄(결정 1 · 2) — 지운 항목은 흐리게, 그래도 눌러서 기록을 볼 수 있다. */
export function EvidenceChips({
  chips,
  copy,
  onOpen,
}: {
  chips: readonly EvidenceChip[];
  copy: AiCopy;
  onOpen?: (chip: EvidenceChip) => void;
}) {
  if (chips.length === 0) return null;
  return (
    <span className="gm-evchips" role="group" aria-label={copy.evidenceAria}>
      {chips.map((chip) =>
        onOpen ? (
          <button
            key={chip.id}
            type="button"
            className="gm-evchip"
            data-deleted={chip.deleted ? "" : undefined}
            onClick={() => onOpen(chip)}
          >
            <span className="gm-evchip__label">{evidenceChipLabel(chip, copy)}</span>
          </button>
        ) : (
          <span key={chip.id} className="gm-evchip" data-deleted={chip.deleted ? "" : undefined}>
            <span className="gm-evchip__label">{evidenceChipLabel(chip, copy)}</span>
          </span>
        ),
      )}
    </span>
  );
}

/** 보낸 AI 답 아래 「이 주제 끄기」(51d) — 바꿀 수 있는 사람에게만 화면이 값을 넣는다. 없으면 아무것도 그리지 않는다. */
export type AutoTopicOff = { label: string; aria: string; topics: ReadonlySet<string>; pending: boolean; turnOff: (topicKey: string, name: string) => void };
export const AutoTopicOffContext = createContext<AutoTopicOff | null>(null);

function TopicOffLink({ chips }: { chips: readonly EvidenceChip[] }) {
  const off = useContext(AutoTopicOffContext);
  const topic = off ? chips.find((chip) => chip.kind === "kb" && off.topics.has(chip.topicKey)) : undefined;
  if (!off || !topic) return null;
  return (
    <span>
      <button type="button" className="gm-link" aria-label={off.aria.replace("{topic}", topic.name)} disabled={off.pending} onClick={() => off.turnOff(topic.topicKey, topic.name)}>
        {off.label}
      </button>
    </span>
  );
}

/**
 * 말풍선 아래 회색 출처 글(결정 2) — 「·」 구분은 부모 `.gm-sep-list` 가 그린다.
 * 근거 칩은 이 줄에 넣지 않는다 — 바로 아래 자기 줄(`SourceChipsRow`)이라 좁은 폰 · 긴 일본어에서도 줄 끝이 잘리지 않는다.
 */
export function SourceFoot({ line, copy, autoLabel }: { line: SourceLine; copy: AiCopy; autoLabel: string }) {
  switch (line.kind) {
    case "auto":
      return <span>{autoLabel}</span>;
    case "ai_auto":
      return (
        <>
          <span>{copy.srcAiAuto}</span>
          <TopicOffLink chips={line.chips} />
        </>
      );
    case "ai_draft":
      return (
        <>
          {line.name ? <span>{line.name}</span> : null}
          <span>{copy.srcAiDraft}</span>
        </>
      );
    case "staff":
      return <span>{line.name}</span>;
    default:
      return null;
  }
}

/** 출처 줄 아래 근거 칩 줄 — AI 가 쓴 답에만. 칩이 없으면 그리지 않는다. */
export function SourceChipsRow({
  line,
  copy,
  onOpenChip,
  referenceConflict = false,
}: {
  line: SourceLine;
  copy: AiCopy;
  onOpenChip?: (chip: EvidenceChip) => void;
  /** 승인 KB 답을 썼지만 참고 자료가 다르게 말함 — 칩 줄 끝에 「자료와 다름」(KB 가 이김, 51a E2-c). */
  referenceConflict?: boolean;
}) {
  if (line.kind !== "ai_auto" && line.kind !== "ai_draft") return null;
  if (line.chips.length === 0 && !referenceConflict) return null;
  return (
    <span className="gm-evrow">
      <EvidenceChips chips={line.chips} copy={copy} onOpen={onOpenChip} />
      {referenceConflict ? (
        <span className="gm-evconflict" title={copy.referenceConflictHint}>
          {copy.referenceConflict}
          <span className="sr-only">{` — ${copy.referenceConflictHint}`}</span>
        </span>
      ) : null}
    </span>
  );
}

/**
 * 근거 칸 — PC 오른쪽 칸 · 모바일 시트 공용. KB 칩은 항목 글(쓰인 부분 옅은 보라, 결정 1),
 * 참고 자료 칩은 자료 이름 · 쪽만 — 대목 원문은 직원에게 보이지 않고 지식베이스 › 참고 자료(관리자 · 매니저)에서 본다.
 */
export function EvidenceView({
  open,
  copy,
  referenceHref,
}: {
  open: EvidenceOpen;
  copy: AiCopy;
  /** PC 만 — 자료 칩에서 지식베이스 참고 자료 보기로 가는 주소. 없으면 안내 글만. */
  referenceHref?: (sourceId: string) => string;
}) {
  if (open.chip.kind === "reference") return <ReferenceEvidenceView open={open} copy={copy} referenceHref={referenceHref} />;
  return <KbEvidenceView open={open} copy={copy} />;
}

function ReferenceEvidenceView({
  open,
  copy,
  referenceHref,
}: {
  open: EvidenceOpen;
  copy: AiCopy;
  referenceHref?: (sourceId: string) => string;
}) {
  const { chip } = open;
  return (
    <div className="gm-ev">
      <span className="gm-panel__kicker">
        {copy.evidenceTitle} · {copy.scope[chip.scope]}
      </span>
      <h2 className="gm-panel__title">{evidenceChipLabel(chip, copy)}</h2>
      {chip.deleted ? <p className="gm-ev__note">{copy.evidenceDeleted}</p> : null}
      <p className="gm-ev__note">{copy.refEvidenceNote}</p>
      {referenceHref && chip.sourceId && !chip.deleted ? (
        <p className="gm-ev__note">
          <a className="gm-link" href={referenceHref(chip.sourceId)}>
            {copy.refEvidenceOpen}
          </a>
        </p>
      ) : (
        <p className="gm-ev__note">{copy.refEvidenceLocked}</p>
      )}
    </div>
  );
}

function KbEvidenceView({ open, copy }: { open: EvidenceOpen; copy: AiCopy }) {
  const [state, setState] = useState<{ id: string; item: KbEvidenceText | null; failed: boolean } | null>(null);
  const id = open.chip.id;

  useEffect(() => {
    let alive = true;
    void getEvidenceText(id).then((result) => {
      if (!alive) return;
      setState(result.ok ? { id, item: result.item, failed: false } : { id, item: null, failed: result.error !== "not_found" });
    });
    return () => {
      alive = false;
    };
  }, [id]);

  const loaded = state && state.id === id ? state : null;
  const parts = useMemo(
    () => (loaded?.item?.body ? highlightUsed(loaded.item.body, open.sentTexts) : []),
    [loaded, open.sentTexts],
  );
  // 지워짐 = 항목이 아예 없음(not_found). 남아 있지만 승인 상태가 아니면(초안 · 보관) 「지금은 쓰지 않음」.
  // 칩의 흐림(`chip.deleted`)은 「지금 승인 항목 아님」이라 둘을 못 가른다 — 글을 읽은 서버 답이 기준.
  const deleted = loaded !== null && !loaded.item && !loaded.failed;
  const inactive = loaded?.item ? !loaded.item.inUse : false;

  return (
    <div className="gm-ev">
      <span className="gm-panel__kicker">
        {copy.evidenceTitle} · {copy.scope[open.chip.scope]}
      </span>
      <h2 className="gm-panel__title">{evidenceChipLabel(open.chip, copy)}</h2>
      {deleted ? <p className="gm-ev__note">{copy.evidenceDeleted}</p> : null}
      {inactive ? <p className="gm-ev__note">{copy.evidenceInactive}</p> : null}
      {!loaded ? (
        <p className="gm-ev__note" aria-busy="true">
          {copy.evidenceLoading}
        </p>
      ) : loaded.failed ? (
        <p className="gm-ev__note">{copy.evidenceFailed}</p>
      ) : loaded.item && !loaded.item.body ? (
        <p className="gm-ev__note">{copy.evidenceEmpty}</p>
      ) : parts.length > 0 ? (
        <>
          <p className="gm-ev__body">
            {parts.map((part, index) =>
              part.used ? (
                <mark key={index} className="gm-ev__used">
                  {part.text}
                </mark>
              ) : (
                <span key={index}>{part.text}</span>
              ),
            )}
          </p>
          {parts.some((part) => part.used) ? <p className="gm-ev__note">{copy.evidenceUsed}</p> : null}
        </>
      ) : null}
    </div>
  );
}

/** 모바일 · 폴드 · 태블릿 — 근거 글은 공용 시트로(51 §6-2a 결정 1). */
export function EvidenceSheet({ open, copy, onClose }: { open: EvidenceOpen | null; copy: AiCopy; onClose: () => void }) {
  if (!open) return null;
  return (
    <BottomSheet ariaLabel={copy.evidenceTitle} onClose={onClose}>
      <div className="gm-evsheet">
        <EvidenceView key={open.chip.id} open={open} copy={copy} />
      </div>
    </BottomSheet>
  );
}
