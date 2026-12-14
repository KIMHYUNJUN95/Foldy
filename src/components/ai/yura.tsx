"use client";

/**
 * AI 도우미 「유라」 — 확정 마스코트(4b차). 그림은 `yura-art.ts`(자동 생성)에서 꺼내 그린다.
 *
 * - 표정은 상태(`state`)를 그대로 따른다. **움직임은 상태가 바뀔 때 한 번만** 논다(`data-play`), 늘 도는 움직임은 생각 중 점 · 둥실뿐.
 * - 움직임 줄이기를 켠 기기는 표정만 바뀐다(CSS `prefers-reduced-motion`).
 * - 상태는 언제나 옆 글로도 말한다 — 그림 자체는 기본 `aria-hidden`. 이름표가 필요하면 `label` 을 주면 `role="img"`.
 * - 그라데이션 id 는 한 화면에 여러 번 그려도 겹치지 않게 `useId` 로 바꾼다.
 */

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { YURA_ART, type YuraState } from "@/components/ai/yura-art";
import "@/components/ai/yura.css";

export type { YuraState };

export function Yura({
  state,
  size = 28,
  label,
  className,
}: {
  state: YuraState;
  size?: number;
  label?: string;
  className?: string;
}) {
  const rawId = useId();
  const suffix = rawId.replace(/[^a-zA-Z0-9]/g, "");
  const art = YURA_ART[size <= 40 ? "small" : "large"][state];
  const html = useMemo(
    () => art.replace(/\b(yg|pk)(\d+)\b/g, (_m, p: string, n: string) => `${p}${n}${suffix}`),
    [art, suffix],
  );

  // 처음 그릴 때는 가만히, 상태가 바뀐 뒤에만 한 번 논다.
  const prev = useRef(state);
  const [play, setPlay] = useState(0);
  useEffect(() => {
    if (prev.current === state) return;
    prev.current = state;
    setPlay((n) => n + 1);
  }, [state]);

  return (
    <svg
      key={play}
      className={className ? `yura ${className}` : "yura"}
      data-state={state}
      data-play={play > 0 ? "" : undefined}
      width={size}
      height={size}
      viewBox="0 0 120 120"
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      focusable="false"
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
