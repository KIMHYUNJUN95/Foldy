import type { ReactNode } from "react";
import type { NotificationView } from "@/lib/notifications/grouping";
import { ChevronDownGlyph, NotificationGlyph } from "@/components/notifications/notification-icons";
import "./notification-white.css";

/**
 * 알림 줄 하나의 모양 — 모바일 알림 화면과 PC 종 팝오버가 같이 쓴다(화이트 리디자인 2026-10-15).
 * 아이콘 칸(안 읽음 옅은 보라 · 읽음 회색) · 굵은 짧은 제목 · 대상 · 「N개 더」 · 시각 · 어디서 · 안 읽음 점.
 *
 * 줄 전체를 누르는 건 `hit`(늘어난 버튼/링크 — 줄 위를 덮는다)이고, 「N개 더」는 그 위에 따로 떠 있는 버튼이다(버튼 안에
 * 버튼을 넣지 않는다). `hit` 은 `aria-labelledby={rowLabelIds(id)}` 로 줄 글자를 이름으로 읽는다.
 */
export function rowLabelIds(baseId: string, unread: boolean, urgent = false) {
  // N4: 급한 줄은 「긴급」(-g)을 먼저 읽는다.
  return [urgent ? `${baseId}-g` : null, `${baseId}-t`, `${baseId}-o`, `${baseId}-m`, unread ? `${baseId}-u` : null].filter(Boolean).join(" ");
}

export function NotificationRowBody({
  baseId,
  view,
  object,
  unread,
  unreadLabel,
  hit,
  more,
  check,
  dotIndex,
  urgentLabel,
  status,
}: {
  baseId: string;
  view: NotificationView;
  object: string;
  unread: boolean;
  unreadLabel: string;
  hit: ReactNode;
  more?: { count: number; expanded: boolean; onToggle: () => void; label: string; controls: string } | null;
  /** 선택 모드의 동그란 체크. null 이면 없음. */
  check?: { selected: boolean } | null;
  /** 「모두 읽음」 때 점이 차례로 사라지는 순서. */
  dotIndex?: number;
  /** N4 — 급한 알림이면 제목 앞 빨간 점 + 「긴급」 글자(색만으로 뜻을 전하지 않는다). */
  urgentLabel?: string | null;
  /** N4 — 둘째 줄 맨 앞 상태(「Sato님이 맡음」 · 「아직 아무도 안 맡음」 · 「처리를 기다려요」). */
  status?: string | null;
}) {
  // N4(2026-12-14, 4차 시안 7): 줄 정보는 두 줄까지 — 1줄 = [긴급] 제목 … 시각, 2줄 = 상태 · 대상 · 어디서.
  const second = [status, object, view.source].filter(Boolean).join(" · ");
  return (
    <div className="nfw-row" data-check={check ? "" : undefined} data-selected={check?.selected ? "" : undefined} data-unread={unread ? "" : undefined}>
      {hit}
      {check ? (
        <span aria-hidden="true" className="nfw-check">
          <svg fill="none" height="12" viewBox="0 0 24 24" width="12">
            <path d="M5 12l5 5 9-10" pathLength={1} stroke="#fff" strokeLinecap="round" strokeLinejoin="round" strokeWidth="3.4" />
          </svg>
        </span>
      ) : null}
      <span aria-hidden="true" className="nfw-ic">
        <NotificationGlyph icon={view.icon} />
      </span>
      <span className="nfw-tx">
        <span className="nfw-l1">
          {urgentLabel ? (
            <span className="nfw-urg" id={`${baseId}-g`}>
              <span aria-hidden="true" className="nfw-urg__dot" />
              {urgentLabel}
            </span>
          ) : null}
          <span className="nfw-t" id={`${baseId}-t`}>
            {view.title}
          </span>
          <span className="nfw-m" id={`${baseId}-m`}>
            {view.time}
          </span>
        </span>
        {second ? (
          <span className="nfw-o" id={`${baseId}-o`}>
            {second}
          </span>
        ) : null}
        {more ? (
          <button
            aria-controls={more.controls}
            aria-expanded={more.expanded}
            className="nfw-more"
            onClick={(event) => {
              event.stopPropagation();
              more.onToggle();
            }}
            type="button"
          >
            {more.label}
            <ChevronDownGlyph />
          </button>
        ) : null}
      </span>
      {unread && !check ? (
        <span className="nfw-dot" style={dotIndex != null ? ({ "--i": dotIndex } as React.CSSProperties) : undefined}>
          <span className="sr-only" id={`${baseId}-u`}>
            {unreadLabel}
          </span>
        </span>
      ) : null}
    </div>
  );
}
