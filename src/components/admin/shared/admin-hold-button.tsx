"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import "./admin-confirm-motion.css";

/**
 * 길게 눌러 확정(2026-10-15, 시안 Motion-C-Confirm-PC) — 한 번에 몰리지 않는 결정(연차 승인)에만 쓴다.
 * 누르고 있으면 버튼 안이 왼쪽부터 차오르고(기본 0.6초) 다 차면 `onConfirm`. 중간에 떼면 스르륵 빠진다.
 * 키보드는 Enter · Space 를 누르고 있는 동안 같은 방식. 여러 명을 연달아 처리하는 버튼에는 쓰지 말 것
 * (급여 마감 · 교통비 승인은 한 번 클릭 + `AdminUndoToast`).
 *
 * 짧은 누름은 실행하지 않는다. 부르는 쪽이 원하면 두 가지를 따로 알린다:
 * `onShort` = 손가락 · 마우스 · 키보드로 짧게 눌렀다(누르는 법을 보여 줄 때) ·
 * `onAssist` = 꾹 누를 수 없는 누름(낭독기 · 음성 조작이 만든 click) — 여기서 바로 실행하지 말고 한 번 더 확인할 것.
 */

/**
 * 낭독기가 흉내 낸 듯한 포인터 — 크기나 누르는 힘이 없다. 이것만으로는 진짜 누름과 갈리지 않는 기기가 있어
 * 꾹 누르기는 똑같이 시작하고, 사람 손으로는 어려운 `VIRTUAL_MS` 안에 끝난 것만 낭독기의 누름으로 본다.
 */
const VIRTUAL_MS = 40;
const isVirtual = ({ height, pointerType, pressure, width }: React.PointerEvent) =>
  (width === 0 && height === 0) || (width === 1 && height === 1 && pressure === 0 && pointerType === "mouse");

export function AdminHoldButton({
  children,
  durationMs = 600,
  disabled = false,
  busy = false,
  describedBy,
  className = "",
  style,
  onConfirm,
  onShort,
  onAssist,
}: {
  children: ReactNode;
  durationMs?: number;
  disabled?: boolean;
  /** 처리 중 — 누름은 막되 초점은 버튼에 남긴다(`disabled` 는 초점을 잃는다). */
  busy?: boolean;
  /** 누르는 법을 적은 요소의 id. */
  describedBy?: string;
  className?: string;
  style?: React.CSSProperties;
  onConfirm: () => void;
  onShort?: () => void;
  onAssist?: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** 이어 올 click 을 만든 포인터. */
  const press = useRef<{ at: number; virtual: boolean } | null>(null);
  const held = useRef(false);

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setHolding(false);
  };
  const start = () => {
    if (disabled || busy || timer.current) return;
    held.current = false;
    setHolding(true);
    timer.current = setTimeout(() => {
      timer.current = null;
      held.current = true;
      setHolding(false);
      navigator.vibrate?.(12);
      onConfirm();
    }, durationMs);
  };
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  return (
    <button
      type="button"
      className={`ahold ${holding ? "is-holding" : ""} ${className}`}
      style={{ ...style, "--ahold-ms": `${durationMs}ms` } as React.CSSProperties}
      disabled={disabled}
      aria-disabled={busy || undefined}
      aria-describedby={describedBy}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        press.current = { at: performance.now(), virtual: isVirtual(e) };
        e.currentTarget.setPointerCapture(e.pointerId);
        start();
      }}
      onPointerUp={cancel}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onBlur={cancel}
      onClick={(e) => {
        const from = press.current;
        const virtual = from ? from.virtual && performance.now() - from.at < VIRTUAL_MS : e.detail === 0;
        press.current = null;
        if (disabled || busy) return;
        if (virtual) onAssist?.();
        else if (!held.current) onShort?.();
        held.current = false;
      }}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !e.repeat) {
          e.preventDefault();
          start();
        }
      }}
      onKeyUp={(e) => {
        if (e.key !== "Enter" && e.key !== " ") return;
        // Space 를 뗄 때 브라우저가 만드는 click 은 낭독기의 누름과 구별되지 않는다.
        e.preventDefault();
        if (timer.current) onShort?.();
        cancel();
      }}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="ahold__lab">{children}</span>
      <span className="ahold__fill" aria-hidden="true">
        <span className="ahold__lab">{children}</span>
      </span>
    </button>
  );
}
