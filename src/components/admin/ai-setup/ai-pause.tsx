"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useRef, useState, useTransition, type ReactNode } from "react";
import { setAiPaused } from "@/actions/ai-setup";
import { ADMIN_TOAST_ERROR_MS, AdminToast, useAdminToast } from "@/components/admin/shared/admin-toast";
import { haptic } from "@/lib/haptics";
import { ConfirmButton } from "./ai-setup-confirm";
import { setupError } from "./ai-setup-parts";
import { AI_SETUP_PATH, type AiSetupCopy } from "./ai-setup-view";

type AiPauseCopy = { on: AiSetupCopy["on"]; ask: AiSetupCopy["ask"]; errors: AiSetupCopy["errors"] };
type AiPause = { copy: AiPauseCopy; saving: boolean; change: (paused: boolean) => void };

const AiPauseContext = createContext<AiPause | null>(null);

/**
 * 지식베이스에서 회사 AI 를 멈추고 다시 켜는 곳 — 멈추기(요약 줄)와 다시 켜기(띠)는 서로 자리를 바꾸며 사라지므로
 * 알림과 초점은 둘을 감싼 여기가 들고 있는다.
 */
export function AiPauseProvider({ copy, paused, children }: { copy: AiPauseCopy; paused: boolean; children: ReactNode }) {
  const router = useRouter();
  const { toast, showToast, dismiss, setPaused } = useAdminToast();
  const [saving, setSaving] = useState(false);
  const [refreshing, startRefresh] = useTransition();
  /** 방금 여기서 바꾸려 한 값 — 화면을 다시 읽은 뒤 한 번만 쓰고 버린다(나중에 다른 사람이 바꿀 때 초점을 뺏지 않게). */
  const target = useRef<boolean | null>(null);

  useEffect(() => {
    if (saving || refreshing || target.current === null) return;
    const changed = target.current === paused;
    target.current = null;
    // 막혀서 그대로면 누른 버튼이 남아 있다 — 사이에 다른 곳으로 옮겨 간 초점은 건드리지 않는다.
    const lost = !document.activeElement || document.activeElement === document.body;
    if (!changed && !lost) return;
    // 매니저가 멈추면 다시 켤 버튼이 없다 — 대신 새로 나타난 안내 띠로.
    document.querySelector<HTMLElement>("[data-ai-switch], [data-ai-band]")?.focus({ preventScroll: true });
  }, [paused, saving, refreshing]);

  const change = async (next: boolean) => {
    if (saving || refreshing) return;
    setSaving(true);
    const result = await setAiPaused(next).catch(() => null);
    if (result?.ok) {
      haptic("success");
      showToast(next ? copy.on.pausedToast : copy.on.resumedToast);
    } else {
      showToast(setupError(result?.error, copy.errors), false, ADMIN_TOAST_ERROR_MS);
    }
    // 막혔을 때도 다시 읽는다 — 다른 사람이 그사이 동의를 거뒀거나 멈췄을 수 있다.
    target.current = next;
    startRefresh(() => router.refresh());
    setSaving(false);
  };

  return (
    <AiPauseContext.Provider value={{ copy, saving: saving || refreshing, change: (next) => void change(next) }}>
      {children}
      {toast ? <AdminToast message={toast.message} action={toast.action} onDismiss={dismiss} onPauseChange={setPaused} /> : null}
    </AiPauseContext.Provider>
  );
}

/** 지식베이스 요약 줄 오른쪽 — 「회사 AI가 켜져 있어요 · 세팅 보기 · 멈추기」. */
export function AiOnLine({ canView, canPause }: { canView: boolean; canPause: boolean }) {
  const pause = useContext(AiPauseContext);
  if (!pause) return null;
  const { on, ask } = pause.copy;
  return (
    <div className="as-on">
      <span>{on.title}</span>
      {canView ? (
        <Link className="gm-btn as-on__btn" href={AI_SETUP_PATH}>
          {on.view}
        </Link>
      ) : null}
      {canPause ? (
        <ConfirmButton
          label={on.pause}
          className="gm-btn as-on__btn"
          buttonProps={{ "data-ai-switch": "" }}
          disabled={pause.saving}
          title={ask.pauseTitle}
          rows={[
            { term: ask.stops, lines: [ask.pauseStops] },
            { term: ask.stays, lines: [ask.staysBody] },
            { term: ask.resume, lines: [ask.resumeBody] },
          ]}
          cancel={ask.cancel}
          confirm={on.pause}
          onConfirm={() => pause.change(true)}
        />
      ) : null}
    </div>
  );
}

/** 멈춤 띠의 「다시 켜기」 — 묻지 않고 바로(어드민만, 서버가 다시 거른다). */
export function AiResumeButton() {
  const pause = useContext(AiPauseContext);
  if (!pause) return null;
  return (
    <button type="button" className="gm-btn gm-btn--primary" data-ai-switch="" disabled={pause.saving} onClick={() => pause.change(false)}>
      {pause.copy.on.resume}
    </button>
  );
}
