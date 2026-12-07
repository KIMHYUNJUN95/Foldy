"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";

import { issueBeds24WebhookSecretAction, type Beds24IntegrationStatusView } from "@/actions/beds24-integration";
import { haptic } from "@/lib/haptics";
import { webhookAgoText } from "@/lib/integrations/status-rules";
import { dotDateOfIso } from "@/lib/users-display";

import { ConfirmModal, type IntegrationsCopy } from "./shared";

/**
 * Beds24 상세 「실시간 받기」(웹훅 설정, 2026-12-07) — PC 오른쪽 패널 · 모바일 상세 공용, 연결 표 바로 아래. 문서 56 「실시간 받기」.
 * ① 설정 안 함: 한 줄 + 「비밀값 만들기」(관리 권한 없으면 한 줄만) → ② 한 번만 보여 주기: 경고 · Beds24 칸 이름 그대로 세 줄 복사 ·
 * 「다 넣었어요」 → ③ 켜짐: 마지막 신호 · 「자세히」(주소 · 끝 4자리 · 만든 날 · 요금 알림 안내 · 「비밀값 다시 만들기」 → 가운데 확인 창).
 * 비밀값은 이 컴포넌트 상태에만 있다(저장 · 로그 없음) — 닫거나 화면을 떠나면 사라진다.
 */

type Webhook = NonNullable<Beds24IntegrationStatusView["webhook"]>;
type Reveal = { secret: string; url: string; headerName: string };

const MINUTE = 60_000;

/** 자세히의 주소 — 끝 연결 id 를 앞 8 · 끝 4 자리로 줄인다(전체는 복사 · title 로). */
function shortUrl(url: string): string {
  const id = url.split("/").pop() ?? "";
  return id.length > 14 ? `…/webhook/${id.slice(0, 8)}…${id.slice(-4)}` : url;
}

function actionErrorText(copy: IntegrationsCopy, error: string): string {
  if (error === "forbidden") return copy.resultForbidden;
  if (error === "not_found") return copy.resultNotFound;
  return copy.resultUnavailable;
}

