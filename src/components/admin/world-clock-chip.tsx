"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useMinuteNow } from "@/components/shared/use-minute-now";
import type { OrgClock } from "@/components/providers/session-provider";
import type { Dictionary } from "@/lib/i18n";
import { formatOffset, readZone, worldClockRows } from "@/lib/world-clock";
import "./world-clock.css";

/**
 * 세계 시각 — 관리자 콘솔 상단 줄, 검색칸 왼쪽(2026-11-29).
 *
 * 도메인 계약: docs/product/05-admin-web-ia.md 「상단 줄 — 세계 시각」. 계산은 `src/lib/world-clock.ts` 한 곳.
 * 칩은 **회사 시간대**(`organizations.timezone` — 루트 레이아웃이 읽어 `orgClock` 으로 넘김) 시각, 이름도 그 시간대에서(`Intl`).
 * 누르면 12곳 팝오버 — 시차는 회사 시간대 기준. 분 단위만 — 분이 바뀌는 순간에 다시 그린다(`useMinuteNow`).
 * 시계 글자는 읽어 주지 않는다(aria-live 없음) — 1분마다 읽히면 소음이다.
 */
export function WorldClockChip({ copy, orgClock }: { copy: Dictionary["worldClock"]; orgClock: OrgClock }) {
  const now = useMinuteNow();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();

  useEffect(() => {
    if (!open) return;
    popRef.current?.focus({ preventScroll: true });
    const onDown = (event: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    // 맨 위에 뜬 이 창만 닫는다 — capture 에서 먼저 받아 막아야 뒤에 열린 예약 패널의 Esc 가 같이 돌지 않는다.
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    document.addEventListener("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      window.removeEventListener("keydown", onKey, true);
    };
  }, [open]);

  const { timeZone, label } = orgClock;
  const base = now ? readZone(now, timeZone, timeZone) : null;

  return (
    <div
      className="wclk"
      onBlur={(event) => {
        // Tab 으로 칩 · 창 밖으로 나가면 닫는다(창 바깥 클릭은 pointerdown 이 맡는다).
        const next = event.relatedTarget as Node | null;
        if (open && next && !event.currentTarget.contains(next)) setOpen(false);
      }}
      ref={wrapRef}
    >
      <button
        aria-controls={open ? popId : undefined}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={base ? copy.chipAria.replace("{city}", label.long).replace("{time}", base.time) : copy.title}
        className="wclk__chip"
        onClick={() => setOpen((value) => !value)}
        ref={buttonRef}
        type="button"
      >
        <span aria-hidden="true" className="wclk__ic">
          {base ? base.isNight ? <Moon /> : <Sun /> : null}
        </span>
        <span aria-hidden="true" className="wclk__lb wclk__lb--full" title={label.long}>
          {label.long}
        </span>
        <span aria-hidden="true" className="wclk__lb wclk__lb--short" title={label.long}>
          {label.short}
        </span>
        {/* 붙기 전엔 같은 폭의 빈 자리 — 서버 시각으로 그리면 hydration 이 어긋난다. */}
        <span aria-hidden="true" className={`wclk__t${base ? "" : " is-hold"}`}>
          {base ? base.time : "00:00"}
        </span>
      </button>

      {open && now ? (
        <div aria-label={copy.title} className="wclk__pop" id={popId} ref={popRef} role="dialog" tabIndex={-1}>
          <div className="wclk__head">
            <b>{copy.title}</b>
            <span>{copy.basis.replace("{city}", label.long)}</span>
          </div>
          <ul className="wclk__list">
            {worldClockRows(now, timeZone).map((row) => {
              const { reading, isBase } = row;
              return (
                <li className={`wclk__row${isBase ? " is-base" : ""}`} key={row.kind === "zone" ? row.key : "org"}>
                  <span aria-hidden="true" className={`wclk__dn${reading.isNight ? " is-night" : ""}`}>
                    {reading.isNight ? <Moon /> : <Sun />}
                  </span>
                  <span className="wclk__nm">
                    {row.kind === "zone" ? copy.zones[row.key] : label.long}
                    <small>{formatOffset(reading, copy)}</small>
                  </span>
                  <span className="wclk__tm">
                    <b>{reading.time}</b>
                    <small>{reading.isNight ? copy.night : copy.day}</small>
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
