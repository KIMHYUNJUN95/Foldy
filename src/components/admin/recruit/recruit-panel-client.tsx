"use client";

import { useEffect, useEffectEvent, useRef, useState, useTransition, type ReactNode, type RefObject } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Eye, MoveRight, Printer, Trash2, X } from "lucide-react";
import { AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { adminActionErrorMessage, type AdminActionErrorCopy } from "@/components/admin/shared/admin-action-error";
import {
  deleteApplication,
  openApplicationResume,
  saveApplicationNote,
  setApplicationStatus,
} from "@/app/admin/recruit/actions";
import type { Dictionary } from "@/lib/i18n";
import type { ApplicationDetail } from "@/lib/recruit/applications";
import { createNoteSaveQueue } from "@/lib/recruit/note";
import { recruitCloseHref } from "@/lib/recruit/search";
import { nextStatusOf, prevStatusOf } from "@/lib/recruit/status";
import { haptic } from "@/lib/haptics";

/**
 * 상세 패널의 대화형 부분 — 화이트 리디자인(2026-10-14, 시안 Recruit-PC · RecruitDetail-PC · RecruitDelete-PC).
 * 연락처 한 줄(가림 토글) · 검토 메모(칸을 떠날 때 저장) · 아래 [되돌리기][다음 단계] · 위 인쇄 · 삭제(확인 창).
 * 패널 자체는 서버 컴포넌트라 여기만 클라이언트로 갈라 둔다. 도메인 계약: docs/product/30-recruit-workflow.md
 */

/**
 * 전화번호는 뒤 4자리만 보인다 — 목록 검색이 뒷자리로 찾고, 본인 확인 통화도 뒷자리로 대조한다.
 * 앞자리 모양(하이픈 자리 · 길이)도 드러내지 않는다(2026-12-03 — 예전엔 `•••-••••-` 로 일본 휴대폰 꼴을 그대로 보였다).
 */
function maskPhone(value: string): string {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 5) return "••••";
  return `•••• ${digits.slice(-4)}`;
}

/** 지원서 삭제가 끝났다는 신호 — 패널은 곧 사라지므로 토스트는 콘솔이 띄운다(`recruit-console.tsx`). */
export const RECRUIT_DELETED_EVENT = "recruit:deleted";

