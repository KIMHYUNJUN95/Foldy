"use client";

/**
 * 답장 칸 사진 — 고르기 · 붙여넣기 → 줄이기 → 서명 올림(진행 고리) → 보낼 경로. 47 §5 「사진 붙이기」.
 * 사진 바이트는 서버 액션을 지나지 않는다. 한도 · 형식 · 채널 · 취소는 서버가 다시 본다.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { prepareGuestReplyPhotoUpload } from "@/actions/guest-messages";
import { REPLY_PHOTO_LIMITS } from "@/lib/guest-messages/reply-photos";
import { convertGifToStill, prepareReplyPhoto, uploadReplyPhoto } from "@/components/guest-messages/reply-photo-upload";
import { attachReducer, buildAttachItems, remainingSlots, type AttachItem } from "@/components/guest-messages/reply-photos-model";

export type ReplyPhotoNotice = "too_large" | "unreadable" | "max" | "failed" | "discarded";

let seq = 0;
const nextId = () => `rp-${Date.now().toString(36)}-${(seq += 1)}`;

/**
 * `acceptsGif` = 이 대화 채널이 GIF 를 받는다(Airbnb — `channelAcceptsGif`). 아니면 GIF 는 첫 장면 JPEG 로 바뀌어 올라간다.
 * `acceptsPng` = 이 대화 채널이 PNG 를 받는다(Airbnb · Booking.com). 받으면 작은 PNG 는 PNG 그대로 올라간다(`keepPngAsIs`).
 */
