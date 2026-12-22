"use client";

import { useRef, useState, useTransition } from "react";
import { Package, User } from "lucide-react";
import { createLostItem } from "@/app/mobile/lost-found/new/actions";
import {
  AnnouncementImageUploader,
  type AnnouncementImageUploaderHandle,
} from "@/components/announcements/announcement-image-uploader";
import { LostFoundConfirmModal } from "@/components/requests/lost-found-confirm-modal";
import { Button } from "@/components/ui/button";
import { PhotoUploadStrip, usePhotoUpload } from "@/components/requests/photo-upload-progress";
import type { Dictionary } from "@/lib/i18n";
import type { ActiveRoomCatalogItem } from "@/lib/rooms";
import { resolveRequestCatalogLocation } from "@/lib/request-location";
import { getDisplayRoomLabel } from "@/lib/room-label-normalization";

type LostFoundLinkedFormProps = {
  buildingLabels: Record<string, string>;
  cleaningSessionId: string;
  copy: Dictionary["lostFound"];
  defaultRoom: string;
  imgCopy: Dictionary["requestImages"];
  initialPropertyName: string;
  linkedGuestName: string;
  linkedReservationId: string;
  organizationId: string;
  reporterName: string;
  roomCatalog: readonly ActiveRoomCatalogItem[];
};

const FIELD_CLASS =
  "h-12 w-full rounded-xl bg-muted px-3.5 text-sm font-semibold text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-primary";

const PANEL_CLASS = "flex flex-col gap-4 pt-1";

function SectionLabel({ children, index }: { children: string; index: number }) {
  return (
    <h2 className="pl-1 text-xs font-semibold text-muted-foreground">
      {index}. {children}
    </h2>
  );
}

