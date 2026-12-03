"use client";

/**
 * 사용자 상세의 「신분 서류」 칸 — 관리자 웹 사용자 패널 · 모바일 사용자 관리 상세가 같이 쓴다(docs/product/41 §3-3, R2).
 * 앞 · 뒤 사진(10분 서명 URL) · 읽은 칸 · 만료까지 남은 날 · 「확인함」 / 「다시 요청(사유)」 · 카드 번호 유효 확인 바로가기.
 * 서버가 `staff_documents.view` 를 확인한 뒤에만 이 칸의 데이터를 실어 보낸다.
 */

import "./id-document-panel.css";
import { Check, ImageIcon, Printer } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { reviewIdDocument } from "@/app/account/id-card/actions";
import { getDictionary, type Locale } from "@/lib/i18n";
import { haptic } from "@/lib/haptics";
import { usePrivacyScreen } from "@/lib/native/privacy-screen";
import { expiryTone, fieldsForKind, type IdDocumentField } from "@/lib/staff-documents/fields";
import type { IdDocumentView } from "@/lib/staff-documents/server";
import { ImageLightbox } from "@/components/shell/image-lightbox";
import { dotDateOfIso } from "@/lib/users-display";
import { idFieldDisplay, idFieldLabel, ResidenceStatusText, statusLabel } from "@/components/identity/id-card-flow";

/** 출입국재류관리청 「在留カード等番号失効情報照会」. */
const VERIFY_URL = "https://lapse-immi.moj.go.jp/html/top.html"; // 2026-01-05 주소 변경(옛 주소는 「不正なリクエスト」)

/** 다 받았는데 그림 크기가 0 = 실패(만료된 서명 URL 등). 아직 받는 중이면 아니다. */
export function isBrokenImage(img: Pick<HTMLImageElement, "complete" | "naturalWidth"> | null): boolean {
  return img !== null && img.complete && img.naturalWidth === 0;
}

