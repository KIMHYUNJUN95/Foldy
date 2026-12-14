"use client";

import { useEffect, useState } from "react";

const LEAVE_MS = 160;

/**
 * 「점검 중」 → 「다시 열렸어요」 바꾸기(mode="wait") — 앞 판이 흐려져 나간 뒤 새 판이 들어온다.
 * 돌려주는 `shown` 이 실제로 그릴 판, `leaving` 이 나가는 중인지.
 */
export function useReopenSwap(reopened: boolean) {
  const [shown, setShown] = useState(reopened);
  const leaving = shown !== reopened;

  useEffect(() => {
    if (shown === reopened) return;
    const timer = window.setTimeout(() => setShown(reopened), LEAVE_MS);
    return () => window.clearTimeout(timer);
  }, [reopened, shown]);

  return { shown, leaving, entering: shown && !leaving };
}