/** 확인 창 안에서 Tab 이 밖으로 나가지 않게 가둔다(첫 ↔ 마지막 버튼을 돈다). */
function useDialogTabTrap(ref: RefObject<HTMLElement | null>, open: boolean) {
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Tab") return;
      const box = ref.current;
      if (!box) return;
      const items = [...box.querySelectorAll<HTMLElement>("button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])")];
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const inside = active instanceof Node && box.contains(active);
      if (event.shiftKey && (active === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [ref, open]);
}

export function RecruitContactLine({ application, copy }: { application: ApplicationDetail; copy: Dictionary["recruit"] }) {
  // 기본은 가림. 어깨너머 노출을 줄이고, 본 사람이 스스로 열게 한다.
  const [revealed, setRevealed] = useState(false);
  const hasMore = Boolean(application.kakaoId || application.address);
  return (
    <div className="rcw-contact">
      <div className="rcw-contact__row">
        <span className={`num rcw-contact__ph${revealed ? " is-open" : ""}`} key={revealed ? "o" : "m"}>
          {application.phone ? (revealed ? application.phone : maskPhone(application.phone)) : "—"}
        </span>
        {!revealed && hasMore ? <span className="rcw-contact__hint">{copy.wContactHidden}</span> : null}
        <button type="button" className="rcw-link" aria-pressed={revealed} onClick={() => setRevealed((prev) => !prev)}>
          {revealed ? copy.hideContact : copy.revealContact}
        </button>
      </div>
      {revealed && hasMore ? (
        <span className="rcw-contact__more is-open">
          {[application.kakaoId ? `${copy.labelKakao} ${application.kakaoId}` : null, application.address].filter(Boolean).join(" · ")}
        </span>
      ) : null}
    </div>
  );
}

/**
 * 검토 메모 — 이름표 칸. 칸을 떠날 때 바뀌었으면 저장한다(따로 누르는 저장 버튼 없음). 재지원하면 이력에 그대로 뜬다.
 *
 * 2026-12-03 점검 수정:
 * - **남의 새 메모를 덮지 않는다.** 저장할 때 「처음 받은 메모(expected)」를 같이 보내고, 서버 메모가 그 사이 바뀌었으면
 *   서버가 stale 로 거절한다 → 알리고 새로 불러온다.
 * - **고치지 않은 칸은 바깥 변경을 따라간다** — 실시간 갱신 · 새로고침으로 메모가 바뀌면 그 값으로 바꾼다.
 * - **칸을 떠나지 않고 패널을 닫거나 다른 지원자로 넘어가도 저장한다** — 사라질 때(언마운트) · 탭을 닫을 때(pagehide).
 */
export function RecruitNoteField({
  application,
  copy,
}: {
  application: ApplicationDetail;
  copy: Dictionary["recruit"];
}) {
  const router = useRouter();
  const serverNote = application.reviewNote ?? "";
  const [note, setNote] = useState(serverNote);
  const [saved, setSaved] = useState(serverNote);
  const [state, setState] = useState<"idle" | "saving" | "saved" | "failed" | "stale">("idle");
  const [, startTransition] = useTransition();
  /**
   * 저장 줄 — 서버에 있다고 아는 메모(다듬은 값)를 들고, 저장 중에 또 저장하면 앞 저장이 끝난 뒤 보낸다
   * (`src/lib/recruit/note.ts`). 지원자마다 새로 그려지므로(key = id) 한 번만 만든다.
   */
  const [queue] = useState(() =>
    createNoteSaveQueue((value, expected) => saveApplicationNote(application.id, value, expected), serverNote),
  );
  /** 언마운트 · pagehide 때 읽을 최신 값들(렌더 밖에서 읽으므로 ref). */
  const latest = useRef({ note: serverNote, saved: serverNote });
  /** stale 뒤에는 고친 칸이라도 다음 서버 값으로 바꾼다. */
  const [adoptNext, setAdoptNext] = useState(false);

  useEffect(() => {
    latest.current.note = note;
    latest.current.saved = saved;
  }, [note, saved]);

  // 바깥에서 메모가 바뀌었다(실시간 갱신 · 새로고침). 고치지 않은 칸(또는 stale 직후)이면 그 값으로 바꾼다.
  // 렌더 중 상태 맞추기(React 문서의 「이전 prop 저장」 방식) — effect 로 하면 한 번 옛 값이 그려진다.
  const [seenServerNote, setSeenServerNote] = useState(serverNote);
  const [syncedServerNote, setSyncedServerNote] = useState(serverNote);
  // 저장 중에 이미 도착한 서버 값도 충돌 뒤 채택한다. 새로고침이 같은 값을 돌려줄 수 있다.
  if (seenServerNote !== serverNote || (adoptNext && syncedServerNote !== serverNote)) {
    setSeenServerNote(serverNote);
    if ((note === saved && state !== "saving") || adoptNext) {
      setNote(serverNote);
      setSaved(serverNote);
      setSyncedServerNote(serverNote);
      setAdoptNext(false);
    }
  }
  // 「서버에 있다고 아는 값」은 칸이 실제로 따라간 서버 값이다(고치던 칸은 처음 값 그대로 — 그래야 남의 메모를 덮지 않는다).
  useEffect(() => {
    queue.adopt(syncedServerNote);
  }, [queue, syncedServerNote]);

  // pagehide 뒤에도 뒤로 가기로 같은 화면이 돌아올 수 있어 저장 결과를 반영한다.
  const saveOnHide = useEffectEvent(() => persist());
  useEffect(() => {
    /** 화면이 사라질 때 — 결과를 기다릴 곳이 없으니 줄에 세우고 잊는다. 실패해도 서버가 남의 메모는 지킨다. */
    const flush = () => {
      const { note: value, saved: done } = latest.current;
      if (!queue.needsSave(value, done)) return;
      void queue
        .enqueue(value)
        .then((result) => {
          if (result.ok) latest.current.saved = value;
        })
        .catch(() => undefined);
    };
    const onHide = () => saveOnHide();
    window.addEventListener("pagehide", onHide);
    return () => {
      window.removeEventListener("pagehide", onHide);
      flush();
    };
  }, [queue]);

  function persist() {
    if (!queue.needsSave(note, saved)) return;
    const value = note;
    setState("saving");
    startTransition(async () => {
      try {
        const result = await queue.enqueue(value);
        if (result.ok) {
          latest.current.saved = value;
          setSaved(value);
          // 뒤에 줄 선 저장이 남아 있으면 아직 「저장 중」.
          setState(queue.pending === null ? "saved" : "saving");
          return;
        }
        // 뒤에 대기 중인 요청까지 끝나야 마지막 결과를 기준으로 충돌을 해소할 수 있다.
        if (queue.pending !== null) return;
        haptic("error");
        if (result.error === "stale" || result.error === "not_found") {
          setState("stale");
          setAdoptNext(true);
          router.refresh();
          return;
        }
        setState("failed");
      } catch {
        haptic("error");
        setState("failed");
      }
    });
  }

  const statusText =
    state === "saving"
      ? copy.wNoteSaving
      : state === "saved" && note === saved
        ? copy.wNoteSavedShort
        : state === "failed"
          ? copy.noteSaveFailed
          : state === "stale"
            ? copy.noteStale
            : "";

  return (
    <div className="rcw-nf">
      <label className="rcw-nf__l" htmlFor="rcw-note">
        {copy.sectionNote}
      </label>
      <textarea
        id="rcw-note"
        name="reviewNote"
        rows={2}
        value={note}
        maxLength={2000}
        placeholder={copy.wNotePh}
        onChange={(event) => {
          setAdoptNext(false);
          setNote(event.target.value);
          if (state !== "saving") setState("idle");
        }}
        onBlur={persist}
      />
      <span className={`rcw-nf__st${state === "failed" || state === "stale" ? " is-bad" : ""}`} role="status" aria-live="polite">
        {statusText}
      </span>
    </div>
  );
}

/**
 * 이력서 열기 — **누를 때마다 새로 서명한다(2026-12-03).** 렌더 때 서명한 주소는 10분 뒤 죽어서,
 * 패널을 오래 열어 두면 만료 오류 페이지가 떴다. `href` 는 스크립트 전 · 새 탭 열기(가운데 클릭)용 대체값.
 * 팝업 차단을 피하려고 누른 순간 빈 탭을 먼저 열고, 서명이 오면 그 탭의 주소를 바꾼다.
 */
export function RecruitResumeLink({
  applicationId,
  href,
  download,
  className,
  failedLabel,
  children,
}: {
  applicationId: string;
  href: string;
  download?: string | boolean;
  className?: string;
  failedLabel: string;
  children: ReactNode;
}) {
  const { toast, showToast, dismiss } = useAdminToast();
  const [pending, setPending] = useState(false);
  return (
    <>
      <a
        className={className}
        href={href}
        target="_blank"
        rel="noreferrer"
        download={download === true ? "" : download || undefined}
        aria-busy={pending || undefined}
        onClick={(event) => {
          if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
          event.preventDefault();
          if (pending) return;
          const tab = download ? null : window.open("about:blank", "_blank");
          if (tab) tab.opener = null;
          setPending(true);
          void openApplicationResume(applicationId)
            .then((result) => {
              if (!result.ok) throw new Error(result.error);
              if (tab) tab.location.href = result.url;
              else window.location.assign(result.url);
            })
            .catch(() => {
              tab?.close();
              haptic("error");
              showToast(failedLabel);
            })
            .finally(() => setPending(false));
        }}
      >
        {children}
      </a>
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </>
  );
}

export function RecruitPrintIcon({ label }: { label: string }) {
  return (
    <button type="button" className="rcw-ph__ic" aria-label={label} title={label} onClick={() => window.print()}>
      <Printer aria-hidden="true" />
    </button>
  );
}

/**
 * 위 「지원서 보기」 → 가운데 큰 창에 인쇄용 A4 지원서를 그대로 띄운다(2026-10-20). 프린터가 없으면 종이 모양 지원서를
 * 볼 방법이 없었다. 종이는 서버가 그린 `ApplicationPrintSheet variant="screen"` 을 `children` 으로 받는다 — 인쇄 시트와 한 벌이다.
 * 창 안 「인쇄」는 패널의 인쇄와 같은 `window.print()`(숨은 `#rcSheet` 가 나간다). Esc · 바깥 누르기 · ✕ 로 닫고, Esc 는 패널까지 닫지 않는다.
 */
export function RecruitViewSheet({ labels, children }: { labels: { view: string; print: string; close: string }; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  useDialogTabTrap(dialogRef, open);

  useEffect(() => {
    if (!open) return;
    // 처음 초점은 ✕ — 읽기 전용 창이라 가장 흔한 다음 동작이 닫기다.
    closeRef.current?.focus();
    const trigger = triggerRef.current;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      trigger?.focus();
    };
  }, [open]);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className="rcw-ph__ic"
        aria-label={labels.view}
        title={labels.view}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Eye aria-hidden="true" />
      </button>
      {open ? (
        <>
          <div className="modal-scrim on rcw-viewer-scrim" onClick={() => setOpen(false)} />
          <div ref={dialogRef} className="modal on rcw-viewer" role="dialog" aria-modal="true" aria-labelledby="rcw-view-t">
            <div className="rcw-viewer__h">
              <h2 id="rcw-view-t">{labels.view}</h2>
              <button type="button" className="rcw-btn is-soft" onClick={() => window.print()}>
                <Printer aria-hidden="true" />
                {labels.print}
              </button>
              <button ref={closeRef} type="button" className="rcw-ph__x" aria-label={labels.close} onClick={() => setOpen(false)}>
                <X aria-hidden="true" />
              </button>
            </div>
            <div className="rcw-viewer__b">{children}</div>
          </div>
        </>
      ) : null}
    </>
  );
}

