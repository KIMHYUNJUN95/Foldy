"use client";

import { useEffect, useState, type Dispatch, type SetStateAction } from "react";

/**
 * 교통비 패널의 상세 읽기. 직원 · 달이 바뀔 때뿐 아니라 **상태가 바뀔 때도 다시 읽는다** — 승인 · 반려 직후
 * 처리자 이름(reviewerName)이 처리 전 읽은 값(null)으로 남아 역할 이름으로 보이던 것 고침(2026-11-29 리뷰).
 * 다시 읽는 동안은 이전 상세를 그대로 보여 주어 패널이 빈 상태로 깜빡이지 않는다.
 */
export function useTransportDetail<T extends { ok: boolean; reason?: string }>(
  userId: string,
  ym: string,
  status: string,
  load: (userId: string, ym: string) => Promise<T>,
  onError: (res: T | null) => void,
): { detail: T | null; setDetail: Dispatch<SetStateAction<T | null>> } {
  const [detail, setDetail] = useState<T | null>(null);
  useEffect(() => {
    let cancelled = false;
    load(userId, ym)
      .then((res) => {
        if (cancelled) return;
        setDetail(res);
        if (!res.ok) onError(res);
      })
      .catch(() => {
        if (!cancelled) onError(null);
      });
    return () => {
      cancelled = true;
    };
    // load · onError 는 화면이 매번 새로 만드는 함수라 키에서 뺀다(직원 · 달 · 상태가 바뀔 때만 읽기).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId, ym, status]);
  return { detail, setDetail };
}