export function LostFoundLinkedForm({
  buildingLabels,
  cleaningSessionId,
  copy,
  defaultRoom,
  imgCopy,
  initialPropertyName,
  linkedGuestName,
  linkedReservationId,
  organizationId,
  reporterName,
  roomCatalog,
}: LostFoundLinkedFormProps) {
  const formRef = useRef<HTMLFormElement>(null);
  const [preparingPhotos, setPreparingPhotos] = useState(false);
  const uploaderRef = useRef<AnnouncementImageUploaderHandle>(null);
  const [itemName, setItemName] = useState("");
  const [memo, setMemo] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [isPending, startTransition] = useTransition();
  // 사진은 「확인」 때 올리고 확인 창에서 사진마다 진행 · 실패한 사진만 다시(2026-10-15, 시안 Motion-C-Upload-Phone).
  const photos = usePhotoUpload(organizationId, "lost-items");

  const resolvedLocation = resolveRequestCatalogLocation(defaultRoom, roomCatalog, buildingLabels);
  const defaultBuilding = initialPropertyName || resolvedLocation.buildingName || "";
  // Arakicho 하위 호실(201_2 → 201)을 합쳐서 선택기 / 캘린더와 맞춘다. cleaning_session_id
  // FK 가 방 라벨과 무관하게 정확한 세션 연결을 유지한다.
  const canonicalRoom = getDisplayRoomLabel(defaultBuilding, resolvedLocation.canonicalRoomLabel);
  const buildingDisplay = resolvedLocation.buildingLabel ?? copy.form.noBuildingInfo;
  const roomDisplay = canonicalRoom || copy.form.noRoomInfo;

  function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preparingPhotos) return;

    if (!defaultBuilding) {
      setValidationError(copy.errors.missing_building);
      return;
    }
    if (!canonicalRoom) {
      setValidationError(copy.errors.invalid_room);
      return;
    }
    if (!itemName.trim()) {
      setValidationError(copy.errors.missing_item_name);
      return;
    }

    setValidationError(null);
    setConfirmOpen(true);
  }

  async function handleConfirm() {
    const form = formRef.current;
    if (!form) return;

    if (!defaultBuilding) {
      setConfirmOpen(false);
      setValidationError(copy.errors.missing_building);
      return;
    }
    if (!canonicalRoom) {
      setConfirmOpen(false);
      setValidationError(copy.errors.invalid_room);
      return;
    }
    if (!itemName.trim()) {
      setConfirmOpen(false);
      setValidationError(copy.errors.missing_item_name);
      return;
    }

    const formData = new FormData(form);
    const requestId = photos.requestId();
    formData.set("id", requestId);
    formData.set("propertyName", defaultBuilding);
    formData.set("roomLabel", canonicalRoom);
    formData.set("itemName", itemName.trim());

    const items = uploaderRef.current?.getItems() ?? [];
    const imageUrls = items.length > 0 ? await photos.run(items) : [];
    // 실패한 사진이 있으면 창에 남아 빨간 「다시」 — 다시 누르면 실패한 것만 올린다.
    if (!imageUrls) return;
    for (const url of imageUrls) {
      formData.append("imageUrls", url);
    }

    startTransition(async () => {
      await createLostItem(formData);
    });
  }

  return (
    <>
      <form className="flex flex-col gap-6 [&>section+section]:border-t-[0.5px] [&>section+section]:border-[var(--separator)] [&>section+section]:pt-5" onSubmit={handleSubmit} ref={formRef}>
        <input name="cleaningSessionId" type="hidden" value={cleaningSessionId} />
        <input name="guestName" type="hidden" value={linkedGuestName} />
        <input name="propertyName" type="hidden" value={defaultBuilding} />
        <input name="reservationId" type="hidden" value={linkedReservationId} />
        <input name="roomLabel" type="hidden" value={canonicalRoom} />

        <section className="flex flex-col gap-2">
          <SectionLabel index={1}>{copy.form.sectionLocation}</SectionLabel>
          <div className={PANEL_CLASS}>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{copy.form.building}</span>
              <div className="flex h-12 items-center gap-2 rounded-xl bg-muted px-3.5">
                <span className="truncate text-sm font-semibold text-foreground">{buildingDisplay}</span>
              </div>
            </label>

            <label className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{copy.room}</span>
              <div className="flex h-12 items-center gap-2 rounded-xl bg-muted px-3.5">
                <span className="truncate text-sm font-semibold text-foreground">{roomDisplay}</span>
              </div>
            </label>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionLabel index={2}>{copy.form.sectionDetails}</SectionLabel>
          <div className={PANEL_CLASS}>
            <label className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{copy.itemName}</span>
              <input
                autoComplete="off"
                className={FIELD_CLASS}
                name="itemName"
                onChange={(event) => {
                  setItemName(event.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder={copy.itemNamePlaceholder}
                required
                type="text"
                value={itemName}
              />
            </label>

            <label className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{copy.memo}</span>
              <textarea
                className="min-h-24 w-full resize-none rounded-xl bg-muted px-3.5 py-2.5 text-sm font-medium text-foreground outline-none transition-colors placeholder:text-muted-foreground/70 focus-visible:ring-2 focus-visible:ring-primary"
                name="memo"
                onChange={(event) => setMemo(event.target.value)}
                placeholder={copy.memoPlaceholder}
                rows={4}
                value={memo}
              />
            </label>
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionLabel index={3}>{copy.form.sectionPhotos}</SectionLabel>
          <div className={PANEL_CLASS}>
            <AnnouncementImageUploader
              onBusy={setPreparingPhotos}
              addImagesLabel={imgCopy.addPhotos}
              errorCountExceeded={imgCopy.errorCount}
              errorSizeExceeded={imgCopy.errorSize}
              errorTypeInvalid={imgCopy.errorType}
              imageAttachmentsLabel={imgCopy.attachments}
              imageLimitLabel={imgCopy.limit}
              imageRemoveLabel={imgCopy.remove}
              ref={uploaderRef}
            />
          </div>
        </section>

        <section className="flex flex-col gap-2">
          <SectionLabel index={4}>{copy.form.sectionInfo}</SectionLabel>
          <div className={PANEL_CLASS}>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold text-muted-foreground">{copy.reporter}</span>
              <div className="flex h-12 items-center gap-2 rounded-xl bg-muted px-3.5">
                <User className="size-4 text-[var(--primary-ink)]" aria-hidden="true" />
                <span className="truncate text-sm font-semibold text-foreground">{reporterName}</span>
              </div>
            </div>
          </div>
        </section>

        {validationError ? (
          <p className="text-xs font-semibold text-destructive">{validationError}</p>
        ) : null}

        <Button
          className="h-[52px] w-full rounded-[14px] bg-primary text-base font-semibold text-white hover:bg-[var(--primary-hover)]"
          disabled={preparingPhotos || isPending}
          type="submit"
        >
          <Package className="mr-2 size-5" aria-hidden="true" />
          {copy.reportButton}
        </Button>
      </form>

      <LostFoundConfirmModal
        cancelLabel={copy.cancelConfirm}
        confirmLabel={copy.confirmSubmit}
        description={copy.form.confirmDescription}
        onCancel={() => {
          if (photos.running) return;
          photos.abandon();
          setConfirmOpen(false);
        }}
        onConfirm={handleConfirm}
        open={confirmOpen}
        pending={isPending || photos.running}
        rows={[
          { label: copy.form.confirmType, value: copy.form.confirmTypeValue },
          {
            label: copy.form.confirmLocation,
            value: `${roomDisplay} (${buildingDisplay})`,
          },
          { label: copy.form.confirmItem, value: itemName.trim() },
        ]}
        title={copy.confirmationTitle}
      >
        <PhotoUploadStrip
          items={photos.items}
          states={photos.states}
          retryLabel={imgCopy.uploadRetry}
          progressLabel={imgCopy.uploadProgress}
          failedLabel={imgCopy.uploadFailed}
          onRetry={handleConfirm}
        />
      </LostFoundConfirmModal>
    </>
  );
}
