"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { useTabRowFade } from "@/components/requests/use-tab-row-fade";
import "@/components/requests/requests-list.css";

/**
 * 리넨 탭 화면(`/mobile/linen-return` · 건물 목록, 0-H 3/4)의 요청 탭 줄 — 요청 목록의 글자 탭 줄과 같은 모양 · 순서, 「리넨」이 골라진 상태.
 * 요청 종류 탭은 `/mobile/requests?type=…` 링크(제자리 바꾸기 — 기록을 쌓지 않음). 숫자는 요청 목록에서만 보인다(여기서 요청 전체를 다시 읽지 않으려고).
 */
export function RequestsLinenTabs({
  ariaLabel,
  linenLabel,
  typeTabs,
}: {
  ariaLabel: string;
  linenLabel: string;
  typeTabs: readonly { id: string; label: string; href: string }[];
}) {
  const currentRef = useRef<HTMLSpanElement>(null);
  const rowRef = useRef<HTMLElement>(null);
  useTabRowFade(rowRef);
  // 리넨은 줄 맨 끝 — 좁은 폭(폰 · en)에서 잘려 보이지 않게 골라진 탭을 보이는 자리로.
  // 세로 스크롤은 건드리지 않게 scrollIntoView 대신 줄의 가로 위치만 옮긴다.
  useEffect(() => {
    const tab = currentRef.current;
    const row = tab?.parentElement;
    if (!tab || !row) return;
    const overflow = tab.getBoundingClientRect().right - row.getBoundingClientRect().right;
    if (overflow > 0) row.scrollLeft += overflow;
  }, []);

  return (
    <nav aria-label={ariaLabel} className="rqw-tabs" data-section-tabs="" data-swipe-back="off" ref={rowRef}>
      {typeTabs.map((tab) => (
        <Link href={tab.href} key={tab.id} replace>
          {tab.label}
        </Link>
      ))}
      {/* 지금 화면이라 링크가 아니다 — 다시 눌러도 화면을 새로 읽지 않는다(?pick=1 에서 튕기던 것 포함). */}
      <span aria-current="page" className="on" ref={currentRef}>
        {linenLabel}
      </span>
    </nav>
  );
}
