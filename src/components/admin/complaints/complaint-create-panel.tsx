"use client";

// 대시보드 수동 컴플레인 등록 — 우측 슬라이드 패널 (구현 2026-08-06).
//
// 모바일 등록 폼(`components/complaints/complaint-create.tsx`)과 **같은 서버 경로**를 쓴다:
// `createManualComplaintAction` → `createComplaint`. 화면별로 다른 저장 경로를 만들지 않는다는
// 교차 화면 계약(docs/product/25-complaint-workflow.md → Cross-surface consistency).
//
// 모바일과 다른 점은 연결 방식이다. 모바일은 예약을 고르는 길 하나뿐이라, Beds24를 거치지 않고
// 들어온 예약(전화·워크인·자사 홈페이지)은 건물·객실을 남길 방법이 없었다. 여기서는 세그먼트로
// 예약 연결 / 건물·객실 직접 선택 / 연결 안 함을 고른다.
//
// 시각 계약: 공용 `.panel` 슬라이드오버 + `.fld` + `.btn--pri`. 컴플레인 전용 스타일을 새로 만들지
// 않고 admin-console.css의 공용 primitive를 그대로 쓴다 (CLAUDE.md §4).

import { RequestImage } from "@/components/request-image";
import { useMemo, useRef, useState, useTransition, type ChangeEvent } from "react";
import { Camera, Star, X } from "lucide-react";
import { compressImageFile } from "@/components/announcements/announcement-image-uploader";
import { AdmDropdown, type AdmOption } from "@/components/admin/shared/adm-dropdown";
import { useAdminPanelA11y } from "@/components/admin/shared/use-admin-panel-a11y";
import {
  createManualComplaintAction,
  uploadManualComplaintImageAction,
} from "@/app/admin/complaints/actions";
import type { PlacePickRow, ReservationPickRow } from "@/lib/complaint-reservations";
import { PLATFORMS, ratingMax, starsLabel, type ComplaintPlatform } from "@/components/complaints/cx-platform";

const MAX_IMAGES = 5;

const PLATFORM_KEYS = Object.keys(PLATFORMS) as ComplaintPlatform[];

type LinkMode = "reservation" | "place" | "none";

/**
 * 사전 전체가 아니라 **문자열만** 받는다. `dictionary.complaints`에는 `ratingOf` 같은 함수 값이
 * 있어 클라이언트 컴포넌트에 통째로 넘기면 RSC 직렬화가 깨진다 (커밋 cb15f7e 회귀 방지).
 */
export type CreatePanelLabels = {
  createTitle: string;
  createSub: string;
  fieldPlatform: string;
  fieldRating: string;
  fieldTitle: string;
  fieldBody: string;
  fieldBodyPlaceholder: string;
  fieldLink: string;
  fieldGuestName: string;
  fieldGuestPlaceholder: string;
  fieldImages: string;
  imagesMax: string;
  submit: string;
  required: string;
  optional: string;
  cancel: string;
  close: string;
  linkModeReservation: string;
  linkModePlace: string;
  linkModeNone: string;
  linkModeHint: string;
  pickBuilding: string;
  pickRoom: string;
  pickerSearch: string;
  pickerStaying: string;
  pickerUpcoming: string;
  pickerLiveTag: string;
  ratingNone: string;
  titleRequired: string;
  createFailed: string;
  platformDirect: string;
  platformOther: string;
  submitPending: string;
  starsOne: string;
  starsMany: string;
  /** 사진 빼기 버튼(아이콘만) 이름. */
  removePhoto: string;
  photoUploadFailed: string;
};

type Props = {
  labels: CreatePanelLabels;
  reservations: ReservationPickRow[];
  places: PlacePickRow[];
  /** 미리 골라 둘 예약(대시보드 예약 패널에서 넘어올 때) — 고르기 목록에 있을 때만 쓴다. */
  initialReservationId?: string | null;
  onClose: () => void;
};

function platformLabel(plat: ComplaintPlatform, labels: CreatePanelLabels): string {
  if (plat === "direct") return labels.platformDirect;
  if (plat === "other") return labels.platformOther;
  return PLATFORMS[plat].name;
}

