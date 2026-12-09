"use client";

/**
 * 버그 신고 상세 — 화이트 리디자인(2026-10-15, 목록 · 폼 시안과 같은 말투).
 * 위: `BR-xxxx` · 상태 색 글자 / 제목 / 「신고자 · 날짜 시간」 → 설명 → 화면 사진 → (검토자) 「상태 바꾸기」 4칸 → (작성자 · 접수 상태) 삭제.
 * 예전 키-값 표와 상태 바꾸기 시트는 제안함 상세와 같은 4칸 버튼으로 바꿨다. 삭제 확인은 가운데 작은 창(의도된 예외) —
 * 2026-12-02 부터 게시판과 같은 공용 `BoardConfirm`(Esc · 초점 가두기 · 진행 중 표시). 삭제 실패는 브라우저 경고창 대신
 * 화면 안 빨간 한 줄, 화면 사진은 새 탭 대신 공용 사진 보기(`ImageLightbox`).
 * See docs/product/25-bug-report-workflow.md 「화이트 리디자인 — 모바일」.
 */

import { useState, useTransition } from "react";
import { RequestImage } from "@/components/request-image";
import { BoardConfirm } from "@/components/board/board-confirm";
import { ImageLightbox } from "@/components/shell/image-lightbox";
import { useRouter } from "next/navigation";
import {
  bugStatusLabel,
  type BugCopy,
  type BugReport,
  type BugStatus,
} from "@/components/bugs/bug-types";
import { deleteBugReportAction, setBugReportStatus } from "../actions";
import { formatBugCode } from "../bugs-list-client";
import "@/components/bugs/bugs-white.css";
import { haptic } from "@/lib/haptics";

const STATUSES: BugStatus[] = ["submitted", "reviewing", "fixed", "closed"];

// 10/14 11:20 — 도쿄 시각.
function formatReportedAt(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Tokyo",
  })
    .format(new Date(iso))
    .replace(",", "");
}

type Props = {
  copy: BugCopy;
  bug: BugReport;
  viewerIsAuthor: boolean;
  isReviewer: boolean;
  /** 플랫폼 운영자(`session.user.platformOperator`, 0-G G-D6) — 남의 제보 · 접수 뒤 제보도 지울 수 있다(서버 deleteBugReport 와 같은 규칙). */
  isOperator?: boolean;
};

