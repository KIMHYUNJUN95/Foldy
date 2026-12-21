"use client";

import { Copy as CopyIcon, RefreshCw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";

import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";

import { regenerateGuestLinkAction } from "./actions";

type Copy = Dictionary["admin"]["settings"]["properties"];

/**
 * 건물 패널 「손님 체크인 링크」(0-D ⑤ S3-3) — 주소 보기 · 복사 · 다시 만들기.
 * 다시 만들기는 어드민 단계만(`canRegenerate` — 액션이 다시 본다). 인쇄한 QR 이 끊기는 일이라 가운데 확인 창을 거친다.
 * `baseUrl` = 체크인 앱 주소(서버 env `CHECKIN_APP_URL`). 없으면 경로(`/p/<id>`)만 보여 주고 복사는 내놓지 않는다 —
 * 쓸 수 없는 반쪽 주소를 「복사했어요」로 넘기지 않으려고. 대신 설정이 필요하다는 안내 한 줄.
 * `modalHost` = 콘솔 맨 바깥의 빈 자리 — 확인 창을 패널(등장 전환이 쌓임 맥락을 만든다) 밖에 그린다.
 */
export function GuestLinkSection({
  copy,
  buildingId,
  guestLinkId,
  baseUrl,
  checkinEnabled,
  canRegenerate,
  modalHost,
  onToast,
}: {
  copy: Copy;
  buildingId: string;
  guestLinkId: string;
  baseUrl: string | null;
  checkinEnabled: boolean;
  canRegenerate: boolean;
  modalHost: HTMLElement | null;
  onToast: (message: string) => void;
}) {
  const router = useRouter();
  // 방금 만든 id — 새로 읽은 값(prop)이 오기 전까지만 쓴다. prop 이 그사이 다른 값으로 바뀌면(다른 사람이 다시 만듦) prop 을 따른다.
  const [fresh, setFresh] = useState<{ from: string; id: string } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const linkId = fresh && fresh.from === guestLinkId ? fresh.id : guestLinkId;
  const url = `${baseUrl ?? ""}/p/${linkId}`;

  // 확인 창 — 열릴 때 한 프레임 뒤 `.on`(등장 전환), Esc 로 닫기.
  useEffect(() => {
    if (!confirm) return;
    haptic("light");
    const raf = requestAnimationFrame(() => setShown(true));
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setConfirm(false);
      setShown(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [confirm]);

  const close = () => {
    setConfirm(false);
    setShown(false);
  };

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url);
      onToast(copy.guestLinkCopied);
    } catch {
      onToast(copy.guestLinkCopyFailed);
    }
  }

  function regenerate() {
    close();
    setError(null);
    startTransition(async () => {
      const result = await regenerateGuestLinkAction({ id: buildingId, expected: linkId });
      if (!result.ok) {
        setError(
          result.error === "forbidden" ? copy.errForbidden : result.error === "stale" ? copy.guestLinkStale : copy.guestLinkFailed,
        );
        if (result.error === "stale") {
          setFresh(null);
          router.refresh();
        }
        return;
      }
      setFresh({ from: guestLinkId, id: result.guestLinkId });
      haptic("success");
      onToast(copy.guestLinkRegenerated);
      router.refresh();
    });
  }

  return (
    <section className="pp-sec">
      <h3>{copy.guestLinkTitle}</h3>
      <div className="pp-glink">
        <code className="pp-glink__url" title={url}>
          {url}
        </code>
        {baseUrl ? (
          <button type="button" className="pp-glink__btn" onClick={copyLink}>
            <CopyIcon aria-hidden="true" />
            {copy.guestLinkCopy}
          </button>
        ) : null}
        {canRegenerate ? (
          <button type="button" className="pp-glink__btn" disabled={pending} onClick={() => setConfirm(true)}>
            <RefreshCw aria-hidden="true" />
            {copy.guestLinkRegenerate}
          </button>
        ) : null}
      </div>
      <p className="stw-hint">{checkinEnabled ? copy.guestLinkHint : copy.guestLinkOff}</p>
      {baseUrl ? null : <p className="stw-hint">{copy.guestLinkNoBaseUrl}</p>}
      {error ? (
        <p className="stw-err" role="alert">
          {error}
        </p>
      ) : null}

      {confirm && modalHost
        ? createPortal(
        <>
          <div className={`modal-scrim stw-scrim${shown ? " on" : ""}`} onClick={close} />
          <div className={`modal stw-modal${shown ? " on" : ""}`} role="alertdialog" aria-modal="true" aria-labelledby="pp-glink-title">
            <h2 id="pp-glink-title">{copy.guestLinkConfirmTitle}</h2>
            <p>{copy.guestLinkConfirmBody}</p>
            <div className="stw-modal__f">
              <button type="button" className="stw-btn is-gray" autoFocus onClick={close}>
                {copy.guestLinkConfirmCancel}
              </button>
              <button type="button" className="stw-btn is-danger" onClick={regenerate}>
                {copy.guestLinkConfirmRun}
              </button>
            </div>
          </div>
        </>,
            modalHost,
          )
        : null}
    </section>
  );
}