export function ComplaintCreatePanel({ labels, reservations, places, initialReservationId = null, onClose }: Props) {
  const [uploading, startUpload] = useTransition();
  const [submitting, startSubmit] = useTransition();
  const isPending = uploading || submitting;
  const panelRef = useAdminPanelA11y<HTMLElement>(onClose, { disabled: isPending });

  const [platform, setPlatform] = useState<ComplaintPlatform>("direct");
  const [rating, setRating] = useState(0);
  const [linkMode, setLinkMode] = useState<LinkMode>("reservation");
  const [reservationId, setReservationId] = useState(() =>
    initialReservationId && reservations.some((row) => row.reservationId === initialReservationId) ? initialReservationId : "",
  );
  const [reservationSearch, setReservationSearch] = useState("");
  const [propertyName, setPropertyName] = useState("");
  const [roomLabel, setRoomLabel] = useState("");
  const [guestName, setGuestName] = useState("");
  const [images, setImages] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [titleError, setTitleError] = useState(false);

  const draftId = useRef(crypto.randomUUID()).current;
  // 중복 막기 id — 보낼 값이 지난 시도와 같을 때만 다시 쓴다(응답 전 다시 누름 · 실패 뒤 그대로 다시 보내기).
  // 고친 뒤 다시 보내면 새 id — 예전엔 패널 하나 = id 하나라, 실패 뒤 내용을 고쳐 보내도 첫 시도 줄이 돌아올 수 있었다.
  const submissionRef = useRef<{ fingerprint: string; id: string } | null>(null);
  const titleRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const maxRating = ratingMax(platform);

  const filteredReservations = useMemo(() => {
    const query = reservationSearch.trim().toLowerCase();
    if (!query) return reservations;
    return reservations.filter((row) =>
      `${row.place} ${row.guest} ${row.stay}`.toLowerCase().includes(query),
    );
  }, [reservations, reservationSearch]);

  const buildings = useMemo(() => {
    const seen = new Map<string, string>();
    for (const row of places) {
      if (!seen.has(row.propertyName)) seen.set(row.propertyName, row.displayPropertyName);
    }
    return [...seen.entries()].map(([canonical, display]) => ({ canonical, display }));
  }, [places]);

  const roomsForBuilding = useMemo(
    () => places.filter((row) => row.propertyName === propertyName),
    [places, propertyName],
  );

  const selectedReservation = reservations.find((row) => row.reservationId === reservationId);
  const selectedPlace = roomsForBuilding.find((row) => row.roomLabel === roomLabel);

  // 드롭다운은 전부 공용 `AdmDropdown`(.dd)을 쓴다. 네이티브 <select>는 브라우저 기본 목록을
  // 그려서 콘솔과 절대 맞지 않는다 — 날짜 입력에 native date를 금지하는 것과 같은 이유다.
  const platformOptions: AdmOption[] = useMemo(
    () => PLATFORM_KEYS.map((key) => ({ value: key, label: platformLabel(key, labels) })),
    [labels],
  );
  const buildingOptions: AdmOption[] = useMemo(
    () => buildings.map((building) => ({ value: building.canonical, label: building.display })),
    [buildings],
  );
  const roomOptions: AdmOption[] = useMemo(
    () => roomsForBuilding.map((room) => ({ value: room.roomLabel, label: room.displayRoomLabel })),
    [roomsForBuilding],
  );

  function handleImageChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || images.length >= MAX_IMAGES) return;

    startUpload(async () => {
      // 서버 액션 본문 상한(1MB)을 넘지 않도록 업로드 전에 압축한다 (CLAUDE.md §8).
      const formData = new FormData();
      formData.append("file", await compressImageFile(file).catch(() => file));
      const result = await uploadManualComplaintImageAction(draftId, formData);
      if ("url" in result) setImages((current) => [...current, result.url]);
      else setError(labels.photoUploadFailed);
    });
  }

  function handleSubmit() {
    if (isPending) return;
    const title = titleRef.current?.value.trim() ?? "";
    if (!title) {
      setTitleError(true);
      titleRef.current?.focus();
      return;
    }
    setTitleError(false);
    setError(null);

    const formData = new FormData();
    formData.append("platform", platform);
    formData.append("title", title);
    formData.append("description", bodyRef.current?.value ?? "");
    if (rating > 0 && maxRating > 0) formData.append("rating", String(rating));
    images.forEach((url, index) => formData.append(`image_${index}`, url));

    // 연결 방식에 따라 보내는 값이 다르다. 예약을 골랐으면 예약이 건물·객실까지 확정하고,
    // 직접 선택이면 객실 마스터의 정규화된 라벨을 보낸다. `none`이면 아무것도 보내지 않는다.
    if (linkMode === "reservation" && selectedReservation) {
      formData.append("reservation_id", selectedReservation.reservationId);
      formData.append("property_name", selectedReservation.propertyName);
      formData.append("room_label", selectedReservation.roomLabel);
    } else if (linkMode === "place" && selectedPlace) {
      formData.append("property_id", selectedPlace.propertyId);
      formData.append("property_name", selectedPlace.propertyName);
      formData.append("room_id", selectedPlace.roomId);
      formData.append("room_label", selectedPlace.roomLabel);
    }

    const guest =
      guestName.trim() ||
      (linkMode === "reservation" ? (selectedReservation?.guest.trim() ?? "") : "");
    if (guest) formData.append("guest_name", guest);

    // 보낼 값 전체로 지문을 만든다 — 같으면 같은 id, 다르면 새 id(2026-11-10).
    const fingerprint = JSON.stringify([...formData.entries()].map(([key, value]) => [key, String(value)]));
    if (submissionRef.current?.fingerprint !== fingerprint) {
      submissionRef.current = { fingerprint, id: crypto.randomUUID() };
    }
    formData.append("submission_id", submissionRef.current.id);

    startSubmit(async () => {
      const result = await createManualComplaintAction(formData).catch(() => ({ error: "save_failed" }));
      if ("id" in result) {
        submissionRef.current = null;
        onClose();
      } else setError(labels.createFailed);
    });
  }

  return (
    <>
      <div className="panel-scrim" onClick={isPending ? undefined : onClose} />
      <aside
        className="panel cxw-panel cxw-newp"
        role="dialog"
        aria-modal="true"
        aria-label={labels.createTitle}
        ref={panelRef}
        tabIndex={-1}
      >
        {/* 화이트 리디자인(2026-10-14, 시안 FBNewCx-PC): 제목 + 한 줄 설명, 닫기는 위 × 하나. */}
        <div className="cxw-ph">
          <div className="cxw-ph__main">
            <h2 className="cxw-ph__title is-lg">{labels.createTitle}</h2>
            <span className="cxw-ph__ctx">{labels.createSub}</span>
          </div>
          <button type="button" className="cxw-ph__x" disabled={submitting} aria-label={labels.close} onClick={onClose}>
            <X aria-hidden="true" />
          </button>
        </div>

        <div className="panel__body cxw-pb cxw-form" inert={submitting}>
          <label className="cxw-nf">
            <span className="cxw-nf__l">
              {labels.fieldTitle}{" "}
              <b className="req" aria-hidden="true">
                {labels.required}
              </b>
            </span>
            <input
              id="cxc-title"
              name="title"
              ref={titleRef}
              autoComplete="off"
              aria-required="true"
              className={titleError ? "is-err" : undefined}
              aria-invalid={titleError}
              aria-describedby={titleError ? "cxc-title-err" : undefined}
              onChange={() => titleError && setTitleError(false)}
            />
          </label>
          {titleError ? (
            <p className="cxerr cxerr--field" id="cxc-title-err" role="alert">
              {labels.titleRequired}
            </p>
          ) : null}

          <label className="cxw-nf">
            <span className="cxw-nf__l">
              {labels.fieldBody} {labels.optional}
            </span>
            <textarea id="cxc-body" name="description" ref={bodyRef} rows={3} placeholder={labels.fieldBodyPlaceholder} />
          </label>

          <div className="cxw-fg">
            <span className="cxw-fg__l">{labels.fieldPlatform}</span>
            <div className="cxw-tiles is-4" role="radiogroup" aria-label={labels.fieldPlatform}>
              {platformOptions.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={platform === option.value}
                  className={platform === option.value ? "on" : undefined}
                  onClick={() => {
                    setPlatform(option.value as ComplaintPlatform);
                    // 척도가 다른 플랫폼으로 바꾸면 이전 점수는 의미를 잃는다 — 초기화한다.
                    setRating(0);
                  }}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          {/* 평점은 척도가 있는 플랫폼에서만 — direct/other는 별점 개념이 없다. */}
          {maxRating > 0 ? (
            <div className="cxw-fg">
              <span className="cxw-fg__l">
                {labels.fieldRating} {labels.optional}
              </span>
              <div className="cxstars">
                {Array.from({ length: maxRating }).map((_, index) => (
                  <button
                    key={index}
                    type="button"
                    className={index < rating ? "cxstar is-on" : "cxstar"}
                    aria-label={starsLabel(index + 1, labels)}
                    onClick={() => setRating(index + 1 === rating ? 0 : index + 1)}
                  >
                    <Star aria-hidden="true" />
                  </button>
                ))}
                <span className="cxstars__v">
                  {rating > 0 ? `${rating.toFixed(1)} / ${maxRating}` : labels.ratingNone}
                </span>
              </div>
            </div>
          ) : null}

          <div className="cxw-fg">
            <span className="cxw-fg__l">{labels.fieldLink}</span>
            <div className="cxw-tiles" role="radiogroup" aria-label={labels.fieldLink}>
              {(
                [
                  ["reservation", labels.linkModeReservation],
                  ["place", labels.linkModePlace],
                  ["none", labels.linkModeNone],
                ] as [LinkMode, string][]
              ).map(([mode, label]) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={linkMode === mode}
                  className={linkMode === mode ? "on" : undefined}
                  onClick={() => setLinkMode(mode)}
                >
                  {label}
                </button>
              ))}
            </div>

            {linkMode === "reservation" ? (
              <>
                <p className="cxhint">{labels.linkModeHint}</p>
                <input
                  className="cxsearch"
                  value={reservationSearch}
                  placeholder={labels.pickerSearch}
                  onChange={(event) => setReservationSearch(event.target.value)}
                />
                <div className="cxpicklist">
                  {filteredReservations.map((row) => (
                    <button
                      key={row.reservationId}
                      type="button"
                      className={
                        row.reservationId === reservationId ? "cxpickrow is-on" : "cxpickrow"
                      }
                      onClick={() =>
                        setReservationId(row.reservationId === reservationId ? "" : row.reservationId)
                      }
                    >
                      <span className="cxpickrow__t">
                        {row.place}
                        {row.live ? <span className="cxlive">{labels.pickerLiveTag}</span> : null}
                      </span>
                      <span className="cxpickrow__s">
                        {row.guest} · {row.meta}
                      </span>
                    </button>
                  ))}
                </div>
              </>
            ) : null}

            {linkMode === "place" ? (
              <>
                <AdmDropdown
                  options={buildingOptions}
                  value={propertyName}
                  placeholder={labels.pickBuilding}
                  ariaLabel={labels.pickBuilding}
                  onChange={(next) => {
                    setPropertyName(next);
                    // 건물이 바뀌면 이전 객실은 그 건물 것이 아니다.
                    setRoomLabel("");
                  }}
                />
                <AdmDropdown
                  options={roomOptions}
                  value={roomLabel}
                  placeholder={labels.pickRoom}
                  ariaLabel={labels.pickRoom}
                  disabled={!propertyName}
                  onChange={setRoomLabel}
                />
              </>
            ) : null}
          </div>

          <label className="cxw-nf">
            <span className="cxw-nf__l">
              {labels.fieldGuestName} {labels.optional}
            </span>
            <input
              id="cxc-guest"
              name="guestName"
              value={guestName}
              autoComplete="off"
              placeholder={labels.fieldGuestPlaceholder}
              onChange={(event) => setGuestName(event.target.value)}
            />
          </label>

          <div className="cxw-fg">
            <span className="cxw-fg__l">
              {labels.fieldImages} {labels.optional} · {images.length}/{MAX_IMAGES}
            </span>
            <div className="cxupgrid">
              {images.map((url, index) => (
                <div key={url} className="cxupthumb">
                  <RequestImage src={url} alt="" width={96} height={96} />
                  <button
                    type="button"
                    aria-label={labels.removePhoto}
                    title={labels.removePhoto}
                    // 올리는 중에는 뺄 수 없다 — 순서가 엇갈려 엉뚱한 사진이 빠질 수 있다.
                    disabled={isPending}
                    onClick={() => setImages((current) => current.filter((_, i) => i !== index))}
                  >
                    <X aria-hidden="true" />
                  </button>
                </div>
              ))}
              {images.length < MAX_IMAGES ? (
                <button
                  type="button"
                  className="cxupadd"
                  aria-label={labels.fieldImages}
                  disabled={isPending}
                  onClick={() => fileRef.current?.click()}
                >
                  <Camera aria-hidden="true" />
                </button>
              ) : null}
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              style={{ display: "none" }}
              aria-hidden="true"
              tabIndex={-1}
              onChange={handleImageChange}
            />
          </div>

          {error ? (
            <p className="cxerr" role="alert">
              {error}
            </p>
          ) : null}
        </div>

        <div className="cxw-pf">
          <button type="button" className="cxw-btn is-pri" onClick={handleSubmit} disabled={isPending} aria-busy={isPending}>
            {isPending ? <span className="cxw-spin" aria-hidden="true" /> : null}
            {isPending ? labels.submitPending : labels.submit}
          </button>
        </div>
      </aside>
    </>
  );
}