export function BugDetailClient({ copy, bug, viewerIsAuthor, isReviewer, isOperator = false }: Props) {
  const w = copy.white;
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [pendingStatus, setPendingStatus] = useState<BugStatus | null>(null);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeleting, startDelete] = useTransition();
  const [photoIndex, setPhotoIndex] = useState<number | null>(null);

  // 삭제 조건: 작성자 본인 + status === "submitted" (플랫폼 운영자는 언제나)
  const canDelete = isOperator || (viewerIsAuthor && bug.status === "submitted");
  const shownStatus = pendingStatus ?? bug.status;

  function onConfirmDelete() {
    if (isDeleting) return;
    setDeleteError(null);
    // 확인 창은 서버 답이 올 때까지 열어 둔다(「진행 중」 표시) — 실패하면 닫고 화면 안에 이유를 보여 준다.
    startDelete(async () => {
      const result = await deleteBugReportAction(bug.id);
      if ("error" in result) {
        haptic("error");
        setShowDeleteConfirm(false);
        setDeleteError(copy.detailDeleteError);
        return;
      }
      haptic("success");
      router.replace("/mobile/bugs");
    });
  }

  function onStatusSelect(status: BugStatus) {
    if (status === bug.status || isPending) return;
    setPendingStatus(status);
    setStatusError(null);
    haptic("light");
    startTransition(async () => {
      // 결과를 본다(2026-10-26) — 예전엔 실패해도 아무 말 없이 원래 상태로 돌아갔다.
      const result = await setBugReportStatus(bug.id, status);
      if ("error" in result) {
        haptic("error");
        setStatusError(copy.statusChangeError);
        setPendingStatus(null);
        // 그 사이 다른 검토자가 바꿨으면 지금 상태를 다시 보여 준다.
        if (result.error === "status_changed") router.refresh();
        return;
      }
      router.refresh();
      setPendingStatus(null);
    });
  }

  const reporter = [bug.reporterName, bug.reporterRole].filter(Boolean).join(" · ");

  return (
    <div className="bgw">
      <div className="bgw-dh">
        <div className="bgw-dh__k">
          <span className="bgw-id">{formatBugCode(bug.id)}</span>
          {isReviewer ? null : (
            <>
              <span aria-hidden="true">·</span>
              <span className="bgw-st" data-s={bug.status}>
                {bugStatusLabel(copy, bug.status)}
              </span>
            </>
          )}
        </div>
        <h1>{bug.title}</h1>
        <span className="bgw-dh__m">
          {reporter ? `${w.reportedBy.replace("{name}", reporter)} · ` : ""}
          {formatReportedAt(bug.createdAt)}
        </span>
      </div>

      {isReviewer ? null : (
        <ol aria-label={w.progressLabel} className="bgw-trk" data-at={STATUSES.indexOf(bug.status)}>
          {STATUSES.map((s, i) => (
            <li aria-current={s === bug.status ? "step" : undefined} data-on={i <= STATUSES.indexOf(bug.status) || undefined} data-now={s === bug.status || undefined} key={s}>
              <i aria-hidden="true" />
              <span>{bugStatusLabel(copy, s)}</span>
            </li>
          ))}
        </ol>
      )}

      <p className="bgw-body">{bug.description}</p>

      {bug.imageUrls.length > 0 ? (
        <div className="bgw-shots">
          {bug.imageUrls.map((url, idx) => (
            <button
              aria-label={`${copy.screenshotAlt} ${idx + 1}`}
              key={url}
              onClick={() => setPhotoIndex(idx)}
              type="button"
            >
              <RequestImage alt="" className="object-cover" fill sizes="50vw" src={url} />
            </button>
          ))}
        </div>
      ) : null}
      <ImageLightbox
        closeLabel={copy.photoClose}
        onClose={() => setPhotoIndex(null)}
        openIndex={photoIndex}
        urls={bug.imageUrls}
      />

      {isReviewer ? (
        <section className="bgw-sec">
          <span className="bgw-sec__t">{w.changeStatus}</span>
          <div aria-label={w.changeStatus} className="bgw-seg" data-at={STATUSES.indexOf(shownStatus)} role="group">
            <span aria-hidden="true" className="bgw-seg__pill" />
            {STATUSES.map((s) => (
              <button
                aria-pressed={shownStatus === s}
                disabled={isPending}
                key={s}
                onClick={() => onStatusSelect(s)}
                type="button"
              >
                {bugStatusLabel(copy, s)}
              </button>
            ))}
          </div>
          {statusError ? (
            <p className="bgw-err" role="alert">
              {statusError}
            </p>
          ) : null}
        </section>
      ) : null}

      {canDelete ? (
        <button
          className="bgw-del"
          disabled={isDeleting}
          onClick={() => {
            setDeleteError(null);
            setShowDeleteConfirm(true);
          }}
          type="button"
        >
          {copy.detailActionDelete}
        </button>
      ) : null}
      {deleteError ? (
        <p className="bgw-err" role="alert">
          {deleteError}
        </p>
      ) : null}

      {isReviewer ? null : <p className="bgw-note">{w.note}</p>}

      {/* 삭제 확인 — 게시판과 같은 공용 가운데 창(의도된 BottomSheet 예외). */}
      {showDeleteConfirm ? (
        <BoardConfirm
          body={copy.detailDeleteConfirmBody}
          cancelLabel={copy.detailDeleteConfirmCancel}
          confirmLabel={copy.detailDeleteConfirmCta}
          onCancel={() => {
            if (!isDeleting) setShowDeleteConfirm(false);
          }}
          onConfirm={onConfirmDelete}
          pending={isDeleting}
          title={copy.detailDeleteConfirmTitle}
        />
      ) : null}
    </div>
  );
}