export type DeleteLabels = {
  aria: string;
  title: string;
  summary: string;
  body: string;
  warn: string;
  keep: string;
  confirm: string;
  failed: string;
  stale: string;
  forbidden: string;
};

/** 위 휴지통 → 가운데 확인 창(그대로 두기 / 삭제). 이력서 파일까지 지우는 하드 삭제라 확인을 거친다(CLAUDE.md §9). */
export function RecruitDeleteButton({ applicationId, labels }: { applicationId: string; labels: DeleteLabels }) {
  const router = useRouter();
  const { toast, showToast, dismiss } = useAdminToast();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  useDialogTabTrap(dialogRef, open);

  // 처음 초점은 「그대로 두기」 — 되돌릴 수 없는 삭제라 Enter 한 번에 지워지지 않게. 닫으면 휴지통으로 돌려준다.
  useEffect(() => {
    if (!open) return;
    keepRef.current?.focus();
    const trigger = triggerRef.current;
    return () => {
      if (trigger?.isConnected) trigger.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) {
        event.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, pending]);

  function remove() {
    startTransition(async () => {
      try {
        const result = await deleteApplication(applicationId);
        if (result.ok) {
          haptic("success");
          // 이 패널은 곧 사라진다 — 토스트는 남는 콘솔이 띄운다.
          window.dispatchEvent(new CustomEvent(RECRUIT_DELETED_EVENT));
          setOpen(false);
          router.push(recruitCloseHref(window.location.search));
          return;
        }
        haptic("error");
        if (result.error === "not_found") {
          showToast(labels.stale);
          router.refresh();
          return;
        }
        showToast(result.error === "forbidden" ? labels.forbidden : labels.failed);
      } catch {
        haptic("error");
        showToast(labels.failed);
      }
    });
  }

  return (
    <>
      <button ref={triggerRef} type="button" className="rcw-ph__ic is-danger" aria-haspopup="dialog" aria-label={labels.aria} title={labels.aria} onClick={() => setOpen(true)}>
        <Trash2 aria-hidden="true" />
      </button>
      {open ? (
        <>
          <div className="modal-scrim on" onClick={pending ? undefined : () => setOpen(false)} />
          <div ref={dialogRef} className="modal on rcw-modal" role="dialog" aria-modal="true" aria-labelledby="rcw-del-t">
            <div className="rcw-modal__h">
              <h2 id="rcw-del-t">{labels.title}</h2>
              <span>{labels.summary}</span>
            </div>
            <p className="rcw-modal__b">{labels.body}</p>
            <p className="rcw-modal__b is-warn">{labels.warn}</p>
            <div className="rcw-modal__f">
              <button ref={keepRef} type="button" className="rcw-btn is-gray" disabled={pending} onClick={() => setOpen(false)}>
                {labels.keep}
              </button>
              <button type="button" className="rcw-btn is-danger" disabled={pending} onClick={remove}>
                {labels.confirm}
              </button>
            </div>
          </div>
        </>
      ) : null}
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </>
  );
}

/** 아래 고정 — [되돌리기][다음 단계]. 되돌리기는 여기(상세)에만 있고 일괄에는 없다. */
export function RecruitPanelActions({
  application,
  copy,
  errorCopy,
}: {
  application: ApplicationDetail;
  copy: Dictionary["recruit"];
  errorCopy: AdminActionErrorCopy;
}) {
  const router = useRouter();
  const { toast, showToast, dismiss } = useAdminToast();
  const [pending, startTransition] = useTransition();
  const next = nextStatusOf(application.status);
  const prev = prevStatusOf(application.status);

  function move(target: typeof next | typeof prev) {
    if (!target) return;
    startTransition(async () => {
      try {
        // 화면이 본 상태(from)를 같이 보낸다 — 그 사이 다른 사람이 옮겼으면 서버가 stale 로 거절한다.
        const result = await setApplicationStatus([{ id: application.id, from: application.status }], target);
        if (result.ok) {
          haptic("success");
          showToast(copy.statusChanged);
          return;
        }
        haptic("error");
        showToast(adminActionErrorMessage(result.error, errorCopy));
        if (result.error === "stale" || result.error === "not_found") router.refresh();
      } catch {
        haptic("error");
        showToast(errorCopy.actionFailed);
      }
    });
  }

  return (
    <div className="rcw-pf">
      <div className={`rcw-pf__btns${prev && next ? " is-two" : ""}`}>
        {prev ? (
          <button type="button" className="rcw-btn is-gray" onClick={() => move(prev)} disabled={pending}>
            {copy.revertTo[prev]}
          </button>
        ) : null}
        {next ? (
          <button type="button" className="rcw-btn is-pri" onClick={() => move(next)} disabled={pending}>
            {copy.advanceTo[next]}
            <MoveRight aria-hidden="true" />
          </button>
        ) : (
          <span className="rcw-pf__note">{copy.wLastStage}</span>
        )}
      </div>
      {toast ? <AdminToast message={toast.message} onDismiss={dismiss} /> : null}
    </div>
  );
}

/**
 * 패널 닫기 링크 — 서버가 렌더 때 만든 `href` 는 그 뒤 바뀐 검색어(`?q=`)를 모른다.
 * 누를 때 지금 주소에서 `application` 만 빼서 간다. `href` 는 스크립트 전의 대체값.
 */
export function RecruitCloseLink({ href, className, label, children }: { href: string; className?: string; label: string; children?: ReactNode }) {
  const router = useRouter();
  return (
    <Link
      href={href}
      className={className}
      aria-label={label}
      data-panel-close
      onClick={(event) => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        event.preventDefault();
        router.push(recruitCloseHref(window.location.search));
      }}
    >
      {children}
    </Link>
  );
}