export function Beds24WebhookSection({
  copy,
  webhook,
  integrationId,
  canManage,
  onToast,
}: {
  copy: IntegrationsCopy;
  webhook: Webhook;
  integrationId: string;
  canManage: boolean;
  onToast: (text: string, bad?: boolean) => void;
}) {
  const router = useRouter();
  const [reveal, setReveal] = useState<Reveal | null>(null);
  const [open, setOpen] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [live, setLive] = useState("");
  const moreId = useId();
  // 만들기 성공 뒤 누른 버튼(설정 안 함 버튼 · 확인 창 opener)이 사라지므로 ② 경고 문단으로 포커스를 옮긴다.
  const warnRef = useRef<HTMLParagraphElement>(null);
  const focusWarn = useRef(false);
  useEffect(() => {
    if (reveal && focusWarn.current) {
      focusWarn.current = false;
      warnRef.current?.focus();
    }
  }, [reveal]);
  const closeConfirm = useCallback(() => setConfirmOpen(false), []);

  const issue = () => {
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof issueBeds24WebhookSecretAction>>;
      try {
        result = await issueBeds24WebhookSecretAction({ integrationId });
      } catch {
        setConfirmOpen(false);
        haptic("error");
        onToast(copy.resultUnavailable, true);
        return;
      }
      setConfirmOpen(false);
      if (!result.ok) {
        haptic("error");
        onToast(actionErrorText(copy, result.error), true);
        return;
      }
      haptic("success");
      setOpen(false);
      focusWarn.current = true;
      setReveal({ secret: result.secret, url: result.webhookUrl, headerName: result.headerName });
      router.refresh();
    });
  };

  const onCopied = useCallback(() => {
    // 같은 낱말을 두 번 연달아 넣으면 읽어 주지 않는 화면 읽기도 있어, 잠깐 비웠다가 넣는다.
    setLive("");
    requestAnimationFrame(() => setLive(copy.whCopied));
  }, [copy.whCopied]);
  const onCopyFailed = useCallback(() => onToast(copy.whCopyFailed, true), [copy.whCopyFailed, onToast]);

  const header = (tone: "on" | "off" | null) => (
    <div className="wh-head">
      <h3>{copy.whTitle}</h3>
      {tone ? <span className={`itg-tone${tone === "on" ? " is-connected" : ""}`}>{tone === "on" ? copy.whOn : copy.whOff}</span> : null}
    </div>
  );
  const liveRegion = (
    <span className="sr-only" aria-live="polite">
      {live}
    </span>
  );

  // ② 한 번만 보여 주기
  if (reveal) {
    return (
      <section className="itg-sec wh-sec" aria-label={copy.whTitle}>
        {header(null)}
        <p className="wh-warn" ref={warnRef} tabIndex={-1}>{copy.whWarn}</p>
        <p className="wh-p">{copy.whWhere}</p>
        <div className="wh-list">
          <CopyRow copy={copy} label={copy.whFieldUrl} value={reveal.url} onCopied={onCopied} onFailed={onCopyFailed} />
          <CopyRow copy={copy} label={copy.whFieldName} value={reveal.headerName} onCopied={onCopied} onFailed={onCopyFailed} />
          <CopyRow copy={copy} label={copy.whFieldValue} value={reveal.secret} onCopied={onCopied} onFailed={onCopyFailed} />
        </div>
        {liveRegion}
        <div className="itg-actions">
          <button type="button" className="itg-btn is-pri" onClick={() => setReveal(null)}>
            {copy.whDone}
          </button>
        </div>
      </section>
    );
  }

  // ① 설정 안 함
  if (!webhook.configured) {
    return (
      <section className="itg-sec wh-sec" aria-label={copy.whTitle}>
        {header("off")}
        {canManage ? (
          <>
            <p className="wh-p">{copy.whLead}</p>
            <div className="itg-actions">
              <button type="button" className="itg-btn is-pri" onClick={issue} disabled={pending}>
                {pending ? copy.whMaking : copy.whMake}
              </button>
            </div>
          </>
        ) : (
          <p className="wh-p">{copy.whReadOnly}</p>
        )}
      </section>
    );
  }

  // ③ 켜짐
  const made = [webhook.updatedAt ? dotDateOfIso(webhook.updatedAt) : null, webhook.updatedByName].filter(Boolean).join(" · ");
  return (
    <section className="itg-sec wh-sec" aria-label={copy.whTitle}>
      {header("on")}
      <button type="button" className="wh-sum" aria-expanded={open} aria-controls={moreId} onClick={() => setOpen((v) => !v)}>
        {webhook.lastReceivedAt ? (
          <LastSignal copy={copy} iso={webhook.lastReceivedAt} />
        ) : (
          <span className="wh-sum__l is-none">{copy.whNoSignal}</span>
        )}
        <span className="wh-sum__r">
          {copy.whMore}
          <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
            <path d="M6 8l4 4 4-4" />
          </svg>
        </span>
      </button>
      <div className="wh-more" id={moreId} hidden={!open}>
        {open ? (
          <>
            <dl className="wh-kv">
              <div>
                <dt>{copy.whKeyUrl}</dt>
                <dd>
                  <code title={webhook.url}>{shortUrl(webhook.url)}</code>
                  <CopyButton copy={copy} label={copy.whKeyUrl} value={webhook.url} iconOnly onCopied={onCopied} onFailed={onCopyFailed} />
                </dd>
              </div>
              <div>
                <dt>{copy.whKeySecret}</dt>
                <dd>
                  <code>{`••••${webhook.last4 ?? ""}`}</code>
                </dd>
              </div>
              {made ? (
                <div>
                  <dt>{copy.whKeyMade}</dt>
                  <dd>{made}</dd>
                </div>
              ) : null}
            </dl>
            <div className="wh-foot">
              <p className="wh-p">{copy.whPriceNote}</p>
              {canManage ? (
                <button type="button" className="wh-link" onClick={() => setConfirmOpen(true)} disabled={pending}>
                  {copy.whRedo}
                </button>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
      {liveRegion}
      <ConfirmModal
        open={confirmOpen}
        title={copy.whRedoTitle}
        body={copy.whRedoBody}
        cancelLabel={copy.cancel}
        okLabel={copy.whRedoOk}
        danger
        pending={pending}
        onCancel={closeConfirm}
        onConfirm={issue}
      />
    </section>
  );
}

/** 「마지막 신호 n분 전」 — 서버 그림과 시각이 달라질 수 있어 붙은 뒤에 계산하고, 1분마다 다시 센다. */
function LastSignal({ copy, iso }: { copy: IntegrationsCopy; iso: string }) {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const frame = requestAnimationFrame(tick);
    const timer = window.setInterval(tick, MINUTE);
    return () => {
      cancelAnimationFrame(frame);
      window.clearInterval(timer);
    };
  }, []);
  return (
    <span className="wh-sum__l">{copy.whLastSignal.replace("{time}", now === null ? "" : webhookAgoText(copy, iso, now)).trim()}</span>
  );
}

function CopyRow({
  copy,
  label,
  value,
  onCopied,
  onFailed,
}: {
  copy: IntegrationsCopy;
  label: string;
  value: string;
  onCopied: () => void;
  onFailed: () => void;
}) {
  return (
    <div className="wh-row">
      <b>{label}</b>
      <div className="wh-val">
        <code>{value}</code>
        <CopyButton copy={copy} label={label} value={value} onCopied={onCopied} onFailed={onFailed} />
      </div>
    </div>
  );
}

function CopyButton({
  copy,
  label,
  value,
  iconOnly = false,
  onCopied,
  onFailed,
}: {
  copy: IntegrationsCopy;
  label: string;
  value: string;
  iconOnly?: boolean;
  onCopied: () => void;
  onFailed: () => void;
}) {
  const [done, setDone] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);
  const onClick = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      haptic("error");
      onFailed();
      return;
    }
    haptic("light");
    setDone(true);
    onCopied();
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setDone(false), 1800);
  };
  return (
    <button
      type="button"
      className={`wh-copy${iconOnly ? " is-icon" : ""}${done ? " is-done" : ""}`}
      aria-label={copy.whCopyAria.replace("{x}", label)}
      onClick={onClick}
    >
      {done ? (
        <svg className="wh-check" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
          <path d="M4.5 10.5l3.5 3.5 7.5-8" pathLength={1} />
        </svg>
      ) : (
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <rect x="6.5" y="6.5" width="10" height="10" rx="2.2" />
          <path d="M13.5 6.5V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v7A1.5 1.5 0 0 0 5 13.5h1.5" />
        </svg>
      )}
      {iconOnly ? null : <span aria-hidden="true">{done ? copy.whCopied : copy.whCopy}</span>}
    </button>
  );
}