export function IdDocumentPanel({
  doc,
  locale,
  canReview = true,
  printHref = null,
  newCardHref = null,
}: {
  doc: IdDocumentView | null;
  locale: Locale;
  /** 본인 서류는 서버가 검토를 막는다 — false 면 「확인함」 · 「다시 요청」 칸을 숨긴다. */
  canReview?: boolean;
  /** A4 인쇄 화면 주소(R3) — 새 탭으로 연다. 앱(Capacitor)에서는 WebView 가 인쇄를 못 해 CSS 로 숨긴다(docs/planning/17 H8). */
  printHref?: string | null;
  /** 확인함 상태일 때 단추 줄에 「새 카드 대신 올리기」(모바일 `?upload=1`). 없으면 그리지 않는다. */
  newCardHref?: string | null;
}) {
  const copy = getDictionary(locale).idCard;
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [returning, setReturning] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // 앱에서 target="_blank" 는 화면 가리기 밖 외부 브라우저로 나가므로 앱 안 사진 뷰어로 연다.
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // 서명 URL 은 10분이면 만료된다 — 못 불러온 주소를 기억해 회색 칸 + 「다시 불러오기」(새로 그리면 새 주소라 자동으로 풀린다).
  const [brokenUrls, setBrokenUrls] = useState<ReadonlySet<string>>(() => new Set());
  const markBroken = (url: string) =>
    setBrokenUrls((prev) => (prev.has(url) ? prev : new Set(prev).add(url)));
  // 앱: 카드 사진 · 칸이 보이는 동안 스크린샷 · 앱 전환기 미리보기를 막는다(docs/product/41 §10). 브라우저에서는 아무것도 안 한다.
  usePrivacyScreen(doc !== null);

  if (!doc) {
    return (
      <section className="idp">
        <h3 className="idp__title">{copy.adminSection}</h3>
        <p className="idp__none">{copy.adminNone}</p>
      </section>
    );
  }

  // 마이넘버 카드는 만료 칩을 달지 않는다(취로 자격과 무관 — 날짜는 아래 칸에 그대로, 2026-12-03 점검 ⑦).
  const tone = doc.kind === "my_number_card" ? null : expiryTone(doc.expiryDays);
  const photos = [
    { url: doc.frontUrl, label: copy.sideFront },
    { url: doc.backUrl, label: copy.sideBack },
  ].filter((p): p is { url: string; label: string } => Boolean(p.url));
  const editedLabels = doc.editedFields.map((key: IdDocumentField) => idFieldLabel(copy, doc.kind, key)).join(", ");
  const confirmed = doc.status === "confirmed";
  const reviewedBy =
    doc.confirmedAt && doc.confirmedByName ? copy.adminReviewedBy.replace("{name}", doc.confirmedByName).replace("{date}", dotDateOfIso(doc.confirmedAt)) : null;

  function review(decision: "confirm" | "return") {
    if (!doc) return;
    if (decision === "return" && !reason.trim()) {
      setError(copy.adminReasonRequired);
      return;
    }
    setError(null);
    startTransition(async () => {
      const result = await reviewIdDocument({ documentId: doc.id, decision, reason, expectedStatus: doc.status });
      if (!result.ok) {
        haptic("error");
        if (result.errorKey === "stale") {
          // 그 사이 다른 사람이 처리했다 — 알리고 지금 상태로 다시 그린다(2026-12-03 점검 ②).
          setError(copy.adminStale);
          setReturning(false);
          router.refresh();
          return;
        }
        setError(result.errorKey === "reason_required" ? copy.adminReasonRequired : copy.adminFailed);
        return;
      }
      haptic("success");
      setReturning(false);
      setReason("");
      router.refresh();
    });
  }

  async function copyNumber() {
    if (!doc?.fields.cardNumber) return;
    try {
      await navigator.clipboard.writeText(doc.fields.cardNumber);
      setCopied(true);
      haptic("light");
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setCopied(false);
    }
  }

  return (
    <section className="idp">
      <div className="idp__head">
        <h3 className="idp__title">{doc.kind === "residence_card" ? copy.titleResidence : copy.titleMyNumber}</h3>
        <span className="idp__chip" data-status={doc.status}>{statusLabel(copy, doc.status)}</span>
        {tone && tone !== "ok" && doc.expiryDays !== null && (
          <span className="idp__chip" data-tone={tone}>
            {tone === "expired" ? copy.adminExpired : copy.adminDaysLeft.replace("{n}", String(doc.expiryDays))}
          </span>
        )}
        {printHref ? (
          <a className="idp__print" href={printHref} rel="noopener" target="_blank">
            <Printer aria-hidden="true" size={14} />
            {copy.printOpen}
          </a>
        ) : null}
      </div>

      <div className="idp__photos">
        {photos.map(({ url, label }, i) =>
          brokenUrls.has(url) ? (
            <div className="idp__photo" key={label}>
              <div className="idp__photo-fail">
                <ImageIcon aria-hidden="true" size={20} strokeWidth={1.6} />
                <span>{copy.photoExpired}</span>
                <button type="button" onClick={() => router.refresh()}>
                  {copy.photoReload}
                </button>
              </div>
              <span>{label}</span>
            </div>
          ) : (
            <button className="idp__photo" key={label} onClick={() => setViewerIndex(i)} type="button" aria-haspopup="dialog" aria-label={`${label} · ${copy.adminPhotoOpen}`}>
              {/* eslint-disable-next-line @next/next/no-img-element -- 10분 서명 URL */}
              <img
                alt=""
                onError={() => markBroken(url)}
                // 서버에서 그린 img 는 하이드레이션 전에 실패하면 onError 를 놓친다 — 붙을 때 한 번 더 본다.
                ref={(img) => {
                  if (isBrokenImage(img)) markBroken(url);
                }}
                src={url}
              />
              <span>{label}</span>
            </button>
          ),
        )}
      </div>
      <ImageLightbox closeLabel={copy.cancel} onClose={() => setViewerIndex(null)} openIndex={viewerIndex} urls={photos.map((p) => p.url)} />

      <div className="idp__body">
        <dl className="idp__kv">
          {fieldsForKind(doc.kind).map((key) => {
            const text = key === "residenceStatus" && doc.fields.residenceStatus ? null : idFieldDisplay(copy, key, doc.fields, locale);
            return (
              <div key={key} data-edited={doc.editedFields.includes(key) ? "" : undefined}>
                <dt>{idFieldLabel(copy, doc.kind, key)}</dt>
                <dd className={text === "" ? "is-empty" : undefined}>
                  {text === null ? <ResidenceStatusText copy={copy} value={doc.fields.residenceStatus} /> : text || "—"}
                </dd>
              </div>
            );
          })}
        </dl>

        <p className="idp__meta">
          {doc.uploadedByAdmin
            ? copy.adminUploadedByAdmin.replace("{date}", dotDateOfIso(doc.submittedAt))
            : `${copy.viewSubmitted.replace("{date}", dotDateOfIso(doc.submittedAt))} · ${doc.ocrUsed ? copy.adminOcr : copy.adminManual}`}
          {editedLabels ? <><br />{copy.adminEdited.replace("{fields}", editedLabels)}</> : null}
          {!confirmed && reviewedBy ? (
            <>
              <br />
              {statusLabel(copy, doc.status)} — {reviewedBy}
              {doc.status === "returned" && doc.returnReason ? `: ${doc.returnReason}` : ""}
            </>
          ) : null}
        </p>

        {confirmed ? (
          <p className="idp__ok">
            <Check aria-hidden="true" size={18} strokeWidth={2.2} />
            {copy.statusConfirmed}
            {reviewedBy ? <span>· {reviewedBy}</span> : null}
          </p>
        ) : null}

        {doc.kind === "residence_card" && doc.fields.cardNumber && (
          <div className="idp__verify">
            <a href={VERIFY_URL} rel="noreferrer" target="_blank">{copy.adminVerify}</a>
            <button onClick={() => void copyNumber()} type="button" aria-live="polite">
              {copied ? copy.adminCopied : copy.adminCopy}
            </button>
          </div>
        )}

        {!canReview ? null : returning ? (
          <div className="idp__return">
            <textarea
              aria-label={copy.adminReturnPlaceholder}
              maxLength={300}
              onChange={(e) => setReason(e.target.value)}
              placeholder={copy.adminReturnPlaceholder}
              rows={2}
              value={reason}
            />
            <div className="idp__actions">
              <button className="idp__btn" disabled={pending} onClick={() => { setReturning(false); setError(null); }} type="button">
                {copy.cancel}
              </button>
              <button className="idp__btn idp__btn--pri" disabled={pending} onClick={() => review("return")} type="button">
                {copy.adminReturnSend}
              </button>
            </div>
          </div>
        ) : (
          <div className="idp__actions">
            <button className="idp__btn" disabled={pending} onClick={() => setReturning(true)} type="button">
              {copy.adminReturn}
            </button>
            {/* 확인함이면 주 단추 대신 위 초록 줄이 상태를 말한다 — 남는 일은 다시 요청 · 새 카드. */}
            {confirmed ? (
              newCardHref ? (
                <Link className="idp__btn" href={newCardHref} replace>
                  {copy.upNewCardShort}
                </Link>
              ) : null
            ) : (
              <button className="idp__btn idp__btn--pri" disabled={pending} onClick={() => review("confirm")} type="button">
                {copy.adminConfirm}
              </button>
            )}
          </div>
        )}
        {canReview && error && <p className="idp__error" role="alert">{error}</p>}
      </div>
    </section>
  );
}
