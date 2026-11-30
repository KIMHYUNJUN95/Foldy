"use client";

/**
 * 답장 칸 사진 — 고르기 · 붙여넣기 → 줄이기 → 서명 올림(진행 고리) → 보낼 경로. 47 §5 「사진 붙이기」.
 * 사진 바이트는 서버 액션을 지나지 않는다. 한도 · 형식 · 채널 · 취소는 서버가 다시 본다.
 */

import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { prepareGuestReplyPhotoUpload } from "@/actions/guest-messages";
import { REPLY_PHOTO_LIMITS } from "@/lib/guest-messages/reply-photos";
import { prepareReplyPhoto, uploadReplyPhoto } from "@/components/guest-messages/reply-photo-upload";
import { attachReducer, buildAttachItems, remainingSlots, type AttachItem } from "@/components/guest-messages/reply-photos-model";

export type ReplyPhotoNotice = "too_large" | "unreadable" | "max" | "failed";

let seq = 0;
const nextId = () => `rp-${Date.now().toString(36)}-${(seq += 1)}`;

export function useReplyPhotos(conversationId: string, onNotice: (notice: ReplyPhotoNotice) => void) {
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
          if (disposedRef.current || !slot || !itemsRef.current.some((current) => current.id === item.id)) return;
          const controller = new AbortController();
          aborts.current.set(item.id, controller);
          const ok = await uploadReplyPhoto({
            bucket,
            path: slot.path,
            token: slot.token,
            blob: item.blob,
            signal: controller.signal,
            onProgress: (progress) => dispatch({ type: "progress", id: item.id, progress }),
          });
          aborts.current.delete(item.id);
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
          prepare: prepareReplyPhoto,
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
      await upload(fit);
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

  return { items, compressing, addFiles, remove, retry, removeMany, max: REPLY_PHOTO_LIMITS.maxCount };
}
