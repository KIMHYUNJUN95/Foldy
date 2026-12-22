"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { queuePhoto } from "@/lib/photo-queue";
import { Camera, X } from "lucide-react";

const DEFAULT_MAX_IMAGES = 5;
const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED_TYPES = ["image/gif", "image/jpeg", "image/png", "image/webp"];
const MAX_DIM = 1600;
const COMPRESS_QUALITY = 0.75;

export type PreviewItem = {
  id: string;
  file: File;
  previewUrl: string;
};

export type AnnouncementImageUploaderHandle = {
  getItems: () => PreviewItem[];
};

type Props = {
  onSelectionError?: (failed: boolean) => void;
  dismissErrorLabel?: string;
  onItemsChange?: (items: PreviewItem[]) => void;
  onBusy?: (busy: boolean) => void;
  addImagesLabel: string;
  errorCountExceeded: string;
  errorSizeExceeded: string;
  errorTypeInvalid: string;
  imageAttachmentsLabel: string;
  imageLimitLabel: string;
  imageRemoveLabel: string;
  /** 선택 가능한 최대 이미지 수. 기본값 5 (기능별 표준 한도). */
  maxImages?: number;
  /** "white" = 화이트 리디자인 요청 폼 모양(이름 · n/max · 72px 타일, order-form.css 의 .ofw-photos). */
  variant?: "default" | "white";
};

/** `type` 을 주면 그 형식으로만 낸다(GIF 도 줄임) — 손님 답장 사진은 JPEG 로(47 §4-1). */
export type CompressOptions = { maxDim?: number; quality?: number; type?: "image/jpeg" };

export async function compressImageFile(file: File, options: CompressOptions = {}): Promise<File> {
  return queuePhoto(() => compressOne(file, options));
}

async function compressOne(file: File, options: CompressOptions): Promise<File> {
  // GIF: 애니메이션을 보존하기 위해 압축 생략
  if (file.type === "image/gif" && !options.type) return file;

  const maxDim = options.maxDim ?? MAX_DIM;
  const canvas = document.createElement("canvas");
  const bitmap = await createImageBitmap(file);
  try {
    let { width, height } = bitmap;

    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // JPEG 로 바꿀 때 투명한 곳이 검게 나오지 않게 흰 바탕.
    if (options.type === "image/jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
  } finally {
    bitmap.close();
  }

  // PNG 는 PNG 유지(투명도 보존), WebP 는 WebP 유지, 나머지는 → JPEG
  const outputType = options.type
    ? options.type
    : file.type === "image/png"
      ? "image/png"
      : file.type === "image/webp"
        ? "image/webp"
        : "image/jpeg";

  return new Promise<File>((resolve) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          resolve(file);
          return;
        }
        const ext = outputType.split("/")[1];
        const baseName = file.name.replace(/\.[^.]+$/, "");
        resolve(new File([blob], `${baseName}.${ext}`, { type: outputType }));
      },
      outputType,
      options.quality ?? COMPRESS_QUALITY,
    );
  }).finally(() => { canvas.width = canvas.height = 0; });
}

export const AnnouncementImageUploader = forwardRef<
  AnnouncementImageUploaderHandle,
  Props
