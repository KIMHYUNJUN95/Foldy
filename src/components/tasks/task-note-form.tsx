"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ImageIcon, Send } from "lucide-react";
import { addTaskUpdate } from "@/app/mobile/tasks/[id]/actions";
import { AnnouncementImageUploader, type AnnouncementImageUploaderHandle } from "@/components/announcements/announcement-image-uploader";
import { uploadRequestImages } from "@/components/requests/request-image-upload";
import { haptic } from "@/lib/haptics";
import type { Dictionary } from "@/lib/i18n";
import { noteDraft } from "@/lib/task-note-draft";
import { TASK_DRAFT_TTL } from "@/lib/task-mobile-draft";
import { taskFeedback } from "@/lib/task-feedback";
import { cn } from "@/lib/utils";

export function TaskNoteForm({ taskId, organizationId, userId, savedNotes, locale, copy, imgCopy }: {
  userId: string;
  locale: string;
  savedNotes: readonly { id: string }[];
  taskId: string;
  organizationId: string;
  copy: Dictionary["tasks"];
  imgCopy: Dictionary["requestImages"];
}) {
  const [updatePhotosOpen, setUpdatePhotosOpen] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [preparingPhotos, setPreparingPhotos] = useState(false);
  const feedback = taskFeedback(locale);
  const draft = useMemo(() => noteDraft(organizationId, userId, taskId), [organizationId, userId, taskId]);
  const restored = useRef(false);
  const [selectionError, setSelectionError] = useState(false);
  const [reattach, setReattach] = useState(false);
  const [phase, setPhase] = useState<"uploading" | "saving" | null>(null);
  const isUpdating = phase !== null;
  const [generation, setGeneration] = useState(0);
  const updateBodyRef = useRef<HTMLInputElement>(null);
  const updateUploaderRef = useRef<AnnouncementImageUploaderHandle>(null);
  const attempt = useRef<{ content: string; id: string } | null>(null);
  const sending = useRef(false);
  // 저장 재시도 때 같은 사진을 다시 올리지 않는다. 작업을 바꾸면 폼도 교체된다.
  const uploaded = useRef(new Map<string, { url: string; at: number }>());

  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    const value = draft.read(savedNotes);
    if (!value || !updateBodyRef.current) return;
    updateBodyRef.current.value = value.body;
    if (value.reattach) {
      queueMicrotask(() => {
        setReattach(true);
        setUpdatePhotosOpen(true);
      });
    } else if (value.id) {
      attempt.current = { id: value.id, content: JSON.stringify([value.body.trim(), []]) };
    }
  }, [draft, savedNotes]);

  function remember(hasPhotos: boolean) {
    draft.save(updateBodyRef.current?.value ?? "", hasPhotos);
  }

  const handleBusy = useCallback((busy: boolean) => {
    setPreparingPhotos(busy);
    if (busy) draft.save(updateBodyRef.current?.value ?? "", true);
  }, [draft]);

  async function handleUpdateSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (preparingPhotos || selectionError || reattach || sending.current) return;
    const body = updateBodyRef.current?.value.trim() ?? "";
    const photos = updateUploaderRef.current?.getItems() ?? [];
    if (!body && !photos.length) return;

    sending.current = true;
    setPhase(photos.length ? "uploading" : "saving");
    setUpdateError(null);
    try {
      const data = new FormData();
      data.set("taskId", taskId);
      data.set("body", body);
      const now = Date.now();
      const pending = photos.filter(photo => {
        const saved = uploaded.current.get(photo.id);
        return !saved || now < saved.at || now - saved.at >= TASK_DRAFT_TTL;
      });
      if (pending.length) {
        try {
          const { imageUrls } = await uploadRequestImages({
            mobileTaskUpload: true,
            items: pending, organizationId, requestId: crypto.randomUUID(), requestType: "task-update-images",
          });
          pending.forEach((photo, i) => uploaded.current.set(photo.id, { url: imageUrls[i], at: now }));
        } catch {
          setUpdateError(copy.errors.upload_failed);
          return;
        }
      }
      for (const photo of photos) {
        const url = uploaded.current.get(photo.id)?.url;
        if (!url) {
          setUpdateError(copy.errors.upload_failed);
          return;
        }
        data.append("imageUrls", url);
      }
      const content = JSON.stringify([body, data.getAll("imageUrls")]);
      if (attempt.current?.content !== content) {
        attempt.current = { content, id: crypto.randomUUID() };
      }
      setPhase("saving");
      draft.save(body, photos.length > 0, attempt.current.id);
      data.set("noteId", attempt.current.id);
      if (!(await addTaskUpdate(data))) {
        setUpdateError(copy.errors.save_failed);
        return;
      }
      draft.clear();
      attempt.current = null;
      uploaded.current.clear();
      if (updateBodyRef.current) updateBodyRef.current.value = "";
      setUpdatePhotosOpen(false);
      setGeneration(value => value + 1);
      haptic("light");
    } catch {
      setUpdateError(copy.errors.save_failed);
    } finally {
      sending.current = false;
      setPhase(null);
    }
  }

  return (
    <>
      <div className="tkw-up__photos" hidden={!updatePhotosOpen} inert={isUpdating}>
        <AnnouncementImageUploader
          key={generation}
          onBusy={handleBusy}
          onSelectionError={failed => {
            setSelectionError(failed);
            remember(failed || reattach || Boolean(updateUploaderRef.current?.getItems().length));
          }}
          dismissErrorLabel={feedback.dismiss}
          onItemsChange={items => {
            if (items.length) setReattach(false);
            remember(items.length > 0);
          }}
          addImagesLabel={imgCopy.addPhotos}
          errorCountExceeded={imgCopy.errorCount}
          errorSizeExceeded={imgCopy.errorSize}
          errorTypeInvalid={imgCopy.errorType}
          imageAttachmentsLabel={imgCopy.attachments}
          imageLimitLabel={imgCopy.limit}
          imageRemoveLabel={imgCopy.remove}
          ref={updateUploaderRef}
        />
      </div>
      <form className="tkw-up__form" onSubmit={handleUpdateSubmit}>
        <button
          aria-label={copy.sectionPhotos}
          disabled={isUpdating}
          aria-pressed={updatePhotosOpen}
          className={cn("tkw-up__ib", updatePhotosOpen && "is-on")}
          onClick={() => setUpdatePhotosOpen((v) => !v)}
          type="button"
        >
          <ImageIcon aria-hidden="true" />
        </button>
        <input
          aria-label={copy.updatePlaceholder}
          readOnly={isUpdating}
          onInput={() => remember(reattach || selectionError || preparingPhotos || Boolean(updateUploaderRef.current?.getItems().length))}
          enterKeyHint="send"
          placeholder={copy.updatePlaceholder}
          ref={updateBodyRef}
        />
        <button aria-label={copy.updateLog} className="tkw-up__ib is-send" disabled={preparingPhotos || selectionError || reattach || isUpdating} type="submit">
          <Send aria-hidden="true" />
        </button>
      </form>
      {preparingPhotos || phase ? (
        <p role="status" className="text-xs text-muted-foreground">{phase ? feedback[phase] : feedback.preparing}</p>
      ) : null}
      {selectionError && !updatePhotosOpen ? (
        <button className="tkw-err min-h-11" type="button" onClick={() => setUpdatePhotosOpen(true)}>
          {feedback.invalid} · {copy.sectionPhotos}
        </button>
      ) : null}
      {reattach ? (
        <div className="tkw-err" role="alert">
          {feedback.reattach}
          <button type="button" className="ml-2 min-h-11 underline" onClick={() => {
            setReattach(false);
            remember(false);
          }}>{feedback.dismiss}</button>
        </div>
      ) : null}
      {updateError ? (
        <p className="tkw-err" role="alert">
          {updateError}
        </p>
      ) : null}
    </>
  );
}