export function useReplyPhotos(
  conversationId: string,
  onNotice: (notice: ReplyPhotoNotice) => void,
  acceptsGif = false,
  acceptsPng = false,
) {
  const [items, dispatch] = useReducer(attachReducer, []);
  /** 고른 뒤 줄에 들어오기 전(줄이는 중)인 묶음 수 — 그동안 보내기를 끈다. */
  const [compressing, setCompressing] = useState(0);
  const itemsRef = useRef<AttachItem[]>(items);
  const aborts = useRef(new Map<string, AbortController>());
  const noticeRef = useRef(onNotice);
  /** 대화를 떠남(닫힘 · 다른 대화로 `key` 바뀜) — 늦게 끝난 줄이기 · 자리 받기가 올리기를 새로 시작하지 않게. */
  const disposedRef = useRef(false);
  useEffect(() => {
    itemsRef.current = items;
    noticeRef.current = onNotice;
  });

  useEffect(() => {
    const controllers = aborts.current;
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      setCompressing(0);
      for (const controller of controllers.values()) controller.abort();
      controllers.clear();
      // 대화를 바꾸면 붙여 둔 사진은 버린다(의도) — 사진이 있었을 때만 조용히 알린다.
      if (itemsRef.current.length > 0) noticeRef.current("discarded");
      for (const item of itemsRef.current) URL.revokeObjectURL(item.previewUrl);
      itemsRef.current = [];
    };
  }, []);

  /** 같은 올림 폴더로 여러 장을 한 번에 — 자리 받기가 실패하면 모두 「다시 올리기」. */
  const upload = useCallback(
    async (batch: AttachItem[]) => {
      if (batch.length === 0) return;
      let prepared: Awaited<ReturnType<typeof prepareGuestReplyPhotoUpload>>;
      try {
        prepared = await prepareGuestReplyPhotoUpload({ conversationId, count: batch.length, mimes: batch.map((item) => item.mime) });
      } catch {
        prepared = { ok: false, errorKey: "failed" };
      }
      if (disposedRef.current) return;
      if (!prepared.ok) {
        for (const item of batch) dispatch({ type: "failed", id: item.id });
        return;
      }
      const { bucket, uploads } = prepared;
      await Promise.all(
        batch.map(async (item, i) => {
          const slot = uploads[i];
          // 사진을 빼서 끊긴 올림은 그대로 둔다(줄이 이미 없다).
          if (disposedRef.current || !itemsRef.current.some((current) => current.id === item.id)) return;
          if (!slot) {
            dispatch({ type: "failed", id: item.id });
            return;
          }
          const controller = new AbortController();
          aborts.current.set(item.id, controller);
          let ok = false;
          try {
            ok = await uploadReplyPhoto({
              bucket,
              path: slot.path,
              token: slot.token,
              blob: item.blob,
              signal: controller.signal,
              onProgress: (progress) => dispatch({ type: "progress", id: item.id, progress }),
            });
          } catch {
            // 요청 생성이나 전송 중 예외도 이 사진만 다시 올릴 수 있게 한다.
            ok = false;
          } finally {
            aborts.current.delete(item.id);
          }
          if (controller.signal.aborted || disposedRef.current) return;
          dispatch(ok ? { type: "uploaded", id: item.id, path: slot.path } : { type: "failed", id: item.id });
        }),
      );
    },
    [conversationId],
  );

  const addFiles = useCallback(
    async (files: readonly File[]) => {
      if (files.length === 0) return;
      setCompressing((count) => count + 1);
      let fit: AttachItem[];
      try {
        fit = await buildAttachItems(files, {
          room: () => remainingSlots(itemsRef.current),
          prepare: (file) => prepareReplyPhoto(file, { acceptsGif, acceptsPng }),
          createUrl: (blob) => URL.createObjectURL(blob),
          revoke: (url) => URL.revokeObjectURL(url),
          isDisposed: () => disposedRef.current,
          nextId,
          onNotice: (notice) => noticeRef.current(notice),
        });
      } finally {
        // 떠난 뒤엔 정리에서 0 으로 돌렸다 — 늦게 끝난 묶음이 다른 대화의 수를 건드리지 않게.
        if (!disposedRef.current) setCompressing((count) => Math.max(0, count - 1));
      }
      if (fit.length === 0 || disposedRef.current) {
        for (const extra of fit) URL.revokeObjectURL(extra.previewUrl);
        return;
      }
      itemsRef.current = [...itemsRef.current, ...fit];
      dispatch({ type: "add", items: fit });
      // 큰 GIF(고르기 기다림)는 올리지 않는다 — 「멈춘 사진으로」를 누르면 그때 바꿔 올린다.
      await upload(fit.filter((item) => item.status === "uploading"));
    },
    [upload, acceptsGif, acceptsPng],
  );

  /** 큰 GIF → 「멈춘 사진으로」: 첫 장면 JPEG 로 바꿔 올린다. 바꾸지 못하면 칸을 빼고 알린다. */
  const convertGif = useCallback(
    async (id: string) => {
      const item = itemsRef.current.find((current) => current.id === id);
      if (!item || item.status !== "gif_choice") return;
      setCompressing((count) => count + 1);
      let result: Awaited<ReturnType<typeof convertGifToStill>>;
      try {
        result = await convertGifToStill(item.blob);
      } catch {
        result = { ok: false, reason: "unreadable" };
      } finally {
        if (!disposedRef.current) setCompressing((count) => Math.max(0, count - 1));
      }
      if (disposedRef.current) return;
      const current = itemsRef.current.find((row) => row.id === id);
      // 바꾸는 동안 사진을 뺐다.
      if (!current || current.status !== "gif_choice") return;
      if (result.ok !== true) {
        URL.revokeObjectURL(current.previewUrl);
        itemsRef.current = itemsRef.current.filter((row) => row.id !== id);
        dispatch({ type: "remove", id });
        noticeRef.current(result.ok === false ? result.reason : "unreadable");
        return;
      }
      const previewUrl = URL.createObjectURL(result.blob);
      URL.revokeObjectURL(current.previewUrl);
      const next: AttachItem = {
        ...current,
        blob: result.blob,
        mime: result.mime,
        previewUrl,
        status: "uploading",
        progress: 0,
        path: null,
        note: "still",
      };
      itemsRef.current = itemsRef.current.map((row) => (row.id === id ? next : row));
      dispatch({ type: "converted", id, blob: result.blob, mime: result.mime, previewUrl });
      await upload([next]);
    },
    [upload],
  );

  const remove = useCallback((id: string) => {
    aborts.current.get(id)?.abort();
    aborts.current.delete(id);
    const item = itemsRef.current.find((current) => current.id === id);
    if (item) URL.revokeObjectURL(item.previewUrl);
    itemsRef.current = itemsRef.current.filter((current) => current.id !== id);
    dispatch({ type: "remove", id });
  }, []);

  const retry = useCallback(
    (id: string) => {
      const item = itemsRef.current.find((current) => current.id === id);
      if (!item || item.status !== "failed") return;
      const next = { ...item, status: "uploading" as const, progress: 0, path: null };
      itemsRef.current = itemsRef.current.map((current) => (current.id === id ? next : current));
      dispatch({ type: "retry", id });
      void upload([next]);
    },
    [upload],
  );

  /** 보낸 뒤 — 실제로 나간 사진만 뺀다(보내는 동안 넣은 사진 · 막혀서 숨긴 사진은 남는다). */
  const removeMany = useCallback((ids: readonly string[]) => {
    if (ids.length === 0) return;
    const gone = new Set(ids);
    for (const item of itemsRef.current) {
      if (!gone.has(item.id)) continue;
      aborts.current.get(item.id)?.abort();
      aborts.current.delete(item.id);
      URL.revokeObjectURL(item.previewUrl);
    }
    itemsRef.current = itemsRef.current.filter((current) => !gone.has(current.id));
    dispatch({ type: "removeMany", ids });
  }, []);

  return { items, compressing, addFiles, remove, retry, convertGif, removeMany, max: REPLY_PHOTO_LIMITS.maxCount };
}
