"use client";

import "@/components/integrations/integrations.css";
import "@/app/ops/service-pause/service-pause-console.css";
import "./support-access.css";

import { ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";

import { closeSupportAccess, decideSupportAccess, type SupportAccessActionError } from "@/actions/support-access";
import { ConfirmDialog, ResultToast, useIsWide } from "@/components/service-pause/ops-service-pause-console";
import { haptic } from "@/lib/haptics";
import type { Dictionary, Locale } from "@/lib/i18n";
import { SUPPORT_ACCESS_NOTE_MAX, type SupportAccessItem, type SupportAccessStatus, type SupportAccessView } from "@/lib/support-access";

type Copy = Dictionary["supportAccess"];
type Toast = { id: number; text: string };

const STATUS_KEY = {
  requested: "statusRequested",
  approved: "statusApproved",
  denied: "statusDenied",
  expired: "statusExpired",
  revoked: "statusRevoked",
} as const satisfies Record<SupportAccessStatus, keyof Copy>;

function errorText(copy: Copy, error: SupportAccessActionError): string {
  if (error === "forbidden" || error === "unauthenticated") return copy.errForbidden;
  if (error === "stale") return copy.errStale;
  if (error === "expired") return copy.errExpired;
  if (error === "invalid") return copy.errInvalid;
  return copy.errFailed;
}

function who(copy: Copy, item: SupportAccessItem): string {
  return item.operatorName ?? copy.operatorFallback;
}

/**
 * 회사 쪽 「Foldy 지원 접근」 — PC 설정 탭 · 모바일 설정 › 연결 › 지원 접근이 같이 쓴다(0-G G5).
 * 승인 대기(승인 · 거절) · 열린 접근(지금 닫기) · 기록. 거절은 확인창 + 이유(선택) — 폰은 공용 BottomSheet, 넓으면 가운데 창.
 * 「지금 닫기」는 확인창 없이 바로 닫고 토스트. 문구는 `dictionary.supportAccess` 한 곳.
 */
export function SupportAccessScreen({ copy, language, variant, view }: { copy: Copy; language: Locale; variant: "admin" | "mobile"; view: SupportAccessView }) {
  const router = useRouter();
  const isWide = useIsWide();
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState<SupportAccessItem | null>(null);
  const [note, setNote] = useState("");
  const [toast, setToast] = useState<Toast | null>(null);

  const say = (text: string) => setToast((prev) => ({ id: (prev?.id ?? 0) + 1, text }));

  const run = (id: string, work: () => ReturnType<typeof closeSupportAccess>, doneText: string, afterDone?: () => void) => {
    setBusyId(id);
    startTransition(async () => {
      const result = await work();
      if (result.ok) {
        haptic("success");
        say(doneText);
        afterDone?.();
        router.refresh();
      } else {
        haptic("error");
        say(errorText(copy, result.error));
        if (result.error === "stale" || result.error === "expired") {
          setRejecting(null);
          router.refresh();
        }
      }
      setBusyId(null);
    });
  };

  const empty = view.pending.length + view.open.length + view.history.length === 0;
  const busy = pending || busyId !== null;

  return (
    <div className={`itg sa ${variant === "mobile" ? "itg-m sa--m" : "sa--a"}`}>
      {variant === "mobile" ? (
        <h1 className="itg-title" data-large-title="">
          {copy.title}
        </h1>
      ) : null}
      <p className="itg-note">{copy.intro}</p>

      {empty ? (
        <div className="sa-empty" role="status">
          <span aria-hidden="true" className="sa-empty__ic">
            <ShieldCheck />
          </span>
          <b>{copy.emptyTitle}</b>
          <span>{copy.emptyBody}</span>
        </div>
      ) : (
        <>
          <section aria-labelledby="sa-h-pending" className="sa-sec">
            <h2 className="sa-h" id="sa-h-pending">
              {copy.pendingTitle}
              {view.pending.length > 0 ? <span className="sa-count num">{view.pending.length}</span> : null}
            </h2>
            {view.pending.length === 0 ? (
              <p className="itg-note">{copy.emptyPending}</p>
            ) : (
              <ul className="sa-list">
                {view.pending.map((item) => (
                  <li className="sa-card" key={item.id}>
                    <div className="sa-card__top">
                      <b className="sa-who">{who(copy, item)}</b>
                      <span className="sa-tag">{copy.durationTag.replace("{hours}", String(item.durationHours))}</span>
                    </div>
                    <div className="sa-reasonbox">
                      <span className="sa-label">{copy.reasonLabel}</span>
                      <p className="sa-reason">{item.reason}</p>
                    </div>
                    <p className="sa-meta num">{copy.requestedAt.replace("{time}", item.requestedAtText)}</p>
                    <div className="itg-actions sa-actions">
                      <button className="itg-btn" disabled={busy} onClick={() => { setNote(""); setRejecting(item); }} type="button">
                        {copy.reject}
                      </button>
                      <button
                        className="itg-btn is-pri"
                        disabled={busy}
                        onClick={() => run(item.id, () => decideSupportAccess(item.id, true), copy.toastApproved)}
                        type="button"
                      >
                        {copy.approve}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {view.open.length > 0 ? (
            <section aria-labelledby="sa-h-open" className="sa-sec">
              <h2 className="sa-h" id="sa-h-open">
                {copy.openTitle}
              </h2>
              <ul className="sa-list">
                {view.open.map((item) => (
                  <li className="sa-card" key={item.id}>
                    <div className="sa-card__top">
                      <b className="sa-who">{who(copy, item)}</b>
                      <span className="sa-tag">{copy.durationTag.replace("{hours}", String(item.durationHours))}</span>
                    </div>
                    <p className="sa-open num">{copy.openUntil.replace("{time}", item.endsAtText ?? "")}</p>
                    <p className="sa-meta">{copy.viewOnlyNote}</p>
                    <div className="itg-actions sa-actions">
                      <button
                        className="itg-btn is-danger"
                        disabled={busy}
                        onClick={() => run(item.id, () => closeSupportAccess(item.id), copy.toastClosed)}
                        type="button"
                      >
                        {copy.closeNow}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {view.history.length > 0 ? (
            <section aria-labelledby="sa-h-history" className="sa-sec">
              <h2 className="sa-h" id="sa-h-history">
                {copy.historyTitle}
              </h2>
              <ul className="sa-hist">
                {view.history.map((item) => (
                  <li className="sa-hrow" key={item.id}>
                    <span className="sa-hrow__t">
                      <b>{who(copy, item)}</b>
                      <span className="sa-hrow__r">{item.reason}</span>
                      {item.note ? (
                        <span className="sa-hrow__r">
                          {copy.noteLabel}: {item.note}
                        </span>
                      ) : null}
                    </span>
                    <span className="sa-hrow__m num">
                      {item.approvedAtText ? (
                        <>
                          <span>{copy.approvedAt.replace("{time}", item.approvedAtText)}</span>
                          {item.endsAtText ? <span>{copy.endsAt.replace("{time}", item.endsAtText)}</span> : null}
                        </>
                      ) : (
                        <span>{copy.requestedAt.replace("{time}", item.requestedAtText)}</span>
                      )}
                    </span>
                    <span className={`sa-chip is-${item.status}`}>{copy[STATUS_KEY[item.status]]}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      {rejecting ? (
        <ConfirmDialog
          actionLabel={copy.rejectConfirm}
          body={copy.rejectBody.replace("{name}", who(copy, rejecting))}
          cancelLabel={copy.cancel}
          isWide={isWide}
          lang={language}
          notice={null}
          onCancel={() => setRejecting(null)}
          onConfirm={() => run(rejecting.id, () => decideSupportAccess(rejecting.id, false, note), copy.toastDenied, () => setRejecting(null))}
          pending={busy}
          title={copy.rejectTitle}
          tone="danger"
        >
          <label className="sa-note">
            <span>{copy.rejectNoteLabel}</span>
            <textarea
              maxLength={SUPPORT_ACCESS_NOTE_MAX}
              onChange={(event) => setNote(event.target.value)}
              placeholder={copy.rejectNotePlaceholder}
              rows={3}
              value={note}
            />
            <small className="num">{copy.rejectNoteCount.replace("{count}", String(note.length)).replace("{max}", String(SUPPORT_ACCESS_NOTE_MAX))}</small>
          </label>
        </ConfirmDialog>
      ) : null}
      {toast ? <ResultToast key={toast.id} onDismiss={() => setToast(null)} text={toast.text} /> : null}
    </div>
  );
}
