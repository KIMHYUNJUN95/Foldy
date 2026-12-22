"use client";

import { submitRequest } from "./submit-request";

// 분실물 신고 폼 — 화이트 리디자인(2026-10-14, 시안 LFNew-Phone · LFNewConfirm-Phone · LFNew-Fold).

import { useRef, useState, useTransition } from "react";
import { createLostItem } from "@/app/mobile/lost-found/new/actions";
import {
  AnnouncementImageUploader,
  type AnnouncementImageUploaderHandle,
} from "@/components/announcements/announcement-image-uploader";
import { ChoiceTiles, ConfirmFormSheet, PickField, RequesterLine } from "@/components/requests/request-form-kit";
import { PhotoUploadStrip, usePhotoUpload } from "@/components/requests/photo-upload-progress";
import type { Dictionary, Locale } from "@/lib/i18n";
import { tokyoToday } from "@/lib/tokyo-date";
import { lostItemCategories } from "@/lib/lost-found-constants";
import type { ActiveRoomCatalogItem } from "@/lib/rooms";
import { localizePropertyName } from "@/lib/room-label-normalization";

type LostFoundCreateFormProps = {
  buildingLabels: Record<string, string>;
  cleaningSessionId: string;
  copy: Dictionary["lostFound"];
  defaultRoom: string;
  imgCopy: Dictionary["requestImages"];
  initialPropertyName: string;
  locale: Locale;
  linkedGuestName: string;
  linkedReservationId: string;
  organizationId: string;
  reporterName: string;
  roomCatalog: readonly ActiveRoomCatalogItem[];
};