>(function AnnouncementImageUploader(
  {
    addImagesLabel,
    errorCountExceeded,
    errorSizeExceeded,
    errorTypeInvalid,
    imageAttachmentsLabel,
    imageLimitLabel,
    imageRemoveLabel,
    onBusy, onSelectionError, dismissErrorLabel, onItemsChange,
    maxImages = DEFAULT_MAX_IMAGES,
    variant = "default",
  },
  ref,
) {
  const { items, error, dismissError, draft, pickInputRef, handlePickChange, removeItem, itemsRef, compressing } =
    usePhotoSelection({ errorTypeInvalid, errorCountExceeded, errorSizeExceeded, maxImages, onBusy, onSelectionError, onChange: onItemsChange });
  useEffect(() => () => onBusy?.(false), [onBusy]);
  useImperativeHandle(ref, () => ({ getItems: () => itemsRef.current }), [itemsRef]);

  if (variant === "white") {
    return (
      <div className="ofw-photos" data-photo-draft={draft} aria-busy={compressing}>
        <span className="ofw-photos__k">
          {imageAttachmentsLabel} <em>· {items.length}/{maxImages}</em>
        </span>
        <div className="ofw-photos__row">
          {items.map((item) => (
            <div className="ofw-photos__th" key={item.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img alt="" aria-hidden="true" src={item.previewUrl} />
              <button aria-label={imageRemoveLabel} onClick={() => removeItem(item.id)} type="button">
                <X aria-hidden="true" />
              </button>
            </div>
          ))}
          {items.length < maxImages ? (
            <button aria-label={addImagesLabel} className="ofw-photos__add" onClick={() => pickInputRef.current?.click()} type="button">
              <Camera aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <input
          accept="image/gif,image/jpeg,image/png,image/webp"
          aria-hidden="true"
          className="sr-only"
          multiple
          onChange={handlePickChange}
          ref={pickInputRef}
          tabIndex={-1}
          type="file"
        />
        {error !== null ? (
          <p className="ofw-err" role="alert">
            {error}
            {dismissErrorLabel ? (
              <button type="button" className="ml-2 min-h-11 underline" onClick={dismissError}>{dismissErrorLabel}</button>
            ) : null}
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5" data-photo-draft={draft} aria-busy={compressing}>
      <span className="text-xs font-semibold text-muted-foreground">{imageAttachmentsLabel}</span>

      {/* 미리보기 & 추가 버튼을 가로 스크롤 행에 배치 */}
      <div className="flex items-center gap-3 overflow-x-auto pb-1.5 scrollbar-thin scrollbar-thumb-muted-foreground/20 scrollbar-track-transparent">
        {/* 추가 버튼 — 한도에 도달하면 숨김 */}
        {items.length < maxImages && (
          <button
            className="flex size-20 shrink-0 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border bg-background/40 text-muted-foreground transition-colors hover:border-primary/50 hover:bg-muted/40 hover:text-foreground "
            onClick={() => pickInputRef.current?.click()}
            type="button"
          >
            <Camera className="size-5 text-muted-foreground/80" aria-hidden="true" />
            <span className="text-[11px] font-semibold tracking-tight">{addImagesLabel}</span>
          </button>
        )}

        {/* 미리보기 */}
        {items.map((item) => (
          <div
            className="group relative size-20 shrink-0 overflow-hidden rounded-xl border border-border bg-muted/20"
            key={item.id}
          >
            {/* Blob URL 은 Next.js Image 로 최적화할 수 없으므로 일반 img 사용 */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              aria-hidden="true"
              className="size-full object-cover"
              src={item.previewUrl}
            />
            <button
              aria-label={imageRemoveLabel}
              className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/60 text-white transition-transform hover:scale-105 "
              onClick={() => removeItem(item.id)}
              type="button"
            >
              <X className="size-3" aria-hidden="true" />
            </button>
          </div>
        ))}
      </div>

      <input
        accept="image/gif,image/jpeg,image/png,image/webp"
        aria-hidden="true"
        className="sr-only"
        multiple
        onChange={handlePickChange}
        ref={pickInputRef}
        tabIndex={-1}
        type="file"
      />

      {error !== null && (
        <p className="text-xs font-semibold text-destructive" role="alert">
          {error}
          {dismissErrorLabel ? (
            <button type="button" className="ml-2 min-h-11 underline" onClick={dismissError}>{dismissErrorLabel}</button>
          ) : null}
        </p>
      )}

      <span className="pl-0.5 text-[11px] font-semibold text-muted-foreground">
        {imageLimitLabel}
      </span>
    </div>
  );
});

export function usePhotoSelection({
  errorTypeInvalid, errorCountExceeded, errorSizeExceeded, maxImages, onChange, onBusy, onSelectionError,
}: Pick<Props, "onSelectionError" | "errorTypeInvalid" | "errorCountExceeded" | "errorSizeExceeded"> & {
  maxImages: number;
  onChange?: (items: PreviewItem[]) => void;
  onBusy?: (busy: boolean) => void;
}) {
  const [items, setItems] = useState<PreviewItem[]>([]);
  const [error, setMessage] = useState<string | null>(null);
  const setError = useCallback((message: string | null) => {
    setMessage(message);
    onSelectionError?.(message !== null);
  }, [onSelectionError]);
  const [compressing, setCompressing] = useState(false);
  const draft = items.length > 0 || compressing ? "true" : undefined;
  const pickInputRef = useRef<HTMLInputElement>(null);
  // 비동기 압축 도중의 선택도 한도에 포함한다. 완료한 URL은 렌더 전에 바로 등록한다.
  const itemsRef = useRef(items);
  const reserved = useRef(0);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
      itemsRef.current = [];
    };
  }, []);

  const handlePickChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const selected = Array.from(e.target.files ?? []);
      // 삭제 후에 같은 파일을 다시 고를 수 있도록 초기화
      e.target.value = "";
      if (selected.length === 0) return;

      // 검증: 형식
      const invalidType = selected.find((f) => !ALLOWED_TYPES.includes(f.type));
      if (invalidType) {
        setError(errorTypeInvalid);
        return;
      }

      // 검증: 개수 (현재 항목 기준)
      if (itemsRef.current.length + reserved.current + selected.length > maxImages) {
        setError(errorCountExceeded);
        return;
      }

      // 검증: 크기 (압축 전 원본 파일 기준)
      const tooBig = selected.find((f) => f.size > MAX_BYTES);
      if (tooBig) {
        setError(errorSizeExceeded);
        return;
      }

      setError(null);

      reserved.current += selected.length;
      setCompressing(true);
      onBusy?.(true);
      const newItems: PreviewItem[] = [];
      try {
        const files = await queuePhoto(async () => {
          const batch: File[] = [];
          for (const file of selected) {
            if (!mounted.current) break;
            batch.push(await compressOne(file, {}));
          }
          return batch;
        });
        if (!mounted.current) return;
        for (const file of files) {
          newItems.push({
            id: `${Date.now()}-${Math.random()}`,
            file,
            previewUrl: URL.createObjectURL(file),
          });
        }
        itemsRef.current = [...itemsRef.current, ...newItems];
        setItems(itemsRef.current);
        onChange?.(itemsRef.current);
      } catch {
        for (const item of newItems) URL.revokeObjectURL(item.previewUrl);
        if (mounted.current) setError(errorTypeInvalid);
      } finally {
        reserved.current -= selected.length;
        if (mounted.current && reserved.current === 0) {
          setCompressing(false);
          onBusy?.(false);
        }
      }
    },
    [errorTypeInvalid, errorCountExceeded, errorSizeExceeded, maxImages, onBusy, onChange, setError],
  );

  const removeItem = useCallback((id: string) => {
    const item = itemsRef.current.find(i => i.id === id);
    if (item) URL.revokeObjectURL(item.previewUrl);
    itemsRef.current = itemsRef.current.filter(i => i.id !== id);
    setItems(itemsRef.current);
    onChange?.(itemsRef.current);
    if (!onSelectionError) setError(null);
  }, [onChange, onSelectionError, setError]);

  return { items, error, dismissError: () => setError(null), draft, pickInputRef, handlePickChange, removeItem, itemsRef, compressing };
}