export function LostFoundCreateForm({
  buildingLabels,
  cleaningSessionId,
  copy,
  defaultRoom,
  imgCopy,
  initialPropertyName,
  locale,
  linkedGuestName,
  linkedReservationId,
  organizationId,
  reporterName,
  roomCatalog,
}: LostFoundCreateFormProps) {
  const inferredInitialBuilding = (() => {
    if (initialPropertyName) return initialPropertyName;
    if (!defaultRoom) return "";
    const matches = roomCatalog.filter((item) => item.canonicalRoomLabel === defaultRoom);
    return matches.length === 1 ? matches[0]?.propertyName ?? "" : "";
  })();
  const inferredInitialRoom = inferredInitialBuilding ? defaultRoom : "";

  const [retryForm, setRetryForm] = useState<FormData | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const [preparingPhotos, setPreparingPhotos] = useState(false);
  const uploaderRef = useRef<AnnouncementImageUploaderHandle>(null);
  const [selectedBuilding, setSelectedBuilding] = useState(inferredInitialBuilding);
  const [selectedRoom, setSelectedRoom] = useState(inferredInitialRoom);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [summary, setSummary] = useState({ item: "", building: "", room: "" });
  const [isPending, startTransition] = useTransition();
  // 사진은 「확인」 때 올리고 확인 시트에서 사진마다 진행 · 실패한 사진만 다시(2026-10-15, 시안 Motion-C-Upload-Phone).
  const photos = usePhotoUpload(organizationId, "lost-items");

  const [selectedCategory, setSelectedCategory] = useState("");
  const [photoCount, setPhotoCount] = useState(0);

  // 활성 건물을 중복 없이 정렬한다
  const buildings = Array.from(new Set(roomCatalog.map((item) => item.propertyName))).sort();

  // 선택한 건물의 방 — displayRoomLabel 로 중복을 제거해 Arakicho 하위 호실(201 / 201_2
  // = 같은 물리적 방, Beds24 계정 두 개)이 캘린더처럼 "201" 하나로 합쳐진다.
  const availableRooms = (() => {
    const seen = new Set<string>();
    const result: string[] = [];
    for (const item of roomCatalog) {
      if (item.propertyName === selectedBuilding && !seen.has(item.displayRoomLabel)) {
        seen.add(item.displayRoomLabel);
        result.push(item.displayRoomLabel);
      }
    }
    return result.sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  })();

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preparingPhotos) return;
    setValidationError(null);

    if (!selectedBuilding) {
      setValidationError(copy.errors.missing_building);
      return;
    }
    if (!selectedRoom) {
      setValidationError(copy.errors.invalid_room);
      return;
    }

    const formData = new FormData(event.currentTarget);
    const itemName = String(formData.get("itemName") ?? "").trim();
    if (!itemName) {
      setValidationError(copy.errors.missing_item_name);
      return;
    }

    setPhotoCount(uploaderRef.current?.getItems().length ?? 0);
    setSummary({
      item: itemName,
      building: selectedBuilding,
      room: selectedRoom,
    });
    setConfirmOpen(true);
  }

  function send(form: FormData) {
    startTransition(() => submitRequest(createLostItem, form, setRetryForm));
  }

  async function handleConfirm() {
    if (retryForm) return send(retryForm);
    const form = formRef.current;
    if (!form) return;

    if (!selectedBuilding) {
      setConfirmOpen(false);
      setValidationError(copy.errors.missing_building);
      return;
    }
    if (!selectedRoom) {
      setConfirmOpen(false);
      setValidationError(copy.errors.invalid_room);
      return;
    }

    const formData = new FormData(form);
    const itemName = String(formData.get("itemName") ?? "").trim();
    if (!itemName) {
      setConfirmOpen(false);
      setValidationError(copy.errors.missing_item_name);
      return;
    }

    const requestId = photos.requestId();
    formData.set("id", requestId);
    formData.set("propertyName", selectedBuilding);
    formData.set("roomLabel", selectedRoom);
    formData.set("itemName", itemName);

    const items = uploaderRef.current?.getItems() ?? [];
    const imageUrls = items.length > 0 ? await photos.run(items) : [];
    // 실패한 사진이 있으면 시트에 남아 빨간 「다시」 — 다시 누르면 실패한 것만 올린다.
    if (!imageUrls) return;
    for (const url of imageUrls) {
      formData.append("imageUrls", url);
    }

    send(formData);
  }

  const disposeLabel = (() => {
    const [y, m, d] = tokyoToday().split("-").map(Number);
    const due = new Date(Date.UTC(y, m - 1, d + 14));
    return new Intl.DateTimeFormat(locale, { month: "long", day: "numeric", weekday: "short", timeZone: "UTC" }).format(due);
  })();

  return (
    <>
      {/* 화이트 리디자인(2026-10-14, 시안 LFNew-Phone · LFNewConfirm-Phone · LFNew-Fold): 상자 없이 이름표 칸 → 분류 타일 → 확인 시트. */}
      <form inert={retryForm !== null} action={createLostItem} className="ofw is-split" onSubmit={handleSubmit} ref={formRef}>
        <input name="cleaningSessionId" type="hidden" value={cleaningSessionId} />
        <input name="guestName" type="hidden" value={linkedGuestName} />
        <input name="reservationId" type="hidden" value={linkedReservationId} />
        <input name="propertyName" type="hidden" value={selectedBuilding} />
        <input name="roomLabel" type="hidden" value={selectedRoom} />
        <input name="category" type="hidden" value={selectedCategory} />

        <div className="ofw-col ofw-col-l">
          <section className="ofw-sec">
            <PickField
              label={copy.form.building}
              onChange={(v) => {
                setSelectedBuilding(v);
                setSelectedRoom("");
                setValidationError(null);
              }}
              options={buildings.map((b) => ({ value: b, label: localizePropertyName(b, buildingLabels) }))}
              placeholder={copy.form.buildingPlaceholder}
              value={selectedBuilding}
            />
            <PickField
              disabled={!selectedBuilding}
              emptyText={copy.form.noRoomsInBuilding}
              label={copy.room}
              onChange={(v) => {
                setSelectedRoom(v);
                setValidationError(null);
              }}
              options={availableRooms.map((r) => ({ value: r, label: r }))}
              placeholder={selectedBuilding ? copy.form.roomPlaceholderSelectRoom : copy.form.roomPlaceholderSelectBuilding}
              value={selectedRoom}
            />
          </section>

          <section className="ofw-sec">
            <label className="ofw-nf">
              <span className="ofw-nf__l">{copy.itemName}</span>
              <input autoComplete="off" className="ofw-nf__in" name="itemName" placeholder={copy.itemNamePlaceholder} type="text" />
            </label>
            <ChoiceTiles
              label={copy.wCategory}
              layout="wrap"
              onChange={setSelectedCategory}
              options={lostItemCategories.map((key) => ({ value: key, label: copy.categoryLabels[key] }))}
              value={selectedCategory}
            />
          </section>
        </div>

        <div className="ofw-col ofw-col-r">
          <section className="ofw-sec">
            <label className="ofw-nf">
              <span className="ofw-nf__l">{copy.wMemoOpt}</span>
              <textarea className="ofw-nf__in ofw-ta" name="memo" placeholder={copy.memoPlaceholder} rows={2} />
            </label>
            <AnnouncementImageUploader
              onBusy={setPreparingPhotos}
              addImagesLabel={imgCopy.addPhotos}
              errorCountExceeded={imgCopy.errorCount}
              errorSizeExceeded={imgCopy.errorSize}
              errorTypeInvalid={imgCopy.errorType}
              imageAttachmentsLabel={copy.wPhotosOpt}
              imageLimitLabel={imgCopy.limit}
              imageRemoveLabel={imgCopy.remove}
              ref={uploaderRef}
              variant="white"
            />
          </section>

          {validationError ? (
            <p className="ofw-err" role="alert">
              {validationError}
            </p>
          ) : null}

          <RequesterLine label={copy.wFrom} name={reporterName} />
          <button className="ofw-submit" disabled={preparingPhotos || isPending} type="submit">
            {copy.wSubmit}
          </button>
        </div>
      </form>

      {confirmOpen ? (
        <ConfirmFormSheet
          cancelLabel={retryForm ? copy.backToList : copy.wCancel}
          confirmLabel={retryForm ? imgCopy.uploadRetry : copy.wRegister}
          onExplicitExit={retryForm ? () => window.location.replace("/mobile/requests") : undefined}
          onCancel={() => {
            // 응답만 끊겼다면 이미 저장된 사진일 수 있다.
            if (retryForm) return;
            photos.abandon();
            setConfirmOpen(false);
          }}
          onConfirm={handleConfirm}
          pending={isPending || photos.running}
          rows={[
            { k: copy.wLoc, v: `${summary.room} · ${localizePropertyName(summary.building, buildingLabels)}` },
            {
              k: copy.wCategory,
              v: selectedCategory ? copy.categoryLabels[selectedCategory as keyof typeof copy.categoryLabels] : copy.wNone,
            },
            { k: copy.wPhotos, v: photoCount > 0 ? copy.wPhotosN.replace("{n}", String(photoCount)) : copy.wNone },
            { k: copy.wKeep, v: copy.wKeepValue.replace("{date}", disposeLabel) },
          ]}
          sub={summary.item}
          title={copy.wConfirmTitle}
        >
          {retryForm ? <p className="ofw-err" role="alert">{copy.errors.save_failed}</p> : null}
          <PhotoUploadStrip
            items={photos.items}
            states={photos.states}
            retryLabel={imgCopy.uploadRetry}
            progressLabel={imgCopy.uploadProgress}
            failedLabel={imgCopy.uploadFailed}
            onRetry={handleConfirm}
          />
        </ConfirmFormSheet>
      ) : null}
    </>
  );
}
